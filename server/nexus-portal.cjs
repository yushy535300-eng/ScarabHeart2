'use strict';
const crypto = require('node:crypto');
const express = require('express');
const {SPORTS_ACCESS_SCHEMA,mountSportsAdmin}=require('./nexus-sports-access.cjs');
const { createUrntechSessionHandler } = require('./urntech-session');
const { checkProgram } = require('./program-access.cjs');
const {readTurnover,periodRange,DAILY_REWARDS,WEEKLY_REWARDS,minorAmount}=require('./nexus-tz-turnover.cjs');

const BASE = '/api/nexus';
const ORIGIN = 'https://verification-service-200w.onrender.com';
const COOKIE = '__Host-nexus_session';
const TTL = 6 * 60 * 60;
const APPS = Object.freeze({
 scarab:{id:'scarab-heart',origin:'https://scarabheart2.onrender.com'},
 mt:{id:'baccarat-helper',origin:'https://mt-assistant-web-v3.onrender.com'},
 auto:{id:'autobac',origin:'https://autotable-o6a2.onrender.com'},
 metrix:{id:null,origin:'https://dg-shenshou.onrender.com'}
});
const DEFAULT_REWARDS = [5,5,10,10,20,20,40];
const PRIZE_IDS=['seth1','seth2','seth3','seth4','seth5','none'];
const PROFILES=Object.freeze({V1:[63,28,19,9,1,5],V3:[38,43,23,11,1,4],V5:[18,40,43,12,3,3],V8:[3,6,40,45,15,2]});
const DEFAULT_WEIGHTS={active:'V1',profiles:PROFILES};
const ART = new Set(['seth1','seth2','seth3','seth4','seth5','none']);
const SCHEMA = `
${SPORTS_ACCESS_SCHEMA}
CREATE TABLE IF NOT EXISTS nexus_members (
 id BIGSERIAL PRIMARY KEY, username TEXT NOT NULL UNIQUE, nickname TEXT NOT NULL DEFAULT '',
 points INTEGER NOT NULL DEFAULT 0 CHECK(points>=0), streak INTEGER NOT NULL DEFAULT 0,
 last_checkin DATE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE nexus_members ADD COLUMN IF NOT EXISTS tz_vip_level INTEGER;
ALTER TABLE nexus_members ADD COLUMN IF NOT EXISTS tz_vip_synced_at TIMESTAMPTZ;
CREATE TABLE IF NOT EXISTS nexus_policy_versions (version TEXT PRIMARY KEY, terms TEXT NOT NULL, privacy TEXT NOT NULL, draft BOOLEAN NOT NULL DEFAULT FALSE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
CREATE TABLE IF NOT EXISTS nexus_policy_consents (member_id BIGINT NOT NULL REFERENCES nexus_members(id), version TEXT NOT NULL REFERENCES nexus_policy_versions(version), accepted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY(member_id,version));
CREATE TABLE IF NOT EXISTS nexus_sessions (
 token_hash TEXT PRIMARY KEY, member_id BIGINT NOT NULL REFERENCES nexus_members(id),
 encrypted_platform_token TEXT, expires_at TIMESTAMPTZ NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS nexus_sessions_member ON nexus_sessions(member_id);
-- Login history must outlive logout and session cleanup. Both events below
-- were written by the login transaction. A pre-credited member may have neither.
ALTER TABLE nexus_members ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ;
UPDATE nexus_members AS m SET last_login_at=known.login_at
FROM (
 SELECT member_id,MAX(login_at) AS login_at FROM (
   SELECT member_id,created_at AS login_at FROM nexus_sessions
   UNION ALL
   SELECT member_id,accepted_at FROM nexus_policy_consents
 ) AS events GROUP BY member_id
) AS known WHERE m.id=known.member_id AND (m.last_login_at IS NULL OR m.last_login_at<known.login_at);
CREATE TABLE IF NOT EXISTS nexus_ledger (
 id BIGSERIAL PRIMARY KEY, member_id BIGINT NOT NULL REFERENCES nexus_members(id),
 kind TEXT NOT NULL, delta INTEGER NOT NULL, balance INTEGER NOT NULL CHECK(balance>=0),
 event_key TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), UNIQUE(member_id,event_key)
);
CREATE TABLE IF NOT EXISTS nexus_prize_catalog (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, art TEXT NOT NULL,
 face_value INTEGER NOT NULL DEFAULT 0 CHECK(face_value>=0),
 stock INTEGER NOT NULL DEFAULT 0 CHECK(stock>=0), weight INTEGER NOT NULL DEFAULT 1 CHECK(weight>=0),
 enabled BOOLEAN NOT NULL DEFAULT FALSE, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS nexus_config (
 key TEXT PRIMARY KEY, value JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS nexus_draws (
 id BIGSERIAL PRIMARY KEY, member_id BIGINT NOT NULL REFERENCES nexus_members(id),
 request_id TEXT NOT NULL, prize_id TEXT NOT NULL REFERENCES nexus_prize_catalog(id),
 prize_name TEXT NOT NULL, art TEXT NOT NULL, face_value INTEGER NOT NULL DEFAULT 0 CHECK(face_value>=0), cost INTEGER NOT NULL CHECK(cost>0),
 status TEXT NOT NULL CHECK(status IN ('not_won','pending','claimed','fulfilled','expired','cancelled')),
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), expires_at TIMESTAMPTZ,
 claimed_at TIMESTAMPTZ, fulfilled_at TIMESTAMPTZ, cancelled_at TIMESTAMPTZ, cancel_reason TEXT, weight_profile TEXT, weights_snapshot JSONB, UNIQUE(member_id,request_id)
);
CREATE TABLE IF NOT EXISTS nexus_turnover_claims (
 id BIGSERIAL PRIMARY KEY, member_id BIGINT NOT NULL REFERENCES nexus_members(id),
 period_kind TEXT NOT NULL CHECK(period_kind IN ('day','week')), period_start DATE NOT NULL,
 threshold NUMERIC(17,4) NOT NULL CHECK(threshold>0), nc INTEGER NOT NULL CHECK(nc>0),
 valid_turnover NUMERIC(17,4) NOT NULL CHECK(valid_turnover>=threshold),
 observed_at TIMESTAMPTZ NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 UNIQUE(member_id,period_kind,period_start,threshold)
);
CREATE TABLE IF NOT EXISTS nexus_feed_snapshots (
 provider TEXT PRIMARY KEY CHECK(provider IN ('ATG','MT','DG')), observed_at TIMESTAMPTZ NOT NULL,
 payload JSONB NOT NULL, received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS nexus_launch_tickets (
 ticket_hash TEXT PRIMARY KEY, session_hash TEXT NOT NULL REFERENCES nexus_sessions(token_hash) ON DELETE CASCADE,
 app_id TEXT NOT NULL, expires_at TIMESTAMPTZ NOT NULL, used_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS nexus_tickets_exp ON nexus_launch_tickets(expires_at);
ALTER TABLE nexus_prize_catalog ADD COLUMN IF NOT EXISTS face_value INTEGER NOT NULL DEFAULT 0 CHECK(face_value>=0);
ALTER TABLE nexus_draws ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;
ALTER TABLE nexus_draws ADD COLUMN IF NOT EXISTS cancel_reason TEXT;
ALTER TABLE nexus_draws ADD COLUMN IF NOT EXISTS admin_status_text TEXT;
CREATE TABLE IF NOT EXISTS scarab_admin_audit(id BIGSERIAL PRIMARY KEY,actor TEXT NOT NULL,action TEXT NOT NULL,target TEXT,before_data JSONB,after_data JSONB,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
ALTER TABLE nexus_draws ADD COLUMN IF NOT EXISTS weight_profile TEXT;
ALTER TABLE nexus_draws ADD COLUMN IF NOT EXISTS weights_snapshot JSONB;
ALTER TABLE nexus_draws ADD COLUMN IF NOT EXISTS face_value INTEGER NOT NULL DEFAULT 0 CHECK(face_value>=0);
${require('./diamond-missions.cjs').schema}
${require('./vvip.cjs').schema}
`;
const DEFAULT_CONFIG = {checkinEnabled:false,rewards:DEFAULT_REWARDS,raffleEnabled:false,raffleCost:20,claimDays:14,rules:''};
const DEFAULT_TURNOVER={dailyEnabled:true,weeklyEnabled:true,daily:DAILY_REWARDS,weekly:WEEKLY_REWARDS};
const draftPrizes = [
 ['seth1','聖甲刮卡','seth1',68],['seth2','神諭扭蛋','seth2',128],['seth3','法老之賞','seth3',288],
 ['seth4','神殿秘盒','seth4',688],['seth5','王者卡包','seth5',1288],['none','銘謝惠顧','none',0]
];
const jobs = new WeakMap();
const fail=(status,code)=>Object.assign(new Error(code),{status,code});
const hash=v=>crypto.createHash('sha256').update(v).digest('hex');
const random=()=>crypto.randomBytes(32).toString('base64url');
const str=(v,n=128)=>typeof v==='string'&&v.trim().length<=n?v.trim():'';
const int=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const cleanAccount=v=>str(v,128).toLowerCase();
function sameSecret(a,b){return typeof a==='string'&&typeof b==='string'&&!!b&&crypto.timingSafeEqual(Buffer.from(hash(a)),Buffer.from(hash(b)))}
function checkDate(d){return d?new Date(d).toISOString().slice(0,10):'';}
function taipeiDay(d=new Date()){return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).format(d)}
function validIdentityUrl(raw){try{const u=new URL(raw);return u.protocol==='https:'&&['shy9453.tz6868.com','www.tz6868.com','tz6868.com'].includes(u.hostname)&&!u.port&&!u.username&&!u.password&&!u.search&&!u.hash&&u.pathname!=='/'?u:null}catch{return null}}
function safeIdentityPath(raw){return typeof raw==='string'&&/^[A-Za-z_][\w]*(?:\.[A-Za-z_][\w]*){0,5}$/.test(raw)&&!raw.split('.').some(x=>['__proto__','constructor','prototype'].includes(x))?raw:''}
function readPath(obj,path){return path.split('.').reduce((v,k)=>v&&Object.prototype.hasOwnProperty.call(v,k)?v[k]:undefined,obj)}
function authReady(env=process.env){return !!(env.URNTECH_LOGIN_KEY?.trim()&&validIdentityUrl(env.NEXUS_TZ_IDENTITY_URL)&&safeIdentityPath(env.NEXUS_TZ_IDENTITY_PATH)&&encKey(env));}
async function verifyPlatformIdentity(token,account,{env=process.env,fetchImpl=fetch,returnDetails=false}={}){
 const u=validIdentityUrl(env.NEXUS_TZ_IDENTITY_URL),p=safeIdentityPath(env.NEXUS_TZ_IDENTITY_PATH);
 if(!u||!p) throw fail(503,'identity_unconfigured');
 if(typeof token!=='string'||token.length<16||token.length>8192||/[\r\n]/.test(token))throw fail(400,'invalid_token');
 let response;try{response=await fetchImpl(u.href,{method:'GET',redirect:'error',signal:AbortSignal.timeout(10000),headers:{Accept:'application/json',Authorization:'Bearer '+token}})}catch{throw fail(503,'identity_unreachable')}
 if(response.status===401||response.status===403)throw fail(401,'invalid_token');
 if(!response.ok)throw fail(503,'identity_unavailable');
 let d;try{d=await response.json()}catch{throw fail(503,'invalid_identity_response')}
 if(!d||typeof d!=='object'||(d.code!==undefined&&Number(d.code)!==200)||d.ok===false||d.success===false)throw fail(401,'invalid_token');
 const actual=cleanAccount(readPath(d,p));if(!actual||actual!==account)throw fail(401,'identity_mismatch');
 const raw=d?.data?.user_level;const vip=typeof raw==='number'&&Number.isSafeInteger(raw)&&raw>=0?raw:null;
 return returnDetails?{account:actual,vip}:actual;
}
function encKey(env=process.env){const s=env.NEXUS_TOKEN_ENCRYPTION_KEY||'';if(!/^[0-9a-f]{64}$/i.test(s))return null;return Buffer.from(s,'hex')}
function sealToken(token,key){if(!key)return null;const nonce=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',key,nonce);return Buffer.concat([nonce,c.update(token,'utf8'),c.final(),c.getAuthTag()]).toString('base64url')}
function openToken(value,key){if(!key||typeof value!=='string')throw fail(503,'sso_not_configured');const b=Buffer.from(value,'base64url');if(b.length<29)throw fail(503,'sso_not_configured');const d=crypto.createDecipheriv('aes-256-gcm',key,b.subarray(0,12));d.setAuthTag(b.subarray(b.length-16));return Buffer.concat([d.update(b.subarray(12,b.length-16)),d.final()]).toString('utf8')}
function readCookie(req){return String(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(COOKIE+'='))?.slice(COOKIE.length+1)||''}
function setSessionCookie(res,t,maxAge=TTL){res.cookie(COOKIE,t,{maxAge:maxAge*1000,httpOnly:true,secure:true,sameSite:'lax',path:'/'})}
function clearSessionCookie(res){res.clearCookie(COOKIE,{httpOnly:true,secure:true,sameSite:'lax',path:'/'})}

function pickWeighted(rows,randomInt=crypto.randomInt){const valid=rows.filter(r=>r.enabled&&int(Number(r.weight),1,1000000)&&(r.id==='none'||Number(r.stock)>0));const n=valid.reduce((a,r)=>a+Number(r.weight),0);if(!n)throw fail(409,'no_prizes');let x=randomInt(n);for(const r of valid){if(x<Number(r.weight))return r;x-=Number(r.weight)}throw fail(503,'draw_unavailable')}
function configValue(v){if(!v||typeof v!=='object'||typeof v.checkinEnabled!=='boolean'||typeof v.raffleEnabled!=='boolean'||!Array.isArray(v.rewards)||v.rewards.length!==7||!v.rewards.every(x=>int(x,1,10000))||!int(v.raffleCost,1,100000)||!int(v.claimDays,1,365)||typeof v.rules!=='string'||v.rules.length>8000)throw fail(400,'invalid_settings');if(v.raffleEnabled&&!v.rules.trim())throw fail(400,'rules_required');return {checkinEnabled:v.checkinEnabled,rewards:v.rewards,raffleEnabled:v.raffleEnabled,raffleCost:v.raffleCost,claimDays:v.claimDays,rules:v.rules.trim()}}
function prizeValue(v){if(!v||!str(v.name,80)||!ART.has(v.art)||typeof v.enabled!=='boolean'||!int(v.stock,0,100000)||!int(v.weight,0,1000000))throw fail(400,'invalid_prize');return {name:str(v.name,80),art:v.art,enabled:v.enabled,stock:v.stock,weight:v.weight}}
function imageUrl(s,provider,env){if(!s)return null;try{const u=new URL(s);const hosts=(env.NEXUS_DEALER_IMAGE_HOSTS||'ds.ofalive99.net').split(',').map(x=>x.trim().toLowerCase()).filter(Boolean);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&hosts.includes(u.hostname)&&u.href.length<1200?u.href:null}catch{return null}}
function normalizeFeed(provider,body,env=process.env,now=Date.now()){
 if(!['ATG','MT','DG'].includes(provider)||!body||!Array.isArray(body.rows)||body.rows.length>250||typeof body.observedAt!=='string')throw fail(400,'invalid_feed');
 const ms=Date.parse(body.observedAt);if(!Number.isFinite(ms)||ms>now+15000||ms<now-180000)throw fail(400,'stale_feed');
 const shown=new Set();const rows=body.rows.map(row=>{
  if(!row||typeof row!=='object')throw fail(400,'invalid_row');
  const id=str(row.id,40);if(!id||!/^[\w-]+$/.test(id)||shown.has(id))throw fail(400,'invalid_row');shown.add(id);
  if(provider==='ATG'){
   if(!['賽特一代','賽特二代'].includes(row.game))throw fail(400,'invalid_game');
   const rate=x=>x==null?null:typeof x==='number'&&Number.isFinite(x)&&x>=0&&x<=100000?x:undefined;
   const today=rate(row.today),long=rate(row.long);if(today===undefined||long===undefined)throw fail(400,'invalid_rate');
   return {id,game:row.game,today,long}
  }
  if(!['bank','player','tie'].every(k=>int(row[k],0,10000)))throw fail(400,'invalid_count');
  const roads={};for(const k of ['bigEye','small','cockroach']){const v=row.roads?.[k]??null;if(v!==null&&!['紅','藍'].includes(v))throw fail(400,'invalid_road');roads[k]=v}
  return {id,provider,dealerName:str(row.dealerName,80),dealerPhoto:imageUrl(row.dealerPhoto,provider,env),bank:row.bank,player:row.player,tie:row.tie,roads}
 });return {observedAt:new Date(ms).toISOString(),rows};
}
async function ensureSchema(db){
 if(!db)throw fail(503,'database_unavailable');if(jobs.has(db))return jobs.get(db);
 const job=withTx(db,async c=>{await c.query('SELECT pg_advisory_xact_lock(1948212018)');await c.query(SCHEMA);await c.query('INSERT INTO nexus_policy_versions(version,terms,privacy,draft) VALUES($1,$2,$3,true) ON CONFLICT(version) DO NOTHING',["1.0-draft","服務範圍\n天眼 Nexus 提供會員登入、遊戲資訊與數據整理、應用程式入口及會員活動。第三方平台服務另受其自身規範約束。\n\n使用資格與帳戶\n使用者須符合所在地法令及相關平台的年齡與資格要求，並僅使用本人有權使用的帳戶。不得冒用他人身分、共享憑證、干擾服務或利用漏洞。\n\n資訊與風險\n數據可能延遲、不完整或中斷，僅供參考，不代表預測結果或獲利保證。請自行評估風險，不應以遊戲作為收入來源。\n\n會員活動\nNC 幣、任務、抽獎及獎品依各活動公布的資格、成本、機率、庫存與領取期限辦理。不得以未公布的條件追溯變更已取得的權益。\n\n服務異常與爭議\n如遇異常或帳務爭議，請透過客服提出紀錄供查核。服務限制、停止或變更不得排除依法享有的權利。\n\n條款更新\n重大變更應於生效前公告，並依法取得必要同意。適用法律與消費者法定權利不因本條款而受排除。","蒐集目的與資料\n為驗證身分、提供會員服務、同步 VIP、計算任務及處理帳務，可能處理 TZ 帳號、會員識別碼、暱稱、VIP 等級、授權憑證、有效流水、NC 幣及活動紀錄。\n\n登入與第三方服務\n登入透過 TZ 授權流程進行，密碼用於登入驗證；天眼後端使用授權憑證取得必要資料。第三方平台依其自身政策處理資料。\n\n資料利用與接收者\n資料用於身分驗證、服務運作、活動核算、安全維護及客服。必要時由授權平台、主機與資料庫服務商處理，或依合法要求提供。\n\n保存與安全\n資料依服務必要性、帳務爭議及法定義務保存。實際保存期限與跨境處理地區須由營運方確認公告。應限制資料存取並採取適當安全措施。\n\n使用者權利\n您可透過客服提出查詢、閱覽、複製、更正、停止蒐集處理利用或刪除等依法享有的權利；必要資料未提供可能影響服務使用。\n\n聯絡及政策更新\n如對資料處理有疑問，可透過天眼客服入口聯繫。正式營運主體、聯絡方式、保存期間及政策生效日期須於正式發布前確認。"]);await c.query("INSERT INTO nexus_config(key,value) VALUES('policy_current',to_jsonb('1.0-draft'::text)) ON CONFLICT(key) DO NOTHING");await c.query('INSERT INTO nexus_config(key,value) VALUES($1,$2::jsonb) ON CONFLICT(key) DO NOTHING',['activity',JSON.stringify(DEFAULT_CONFIG)]);const checkinUpdate=await c.query("INSERT INTO nexus_config(key,value) VALUES('checkin_rewards_20261223_v2','true'::jsonb) ON CONFLICT(key) DO NOTHING RETURNING key");if(checkinUpdate.rowCount)await c.query("UPDATE nexus_config SET value=jsonb_set(value,'{rewards}',$1::jsonb,true),updated_at=NOW() WHERE key='activity'",[JSON.stringify(DEFAULT_REWARDS)]);await c.query('INSERT INTO nexus_config(key,value) VALUES($1,$2::jsonb) ON CONFLICT(key) DO NOTHING',['turnover',JSON.stringify(DEFAULT_TURNOVER)]);const activation=await c.query("INSERT INTO nexus_config(key,value) VALUES('turnover_activation_v1','true'::jsonb) ON CONFLICT(key) DO NOTHING RETURNING key");if(activation.rowCount)await c.query("UPDATE nexus_config SET value=value || jsonb_build_object('dailyEnabled',jsonb_array_length(COALESCE(value->'daily','[]'::jsonb))>0,'weeklyEnabled',jsonb_array_length(COALESCE(value->'weekly','[]'::jsonb))>0),updated_at=NOW() WHERE key='turnover'");await c.query('INSERT INTO nexus_config(key,value) VALUES($1,$2::jsonb) ON CONFLICT(key) DO NOTHING',['weights',JSON.stringify(DEFAULT_WEIGHTS)]);for(const p of draftPrizes)await c.query('INSERT INTO nexus_prize_catalog(id,name,art,face_value) VALUES($1,$2,$3,$4) ON CONFLICT(id) DO NOTHING',p)});
 jobs.set(db,job);try{await job}catch(e){jobs.delete(db);throw e}
}
async function withTx(db,fn){const c=await db.connect();try{await c.query('BEGIN');const r=await fn(c);await c.query('COMMIT');return r}catch(e){await c.query('ROLLBACK').catch(()=>{});throw e}finally{c.release()}}
async function settings(db,lock=false){return (await db.query("SELECT value FROM nexus_config WHERE key='activity'"+(lock?' FOR UPDATE':''))).rows[0]?.value||DEFAULT_CONFIG}
async function currentPolicy(db,lock=false){return (await db.query("SELECT p.* FROM nexus_config c JOIN nexus_policy_versions p ON p.version=c.value#>>'{}' WHERE c.key='policy_current'"+(lock?' FOR UPDATE OF c':''))).rows[0]}
async function weightSettings(db,lock=false){return (await db.query("SELECT value FROM nexus_config WHERE key='weights'"+(lock?' FOR UPDATE':''))).rows[0]?.value||DEFAULT_WEIGHTS}
function validateWeights(v){if(!v||!Object.hasOwn(PROFILES,v.active)||!v.profiles||typeof v.profiles!=='object')throw fail(400,'invalid_weight_profile');const profiles={};for(const key of Object.keys(PROFILES)){const a=v.profiles[key];if(!Array.isArray(a)||a.length!==6||!a.every(w=>int(w,0,1000000))||a.slice(0,5).reduce((n,x)=>n+x,0)<=0)throw fail(400,'invalid_weight_profile');profiles[key]=[...a]}return {active:v.active,profiles}}
function weightedCatalog(rows,weights){const a=weights.profiles[weights.active];return rows.map(r=>({...r,weight:a[PRIZE_IDS.indexOf(r.id)]||0}))}
function profileReady(rows){return rows.some(r=>r.id!=='none'&&r.weight>0)&&rows.filter(r=>r.weight>0).every(r=>r.enabled&&(r.id==='none'||Number(r.stock)>0))}
async function publicActivity(db){const [cfg,cat,w]=await Promise.all([settings(db),catalog(db),weightSettings(db)]);const rows=weightedCatalog(cat,w),sum=rows.reduce((a,r)=>a+r.weight,0),ready=profileReady(rows);return {config:{...cfg,raffleEnabled:cfg.raffleEnabled&&ready},catalog:publicCatalog(rows).map(r=>({...r,weight:rows.find(x=>x.id===r.id).weight,probability:sum?rows.find(x=>x.id===r.id).weight/sum:0})),profile:w.active}}
async function turnoverSettings(db,lock=false){return (await db.query("SELECT value FROM nexus_config WHERE key='turnover'"+(lock?' FOR UPDATE':''))).rows[0]?.value||DEFAULT_TURNOVER}
function validateTurnoverSettings(v){
 if(!v||typeof v.dailyEnabled!=='boolean'||typeof v.weeklyEnabled!=='boolean')throw fail(400,'invalid_turnover_settings');
 function tiers(rows){if(!Array.isArray(rows)||rows.length>20)throw fail(400,'invalid_turnover_tiers');let last=0;return rows.map(r=>{if(!r||!int(r.threshold,1,1000000000)||!int(r.nc,1,100000)||r.threshold<=last)throw fail(400,'invalid_turnover_tiers');last=r.threshold;return {threshold:r.threshold,nc:r.nc}})}
 const daily=tiers(v.daily),weekly=tiers(v.weekly);if(v.dailyEnabled&&!daily.length||v.weeklyEnabled&&!weekly.length)throw fail(400,'turnover_tiers_required');
 return {dailyEnabled:v.dailyEnabled,weeklyEnabled:v.weeklyEnabled,daily,weekly}
}
async function catalog(db){return (await db.query('SELECT id,name,art,face_value,stock,weight,enabled FROM nexus_prize_catalog WHERE art<>\'vvip\' ORDER BY id')).rows}
async function grants(db,username){const result={};for(const [key,app] of Object.entries(APPS)) result[key]=!!(app.id&&await checkProgram(db,username,'TZ',app.id));return result}
async function authorized(db,username){const a=await grants(db,username);if(!Object.values(a).some(Boolean))throw fail(403,'not_authorized');return a}
function publicCatalog(rows){return rows.map(({id,name,art,face_value,enabled,stock})=>({id,name,art,amount:Number(face_value),available:enabled&&(id==='none'||Number(stock)>0)}))}
function route(fn){return (req,res)=>Promise.resolve().then(()=>fn(req,res)).catch(e=>{if(!res.headersSent)res.status(e.status||503).json({error:e.code&&typeof e.code==='string'&&e.status?e.code:'service_unavailable'});if(!e.status)console.warn('[nexus] operation failed',e.code||e.name)})}
function registerNexusPortal(app,{getPool,requireAdmin,ensureWhitelist,env=process.env,fetchImpl=fetch,origin=ORIGIN,adminOnly=false}){
 const guardOrigin=(req,res,next)=>{if(!(Array.isArray(origin)?origin:[origin]).includes(req.get("origin")))return res.status(403).json({error:"origin_denied"});next()};
 const json=express.json({limit:'256kb'});let rate=new Map();
 const dbReady=async()=>{const db=getPool();await ensureSchema(db);return db};
 const limits=(key,n=8,ms=60000)=>{const now=Date.now();for(const [k,v] of rate)if(v.until<=now)rate.delete(k);const e=rate.get(key)||{n:0,until:now+ms};if(e.n>=n)throw fail(429,'rate_limited');e.n++;rate.set(key,e)};
 async function member(req,required=true){const t=readCookie(req);if(!/^[a-zA-Z0-9_-]{43}$/.test(t)){if(required)throw fail(401,'login_required');return null}const db=await dbReady();const row=(await db.query('SELECT m.*,s.token_hash,s.encrypted_platform_token,s.expires_at FROM nexus_sessions s JOIN nexus_members m ON m.id=s.member_id WHERE s.token_hash=$1 AND s.expires_at>NOW()',[hash(t)])).rows[0];if(!row){if(required)throw fail(401,'login_required');return null}const allowed=await authorized(db,row.username);return {...row,allowed,db}}
 async function view(m){const [l,d,activity]=await Promise.all([
 m.db.query('SELECT kind,delta,balance,created_at FROM nexus_ledger WHERE member_id=$1 ORDER BY id DESC LIMIT 100',[m.id]),
 m.db.query("SELECT id,prize_id,prize_name,art,face_value,CASE WHEN status='pending' AND expires_at<=NOW() THEN 'expired' ELSE status END AS status,created_at,expires_at FROM nexus_draws WHERE member_id=$1 AND art<>'vvip' ORDER BY id DESC LIMIT 100",[m.id]),
 publicActivity(m.db)]);return {authenticated:true,username:m.username,nickname:m.nickname||m.username,tzVipLevel:m.tz_vip_level,tzVipSyncedAt:m.tz_vip_synced_at,points:Number(m.points),streak:Number(m.streak),checkDate:checkDate(m.last_checkin),grants:m.allowed,...activity,history:l.rows.map(x=>({kind:x.kind,delta:Number(x.delta),balance:Number(x.balance),at:x.created_at})),prizes:d.rows.map(x=>({...x,id:String(x.id)}))}}
 app.use(BASE,(_req,res,next)=>{res.set("Cache-Control","no-store");res.set("X-Content-Type-Options","nosniff");next()});
 // Trusted server-to-server identity verification; never accept browser-supplied identity data.
 const central=require('./nexus-central-identity.cjs');
 app.post(BASE+'/internal/identity',express.json({limit:'16kb'}),route(async(req,res)=>{
  const secret=central.secretOf(env);
  const input=central.authenticateRequest(req.body,secret,req.get('X-Nexus-Identity-Signature'));
  limits('central-identity:global',240);
  await ensureWhitelist();
  const db=getPool();if(!db)throw fail(503,'service_unavailable');
  const permitted=(await db.query("SELECT 1 FROM tz_whitelist WHERE LOWER(username)=$1 AND UPPER(platform)='TZ' AND enabled=TRUE AND (expires_at IS NULL OR expires_at>NOW()) LIMIT 1",[input.account])).rows[0];
  if(!permitted)throw fail(403,'not_authorized');
  const identity=await central.verifyProvider(input.token,input.account,{fetchImpl,includeBalance:input.includeBalance,session:input.session,identityUrl:input.identityUrl,identityPath:input.identityPath});
  res.json(central.signResult(identity,input,secret));
 }));
 require('./vvip.cjs').mount({app,BASE,guardOrigin,json,route,member,limits,requireAdmin,dbReady,withTx,adminOnly});
 require('./diamond-missions.cjs').mount({app,BASE,guardOrigin,json,route,member,limits,requireAdmin,dbReady,withTx,adminOnly,read:null});
 if(adminOnly)require('./nexus-account-weights.cjs').mount({app,BASE,guardOrigin,json,route,requireAdmin,dbReady,withTx,fail,PRIZE_IDS,weightSettings});
 if(!adminOnly){
 const challenge=createUrntechSessionHandler(async account=>{try{await ensureWhitelist();const db=await dbReady();await authorized(db,cleanAccount(account));return {allowed:true,platform:'TZ'}}catch(e){return {allowed:false,reason:e.status===403?'not_whitelisted':'database_unavailable'}}});
 app.get(BASE+'/health',route(async(_req,res)=>{await dbReady();res.json({ok:true,database:true,identityConfigured:authReady(env),sdkConfigured:!!env.URNTECH_LOGIN_KEY,version:1})}));
 app.get(BASE+'/public',route(async(_req,res)=>{const db=await dbReady();res.json({authReady:authReady(env),...await publicActivity(db),policy:await currentPolicy(db)})}));
 app.post(BASE+'/auth/challenge',guardOrigin,json,(req,res,next)=>{if(!authReady(env))return res.status(503).json({error:'identity_unconfigured'});next()},challenge);
 app.post(BASE+'/auth/login',guardOrigin,json,route(async(req,res)=>{const account=cleanAccount(req.body?.account);if(!account)throw fail(400,'invalid_account');limits('auth:'+hash(account));limits('auth:global',80);if(!authReady(env))throw fail(503,'identity_unconfigured');await ensureWhitelist();const db=await dbReady();await authorized(db,account);const identity=await verifyPlatformIdentity(req.body.token,account,{env,fetchImpl,returnDetails:true});const t=random(),k=encKey(env),sealed=k?sealToken(req.body.token,k):null;
  await withTx(db,async c=>{const policy=await currentPolicy(c,true);if(req.body?.policyAccepted!==true||req.body?.policyVersion!==policy.version)throw fail(409,'policy_consent_required');const m=(await c.query('INSERT INTO nexus_members(username,tz_vip_level,tz_vip_synced_at,last_login_at) VALUES($1,$2,CASE WHEN $2::integer IS NOT NULL THEN NOW() ELSE NULL END,NOW()) ON CONFLICT(username) DO UPDATE SET last_login_at=GREATEST(nexus_members.last_login_at,EXCLUDED.last_login_at),tz_vip_level=COALESCE(EXCLUDED.tz_vip_level,nexus_members.tz_vip_level),tz_vip_synced_at=COALESCE(EXCLUDED.tz_vip_synced_at,nexus_members.tz_vip_synced_at) RETURNING id',[account,identity.vip])).rows[0];await c.query('INSERT INTO nexus_policy_consents(member_id,version) VALUES($1,$2) ON CONFLICT DO NOTHING',[m.id,policy.version]);await c.query('DELETE FROM nexus_sessions WHERE token_hash=$1 OR expires_at<=NOW()',[hash(readCookie(req))]);await c.query("INSERT INTO nexus_sessions(token_hash,member_id,encrypted_platform_token,expires_at) VALUES($1,$2,$3,NOW()+INTERVAL '6 hours')",[hash(t),m.id,sealed])});setSessionCookie(res,t);res.json({ok:true})}));
 app.get(BASE+'/me',route(async(req,res)=>{const m=await member(req,false);if(!m)return res.json({authenticated:false});res.json(await view(m))}));
 app.post(BASE+'/auth/logout',guardOrigin,json,route(async(req,res)=>{const t=readCookie(req);if(t){const db=await dbReady();await db.query('DELETE FROM nexus_sessions WHERE token_hash=$1',[hash(t)])}clearSessionCookie(res);res.json({ok:true})}));
 app.post(BASE+'/profile',guardOrigin,json,route(async(req,res)=>{const m=await member(req);const name=str(req.body?.nickname,20);if(!name||/[<>\x00-\x1f]/.test(name))throw fail(400,'invalid_nickname');await m.db.query('UPDATE nexus_members SET nickname=$1 WHERE id=$2',[name,m.id]);res.json({ok:true})}));
 app.post(BASE+'/checkin',guardOrigin,json,route(async(req,res)=>{const m=await member(req);const out=await withTx(m.db,async c=>{const cfg=await settings(c);if(!cfg.checkinEnabled)throw fail(409,'checkin_closed');const x=(await c.query('SELECT points,streak,last_checkin FROM nexus_members WHERE id=$1 FOR UPDATE',[m.id])).rows[0];const day=taipeiDay(),y=taipeiDay(new Date(Date.now()-86400000));if(checkDate(x.last_checkin)===day)return {already:true,points:Number(x.points),streak:Number(x.streak)};const streak=checkDate(x.last_checkin)===y?Number(x.streak)+1:1;const reward=cfg.rewards[(streak-1)%7],balance=Number(x.points)+reward;await c.query('UPDATE nexus_members SET points=$1,streak=$2,last_checkin=$3::date WHERE id=$4',[balance,streak,day,m.id]);await c.query('INSERT INTO nexus_ledger(member_id,kind,delta,balance,event_key) VALUES($1,$2,$3,$4,$5)',[m.id,'每日簽到',reward,balance,'checkin:'+day]);return {already:false,points:balance,streak,reward}});res.json(out)}));
 app.post(BASE+'/draw',guardOrigin,json,route(async(req,res)=>{const m=await member(req);limits('nc-draw:'+m.id,90);const rid=require('./vvip.cjs').drawRequestId(req.body,m,'nc');
 const out=await withTx(m.db,async c=>{const x=(await c.query('SELECT points FROM nexus_members WHERE id=$1 FOR UPDATE',[m.id])).rows[0];const prev=(await c.query('SELECT * FROM nexus_draws WHERE member_id=$1 AND request_id=$2',[m.id,rid])).rows[0];if(prev)return {...prev,points:Number(x.points)};const cfg=await settings(c,true);if(!cfg.raffleEnabled||!cfg.rules)throw fail(409,'raffle_closed');if(Number(x.points)<cfg.raffleCost)throw fail(409,'insufficient_points');const w=await weightSettings(c,true);const rows=weightedCatalog((await c.query('SELECT * FROM nexus_prize_catalog WHERE art<>\'vvip\' ORDER BY id FOR UPDATE')).rows,w);if(!profileReady(rows))throw fail(409,'no_verified_stock');const won=pickWeighted(rows);const isWin=won.id!=='none';if(isWin)await c.query('UPDATE nexus_prize_catalog SET stock=stock-1 WHERE id=$1 AND stock>0',[won.id]);const bal=Number(x.points)-cfg.raffleCost;const draw=(await c.query("INSERT INTO nexus_draws(member_id,request_id,prize_id,prize_name,art,face_value,cost,status,expires_at,weight_profile,weights_snapshot) VALUES($1,$2,$3,$4,$5,$6,$7,$8,CASE WHEN $8='pending' THEN NOW()+($9::integer*INTERVAL '1 day') ELSE NULL END,$10,$11::jsonb) RETURNING *",[m.id,rid,won.id,won.name,won.art,Number(won.face_value),cfg.raffleCost,isWin?'pending':'not_won',cfg.claimDays,w.active,JSON.stringify(w.profiles[w.active])])).rows[0];await c.query('UPDATE nexus_members SET points=$1 WHERE id=$2',[bal,m.id]);await c.query('INSERT INTO nexus_ledger(member_id,kind,delta,balance,event_key) VALUES($1,$2,$3,$4,$5)',[m.id,'活動抽獎',-cfg.raffleCost,bal,'draw:'+rid]);return {...draw,points:bal}});res.json({id:String(out.id),name:out.prize_name,art:out.art,amount:Number(out.face_value),status:out.status,points:out.points,expiresAt:out.expires_at})}));
 app.post(BASE+'/prizes/:id/claim',guardOrigin,json,route(async(req,res)=>{const m=await member(req);if(!/^\d{1,18}$/.test(req.params.id))throw fail(400,'invalid_id');const x=await m.db.query("UPDATE nexus_draws SET status='claimed',claimed_at=NOW() WHERE id=$1 AND member_id=$2 AND art<>'vvip' AND status='pending' AND expires_at>NOW() RETURNING id",[req.params.id,m.id]);if(!x.rowCount)throw fail(409,'claim_unavailable');res.json({ok:true})}));
 async function memberTurnover(m,period){if(!['day','week'].includes(period))throw fail(400,'invalid_period');const token=openToken(m.encrypted_platform_token,encKey(env));return readTurnover(token,period,{fetchImpl})}
 app.get(BASE+'/turnover',route(async(req,res)=>{const m=await member(req),period=String(req.query.period||'day');limits('turnover:'+m.id+':'+period,8,60000);const report=await memberTurnover(m,period);const cfg=await turnoverSettings(m.db),rules=period==='day'?cfg.daily:cfg.weekly,enabled=period==='day'?cfg.dailyEnabled:cfg.weeklyEnabled;const claims=(await m.db.query('SELECT threshold,nc FROM nexus_turnover_claims WHERE member_id=$1 AND period_kind=$2 AND period_start=$3::date',[m.id,period,report.startsOn])).rows;res.json({report,rules,enabled,claims:claims.map(r=>({threshold:Number(r.threshold),nc:Number(r.nc)}))})}));
 app.post(BASE+'/turnover/claim',guardOrigin,json,route(async(req,res)=>{
  const m=await member(req),period=req.body?.period,threshold=req.body?.threshold;
  if(!['day','week'].includes(period)||!int(threshold,1,1000000000))throw fail(400,'invalid_turnover_mission');
  limits('turnover-claim:'+m.id,8,60000);
  const cfg=await turnoverSettings(m.db),active=period==='day'?cfg.dailyEnabled:cfg.weeklyEnabled,initial=(period==='day'?cfg.daily:cfg.weekly).find(r=>r.threshold===threshold);if(!active||!initial)throw fail(409,'turnover_mission_closed');
  const report=await memberTurnover(m,period);if(minorAmount(report.total)<minorAmount(threshold))throw fail(409,'turnover_not_reached');
  const result=await withTx(m.db,async c=>{
   const row=(await c.query('SELECT points FROM nexus_members WHERE id=$1 FOR UPDATE',[m.id])).rows[0];
   if(periodRange(period).start!==report.startsOn)throw fail(409,'turnover_period_changed');
   const live=await turnoverSettings(c,true),enabled=period==='day'?live.dailyEnabled:live.weeklyEnabled,rule=(period==='day'?live.daily:live.weekly).find(r=>r.threshold===threshold);if(!enabled||!rule||rule.nc!==initial.nc)throw fail(409,'turnover_mission_changed');
   const exists=(await c.query('SELECT nc FROM nexus_turnover_claims WHERE member_id=$1 AND period_kind=$2 AND period_start=$3::date AND threshold=$4',[m.id,period,report.startsOn,threshold])).rows[0];
   if(exists)return {already:true,points:Number(row.points),reward:Number(exists.nc)};
   const balance=Number(row.points)+rule.nc;if(balance>2147483647)throw fail(409,'point_limit');
   await c.query('INSERT INTO nexus_turnover_claims(member_id,period_kind,period_start,threshold,nc,valid_turnover,observed_at) VALUES($1,$2,$3::date,$4,$5,$6,$7)',[m.id,period,report.startsOn,threshold,rule.nc,report.total,report.observedAt]);
   await c.query('UPDATE nexus_members SET points=$1 WHERE id=$2',[balance,m.id]);
   await c.query('INSERT INTO nexus_ledger(member_id,kind,delta,balance,event_key) VALUES($1,$2,$3,$4,$5)',[m.id,period==='day'?'每日流水任務':'每週流水任務',rule.nc,balance,'turnover:'+period+':'+report.startsOn+':'+threshold]);
   return {already:false,points:balance,reward:rule.nc}
  });
  res.json(result)
 }));
 app.get(BASE+'/feeds',route(async(req,res)=>{const m=await member(req);const rows=(await m.db.query("SELECT provider,observed_at,payload FROM nexus_feed_snapshots WHERE observed_at>NOW()-INTERVAL '45 seconds'")).rows;const available=rows.filter(r=>r.provider==='ATG'?m.allowed.scarab:r.provider==='MT'?m.allowed.mt:m.allowed.mt||m.allowed.auto);res.json({sources:available.map(r=>({provider:r.provider,observedAt:r.observed_at,rows:r.payload}))})}));
 app.post(BASE+'/feeds/:provider',json,route(async(req,res)=>{const p=String(req.params.provider).toUpperCase();if(!['ATG','MT','DG'].includes(p))throw fail(404,'unknown_provider');if(!sameSecret(String(req.get('authorization')||'').replace(/^Bearer /,''),env['NEXUS_FEED_KEY_'+p]))throw fail(401,'invalid_feed_key');const data=normalizeFeed(p,req.body,env);const db=await dbReady();await db.query('INSERT INTO nexus_feed_snapshots(provider,observed_at,payload) VALUES($1,$2,$3::jsonb) ON CONFLICT(provider) DO UPDATE SET observed_at=EXCLUDED.observed_at,payload=EXCLUDED.payload,received_at=NOW() WHERE nexus_feed_snapshots.observed_at<EXCLUDED.observed_at',[p,data.observedAt,JSON.stringify(data.rows)]);res.json({ok:true})}));
 app.post(BASE+'/launch',guardOrigin,json,route(async(req,res)=>{const m=await member(req),id=str(req.body?.app,20),a=APPS[id];if(!a)throw fail(400,'invalid_app');if(a.id&&!m.allowed[id])throw fail(403,'program_not_authorized');const ready=(env.NEXUS_SSO_READY_APPS||'').split(',').includes(id)&&encKey(env)&&m.encrypted_platform_token&&env['NEXUS_SSO_SECRET_'+id.toUpperCase()];if(!ready||!a.id)return res.json({mode:'legacy',url:a.origin+'/',reason:'destination_not_connected'});const t=random();await m.db.query("INSERT INTO nexus_launch_tickets(ticket_hash,session_hash,app_id,expires_at) VALUES($1,$2,$3,NOW()+INTERVAL '45 seconds')",[hash(t),m.token_hash,id]);res.json({mode:'sso',url:a.origin+'/api/nexus/sso/accept',ticket:t})}));
 app.post(BASE+'/sso/redeem',json,route(async(req,res)=>{const id=str(req.body?.app,20),ticket=str(req.body?.ticket,100);if(!APPS[id]?.id||!sameSecret(String(req.get('authorization')||'').replace(/^Bearer /,''),env['NEXUS_SSO_SECRET_'+id.toUpperCase()])||!/^[a-zA-Z0-9_-]{43}$/.test(ticket))throw fail(401,'invalid_ticket');const db=await dbReady();const result=await withTx(db,async c=>{const x=(await c.query("SELECT t.ticket_hash,s.encrypted_platform_token,m.username FROM nexus_launch_tickets t JOIN nexus_sessions s ON s.token_hash=t.session_hash JOIN nexus_members m ON m.id=s.member_id WHERE t.ticket_hash=$1 AND t.app_id=$2 AND t.used_at IS NULL AND t.expires_at>NOW() AND s.expires_at>NOW() FOR UPDATE OF t",[hash(ticket),id])).rows[0];if(!x)throw fail(401,'invalid_ticket');if(!await checkProgram(db,x.username,'TZ',APPS[id].id))throw fail(403,'program_not_authorized');const token=openToken(x.encrypted_platform_token,encKey(env));await verifyPlatformIdentity(token,x.username,{env,fetchImpl});await c.query('UPDATE nexus_launch_tickets SET used_at=NOW() WHERE ticket_hash=$1',[x.ticket_hash]);return {username:x.username,platform:'TZ',token}});res.json(result)}));
 }
 // Restricted administration uses the pre-existing GatePulse administrator guard.
 mountSportsAdmin(app,{dbReady,ensureWhitelist,requireAdmin,guardOrigin,json,route,fail,base:BASE});
 // Global admin reads only. User input is a literal substring, including % and _.
 const accountQuery=req=>String(req.query.username||'').trim().slice(0,128);
 const accountMatch="($1='' OR strpos(lower(m.username),lower($1))>0)";
 const accountRank=q=>q?`CASE WHEN lower(m.username)=lower($1) THEN 0
  WHEN strpos(lower(m.username),lower($1))=1 THEN 1 ELSE 2 END,`:'';
 app.get(BASE+'/admin/overview',requireAdmin,route(async(req,res)=>{
  const db=await dbReady(),q=accountQuery(req);
  const [stats,ledger,turnover]=await Promise.all([
   req.query.details==='1'?null:db.query(`SELECT
    (SELECT count(*) FROM nexus_members) AS members,
    (SELECT COALESCE(sum(points),0) FROM nexus_members) AS points,
    (SELECT COALESCE(sum(w.balance),0) FROM nexus_members m JOIN nexus_jan27_wallet w ON w.username=lower(m.username)) AS diamonds,
    (SELECT count(*) FROM nexus_draws WHERE status='claimed' OR (status='pending' AND (expires_at IS NULL OR expires_at>NOW()))) AS pending,
    (SELECT count(*) FROM nexus_turnover_claims WHERE period_kind='day' AND period_start=(NOW() AT TIME ZONE 'Asia/Taipei')::date) AS daily_claims,
    (SELECT count(*) FROM nexus_turnover_claims WHERE period_kind='week' AND period_start=date_trunc('week',NOW() AT TIME ZONE 'Asia/Taipei')::date) AS weekly_claims`),
   db.query(`SELECT m.username,l.kind,l.delta,l.balance,l.created_at FROM nexus_ledger l
    JOIN nexus_members m ON m.id=l.member_id WHERE ${accountMatch}
    ORDER BY ${accountRank(q)} l.id DESC LIMIT 200`,[q]),
   db.query(`SELECT m.username,t.period_kind,t.period_start,t.threshold,t.nc,t.valid_turnover,t.observed_at,t.diamonds,t.metric
    FROM (SELECT member_id,period_kind,period_start,threshold,nc,valid_turnover,observed_at,NULL::int diamonds,NULL::numeric metric FROM nexus_turnover_claims
     UNION ALL SELECT member_id,period_kind,period_start,NULL,NULL,valid_turnover,observed_at,diamonds,metric FROM nexus_jan27_claims) t
    JOIN nexus_members m ON m.id=t.member_id WHERE ${accountMatch}
    ORDER BY ${accountRank(q)} t.observed_at DESC LIMIT 200`,[q])
  ]);
  res.json({stats:stats?.rows[0],ledger:ledger.rows,turnover:turnover.rows});
 }));
 app.get(BASE+'/admin/policies',requireAdmin,route(async(_req,res)=>{const db=await dbReady();res.json({current:await currentPolicy(db),versions:(await db.query('SELECT version,draft,created_at FROM nexus_policy_versions ORDER BY created_at DESC LIMIT 100')).rows,consents:(await db.query('SELECT m.username,c.version,c.accepted_at FROM nexus_policy_consents c JOIN nexus_members m ON m.id=c.member_id ORDER BY c.accepted_at DESC LIMIT 200')).rows})}));
 app.post(BASE+'/admin/policies',guardOrigin,json,requireAdmin,route(async(req,res)=>{const {version,terms,privacy,confirm}=req.body||{};if(confirm!==true||typeof version!=='string'||!/^[A-Za-z0-9._-]{1,40}$/.test(version)||typeof terms!=='string'||typeof privacy!=='string'||terms.trim().length<100||privacy.trim().length<100||terms.length>30000||privacy.length>30000)throw fail(400,'invalid_policy');const db=await dbReady();await withTx(db,async c=>{await currentPolicy(c,true);const ins=await c.query('INSERT INTO nexus_policy_versions(version,terms,privacy) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING version',[version,terms.trim(),privacy.trim()]);if(!ins.rowCount)throw fail(409,'policy_version_exists');await c.query("UPDATE nexus_config SET value=to_jsonb($1::text),updated_at=NOW() WHERE key='policy_current'",[version]);await c.query('DELETE FROM nexus_sessions')});res.json({ok:true})}));
 app.get(BASE+'/admin/state',requireAdmin,route(async(req,res)=>{
  const db=await dbReady(),q=accountQuery(req),section=req.query.section;
  const rank=accountRank(q);
  const activeTZ=`EXISTS (SELECT 1 FROM tz_whitelist tz WHERE lower(tz.username)=lower(m.username)
    AND upper(tz.platform)='TZ' AND tz.enabled=TRUE AND (tz.expires_at IS NULL OR tz.expires_at>NOW()))`;
  const members=async()=>(await db.query(`SELECT m.id,m.username,m.nickname,m.points,m.streak,m.last_checkin,m.tz_vip_level,m.tz_vip_synced_at,
    COALESCE(w.balance,0) AS diamond_balance,${activeTZ} AS active
   FROM nexus_members m LEFT JOIN nexus_jan27_wallet w ON w.username=lower(m.username) WHERE ${accountMatch} ORDER BY active DESC NULLS LAST,m.last_login_at DESC NULLS LAST,${rank} m.id DESC LIMIT 300`,[q])).rows;
  const drawStatus="CASE WHEN d.status='pending' AND d.expires_at<=NOW() THEN 'expired' ELSE d.status END";
  const claimSource=`FROM nexus_draws d JOIN nexus_members m ON m.id=d.member_id WHERE ${accountMatch}`;
  const claims=async(status='')=>(await db.query(`SELECT d.id,m.username,d.prize_id,d.prize_name,d.face_value,d.art,d.cost,
   (SELECT method FROM nexus_vvip_delivery WHERE draw_id=d.id) AS method,
   COALESCE((SELECT v.xmin::text FROM nexus_vvip_delivery v WHERE v.draw_id=d.id),'') AS delivery_revision,${drawStatus} AS status,
   d.created_at,d.expires_at,d.weight_profile,d.cancel_reason,d.admin_status_text ${claimSource}
   ${status?'AND ('+drawStatus+')=$2':''} ORDER BY ${rank} d.id DESC LIMIT 300`,status?[q,status]:[q])).rows;
  // Typing should only load the visible list, without re-reading unrelated settings.
  if(section==='picker'){
   if(!q)return res.json({members:[]});
   const {rows}=await db.query(`SELECT m.id,m.username FROM nexus_members m WHERE ${accountMatch} AND ${activeTZ}
    ORDER BY ${rank} m.id DESC LIMIT 12`,[q]);
   return res.json({members:rows});
  }
  if(section==='members')return res.json({members:await members()});
  if(section==='claims'){
   const status=req.query.status==='all'?'':String(req.query.status||'');
   const [rows,totals,amounts]=await Promise.all([
    claims(status),
    status?db.query(`SELECT d.art,d.face_value,d.status ${claimSource} ORDER BY ${rank} d.id DESC LIMIT 300`,[q]):null,
    db.query(`SELECT count(*) AS total,COALESCE(sum(d.face_value) FILTER(WHERE d.status='claimed'),0) AS claimed,
     COALESCE(sum(d.face_value) FILTER(WHERE d.status='fulfilled'),0) AS fulfilled ${claimSource}`,[q])
   ]);
   return res.json({claims:rows,summary:totals?.rows,amounts:amounts.rows[0]});
  }
  res.json({config:await settings(db),turnover:await turnoverSettings(db),weights:await weightSettings(db),catalog:await catalog(db),members:await members(),claims:await claims()});
 }));
 app.post(BASE+'/admin/turnover',guardOrigin,json,requireAdmin,route(async(req,res)=>{const cfg=validateTurnoverSettings(req.body),db=await dbReady();await db.query("UPDATE nexus_config SET value=$1::jsonb,updated_at=NOW() WHERE key='turnover'",[JSON.stringify(cfg)]);res.json({ok:true})}));
 app.post(BASE+'/admin/weights',guardOrigin,json,requireAdmin,route(async(req,res)=>{const w=validateWeights(req.body),db=await dbReady();await withTx(db,async c=>{const cfg=await settings(c,true);if(cfg.raffleEnabled)throw fail(409,'close_raffle_before_edit');await c.query("UPDATE nexus_config SET value=$1::jsonb,updated_at=NOW() WHERE key='weights'",[JSON.stringify(w)])});res.json({ok:true})}));
 app.post(BASE+'/admin/settings',guardOrigin,json,requireAdmin,route(async(req,res)=>{const cfg=configValue(req.body),db=await dbReady();await withTx(db,async c=>{await settings(c,true);if(cfg.raffleEnabled){const w=await weightSettings(c,true),p=weightedCatalog((await c.query('SELECT * FROM nexus_prize_catalog WHERE art<>\'vvip\' ORDER BY id FOR UPDATE')).rows,w);if(!profileReady(p))throw fail(409,'no_verified_stock')}await c.query("UPDATE nexus_config SET value=$1::jsonb,updated_at=NOW() WHERE key='activity'",[JSON.stringify(cfg)])});res.json({ok:true})}));
 app.post(BASE+'/admin/prize/:id',guardOrigin,json,requireAdmin,route(async(req,res)=>{if(!ART.has(req.params.id))throw fail(400,'invalid_prize_id');const x=prizeValue(req.body);if(x.art!==req.params.id)throw fail(400,'invalid_art');const db=await dbReady();await withTx(db,async c=>{const cfg=await settings(c,true);if(cfg.raffleEnabled)throw fail(409,'close_raffle_before_edit');await c.query('UPDATE nexus_prize_catalog SET name=$1,art=$2,stock=$3,enabled=$4,updated_at=NOW() WHERE id=$5',[x.name,x.art,x.stock,x.enabled,req.params.id])});res.json({ok:true})}));
 app.post(BASE+'/admin/credit',guardOrigin,json,requireAdmin,route(async(req,res)=>{const username=cleanAccount(req.body?.username),reason=str(req.body?.reason,80),rid=str(req.body?.requestId,80),delta=req.body?.points;if(!username||!reason||(!int(delta,-100000,100000)||delta===0)||!/^[a-zA-Z0-9_-]{16,80}$/.test(rid))throw fail(400,'invalid_credit');const db=await dbReady();await withTx(db,async c=>{const m=(await c.query('SELECT id,points FROM nexus_members WHERE username=$1 FOR UPDATE',[username])).rows[0];if(!m)throw fail(404,'member_not_found');const prior=(await c.query('SELECT delta,kind FROM nexus_ledger WHERE member_id=$1 AND event_key=$2',[m.id,'admin:'+rid])).rows[0];if(prior){if(Number(prior.delta)!==delta||prior.kind!==reason)throw fail(409,'credit_request_mismatch');return;}const b=Number(m.points)+delta;if(b<0)throw fail(409,'insufficient_points');if(b>2147483647)throw fail(409,'points_overflow');await c.query('UPDATE nexus_members SET points=$1 WHERE id=$2',[b,m.id]);await c.query('INSERT INTO nexus_ledger(member_id,kind,delta,balance,event_key) VALUES($1,$2,$3,$4,$5)',[m.id,reason,delta,b,'admin:'+rid])});res.json({ok:true})}));
 app.post(BASE+'/admin/claim-status-text/:id',guardOrigin,json,requireAdmin,route(async(req,res)=>{
  if(!/^\d{1,18}$/.test(req.params.id))throw fail(400,'invalid_id');
  const raw=req.body?.text;if(typeof raw!=='string'||raw.length>200)throw fail(400,'invalid_status_text');
  const value=raw.trim()||null,db=await dbReady();
  await withTx(db,async c=>{
   const prior=(await c.query('SELECT status,admin_status_text FROM nexus_draws WHERE id=$1 FOR UPDATE',[req.params.id])).rows[0];
   if(!prior)throw fail(404,'draw_not_found');
   if(prior.admin_status_text===value)return;
   await c.query('UPDATE nexus_draws SET admin_status_text=$1 WHERE id=$2',[value,req.params.id]);
   await c.query('INSERT INTO scarab_admin_audit(actor,action,target,before_data,after_data) VALUES($1,$2,$3,$4,$5)',[String(req.nexusAdmin||'root'),'修改獎金狀態文字','nexus-draw:'+req.params.id,JSON.stringify({status:prior.status,text:prior.admin_status_text}),JSON.stringify({status:prior.status,text:value})]);
  });
  res.json({ok:true,admin_status_text:value});
 }));
 app.post(BASE+'/admin/fulfill/:id',guardOrigin,json,requireAdmin,route(async(req,res)=>{if(!/^\d{1,18}$/.test(req.params.id))throw fail(400,'invalid_id');const db=await dbReady();const r=await db.query("UPDATE nexus_draws SET status='fulfilled',fulfilled_at=NOW() WHERE id=$1 AND art<>'vvip' AND (status='claimed' OR (status='pending' AND expires_at>NOW())) RETURNING id",[req.params.id]);if(!r.rowCount)throw fail(409,'fulfill_unavailable');res.json({ok:true})}));
 app.post(BASE+'/admin/cancel/:id',guardOrigin,json,requireAdmin,route(async(req,res)=>{if(!/^\d{1,18}$/.test(req.params.id))throw fail(400,'invalid_id');const reason=str(req.body?.reason,200);if(!reason)throw fail(400,'cancel_reason_required');const db=await dbReady();const x=await db.query("UPDATE nexus_draws SET status='cancelled',cancelled_at=NOW(),cancel_reason=$2 WHERE id=$1 AND art<>'vvip' AND status IN ('pending','claimed') RETURNING id",[req.params.id,reason]);if(!x.rowCount)throw fail(409,'cancel_unavailable');res.json({ok:true})}));

}
module.exports={ensureSchema,registerNexusPortal,validIdentityUrl,safeIdentityPath,verifyPlatformIdentity,normalizeFeed,configValue,prizeValue,pickWeighted,sealToken,openToken,taipeiDay,sameSecret,SCHEMA,validateTurnoverSettings,validateWeights,weightedCatalog,profileReady,PROFILES};
