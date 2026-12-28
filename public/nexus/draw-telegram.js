'use strict';
(()=>{
 const entry=document.querySelector('body.role-root #nxDrawNotice');
 if(!entry)return;
 const panel=document.createElement('dialog');
 panel.id='nxDrawTelegram';
 panel.setAttribute('aria-labelledby','nxDrawTelegramTitle');
 panel.innerHTML=`
  <header><span aria-hidden="true"></span><div><small>Telegram</small><h2 id="nxDrawTelegramTitle">抽獎通知</h2></div>
   <button type="button" data-exit aria-label="關閉抽獎通知">×</button>
  </header>
  <p>綁定後，每筆成功的 NC 幣與鑽石抽獎都會傳到 Telegram，包含未中獎。失敗的抽獎不通知，也不補發歷史紀錄。</p>
  <div class="tg-status" role="status"><b>正在讀取設定…</b><span></span></div>
  <div data-settings hidden>
   <p class="tg-error" data-failed hidden>最近一次通知傳送失敗，請檢查機器人是否遭封鎖，或重新綁定。</p>
   <div class="tg-pending" hidden>
    <strong></strong>
    <a data-link target="_blank" rel="noopener noreferrer" hidden>開啟 Telegram ↗</a>
    <p>開啟 Telegram，按「開始」或 Start，再於 10 分鐘內回來按「確認綁定」。</p>
    <button type="button" data-confirm>確認綁定</button>
   </div>
   <form autocomplete="off">
    <p>在 Telegram 私訊 <a href="https://t.me/BotFather" target="_blank" rel="noopener noreferrer">@BotFather</a>，輸入 <b>/newbot</b> 建立專用機器人，將收到的 Bot Token 貼到下方。</p>
    <label>Bot Token<input type="password" autocomplete="off" autocapitalize="off" spellcheck="false" required maxlength="200" placeholder="貼上 Bot Token"></label>
    <button type="submit">開始綁定</button>
   </form>
   <div class="tg-actions" hidden>
    <button type="button" class="tg-secondary" data-change>重新綁定</button>
    <button type="button" class="tg-secondary" data-disable>停用通知</button>
   </div>
   <div data-question hidden>
    <p>確定停用 Telegram 抽獎通知？停用後就不會收到新的抽獎結果。</p>
    <div class="tg-actions"><button type="button" class="tg-secondary" data-cancel>取消</button><button type="button" data-stop>確認停用</button></div>
   </div>
  </div>
  <p class="tg-error" role="alert" hidden></p>
  <button type="button" data-retry hidden>重新讀取</button>`;
 panel.querySelector('header span').append(entry.querySelector('svg').cloneNode(true));
 document.body.append(panel);
 entry.hidden=false;
 const $=s=>panel.querySelector(s);
 const form=$('form'),input=$('input'),link=$('[data-link]'),status=$('.tg-status');
 const settings=$('[data-settings]'),actions=$('.tg-actions'),pending=$('.tg-pending'),question=$('[data-question]');
 const retry=$('[data-retry]'),error=$('[role="alert"]');
 const handle=name=>name?'@'+String(name).replace(/^@/,''):'';
 let busy=false,current;
 function clearLink(){link.hidden=true;link.removeAttribute('href')}
 function render(data){
  current=data;
  const {enabled,failed,bot,pending:waiting,pendingBot}=data;
  status.dataset.mode=failed?'error':enabled?'on':waiting?'pending':'off';
  status.querySelector('b').textContent=enabled?'已啟用':waiting?'等待確認':'尚未啟用';
  status.querySelector('span').textContent=enabled?handle(bot):'';
  settings.hidden=false;question.hidden=true;
  $('[data-failed]').hidden=!failed;
  pending.hidden=!waiting;
  pending.querySelector('strong').textContent='等待綁定 '+handle(pendingBot);
  form.hidden=enabled||waiting;
  actions.hidden=!form.hidden;
  $('[data-change]').hidden=false;
  $('[data-disable]').hidden=!enabled;
 }
 function showError(text){
  error.textContent=text;error.hidden=false;
  error.scrollIntoView({block:'nearest'});
 }
 async function request(action){
  if(busy)return;
  const body={action};
  if(action==='start'){
   body.token=input.value.trim();input.value='';
   if(!body.token)return showError('請輸入 Bot Token。');
  }
  busy=true;error.hidden=true;retry.hidden=true;
  for(const el of settings.querySelectorAll('button,input'))el.disabled=true;
  try{
   const response=await fetch('/api/admin/agent/draw-telegram',{
    credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(20000),
    ...(action?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})
   });
   if(response.status===401||response.status===403){
    settings.hidden=true;clearLink();status.querySelector('b').textContent='無法讀取設定';
    status.querySelector('span').textContent='';
    return showError('請使用最高管理員帳號重新登入。');
   }
   const data=await response.json();
   if(!response.ok||data.error||(action&&!data.ok)){
    const text=typeof data.error==='string'?data.error:'操作失敗，請稍後再試。';
    if(!action)throw Error();
    return showError(body.token&&text.includes(body.token)?'請檢查 Bot Token 是否正確。':text);
   }
   if(!action){
    if(typeof data.enabled!=='boolean')throw Error();
    return render(data);
   }
   if(action==='start'){
    const match=typeof data.url==='string'&&/^https:\/\/t\.me\/([a-zA-Z0-9_]+)\?start=[a-zA-Z0-9_-]{1,64}$/.exec(data.url);
    if(!match||data.url.includes(body.token))throw Error();
    if(panel.open){link.href=data.url;link.hidden=false}
    render({...current,pending:true,pendingBot:match[1]});
    if(panel.open)link.focus();
   }else{
    clearLink();
    render({enabled:action==='confirm',bot:action==='confirm'?current.pendingBot:''});
   }
  }catch{
   if(!action){status.querySelector('b').textContent='讀取失敗';retry.hidden=false}
   showError(action?'無法確認操作結果，請重新開啟抽獎通知查看狀態。':'暫時無法取得設定，請稍後重試。');
  }finally{
   busy=false;
   for(const el of settings.querySelectorAll('button,input'))el.disabled=false;
  }
 }
 entry.onclick=()=>{
  if(busy||panel.open)return;
  clearLink();input.value='';settings.hidden=true;status.dataset.mode='';
  status.querySelector('b').textContent='正在讀取設定…';
  status.querySelector('span').textContent='';
  panel.showModal();panel.scrollTop=0;request();
 };
 function clearSecrets(){input.value='';clearLink()}
 $('[data-exit]').onclick=()=>{clearSecrets();panel.close()};
 panel.addEventListener('cancel',clearSecrets);
 panel.addEventListener('close',()=>{if(!panel.open)clearSecrets()});
 window.addEventListener('pagehide',clearSecrets);
 retry.onclick=()=>request();
 form.onsubmit=event=>{event.preventDefault();request('start')};
 $('[data-confirm]').onclick=()=>request('confirm');
 $('[data-change]').onclick=()=>{
  form.hidden=false;error.hidden=true;$('[data-change]').hidden=true;
  actions.hidden=!current.enabled;input.focus();
 };
 $('[data-disable]').onclick=()=>{
  input.value='';error.hidden=true;form.hidden=true;actions.hidden=true;
  pending.hidden=true;question.hidden=false;$('[data-cancel]').focus();
 };
 $('[data-cancel]').onclick=()=>{error.hidden=true;render(current)};
 $('[data-stop]').onclick=()=>request('disable');
 function openFromLink(){if(location.hash==='#draw-telegram')entry.click()}
 window.addEventListener('hashchange',openFromLink);
 openFromLink();
})();
