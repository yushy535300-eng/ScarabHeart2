'use strict';
const {randomInt}=require('node:crypto');
const prizes=[
 ['phone','iPhone 18 Pro Max',43000],['1688','1,688',1688],['ps5','PS5 遊戲主機',20000],['3888','3,888',3888],
 ['watch','Apple Watch SE 3',7000],['5888','5,888',5888],['switch','Nintendo Switch 2',15000],['8888','8,888',8888]
].map(([key,name,value],i)=>({id:'vvip-'+key,name,value,physical:i%2===0}));
const versions=['V1','V3','V5','V8'],cost=20;
const initial={active:'V1',profiles:Object.fromEntries(versions.map(k=>[k,prizes.map(()=>0)])),revision:0,enabled:false};
const beta=require('./vvip-beta.cjs');
const schema=`
${beta.schema}
ALTER TABLE nexus_members ADD COLUMN IF NOT EXISTS vvip_diamonds INTEGER NOT NULL DEFAULT 0 CHECK(vvip_diamonds>=0);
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
const drawCols="d.id::text,d.prize_id,d.face_value,d.created_at,CASE WHEN d.status='pending' AND d.expires_at<=now() THEN 'expired' ELSE d.status END status";
async function history(m){
 const cfg=await settings(m.db);
 const {rows}=await m.db.query(`SELECT ${drawCols},v.method FROM nexus_draws d LEFT JOIN nexus_vvip_delivery v ON v.draw_id=d.id
 WHERE d.member_id=$1 AND d.prize_id LIKE 'vvip-%' ORDER BY d.id DESC LIMIT 100`,[m.id]);
 return {enabled:cfg.enabled,balance:m.vvip_diamonds,records:rows};
}
async function spin(c,member,rid){
 if(typeof rid!=='string'||!/^[-a-zA-Z0-9_]{16,64}$/.test(rid))throw fail(400,'invalid_request');
 const key='vvip:'+rid;
 const wallet=(await c.query('SELECT vvip_diamonds FROM nexus_members WHERE id=$1 FOR UPDATE',[member])).rows[0];
 const old=(await c.query(`SELECT ${drawCols},v.method FROM nexus_draws d LEFT JOIN nexus_vvip_delivery v ON v.draw_id=d.id WHERE d.member_id=$1 AND d.request_id=$2 AND d.prize_id LIKE 'vvip-%'`,[member,key])).rows[0];
 if(old)return {balance:wallet.vvip_diamonds,record:old};
 const cfg=await settings(c,'FOR SHARE');
 if(!cfg.enabled)throw fail(409,'vvip_closed');
 if(wallet.vvip_diamonds<cost)throw fail(409,'vvip_balance');
 const weights=cfg.profiles[cfg.active],p=pick(weights);
 await c.query("INSERT INTO nexus_prize_catalog(id,name,art,face_value,weight,enabled) VALUES($1,$2,'vvip',$3,0,false) ON CONFLICT(id) DO NOTHING",[p.id,p.name,p.value]);
 const balance=wallet.vvip_diamonds-cost;
 await c.query('UPDATE nexus_members SET vvip_diamonds=$1 WHERE id=$2',[balance,member]);
 const {rows}=await c.query(`INSERT INTO nexus_draws(member_id,request_id,prize_id,prize_name,art,face_value,cost,status,expires_at,weight_profile,weights_snapshot)
 VALUES($1,$2,$3,$4,'vvip',$5,$6,'pending',NULL,$7,$8) RETURNING id::text,prize_id,face_value,created_at,status`,
 [member,key,p.id,p.name,p.value,cost,cfg.active,{weights,revision:cfg.revision}]);
 return {record:rows[0],balance};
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
async function claim(c,member,id,body){
 if(!/^[1-9]\d{0,17}$/.test(id))throw fail(400,'invalid_id');
 const d=(await c.query("SELECT prize_id,status,expires_at FROM nexus_draws WHERE id=$1 AND member_id=$2 AND prize_id LIKE 'vvip-%' FOR UPDATE",[id,member])).rows[0];
 const p=prizes.find(p=>p.id===d?.prize_id);
 if(!p||d.status!=='pending')throw fail(409,'claim_unavailable');
 const contact=delivery(p,body);
 const out=await c.query("UPDATE nexus_draws SET status='claimed',claimed_at=NOW() WHERE id=$1 AND member_id=$2 AND status='pending' AND (expires_at IS NULL OR expires_at>now()) RETURNING id",[id,member]);
 if(!out.rows.length)throw fail(409,'claim_unavailable');
 await c.query("INSERT INTO nexus_vvip_delivery(draw_id,method,contact) VALUES($1,$2,$3)",[id,body.method,contact]);
 return {ok:true,method:body.method};
}
function mount(deps){
 const {app,BASE,guardOrigin,json,route,requireAdmin,dbReady,withTx,adminOnly}=deps;
 beta.mount(deps,{prizes,settings,pick,delivery});
 if(!adminOnly)return;
 // Existing draws read profiles[active]. Keep the stored key stable and expose a single list.
 const shared=cfg=>({revision:cfg.revision,weights:cfg.profiles[cfg.active],prizes,enabled:false});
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
module.exports={mount,schema,save,history,spin,claim,initial,prizes};
