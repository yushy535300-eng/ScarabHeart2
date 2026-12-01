const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),crypto=require('node:crypto').webcrypto;
function setup(status=200){const calls=[],storage=new Map();const window={fetch:async(...args)=>{calls.push(args);return {status,headers:{get:()=>null}}}};vm.runInNewContext(fs.readFileSync(__dirname+'/public/ofa-login-device.js','utf8'),{window,crypto,Uint8Array,URL,location:{href:'https://scarabheart2.onrender.com/'},localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)}});return {window,calls,storage};}
const ofaUrl='https://www.ofa1188.net/api/v1/login';
const tzComUrl='https://www.tz6868.com/api/v1/login';
const tzCcUrl='https://www.tz6868.cc/api/v1/login';

test('OFA device format is stable 32 hex and leaves credentials and headers intact',async()=>{
 const {window,calls}=setup();const headers={'Content-Type':'application/json'};const init={method:'POST',headers,body:JSON.stringify({username:'test-fixture',password:'not-a-real-password',device_id:'old-uuid'})};await window.fetch(ofaUrl,init);await window.fetch(ofaUrl,init);
 const a=JSON.parse(calls[0][1].body),b=JSON.parse(calls[1][1].body);assert.match(a.device_id,/^[a-f0-9]{32}$/);assert.equal(a.device_id,b.device_id);assert.equal(a.username,'test-fixture');assert.equal(a.password,'not-a-real-password');assert.equal(calls[0][1].headers,headers);assert.equal(a.cf_turnstile_token,undefined);assert.equal(JSON.parse(init.body).device_id,'old-uuid');
});

test('TZ (.com and .cc) requests get stable 32-hex device_id separate from OFA and preserve valid 32-hex IDs',async()=>{
 const {window,calls,storage}=setup();
 await window.fetch(tzComUrl,{method:'POST',body:JSON.stringify({username:'tz-user',password:'pw',device_id:'old-uuid'})});
 await window.fetch(tzCcUrl,{method:'POST',body:JSON.stringify({username:'tz-user',password:'pw',device_id:'old-uuid'})});
 await window.fetch(ofaUrl,{method:'POST',body:JSON.stringify({username:'ofa-user',password:'pw',device_id:'old-uuid'})});
 const tz1=JSON.parse(calls[0][1].body).device_id;
 const tz2=JSON.parse(calls[1][1].body).device_id;
 const ofa1=JSON.parse(calls[2][1].body).device_id;
 assert.match(tz1,/^[a-f0-9]{32}$/);
 assert.equal(tz1,tz2);
 assert.match(ofa1,/^[a-f0-9]{32}$/);
 assert.ok(storage.has('tz_login_device_id_v1'));
 assert.ok(storage.has('ofa_login_device_id_v1'));
 const explicit='0123456789abcdef0123456789abcdef';
 await window.fetch(tzComUrl,{method:'POST',body:JSON.stringify({device_id:explicit})});
 assert.equal(JSON.parse(calls[3][1].body).device_id,explicit);
});

test('429 prevents another automatic login request per platform bucket',async()=>{
 const {window,calls}=setup(429),init={method:'POST',body:'{"device_id":"old"}'};
 await window.fetch(tzComUrl,init);
 await assert.rejects(window.fetch(tzCcUrl,init),/限制登入次數/);
 assert.equal(calls.length,1);
 await window.fetch(ofaUrl,init);
 await assert.rejects(window.fetch(ofaUrl,init),/限制登入次數/);
 assert.equal(calls.length,2);
});
