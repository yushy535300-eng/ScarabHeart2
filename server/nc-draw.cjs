'use strict';
const {randomInt}=require('node:crypto');
const wallet=require('./vvip-beta.cjs');
const fail=(status,code)=>Object.assign(new Error(code),{status,code});
// The existing none slot stays at 5. Old global and account profiles are
// read without changing any saved values, revisions or historical snapshots.
const PRIZE_IDS=Object.freeze(['seth1','seth2','seth3','seth4','seth5','none','diamond1']);
function expandNC(weights){
 return Array.isArray(weights)&&weights.length===6?[...weights,0]:weights;
}
function validNC(a){
 return Array.isArray(a)&&a.length===PRIZE_IDS.length&&
  Array.from(a).every(w=>Number.isSafeInteger(w)&&w>=0&&w<=1000000)&&
  a.some((x,i)=>x>0&&PRIZE_IDS[i]!=='none');
}
function weightedCatalog(rows,weights){
 const a=expandNC(weights.profiles[weights.active]);
 if(!validNC(a))throw fail(409,'invalid_weight_profile');
 return rows.map(r=>({...r,weight:a[PRIZE_IDS.indexOf(r.id)]||0}));
}
function available(r){
 return r.enabled&&(r.id==='none'||(r.id==='diamond1'?
   r.art==='diamond1'&&Number(r.face_value)===0:Number(r.stock)>0));
}
function profileReady(rows){
 return rows.some(r=>r.id!=='none'&&r.weight>0)&&rows.filter(r=>r.weight>0).every(available);
}
function pickWeighted(rows,random=randomInt){
 const valid=rows.filter(r=>available(r)&&Number.isSafeInteger(Number(r.weight))&&Number(r.weight)>0&&Number(r.weight)<=1000000);
 const total=valid.reduce((n,r)=>n+Number(r.weight),0);
 if(!total)throw fail(409,'no_prizes');
 let x=random(total);
 for(const r of valid){if(x<Number(r.weight))return r;x-=Number(r.weight)}
 throw fail(503,'draw_unavailable');
}
async function grantDiamond(c,m,draw) {
 wallet.requireMember(m);
 const key='nc-draw:'+draw.id;
 const receipt=await wallet.post(c,m.username,key,'grant',1,'system:nc-draw','diamond1');
 if(receipt.already)throw fail(409,'grant_conflict');
 const linked=await c.query(`UPDATE nexus_jan27_ledger SET draw_id=$1
   WHERE id=$2 AND username=$3 AND draw_id IS NULL AND prize_id='diamond1' AND delta=1`,
   [draw.id,receipt.row.id,m.username]);
 if(linked.rowCount!==1)throw fail(409,'grant_conflict');
 return receipt.balance;
}
// Always invoked inside withTx. A retry after a lost response returns the
// original outcome and current balances without charging or awarding again.
async function drawNC(c,m,rid,{settings,weights}){
 const {rows:[account]}=await c.query('SELECT username,points,tz_vip_level FROM nexus_members WHERE id=$1 FOR UPDATE',[m.id]);
 if(!account||account.username!==m.username)throw fail(403,'login_required');
 const {rows:[prev]}=await c.query("SELECT * FROM nexus_draws WHERE member_id=$1 AND request_id=$2 AND art<>'vvip'",[m.id,rid]);
 if(prev)return {...prev,points:Number(account.points),...(prev.art==='diamond1'?{diamondBalance:await wallet.balance(c,m.username)}:{})};
 const cfg=await settings(c,true);
 if(!cfg.raffleEnabled||!cfg.rules)throw fail(409,'raffle_closed');
 if(Number(account.points)<cfg.raffleCost)throw fail(409,'insufficient_points');
 const w=await weights(c,m,account.tz_vip_level);
 const a=expandNC(w.profiles[w.active]);
 const rows=weightedCatalog((await c.query("SELECT * FROM nexus_prize_catalog WHERE art<>'vvip' ORDER BY id FOR UPDATE")).rows,w);
 if(!profileReady(rows)||a.some((v,i)=>v>0&&!rows.some(r=>r.id===PRIZE_IDS[i])))throw fail(409,'no_verified_stock');
 const won=pickWeighted(rows),gem=won.id==='diamond1';
 const status=gem?'fulfilled':won.id==='none'?'not_won':'pending';
 if(status==='pending'){
  const result=await c.query('UPDATE nexus_prize_catalog SET stock=stock-1 WHERE id=$1 AND stock>0',[won.id]);
  if(result.rowCount!==1)throw fail(409,'no_verified_stock');
 }
 const points=Number(account.points)-cfg.raffleCost;
 const {rows:[draw]}=await c.query(`INSERT INTO nexus_draws(member_id,request_id,prize_id,prize_name,art,face_value,cost,status,
   expires_at,fulfilled_at,weight_profile,weights_snapshot)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,CASE WHEN $8='pending' THEN NOW()+($9::integer*INTERVAL '1 day') ELSE NULL END,
   CASE WHEN $8='fulfilled' THEN NOW() ELSE NULL END,$10,$11::jsonb) RETURNING *`,
   [m.id,rid,won.id,won.name,won.art,Number(won.face_value),cfg.raffleCost,status,cfg.claimDays,w.active,JSON.stringify(a)]);
 await c.query('UPDATE nexus_members SET points=$1 WHERE id=$2',[points,m.id]);
 await c.query('INSERT INTO nexus_ledger(member_id,kind,delta,balance,event_key) VALUES($1,$2,$3,$4,$5)',
   [m.id,'活動抽獎',-cfg.raffleCost,points,'draw:'+rid]);
 if(gem)return {...draw,points,diamondBalance:await grantDiamond(c,m,draw)};
 return {...draw,points};
}
module.exports={PRIZE_IDS,expandNC,validNC,weightedCatalog,profileReady,pickWeighted,available,drawNC};
