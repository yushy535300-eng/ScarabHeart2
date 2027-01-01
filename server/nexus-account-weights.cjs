'use strict';
const {expandNC,validNC}=require('./nc-draw.cjs');
const {prizes:diamondPrizes}=require('./vvip.cjs');
const account='dino0209';
const validRevision=n=>Number.isSafeInteger(n)&&n>=0&&n<Number.MAX_SAFE_INTEGER;
const validArray=(a,length)=>Array.isArray(a)&&a.length===length&&
 Array.from(a).every(n=>Number.isSafeInteger(n)&&n>=0&&n<=1000000);
function validWeights(kind,a){
 return kind==='nc'?validNC(a):
  validArray(a,diamondPrizes.length)&&a.some(Boolean);
}
function validBody(kind,b){
 if(!b||typeof b!=='object'||Array.isArray(b)||!Object.hasOwn(b,'enabled')||
    !Object.hasOwn(b,'revision')||typeof b.enabled!=='boolean'||!validRevision(b.revision))return false;
 const keys=Object.keys(b);
 return b.enabled?keys.length===3&&Object.hasOwn(b,'weights')&&validWeights(kind,b.weights):keys.length===2;
}

function mount({app,BASE,guardOrigin,json,route,requireAdmin,dbReady,withTx,fail,PRIZE_IDS,weightSettings}){
 const invalid=()=>fail(409,'account_weights_invalid');
 async function options(c,kind,member,change){
  if(kind==='diamond'){
   const {rows:[row]}=await c.query("SELECT value FROM nexus_config WHERE key='vvip_settings' FOR SHARE");
   const cfg=row?.value,defaults=cfg?.profiles?.[cfg.active];
   // A newly created, closed wheel can have all-zero shared weights.
   if(!validArray(defaults,diamondPrizes.length))throw invalid();
   return {defaults,prizes:diamondPrizes.map(({id,name,value})=>({id,name,value}))};
  }
  // Match the member's normal GatePulse forVip selection, including V1 fallback.
  const {profiles}=await weightSettings(c);
  const level=[8,5,3,1].find(n=>Number(member.tz_vip_level)>=n&&profiles?.['V'+n])||1;
  const defaults=profiles?.['V'+level];
  if(!validWeights(kind,defaults))throw invalid();
  const {rows}=await c.query(`SELECT id,name,face_value,enabled,stock FROM nexus_prize_catalog
   WHERE art<>'vvip' AND id=ANY($1::text[]) ORDER BY id FOR SHARE`,[PRIZE_IDS]);
  const prizes=PRIZE_IDS.map((id,i)=>{
   const prize=rows.find(p=>p.id===id);
   if(!prize||(change?.enabled&&change.weights[i]>0&&(!prize.enabled||(id!=='none'&&id!=='diamond1'&&prize.stock<=0))))
    throw fail(409,'account_prize_unavailable');
   return {id,name:prize.name,value:prize.face_value};
  });
  return {defaults,prizes};
 }

 async function profile(c,kind,change,actor){
  // Lock the member first so concurrent first saves serialize even before
  // a config row exists. A new account with a reused name cannot inherit it.
  const {rows:[member]}=await c.query(`SELECT m.id::text AS id,m.tz_vip_level FROM nexus_members m
   WHERE m.username=$1 AND EXISTS (SELECT 1 FROM tz_whitelist t WHERE LOWER(t.username)=m.username
    AND UPPER(t.platform)='TZ' AND t.enabled AND (t.expires_at IS NULL OR t.expires_at>NOW()))
   ${change?'FOR UPDATE':'FOR SHARE'} OF m`,[account]);
  if(!member)throw fail(404,'member_not_found');
  const key='account_weights:tz:'+account+':'+kind,memberId=String(member.id);
  const {rows:[row]}=await c.query('SELECT value FROM nexus_config WHERE key=$1'+(change?' FOR UPDATE':''),[key]);
  const old=row?.value;
  if(row&&(!old||old.account!==account||old.memberId!==memberId||old.kind!==kind||
    !validRevision(old.revision)||old.revision===0||typeof old.enabled!=='boolean'||
    (old.enabled?!validWeights(kind,kind==='nc'?expandNC(old.weights):old.weights):old.weights!==null)))throw invalid();
  const current=old||{account,memberId,kind,enabled:false,revision:0,weights:null};
  if(change&&change.revision!==current.revision)throw fail(409,'account_weights_conflict');
  const {defaults,prizes}=await options(c,kind,member,change);
  let result=current;
  if(change){
   result={account,memberId,kind,enabled:change.enabled,revision:current.revision+1,
    weights:change.enabled?change.weights:null};
   await c.query(`INSERT INTO nexus_config(key,value) VALUES($1,$2::jsonb)
    ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=now()`,[key,JSON.stringify(result)]);
   await c.query(`INSERT INTO scarab_admin_audit(actor,action,target,before_data,after_data)
    VALUES($1,$2,$3,$4::jsonb,$5::jsonb)`,[actor,change.enabled?'設定會員抽獎權重':'恢復全站抽獎權重',
    key,old?JSON.stringify(old):null,JSON.stringify(result)]);
  }
  const {enabled,revision,weights}=result;
  return {account,kind,enabled,revision,weights:kind==='nc'?expandNC(weights):weights,defaults,prizes};
 }
 for(const kind of ['nc','diamond']){
  const path=BASE+'/admin/account-weights/'+kind;
  app.get(path,requireAdmin,route(async(_req,res)=>{
   res.json(await withTx(await dbReady(),c=>profile(c,kind)));
  }));
  app.post(path,guardOrigin,requireAdmin,json,route(async(req,res)=>{
   if(!validBody(kind,req.body))throw fail(400,'invalid_weight_profile');
   res.json(await withTx(await dbReady(),c=>profile(c,kind,req.body,String(req.nexusAdmin||'root'))));
  }));
 }
}
module.exports={mount};
