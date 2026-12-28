'use strict';
// These routes are only mounted by the authenticated TZ portal. No client identity overrides.
const account='dino0209';
const canTest=m=>m?.username===account&&(!('platform' in m)||m.platform==='TZ')&&!!m.token_hash;
const notice={access:'upcoming',month:'2027-01',enabled:false};
const fail=(code,status=409)=>Object.assign(new Error(code),{status,code});
function requireTest(m){if(!canTest(m))throw fail('vvip_upcoming',403);return m}
const schema=`
CREATE TABLE IF NOT EXISTS nexus_jan27_wallet (
 username text PRIMARY KEY, balance integer NOT NULL DEFAULT 0 CHECK(balance>=0)
);
INSERT INTO nexus_jan27_wallet(username) VALUES('dino0209') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS nexus_jan27_ledger (
 id bigserial PRIMARY KEY, username text NOT NULL REFERENCES nexus_jan27_wallet(username),
 request_id text NOT NULL, kind text NOT NULL CHECK(kind IN ('grant','spin','task')), delta integer NOT NULL,
 balance integer NOT NULL CHECK(balance>=0), actor text NOT NULL, prize_id text, method text,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(username,request_id)
);`;
const valid=id=>typeof id==='string'&&/^[a-zA-Z0-9_-]{16,64}$/.test(id);
async function balance(c,lock=false){
 const {rows:[row]}=await c.query('SELECT balance FROM nexus_jan27_wallet WHERE username=$1'+(lock?' FOR UPDATE':''),[account]);
 if(!row)throw fail('vvip_unavailable');return row.balance;
}
async function post(c,key,kind,delta,actor,prize=null){
 const current=await balance(c,true);
 const prev=(await c.query('SELECT * FROM nexus_jan27_ledger WHERE username=$1 AND request_id=$2',[account,key])).rows[0];
 if(prev){
  if(prev.kind!==kind||(kind==='grant'&&(prev.delta!==delta||prev.actor!==actor)))throw fail('grant_conflict');
  return {balance:current,row:prev,already:true};
 }
 const next=current+delta;
 if(next<0)throw fail('diamond_insufficient');
 if(next<0||next>2147483647)throw fail('points_overflow');
 const {rows:[row]}=await c.query('INSERT INTO nexus_jan27_ledger(username,request_id,kind,delta,balance,actor,prize_id) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *',[account,key,kind,delta,next,actor,prize]);
 await c.query('UPDATE nexus_jan27_wallet SET balance=$1 WHERE username=$2',[next,account]);
 return {balance:next,row,already:false};
}
async function grant(c,body,actor,recall=false){
 const {username,amount,requestId}=body||{};
 if(username!==account)throw fail('vvip_upcoming',403);
 if(!valid(requestId)||!Number.isSafeInteger(amount)||amount<1||amount>100000)throw fail('diamond_invalid_grant',400);
 const delta=recall?-amount:amount;
 const x=await post(c,'grant:'+requestId,'grant',delta,actor);
 if(recall&&!x.already&&x.balance-delta!==body.expectedBalance)throw fail('diamond_stale');
 if(!x.already)await c.query("INSERT INTO scarab_admin_audit(actor,action,target,before_data,after_data) VALUES($1,$5,$2,$3,$4)",[actor,account,{balance:x.balance-delta},{delta,balance:x.balance,requestId},recall?'回收封測鑽石':'發放封測鑽石']);
 return {ok:true,already:x.already,balance:x.balance};
}
function mount({app,BASE,guardOrigin,json,route,member,limits,requireAdmin,dbReady,withTx,adminOnly},{prizes,settings,pick,delivery}){
 const view=r=>({id:String(r.id),prize_id:r.prize_id,face_value:prizes.find(p=>p.id===r.prize_id).value,created_at:r.created_at,status:r.method?'claimed':'pending',method:r.method});
 if(adminOnly){
  app.get(BASE+'/admin/diamond-test',requireAdmin,route(async(req,res)=>{
   const db=await dbReady();
   const {rows}=await db.query('SELECT id,kind,delta,balance,actor,prize_id,method,created_at FROM nexus_jan27_ledger WHERE username=$1 ORDER BY id DESC LIMIT 50',[account]);
   res.json({username:account,balance:await balance(db),records:rows.map(r=>({...r,prize:prizes.find(p=>p.id===r.prize_id)?.name}))});
  }));
  app.post(BASE+'/admin/diamond-recall',guardOrigin,json,requireAdmin,route(async(req,res)=>{
   res.json(await withTx(await dbReady(),c=>grant(c,req.body,String(req.nexusAdmin||'root'),true)));
  }));
  app.post(BASE+'/admin/diamond-test',guardOrigin,json,requireAdmin,route(async(req,res)=>{
   res.json(await withTx(await dbReady(),c=>grant(c,req.body,String(req.nexusAdmin||'root'))));
  }));
  return;
 }
 app.get(BASE+'/vvip',route(async(req,res)=>{
  const m=await member(req);
  if(!canTest(m))return res.json(notice);
  const {rows}=await m.db.query("SELECT * FROM nexus_jan27_ledger WHERE username=$1 AND kind='spin' ORDER BY id DESC LIMIT 100",[account]);
  const cfg=await settings(m.db);
  res.json({access:'test',enabled:true,uniform:!cfg.profiles[cfg.active].some(Boolean),balance:await balance(m.db),records:rows.map(view)});
 }));
 app.post(BASE+'/vvip/draw',guardOrigin,json,route(async(req,res)=>{
  const m=requireTest(await member(req));limits('vvip-spin:'+m.id,25);
  const rid=req.body?.requestId;if(!valid(rid))throw fail('invalid_request',400);
  res.json(await withTx(m.db,async c=>{
   const current=await balance(c,true);
   const cfg=await settings(c,'FOR SHARE'),weights=cfg.profiles[cfg.active];
   const prize=pick(weights.some(Boolean)?weights:prizes.map(()=>1));
   const x=await post(c,'spin:'+rid,'spin',current>=20?-20:0,account,prize.id);
   return {balance:x.balance,record:view(x.row),test:true};
  }));
 }));
 app.post(BASE+'/vvip/:id/claim',guardOrigin,json,route(async(req,res)=>{
  const m=requireTest(await member(req));limits('vvip-claim:'+m.id,30);
  const id=req.params.id,method=req.body?.method;
  if(!/^[1-9]\d{0,17}$/.test(id))throw fail('invalid_id',400);
  res.json(await withTx(m.db,async c=>{
   const {rows:[row]}=await c.query("SELECT prize_id,method FROM nexus_jan27_ledger WHERE id=$1 AND username=$2 AND kind='spin' FOR UPDATE",[id,account]);
   const p=prizes.find(x=>x.id===row?.prize_id);
   if(!p||row.method)throw fail('claim_unavailable');
   delivery(p,req.body); // validate test input without retaining address or phone
   await c.query('UPDATE nexus_jan27_ledger SET method=$1 WHERE id=$2',[method,id]);
   return {ok:true,method,test:true};
  }));
 }));
}
module.exports={schema,canTest,requireTest,notice,balance,post,mount,grant};
