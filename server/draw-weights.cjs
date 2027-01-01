'use strict';
const {randomInt}=require('node:crypto');

// Store the values as entered. Round-trip through hundredths so values such
// as 0.29 survive binary floating point, but 0.001 is never silently rounded.
function validWeight(n){
 return Number.isFinite(n)&&n>=0&&n<=1000000&&Math.round(n*100)/100===n;
}
function validGroup(a,length){
 return Array.isArray(a)&&a.length===length&&Array.from(a).every(validWeight);
}
function drawIndex(weights,random=randomInt){
 if(!Array.isArray(weights)||!Array.from(weights).every(validWeight))return -1;
 // Use exact integer intervals on both wheels. Existing integer profiles
 // retain their original range. Eight maximum weights need just 8e8 units.
 const units=weights.every(Number.isInteger)?weights:weights.map(n=>Math.round(n*100));
 const total=units.reduce((sum,w)=>sum+w,0);
 if(!total)return -1;
 let ticket=random(total);
 for(let i=0;i<units.length;i++){
  if(ticket<units[i])return i;
  ticket-=units[i];
 }
 return -1;
}
module.exports={validWeight,validGroup,drawIndex};
