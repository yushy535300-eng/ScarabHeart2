'use strict';
const {randomInt}=require('node:crypto');
const prizes=[
 ['phone','iPhone 18 Pro Max',43000],['1688','1,688',1688],['ps5','PS5 遊戲主機',20000],['3888','3,888',3888],
 ['watch','Apple Watch SE 3',7000],['5888','5,888',5888],['switch','Nintendo Switch 2',15000],['8888','8,888',8888]
].map(([key,name,value],i)=>({id:'vvip-'+key,name,value,physical:i%2===0}));
const versions=['V1','V3','V5','V8'],cost=20;
const initial={active:'V1',profiles:Object.fromEntries(versions.map(k=>[k,prizes.map(()=>0)])),revision:0,enabled:false};
const wallet=require('./vvip-beta.cjs');
const schema=`
${wallet.schema}
CREATE TABLE IF NOT EXISTS nexus_vvip_delivery(
 draw_id BIGINT PRIMARY KEY REFERENCES nexus_draws(id),method TEXT NOT NULL CHECK(method IN ('ship','meet','points','win')),
 contact JSONB,submitted_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO nexus_config(key,value) VALUES ('vvip_settings','${JSON.stringify(initial)}'::jsonb) ON CONFLICT(key) DO NOTHING;
`;
const fail=(status,code)=>Object.assign(new Error(code),{status,code});
function validate(prev,v){
 if(!v||prev.revision!==v.revision)throw fail(409,'vvip_conflict');
 if(!versions.includes(v.active)||typeof v.enabled!=='boolean')throw fail(400,'invalid_weight_profile');
 const profiles={};
 for(const k of versions){
  const a=v.profiles?.[k];
  if(!Array.isArray(a)||a.length!==8||!a.every(x=>Number.isSafeInteger(x)&&x>=0&&x<=1000000))throw fail(400,'invalid_weight_profile');
  profiles[k]=a;
 }
 if(!profiles[v.active].some(Boolean) && (v.enabled||!prev.enabled))throw fail(400,'invalid_weight_profile');
 if(prev.enabled&&(v.active!==prev.active||versions.some(k=>profiles[k].some((n,i)=>n!==prev.profiles[k][i]))))throw fail(409,'vvip_pause');
 return {profiles,enabled:v.enabled,active:v.active,revision:prev.revision+1};
}
function pick(weights){
 const total=weights.reduce((x,y)=>x+y,0);
 if(!total)throw fail(409,'vvip_closed');
 let roll=randomInt(total);
 return prizes[weights.findIndex(n=>(roll-=n)<0)];
}
async function settings(c,lock=''){
 const {rows}=await c.query("SELECT value FROM nexus_config WHERE key='vvip_settings' "+lock);
 return rows[0].value;
}
async function save(c,v,actor,locked){
 const prev=locked||await settings(c,'FOR UPDATE'),next=validate(prev,v);
 await c.query("UPDATE nexus_config SET value=$1,updated_at=now() WHERE key='vvip_settings'",[next]);
 await c.query("INSERT INTO scarab_admin_audit(actor,action,target,before_data,after_data) VALUES($1,'調整鑽石轉盤','vvip_settings',$2,$3)",[actor,prev,next]);
 return next;
}
function weightsFor(cfg){
 const w=cfg?.profiles?.[cfg.active];
 return Array.isArray(w)&&w.length===prizes.length&&w.every(n=>Number.isSafeInteger(n)&&n>=0&&n<=1000000)&&w.some(Boolean)?w:null;
}
function record(r){
 const p=prizes.find(p=>p.id===r.prize_id);
 if(!p)throw fail(409,'invalid_prize');
 return {id:String(r.id),prize_id:p.id,face_value:r.face_value??p.value,created_at:r.created_at,
  status:r.status||(r.method?'claimed':'pending'),method:r.method};
}
const historySQL=`SELECT l.id,l.prize_id,l.created_at,l.method,d.face_value,
 CASE WHEN d.status='pending' AND d.expires_at<=now() THEN 'expired' ELSE d.status END AS status
 FROM nexus_jan27_ledger l LEFT JOIN nexus_draws d ON d.id=l.draw_id AND d.member_id=$2 AND d.art='vvip'
 WHERE l.username=$1 AND l.kind='spin'`;
async function history(m){
 wallet.requireMember(m);
 const [cfg,total,{rows}]=await Promise.all([settings(m.db),wallet.balance(m.db,m.username),
  m.db.query(historySQL+' ORDER BY l.id DESC LIMIT 100',[m.username,m.id])]);
 const scheduled=!wallet.canDraw(m);
 return {access:'member',enabled:!scheduled&&!!weightsFor(cfg),scheduled,opensAt:wallet.opensAt,balance:total,records:rows.map(record)};
}
// Tie the member-facing ledger ID to the fulfillment queue, in the same transaction.
async function linkDraw(c,m,row,p,weights=null){
 await c.query("INSERT INTO nexus_prize_catalog(id,name,art,face_value,weight,enabled) VALUES($1,$2,'vvip',$3,0,false) ON CONFLICT(id) DO NOTHING",[p.id,p.name,p.value]);
 const {rows:[draw]}=await c.query(`INSERT INTO nexus_draws(member_id,request_id,prize_id,prize_name,art,face_value,cost,status,created_at,weight_profile,weights_snapshot)
  VALUES($1,$2,$3,$4,'vvip',$5,$6,'pending',$7,$8,$9) RETURNING id`,
  [m.id,'vvip:ledger:'+row.id,p.id,p.name,p.value,-row.delta,row.created_at,weights?'shared':null,weights]);
 await c.query('UPDATE nexus_jan27_ledger SET draw_id=$1 WHERE id=$2 AND username=$3',[draw.id,row.id,m.username]);
 return draw.id;
}
// Keep the same member -> wallet lock order as mission credits.
async function lockOwner(c,m){
 const owner=await c.query('SELECT id FROM nexus_members WHERE id=$1 AND username=$2 FOR KEY SHARE',[m.id,m.username]);
 if(!owner.rowCount)throw fail(403,'login_required');
}
async function spin(c,m,rid){
 wallet.requireMember(m);
 if(!wallet.valid(rid))throw fail(400,'invalid_request');
 if(!wallet.canDraw(m))throw fail(403,'vvip_upcoming');
 await lockOwner(c,m);
 let snapshot;
 const x=await wallet.post(c,m.username,'spin:'+rid,'spin',-cost,m.username,async()=>{
  const cfg=await settings(c,'FOR SHARE'),weights=weightsFor(cfg);
  if(!weights)throw fail(409,'vvip_closed');
  snapshot={weights,revision:cfg.revision};
  return pick(weights).id;
 });
 if(!x.already){
  await linkDraw(c,m,x.row,prizes.find(p=>p.id===x.row.prize_id),snapshot);
 }else{
  x.row=(await c.query(historySQL+' AND l.id=$3',[m.username,m.id,x.row.id])).rows[0];
 }
 return {balance:x.balance,record:record(x.row)};
}
function delivery(p,body){
 const method=body?.method;
 if(!(p.physical?['ship','meet','points']:['win']).includes(method))throw fail(400,'invalid_method');
 if(!['ship','meet'].includes(method))return null;
 const field=(k,n=40)=>{
  const val=body.contact?.[k];
  if(typeof val!=='string'||!val.trim()||val.trim().length>n||/[\x00-\x1f<>]/.test(val))throw fail(400,'invalid_contact');
  return val.trim()
 };
 const data={name:field('name'),phone:field('phone',10)};
 if(!/^09\d{8}$/.test(data.phone))throw fail(400,'invalid_contact');
 if(method==='ship'){
  Object.assign(data,{chain:field('chain',20),store:field('store',60),address:field('address',120)});
  if(body.contact?.code)data.code=field('code',12);
 }else data.time=field('time',60);
 return data;
}
async function claim(c,m,id,body){
 wallet.requireMember(m);
 if(!/^[1-9]\d{0,18}$/.test(id))throw fail(400,'invalid_id');
 await lockOwner(c,m);
 const {rows:[row]}=await c.query("SELECT * FROM nexus_jan27_ledger WHERE id=$1 AND username=$2 AND kind='spin' FOR UPDATE",[id,m.username]);
 const p=prizes.find(x=>x.id===row?.prize_id);
 if(!p||row.method)throw fail(409,'claim_unavailable');
 const contact=delivery(p,body);
 // Older unclaimed prizes keep their original ledger ID and are never charged again.
 const drawId=row.draw_id??await linkDraw(c,m,row,p);
 const updated=await c.query(`UPDATE nexus_draws SET status='claimed',claimed_at=now()
  WHERE id=$1 AND member_id=$2 AND art='vvip' AND prize_id=$3 AND status='pending'
  AND (expires_at IS NULL OR expires_at>now()) RETURNING id`,[drawId,m.id,p.id]);
 if(!updated.rowCount)throw fail(409,'claim_unavailable');
 await c.query('INSERT INTO nexus_vvip_delivery(draw_id,method,contact) VALUES($1,$2,$3)',[drawId,body.method,contact]);
 await c.query('UPDATE nexus_jan27_ledger SET method=$1 WHERE id=$2 AND username=$3',[body.method,id,m.username]);
 return {ok:true,method:body.method};
}
// Both draw endpoints accept only an idempotency key. Never log client values.
function drawRequestId(body,m,kind){
 if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==1||
    !Object.hasOwn(body,'requestId')||typeof body.requestId!=='string'||
    !(kind==='diamond'?wallet.valid(body.requestId):/^[a-zA-Z0-9_-]{16,80}$/.test(body.requestId))){
  console.warn('[nexus-draw] rejected request', {memberId:String(m.id),kind});
  throw fail(400,'invalid_request_id');
 }
 return body.requestId;
}
function mount(deps){
 const {app,BASE,guardOrigin,json,route,requireAdmin,dbReady,withTx,adminOnly,limits,member}=deps;
 if(!adminOnly){
  const current=async req=>wallet.requireMember(await member(req));
  app.get(BASE+'/vvip',route(async(req,res)=>res.json(await history(await current(req)))));
  app.get(BASE+'/vvip/ledger',route(async(req,res)=>{
   const m=await current(req);limits('vvip-ledger:'+m.id,30);
   const {balance,records}=await wallet.ledger(m.db,m.username);
   res.json({balance,records:records.map(({kind,delta,balance,created_at,prize_id})=>({kind:kind==='grant'&&prize_id==='diamond1'?'nc_raffle':kind,delta,balance,created_at}))});
  }));
  app.post(BASE+'/vvip/draw',guardOrigin,json,route(async(req,res)=>{
   const m=await current(req);limits('vvip-spin:'+m.id,25);
   const rid=drawRequestId(req.body,m,'diamond');
   res.json(await withTx(m.db,c=>spin(c,m,rid)));
  }));
  app.post(BASE+'/vvip/:id/claim',guardOrigin,json,route(async(req,res)=>{
   const m=await current(req);limits('vvip-claim:'+m.id,30);
   res.json(await withTx(m.db,c=>claim(c,m,req.params.id,req.body)));
  }));
  return;
 }
 const shared=cfg=>({revision:cfg.revision,weights:cfg.profiles[cfg.active],prizes,
  opensAt:wallet.opensAt,enabled:Date.now()>=Date.parse(wallet.opensAt)&&!!weightsFor(cfg)});
 app.get(BASE+'/admin/vvip',requireAdmin,route(async(req,res)=>res.json(shared(await settings(await dbReady())))));
 app.post(BASE+'/admin/vvip',guardOrigin,json,requireAdmin,route(async(req,res)=>{
  const body=req.body||{};
  if(body.enabled)throw fail(403,'vvip_upcoming');
  if('active' in body||'profiles' in body)throw fail(409,'vvip_conflict');
  const next=await withTx(await dbReady(),async c=>{
   const old=await settings(c,'FOR UPDATE');
   return save(c,{revision:body.revision,enabled:false,active:old.active,
    profiles:{...old.profiles,[old.active]:body.weights}},String(req.nexusAdmin||'root'),old);
  });
  res.json(shared(next));
 }));

}
module.exports={mount,delivery,drawRequestId,schema,save,history,spin,claim,initial,prizes};
