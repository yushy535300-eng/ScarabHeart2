(()=>{
'use strict';
const root=document.getElementById('nexusWorkspace');
if(!root)return;
let version=0,stopSearch;
const views=new Map();
const ncIds=['seth1','seth2','seth3','seth4','seth5','none','diamond1'];
const isNcDiamond=x=>(x.art==='diamond1'||x.prize_id==='diamond1')&&Number(x.face_value)===0;
// Existing NC presets have six entries. Keep the miss at index 5.
const ncWeights=a=>Array.isArray(a)&&a.length===6?[...a,0]:a;
const messages={
 vvip_upcoming:'鑽石轉盤將於台灣時間 2027/1/1 00:00 自動開放。',
 diamond_rules_changed:'其他管理員已更新鑽石任務，請重新整理後再編輯。',
 diamond_rules_invalid:'請檢查鑽石門檻、獎勵及級距順序。',
 diamond_invalid:'請刷新日期並確認報表數字，儲值金額不可為負。',diamond_claimed:'會員已領取，無法修改這一期的報表。',
 vvip_conflict:'另一位管理員已更新設定，請刷新後再修改。',vvip_pause:'請先暫停鑽石抽獎。',
 insufficient_points:'餘額不足',points_overflow:'餘額超過上限',member_not_found:'找不到此會員',
 close_raffle_before_edit:'請先到活動設定暫停抽獎，再修改機率或名額。',
 invalid_weight_profile:'每組方案至少要有一個中獎項目的權重大於 0。',
 account_weights_conflict:'另一位管理員已更新這組機率。請重新載入後再編輯。',
 account_prize_unavailable:'部分獎品已停用或名額不足，請檢查獎品管理或將該項權重設為 0。',
 account_weights_invalid:'專屬機率資料異常，請重新載入後確認。',
 invalid_turnover_tiers:'請確認門檻沒有重複且不超過 20 組。',rules_required:'請先填寫活動辦法。',
 policy_version_exists:'版本編號已存在',invalid_policy:'請確認版本及條款內容。',fulfill_unavailable:'狀態已變更，請刷新紀錄。'
};
async function api(path,body,signal=AbortSignal.timeout(20000)){
 const res=await fetch('/api/nexus/admin/'+path,{method:body?'POST':'GET',body:body?JSON.stringify(body):undefined,headers:{'Content-Type':'application/json'},credentials:'same-origin',cache:'no-store',signal});
 const data=await res.json();
 if(!res.ok)throw Object.assign(Error([401,403].includes(res.status)?'僅限最高管理員，請確認登入狀態。':messages[data.error]||data.error||'讀取失敗'),{code:data.error});
 return data;
}
document.addEventListener('admin:global',async event=>{
 stopSearch?.();stopSearch=null;
 const {key,ui}=event.detail;
 const {svg,e,num,nxTime,titleRow,empty,statsRow,metrics,facts,cardHead,cards,timeline,finder,modal,creditModal,toast}=ui;
 const current=++version,refresh=document.getElementById('nxRefresh');
 const isCurrent=()=>current===version&&!root.hidden;
 let panel=views.get(key);
 if(!panel){
  panel=document.createElement('div');panel.dataset.view=key;views.set(key,panel);root.append(panel);
  panel.oninput=ev=>{if(ev.target.closest('[data-config]'))ev.target.closest('[data-config]').dataset.dirty='1'};
 }
 for(const view of views.values())view.hidden=view!==panel;
 const $=s=>panel.querySelector(s);
 const val=s=>$(s).value;
 const on=b=>b?'checked':'';
 const field=(id,label,v,max,min=1)=>`<label>${label}<input name="${id}" type="number" inputmode="numeric" min="${min}" max="${max}" required value="${e(v)}"></label>`;
 const toggle=(name,label,checked)=>`<label class="nx-toggle">${label}<input type="checkbox" role="switch" name="${name}" ${on(checked)}></label>`;
 const save=label=>`<button class="nx-primary nx-save" type="submit">${label}</button>`;
 const form=(name,content,label)=>`<form data-config="${name}" class="nx-paper nx-form">${content}${save(label)}</form>`;
 function bind(selector,fn,after){
  panel.querySelectorAll(selector).forEach(f=>f.onsubmit=async ev=>{
   ev.preventDefault();if(f.matches('[aria-busy=true]'))return;
   const button=f.querySelector('[type=submit]');
   f.setAttribute('aria-busy','true');button.disabled=true;
   try{
    const inputs=f.querySelectorAll('input,select,button,textarea');
    const enabled=Array.from(inputs).filter(i=>!i.disabled);
    const req=fn(f);enabled.forEach(i=>i.disabled=true);
    try{await req}finally{enabled.forEach(i=>i.disabled=false)}
    delete f.dataset.dirty;toast('已儲存');after?.();
   }catch(ex){toast(ex.message,true)}
   finally{button.disabled=false;f.removeAttribute('aria-busy')}
  });
 }
 if(['overview','members','claims'].includes(key))return searchView();
 async function load(){
  if(!isCurrent()||$('[aria-busy=true]'))return;
  const read=()=>isCurrent()&&panel.dataset.fetch===id;
  const id=String(Number(panel.dataset.fetch||0)+1);
  panel.dataset.fetch=id;refresh.disabled=true;
  if(!panel.children.length)panel.innerHTML='<div class="nx-empty">資料讀取中…</div>';
  if(panel.dataset.ready&&['activity','turnover','weights','catalog'].includes(key)){
   panel.inert=true;
  }
  try{
   const x=await api('state');if(!read())return;
   if(key==='activity')activity(x.config);
   if(key==='turnover')turnover(x.turnover);
   if(key==='weights')weights(x);
   if(key==='catalog')catalog(x);
   panel.dataset.ready='1';
  }catch(err){if(read()){panel.innerHTML=empty(err.message);delete panel.dataset.ready}}
  finally{if(panel.dataset.fetch===id)panel.inert=false;if(read())refresh.disabled=false}
 }
 refresh.disabled=false;
 refresh.onclick=()=>{
  if($('[data-dirty]'))modal('重新載入設定','<p>目前分頁尚未儲存的修改將會清除。</p>','重新載入',load,'refresh');
  else load();
 };
 function searchView(){
  const overview=key==='overview',clearId={overview:'nxActivityClear',members:'nxAllClear',claims:'nxClaimsClear'}[key];
  panel.innerHTML=(overview?'<div data-totals></div>'+titleRow('全站異動明細','各顯示最多 200 筆','arrows'):'')+
   `<form class="nx-paper">${finder(clearId,panel.dataset.query||'')}</form><div class="nx-results" aria-live="polite"></div>`;
  const input=$('[name=q]'),results=$('.nx-results'),totals=$('[data-totals]');
  let timer,composing=false,request;
  function invalidate(){
   clearTimeout(timer);
   request?.abort();request=null;
   results.inert=true;
   results.setAttribute('aria-busy','true');
  }
  stopSearch=invalidate;
  async function search(full=false){
   if(!isCurrent()||composing)return;
   invalidate();
   const q=panel.dataset.query=input.value.trim();
   const params=new URLSearchParams({username:q});
   if(overview){
    if(!full&&totals.children.length)params.set('details','1');
   }else params.set('section',key);
   if(key==='claims')params.set('status',panel.dataset.filter||'all');
   const controller=request=new AbortController();
   const timeout=setTimeout(()=>controller.abort(),20000);
   const currentRequest=()=>isCurrent()&&controller===request;
   refresh.disabled=true;
   try{
    const data=await api((overview?'overview?':'state?')+params,undefined,controller.signal);
    if(!currentRequest())return;
    if(overview)showOverview(data);
    if(key==='members')showMembers(data.members);
    if(key==='claims')showClaims(data.claims,data.summary,data.amounts);
   }catch(err){
    if(currentRequest())results.innerHTML=empty(controller.signal.aborted?'查詢逾時，請重試。':err.message);
   }finally{
    clearTimeout(timeout);
    if(currentRequest()){
     request=null;results.inert=false;results.removeAttribute('aria-busy');refresh.disabled=false;
    }
   }
  }
  function schedule(ev){
   // Invalidate immediately so older replies cannot repopulate a partially typed query.
   invalidate();
   if(composing||ev.isComposing)return;
   panel.dataset.query=input.value.trim();
   if(!panel.dataset.query)return search();
   timer=setTimeout(search,150);
  }
  input.addEventListener('compositionstart',()=>{composing=true;invalidate()});
  input.addEventListener('compositionend',ev=>{composing=false;schedule(ev)});
  input.oninput=schedule;
  $('form').onsubmit=ev=>{ev.preventDefault();if(!composing)search()};
  $('#'+clearId).onclick=()=>{composing=false;input.value='';input.focus();search()};
  refresh.onclick=()=>search(true);
  results.innerHTML=empty('資料讀取中…');
  return search(true);
  function showOverview({stats:s,ledger,turnover}){
   if(s)totals.innerHTML=titleRow('全站營運數據','全部會員','world')+
    statsRow([['people','天眼會員',num(s.members)],['coin','NC 總餘額',num(s.points)],['gift','鑽石總餘額',num(s.diamonds),'顆']])+
    metrics('任務與獎項','task',[['check','今日 NC 任務',num(s.daily_claims)],['task','本週 NC 任務',num(s.weekly_claims)],['clock','待處理獎項',num(s.pending)]]);
   results.innerHTML='<div class="chips"></div><div class="nx-entries"></div>';
   function change(task){
    panel.dataset.task=task?'1':'';
    $('.chips').innerHTML=`<button aria-pressed="${!task}">NC 幣異動</button><button aria-pressed="${task}">任務紀錄</button>`;
    $('.chips').onclick=ev=>{if(ev.target.matches('button'))change(ev.target===$('.chips').lastChild)};
    $('.nx-entries').innerHTML=cards(task?turnover:ledger,x=>timeline(x,task));
   }
   change(!!panel.dataset.task);
  }
  function showMembers(rows){
   results.innerHTML=titleRow('全站會員','顯示 '+rows.length+' 人，最多 300 人','world')+
    cards(rows,(x,i)=>cardHead(x.username,x.nickname||'未設定暱稱',x.tz_vip_level??'未同步','TZ VIP')+
     facts([['連續簽到',num(x.streak)+' 天'],['VIP 同步時間',nxTime(x.tz_vip_synced_at)]])+
     (ui.diamondActions?.(x)??facts([['NC 幣餘額',num(x.points)],['鑽石餘額',num(x.diamond_balance)+' 顆']]))+
     `<footer><button class="nx-primary" data-adjust="${i}">${svg('coin')}調整 NC 幣</button></footer>`);
   // Adjust only a selected row. The search fragment itself is never a payment target.
   results.querySelectorAll('[data-adjust]').forEach(b=>b.onclick=()=>{
    creditModal(rows[b.dataset.adjust],async payload=>{
     await api('credit',payload);toast('已調整 NC 幣');search();
    },true);
   });
  }
  function showClaims(rows,summary=rows,amounts){
   const filter=panel.dataset.filter||'all';
   const names={pending:'待領取',claimed:'待發放',cancelled:'已取消',expired:'已過期',fulfilled:'已發放',not_won:'未中獎'};
   const cash=n=>'NT$ '+num(n);
   const amount=status=>cash(amounts?.[status]??summary.filter(x=>x.status===status).reduce((n,x)=>n+Number(x.face_value),0));
   const method={win:'領取獎金',points:'兌換現金',ship:'超商寄送',meet:'中部面交'};
   function award(x,i){
    const diamond=x.art==='vvip',item=diamond&&!/^vvip-\d+$/.test(x.prize_id),won=x.status!=='not_won'&&Number(x.face_value)>0;
    const gem=isNcDiamond(x),price=gem?'1 顆鑽石':cash(x.face_value),name=diamond&&!item?price:x.prize_name;
    const status=gem&&x.status==='fulfilled'?'已入帳':names[x.status]||x.status;
    const description=gem?['領取方式','自動入帳']:['獎品名稱',name];
    const primary=x.status==='pending'?'direct':x.status==='claimed'?'fulfill':'detail';
    const buttons=won?`<button type="button" data-act="${primary}" class="nx-primary">${primary==='detail'?'查看詳情':'確認發放'}</button><button type="button" data-act="more">更多操作 ${svg('tune')}</button>`:'';
    return '<article class="nx-paper nx-case-full" data-item="'+i+'">'+
     cardHead(x.username,nxTime(x.created_at),gem||won?price:'未中獎',status,gem&&x.status==='fulfilled'?'nx-positive':'nx-amber','')+
     facts([description,...(item?[['領取方式',method[x.method]||'待會員選擇']]:[]),['消耗',num(x.cost)+(diamond?' 顆鑽石':' NC 幣')],...(x.expires_at&&!(gem&&x.status==='fulfilled')?[['領取期限',nxTime(x.expires_at)]]:[]),...(x.cancel_reason?[['取消原因',x.cancel_reason]]:[])])+
     `<button type="button" class="nx-claim-note" data-action="label">${svg('edit')}<span>${e(x.admin_status_text||'編輯標記')}</span></button>`+
     (buttons?'<footer>'+buttons+'</footer>':'')+'</article>';
   }
   results.innerHTML=titleRow('全站紀錄','共 '+num(amounts?.total??summary.length)+' 筆，最多顯示 300 筆。實物按中獎時的台幣等值計入。','world')+
    statsRow([['ok','已發放獎項總額',amount('fulfilled')],['clock','待發放獎項總額',amount('claimed')]],0)+
    '<div class="chips">'+Object.entries({all:'全部',...names}).map(([k,v])=>`<button data-filter="${k}" aria-pressed="${k===filter}">${v}</button>`).join('')+'</div>'+
    (rows.length?'<div class="nx-list nx-global-awards">'+rows.map(award).join('')+'</div>':empty());
   results.onclick=ev=>{
    const b=ev.target.closest('button');if(!b||results.inert)return;
    if(b.dataset.filter){panel.dataset.filter=b.dataset.filter;return search()}
    const x=rows[b.closest('[data-item]')?.dataset.item];if(!x)return;
    if(b.dataset.act){
     document.dispatchEvent(new CustomEvent('nexus:prize',{detail:{id:String(x.id),action:b.dataset.act,
      refresh:()=>search(),expectedStatus:x.status,expectedMethod:x.method||'',revision:x.delivery_revision}}));
     return;
    }
    if(b.dataset.action!=='label')return;
    modal('編輯標記',cardHead(x.username,x.prize_name,isNcDiamond(x)?'1 顆鑽石':cash(x.face_value),'','','')+
     `<label>標記文字<input maxlength="200" name="text" placeholder="留白清除" value="${e(x.admin_status_text)}"></label>`,
     '儲存',async values=>{
      await api('claim-status-text/'+encodeURIComponent(x.id),values);
      toast('已更新紀錄');search();
     },'gift');
   };
  }
 }
 function activity(c){
  panel.innerHTML=form('activity',titleRow('活動設定','','tune')+
   toggle('checkin','每日簽到',c.checkinEnabled)+toggle('raffle','幸運抽獎',c.raffleEnabled)+
   `<div class="nx-pair">${field('cost','每次扣除（NC）',c.raffleCost,100000)}${field('days','領取期限（天）',c.claimDays,365)}</div>
    ${titleRow('簽到獎勵','單位 NC 幣','check')}<div class="nx-week">${c.rewards.map((v,i)=>field('day'+i,'DAY '+(i+1),v,10000)).join('')}<label>合計<output></output></label></div>
    <label>正式活動辦法<textarea rows="5" name="rules" maxlength="8000">${e(c.rules)}</textarea></label>
    <small>獎金由客服人工處理，系統不會自動匯款。</small>`,'儲存活動設定')+
    '<details class="nx-paper nx-policy"><summary>使用條款與隱私政策</summary><div></div></details>';
  const rewards=()=>Array.from($('.nx-week').querySelectorAll('input'),i=>Number(i.value));
  const sum=()=>$('output').textContent=num(rewards().reduce((a,n)=>a+n,0));
  $('.nx-week').oninput=sum;sum();
  bind('form',f=>api('settings',{checkinEnabled:f.elements.checkin.checked,raffleEnabled:f.elements.raffle.checked,
   raffleCost:Number(f.elements.cost.value),claimDays:Number(f.elements.days.value),rules:f.elements.rules.value,rewards:rewards()}));
  const details=$('.nx-policy');
  details.ontoggle=()=>{if(details.open&&!details.querySelector('form'))policies(details)};
 }
 async function policies(details){
  const slot=details.querySelector('div');slot.textContent='資料讀取中…';
  try{
   const x=await api('policies');
   if(!slot.isConnected)return;
   slot.innerHTML=form('policy',`<small>目前版本 ${e(x.current.version)}${x.current.draft?'（草稿）':''}</small>
    <label>新版本編號<input name="version" required maxlength="40" pattern="[A-Za-z0-9._\\-]+"></label>
    <label>服務條款<textarea rows="8" name="terms" required minlength="100" maxlength="30000">${e(x.current.terms)}</textarea></label>
    <label>隱私權政策<textarea rows="8" name="privacy" required minlength="100" maxlength="30000">${e(x.current.privacy)}</textarea></label>
    <label class="nx-toggle">已確認營運主體、個資告知及正式內容<input type="checkbox" required name="confirm"></label>`,'發布並要求重新登入同意')+
    titleRow('歷史版本')+facts(x.versions.map(v=>[v.version,nxTime(v.created_at)]))+
    titleRow('會員同意紀錄','最近 200 筆')+facts(x.consents.map(v=>[v.username,v.version+' · '+nxTime(v.accepted_at)]));
   slot.querySelector('form').onsubmit=ev=>{
    ev.preventDefault();const payload=Object.fromEntries(new FormData(ev.target));
    modal('發布新版本','<p>現有會員將全部登出，須重新登入並同意新條款。</p>','確認發布',async()=>{
     await api('policies',{...payload,confirm:true});toast('已發布新版本');policies(details);
    },'shield');
   };
  }catch(ex){slot.textContent=ex.message}
 }
 function turnover(t){
  const row=({threshold='',nc=''}={})=>`<div class="nx-tier">${field('threshold','有效流水',threshold,1000000000)}${field('nc','獎勵 NC',nc,100000)}<button type="button" data-remove aria-label="移除門檻">${svg('close')}</button></div>`;
  const block=(key,label)=>`<section class="nx-paper">${toggle(key,label,t[key+'Enabled'])}<div data-tiers="${key}">${t[key].map(row).join('')}</div><button type="button" data-add>＋ 新增門檻</button></section>`;
  panel.innerHTML=`<form data-config="tiers"><div class="nx-split">${block('daily','每日任務')}${block('weekly','每週任務')}</div>${save('儲存流水任務')}</form>`;
  $('form').onclick=ev=>{
   const b=ev.target.closest('[data-add],[data-remove]');if(!b)return;
   if(b.hasAttribute('data-add')){
    if(b.previousElementSibling.children.length>=20)return toast('最多 20 組門檻',true);
    b.previousElementSibling.insertAdjacentHTML('beforeend',row());
   }else b.closest('.nx-tier').remove();
   $('form').dataset.dirty='1';
  };
  const tiers=k=>Array.from($('[data-tiers="'+k+'"]').children,r=>({threshold:Number(r.querySelector('[name=threshold]').value),nc:Number(r.querySelector('[name=nc]').value)})).sort((a,b)=>a.threshold-b.threshold);
  bind('form',f=>api('turnover',{dailyEnabled:f.elements.daily.checked,weeklyEnabled:f.elements.weekly.checked,daily:tiers('daily'),weekly:tiers('weekly')}));
  const nc=$('[data-config="tiers"]'),bar=document.createElement('div'),dm=document.createElement('div');
  bar.className='vvip-switch';bar.innerHTML='<button type="button" aria-pressed="true">NC 幣任務</button><button type="button" aria-pressed="false">鑽石任務</button>';
  nc.before(bar);nc.after(dm);dm.hidden=true;
  const [basic,diamond]=bar.children;
  function choose(flag){
   panel.dataset.diamond=flag?'1':'0';nc.hidden=flag;dm.hidden=!flag;
   basic.setAttribute('aria-pressed',String(!flag));diamond.setAttribute('aria-pressed',String(flag));
  }
  basic.onclick=()=>choose(false);
  diamond.onclick=async()=>{
   choose(true);if(dm.children.length)return;
   dm.innerHTML='<p>讀取中…</p>';
   try{
    const data=await api('diamond-missions');
    const labels={first:'本週首筆達標儲值',day:'當日盈利',lastWeek:'上週累積儲值',week:'本週累積儲值'};
    const opts=Object.entries(labels).map(([period,label])=>'<option value="'+period+'">'+label+' · '+e(data.periods[period].start)+'</option>').join('');
    const columns={day:['有效流水','當日盈利','獎勵鑽石'],week:['累積儲值','有效流水','獎勵鑽石']};
    const row=(k,values=[])=>`<div class="nx-tier dm-row">${columns[k].map((label,i)=>field(k+i,label,values[i]??'',i===2?100000:1000000000)).join('')}<button type="button" data-remove aria-label="移除${k==='day'?'每日':'每週'}門檻">${svg('close')}</button></div>`;
    const block=(k,label,sub)=>`<section class="nx-paper">${toggle(k,label,data.rules[k+'Enabled'])}<small>${sub}</small><div data-dm-rows="${k}">${data.rules[k].map(v=>row(k,v)).join('')}</div><button type="button" data-add="${k}">＋ 新增門檻</button></section>`;
    const render=()=>{
     const r=data.rules;
     return `<form data-config="diamond" class="dm-editor">
      <div class="nx-split">
       <div class="dm-column">
        <section class="nx-paper">${toggle('first','每週首筆達標',r.firstEnabled)}
         <small>每週首次單筆達標可領一次，與每週任務分開計算。</small>
         <div class="nx-pair">${field('deposit','單筆儲值',r.first[0],1000000000)}${field('gems','獎勵鑽石',r.first[1],100000)}</div>
        </section>
        ${block('day','每日任務','流水或盈利擇一達標，每天限領一次。')}
       </div>
       ${block('week','每週任務','儲值與流水須同時達標，每週一結算上週。')}
      </div>
      <small class="dm-help">每日與每週任務各領最高級距一次。鑽石獎勵直接記入會員的鑽石餘額。</small>
      ${save('儲存鑽石任務')}
     </form>`;
    };
    dm.innerHTML=render()+
      '<details class="nx-policy nx-paper"><summary>核對會員報表</summary>'+
      '<form data-picker class="nx-form">'+finder('nxReportClear','','輸入會員帳號搜尋')+
       '<div data-matches aria-live="polite"></div></form>'+
      form('verified','<small>有效流水由 TZ 查詢。首筆請填本週首次達標的單筆金額。本週累積儲值只顯示進度，週一後請填上週完整儲值總額。</small>'+
       '<label>已選會員<input name="username" readonly></label><label>報表期間<select name="period">'+opts+'</select></label>'+
       '<label>核對金額<input name="amount" type="number" step="0.0001" required placeholder="請依已核實的報表填寫"></label><small>送出不會直接發鑽。會員領取後該期資料鎖定。</small>','核對並儲存')+'</details>';
    const editor=dm.querySelector('.dm-editor');
    editor.onclick=ev=>{
     const b=ev.target.closest('[data-remove],[data-add]');if(!b)return;
     const k=b.dataset.add;
     if(k){
      const list=b.previousElementSibling;
      if(list.children.length>=20)return toast('每種任務最多 20 組門檻',true);
      list.insertAdjacentHTML('beforeend',row(k));
      list.lastElementChild.querySelector('input').focus();
     }else b.closest('.dm-row').remove();
     editor.dataset.dirty='1';
    };
    bind('[data-config=diamond]',async f=>{
     const rules={firstEnabled:f.elements.first.checked,first:[Number(f.elements.deposit.value),Number(f.elements.gems.value)]};
     for(const k of ['day','week']){
      const label=k==='day'?'每日':'每週';
      rules[k+'Enabled']=f.elements[k].checked;
      const list=f.querySelector('[data-dm-rows="'+k+'"]');
      const rows=Array.from(list.children,el=>Array.from(el.querySelectorAll('input'),i=>Number(i.value))).sort((a,b)=>a[0]-b[0]);
      if(!rows.length&&rules[k+'Enabled'])throw Error(label+'任務請新增門檻，或關閉開關。');
      for(let i=1;i<rows.length;i++){
       if(rows[i][0]<=rows[i-1][0]||rows[i][1]<=rows[i-1][1])throw Error(label+'任務的兩項門檻都要逐級提高，不可重複。');
       if(rows[i][2]<rows[i-1][2])throw Error(label+'任務的獎勵不可低於前一級。');
      }
      rules[k]=rows;
     }
     const saved=await api('diamond-rules',{rules,revision:data.revision});
     Object.assign(data,saved);
     for(const k of ['day','week'])f.querySelector('[data-dm-rows="'+k+'"]').innerHTML=data.rules[k].map(v=>row(k,v)).join('');
    });
    const f=dm.querySelector('form[data-config=verified]');
    const picker=dm.querySelector('[data-picker]'),input=picker.elements.q,matches=picker.querySelector('[data-matches]');
    let selected='',timer,sequence=0,composing=false;
    function resetSelection(){
     sequence++;clearTimeout(timer);selected='';matches.replaceChildren();
     f.reset();f.hidden=true;f.elements.amount.min='0';delete f.dataset.dirty;
    }
    function lookup(immediate=false){
     resetSelection();
     const q=input.value.trim(),id=sequence;
     if(!q||composing)return;
     const current=()=>id===sequence&&picker.isConnected;
     const run=async()=>{
      if(!current())return;
      try{
       const {members}=await api('state?section=picker&username='+encodeURIComponent(q));
       if(!current())return;
       matches.innerHTML=members.length?'<div class="chips">'+members.map((x,i)=>
        `<button type="button" data-pick="${i}">${e(x.username)}</button>`).join('')+'</div>':empty('找不到此會員');
       matches.onclick=ev=>{
        const b=ev.target.closest('[data-pick]');if(!b||!current())return;
        selected=members[b.dataset.pick].username;
        input.value=f.elements.username.value=selected;matches.replaceChildren();f.hidden=false;
        f.elements.period.focus();
       };
      }catch(err){if(current())matches.innerHTML=empty(err.message)}
     };
     if(immediate)run();else timer=setTimeout(run,150);
    }
    resetSelection();
    input.addEventListener('compositionstart',()=>{composing=true;resetSelection()});
    input.addEventListener('compositionend',()=>{composing=false;lookup()});
    input.oninput=ev=>{if(!ev.isComposing)lookup()};
    picker.onsubmit=ev=>{ev.preventDefault();if(!composing)lookup(true)};
    picker.querySelector('#nxReportClear').onclick=()=>{composing=false;input.value='';resetSelection();input.focus()};
    f.elements.period.onchange=()=>{f.elements.amount.value='';f.elements.amount.min=f.elements.period.value==='day'?'':'0'};
    bind('[data-config=verified]',async f=>{
     const {username,period,amount}=Object.fromEntries(new FormData(f));
     if(!selected||selected!==username||input.value!==selected)throw Error('請先從搜尋結果選擇會員。');
     if(period==='first'&&Number(amount)!==0&&Number(amount)<data.rules.first[0])throw Error('請填首筆滿 '+num(data.rules.first[0])+' 元的單筆金額，尚未達標請填 0。');
     if(!confirm('確認更新 '+username+' 的'+labels[period]+'為 '+amount+'？'))throw Error('已取消更新');
     picker.inert=true;
     try{
      await api('diamond-missions',{username,period,start:data.periods[period].start,amount});
      input.value='';resetSelection();
     }finally{picker.inert=false}
    });
   }catch(err){dm.textContent=err.message}
  };
  if(panel.dataset.diamond==='1')diamond.click();
 }
 const weightError='請填寫 0 到 1,000,000 的權重，最多兩位小數。';
 const weightHint='<small>權重可填 0 到 1,000,000，最多兩位小數。中獎機率依各項權重占合計的比例計算，填 0 代表不會抽中。</small>';
 const weightInput=(name,n)=>`<input name="weight" type="number" step="0.01" inputmode="decimal" min="0" max="1000000" required aria-label="${e(name)} 權重" value="${Number.isFinite(n)?n:''}">`;
 const weightRow=(name,n)=>`<div class="nx-weight"><div><strong>${e(name)}</strong><progress max="100"></progress></div><label>權重${weightInput(name,n)}</label><b></b></div>`;
 // Only the total and percentages use integer hundredths. POST the original numbers.
 const weightUnits=n=>Math.round(n*100);
 const validWeight=n=>Number.isFinite(n)&&n>=0&&n<=1000000&&weightUnits(n)/100===n;
 function weightPreview(rows,output){
  const inputs=rows.map(r=>r.querySelector('input'));
  const values=inputs.map(input=>input.valueAsNumber);
  const valid=values.every(validWeight);
  const total=valid?values.reduce((sum,n)=>sum+weightUnits(n),0):0;
  rows.forEach((row,i)=>{
   const pct=total?weightUnits(values[i])*100/total:0;
   inputs[i].setAttribute('aria-invalid',String(!validWeight(values[i])));
   inputs[i].setCustomValidity(validWeight(values[i])?'':weightError);
   row.querySelector('progress').value=pct;
   row.querySelector('b').textContent=total?(pct>0&&pct<.005?'<0.01':pct<100&&pct>=99.995?'>99.99':pct.toFixed(2))+'%':'—';
  });
  output.textContent=valid?num(total/100):'—';
  return {values,valid,total};
 }
 const warning='<p class="nx-note">修改全站機率或名額前，請先暫停抽獎。現金獎項名額不足時活動會暫停。鑽石獎項不限名額，權重設為 0 即不會抽中。</p>';
 const diamondHint='<p class="nx-note">抽中 1 顆鑽石會自動入帳，不需人工發放。</p>';
 function accountWeights(container,kind,member){
  const {id:memberId,username:account}=member;
  const currentEditor=()=>container.isConnected&&container.weightTarget===member;
  if(container.querySelector('[data-dirty],[aria-busy=true]'))return;
  const nc=kind==='nc',label=nc?'NC 幣抽獎':'鑽石轉盤',count=nc?ncIds.length:8,path='account-weights/'+kind+'/member/'+memberId;
  const validGroup=group=>Array.isArray(group)&&group.length===count&&group.every(validWeight);
  const message=err=>['TimeoutError','AbortError','TypeError','SyntaxError'].includes(err.name)?'連線中斷，請重新載入確認目前設定。':err.message;
  async function read(){
   if(!currentEditor())return;
   container.innerHTML='<div class="nx-empty" role="status" aria-busy="true">讀取專屬機率中…</div>';
   try{render(await api(path))}
   catch(err){
    if(!currentEditor())return;
    container.innerHTML='<div class="nx-paper nx-form"><p role="alert"></p><button type="button">重新載入</button></div>';
    container.querySelector('p').textContent=message(err);
    container.querySelector('button').onclick=read;
   }
  }
  function validate(model){
   if(nc&&model){
    model.defaults=ncWeights(model.defaults);
    model.weights=ncWeights(model.weights);
   }
   if(model?.account!==account||model.memberId!==memberId||model.kind!==kind||typeof model.enabled!=='boolean'||!Number.isSafeInteger(model.revision)||
      !validGroup(model.defaults)||!(model.weights===null&&!model.enabled||validGroup(model.weights))||
      !Array.isArray(model.prizes)||model.prizes.length!==count||
      nc&&ncIds.some((id,i)=>model.prizes[i]?.id!==id))throw Error(messages.account_weights_invalid);
  }
  function render(model){
   if(!currentEditor())return;
   validate(model);
   const {enabled,revision,prizes,defaults}=model;
   const initial=model.weights||defaults;
   container.innerHTML=`<form class="nx-paper nx-form nx-account-weights" data-config="account-${kind}" novalidate>
    <div class="nx-between"><h2>${svg('pie')}${label}</h2><span class="nx-profile-state${enabled?' is-on':''}">${enabled?'專屬已啟用':'使用全站預設'}</span></div>
    <div class="nx-profile-info"><div><strong>${e(account)}</strong><small>僅套用至此帳號</small></div>
     <button type="button" data-defaults>套用全站預設</button></div>
    ${weightHint}
    <section>
     <div class="nx-profile-grid nx-profile-head"><span>獎項</span><span>權重</span><span>機率</span></div>
     ${prizes.map((p,i)=>`<label class="nx-profile-grid nx-profile-row">
      <span><strong>${e(p.name||p.id)}</strong><progress max="100" aria-hidden="true"></progress></span>
      ${weightInput(p.name||p.id,initial[i])}<b></b></label>`).join('')}
    </section>
    <div class="nx-between"><small>權重合計</small><strong data-total></strong></div>${nc?diamondHint:''}
    <small role="status" hidden></small><p role="alert" hidden></p>
    <button type="button" data-reload hidden>重新載入專屬設定</button>
    <div class="nx-profile-actions">
     <button type="submit" class="nx-primary nx-save">儲存並啟用</button>
     <button type="button" data-disable ${enabled?'':'hidden'}>停用並恢復全站預設</button>
    </div></form>`;
   const f=container.firstElementChild,rows=Array.from(f.querySelectorAll('.nx-profile-row'));
   const inputs=rows.map(row=>row.querySelector('input')),submit=f.querySelector('[type=submit]');
   const alert=f.querySelector('[role=alert]'),status=f.querySelector('[role=status]'),reload=f.querySelector('[data-reload]'),disable=f.querySelector('[data-disable]');
   function recalc(hint=''){
    const {values,valid,total}=weightPreview(rows,f.querySelector('[data-total]'));
    const err=!valid?weightError:nc&&!values.some((n,i)=>n>0&&prizes[i].id!=='none')?'至少一項獎金或鑽石的權重要大於 0。':!total?'至少一項權重須大於 0。':'';
    if(reload.hidden){alert.textContent=err;alert.hidden=!err}
    status.textContent=hint;status.hidden=!hint;
    submit.disabled=!!err||!reload.hidden;
    return values;
   }
   f.oninput=()=>recalc('尚未儲存，畫面顯示的是試算機率。');
   const applyDefaults=f.querySelector('[data-defaults]');
   applyDefaults.onclick=()=>run('讀取全站預設中…',async()=>{
    const latest=await api(path);
    validate(latest);
    if(latest.revision!==revision||latest.prizes.some((p,i)=>p.id!==prizes[i].id)){
     throw Object.assign(Error(messages.account_weights_conflict),{code:'account_weights_conflict'});
    }
    inputs.forEach((input,i)=>input.value=latest.defaults[i]);
    f.dataset.dirty='1';recalc('已套用全站預設，儲存後才會生效。');
   });
   reload.onclick=()=>modal('重新載入專屬設定','<p>這組尚未儲存的修改將會清除。</p>','重新載入',read,'refresh');
   async function run(hint,action){
    if(f.inert||!reload.hidden)return;
    f.inert=true;f.setAttribute('aria-busy','true');
    status.hidden=false;status.textContent=hint;alert.hidden=true;
    try{
     await action();
    }catch(err){
     status.hidden=true;alert.hidden=false;alert.textContent=message(err);
     if(err.code==='account_weights_conflict'){
      reload.hidden=false;submit.disabled=disable.disabled=applyDefaults.disabled=true;
      f.querySelector('.nx-profile-state').textContent='設定已變更';
      f.querySelector('.nx-profile-state').classList.remove('is-on');
     }
    }finally{f.inert=false;f.removeAttribute('aria-busy')}
   }
   function persist(enable){
    if(!currentEditor()||!f.isConnected||container.inert||f.inert||!reload.hidden)return;
    const values=recalc();
    if(enable&&submit.disabled)return;
    return run('儲存中…',async()=>{
     const result=await api(path,enable?{account,revision,enabled:true,weights:values}:{account,revision,enabled:false});
     render(result);
     toast(account+' 的'+label+(result.enabled?'已啟用專屬機率':'已恢復全站預設'));
    });
   }
   f.onsubmit=ev=>{ev.preventDefault();persist(true)};
   disable.onclick=()=>modal('停用專屬機率',`<p>${e(account)} 的${label}將恢復全站預設，其他會員不受影響。</p>`,'確認停用',()=>persist(false),'pie');
   recalc();
  }
  read();
 }
 function weights(x){
  const w=x.weights;
  for(const key of Object.keys(w.profiles))w.profiles[key]=ncWeights(w.profiles[key]);
  const opts=Object.keys(w.profiles).map(k=>`<option ${k===w.active?'selected':''}>${e(k)}</option>`).join('');
  panel.innerHTML=form('weights',titleRow('抽獎機率方案','','pie')+
   `<div class="nx-pair"><label>編輯方案<select name="edit">${opts}</select></label><label>正式使用方案<select name="active">${opts}</select></label></div>
    ${weightHint}<div id="nxWeights"></div><div class="nx-between"><small>權重合計</small><strong id="nxSum"></strong></div>${diamondHint}${warning}`,'儲存機率方案');
  const render=()=>{
   const key=val('[name=edit]'),profile=w.profiles[key];
   const box=$('#nxWeights');
   box.innerHTML=profile.map((n,i)=>{
    const name=x.catalog.find(a=>a.id===ncIds[i])?.name||(ncIds[i]==='diamond1'?'1 顆鑽石':ncIds[i]);
    return weightRow(name,n);
   }).join('');
   const rows=Array.from(box.children);
   box.oninput=()=>{w.profiles[key]=weightPreview(rows,$('#nxSum')).values};
   box.oninput();
  };
  $('[name=edit]').onchange=render;render();
  bind('form',()=>{
   $('#nxWeights').oninput();
   const invalid=Object.keys(w.profiles).find(key=>!w.profiles[key].every(validWeight));
   if(invalid){
    $('[name=edit]').value=invalid;
    render();
    $('#nxWeights input:invalid')?.reportValidity();
    throw Error(invalid+' '+weightError);
   }
   return api('weights',{active:val('[name=active]'),profiles:w.profiles});
  });
  const nc=panel.querySelector('[data-config=weights]');
  const nav=document.createElement('div'),vv=document.createElement('div'),scope=document.createElement('div');
  const accounts={nc:document.createElement('div'),diamond:document.createElement('div')};
  nav.className='vvip-switch';nav.innerHTML='<button type="button">NC 幣抽獎</button><button type="button">VVIP 鑽石轉盤</button>';
  scope.className='nx-weight-scope';scope.setAttribute('role','group');scope.setAttribute('aria-label','機率適用範圍');
  scope.innerHTML='<button type="button">全站預設</button><button type="button">會員專屬</button>';
  const picker=document.createElement('section');
  picker.className='nx-paper nx-member-picker';
  picker.innerHTML=`<div class="nx-member-input">
    <label>${svg('search')}<input type="search" data-account-search placeholder="搜尋天眼會員帳號" aria-label="搜尋天眼會員帳號" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" maxlength="128" enterkeyhint="search"></label>
    <button type="button" data-members>選擇會員</button></div>
    <div class="nx-member-matches" aria-live="polite" hidden></div>`;
  nc.before(nav,scope,picker);nc.after(vv,accounts.nc,accounts.diamond);
  const input=picker.querySelector('input'),matches=picker.querySelector('.nx-member-matches'),toggle=picker.querySelector('[data-members]');
  let selected=null,lookup=0,timer,started=false;
  const currentKind=()=>panel.dataset.vvip==='1'?'diamond':'nc';
  function editor(){
   const kind=currentKind(),box=accounts[kind];
   if(!selected||box.weightTarget===selected)return;
   box.weightTarget=selected;
   accountWeights(box,kind,selected);
  }
  function collapse(){
   ++lookup;clearTimeout(timer);
   for(const box of Object.values(accounts))box.inert=false;
   matches.hidden=true;matches.replaceChildren();
   input.value='';toggle.textContent='選擇會員';toggle.setAttribute('aria-expanded','false');
  }
  function choose(member){
   const panes=Object.values(accounts);
   const editing=()=>panes.some(box=>box.querySelector('form[aria-busy=true]'));
   if(editing())return toast('正在儲存，請稍候再切換會員。',true);
   if(selected?.id===member.id&&selected.username===member.username){collapse();return}
   function commit(){
    if(!picker.isConnected||editing())return;
    collapse();
    selected={id:member.id,username:member.username};
    panel.dataset.weightUser=member.username;
    for(const box of panes){delete box.weightTarget;box.replaceChildren()}
    editor();
   }
   if(panes.some(box=>box.querySelector('[data-dirty]'))){
    modal('切換會員',`<p>${e(selected.username)} 尚有未儲存的權重。切換到 ${e(member.username)} 後，未儲存的修改會清除。</p>`,'確認切換',commit,'pie');
   }else commit();
  }
  function search(text,initial=false,delay=0){
   const id=++lookup;
   clearTimeout(timer);
   // Prevent a save against the previous member while a new account is being chosen.
   for(const box of Object.values(accounts))box.inert=true;
   matches.hidden=false;matches.textContent='正在查詢會員…';
   toggle.textContent='收合';toggle.setAttribute('aria-expanded','true');
   const current=()=>id===lookup&&picker.isConnected;
   timer=setTimeout(async()=>{
    if(!current())return;
    try{
     const result=await api('account-weights/members?q='+encodeURIComponent(text));
     if(!current())return;
     const members=result.members.filter(m=>/^[1-9]\d*$/.test(m.id)&&typeof m.username==='string'&&m.username);
     if(initial){
      const same=members.find(m=>m.username===text);
      if(same){choose(same);return}
      search('');return;
     }
     matches.replaceChildren();
     if(!members.length)matches.textContent='找不到已開通的會員，請確認帳號。';
     for(const member of members){
      const button=document.createElement('button');
      button.type='button';button.dataset.accountId=member.id;
      button.setAttribute('aria-pressed',String(selected?.id===member.id));
      const flags=[member.nc?'NC':'',member.diamond?'鑽石':''].filter(Boolean).join('、');
      button.innerHTML=`<strong>${e(member.username)}</strong><small>${flags?flags+' 專屬':'使用預設'}</small>`;
      button.onclick=()=>choose(member);
      matches.append(button);
     }
    }catch{
     if(!current())return;
     matches.innerHTML='讀取會員失敗。<button type="button">重新查詢</button>';
     matches.querySelector('button').onclick=()=>search(text,initial);
    }
   },delay);
  }
  input.oninput=ev=>{if(!ev.isComposing)search(input.value.trim(),false,180)};
  input.oncompositionend=()=>search(input.value.trim(),false,180);
  input.onkeydown=ev=>{
   if(ev.isComposing)return;
   if(ev.key==='Enter'){ev.preventDefault();search(input.value.trim())}
   if(ev.key==='Escape'){ev.preventDefault();collapse()}
   if(ev.key==='ArrowDown'){ev.preventDefault();matches.querySelector('button')?.focus()}
  };
  toggle.onclick=()=>{if(matches.hidden){search(input.value.trim());input.focus()}else collapse()};

  const [normal,diamond]=nav.children,[site,personal]=scope.children;
  function select(isDiamond,individual){
   panel.dataset.vvip=isDiamond?'1':'0';
   panel.dataset.individual=individual?'1':'0';
   nc.hidden=isDiamond||individual;vv.hidden=!isDiamond||individual;
   accounts.nc.hidden=isDiamond||!individual;accounts.diamond.hidden=!isDiamond||!individual;
   normal.setAttribute('aria-pressed',String(!isDiamond));diamond.setAttribute('aria-pressed',String(isDiamond));
   site.setAttribute('aria-pressed',String(!individual));personal.setAttribute('aria-pressed',String(individual));
   picker.hidden=!individual;
   if(individual){
    if(!started){started=true;search(panel.dataset.weightUser||'dino0209',true)}
    else editor();
   }else if(isDiamond&&!vv.children.length){
    vv.innerHTML='<p>讀取中…</p>';
    api('vvip').then(draw).catch(ex=>{vv.textContent=ex.message;toast(ex.message,true)});
   }
  }
  normal.onclick=()=>select(false,panel.dataset.individual==='1');
  diamond.onclick=()=>select(true,panel.dataset.individual==='1');
  site.onclick=()=>select(panel.dataset.vvip==='1',false);
  personal.onclick=()=>select(panel.dataset.vvip==='1',true);
  function draw(model){
   const opensAt=nxTime(model.opensAt||'2027-01-01T00:00:00+08:00');
   vv.innerHTML=`<form class="nx-paper nx-form" data-config="vvip">
    ${titleRow('鑽石抽獎機率','全站預設','pie')}
    <div class="nx-between"><small>台灣時間 ${e(opensAt)} 自動開放</small><strong>${model.enabled?'已開放':'尚未開放'}</strong></div>
    ${weightHint}<section class="vvip-rows"></section><div class="nx-between"><small>權重合計</small><strong data-total></strong></div>
    <p class="nx-note">已啟用專屬機率的帳號會使用專屬設定。dino0209 不受開放日期限制。</p>
    <button type="submit" class="nx-primary nx-save">儲存抽獎機率</button>
    <small role="status" hidden></small></form>`;
   const f=vv.querySelector('form'),box=f.querySelector('section'),msg=f.querySelector('[role=status]');
   box.innerHTML=model.prizes.map((p,i)=>weightRow(p.name,model.weights[i])).join('');
   const rows=Array.from(box.children);
   function recalc(){
    const {values,valid,total}=weightPreview(rows,f.querySelector('[data-total]'));
    msg.hidden=total>0;
    msg.textContent=!valid?weightError:total?'':'至少一項權重須大於 0。';
    f.querySelector('[type=submit]').disabled=!total;
    return total?values:null;
   }
   box.oninput=recalc;
   recalc();
   f.onsubmit=async ev=>{
    ev.preventDefault();if(f.hasAttribute('aria-busy'))return;
    const weights=recalc();
    if(!weights)return;
    f.inert=true;f.setAttribute('aria-busy','true');
    try{
     const result=await api('vvip',{revision:model.revision,weights});
     draw(result);toast('已儲存全站預設的鑽石抽獎機率');
    }catch(err){msg.hidden=false;msg.textContent=err.message}finally{f.inert=false;f.removeAttribute('aria-busy')}
   }
  }
  select(panel.dataset.vvip==='1',panel.dataset.individual==='1');

 }
 function catalog(x){
  const catalog=x.catalog.slice().sort((a,b)=>ncIds.indexOf(a.id)-ncIds.indexOf(b.id));
  panel.innerHTML=warning+'<div class="nx-list">'+catalog.map((p,i)=>p.id==='diamond1'?
   '<section class="nx-paper nx-form">'+titleRow('1 顆鑽石','不限名額','gift')+diamondHint+'<p>可在「抽獎機率方案」調整權重。</p></section>':form(i,
   titleRow('$'+num(p.face_value),p.id==='none'?'未中獎':'獎項 '+(i+1),'gift')+
   `<label>獎品名稱<input name="title" value="${e(p.name)}" maxlength="80" required></label>`+
   (p.id==='none'?'':field('stock','剩餘名額',p.stock,100000,0))+toggle('enabled','開放獎項',p.enabled),'儲存獎項')).join('')+'</div>';
  bind('form',f=>{
   const p=catalog[f.dataset.config];
   return api('prize/'+encodeURIComponent(p.id),{name:f.elements.title.value,art:p.id,stock:Number(f.elements.stock?.value??p.stock),weight:0,enabled:f.elements.enabled.checked});
  });
 }
 if(!$('[aria-busy=true]')&&(!panel.dataset.ready||!$('[data-dirty]')))await load();
});
})();
