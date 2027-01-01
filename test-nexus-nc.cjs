'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {PRIZE_IDS,expandNC,pickWeighted,validNC,profileReady,weightedCatalog}=require('./server/nc-draw.cjs');
const {PROFILES,validateWeights}=require('./server/nexus-portal.cjs');
test('appending one NC diamond preserves all previous weighted outcomes at zero weight',()=>{
 const old=[63,28,19,9,1,5];
 const rows=PRIZE_IDS.map(id=>({id,art:id,weight:0,face_value:0,enabled:true,stock:['none','diamond1'].includes(id)?0:12}));
 assert.deepEqual(PROFILES.V1,[...old,0]);
 assert.equal(old.length,6);
 assert.deepEqual(expandNC(old),[...old,0]);
 const prizes=weightedCatalog(rows,{active:'V1',profiles:{V1:old}});
 assert.equal(profileReady(prizes),true);
 const counts=PRIZE_IDS.map(()=>0);
 for(let i=0;i<125;i++)counts[PRIZE_IDS.indexOf(pickWeighted(prizes,()=>i).id)]++;
 assert.deepEqual(counts,[...old,0]);
 const enabled=weightedCatalog(rows,{active:'V1',profiles:{V1:[0,0,0,0,0,1,3]}});
 assert.equal(pickWeighted(enabled,()=>0).id,'none');
 assert.equal(pickWeighted(enabled,()=>3).id,'diamond1');
 enabled[6].enabled=false;
 assert.equal(profileReady(enabled),false);
});
test('the new NC column accepts a diamond-only profile and rejects stale writes',()=>{
 const ok=[0,0,0,0,0,0,1];
 const profile=v=>({active:'V1',profiles:{...PROFILES,V1:v}});
 assert.deepEqual(validateWeights(profile(ok)),profile(ok));
 for(const bad of [[1,1,1,1,1,1],[0,0,0,0,0,1,0],[1,0,0,0,0,0,-1],[1,0,0,0,0,0,0.001]]){
  assert.equal(validNC(bad),false);assert.throws(()=>validateWeights(profile(bad)),/invalid_weight_profile/);
 }
});
const {validWeight,drawIndex}=require('./server/draw-weights.cjs');
test('a fractional NC weight keeps its share of the real draw after JSON storage',()=>{
 const a=[63,28,19,9,1,4.5,0.5];
 const stored=JSON.parse(JSON.stringify(validateWeights({active:'V1',profiles:{...PROFILES,V1:a}})));
 assert.deepEqual(stored.profiles.V1,a);
 const rows=PRIZE_IDS.map(id=>({id,art:id,face_value:0,enabled:true,stock:id==='diamond1'?0:5}));
 const catalog=weightedCatalog(rows,stored);
 const counts=PRIZE_IDS.map(()=>0);
 for(let i=0;i<12500;i++){
  const prize=pickWeighted(catalog,total=>{assert.equal(total,12500);return i});
  counts[PRIZE_IDS.indexOf(prize.id)]++;
 }
 assert.deepEqual(counts,[6300,2800,1900,900,100,450,50]);
 assert.equal((counts[6]*100/12500).toFixed(2),'0.40');
 assert.equal(profileReady(catalog),true);
});
test('both draws use exact intervals down to one hundredth, without rounding invalid inputs',()=>{
 for(const n of [0,0.01,0.07,0.1,0.29,0.5,99.99,999999.99,1000000])assert.equal(validWeight(n),true);
 for(const n of [null,undefined,true,NaN,Infinity,'0.5',-0.01,0.009,0.001,1.999,1000000.01])assert.equal(validWeight(n),false);
 const a=Object.freeze([0,0.29,0.01,0,0.2,0,0,0.5]);
 const count=a.map(()=>0);
 for(let i=0;i<100;i++)count[drawIndex(a,n=>{assert.equal(n,100);return i})]++;
 assert.deepEqual(count,[0,29,1,0,20,0,0,50]);
 assert.equal(drawIndex([0,0,0]),-1);
 assert.equal(drawIndex([1,0.009]),-1);
 assert.equal(drawIndex([0,0.01,0]),1);
 assert.equal(drawIndex([1000000,999999.99,1000000,1000000,1000000,1000000,1000000,1000000],
  n=>{assert.equal(n,799999999);return n-1}),7);
});
