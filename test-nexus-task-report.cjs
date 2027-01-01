'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {taskReport}=require('./server/nexus-task-report.cjs');
const {createHmac}=require('node:crypto');
const subject='a'.repeat(64),proof='b'.repeat(64),at=Date.UTC(2027,0,1,14,0);
const scope='WITH scoped AS (SELECT * FROM whitelisted WHERE office_id=$1 AND username=$2)';
function fixture(length=2){
 let calls=0;
 const pool={async query(sql,args){
  assert.doesNotMatch(sql,/\b(?:INSERT|DELETE|UPDATE)\b/i);
  if(++calls===1){
   assert.ok(sql.startsWith(scope));assert.match(sql,/JOIN activity a ON a.member_id=s.mid/);
   assert.deepEqual(args,[123,'test','all',0]);
   const rows=Array.from({length},(_,i)=>({username:'test',period_kind:i===0||i===100?'forum':'day',id:1+i,nc:5}));
   return {rows};
  }
  assert.deepEqual(args,[['1']]);
  return {rows:[{id:1,approved_at:new Date(at),subject,proof}]};
 }};
 return request=>taskReport(pool,scope,[123,'test'],'all',0,request);
}

test('Only the visible page is enriched, and receipt fields are never returned',async()=>{
 let sent;
 const data=await fixture(101)(async(url,options)=>{
  sent={url,...options};
  return Response.json({items:[{title:'測試文章',nickname:'小明',other:'private'}]});
 });
 assert.equal(sent.url,'https://yuleba.scarabheart.com/api/forum-reward-details');
 assert.equal(sent.redirect,'error');
 const {items,issuedAt}=JSON.parse(sent.body);
 assert.deepEqual(items,[{at,tag:createHmac('sha256',Buffer.from(proof,'hex')).update('forum-display-v1|'+subject+'|'+at+'|'+issuedAt).digest('hex')}]);
 assert.equal(data.more,true);
 assert.equal(data.rows.length,100);
 assert.equal(data.rows[0].nickname,'小明');
 assert.equal(data.rows[0].title,'測試文章');
 assert.equal(data.rows[1].title,undefined);
 for(const secret of [proof,subject,'private','test'])assert.ok(!sent.body.includes(secret));
 for(const secret of [proof,subject,'private',items[0].tag])assert.ok(!JSON.stringify(data).includes(secret));
});
test('Unavailable or hidden article never loses the actual NC payment',async()=>{
 for(const payload of [null,{items:[]},{items:[null]},{items:[{hidden:true,nickname:'hidden',title:'private'}]}]){
  const {rows}=await fixture()(async()=>payload?Response.json(payload):new Response('',{status:503}));
  assert.equal(rows[0].nc,5);assert.equal(rows[0].title,undefined);assert.equal(rows[0].nickname,undefined);
  assert.equal(rows[0].hidden,payload?.items[0]?.hidden);
 }
});
test('A turnover-only result makes no forum request',async()=>{
 let requested=false;
 const pool={query:async()=>({rows:[{period_kind:'week',nc:1,threshold:35000}]})};
 const {rows,more}=await taskReport(pool,scope,[1,'demo'],'week',0,()=>{requested=true});
 assert.equal(requested,false);assert.equal(rows[0].threshold,35000);assert.equal(more,false);
});
