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
  <p class="tg-intro">NC 幣與鑽石抽獎完成後自動通知，包含未中獎。抽獎失敗不通知，歷史紀錄不補發。</p>
  <section class="tg-zone" aria-label="私訊通知">
   <div class="tg-status" role="status">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-8l-6 4v-4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM7 9h10M7 13h6"/></svg>
    <h3>私訊通知</h3><b>正在讀取設定…</b>
   </div>
   <div data-settings hidden>
    <p class="tg-bot" data-bot hidden></p>
    <p class="tg-error" data-failed hidden>最近一次私訊傳送失敗，請確認機器人未遭封鎖，或重新綁定。</p>
    <div class="tg-pending" hidden>
     <strong></strong>
     <a data-link target="_blank" rel="noopener noreferrer" hidden>開啟 Telegram ↗</a>
     <p>開啟 Telegram，按「開始」或 Start，再於 10 分鐘內回來按「確認綁定」。</p>
     <p class="tg-warning" data-pending-warning hidden>確認重新綁定私訊後，原有群組會一併解除。</p>
     <button type="button" data-confirm>確認綁定</button>
    </div>
    <form autocomplete="off">
     <p class="tg-warning" data-change-warning hidden>重新綁定私訊會解除原有群組。若只要更換群組，請取消後使用「更換群組」。</p>
     <p>私訊 <a href="https://t.me/BotFather" target="_blank" rel="noopener noreferrer">@BotFather</a>，輸入 <b>/newbot</b> 建立專用機器人，再貼上收到的 Bot Token。</p>
     <label>Bot Token<input type="password" autocomplete="off" autocapitalize="off" spellcheck="false" required maxlength="200" placeholder="貼上 Bot Token"></label>
     <div class="tg-actions"><button type="button" class="tg-secondary" data-cancel-change hidden>取消</button><button type="submit">開始綁定</button></div>
    </form>
    <div class="tg-actions" data-actions hidden>
     <button type="button" class="tg-secondary" data-change>重新綁定</button>
     <button type="button" class="tg-secondary" data-disable>停用通知</button>
    </div>
    <div data-question hidden>
     <p class="tg-warning">確定停用全部抽獎通知？私訊會停止，已綁定的群組也會一併解除。</p>
     <div class="tg-actions"><button type="button" class="tg-secondary" data-cancel>取消</button><button type="button" data-stop>確認停用</button></div>
    </div>
   </div>
  </section>
  <section class="tg-zone tg-group" aria-label="指定群組" hidden>
   <div class="tg-status" role="status">
    <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="4"/><path d="M2 20v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2M16 4.5a3.6 3.6 0 0 1 0 7M18 14a5 5 0 0 1 4 5v1"/></svg>
    <h3>指定群組</h3><b></b>
   </div>
   <p class="tg-name" data-group-title dir="auto" hidden></p>
   <p class="tg-error" data-group-failed hidden>最近一次群組通知傳送失敗，請檢查機器人是否仍在群組內並有發言權限。</p>
   <div data-group-home>
    <p>沿用私訊機器人，兩個群組可分別綁定或解除。</p>
    <div class="tg-actions"><button type="button" data-group-start>綁定群組</button><button type="button" class="tg-secondary" data-group-disable hidden>解除群組</button></div>
   </div>
   <div data-group-pair hidden>
    <p>請使用<b>綁定私訊的同一個 Telegram 帳號</b>，選擇要接收通知的群組。</p>
    <a data-group-link target="_blank" rel="noopener noreferrer" hidden>開啟 Telegram 選擇群組 ↗</a>
    <div class="tg-command" hidden>
     <p>機器人已在群內？複製這段指令，貼到該群組並送出。</p>
     <code data-command dir="ltr"></code>
     <button type="button" class="tg-secondary" data-group-copy>複製指令</button>
     <small data-copy-feedback role="status"></small>
    </div>
    <p data-group-timing>請在 10 分鐘內回來按「讀取群組」，核對名稱後再確認。</p>
    <div class="tg-actions"><button type="button" class="tg-secondary" data-group-cancel>取消</button><button type="button" data-group-preview>讀取群組</button><button type="button" data-group-retry hidden>重新取得連結</button></div>
   </div>
   <div data-group-check hidden>
    <p>請確認接收通知的群組</p>
    <strong class="tg-name" data-preview-title dir="auto"></strong>
    <p class="tg-warning">綁定後，群內所有成員都能看到<b>完整會員帳號、代理線及獎金</b>。請確認群組成員都有權查看這些資料。</p>
    <p data-group-switch hidden>確認後將停止通知此欄原群組，其他通知不受影響。</p>
    <div class="tg-actions"><button type="button" class="tg-secondary" data-group-cancel>取消</button><button type="button" data-group-confirm>確認綁定群組</button></div>
   </div>
   <div data-group-remove hidden>
    <p class="tg-warning">確定解除上述群組？之後不再通知該群組，其他通知不受影響。</p>
    <div class="tg-actions"><button type="button" class="tg-secondary" data-group-cancel>取消</button><button type="button" data-group-stop>確認解除群組</button></div>
   </div>
  </section>
  <p class="tg-error" role="alert" hidden></p>
  <button type="button" data-retry hidden>重新讀取</button>`;
 panel.querySelector('header span').append(entry.querySelector('svg').cloneNode(true));
 document.body.append(panel);
 entry.hidden=false;
 const first=panel.querySelector('.tg-group'),second=first.cloneNode(true);
 first.after(second);
 second.setAttribute('aria-label','群組 2／頻道');
 second.querySelector('h3').textContent='群組 2／頻道';
 const channelButton=document.createElement('button');
 channelButton.type='button';channelButton.textContent='綁定頻道';
 second.querySelector('[data-group-start]').after(channelButton);
 second.querySelector('[data-group-home] p').textContent='可選擇一個群組或頻道，沿用上方私訊機器人。';
 second.querySelector('[data-group-remove] p').textContent='確定解除這個通知對象？私訊和第一群不受影響。';
 second.querySelector('[data-group-failed]').textContent='通知失敗，請檢查機器人的發文權限。';
 const defaults=second.cloneNode(true);
 function pairingMode(channel){
  for(const [selector,copy] of [
   ['[data-group-pair] > p:first-child','請將 '+handle(current.bot)+' 設為頻道管理員並允許發布訊息。綁定私訊的帳號也須有頻道管理與發文權限。'],
   ['.tg-command p','複製下方指令，在頻道直接發布為新貼文，請勿轉傳。'],
   ['[data-group-timing]','請於 10 分鐘內按「讀取頻道」，核對名稱後確認。'],
   ['[data-group-preview]','讀取頻道'],['[data-group-check] > p:first-child','請確認接收通知的頻道'],
   ['[data-group-check] .tg-warning','所有訂閱者都能看到抽獎結果、獎項、消耗與時間，包含未中獎。頻道不顯示會員帳號、代理線或抽獎編號。'],
   ['[data-group-confirm]','確認綁定頻道']]){
    second.querySelector(selector).textContent=channel?copy:defaults.querySelector(selector).textContent;
  }
  second.querySelector('[data-group-switch]').textContent='確認後將停止此欄原有通知，其他通知不受影響。';
 }
 const groups=[first,second];
 let group=first,groupLink,command;
 const $=s=>(/^\[data-(group-|command|copy-feedback|preview-title)|^\.tg-command/.test(s)?group:panel).querySelector(s);
 function selectGroup(card){
  group=card;
  groupLink=$('[data-group-link]');command=$('[data-command]');
 }
 selectGroup(first);
 function hideGroups(){for(const card of groups)card.hidden=true}
 const form=$('form'),input=$('input'),link=$('[data-link]'),status=$('.tg-status');
 const settings=$('[data-settings]'),actions=$('[data-actions]'),pending=$('.tg-pending'),question=$('[data-question]');
 const retry=$('[data-retry]'),error=$('[role="alert"]');

 const handle=name=>name?'@'+String(name).replace(/^@/,''):'';
 let busy=false,current,proof='',session=0;
 function clearLink(){link.hidden=true;link.removeAttribute('href')}
 function clearGroup(){
  proof='';command.textContent='';groupLink.hidden=true;groupLink.removeAttribute('href');
  $('.tg-command').hidden=true;$('[data-copy-feedback]').textContent='';
  $('[data-preview-title]').textContent='';
 }
 function clearSecrets(){
  session++;input.value='';clearLink();
  for(const card of groups){selectGroup(card);clearGroup()}
  selectGroup(first);
 }
 function groupStage(stage){
  for(const key of ['home','pair','check','remove'])$('[data-group-'+key+']').hidden=stage!==key;
  for(const card of groups)if(card!==group)card.hidden=stage!=='home'||!current.enabled;
  actions.hidden=stage!=='home'||!form.hidden;
  pending.hidden=stage!=='home'||!current.pending;
  if(stage==='pair'){
   const valid=!!command.textContent;
   $('[data-group-preview]').hidden=$('[data-group-timing]').hidden=!valid;
   $('[data-group-retry]').hidden=valid;
  }
 }
 function render(data){
  current=data;clearGroup();
  const {enabled,failed,bot,pending:waiting,pendingBot,groupEnabled:bound,groupTitle,groupFailed}=data;
  status.dataset.mode=failed?'error':enabled?'on':waiting?'pending':'off';
  status.querySelector('b').textContent=enabled?'已啟用':waiting?'等待確認':'尚未啟用';
  $('[data-bot]').textContent=enabled?handle(bot):'';
  $('[data-bot]').hidden=!enabled;
  settings.hidden=false;question.hidden=true;
  $('[data-failed]').hidden=!failed;
  pending.querySelector('strong').textContent='等待綁定 '+handle(pendingBot);
  $('[data-pending-warning]').hidden=!(bound||data.group2Enabled);
  $('[data-change-warning]').hidden=!(bound||data.group2Enabled);
  $('[data-cancel-change]').hidden=!enabled&&!waiting;
  form.hidden=enabled||waiting;
  $('[data-disable]').hidden=!enabled;
  const active=group;
  for(const card of groups){
   selectGroup(card);clearGroup();
   const groupStatus=card.querySelector('.tg-status');
   const [bound,groupTitle,groupFailed]=card===second?
    [data.group2Enabled,data.group2Title,data.group2Failed]:
    [data.groupEnabled,data.groupTitle,data.groupFailed];
   group.hidden=!enabled;
   groupStatus.dataset.mode=bound?(groupFailed?'error':'on'):'off';
   groupStatus.querySelector('b').textContent=bound?(groupFailed?'傳送失敗':'已綁定'):'尚未綁定';
   $('[data-group-title]').textContent=bound?groupTitle||'已綁定的群組':'';
   $('[data-group-title]').hidden=!bound;
   $('[data-group-failed]').hidden=!bound||!groupFailed;
   $('[data-group-start]').textContent=bound?'更換群組':'綁定群組';
   $('[data-group-disable]').hidden=!bound;
   $('[data-group-switch]').hidden=!bound;
   if(card===second){
    const isChannel=bound&&data.group2Channel;
    channelButton.textContent=isChannel?'更換頻道':'綁定頻道';
    $('[data-group-disable]').textContent=isChannel?'解除頻道':'解除群組';
    if(isChannel)$('[data-group-start]').textContent='改綁群組';
   }
   groupStage('home');
  }
  selectGroup(active);
 }
 function showError(text){
  error.textContent=text;error.hidden=false;
  error.scrollIntoView({block:'nearest'});
 }
 async function send(body){
  const response=await fetch('/api/admin/agent/draw-telegram',{
   credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(20000),
   ...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})
  });
  if(response.status===401||response.status===403)return {unauthorized:true};
  const data=await response.json();
  if(!response.ok||data.error||(body&&!data.ok)){
   const text=typeof data.error==='string'?data.error:'操作失敗，請稍後再試。';
   const secret=[body?.token,body?.proof,command.textContent.split(' ')[1]].some(value=>value&&text.includes(value));
   return {error:secret?'請核對綁定資料後再試。':text};
  }
  return data;
 }
 async function request(action,channel=false){
  if(busy||!panel.open)return;
  const body={action},id=session;
  if(action==='start'){
   body.token=input.value.trim();input.value='';
   if(!body.token)return showError('請輸入 Bot Token。');
  }
  if(action?.startsWith('group-')){if(!current?.enabled)return;body.slot=group===second?2:1}
  if(action==='group-confirm'){
   if(!proof)return;
   body.proof=proof;
  }
  if(action==='group-start'){
   if(group===second){body.channel=channel;pairingMode(channel)}
   clearGroup();groupStage('pair');
   $('[data-group-retry]').textContent='取得連結中…';
  }
  let loading=!action,focus;
  busy=true;error.hidden=true;retry.hidden=true;
  const controls=panel.querySelectorAll('[data-settings] button,input,.tg-group button');
  controls.forEach(el=>el.disabled=true);
  try{
   let data=await send(action?body:null);
   if(id!==session||!panel.open)return;
   if((action==='group-confirm'||action==='group-disable')&&data.ok){
    clearGroup();group.hidden=true;loading=true;
    data=await send();
    if(id!==session||!panel.open)return;
   }
   if(data.unauthorized){
    settings.hidden=true;hideGroups();clearSecrets();status.querySelector('b').textContent='無法讀取設定';
    return showError('請使用最高管理員帳號重新登入。');
   }
   if(data.error){
    if(loading)throw Error();
    return showError(data.error);
   }
   if(loading){
    if(typeof data.enabled!=='boolean')throw Error();
    render(data);
    if(action)focus=$('[data-group-start]');
   }else if(action==='start'){
    const match=typeof data.url==='string'&&/^https:\/\/t\.me\/([a-zA-Z0-9_]+)\?start=[a-zA-Z0-9_-]{1,64}$/.exec(data.url);
    if(!match||data.url.includes(body.token))throw Error();
    link.href=data.url;link.hidden=false;
    render({...current,pending:true,pendingBot:match[1]});
    focus=link;
   }else if(action==='group-start'){
    const match=typeof data.url==='string'&&/^https:\/\/t\.me\/([a-zA-Z0-9_]+)\?startgroup=([a-zA-Z0-9_-]{1,64})$/.exec(data.url);
    if(!match||handle(current.bot).toLowerCase()!=='@'+match[1].toLowerCase()||data.command!=='/bind@'+match[1]+' '+match[2])throw Error();
    if(channel&&!data.channel)throw Error();
    groupLink.href=data.url;groupLink.hidden=channel;
    command.textContent=data.command;$('.tg-command').hidden=false;
    groupStage('pair');focus=channel?$('[data-group-copy]'):groupLink;
   }else if(action==='group-preview'){
    if(typeof data.title!=='string'||!data.title.trim()||typeof data.proof!=='string'||!data.proof.trim())throw Error();
    clearGroup();proof=data.proof;
    $('[data-preview-title]').textContent=data.title;
    groupStage('check');focus=$('[data-group-check] [data-group-cancel]');
   }else{
    clearLink();
    render({enabled:action==='confirm',bot:action==='confirm'?current.pendingBot:''});
   }
  }catch{
   if(id!==session||!panel.open)return;
   if(loading){
    settings.hidden=true;hideGroups();status.querySelector('b').textContent='讀取失敗';retry.hidden=false;
    showError('暫時無法取得設定，請稍後重新讀取。');
   }else if(action==='group-start'||action==='group-preview'){
    showError('無法取得群組資料，請稍後重試，或取消後重新綁定。');
   }else showError('無法確認操作結果，請重新開啟抽獎通知查看狀態。');
  }finally{
   busy=false;controls.forEach(el=>el.disabled=false);
   $('[data-group-retry]').textContent='重新取得連結';
   if(id===session&&panel.open&&focus)focus.focus();
  }
 }
 entry.onclick=()=>{
  if(busy||panel.open)return;
  clearSecrets();settings.hidden=true;hideGroups();status.dataset.mode='';
  status.querySelector('b').textContent='正在讀取設定…';
  panel.showModal();panel.scrollTop=0;request();
 };
 $('[data-exit]').onclick=()=>{clearSecrets();panel.close()};
 panel.addEventListener('cancel',clearSecrets);
 panel.addEventListener('close',()=>{if(!panel.open)clearSecrets()});
 window.addEventListener('pagehide',clearSecrets);
 retry.onclick=()=>request();
 form.onsubmit=event=>{event.preventDefault();request('start')};
 $('[data-confirm]').onclick=()=>request('confirm');
 $('[data-change]').onclick=()=>{
  form.hidden=false;error.hidden=true;pending.hidden=true;
  hideGroups();actions.hidden=true;input.focus();
 };
 $('[data-disable]').onclick=()=>{
  input.value='';error.hidden=true;form.hidden=true;actions.hidden=true;hideGroups();
  pending.hidden=true;question.hidden=false;$('[data-cancel]').focus();
 };
 $('[data-cancel]').onclick=$('[data-cancel-change]').onclick=()=>{input.value='';error.hidden=true;render(current)};
 $('[data-stop]').onclick=()=>request('disable');
 for(const card of groups){
  selectGroup(card);
  card.addEventListener('click',()=>{if(!busy)selectGroup(card)},true);
 $('[data-group-start]').onclick=$('[data-group-retry]').onclick=()=>request('group-start');
 $('[data-group-preview]').onclick=()=>request('group-preview');
 $('[data-group-confirm]').onclick=()=>request('group-confirm');
 $('[data-group-disable]').onclick=()=>{
  error.hidden=true;clearGroup();groupStage('remove');$('[data-group-remove] [data-group-cancel]').focus();
 };
 $('[data-group-stop]').onclick=()=>request('group-disable');
 for(const button of card.querySelectorAll('[data-group-cancel]'))button.onclick=()=>{
  error.hidden=true;clearGroup();groupStage('home');$('[data-group-start]').focus();
 };
 $('[data-group-copy]').onclick=async()=>{
  const text=command.textContent;
  if(!text)return;
  const feedback=$('[data-copy-feedback]');
  try{
   await navigator.clipboard.writeText(text);
   if(command.textContent===text)feedback.textContent='已複製，請直接貼上並送出。';
  }catch{
   if(command.textContent!==text)return;
   window.getSelection()?.selectAllChildren(command);
   feedback.textContent='請長按或使用鍵盤複製選取的指令。';
  }
 };
 }
 selectGroup(first);
 channelButton.onclick=()=>request('group-start',true);
 second.querySelector('[data-group-retry]').onclick=()=>request('group-start',second.querySelector('[data-group-preview]').textContent==='讀取頻道');
 function openFromLink(){if(location.hash==='#draw-telegram')entry.click()}
 window.addEventListener('hashchange',openFromLink);
 openFromLink();
})();
