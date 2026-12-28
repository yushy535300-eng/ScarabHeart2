'use strict';
// One weekly award per completed Taipei week. One daily award even when both conditions pass.
const wallet=require('./vvip-beta.cjs');
const activeTZ=`EXISTS (
 SELECT 1 FROM tz_whitelist w
 WHERE lower(w.username)=lower(m.username) AND upper(w.platform)='TZ'
 AND w.enabled=TRUE AND (w.expires_at IS NULL OR w.expires_at>NOW())
)`;
const tiers=[[30000,150000,1],[60000,300000,2],[90000,600000,3],[200000,1000000,5]];
const defaults={firstEnabled:true,dayEnabled:true,weekEnabled:true,first:[10000,1],day:[[2000000,880000,20]],week:tiers};
const schema=`
CREATE TABLE IF NOT EXISTS nexus_diamond_rules (
 singleton boolean PRIMARY KEY CHECK(singleton), revision integer NOT NULL DEFAULT 1, rules jsonb NOT NULL
);
INSERT INTO nexus_diamond_rules(singleton,rules) VALUES(true,'${JSON.stringify(defaults)}'::jsonb) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS nexus_jan27_metrics (
 member_id bigint NOT NULL REFERENCES nexus_members(id), period_kind text NOT NULL CHECK(period_kind IN ('day','week','first')),
 period_start date NOT NULL, amount numeric(18,4) NOT NULL, observed_at timestamptz NOT NULL DEFAULT now(),
 finalized boolean NOT NULL DEFAULT false, PRIMARY KEY(member_id,period_kind,period_start), CHECK(period_kind='day' OR amount>=0)
);
ALTER TABLE nexus_jan27_metrics ADD COLUMN IF NOT EXISTS finalized boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS nexus_jan27_claims (
 id bigserial PRIMARY KEY, member_id bigint NOT NULL REFERENCES nexus_members(id),
 period_kind text NOT NULL CHECK(period_kind IN ('day','week','first')), period_start date NOT NULL,
 diamonds integer NOT NULL, balance integer NOT NULL CHECK(balance>=0),
 valid_turnover numeric(18,4), metric numeric(18,4), observed_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(member_id,period_kind,period_start)
);
ALTER TABLE nexus_jan27_claims ADD COLUMN IF NOT EXISTS rule_revision integer;
ALTER TABLE nexus_jan27_claims DROP CONSTRAINT IF EXISTS nexus_jan27_claims_diamonds_check;
DO $migration$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='nexus_jan27_claims'::regclass AND conname='diamond_reward_range') THEN
 ALTER TABLE nexus_jan27_claims ADD CONSTRAINT diamond_reward_range CHECK(diamonds BETWEEN 1 AND 100000);
 END IF;
END $migration$;`;
const error=code=>Object.assign(new Error(code),{code,status:409});
const fmt=ms=>new Date(ms).toISOString().slice(0,10);
function ranges(now=Date.now()){
 const today=fmt(Number(now)+28800000),d=Date.parse(today),monday=d-((new Date(d).getUTCDay()+6)%7)*86400000;
 return {day:{start:today,end:today},first:{start:fmt(monday),end:fmt(monday+6*86400000)},week:{start:fmt(monday),end:fmt(monday+6*86400000)},lastWeek:{start:fmt(monday-7*86400000),end:fmt(monday-86400000)}};
}
function normalizeRules(input){
 const invalid=()=>{throw error('diamond_rules_invalid')};
 const number=(v,max=1000000000)=>Number.isSafeInteger(v)&&v>=1&&v<=max?v:invalid();
 const result={};
 for(const k of ['firstEnabled','dayEnabled','weekEnabled']){
  if(typeof input?.[k]!=='boolean')invalid();
  result[k]=input[k];
 }
 if(!Array.isArray(input.first)||input.first.length!==2)invalid();
 result.first=[number(input.first[0]),number(input.first[1],100000)];
 for(const k of ['week','day']){
  const rows=input[k];
  if(!Array.isArray(rows)||rows.length>20||(!rows.length&&result[k+'Enabled']))invalid();
  result[k]=rows.map(r=>{
   if(!Array.isArray(r)||r.length!==3)invalid();
   return [number(r[0]),number(r[1]),number(r[2],100000)];
  }).sort((a,b)=>a[0]-b[0]);
  result[k].forEach((r,i)=>{
   const prev=result[k][i-1];
   if(prev&&(r[0]<=prev[0]||r[1]<=prev[1]||r[2]<prev[2]))invalid();
  });
 }
 return result;
}
async function settings(c,lock=''){
 const {rows:[config]}=await c.query('SELECT revision,rules FROM nexus_diamond_rules WHERE singleton=true '+lock);
 if(!config)throw error('diamond_rules_missing');
 return config;
}
async function saveRules(c,body,actor){
 const rules=normalizeRules(body?.rules);
 const before=await settings(c,'FOR UPDATE');
 if(before.revision!==body.revision)throw error('diamond_rules_changed');
 const {rows:[after]}=await c.query('UPDATE nexus_diamond_rules SET rules=$1,revision=revision+1 WHERE singleton=true RETURNING revision,rules',[rules]);
 await c.query("INSERT INTO scarab_admin_audit(actor,action,target,before_data,after_data) VALUES($1,'修改鑽石任務','diamond-rules',$2,$3)",[actor,before,after]);
 return after;
}
function award(kind,turnover,metric,rules=defaults){
 if(!rules[kind+'Enabled'])return 0;
 if(kind==='first')return metric>=rules.first[0]?rules.first[1]:0;
 if(kind!=='week'&&kind!=='day')return 0;
 return rules[kind].reduce((n,[a,b,reward])=>{
  const pass=kind==='day'?(turnover>=a||metric>=b):(metric>=a&&turnover>=b);
  return pass?reward:n;
 },0);
}
const kindFor=p=>p==='lastWeek'?'week':p;
async function row(c,id,period,range,valid,rules){
 const kind=kindFor(period);
 const {rows:[r]}=await c.query(`SELECT
  (SELECT amount FROM nexus_jan27_metrics WHERE member_id=$1 AND period_kind=$2 AND period_start=$3::date AND ($4::boolean=false OR finalized)) metric,
  (SELECT diamonds FROM nexus_jan27_claims WHERE member_id=$1 AND period_kind=$2 AND period_start=$3::date) claimed`,
  [id,kind,range.start,period==='lastWeek']);
 const amount=award(kind,valid,r.metric,rules);
 return {...range,turnover:valid,metric:r.metric,amount,claimed:r.claimed||0,ready:period!=='week'&&!r.claimed&&amount>0};
}
async function snapshot(m,read){
 wallet.requireMember(m);
 const periods=ranges(),config=await settings(m.db);
 const pairs=await Promise.all(Object.entries(periods).map(async([period,range])=>{
  let report;
  try{if(period!=='first'&&config.rules[kindFor(period)+'Enabled'])report=await read(m,period)}catch(ex){if([401,403].includes(ex.status))throw ex}
  const valid=report?.startsOn===range.start?report.total:null;
  return [period,await row(m.db,m.id,period,range,valid,config.rules)];
 }));
 if(periods.day.start!==ranges().day.start)throw error('turnover_period_changed');
 return {...config,...Object.fromEntries(pairs),balance:await wallet.balance(m.db,m.username),access:'member'};
}
async function accept(c,id,period,start,valid,now,expected,username){
 if(!['lastWeek','day','first'].includes(period)||ranges(now)[period].start!==start)throw error('turnover_period_changed');
 const owner=(await c.query(`SELECT m.username FROM nexus_members m WHERE m.id=$1 AND ${activeTZ} FOR UPDATE OF m`,[id])).rows[0];
 if(!owner||(username!==undefined&&owner.username!==username))throw error('member_not_found');
 const range=ranges(now)[period];
 const config=await settings(c,'FOR SHARE');
 const data=await row(c,id,period,range,valid,config.rules);
 if(range.start!==start)throw error('turnover_period_changed');
 if(data.claimed)return {already:true,diamonds:data.claimed,balance:await wallet.balance(c,owner.username)};
 if(expected!==undefined&&expected!==config.revision)throw error('diamond_rules_changed');
 if(!data.ready)throw error('turnover_not_reached');
 // Post and claim in the same transaction. An existing ledger row without a
 // corresponding claim is inconsistent and must never trigger a second credit.
 const {balance,already}=await wallet.post(c,owner.username,'task:'+period+':'+start,'task',data.amount,owner.username);
 if(already)throw error('diamond_claimed');
 if(ranges(now)[period].start!==start)throw error('turnover_period_changed');
 await c.query(`INSERT INTO nexus_jan27_claims(member_id,period_kind,period_start,diamonds,balance,valid_turnover,metric,rule_revision)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[id,kindFor(period),start,data.amount,balance,valid,data.metric,config.revision]);
 return {already:false,diamonds:data.amount,balance};
}
// The only supplement accepted here is a verified total from a root administrator.
// Members never supply turnover, profit, deposit or reward amounts.
async function verify(c,body,actor,now){
 const {period,start,username,amount}=body||{};
 if(!['day','week','lastWeek','first'].includes(period)||ranges(now)[period].start!==start||
   typeof username!=='string'||!username.trim()||username.length>128||
   typeof amount!=='string'||!/^[-]?(0|[1-9]\d{0,12})(\.\d{1,4})?$/.test(amount)||(period!=='day'&&Number(amount)<0))throw error('diamond_invalid');
 const {rows}=await c.query(`SELECT m.id FROM nexus_members m WHERE m.username=$1 AND ${activeTZ} FOR UPDATE OF m`,[username]);
 if(rows.length!==1)throw error('member_not_found');
 if(ranges(now)[period].start!==start)throw error('turnover_period_changed');
 if(period==='first'&&Number(amount)>0&&Number(amount)<(await settings(c,'FOR SHARE')).rules.first[0])throw error('diamond_invalid');
 const args=[rows[0].id,kindFor(period),start];
 if((await c.query('SELECT 1 FROM nexus_jan27_claims WHERE member_id=$1 AND period_kind=$2 AND period_start=$3::date',args)).rows.length)throw error('diamond_claimed');
 const before=(await c.query('SELECT amount FROM nexus_jan27_metrics WHERE member_id=$1 AND period_kind=$2 AND period_start=$3::date',args)).rows[0];
 await c.query(`INSERT INTO nexus_jan27_metrics(member_id,period_kind,period_start,amount,finalized) VALUES($1,$2,$3::date,$4,$5)
 ON CONFLICT(member_id,period_kind,period_start) DO UPDATE SET amount=excluded.amount,finalized=excluded.finalized,observed_at=now()`,[...args,amount,period!=='week']);
 await c.query("INSERT INTO scarab_admin_audit(actor,action,target,before_data,after_data) VALUES($1,'核對鑽石任務報表',$2,$3,$4)",[actor,'diamond:'+args.join(':'),before||null,{amount}]);
 return {ok:true};
}
function mount({app,BASE,guardOrigin,json,route,member,limits,requireAdmin,dbReady,withTx,adminOnly,read}){
 if(adminOnly){
  const rootOnly=(req,res,next)=>req.agentIdentity&&req.agentIdentity.role!=='root'
   ?res.status(403).json({error:'forbidden'}):next();
  app.get(BASE+'/admin/diamond-missions',requireAdmin,rootOnly,route(async(req,res)=>res.json({...await settings(await dbReady()),periods:ranges()})));
  app.post(BASE+'/admin/diamond-rules',guardOrigin,json,requireAdmin,rootOnly,route(async(req,res)=>{
   res.json(await withTx(await dbReady(),c=>saveRules(c,req.body,String(req.nexusAdmin||req.agentIdentity?.name||'root'))));
  }));
  app.post(BASE+'/admin/diamond-missions',guardOrigin,json,requireAdmin,rootOnly,route(async(req,res)=>{
   res.json(await withTx(await dbReady(),c=>verify(c,req.body,String(req.nexusAdmin||req.agentIdentity?.name||'root'))));
  }));
  return;
 }
 app.get(BASE+'/diamond-rules',route(async(req,res)=>{
  const m=wallet.requireMember(await member(req));limits('diamond-rules:'+m.id,30);res.json(await settings(m.db));
 }));
 app.get(BASE+'/diamond-missions',route(async(req,res)=>{
  const m=await member(req);limits('diamond-missions:'+m.id,12);res.json(await snapshot(m,read));
 }));
 app.post(BASE+'/diamond-missions/claim',guardOrigin,json,route(async(req,res)=>{
  const m=wallet.requireMember(await member(req));limits('diamond-missions-claim:'+m.id,8);
  const {period,start,revision}=req.body||{};
  if(!Number.isSafeInteger(revision))throw error('diamond_rules_changed');
  if(!['lastWeek','day','first'].includes(period)||ranges()[period].start!==start)throw error('turnover_period_changed');
  let valid=null;
  try{if(period!=='first'){const r=await read(m,period);if(r.startsOn===start)valid=r.total}}catch(e){if(period!=='day'||[401,403].includes(e.status))throw e}
  res.json(await withTx(m.db,c=>accept(c,m.id,period,start,valid,undefined,revision,m.username)));
 }));
}
module.exports={schema,mount,ranges,award,accept,verify,snapshot,tiers,settings,saveRules,defaults,normalizeRules};
