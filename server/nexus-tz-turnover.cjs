'use strict';
// Fields and request format verified from user-provided TZ HAR. Never store or log raw provider response.
const TZ_ORIGIN='https://www.tz6868.com';
const SCALE=10000n;
const PAGE_SIZE=10;
const MAX_PAGES=100;
const DAILY_REWARDS=Object.freeze([
 Object.freeze({threshold:5000,nc:1}),Object.freeze({threshold:10000,nc:2}),Object.freeze({threshold:30000,nc:5}),
 Object.freeze({threshold:50000,nc:10}),Object.freeze({threshold:100000,nc:15})
]);
const WEEKLY_REWARDS=Object.freeze(DAILY_REWARDS.map(r=>Object.freeze({threshold:r.threshold*7,nc:r.nc})));
const fault=(status,code)=>Object.assign(new Error(code),{status,code});
function taipeiDate(date=new Date()){
 const p=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(date);
 return ['year','month','day'].map(k=>p.find(x=>x.type===k)?.value).join('-');
}
function addDays(day,n){const d=new Date(day+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10)}
function periodRange(period,now=new Date()){
 const today=taipeiDate(now);let start=today,end=today;
 if(period==='week'||period==='lastWeek'){
  const dayOfWeek=(new Date(today+'T00:00:00Z').getUTCDay()+6)%7;
  start=addDays(today,-dayOfWeek-(period==='lastWeek'?7:0));end=addDays(start,6);
 }else if(period!=='day')throw fault(400,'invalid_period');
 return {period,start,end,st:start+'T00:00:00+08:00',et:end+'T23:59:59+08:00'};
}
function minorAmount(value){
 if(!(typeof value==='number'&&Number.isFinite(value)||typeof value==='string'))throw fault(502,'invalid_valid_turnover');
 const s=String(value);
 if(!/^(?:0|[1-9][0-9]{0,12})(?:\.[0-9]{1,4})?$/.test(s))throw fault(502,'invalid_valid_turnover');
 const [whole,frac='']=s.split('.');
 return BigInt(whole)*SCALE+BigInt(frac.padEnd(4,'0'));
}
function decimalAmount(value){const whole=value/SCALE,frac=String(value%SCALE).padStart(4,'0').replace(/0+$/,'');return frac?whole+'.'+frac:String(whole)}
function normalizePage(body,range,expectedPage){
 if(!body||body.code!==200||!body.pages||typeof body.pages!=='object')throw fault(502,'invalid_turnover_response');
 const pg=body.pages;
 for(const k of ['page_size','page_num','page_total','total_records'])if(!Number.isSafeInteger(pg[k])||pg[k]<0)throw fault(502,'invalid_turnover_pagination');
 if(pg.page_num!==expectedPage||pg.page_size!==PAGE_SIZE||pg.page_total>MAX_PAGES||pg.total_records>MAX_PAGES*PAGE_SIZE)throw fault(502,'incomplete_turnover_report');
 const rows=body.data===null&&pg.total_records===0?[]:body.data;
 if(!Array.isArray(rows)||rows.length>PAGE_SIZE||pg.page_total!==Math.ceil(pg.total_records/PAGE_SIZE))throw fault(502,'invalid_turnover_pagination');
 if(rows.length!==Math.min(PAGE_SIZE,Math.max(0,pg.total_records-(expectedPage-1)*PAGE_SIZE)))throw fault(502,'incomplete_turnover_report');
 return {pageTotal:pg.page_total,totalRecords:pg.total_records,rows:rows.map(row=>{
  if(!row||typeof row.record_game_code!=='string'||!row.record_game_code||row.record_game_code.length>80||
   typeof row.record_game_bet_time!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(row.record_game_bet_time)||
   row.record_game_bet_time<range.start||row.record_game_bet_time>range.end)throw fault(502,'invalid_turnover_row');
  // The misspelling "vaild" is the actual TZ API key. Never substitute bet_number or bet_result.
  const amount=minorAmount(row.record_game_bet_vaild_number);
  return {code:row.record_game_code,date:row.record_game_bet_time,amount};
 })};
}
async function readTurnover(token,period,{fetchImpl=fetch,now=new Date()}={}){
 if(typeof token!=='string'||token.length<16||token.length>8192||/[\r\n]/.test(token))throw fault(401,'invalid_token');
 const range=periodRange(period,now);let pageTotal=1,totalRecords=null;const groups=new Map(),byProvider=new Map();let total=0n;
 for(let page=1;page<=pageTotal;page++){
  const url=new URL('/api/v1/user/record/bet',TZ_ORIGIN);
  url.search=new URLSearchParams({st:range.st,et:range.et,ps:String(PAGE_SIZE),p:String(page)}).toString();
  let response;try{response=await fetchImpl(url.href,{method:'GET',redirect:'error',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+token,Accept:'application/json'}})}catch{throw fault(503,'turnover_unreachable')}
  if(response.status===401||response.status===403)throw fault(401,'platform_login_expired');
  if(!response.ok)throw fault(502,'turnover_unavailable');
  let body;try{body=await response.json()}catch{throw fault(502,'invalid_turnover_response')}
  if(Number(body?.code)===401||Number(body?.code)===403)throw fault(401,'platform_login_expired');
  const result=normalizePage(body,range,page);
  if(page===1){pageTotal=result.pageTotal;totalRecords=result.totalRecords}
  else if(result.pageTotal!==pageTotal||result.totalRecords!==totalRecords)throw fault(409,'turnover_report_changed');
  for(const r of result.rows){
   const k=JSON.stringify([r.code,r.date]);
   if(groups.has(k))throw fault(409,'duplicate_turnover_group');
   groups.set(k,r);total+=r.amount;byProvider.set(r.code,(byProvider.get(r.code)||0n)+r.amount);
  }
 }
 if(groups.size!==totalRecords)throw fault(502,'incomplete_turnover_report');
 return {period,startsOn:range.start,endsOn:range.end,total:decimalAmount(total),providerTotals:[...byProvider].map(([code,v])=>({code,total:decimalAmount(v)})),records:groups.size,observedAt:now.toISOString()};
}
function dailyEligible(total,rules=DAILY_REWARDS){const amount=minorAmount(total);return rules.filter(r=>minorAmount(r.threshold)<=amount).map(r=>({...r}))}
module.exports={TZ_ORIGIN,DAILY_REWARDS,WEEKLY_REWARDS,periodRange,minorAmount,decimalAmount,normalizePage,readTurnover,dailyEligible};
