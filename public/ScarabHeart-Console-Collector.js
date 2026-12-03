/* ScarabHeart Console Collector 1.1 — visible scene only, local memory. */
(function(w){
'use strict';
w.ScarabCollector?.stop?.();
function normalizeRoom(value){
 if(typeof value!=='string'&&typeof value!=='number')return null;
 const s=String(value).trim();const match=s.match(/^(?:房間|房號|機台|桌號|第|room|table)?\s*#?\s*(\d{1,6})\s*(?:號房|號桌|號|房|桌)?$/i);
 return match&&Number(match[1])>0?String(Number(match[1])):null;
}
function active(node){return node&&node.active!==false&&node.activeInHierarchy!==false;}
function nodes(w){let scene=null;try{scene=w.cc?.director?.getScene?.();}catch(_){}if(!scene)return [];const result=[],stack=[scene];while(stack.length&&result.length<16000){const n=stack.pop();if(!active(n))continue;result.push(n);const c=n.children||n._children||[];for(let i=c.length-1;i>=0;i--)stack.push(c[i]);}return result;}
function component(n,type){try{return type&&n.getComponent?.(type);}catch(_){return null;}}
function label(n,w){const c=component(n,w.cc?.Label)||component(n,'cc.Label');return c?.string??c?._string??null;}
function ancestors(n){const out=[];for(let i=0;n&&i<12;i++,n=n.parent)out.push(n);return out;}
function symbolId(frame){const name=frame?.name||frame?._name||'';const m=String(name).match(/^(?:symbol|sym)[_-]?(\d{1,2})(?:[_-](?:normal|idle|sprite|frame)(?:[_-]\d+)?)?$/i);return m&&+m[1]>0&&+m[1]<=99?'symbol_'+String(+m[1]).padStart(2,'0'):null;}
function validBoard(board){if(!board||typeof board!=='object')return false;const vals=Object.values(board);return vals.length>0&&vals.every(v=>Number.isInteger(v)&&v>=0)&&vals.reduce((a,b)=>a+b,0)<=30;}
function visibleInMask(n,w){try{const b=n.getBoundingBoxToWorld?.();if(!b)return true;const x=b.x+b.width/2,y=b.y+b.height/2;for(const parent of ancestors(n.parent)){const mask=component(parent,w.cc?.Mask);if(!mask||mask.enabled===false)continue;const r=parent.getBoundingBoxToWorld?.();if(r&&(x<r.x||y<r.y||x>r.x+r.width||y>r.y+r.height))return false;}return true;}catch(_){return true;}}
function readBoard(w,list){const counts={},frames=new Set(),positions=new Set();let candidateCount=0;
 for(const n of list){const chain=ancestors(n),path=chain.map(p=>p.name||'').join('/');if(/paytable|pay[_-]?table|help|rules|symbolPool|template/i.test(path))continue;
 const sprite=component(n,w.cc?.Sprite)||component(n,'cc.Sprite');if(!sprite||sprite.enabled===false||n.opacity===0)continue;const frame=sprite.spriteFrame||sprite._spriteFrame,id=symbolId(frame);if(/symbol|reel|roller|column|grid|board/i.test(path)&&frame&&(frame.name||frame._name)&&frames.size<30)frames.add(frame.name||frame._name);if(!id)continue;
 frames.add(frame.name||frame._name);if(!/symbol|reel|roller|column|grid|board/i.test(path))continue;candidateCount++;if(!visibleInMask(n,w))continue;
 let position=null;try{const b=n.getBoundingBoxToWorld?.();if(b&&b.width>0&&b.height>0)position=id+':'+Math.round(b.x+b.width/2)+':'+Math.round(b.y+b.height/2);}catch(_){}
 if(position&&positions.has(position))continue;if(position)positions.add(position);counts[id]=(counts[id]||0)+1;
 }
 if(validBoard(counts))return {board:counts,source:'cocos-visible-sprites',candidateCount,frames:[...frames].slice(0,30)};
 return {board:null,source:'none',candidateCount,frames:[...frames].slice(0,30),error:Object.values(counts).reduce((a,b)=>a+b,0)>30?'too-many-symbols':'no-symbols'};
}
function readRoom(w,list,board){
 const candidates=[];
 for(const n of list){const name=String(n.name||''),path=ancestors(n).map(p=>String(p.name||'')).join('/');if(/lobby|machineList|slotTableItem|paytable|help|rules/i.test(path))continue;
 const isButton=/slotTable2Btn|(?:current|seated)(?:Room|Table|Machine)/i.test(path);
 const isRoomLabel=/^(?:roomNumber|roomNo|tableNumber|machineNumber|slotTableNumber|currentRoomLabel|currentTableLabel)$/i.test(name);
 if(!isButton&&!isRoomLabel)continue;const r=normalizeRoom(label(n,w));if(r&&(isButton||board))candidates.push(r);
 }
 const unique=[...new Set(candidates)];if(unique.length===1)return {room:unique[0],source:'cocos-room-label'};
 return {room:null,source:'none'};
}

function parseAmount(value){
 const s=String(value??'').trim().replace(/^(?:可用餘額|可用余额|餘額|余额|balance|credit|wallet)\s*[:：]?\s*/i,'').replace(/^(?:NT\$|TWD|US\$|USD|\$|¥|￥)\s*/i,'');
 if(!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(s))return null;
 const n=Number(s.replace(/,/g,''));return Number.isFinite(n)&&n<=Number.MAX_SAFE_INTEGER/100?n:null;
}
function readBalance(w,list){
 const found=new Set();
 for(const n of list){
  const path=ancestors(n).map(p=>String(p.name||'')).join('/');
  if(/paytable|help|rules|template|popup|bet|wager|win|reward|payout|jackpot|history|demo/i.test(path)||n.opacity===0||!visibleInMask(n,w))continue;
  const value=label(n,w),name=String(n.name||'').replace(/[^a-z0-9]/gi,'').toLowerCase();
  const parent=String(n.parent?.name||'').replace(/[^a-z0-9]/gi,'').toLowerCase();
  if(!/^(?:可用餘額|可用余额|餘額|余额|balance|credit|wallet)\s*[:：]/i.test(String(value??'').trim())&&!/^(?:balance|credit|wallet|playerbalance|availablebalance|balancevalue|balancelabel|creditvalue|creditlabel|walletvalue|walletlabel)$/.test(name)&&!(/^(?:balance|credit|wallet|playerbalance|availablebalance)$/.test(parent)&&/^(?:value|amount|text|label|number|num)$/.test(name)))continue;
  const amount=parseAmount(value);if(amount!==null)found.add(amount);
 }
 return found.size===1?[...found][0]:null;
}
// Only explicit, visible label values. Never infer a round result from a balance change.
function readVisibleFields(w,list){
 const defs={
  bet:{names:/^(?:totalbet|betamount|totalbetlabel|wageramount|currentbet|betvalue)$/,prefix:/^(?:總投注|總押注|本局投注|投注金額|下注金額|total bet|bet amount|wager)\s*[:：]\s*/i},
  displayedWin:{names:/^(?:totalwin|totalwinlabel|winamount|winvalue|payoutamount|totalwinvalue)$/,prefix:/^(?:累計得分|總得分|總贏分|本局得分|本局派彩|total win|win amount|payout)\s*[:：]\s*/i},
  freeRemaining:{names:/^(?:freeremaining|freegamesremaining|freespinsremaining|remainingfreegames|remainingfreespins|freecountremaining)$/,prefix:/^(?:剩餘免費遊戲|剩餘免費轉|剩餘免遊|free spins remaining|free games remaining)\s*[:：]\s*/i},
  settledWin:{names:/^(?:settledwin|settledpayout|finalresultamount|finalwinamount)$/,prefix:/^(?:已結算得分|已結算派彩|最終結算得分|settled payout|settled win)\s*[:：]\s*/i}
 };
 const sets=Object.fromEntries(Object.keys(defs).map(k=>[k,new Set()]));
 for(const n of list){
  const path=ancestors(n).map(p=>String(p.name||'')).join('/');
  if(/paytable|pay[_-]?table|help|rules|template|history|lobby|machineList|slotTableItem/i.test(path)||ancestors(n).some(p=>p.opacity===0)||!visibleInMask(n,w))continue;
  const value=label(n,w);if(value==null)continue;
  const t=String(value).trim(),name=String(n.name||'').replace(/[^a-z0-9]/gi,'').toLowerCase();
  for(const [key,def] of Object.entries(defs)){
   const explicit=def.prefix.test(t);
   // Final settlement requires an explicit displayed settlement label, not merely a node name.
   if(!explicit&&(key==='settledWin'||!def.names.test(name)))continue;
   const amount=parseAmount(explicit?t.replace(def.prefix,''):t);
   if(amount!==null&&(key!=='freeRemaining'||Number.isInteger(amount)))sets[key].add(amount);
  }
 }
 return Object.fromEntries(Object.entries(sets).map(([k,v])=>[k,v.size===1?[...v][0]:null]));
}
const history=[];let current=null,baseline=null,lastRoom=null,timer=null;
const clone=x=>JSON.parse(JSON.stringify(x));
function collect(){
 let room=null,board=null,balance=null,error=null,fields={bet:null,displayedWin:null,freeRemaining:null,settledWin:null};
 try{const list=nodes(w);if(!list.length)error='scene-unavailable';else{board=readBoard(w,list).board;room=board?readRoom(w,list,board).room:null;balance=room?readBalance(w,list):null;if(room)fields=readVisibleFields(w,list);}}
 catch(_){room=null;board=null;balance=null;error='read-failed';}
 if(!room||room!==lastRoom)baseline=null;
 lastRoom=room;
 if(room&&balance!==null&&baseline===null)baseline=balance;
 current={timestamp:new Date().toISOString(),room,board:room?board:null,balance,...fields,balanceChange:balance!==null&&baseline!==null?Math.round((balance-baseline)*100)/100:null,status:error||(room?(balance===null?'balance-unavailable':'ready'):'waiting-room')};
 history.push(clone(current));if(history.length>600)history.shift();return clone(current);
}
function stop(){if(timer!==null){w.clearInterval(timer);timer=null;}w.removeEventListener('pagehide',stop);}
function start(){if(timer!==null)return;w.addEventListener('pagehide',stop);collect();timer=w.setInterval(collect,500);}
w.ScarabCollector=Object.freeze({get:()=>clone(current),history:()=>clone(history),export:()=>JSON.stringify(history,null,2),sample:collect,clear:()=>{history.length=0;baseline=null;return collect();},start,stop,status:()=>({running:timer!==null,samples:history.length,intervalMs:500,maxSamples:600})});
start();
})(window);
