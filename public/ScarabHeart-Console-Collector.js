/* ScarabHeart Console Collector 1.5.1 — visible page changes and persistent export. */
(function(w){
'use strict';
if(w.ScarabCollector?.destroy)w.ScarabCollector.destroy();else w.ScarabCollector?.stop?.();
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
function readBoard(w,list){const counts={},frames=new Set(),positions=new Set(),cells=[];let candidateCount=0;
 for(const n of list){const chain=ancestors(n),path=chain.map(p=>p.name||'').join('/');if(/paytable|pay[_-]?table|help|rules|symbolPool|template/i.test(path))continue;
 const sprite=component(n,w.cc?.Sprite)||component(n,'cc.Sprite');if(!sprite||sprite.enabled===false||chain.some(p=>p.opacity===0))continue;const frame=sprite.spriteFrame||sprite._spriteFrame,id=symbolId(frame);if(/symbol|reel|roller|column|grid|board/i.test(path)&&frame&&(frame.name||frame._name)&&frames.size<30)frames.add(frame.name||frame._name);if(!id)continue;
 frames.add(frame.name||frame._name);if(!/symbol|reel|roller|column|grid|board/i.test(path))continue;candidateCount++;if(!visibleInMask(n,w))continue;
 let position=null,point=null;try{const b=n.getBoundingBoxToWorld?.();if(b&&b.width>0&&b.height>0){point={x:Math.round(b.x+b.width/2),y:Math.round(b.y+b.height/2)};position=id+':'+point.x+':'+point.y;}}catch(_){}
 if(position&&positions.has(position))continue;if(position)positions.add(position);counts[id]=(counts[id]||0)+1;if(point&&cells.length<30)cells.push({symbol:id,...point});
 }
 if(validBoard(counts))return {board:counts,source:'cocos-visible-sprites',candidateCount,cells:cells.sort((a,b)=>a.y-b.y||a.x-b.x||a.symbol.localeCompare(b.symbol)),frames:[...frames].slice(0,30)};
 return {board:null,source:'none',candidateCount,frames:[...frames].slice(0,30),error:Object.values(counts).reduce((a,b)=>a+b,0)>30?'too-many-symbols':'no-symbols'};
}
function readRoom(w,list,board){
 const candidates=[];
 for(const n of list){const name=String(n.name||''),path=ancestors(n).map(p=>String(p.name||'')).join('/');if(ancestors(n).some(p=>p.opacity===0)||!visibleInMask(n,w))continue;if(/lobby|machineList|slotTableItem|paytable|help|rules/i.test(path))continue;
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
  if(/paytable|help|rules|template|popup|bet|wager|win|reward|payout|jackpot|history|demo/i.test(path)||ancestors(n).some(p=>p.opacity===0)||!visibleInMask(n,w))continue;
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
  bet:{names:/^(?:totalbet|betamount|totalbetlabel|wageramount|currentbet|betvalue|betlabel|betamountlabel|betnumlabel)$/,path:/^label\/betContent(?:\/|$)/i,prefix:/^(?:總投注|總押注|本局投注|投注金額|下注金額|total bet|bet amount|wager)\s*[:：]\s*/i},
  displayedWin:{names:/^(?:totalwin|totalwinlabel|winamount|winvalue|payoutamount|totalwinvalue)$/,prefix:/^(?:累計得分|總得分|總贏分|本局得分|本局派彩|total win|win amount|payout)\s*[:：]\s*/i},
  freeRemaining:{names:/^(?:freeremaining|freegamesremaining|freespinsremaining|remainingfreegames|remainingfreespins|freecountremaining)$/,prefix:/^(?:剩餘免費遊戲|剩餘免費轉|剩餘免遊|free spins remaining|free games remaining)\s*[:：]\s*/i},
  settledWin:{names:/^(?:settledwin|settledpayout|finalresultamount|finalwinamount)$/,prefix:/^(?:已結算得分|已結算派彩|最終結算得分|settled payout|settled win)\s*[:：]\s*/i}
 };
 const sets=Object.fromEntries(Object.keys(defs).map(k=>[k,new Set()]));
 const coverage=Object.fromEntries(Object.keys(defs).map(k=>[k,{matched:0,parsed:0,rejected:0}]));
 for(const n of list){
  const path=ancestors(n).map(p=>String(p.name||'')).join('/');
  if(/paytable|pay[_-]?table|help|rules|template|history|lobby|machineList|slotTableItem/i.test(path)||ancestors(n).some(p=>p.opacity===0)||!visibleInMask(n,w))continue;
  const value=label(n,w);if(value==null)continue;
  const t=String(value).trim(),name=String(n.name||'').replace(/[^a-z0-9]/gi,'').toLowerCase();
  for(const [key,def] of Object.entries(defs)){
   const explicit=def.prefix.test(t);
   // Final settlement requires an explicit displayed settlement label, not merely a node name.
   if(!explicit&&(key==='settledWin'||!def.names.test(name)&&!def.path?.test(path)))continue;
   coverage[key].matched++;
   const amount=parseAmount(explicit?t.replace(def.prefix,''):t);
   if(amount!==null&&(key!=='freeRemaining'||Number.isInteger(amount))){sets[key].add(amount);coverage[key].parsed++;}else coverage[key].rejected++;
  }
 }
 for(const [k,v] of Object.entries(sets)){coverage[k].status=v.size===1?'observed':v.size>1?'ambiguous':coverage[k].matched?'unparseable':'not-observed';}
 return {values:Object.fromEntries(Object.entries(sets).map(([k,v])=>[k,v.size===1?[...v][0]:null])),coverage};
}

const LIMIT=12000, BYTE_LIMIT=3000000, STORE_LIMIT=1000000;
const shared=w.__SCARAB_COLLECTOR_STORAGE;
const KEY='scarab-collector-v12-local-tab';
const clone=x=>JSON.parse(JSON.stringify(x));
const timestamp=()=>new Date().toISOString();
let entries=[],bytes=0,dropped=0,seq=0,current=null,baseline=null,lastRoom=null,timer=null,lastFingerprint='',lastSampleAt=0,lastFlushAt=0,startedAt=timestamp(),persist=false,storageStatus='記憶體',host=null,ui=null,shouldResume=false;
function safeVersion(value){return typeof value==='string'&&/^[0-9][0-9A-Za-z.+_-]{0,39}$/.test(value)?value:null;}
function environment(){return {engineVersion:safeVersion(w.cc?.ENGINE_VERSION??w.cc?.VERSION),sceneAvailable:!!w.cc?.director,viewport:{width:Math.round(w.innerWidth||0),height:Math.round(w.innerHeight||0),pixelRatio:Number(w.devicePixelRatio)||1},online:w.navigator?.onLine??null,visibility:w.document?.visibilityState??null,signalModule:!!w.__SCARAB_SIGNALS,signalDataModule:!!w.__SCARAB_SIGNAL_DATA};}
function log(kind,data){
 const row={id:w.crypto?.randomUUID?.(),seq:++seq,time:timestamp(),kind,data};
 const size=JSON.stringify(row).length*2;
 if(size>BYTE_LIMIT)return;
 entries.push({row,size});bytes+=size;
 while(entries.length>LIMIT||bytes>BYTE_LIMIT){bytes-=entries.shift().size;dropped++;}
 refreshUI();
}
function report(includeArchive=true){const coverage={};for(const {row} of entries){if(row.kind!=='sample')continue;for(const key of ['room','board','balance','bet','displayedWin','freeRemaining','settledWin']){const k=coverage[key]??(coverage[key]={observed:0,missing:0});if(row.data?.[key]!=null)k.observed++;else k.missing++;}}return {schema:'scarab-visible-diagnostics/1.2',collectorVersion:'1.5.1',coverage,startedAt,exportedAt:timestamp(),sampleIntervalMs:500,retention:{maxEvents:LIMIT,approxMaxBytes:BYTE_LIMIT,droppedEvents:dropped},environment:environment(),latest:current,events:includeArchive&&shared?[...(shared.archive||[]),...entries.map(x=>x.row)].sort((a,b)=>a.time.localeCompare(b.time)):entries.map(x=>x.row)};}
function flush(force=false){
 if(!persist||(!force&&Date.now()-lastFlushAt<5000))return;
 lastFlushAt=Date.now();
 try{
  const data=report(false);let snapshot=JSON.stringify(data);
  while(snapshot.length*2>STORE_LIMIT&&data.events.length>1){const n=Math.max(1,Math.ceil(data.events.length*.15));data.events.splice(0,n);data.retention.droppedEvents+=n;snapshot=JSON.stringify(data);}
  if(snapshot.length*2>STORE_LIMIT)throw Error('storage-limit');
  if(shared){shared.save(snapshot);storageStatus='跨頁紀錄';}
  else{w.sessionStorage.setItem(KEY,snapshot);storageStatus='本分頁儲存';}
 }catch(_){storageStatus='儲存不可用，請直接下載';}
 refreshUI();
}
function restore(){
 try{const raw=shared?.restore||w.sessionStorage.getItem(KEY);if(!raw||raw.length*2>STORE_LIMIT)return;const data=JSON.parse(raw);
  if(data.schema!=='scarab-visible-diagnostics/1.2'||!Array.isArray(data.events))return;
  persist=true;storageStatus=shared?'跨頁紀錄':'本分頁儲存';startedAt=typeof data.startedAt==='string'?data.startedAt:startedAt;
  dropped=Math.max(0,Number(data.retention?.droppedEvents)||0);
  for(const row of data.events.slice(-LIMIT)){if(!row||!Number.isSafeInteger(row.seq)||typeof row.kind!=='string'||!['sample','environment','diagnostic','marker','page'].includes(row.kind))continue;const size=JSON.stringify(row).length*2;if(bytes+size>BYTE_LIMIT)break;entries.push({row,size});bytes+=size;seq=Math.max(seq,row.seq);}
 }catch(_){storageStatus='儲存不可用';}
}
const privateElements='input,textarea,select,option,[contenteditable],script,style,noscript,iframe,[hidden],[aria-hidden="true"],[data-private],#scarab-collector-panel,#scarab-tz-controller,#scarab-iphone-status';
let lastPageSnapshot='', pageObserver=null, updateTimer=null;
function safeVisibleText(value){
 return String(value??'').replace(/https?:\/\/\S+/gi,'[網址省略]')
  .replace(/\b[A-Za-z0-9_-]{24,}(?:\.[A-Za-z0-9_-]+)*\b/g,'[識別碼省略]')
  .replace(/(?:密碼|驗證碼|OTP|password|token|cookie|授權碼)\s*[:：=]\s*\S+/gi,'[敏感欄位省略]')
  .replace(/\s+/g,' ').trim();
}
function recordPage(){
 const d=w.document;
 if(!shared||!d?.body||d.visibilityState==='hidden')return;
 const text=[],canvasText=[];
 const walker=d.createTreeWalker(d.body,w.NodeFilter.SHOW_TEXT);
 let length=0,truncated=false;
 for(let item=walker.nextNode();item;item=walker.nextNode()){
  const parent=item.parentElement;
  if(!parent||parent.closest(privateElements)||!parent.getClientRects().length)continue;
  if(w.getComputedStyle(parent).visibility!=='visible')continue;
  const value=safeVisibleText(item.nodeValue);
  if(!value)continue;
  if(length+value.length>32000){truncated=true;break;}
  text.push(value);length+=value.length;
 }
 if(!shared.navigationOnly){
  for(const item of nodes(w)){
   if(canvasText.length>=250){truncated=true;break;}
   if(ancestors(item).some(n=>n.opacity===0)||!visibleInMask(item,w))continue;
   const value=safeVisibleText(label(item,w));
   if(value)canvasText.push(value.slice(0,256));
  }
 }
 const location=w.location;
 const page={site:shared.site,title:safeVisibleText(d.title).slice(0,200),
  path:location.pathname.split('/').map(part=>part.length>24?'[識別碼省略]':part).join('/'),
  text,canvasText,truncated};
 const fingerprint=JSON.stringify({...page,path:location.pathname});
 if(lastPageSnapshot!==fingerprint){lastPageSnapshot=fingerprint;log('page',page);}
}
function watchPage(){
 if(!shared||!w.document?.body||!w.MutationObserver)return;
 pageObserver=new w.MutationObserver(records=>{
  if(records.every(record=>host?.contains(record.target)||record.target.getRootNode()?.host===host))return;
  if(updateTimer!==null)return;
  updateTimer=w.setTimeout(()=>{updateTimer=null;recordPage();flush();},150);
 });
 pageObserver.observe(w.document.body,{subtree:true,childList:true,characterData:true,attributes:true,
  attributeFilter:['hidden','class','style','aria-hidden','aria-expanded']});
}
function collect(){
 recordPage();
 if(shared?.navigationOnly){flush();return null;}
 let room=null,board=null,balance=null,error=null,fields={bet:null,displayedWin:null,freeRemaining:null,settledWin:null},boardDetails=null,roomSource=null,fieldCoverage=null;
 try{const list=nodes(w);if(!list.length)error='scene-unavailable';else{
  const observed=readBoard(w,list);board=observed.board;
  const r=board?readRoom(w,list,board):{room:null,source:'none'};room=r.room;roomSource=r.source;
  boardDetails={source:observed.source,candidateCount:observed.candidateCount,visibleCells:room?(observed.cells||[]):[],error:observed.error||null,activeSceneNodeCount:list.length};
  balance=room?readBalance(w,list):null;if(room){const observedFields=readVisibleFields(w,list);fields=observedFields.values;fieldCoverage=observedFields.coverage;}
 }}catch(_){room=null;board=null;balance=null;boardDetails=null;roomSource=null;fields={bet:null,displayedWin:null,freeRemaining:null,settledWin:null};error='read-failed';}
 if(!room||room!==lastRoom)baseline=null;
 lastRoom=room;
 if(room&&balance!==null&&baseline===null)baseline=balance;
 const snapshot={room,roomSource,board:room?board:null,boardDetails,balance,...fields,fieldCoverage,balanceChange:balance!==null&&baseline!==null?Math.round((balance-baseline)*100)/100:null,status:error||(room?(balance===null?'balance-unavailable':'ready'):'waiting-room')};
 const fingerprint=JSON.stringify(snapshot),now=Date.now();
 const previous=current;
 current={timestamp:timestamp(),...snapshot};
 if(fingerprint!==lastFingerprint||now-lastSampleAt>=15000){
  const changed=Object.keys(snapshot).filter(k=>JSON.stringify(previous?.[k])!==JSON.stringify(snapshot[k]));
  log('sample',{...current,changedFields:changed,heartbeat:fingerprint===lastFingerprint});
  lastFingerprint=fingerprint;lastSampleAt=now;
 }
 flush();refreshUI();return clone(current);
}
function stop(){pageObserver?.disconnect();if(updateTimer!==null){w.clearTimeout(updateTimer);updateTimer=null;}if(timer!==null){w.clearInterval(timer);timer=null;}flush(true);refreshUI();}
function start(){if(timer!==null)return;lastFingerprint='';lastPageSnapshot='';watchPage();collect();timer=w.setInterval(collect,500);refreshUI();}
function mark(){log('marker',{label:'manual-marker'});flush(true);}
function clear(){entries=[];bytes=0;dropped=0;seq=0;current=null;baseline=null;lastRoom=null;lastFingerprint='';startedAt=timestamp();try{w.sessionStorage.removeItem(KEY);}catch(_){}if(timer!==null)collect();if(shared)shared.clear();flush(true);refreshUI();}
function setPersistence(value){persist=!!value;storageStatus=persist?'本分頁儲存':'記憶體';if(persist)flush(true);else try{w.sessionStorage.removeItem(KEY);}catch(_){}refreshUI();}
function download(){
 const blob=new Blob([JSON.stringify(report(),null,2)],{type:'application/json;charset=utf-8'});
 const url=w.URL.createObjectURL(blob),a=w.document.createElement('a');
 a.href=url;a.download='ScarabHeart-Diagnostics-'+new Date().toISOString().replace(/[:.]/g,'-')+'.json';
 w.document.body.append(a);a.click();a.remove();w.setTimeout(()=>w.URL.revokeObjectURL(url),60000);
}
async function share(){
 const file=new File([JSON.stringify(report(),null,2)],'ScarabHeart-Diagnostics-'+new Date().toISOString().replace(/[:.]/g,'-')+'.json',{type:'application/json'});
 if(!w.navigator?.share||!w.navigator?.canShare?.({files:[file]})){download();return;}
 try{await w.navigator.share({files:[file]});}catch(e){if(e?.name!=='AbortError'&&ui)ui.notice.textContent='分享失敗，請改用下載 JSON。';}
}
function refreshUI(){
 if(!ui)return;
 ui.count.textContent=String(entries.length)+' 筆事件｜'+(timer!==null?'採集中':'已暫停');
 ui.detail.textContent='房號：'+(current?.room??'—')+'｜狀態：'+(current?.status??'等待採集')+'｜'+storageStatus;
 ui.fields.textContent='餘額 '+(current?.balance??'—')+'｜投注 '+(current?.bet??'—')+'｜得分 '+(current?.displayedWin??'—')+'｜FREE '+(current?.freeRemaining??'—')+'｜已公開結算 '+(current?.settledWin??'—');
 ui.loss.textContent=dropped?'已淘汰 '+dropped+' 筆舊事件（容量限制）':'尚無容量淘汰';
 ui.pause.textContent=timer!==null?'暫停採集':'繼續採集';
 ui.persist.checked=persist;
}
function mount(){
 const d=w.document;if(!d?.body||host?.isConnected)return;
 host=d.createElement('div');host.id='scarab-collector-panel';
 host.style.cssText='position:fixed;right:12px;bottom:max(84px,calc(env(safe-area-inset-bottom) + 76px));z-index:2147483647;max-width:calc(100vw - 24px);pointer-events:auto;font:13px system-ui,-apple-system,sans-serif;';
 const root=host.attachShadow({mode:'open'});
 const style=d.createElement('style');style.textContent=':host{color:#eefaff}button{font:inherit;cursor:pointer;color:#effaff;background:#152b40;border:1px solid #4a859b;border-radius:8px;padding:9px 11px;touch-action:manipulation}button:focus-visible{outline:2px solid #f5ce77}section{width:min(320px,calc(100vw - 24px));box-sizing:border-box;max-height:calc(100dvh - 110px);overflow:auto;padding:12px;border:1px solid #6bb8d6;border-radius:14px;background:#091726;box-shadow:0 8px 25px #0009}section[hidden]{display:none}p{margin:7px 0;line-height:1.5;overflow-wrap:anywhere}.actions{display:grid;grid-template-columns:1fr 1fr;gap:6px}.head{display:flex;justify-content:space-between;align-items:center;gap:8px}.primary{background:#165c73}label{display:flex;gap:6px;align-items:center;margin-top:10px}small{display:block;line-height:1.5;color:#b5c9d6;margin-top:8px}';
 root.append(style);
 const make=(tag,text)=>{const el=d.createElement(tag);if(text)el.textContent=text;return el;};
 const button=(text,fn)=>{const el=make('button',text);el.type='button';el.addEventListener('click',fn);return el;};
 const panel=make('section');panel.hidden=true;
 const toggle=button('資料紀錄',()=>{panel.hidden=!panel.hidden;toggle.hidden=!panel.hidden;shared?.refresh();refreshUI();});
 const head=make('div');head.className='head';head.append(make('strong','聖甲之心｜資料診斷'),button('收合',()=>{panel.hidden=true;toggle.hidden=false;}));
 const count=make('p'),detail=make('p'),fields=make('p'),loss=make('small'),notice=make('small');
 const actions=make('div');actions.className='actions';
 const save=button('下載 JSON',download);save.className='primary';
 const pause=button('暫停採集',()=>timer!==null?stop():start());
 actions.append(save,button('分享檔案',()=>void share()),pause,button('標記事件',mark),button('清除紀錄',()=>{if(w.confirm('確定清除本次採集資料？'))clear();}));
 const persistInput=make('input');persistInput.type='checkbox';persistInput.addEventListener('change',()=>setPersistence(persistInput.checked));
 const label=make('label');label.hidden=!!shared;label.append(persistInput,make('span','保留本分頁紀錄（重新整理可恢復）'));
 panel.append(head,count,detail,fields,actions,label,loss,notice,make('small','僅採集畫面可見資料與環境診斷。紀錄保存在此裝置，不記錄密碼或授權。下載檔案可能包含遊戲金額，分享前請確認。'));
 root.append(toggle,panel);d.body.append(host);ui={count,detail,fields,loss,notice,pause,persist:persistInput};refreshUI();
}
function onEnvironment(){log('environment',environment());if(shared&&w.document.visibilityState==='visible')shared.refresh();flush();}
function onError(){log('diagnostic',{category:'script-error'});flush();}
function onRejection(){log('diagnostic',{category:'unhandled-rejection'});flush();}
function onHide(){shouldResume=timer!==null;stop();}
function onShow(e){if(e.persisted){mount();if(shouldResume)start();}}
function destroy(){stop();for(const [name,fn] of [['online',onEnvironment],['offline',onEnvironment],['resize',onEnvironment],['error',onError],['unhandledrejection',onRejection],['pagehide',onHide],['pageshow',onShow]])w.removeEventListener(name,fn);w.document?.removeEventListener('visibilitychange',onEnvironment);host?.remove();host=null;ui=null;}
restore();
if(shared){persist=true;storageStatus='跨頁紀錄';}
w.ScarabCollector=Object.freeze({get:()=>clone(current),history:()=>clone(entries.filter(x=>x.row.kind==='sample').map(x=>x.row.data)),export:()=>JSON.stringify(report(),null,2),download,sample:collect,clear,start,stop,destroy,status:()=>({running:timer!==null,events:entries.length,dropped,intervalMs:500,maxEvents:LIMIT,persistence:persist})});
for(const [name,fn] of [['online',onEnvironment],['offline',onEnvironment],['resize',onEnvironment],['error',onError],['unhandledrejection',onRejection],['pagehide',onHide],['pageshow',onShow]])w.addEventListener(name,fn);
w.document?.addEventListener('visibilitychange',onEnvironment);
mount();log('environment',environment());start();
})(window);
