'use strict';
(()=>{
 const entry=document.querySelector('body.role-root #nxNightcat');
 if(!entry)return;
 const panel=document.createElement('dialog');
 panel.id='ncPanel';
 panel.setAttribute('aria-labelledby','ncTitle');
 panel.innerHTML=`
  <div class="nc-head">
   <span class="nc-icon"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M20 15.5A9 9 0 0 1 8.5 4 9 9 0 1 0 20 15.5Z"/><path d="M17 2v7m-3.5-3.5h7M21 10v3m-1.5-1.5h3"/></svg></span>
   <div><small data-connection>Telegram</small><h2 id="ncTitle">夜貓行館3.0 自動發文</h2></div>
   <button type="button" class="nc-space" data-exit aria-label="關閉自動發文">×</button>
  </div>
  <div class="nc-tabs"><button data-write aria-pressed="true">編輯貼文</button><button data-history aria-pressed="false">排程與紀錄</button></div>
  <div role="status" class="nc-note" hidden></div>
  <div class="nc-body">
   <div class="nc-grid">
    <div class="nc-form">
     <label>標題<input data-title type="text" maxlength="80" placeholder="輸入貼文標題" autocomplete="off"></label>
     <label>內文<textarea data-text rows="5" maxlength="4096" placeholder="想對頻道訂閱者說什麼？"></textarea></label>
     <div>
      <input type="file" accept="image/jpeg,image/png,image/webp" data-choose hidden>
      <div class="nc-flex"><button data-file>＋ 加入圖片</button><button class="nc-danger" data-remove hidden>移除圖片</button></div>
      <small>選填一張自有或已授權的圖片，將自動壓縮。</small>
     </div>
     <label>連結（選填）<input data-url type="url" maxlength="1024" placeholder="https://" autocomplete="off" autocapitalize="none" spellcheck="false"></label>
     <label hidden data-label-wrap>連結文字<input data-label type="text" maxlength="30" placeholder="查看詳情" autocomplete="off"></label>
    </div>
    <div>
     <div class="nc-preview">
      <div class="nc-flex nc-end"><h3>貼文預覽</h3><small data-count></small></div>
      <div class="nc-message">
       <img alt="貼文預覽圖" hidden>
       <div><strong>夜貓行館3.0</strong><b></b><span></span><a hidden target="_blank" rel="noopener noreferrer"></a></div>
      </div>
      <small data-target></small>
     </div>
     <div class="nc-clock">
      <div class="nc-flex"><button data-now aria-pressed="true">立即發布</button><button data-later aria-pressed="false">指定時間</button></div>
      <label hidden data-time-wrap>發布時間（台灣時間）<input type="datetime-local" data-time></label>
     </div>
    </div>
   </div>
   <div data-list hidden>
    <div class="nc-flex nc-end"><h3>貼文紀錄</h3><small>台灣時間</small><div class="nc-space"><button data-refresh>重新整理</button></div></div>
    <div data-rows></div>
    <button data-more hidden>載入更多</button>
   </div>
  </div>
  <div class="nc-footer"><button data-reset>新貼文</button><button class="nc-space" data-save>存草稿</button><button class="nc-go" data-submit>確認發布</button></div>`;
 document.body.append(panel);
 entry.hidden=false;
 const $=query=>panel.querySelector(query);
 const field=name=>$('[data-'+name+']');
 const notice=$('.nc-note'),scroll=$('.nc-body'),img=$('.nc-message img');
 const statusNames={draft:'草稿',queued:'待發布',sending:'傳送中',sent:'已發布',failed:'失敗',uncertain:'待核對'};
 let current=null,photo='',dirty=false,later=false,busy=false,ready=false,channel='',next=null;
 let lastPayload='',requestId='',timer;
 const appTime=t=>new Date(t).toLocaleString('zh-TW',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
 function tell(message='',kind='ok'){
  notice.hidden=!message;notice.dataset.kind=kind;notice.textContent=message;
 }
 function lock(value){
  busy=value;
  for(const el of panel.querySelectorAll('button,input,textarea'))el.disabled=value;
  field('submit').disabled=value||!ready;
  panel.setAttribute('aria-busy',String(value));
 }
 async function run(task){
  if(busy)return;
  lock(true);tell();
  try{await task()}catch(err){tell(err.message||'操作失敗，請稍後再試。','error')}
  finally{lock(false)}
 }
 async function api(query='',body){
  let r,data;
  try{
   r=await fetch('/api/admin/agent/nightcat'+query,{
    credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(20000),
    ...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})
   });
   data=await r.json();
  }catch{throw Error(body?'未能確認操作結果，請先查看排程與紀錄，避免重複送出。':'讀取失敗，請檢查網路並重試。')}
  if(!r.ok||data.error||(body&&!data.ok))throw Error(data.error||'操作失敗，請重新整理後再試。');
  return data;
 }
 function https(url){
  try{const u=new URL(url);return u.protocol==='https:'&&!u.username&&!u.password&&/^https:\/\//i.test(url)&&!/[\s\\]/.test(url)}
  catch{return false}
 }
 function inputs(){
  const val=k=>field(k).value.trim(),url=val('url');
  return {title:val('title'),text:val('text'),url,label:url?val('label')||'查看詳情':'',photo};
 }
 function render(){
  const d=inputs(),link=$('.nc-message a'),limit=photo?1024:4096;
  const count='夜貓行館3.0'.length+d.title.length+d.text.length+3+(d.url?d.label.length+2:0);
  field('count').textContent=count+' / '+limit;
  field('count').classList.toggle('nc-danger-text',count>limit);
  for(const [selector,value,fallback] of [['b',d.title,'貼文標題'],['span',d.text,'內文將顯示於此']]){
   const el=$('.nc-message '+selector);
   el.textContent=value||fallback;el.dataset.empty=String(!value);
  }
  field('label-wrap').hidden=!d.url;
  link.hidden=!d.url;link.textContent=d.label;
  if(https(d.url))link.href=d.url;else link.removeAttribute('href');
  img.hidden=!photo;
  if(!photo)img.removeAttribute('src');else if(img.getAttribute('src')!==photo)img.src=photo;
  field('file').textContent=photo?'更換圖片':'＋ 加入圖片';
  field('remove').hidden=!photo;
  field('submit').textContent=later?'確認排程':'確認發布';
  field('time-wrap').hidden=!later;
  field('later').setAttribute('aria-pressed',String(later));field('now').setAttribute('aria-pressed',String(!later));
  field('target').textContent=ready?'發布至 '+channel:'請先到「抽獎通知」綁定夜貓行館3.0 頻道。';
  return count<=limit;
 }
 function populate(row){
  current=row?{id:row.id,version:row.version}:null;
  for(const k of ['title','text','url','label'])field(k).value=row?.[k]||'';
  photo=row?.photo||'';later=false;field('time').value='';dirty=false;
  requestId='';lastPayload='';render();
 }
 function tab(edit){
  clearTimeout(timer);
  $('.nc-grid').hidden=$('.nc-footer').hidden=!edit;field('list').hidden=edit;
  field('write').setAttribute('aria-pressed',String(edit));field('history').setAttribute('aria-pressed',String(!edit));
  scroll.scrollTop=0;
 }
 function element(tag,value,cls){
  const el=document.createElement(tag);if(cls)el.className=cls;if(value)el.textContent=value;return el;
 }
 function appendRow(row){
  const card=element('div','','nc-row'),head=element('div','','nc-flex');
  const status=element('span',statusNames[row.status]||'待確認','nc-pill');
  status.dataset.status=row.status;
  head.append(element('h3',row.title),status);card.append(head);
  const time=row.sentAt||row.scheduledAt;
  const meta=[row.hasPhoto?'圖文':'文字',time?(row.sentAt?'發布於 ':'預定 ')+appTime(time):''].filter(Boolean).join('  ·  ');
  card.append(element('small',meta));
  if(row.text)card.append(element('p',row.text.slice(0,96)+(row.text.length>96?'…':'')));
  if(row.status==='uncertain'||row.error)card.append(element('small',row.status==='uncertain'?'未確認送達，請先核對頻道。系統不會自動重送。':row.error,'nc-danger-text'));
  const buttons=element('div','','nc-flex');
  function add(label,handler,cls){
   const btn=element('button',label,cls);btn.onclick=()=>run(handler);buttons.append(btn);
  }
  if(row.status==='draft'||row.status==='failed'){
   add('編輯',async()=>{
    if(!canLeave())return;
    const {post}=await api('?id='+encodeURIComponent(row.id));
    if(!['draft','failed'].includes(post.status))throw Error('貼文狀態已變動，請重新整理。');
    populate(post);tab(true);field('title').focus();
   });
   add('刪除',()=>change(row,'delete'),'nc-danger');
  }else if(row.status==='queued')add('取消排程並存為草稿',()=>change(row,'cancel'));
  if(buttons.children.length)card.append(buttons);
  field('rows').append(card);
 }
 async function load(more=false){
  const data=await api(more?'?before='+encodeURIComponent(next):'');
  ready=data.ready===true;channel=data.channel||'夜貓行館3.0';
  field('connection').textContent=ready?'Telegram · 已綁定 '+(data.bot?'@'+data.bot.replace(/^@/,''):''):'Telegram · 尚未綁定頻道';
  render();if(!more)field('rows').replaceChildren();
  for(const row of data.posts)appendRow(row);
  if(!field('rows').children.length)field('rows').append(element('div','尚無貼文，請從「編輯貼文」開始。','nc-empty'));
  next=data.next;field('more').hidden=!next;
  if(!more&&!field('list').hidden&&data.posts.some(p=>p.status==='sending'||p.status==='queued'&&Date.parse(p.scheduledAt)<=Date.now()+10000)){
   clearTimeout(timer);
   timer=setTimeout(()=>{if(panel.open&&!field('list').hidden&&!busy)run(()=>load())},6000);
  }
 }
 async function change(row,action){
  const del=action==='delete';
  if(!confirm('確定'+(del?'刪除':'取消排程並保留草稿')+'「'+row.title+'」？'))return;
  await api('',{action,id:row.id,version:row.version});
  if(current?.id===row.id)populate();
  await load();tell(del?'已刪除草稿。':'排程已取消，貼文已轉回草稿。');
 }
 async function submit(action){
  const d=inputs();
  if(!d.title||!d.text)throw Error('請填寫標題及內文。');
  if(d.url&&!https(d.url))throw Error('請填入完整的 HTTPS 連結。');
  if(!render())throw Error('貼文超過字數上限，請縮短內容。');
  const payload={action,...current,...d};
  if(action!=='save'){
   if(!ready)throw Error('請先在抽獎通知中綁定頻道。');
   if(action==='schedule'){
    const date=new Date(field('time').value+'+08:00');
    if(!Number.isFinite(date.getTime())||date.getTime()<=Date.now())throw Error('請選擇未來的台灣時間。');
    payload.scheduledAt=date.toISOString();
   }
   const when=payload.scheduledAt?'於 '+appTime(payload.scheduledAt)+'（台灣時間）':'立即';
   if(!confirm('確定'+when+'發布至「'+channel+'」？\n\n'+d.title+'\n'+d.text.slice(0,140)+(d.text.length>140?'…':'')+(d.photo?'\n附圖 1 張':'')+(d.url?'\n'+d.url:'')))return;
  }
  const snapshot=JSON.stringify(payload);
  if(!requestId||lastPayload!==snapshot){requestId=crypto.randomUUID();lastPayload=snapshot}
  await api('',{...payload,requestId});
  populate();tab(false);field('rows').replaceChildren();field('more').hidden=true;
  try{await load()}catch{tell('已受理，紀錄讀取失敗。請按重新整理，勿重複送出。','warn');return}
  tell(action==='save'?'草稿已儲存。':action==='schedule'?'排程已建立。':'已提交發布，請以貼文狀態確認送達。');
 }
 async function compress(file){
  if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>20*1024*1024)throw Error('請選擇 20 MB 以內的 JPEG、PNG 或 WebP。');
  const src=URL.createObjectURL(file);
  try{
   const image=new Image();image.src=src;await image.decode();
   const w=image.naturalWidth,h=image.naturalHeight;
   if(!w||!h||Math.max(w,h)>20*Math.min(w,h))throw Error();
   const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
   for(const dim of [1920,1440,1080,800]){
    const ratio=Math.min(1,dim/Math.max(w,h));
    canvas.width=Math.max(1,Math.round(w*ratio));canvas.height=Math.max(1,Math.round(h*ratio));
    ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0,canvas.width,canvas.height);
    const value=canvas.toDataURL('image/jpeg',.85);
    if(value.startsWith('data:image/jpeg;base64,')&&value.length<=1228823)return value;
   }
   throw Error();
  }catch{throw Error('圖片無法處理，請換用較小、長寬比不超過 20 倍的圖片。')}
  finally{URL.revokeObjectURL(src)}
 }
 function canLeave(){return !dirty||confirm('尚有未儲存的變更，確定放棄嗎？')}
 field('file').onclick=()=>field('choose').click();
 field('choose').onchange=()=>{
  const file=field('choose').files[0];field('choose').value='';
  if(file)run(async()=>{photo=await compress(file);dirty=true;render()});
 };
 field('remove').onclick=()=>{photo='';dirty=true;render()};
 for(const key of ['title','text','url','label','time'])field(key).oninput=()=>{dirty=true;tell();render()};
 field('now').onclick=()=>{later=false;render()};
 field('later').onclick=()=>{later=true;render();field('time').focus()};
 field('reset').onclick=()=>{if(canLeave()){populate();tell();scroll.scrollTop=0;field('title').focus()}};
 field('submit').onclick=()=>run(()=>submit(later?'schedule':'publish'));
 field('save').onclick=()=>run(()=>submit('save'));
 field('write').onclick=()=>{tell();tab(true)};
 field('history').onclick=()=>{tab(false);run(()=>load())};
 field('refresh').onclick=()=>run(()=>load());
 field('more').onclick=()=>run(()=>load(true));
 field('exit').onclick=()=>{if(!busy&&canLeave())panel.close()};
 panel.oncancel=e=>{if(busy||!canLeave())e.preventDefault()};
 panel.onclose=()=>{clearTimeout(timer);populate();field('rows').replaceChildren()};
 entry.onclick=()=>{
  if(panel.open)return;
  ready=false;field('connection').textContent='Telegram · 讀取中…';populate();tab(true);panel.showModal();
  run(()=>load());
 };
})();
