'use strict';
const crypto=require('node:crypto');
const CENTRAL='https://scarabheart2.onrender.com/api/nexus/internal/identity';
const PROVIDER='https://game.3699tw.com/api/v1/play/user';
const fail=(status,code)=>Object.assign(new Error(code),{status,code});
const accountOf=v=>typeof v==='string'&&v.trim().length<=128?v.trim().toLowerCase():'';
const validToken=v=>typeof v==='string'&&v.length>=16&&v.length<=8192&&!/[\r\n]/.test(v);
const secretOf=env=>typeof env.NEXUS_SSO_SECRET_SCARAB==='string'&&env.NEXUS_SSO_SECRET_SCARAB.trim()?env.NEXUS_SSO_SECRET_SCARAB:'';
function mac(secret,kind,value){return crypto.createHmac('sha256',secret).update('nexus-central-identity-v1:'+kind+':'+JSON.stringify(value)).digest('hex')}
function equal(a,b){return typeof a==='string'&&/^[a-f0-9]{64}$/.test(a)&&crypto.timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'))}
function fields(body){return [body.account,body.token,body.includeBalance,body.session,body.identityUrl,body.identityPath,body.timestamp,body.nonce]}
function responseFields(body){return [body.account,body.vip,body.balance,body.timestamp,body.nonce]}
function balanceOf(value){if(typeof value==='number')return Number.isFinite(value)&&Math.abs(value)<=Number.MAX_SAFE_INTEGER?value:null;if(typeof value==='string'&&/^-?\d{1,15}(?:\.\d{1,12})?$/.test(value))return value;return null;}
function sessionValid(v){return typeof v==='string'&&v.length>=16&&v.length<=4096&&!/[\r\n]/.test(v)}
function identityConfig(url,path){try{const u=new URL(url);if(u.protocol!=='https:'||!['shy9453.tz6868.com','www.tz6868.com','tz6868.com'].includes(u.hostname)||u.port||u.username||u.password||u.search||u.hash||u.pathname==='/'||typeof path!=='string'||!/^[A-Za-z_][\w]*(?:\.[A-Za-z_][\w]*){0,5}$/.test(path)||path.split('.').some(x=>['__proto__','constructor','prototype'].includes(x)))return null;return {url:u.href,path}}catch{return null}}
function issueChallengeProof(account,session,expiresIn,secret){const expires=Date.now()+Math.min(300,expiresIn)*1000;return {expires,signature:mac(secret,'challenge',[account,session,expires])}}
function validateChallengeProof(account,session,proof,secret){return !!secret&&sessionValid(session)&&proof&&Number.isSafeInteger(proof.expires)&&proof.expires>=Date.now()&&proof.expires<=Date.now()+300000&&equal(proof.signature,mac(secret,'challenge',[account,session,proof.expires]))}
function authenticateRequest(body,secret,signature,now=Date.now()){
 if(!secret||!body||typeof body!=='object'||!accountOf(body.account)||accountOf(body.account)!==body.account||!validToken(body.token)||typeof body.includeBalance!=='boolean'||!(body.session===null||sessionValid(body.session))||(!body.session&&!identityConfig(body.identityUrl,body.identityPath))||!Number.isSafeInteger(body.timestamp)||Math.abs(now-body.timestamp)>60000||typeof body.nonce!=='string'||!/^[a-f0-9]{32}$/.test(body.nonce)||!equal(signature,mac(secret,'request',fields(body))))throw fail(401,'central_request_denied');
 return body;
}
async function verifyProvider(token,account,{fetchImpl=fetch,includeBalance=false,session=null,identityUrl='',identityPath=''}={}){
 if(!validToken(token)||!accountOf(account))throw fail(400,'invalid_token');
 const config=session?null:identityConfig(identityUrl,identityPath);
 if(!session&&!config)throw fail(503,'identity_unconfigured');
 if(session&&!sessionValid(session))throw fail(400,'invalid_token');
 let r;try{r=await fetchImpl(session?PROVIDER:config.url,session?{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),headers:{Accept:'application/json','Content-Type':'application/json','X-G3699-Session':session},body:JSON.stringify({platform:'TZ',token})}:{method:'GET',redirect:'error',signal:AbortSignal.timeout(8000),headers:{Accept:'application/json',Authorization:'Bearer '+token}})}catch{console.warn('[nexus-central] TZ identity transport failed');throw fail(503,'identity_unreachable')}
 if(r.status===401||r.status===403){console.warn('[nexus-central] upstream identity rejected HTTP',r.status,'mode',session?'challenge':'bearer');throw fail(401,'invalid_token');}
 if(!r.ok){console.warn('[nexus-central] TZ identity HTTP status',r.status);throw fail(503,'identity_unavailable')}
 let d;try{d=await r.json()}catch{throw fail(503,'invalid_identity_response')}
 if(!d||typeof d!=='object'||(session?d.ok!==true:((d.code!==undefined&&Number(d.code)!==200)||d.ok===false||d.success===false))){console.warn('[nexus-central] upstream identity rejected payload','mode',session?'challenge':'bearer','numericCode',typeof d?.code==='number'?d.code:'absent_or_non_numeric','okFalse',d?.ok===false,'successFalse',d?.success===false);throw fail(401,'invalid_token');}
 const actual=accountOf(session?d.data?.user_primary_account:config.path.split('.').reduce((v,k)=>v&&Object.prototype.hasOwnProperty.call(v,k)?v[k]:undefined,d));
 if(!actual||actual!==account)throw fail(401,'identity_mismatch');
 const raw=d.data?.user_level;
 return {account:actual,vip:typeof raw==='number'&&Number.isSafeInteger(raw)&&raw>=0?raw:null,balance:includeBalance?balanceOf(d.data?.user_balance):null};
}
function signResult(identity,req,secret){const body={account:identity.account,vip:identity.vip,balance:identity.balance,timestamp:Date.now(),nonce:req.nonce};return {...body,signature:mac(secret,'response',responseFields(body))}}
async function verifyCentral(token,account,{env=process.env,fetchImpl=fetch,returnDetails=false,includeBalance=false,session=null}={}){
 const secret=secretOf(env);if(!secret)throw fail(503,'identity_unconfigured');
 const normalized=accountOf(account);if(!normalized||normalized!==account||!validToken(token))throw fail(400,'invalid_token');
 const body={account,token,includeBalance:!!includeBalance,session,identityUrl:session?'':String(env.NEXUS_TZ_IDENTITY_URL||''),identityPath:session?'':String(env.NEXUS_TZ_IDENTITY_PATH||''),timestamp:Date.now(),nonce:crypto.randomBytes(16).toString('hex')};
 let r;try{r=await fetchImpl(CENTRAL,{method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),headers:{Accept:'application/json','Content-Type':'application/json','X-Nexus-Identity-Signature':mac(secret,'request',fields(body))},body:JSON.stringify(body)})}catch{console.warn('[nexus-central] ScarabHeart2 transport failed');throw fail(503,'identity_unreachable')}
 let d;try{d=await r.json()}catch{throw fail(503,'invalid_identity_response')}
 if(!r.ok){console.warn('[nexus-central] ScarabHeart2 identity HTTP status',r.status);
 const allowed={invalid_token:401,identity_mismatch:401,not_authorized:403,identity_unreachable:503,identity_unavailable:503,invalid_identity_response:503};
 if(Object.hasOwn(allowed,d?.error)&&allowed[d.error]===r.status)throw fail(r.status,d.error);
 throw fail(503,'identity_unavailable');
 }
 if(!d||d.account!==account||d.nonce!==body.nonce||!Number.isSafeInteger(d.timestamp)||Math.abs(Date.now()-d.timestamp)>60000||!equal(d.signature,mac(secret,'response',responseFields(d)))||!(d.vip===null||(Number.isSafeInteger(d.vip)&&d.vip>=0)))throw fail(503,'invalid_identity_response');
 return returnDetails?{account:d.account,vip:d.vip,...(includeBalance?{balance:balanceOf(d.balance)}:{})}:d.account;
}
module.exports={secretOf,authenticateRequest,verifyProvider,signResult,verifyCentral,mac,issueChallengeProof,validateChallengeProof};
