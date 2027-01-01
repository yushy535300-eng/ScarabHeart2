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
 for(const bad of [[1,1,1,1,1,1],[0,0,0,0,0,1,0],[1,0,0,0,0,0,-1],[1,0,0,0,0,0,0.1]]){
  assert.equal(validNC(bad),false);assert.throws(()=>validateWeights(profile(bad)),/invalid_weight_profile/);
 }
});
