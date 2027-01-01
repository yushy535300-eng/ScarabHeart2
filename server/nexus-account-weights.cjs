'use strict';
const {expandNC,validNC}=require('./nc-draw.cjs');
const {prizes:diamondPrizes}=require('./vvip.cjs');
const defaultAccount='dino0209';
// PostgreSQL BIGSERIAL ids are strings end to end, including above 2^53.
const validMemberId=id=>typeof id==='string'&&/^[1-9]\d{0,18}$/.test(id)&&
 (id.length<19||id<='9223372036854775807');
const activeTZ=lock=>`EXISTS (SELECT 1 FROM tz_whitelist t
 WHERE LOWER(t.username)=LOWER(m.username) AND UPPER(t.platform)='TZ'
  AND t.enabled AND (t.expires_at IS NULL OR t.expires_at>NOW()) ${lock?'FOR SHARE OF t':''})`;
const validRevision=n=>Number.isSafeInteger(n)&&n>=0&&n<Number.MAX_SAFE_INTEGER;
const {validGroup:validArray}=require('./draw-weights.cjs');
function validWeights(kind,a){
 return kind==='nc'?validNC(a):
  validArray(a,diamondPrizes.length)&&a.some(Boolean);
}
function validBody(kind,b,targeted){
 if(!b||typeof b!=='object'||Array.isArray(b)||!Object.hasOwn(b,'enabled')||
    !Object.hasOwn(b,'revision')||typeof b.enabled!=='boolean'||!validRevision(b.revision))return false;
 if(targeted&&(!Object.hasOwn(b,'account')||typeof b.account!=='string'||!b.account.trim()||b.account.length>128))return false;
 const size=Object.keys(b).length-(targeted?1:0);
 return b.enabled?size===3&&Object.hasOwn(b,'weights')&&validWeights(kind,b.weights):size===2;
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

 async function profile(c,kind,id,change,actor){
  // Lock the member first so concurrent first saves serialize even before
  // a config row exists. A new account with a reused name cannot inherit it.
  const {rows:[member]}=await c.query(`SELECT m.id::text AS id,m.username,m.tz_vip_level FROM nexus_members m
   WHERE ${id?'m.id=$1':'m.username=$1'} AND ${activeTZ(!!change)}
   ${change?'FOR UPDATE':'FOR SHARE'} OF m`,[id||defaultAccount]);
  if(!member)throw fail(404,'member_not_found');
  const account=member.username;
  if(id&&change&&change.account!==account)throw fail(409,'account_weights_conflict');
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
  return {account,...(id?{memberId}:{}),kind,enabled,revision,weights:kind==='nc'?expandNC(weights):weights,defaults,prizes};
 }
 const base=BASE+'/admin/account-weights';
 app.get(base+'/members',requireAdmin,route(async(req,res)=>{
  const q=req.query.q??'';
  if(typeof q!=='string'||q.trim().length>128||q.includes('\0'))throw fail(400,'invalid_account');
  const db=await dbReady();
  // Match the stored identity, not just the username in the key. A disabled
  // or previous owner's profile must not be marked as a current override.
  const {rows}=await db.query(`SELECT m.id::text AS id,m.username,
    nc.key IS NOT NULL AS nc,d.key IS NOT NULL AS diamond
   FROM nexus_members m
   LEFT JOIN nexus_config nc ON nc.key='account_weights:tz:'||m.username||':nc'
    AND nc.value @> jsonb_build_object('account',m.username,'memberId',m.id::text,'kind','nc','enabled',true)
   LEFT JOIN nexus_config d ON d.key='account_weights:tz:'||m.username||':diamond'
    AND d.value @> jsonb_build_object('account',m.username,'memberId',m.id::text,'kind','diamond','enabled',true)
   WHERE m.id>0 AND m.username<>'' AND ${activeTZ(false)}
    AND ($1='' OR strpos(LOWER(m.username),LOWER($1))>0)
   ORDER BY (LOWER(m.username)=LOWER($1)) DESC,(nc.key IS NOT NULL OR d.key IS NOT NULL) DESC,
    m.last_login_at DESC NULLS LAST,m.id DESC LIMIT 15`,[q.trim()]);
  res.json({members:rows});
 }));
 for(const kind of ['nc','diamond'])for(const targeted of [false,true]){
  const path=base+'/'+kind+(targeted?'/member/:id':'');
  const target=req=>{
   if(!targeted)return null;
   if(!validMemberId(req.params.id))throw fail(400,'invalid_member_id');
   return req.params.id;
  };
  app.get(path,requireAdmin,route(async(req,res)=>{
   const id=target(req);
   res.json(await withTx(await dbReady(),c=>profile(c,kind,id)));
  }));
  app.post(path,guardOrigin,requireAdmin,json,route(async(req,res)=>{
   const id=target(req);
   if(!validBody(kind,req.body,targeted))throw fail(400,'invalid_weight_profile');
   res.json(await withTx(await dbReady(),c=>profile(c,kind,id,req.body,String(req.nexusAdmin||'root'))));
  }));
 }
}
module.exports={mount};
