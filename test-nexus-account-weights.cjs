'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {mount}=require('./server/nexus-account-weights.cjs');
const memberId='9007199254740993';
const account='sample';
const nc=[0,0,0,0,0,0,.5],diamond=[0,0,0,.01,0,0,0,0];
const save={enabled:true,revision:0,account,weights:nc};

test('member routes use the existing admin guards and reject invalid targets before SQL',async()=>{
 const get={},post={};
 const app={get:(path,...args)=>get[path]=args,post:(path,...args)=>post[path]=args};
 const requireAdmin=()=>{},guardOrigin=()=>{},json=()=>{};
 mount({app,BASE:'',requireAdmin,guardOrigin,json,route:fn=>fn,dbReady:()=>assert.fail('unexpected DB access'),
  fail:(status,code)=>Object.assign(new Error(code),{status,code})});
 assert.equal(get['/admin/account-weights/members'][0],requireAdmin);
 for(const kind of ['nc','diamond']){
  const path='/admin/account-weights/'+kind;
  const route=path+'/member/:id';
  for(const p of [path,route]){
   assert.equal(get[p][0],requireAdmin);
   assert.deepEqual(post[p].slice(0,-1),[guardOrigin,requireAdmin,json]);
  }
  for(const id of ['','01','-2','0','2e4','1.5',' 10','9223372036854775808','18446744073709551616']){
   await assert.rejects(get[route].at(-1)({params:{id}}),{status:400,code:'invalid_member_id'});
   await assert.rejects(post[route].at(-1)({params:{id},body:save}),{status:400,code:'invalid_member_id'});
  }
  for(const body of [{enabled:false,revision:0},{...save,account:1},{...save,account:' '},
   {...save,memberId},{...save,enabled:false},{...save,weights:[]},{...save,revision:-1}]){
   await assert.rejects(post[route].at(-1)({params:{id:memberId},body}),{status:400,code:'invalid_weight_profile'});
  }
 }
});

// PGlite runs the actual Postgres queries in memory, without application credentials.
let PGlite;
try{({PGlite}=require('@electric-sql/pglite'))}catch(e){if(e.code!=='MODULE_NOT_FOUND')throw e}
test('admin routes read and write isolated TZ member profiles',{skip:PGlite?false:'requires @electric-sql/pglite'},async t=>{
 const express=require('express');
 const {ensureSchema,registerNexusPortal,PROFILES}=require('./server/nexus-portal.cjs');
 const p=new PGlite();
 t.after(()=>p.close());
 const query=async(text,args)=>{
  const r=args?.length?await p.query(text,args):(await p.exec(text)).at(-1);
  return {...r,rowCount:r.affectedRows};
 };
 const db={query,connect:async()=>({query,release(){}})};
 await ensureSchema(db);
 await p.exec(`
  CREATE TABLE tz_whitelist(username text,platform text,enabled boolean,expires_at timestamptz);
  INSERT INTO nexus_members(id,username,tz_vip_level,last_login_at) VALUES
   (10,'dino0209',1,NULL),(${memberId},'sample',5,NULL),(9007199254740992,'othersample',3,now()),
   (12,'blocked',1,now()),(13,'expired',1,now()),(14,'other_platform',1,now()),(15,'absent',1,now()),
   (16,'test_%',1,now()-interval '1 day'),(17,'reused',1,NULL);
  INSERT INTO tz_whitelist VALUES ('dino0209','TZ',true,NULL),('SAMPLE','tz',true,NULL),
   ('sample','TZ',true,now()+interval '1 day'),('othersample','TZ',true,NULL),
   ('blocked','TZ',false,NULL),('expired','TZ',true,now()-interval '1 day'),
   ('other_platform','NT',true,NULL),('no_member','TZ',true,NULL),('test_%','TZ',true,NULL),('reused','TZ',true,NULL);
  INSERT INTO nexus_members(id,username) SELECT i,'extra'||i FROM generate_series(100,120) AS i;
  INSERT INTO tz_whitelist SELECT username,'TZ',true,NULL FROM nexus_members WHERE username LIKE 'extra%';
  INSERT INTO nexus_config(key,value) VALUES('account_weights:tz:reused:nc',
   '{"account":"reused","kind":"nc","enabled":true,"memberId":"99","revision":1,"weights":[1,0,0,0,0,0,0]}');
  UPDATE nexus_prize_catalog SET stock=2,enabled=true WHERE id='seth1';
 `);
 const app=express(),origin='https://example.invalid';
 registerNexusPortal(app,{getPool:()=>db,origin,adminOnly:true,env:{},
  requireAdmin(req,res,next){if(req.get('x-test')!=='yes')return res.sendStatus(403);req.nexusAdmin='offline-test';next()},
  ensureWhitelist:async()=>{},fetchImpl:async()=>assert.fail('unexpected network')});
 const server=app.listen(0,'127.0.0.1');
 await new Promise(resolve=>server.once('listening',resolve));
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const base='http://127.0.0.1:'+server.address().port+'/api/nexus/admin/account-weights/';
 async function api(path,body,status=200,headers={}){
  const res=await fetch(base+path,{method:body?'POST':'GET',headers:{origin,'x-test':'yes','content-type':'application/json',...headers},
   body:body?JSON.stringify(body):undefined});
  const raw=await res.text();
  assert.equal(res.status,status,path+' '+raw);
  return res.headers.get('content-type').includes('json')?JSON.parse(raw):raw;
 }
 const lookup=async q=>(await api('members?q='+encodeURIComponent(q))).members;
 const target='nc/member/'+memberId,vvip='diamond/member/'+memberId;
 await t.test('only active TZ members, literal case-insensitive search and exact matches first',async()=>{
  await api('members',null,403,{'x-test':'no'});
  await api(target,null,403,{'x-test':'no'});
  await api(target,save,403,{origin:'https://other.invalid'});
  await api(vvip,{...save,weights:diamond},403,{'x-test':'no'});
  assert.deepEqual(await lookup(' SAmple '),[
   {id:memberId,username:account,nc:false,diamond:false},
   {id:'9007199254740992',username:'othersample',nc:false,diamond:false}
  ]);
  assert.equal((await lookup('')).length,15);
  assert.equal((await lookup(''))[0].username,'othersample');
  assert.deepEqual((await lookup('_%')).map(m=>m.username),['test_%']);
  for(const name of ['blocked','expired','other_platform','absent','no_member'])assert.deepEqual(await lookup(name),[]);
  for(const id of [12,13,14,15,999]){
   await api('nc/member/'+id,null,404);
   await api('nc/member/'+id,save,404);
  }
  assert.equal((await lookup('reused'))[0].nc,false);
  assert.equal((await api('nc/member/17',null,409)).error,'account_weights_invalid');
  await api('nc/member/17',{...save,account:'reused'},409);
 });
 await t.test('VIP defaults, separate overrides, exact account check and optimistic revisions',async()=>{
  const first=await api(target);
  assert.equal(first.memberId,memberId);
  assert.deepEqual(first.defaults,PROFILES.V5);
  assert.equal(first.weights,null);
  assert.deepEqual((await api(vvip)).defaults,Array(8).fill(0));
  await api(target,{...save,account:'othersample'},409);
  await api(target,{...save,account:'SAMPLE'},409);
  await api(target,{...save,weights:[0,0,0,0,0,0,.001]},400);
  await api(target,{...save,weights:[0,1,0,0,0,0,0]},409);
  assert.deepEqual(await api(target),first);
  const after=await api(target,save);
  assert.equal(after.memberId,memberId);
  assert.equal(after.revision,1);
  assert.deepEqual(after.weights,nc);
  assert.equal((await api(target,save,409)).error,'account_weights_conflict');
  assert.deepEqual(await api(target),after);
  assert.deepEqual((await lookup(''))[0],{id:memberId,username:account,nc:true,diamond:false});
  assert.deepEqual((await api(vvip,{...save,weights:diamond})).weights,diamond);
  assert.deepEqual((await lookup('sample'))[0],{id:memberId,username:account,nc:true,diamond:true});
  const other=await api('nc/member/9007199254740992');
  assert.equal(other.enabled,false);
  assert.deepEqual(other.defaults,PROFILES.V3);
  const restored=await api(target,{account,revision:1,enabled:false});
  assert.deepEqual(restored,{...first,revision:2});
  assert.deepEqual((await lookup(''))[0],{id:memberId,username:account,nc:false,diamond:true});
  assert.deepEqual((await api(vvip)).weights,diamond);
  const {rows}=await p.query('SELECT actor,target,before_data,after_data FROM scarab_admin_audit ORDER BY id');
  assert.equal(rows.length,3);
  assert.equal(rows[0].actor,'offline-test');
  assert.equal(rows[0].target,'account_weights:tz:sample:nc');
  assert.equal(rows[1].target,'account_weights:tz:sample:diamond');
  assert.equal(rows[0].after_data.memberId,memberId);
  assert.deepEqual(rows[2].before_data,rows[0].after_data);
  assert.equal(rows[2].after_data.enabled,false);
 });
 await t.test('legacy default and per-id routes share records, access is checked again at save',async()=>{
  const first=await api('nc');
  assert.equal(first.account,'dino0209');
  assert.equal(Object.hasOwn(first,'memberId'),false);
  await api('nc',{enabled:true,revision:0,weights:nc});
  const current=await api('nc/member/10');
  assert.deepEqual(current.weights,nc);
  assert.equal(current.memberId,'10');
  await api('nc/member/10',{enabled:false,revision:1,account:'dino0209'});
  assert.equal((await api('nc')).enabled,false);
  await api('diamond',{enabled:true,revision:0,weights:diamond});
  assert.deepEqual((await api('diamond/member/10')).weights,diamond);
  await p.exec("UPDATE tz_whitelist SET enabled=false WHERE lower(username)='sample'");
  await api(vvip,{account,revision:1,enabled:false},404);
  await api(target,null,404);
  assert.deepEqual((await lookup('sample')).map(m=>m.username),['othersample']);
 });
});
