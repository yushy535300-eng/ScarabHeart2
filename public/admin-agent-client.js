'use strict';
(()=>{
const $=id=>document.getElementById(id);
const e=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const labels={create:['新增白名單','建立所屬會員授權'],toggle:['啟用與停用','管理會員授權狀態'],extend:['限期授權','延長會員使用期限'],permanent:['永久授權','開放永久使用權限'],assign:['會員資料與歸屬','調整代理及會員備註'],records:['使用紀錄','查看所屬會員使用紀錄'],agents:['管理旗下代理','新增代理、設定密碼與權限'],deleteAgents:['刪除旗下代理','移轉會員並移除代理登入'],deleteMembers:['刪除會員','移除所屬會員的網站授權']};
const titles={members:'會員白名單',agents:'代理與權限',online:'在線會員',settings:'系統設定',audit:'操作紀錄','nexus-claims':'會員與 NC 幣'};
let directoryOffice='';
let selectedApp=new URLSearchParams(location.search).get('app')||'scarab-heart',ownOnline=false;
let data,tab=new URLSearchParams(location.search).get('view')==='online'?'online':'members',filters={q:'',office:'',agent:'',platform:'',state:'',sort:'last-used-desc'},page=1,pageSize=20,selection=new Set(),detailId=null,busy=false,onlineAgentFilter=null,deleteAgentId=null,onlineData=null,programData=null,ownPrograms=null,toastTimer,requestVersion=0;
const can=k=>k==='online'?!!data&&Object.values(data.identity.program_access||{}).some(Boolean):data?.identity.permissions[k];
const root=()=>data.identity.role==='root';
const agentRole=()=>data.identity.role==='agent';
const programs={'scarab-heart':['聖甲之心','scarab.png'],'baccarat-helper':['多桌百家','helper.png'],autobac:['自動下注','autobac.png']};
const allowedPrograms=()=>Object.keys(programs).filter(id=>root()||data.identity.program_access?.[id]);
const memberPrograms=w=>Object.fromEntries(Object.keys(programs).map(id=>[id,w?.program_access==null?true:w.program_access[id]===true]));
const copyButton=value=>`<button type="button" class="copy-id-button" data-copy="${e(value)}" aria-label="複製 ${e(value)}" title="複製帳號"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4H4v12h4"/></svg></button>`;
const switches=(values,prefix,editable)=>`<div class="program-switches">${Object.entries(programs).map(([id,[name,img]])=>`<label class="program-switch-row"><span class="program-switch-label"><img src="/admin-brand-v3215/${img}" alt=""><strong>${name}</strong></span><span class="program-switch-control"><small>${values[id]?'已開啟':'已關閉'}</small><input type="checkbox" role="switch" name="${prefix}${id}" data-program-id="${id}" ${values[id]?'checked':''} ${editable(id)?'':'disabled'} aria-label="${name}"></span></label>`).join('')}</div>`;
const sportsMemberSwitch=w=>root()&&String(w.platform).toUpperCase()==='TZ'?'<div class="program-switches" style="margin-top:8px"><label class="program-switch-row"><span class="program-switch-label"><span aria-hidden="true">⚽</span><strong>體育</strong></span><span class="program-switch-control"><small>'+(w.sports_enabled?'已開啟':'已關閉')+'</small><input type="checkbox" role="switch" id="detailSports" '+(w.sports_enabled?'checked':'')+' aria-label="體育"></span></label></div>':'';
const nexusOfficeSwitch=enabled=>`<div id="nexusOfficeSwitch" class="program-switches" style="margin-top:8px"><label class="program-switch-row"><span class="program-switch-label"><img src="https://nexus.scarabheart.com/nexus/assets/nexus-n-mark.png" alt=""><strong>天眼 Nexus</strong></span><span class="program-switch-control"><small>${enabled?'已開啟':'已關閉'}</small><input type="checkbox" role="switch" name="nexus_access" ${enabled?'checked':''} aria-label="天眼 Nexus 使用權限"></span></label></div>`;
const readSwitches=(node,prefix)=>Object.fromEntries(Object.keys(programs).map(id=>[id,!!node.querySelector(`[name="${prefix}${id}"]`)?.checked]));
function agentLinkFields(a){
 const shared=a?.program_links?.shared||a?.program_links?.['scarab-heart']||{};
 return `<section class="agent-program-links"><h3>代理共用聯繫設定</h3><label class="field"><span>客服 LINE（所有程式共用）</span><input type="url" name="support_shared" value="${e(shared.support||'')}" placeholder="https://line.me/…"></label><label class="field"><span>註冊網址（所有程式共用）</span><input type="url" name="register_shared" value="${e(shared.register||'')}" placeholder="https://…"></label><label class="field"><span>Threads（所有程式共用）</span><input type="url" name="threads_shared" value="${e(shared.threads||'')}" placeholder="https://www.threads.com/@…"></label><label class="field"><span>Threads 顯示名稱（選填，預設 MT工程師）</span><input type="text" name="threadsName_shared" maxlength="80" value="${e(shared.threadsName||'')}" placeholder="MT工程師"></label><p class="helper">代理入口沿用原畫面按鈕，不會額外新增右下角按鈕。</p></section>`;
}
document.addEventListener('click',async ev=>{const b=ev.target.closest('[data-copy]');if(!b)return;ev.preventDefault();ev.stopPropagation();const value=b.dataset.copy;try{if(navigator.clipboard&&window.isSecureContext)await navigator.clipboard.writeText(value);else{const t=document.createElement('textarea');t.value=value;t.style.position='fixed';t.style.opacity='0';document.body.append(t);t.select();if(!document.execCommand('copy'))throw Error('copy');t.remove();}toast('已複製');}catch{toast('複製失敗，請長按帳號複製',true);}},true);
document.addEventListener('change',ev=>{const i=ev.target;if(i.matches('.program-switch-control input'))i.parentElement.querySelector('small').textContent=i.checked?'已開啟':'已關閉';});

const agents=()=>data.agents.filter(a=>a.role==='agent');
const offices=()=>data.agents.filter(a=>a.role==='office');
const agentName=id=>data.agents.find(a=>String(a.id)===String(id))?.name||'待核對';
const num=n=>Number(n||0).toLocaleString('zh-TW');
const date=v=>v?new Date(v).toLocaleDateString('zh-TW',{timeZone:'Asia/Taipei'}):'永久';
const lastUsed=v=>v?new Date(v).toLocaleString('zh-TW',{timeZone:'Asia/Taipei',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',year:'numeric',second:'2-digit',hour12:false}):'尚無紀錄';
const state=w=>!w.enabled?'disabled':w.expires_at&&new Date(w.expires_at).getTime()<=Date.now()?'expired':'active';
const status=w=>`<span class="status-pill ${state(w)}"><i></i>${{active:'已啟用',disabled:'已停用',expired:'已到期'}[state(w)]}</span>`;
const opts=(items,blank)=>`<option value="">${e(blank)}</option>`+items.map(a=>`<option value="${e(a.id)}">${e(a.name)}</option>`).join('');
const agentOpts=(items,blank)=>opts(items.map(a=>({...a,name:(root()?agentName(a.parent_id)+' / ':'')+a.name})),blank);
function toast(text,error=false){clearTimeout(toastTimer);$('message').textContent=(error?'! ':'✓ ')+text;$('message').className='toast visible'+(error?' error':'');toastTimer=setTimeout(()=>$('message').classList.remove('visible'),5000);}
async function api(path,body){const response=await fetch('/api/admin/agent/'+path,{method:body?'POST':'GET',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined,cache:'no-store',signal:AbortSignal.timeout(15000)});let json;try{json=await response.json();}catch{throw Error('服務暫時無法回應，請稍後重試');}if(response.status===401){toast('登入已失效，請重新登入',true);setTimeout(()=>location.assign('/admin'),1200);throw Error('登入已失效');}if(!response.ok)throw Error(json.error||'操作失敗');return json;}
function errorIn(dialog,text){const box=$(dialog).querySelector('.form-error');if(box){box.textContent=text;box.hidden=!text;}}
function close(id){$(id).close();errorIn(id,'');}
async function run(fn,button,dialog){if(busy)return false;busy=true;const text=button?.textContent;if(button){button.disabled=true;button.textContent='處理中…';}if(dialog)errorIn(dialog,'');try{await fn();data=await api('data');const y=window.scrollY;render();window.scrollTo({top:y,behavior:'instant'});toast('已儲存變更');return true;}catch(err){if(dialog)errorIn(dialog,err.name==='TimeoutError'?'連線逾時，請重新整理確認結果後再操作':err.message);else toast(err.message,true);return false;}finally{busy=false;if(button){button.disabled=false;button.textContent=text;}}}
const subPages=[...document.querySelectorAll('#adminPages [data-page]')];
for(const b of subPages){
 titles[b.dataset.page]=b.dataset.title||b.textContent;
 b.onclick=()=>setTab(b.dataset.page);
}
// A single rendering vocabulary for the scoped and site-wide Nexus views.
const glyphs={
 people:'M16 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M16 4a4 4 0 0 1 0 7m2 4q4 1 4 6',
 user:'M19 21v-1a7 6 0 0 0-14 0v1M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
 chart:'M4 20h16M6 16v-3m5 3v-6m5 6V8M4 10l6-5 4 1 6-4',
 tree:'M9 3h6v5H9zM2 16h6v5H2zM16 16h6v5h-6zM12 8v4m-7 4v-4h14v4',
 world:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M2 12h20M12 2a16 16 0 0 0 0 20 16 16 0 0 0 0-20',
 arrows:'M3 7h17l-4-4M21 17H4l4 4',
 check:'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2M7 3v4m10-4v4M3 10h18m-13 5 3 3 5-5',
 task:'M8 5H5v16h14V5h-3M9 3h6v4H9zM8 13l3 3 5-5',
 clock:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 7v5l3 2',
 history:'M3 10a9 9 0 1 1 1 7M3 4v6h6m3-3v5l3 2',
 gift:'M3 9h18v4H3zM5 13v8h14v-8M12 9v12M12 9C1 9 5-2 10 5l2 4c11 0 7-11 2-4z',
 edit:'M12 20h9M4 15 16 3l5 5L9 20l-6 1zM14 5l5 5',
 tune:'M3 6h5m4 0h9M3 12h10m4 0h4M3 18h5m4 0h9M8 4h4v4H8zM13 10h4v4h-4zM8 16h4v4H8z',
 pie:'M10 3a9 9 0 1 0 11 11H10zM14 2v8h8a9 9 0 0 0-8-8',
 coin:'M16 9A7 7 0 1 1 2 9a7 7 0 1 1 14 0M9 6v6m2-5H8a1 1 0 0 0 0 2h2a1 1 0 0 1 0 2H7m1 7a7 7 0 1 0 10-10',
 shield:'M12 2 4 5v6q0 7 8 11 8-4 8-11V5zM8 11l3 3 5-5',
 login:'M13 4h7v16h-7M3 12h12l-4-4m4 4-4 4',
 up:'M6 18 18 6M7 6h11v11',down:'M18 6 6 18M6 7v11h11',
 award:'M7 3h10v6q0 6-5 6T7 9zM7 5H3q0 6 4 6m10-6h4q0 6-4 6m-5 4v5m-4 1h8',
 refresh:'M20 10A8 8 0 0 0 5 7M20 4v6h-6m-10 4a8 8 0 0 0 15 3M4 20v-6h6',
 search:'M17 10A7 7 0 1 1 3 10a7 7 0 0 1 14 0m-2 5 6 6',
 close:'M6 6l12 12M6 18 18 6',ok:'M4 12l5 5L20 6'
};
const svg=k=>'<svg class="nx-icon" aria-hidden="true" viewBox="0 0 24 24"><path d="'+glyphs[k]+'"/></svg>';
const nxTitles={'nx-summary':'營運統計','nexus-claims':'會員與 NC 幣管理','nx-prizes':'派彩管理','global-activity':'活動與條款'};
const nxIcons={'nx-summary':'chart','nx-lines':'tree',overview:'world','nexus-claims':'people','nx-ledger':'arrows','nx-check':'check','nx-tasks':'task',members:'world','nx-prizes':'clock','nx-closed':'history','nx-draws':'gift','nx-history':'task',claims:'world',activity:'tune',turnover:'task',weights:'pie',catalog:'gift'};
for(const b of subPages)if(nxTitles[b.dataset.group])b.insertAdjacentHTML('afterbegin',svg(nxIcons[b.dataset.nexusTab||b.dataset.page]));
const nxTime=v=>v?new Date(v).toLocaleString('zh-TW',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}):'—';
const branch=x=>[x.office_name||'未分配',x.agent_name||'直屬'].join(' ／ ');
const titleRow=(name,hint='',icon='')=>`<div class="nx-title"><h2>${icon?svg(icon):''}${e(name)}</h2><small>${e(hint)}</small></div>`;
const empty=(msg='此範圍沒有紀錄')=>`<div class="nx-empty">${svg('search')}${e(msg)}</div>`;
const number=v=>v==null?'—':num(v);
const statsRow=(entries,accent=entries.length-1)=>`<div class="nx-stats">${entries.map(([icon,name,v,unit='',id=''],i)=>`<article class="${i===accent?'nx-dark':''}">${svg(icon)}<small>${e(name)}</small><div><strong id="${id||'stat-'+icon}">${e(v)}</strong> ${e(unit)}</div></article>`).join('')}</div>`;
const topStats=x=>statsRow([['shield','TZ 白名單',number(x.total),'人'],['people','天眼會員',number(x.registered),'人'],['coin','NC 總餘額',number(x.balance),'NC','nxTotalBalance']]);
const metrics=(name,icon,items)=>`<section>${titleRow(name,'',icon)}<div class="nx-metrics nx-paper">${items.map(([i,k,v,tone=''])=>`<div><i>${svg(i)}</i><div><small>${e(k)}</small><strong class="${tone}">${e(v)}</strong></div></div>`).join('')}</div></section>`;
const facts=(pairs,cls='')=>`<dl class="nx-facts ${cls}">${pairs.map(([k,v])=>`<div><dt>${e(k)}</dt><dd>${e(v??'—')}</dd></div>`).join('')}</dl>`;
const cardHead=(name,sub,value,caption='',tone='',icon='user')=>`<header class="nx-id">${icon?'<i>'+svg(icon)+'</i>':''}<div><strong>${e(name)}</strong><small>${e(sub)}</small></div><div><strong class="${tone}">${e(value)}</strong><small class="${tone}">${e(caption)}</small></div></header>`;
const cards=(list,render)=>list.length?'<div class="nx-list">'+list.map((x,i)=>'<article class="nx-paper">'+render(x,i)+'</article>').join('')+'</div>':empty();
const timeline=(x,task=false,credit=false)=>{
 if(task&&x.period_kind==='forum'){
  const article=x.nickname&&x.title?[['娛樂吧暱稱',x.nickname],['文章標題',x.title]]:
   [['文章資訊',x.hidden?'未公開':'暫時無法取得']];
  return cardHead(x.username,nxTime(x.observed_at),'+'+num(x.nc)+' NC','娛樂吧發文','nx-positive','edit')+
   facts([['入帳方式','首篇過審・自動入帳'],...article,['所屬代理',branch(x)]],'nx-post-facts');
 }
 if(task&&x.diamonds!=null){
  const label=({first:'每週首筆',week:'每週任務',day:'每日任務'})[x.period_kind]||'鑽石任務';
  return cardHead(x.username,nxTime(x.observed_at),'+'+num(x.diamonds)+' 顆鑽石',label,'nx-positive','task')+
   facts([...(x.valid_turnover!=null?[['有效流水',num(x.valid_turnover)]]:[]),...(x.metric!=null?[[x.period_kind==='day'?'當日盈利':x.period_kind==='first'?'首筆儲值':'累積儲值',num(x.metric)]]:[]),['活動週期',String(x.period_start||'—').slice(0,10)]]);
 }
 const plus=task||Number(x.delta)>0;
 const meta=task?[['流水門檻',num(x.threshold)],...(x.valid_turnover!=null?[['有效流水',num(x.valid_turnover)]]:[]),['活動週期',String(x.period_start||'—').slice(0,10)]]:
 [[credit?'發放原因':'異動項目',x.kind],['異動後餘額',num(x.balance)+' NC'],...(credit?[['處理人',x.actor]]:[])];
 return cardHead(x.username,nxTime(x.observed_at||x.created_at),(plus?'+':'')+num(task?x.nc:x.delta)+' NC',task?(x.period_kind==='week'?'每週流水':'每日流水'):(credit?'手動發放':plus?'入帳':'支出'),plus?'nx-positive':'nx-amber',task?'task':plus?'down':'up')+
 facts([...meta,...('office_name' in x?[['所屬代理',branch(x)]]:[])]);
};
function finder(id,value='',placeholder='輸入會員帳號'){
 return `<div class="nx-find"><label>${svg('search')}<input aria-label="${placeholder}" name="q" maxlength="128" autocomplete="off" placeholder="${placeholder}" value="${e(value)}"></label><button class="nx-primary">搜尋</button><button type="button" class="nx-plain" id="${id}">清除</button></div>`;
}
function modal(title,content,accept,submit,icon='coin'){
 const d=document.createElement('dialog');
 d.className='nx nx-dialog';d.setAttribute('aria-label',title);
 d.innerHTML=`<form><div class="nx-title"><h2>${svg(icon)}${e(title)}</h2><button type="button" class="nx-plain" aria-label="關閉" data-exit>${svg('close')}</button></div>${content}
 <p role="alert" hidden></p><footer><button type="button" data-exit>${accept?'取消':'關閉'}</button>${accept?'<button class="nx-primary" type="submit">'+e(accept)+'</button>':''}</footer></form>`;
 document.body.append(d);
 let saving=false;
 d.oncancel=ev=>{if(saving)ev.preventDefault()};
 d.onclose=()=>d.remove();
 d.querySelectorAll('[data-exit]').forEach(b=>b.onclick=()=>{if(!saving)d.close()});
 const f=d.querySelector('form'),err=f.querySelector('[role=alert]');
 f.onsubmit=async ev=>{
  ev.preventDefault();if(saving||!submit)return;
  saving=true;err.hidden=true;
  const values=Object.fromEntries(new FormData(f));
  const submitButton=f.querySelector('[type=submit]');
  submitButton.disabled=true;f.inert=true;
  try{await submit(values,f);d.close()}
  catch(ex){err.hidden=false;err.textContent=ex.message}
  finally{saving=false;submitButton.disabled=false;f.inert=false}
 };
 d.showModal();return f;
}
function creditModal(x,save,global=false){
 const name=global?'調整 NC 幣':'發放 NC 幣';
 const f=modal(name,`
 <div class="nx-inset">${cardHead(x.username,global?'全站會員':branch(x),x.points==null?'未載入':num(x.points)+' NC','目前餘額','','')}</div>
 <label>${global?'調整數量':'發放數量'}<input name="points" type="number" inputmode="${global?'text':'numeric'}" step="1" min="${global?-100000:1}" max="100000" required placeholder="${global?'正數發放，負數扣除':'輸入數量'}" autofocus></label>
 <label>${global?'調整':'發放'}原因<input name="reason" maxlength="80" required placeholder="輸入原因"></label>
 <div class="nx-between"><small>調整後餘額</small><strong data-result></strong></div>`,global?'確認調整':'確認發放',async v=>{
  const points=Number(v.points),reason=v.reason.trim();
  if(!reason||!Number.isInteger(points)||!points||Math.abs(points)>100000||(!global&&points<0))throw Error('請確認數量和原因');
  const signature=JSON.stringify([global,x.id,x.username,points,reason]);
  if(nexusCreditRequest?.signature!==signature)nexusCreditRequest={signature,id:crypto.randomUUID()};
  await save({username:x.username,points,reason,requestId:nexusCreditRequest.id});
  nexusCreditRequest=null;
 });
 f.oninput=()=>{
  const after=Number(x.points)+Number(f.elements.points.value);
  f.querySelector('[data-result]').textContent=x.points==null?'以系統入帳結果為準':num(after)+' NC';
  f.querySelector('[type=submit]').disabled=!f.checkValidity()||!Number(f.elements.points.value)||!f.elements.reason.value.trim()||(x.points!=null&&after<0);
 };f.oninput();
}

const nxUI={svg,branch,e,num,nxTime,titleRow,empty,statsRow,metrics,facts,cardHead,cards,timeline,finder,modal,creditModal,diamondActions,toast};
function setTab(next){
 if(busy||!data)return;
 clearTimeout(lineSearchTimer);
 const sub=subPages.find(b=>b.dataset.page===next);
 const group=sub?.dataset.group||next;
 if(next!==tab){
  if(nxTitles[group])window.scrollTo(0,0);
  if(next==='nx-lines'||tab==='nx-lines')nexusQuery='';
  reportChoice='全部';lineOffset=0;delete $('content').dataset.nexusTab;}
 if(next==='agents')onlineData=null;
 tab=next;requestVersion++;
 $('crumb').textContent=titles[tab];
 if($('mobileTitle'))$('mobileTitle').textContent=titles[tab];
 document.querySelectorAll('[data-tab]').forEach(b=>b.classList.toggle('active',b.dataset.tab===group));
 for(const b of $('adminPages').children){
  b.hidden=b.dataset.group!==group;
  if(b===sub)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');
 }
 $('adminPages').hidden=!sub;
 document.body.classList.remove('menu-open');$('menuToggle').setAttribute('aria-expanded','false');
 document.body.classList.toggle('nexus-admin',isLinePage()||!!sub?.dataset.nexusTab);
 const globalPage=sub?.dataset.nexusTab;
 $('nxHeading').hidden=!nxTitles[group];
 $('nxTitle').textContent=nxTitles[group]||'';
 $('nxRefresh').innerHTML=svg('refresh');
 $('nxRefresh').onclick=null;
 $('nxRefresh').disabled=false;
 $('content').classList.toggle('nx',isLinePage());
 if(nxTitles[group]){
  $('adminPages').style.setProperty('--tabs',subPages.filter(b=>b.dataset.group===group).length);
  if(globalPage){$('mobileTitle').textContent=sub.textContent.trim();$('crumb').textContent='天眼 Nexus / '+sub.textContent.trim()}
 }
 if($('nexusWorkspace'))$('nexusWorkspace').hidden=!globalPage;
 $('content').hidden=!!globalPage;
 if(globalPage){
  $('content').replaceChildren();
  document.dispatchEvent(new CustomEvent('admin:global',{detail:{key:globalPage,ui:nxUI}}));
  return;
 }
 render();
}
function pageHeading(k,subtitle,action=''){return `<section class="page-heading"><div class="heading-brand"><img class="heading-logo" src="/media/scarab-logo.webp" alt="聖甲之心 Logo"><div><span class="eyebrow">${{members:'MEMBER ACCESS',agents:'AGENT MANAGEMENT',online:'LIVE PRESENCE',settings:'ACCOUNT SETTINGS',audit:'ACTIVITY LOG','nexus-claims':'NEXUS'}[k]||'NEXUS'}</span><h1>${titles[k]}</h1><p>${subtitle}</p></div></div><div class="heading-actions">${action}<button class="refresh-button" id="refreshData" aria-label="重新整理資料">↻ <span>重新整理</span></button></div></section>`;}
function bindRefresh(){if(isLinePage())return;const b=$('refreshData');if(b)b.onclick=async()=>{b.disabled=true;try{data=await api('data');render();toast('資料已更新');}catch(err){toast(err.message,true);b.disabled=false;}};}
function stats(){const ws=data.whitelist;return `<section class="stats-grid"><article class="stat-card"><div><span>帳號總數</span><span class="stat-symbol">◎</span></div><strong>${num(ws.length)}</strong></article><article class="stat-card stat-active"><div><span>已啟用</span><span class="stat-symbol green">✓</span></div><strong>${num(ws.filter(w=>state(w)==='active').length)}</strong></article><article class="stat-card stat-disabled"><div><span>已停用</span><span class="stat-symbol">○</span></div><strong>${num(ws.filter(w=>!w.enabled).length)}</strong></article><article class="stat-card stat-expired"><div><span>已到期</span><span class="stat-symbol amber">◷</span></div><strong>${num(ws.filter(w=>state(w)==='expired').length)}</strong></article></section>`;}
function ownProgramCard(){return can('online')?`<section class="program-overview single-program"><div class="program-cards"><article class="program-card"><div><img src="/media/scarab-logo.webp" alt="聖甲之心 Logo"><h3>聖甲之心助手</h3></div><div class="program-numbers"><strong id="onlineCount">${onlineData?num(onlineData.online):'—'}</strong><span>人在線</span><button class="text-button" id="viewOwnOnline">查看</button></div></article></div></section>`:'';}
function filtered(){const q=filters.q.trim().toLowerCase();const rows=data.whitelist.filter(w=>(!q||[w.username,w.note,w.agent_name,w.office_name].join(' ').toLowerCase().includes(q))&&(!filters.office||String(w.office_id)===filters.office)&&(!filters.agent||String(w.agent_id)===filters.agent)&&(!filters.platform||w.platform===filters.platform)&&(!filters.state||(filters.state==='pending'?!w.agent_id:state(w)===filters.state)));const key=filters.sort||'last-used-desc';return rows.sort((a,b)=>{if(key.startsWith('last-used')){const av=a.last_used_at?new Date(a.last_used_at).getTime():null,bv=b.last_used_at?new Date(b.last_used_at).getTime():null;if(av===null&&bv!==null)return key==='last-used-asc'?-1:1;if(bv===null&&av!==null)return key==='last-used-asc'?1:-1;if(av!==null&&bv!==null&&av!==bv)return key==='last-used-desc'?bv-av:av-bv;}else{const delta=new Date(a.created_at||0).getTime()-new Date(b.created_at||0).getTime();if(delta)return key==='created-desc'?-delta:delta;}return (new Date(b.created_at||0).getTime()-new Date(a.created_at||0).getTime())||Number(b.id)-Number(a.id);});}
function render(){if(!data)return;if(tab==='members')renderMembers();if(tab==='agents')renderAgents();if(tab==='online')renderOnline();if(tab==='settings')renderSettings();if(tab==='audit')renderAudit();if(isLinePage())renderNexusClaims();bindRefresh();}
function renderSettings(){
 const hasAgentAccount=!!data.identity.id;
 const mayUpdateLinks=hasAgentAccount&&(agentRole()||root());
 const ownAgent=data.agents.find(a=>String(a.id)===String(data.identity.id));
 const isOwnAgent=ownAgent?.role==='agent';
 const settingRow=(title,desc,buttonId,buttonText)=>`<div class="own-setting-row"><div class="own-setting-info"><h3>${title}</h3><p>${desc}</p></div><button type="button" id="${buttonId}" class="own-setting-action">${buttonText}</button></div>`;
 const account=hasAgentAccount
  ?settingRow('修改登入帳號','變更目前管理帳號；完成後需重新登入。','changeOwnUsername','修改帳號')+settingRow('修改密碼','更新目前登入密碼，不影響其他代理的密碼。','changeOwnPassword','修改密碼')
  :'<div class="own-setting-row"><div class="own-setting-info"><h3>管理員帳號與密碼</h3><p>最高管理員帳號與密碼由 Render 環境變數管理。</p></div></div>';
 const links=mayUpdateLinks?settingRow('設定 LINE 與註冊連結','設定自己代理線的客服 LINE 與註冊網址。','changeOwnLinks','設定連結'):'';
 const linkRows=isOwnAgent?Object.entries(programs).filter(([id])=>ownAgent.entry_links?.[id]).map(([id,[name,img]])=>`<div class="own-program-link-row"><div class="own-program-link-name"><img src="/admin-brand-v3215/${img}" alt=""><div><strong>${name}</strong><small>專屬代理入口</small></div></div><input class="own-program-link-value" type="url" readonly value="${e(ownAgent.entry_links[id])}" aria-label="${e(name)}專屬連結"><button type="button" class="own-setting-action" data-copy="${e(ownAgent.entry_links[id])}" aria-label="複製${e(name)}專屬程式連結">複製連結</button></div>`).join(''):'';
 const ownProgramLinks=isOwnAgent?`<div class="own-settings-group-title">我的程式專屬連結</div>${linkRows}${linkRows?'':'<div class="own-program-link-empty">程式開通後，專屬連結會顯示在這裡。</div>'}`:'';
 $('content').innerHTML=pageHeading('settings','管理自己的登入資料，設定並複製代理專屬程式連結。')+`<section class="panel own-settings-panel"><div class="own-settings-group-title">帳號安全</div>${account}${links?'<div class="own-settings-group-title">代理連結設定</div>'+links:''}${ownProgramLinks}</section>`;
}
function renderMembers(){const actions=can('create')?'<button class="primary" id="addMember">＋ 新增會員</button>':'';$('content').innerHTML=pageHeading('members','查看會員授權、代理歸屬與使用狀態。',actions)+programOverview()+stats()+`<section class="panel member-panel"><div class="panel-toolbar"><label class="search-box"><span aria-hidden="true">⌕</span><input id="search" placeholder="搜尋帳號、代理或備註" value="${e(filters.q)}" aria-label="搜尋會員"></label><div class="filter-group">${root()?`<select id="officeFilter" aria-label="辦公室">${opts(offices(),'全部辦公室')}</select>`:''}${!agentRole()?`<select id="agentFilter" aria-label="代理">${opts(agents().filter(a=>!filters.office||String(a.parent_id)===filters.office),'全部代理')}</select>`:''}<select id="platformFilter" aria-label="平台"><option value="">全部平台</option><option>TZ</option><option>OFA</option></select><select id="stateFilter" aria-label="狀態"><option value="">全部狀態</option><option value="active">已啟用</option><option value="disabled">已停用</option><option value="expired">已到期</option>${root()?'<option value="pending">歸屬待核對</option>':''}</select><select id="sortFilter" aria-label="排序會員"><option value="last-used-desc">近期使用在前</option><option value="last-used-asc">最久未使用在前</option><option value="created-desc">最新新增</option><option value="created-asc">最早新增</option></select></div></div><div class="list-caption">${root()?'<div class="scope-switch"><button id="scopeAll">全部會員</button><button id="scopeMine">我的會員 · 小隻</button></div>':''}<span><b id="resultCount"></b> 位會員</span><button class="text-button" id="clearFilters">清除篩選</button></div><div id="batchBar" class="batch-bar" hidden><span id="selectedCount"></span><select id="assignAgent" aria-label="批次歸屬">${agentOpts(agents().filter(a=>a.enabled),'選擇歸屬代理')}</select><button id="assign" class="primary">移轉歸屬</button><button id="clearSelection" class="text-button">取消選取</button></div><div class="table-wrap"><table class="member-table"><thead><tr>${can('assign')&&!agentRole()?'<th class="check-cell"><input type="checkbox" id="selectAll" aria-label="全選本頁會員"></th>':''}<th>會員帳號</th><th>上次使用時間</th><th>辦公室／代理</th><th>授權狀態</th><th>授權期限</th><th>備註</th><th class="right">操作</th></tr></thead><tbody id="rows"></tbody></table></div><div id="mobileMembers" class="mobile-members"></div><div id="pagination" class="pagination"></div></section>`;
for(const [id,key]of [['officeFilter','office'],['agentFilter','agent'],['platformFilter','platform'],['stateFilter','state'],['sortFilter','sort']]){const b=$(id);if(!b)continue;b.value=filters[key];b.onchange=()=>{filters[key]=b.value;page=1;selection.clear();if(key==='office'){filters.agent='';render();}else drawMembers();};}
if(root()){const mine=agents().find(a=>a.superadmin);$('scopeAll').classList.toggle('active',!mine||filters.agent!==String(mine.id));$('scopeMine').classList.toggle('active',!!mine&&filters.agent===String(mine.id));$('scopeAll').onclick=()=>{filters.office='';filters.agent='';page=1;render();};$('scopeMine').onclick=()=>{if(!mine)return;filters.office=String(mine.parent_id);filters.agent=String(mine.id);page=1;render();};} $('search').oninput=()=>{filters.q=$('search').value;page=1;selection.clear();drawMembers();};$('clearFilters').onclick=()=>{filters={q:'',office:'',agent:'',platform:'',state:'',sort:'last-used-desc'};page=1;selection.clear();render();};$('addMember')?.addEventListener('click',openMember);$('selectAll')?.addEventListener('change',ev=>{const ws=filtered().slice((page-1)*pageSize,page*pageSize);for(const w of ws)if(ev.target.checked)selection.add(String(w.id));else selection.delete(String(w.id));drawMembers();});$('assign').onclick=assign;$('clearSelection').onclick=()=>{selection.clear();drawMembers();};drawMembers();$('viewOwnOnline')?.addEventListener('click',()=>{selectedApp='scarab-heart';onlineAgentFilter=null;ownOnline=false;setTab('online');});}
const usageDuration=value=>{if(value==null||!Number.isFinite(Number(value)))return '尚無時長紀錄';const total=Math.max(0,Math.floor(Number(value)));return (total>=3600?Math.floor(total/3600)+'小時 ':'')+Math.floor(total%3600/60)+'分 '+total%60+'秒';};
const usageSummary=w=>w.last_usage?`${programs[w.last_usage.app_id]?.[0]||'程式'} · ${w.last_usage.active?'使用中，已用':'上次使用'} ${usageDuration(w.last_usage.duration_seconds)}`:'尚無時長紀錄';
function programUsageDetails(w){return `<div class="program-usage-list">${Object.entries(programs).map(([id,[name,img]])=>{const v=w.program_usage?.[id];return `<div class="program-usage-item"><strong><img src="/admin-brand-v3215/${img}" alt="">${name}</strong><span>上次使用時間：${e(v?lastUsed(v.started_at):'尚無紀錄')}</span><span>${v?.active?'使用中，已用':'該次使用多久'}：${e(usageDuration(v?.duration_seconds))}</span></div>`;}).join('')}</div>`;}
function memberRecordLinks(w){return can('records')?`<div class="member-record-links" aria-label="會員紀錄"><a href="/api/admin/whitelist/${w.id}/activity" target="_blank" rel="noopener">使用紀錄</a><a href="/api/admin/whitelist/${w.id}/settings" target="_blank" rel="noopener">自動下注設定</a><a href="/api/admin/whitelist/${w.id}/acknowledgements" target="_blank" rel="noopener">風險聲明</a></div>`:'';}
function actionButtons(w){return `<div class="row-actions">${can('extend')?`<button class="compact-button" data-extend="${w.id}" title="延長30天">+30天</button>`:''}${can('toggle')?`<button class="text-button ${w.enabled?'':'green'}" data-toggle="${w.id}">${w.enabled?'停用':'恢復'}</button>`:''}<button class="manage-button" data-details="${w.id}" aria-label="管理 ${e(w.username)}">管理</button></div>`;}
function drawMembers(){const ws=filtered(),totalPages=Math.max(1,Math.ceil(ws.length/pageSize));page=Math.min(page,totalPages);const current=ws.slice((page-1)*pageSize,page*pageSize),pick=can('assign')&&!agentRole();$('resultCount').textContent=num(ws.length);$('rows').innerHTML=current.map(w=>`<tr>${pick?`<td class="check-cell"><input class="pick" type="checkbox" value="${w.id}" ${selection.has(String(w.id))?'checked':''} aria-label="選取 ${e(w.username)}"></td>`:''}<td><button class="member-name" data-details="${w.id}">${e(w.username)}</button>${copyButton(w.username)}<span class="platform-tag ${w.platform==='OFA'?'ofa':''}">${e(w.platform)}</span>${memberRecordLinks(w)}</td><td class="last-use-cell">${e(lastUsed(w.last_used_at))}<small class="member-last-used">${e(usageSummary(w))}</small></td><td><span class="office-name">${e(w.office_name||'待核對')}</span><span class="agent-name">${e(w.agent_name||'歸屬待核對')}</span></td><td>${status(w)}</td><td><span class="${w.expires_at?'':'permanent-label'}">${w.expires_at?'':'◇ '}${e(date(w.expires_at))}</span></td><td class="note-cell"><span title="${e(w.note)}">${e(w.note||'—')}</span></td><td>${actionButtons(w)}</td></tr>`).join('')||`<tr><td colspan="8"><div class="empty-state"><span>⌕</span><h3>${data.whitelist.length?'沒有符合條件的會員':'目前沒有會員'}</h3><p>${data.whitelist.length?'試試其他搜尋條件，或清除篩選。':'新增第一位會員，開始管理授權。'}</p></div></td></tr>`;
$('mobileMembers').innerHTML=current.map(w=>`<article class="mobile-member compact-member">${pick?`<input class="pick" type="checkbox" value="${w.id}" ${selection.has(String(w.id))?'checked':''} aria-label="選取 ${e(w.username)}">`:''}<div class="compact-member-info"><div class="compact-member-title"><button class="member-name" data-details="${w.id}">${e(w.username)}</button>${copyButton(w.username)}<span class="platform-tag ${w.platform==='OFA'?'ofa':''}">${e(w.platform)}</span>${status(w)}</div><div class="compact-member-meta"><span>${e(w.agent_name||'待核對')}</span><span>${w.expires_at?e(date(w.expires_at)):'永久授權'}</span></div><small class="member-last-used">上次使用時間：${e(lastUsed(w.last_used_at))}</small><small class="member-last-used">${e(usageSummary(w))}</small>${memberRecordLinks(w)}${w.note?`<div class="compact-member-note" title="${e(w.note)}">備註：${e(w.note)}</div>`:''}</div><button class="manage-button" data-details="${w.id}" aria-label="管理 ${e(w.username)}">管理</button></article>`).join('')||'<div class="empty-state"><h3>沒有符合條件的會員</h3><p>請調整搜尋條件或新增會員。</p></div>';
$('pagination').innerHTML=`<span>共 ${num(ws.length)} 位 · 每頁 <select id="pageSize" aria-label="每頁筆數"><option>20</option><option>50</option><option>100</option></select> 位</span><div><button id="previousPage" ${page===1?'disabled':''} aria-label="上一頁">‹</button><span>${page} / ${totalPages}</span><button id="nextPage" ${page>=totalPages?'disabled':''} aria-label="下一頁">›</button></div>`;$('pageSize').value=pageSize;$('pageSize').onchange=()=>{pageSize=Number($('pageSize').value);page=1;drawMembers();};$('previousPage').onclick=()=>{page--;drawMembers();};$('nextPage').onclick=()=>{page++;drawMembers();};
const selectAll=$('selectAll');if(selectAll){selectAll.checked=!!current.length&&current.every(w=>selection.has(String(w.id)));selectAll.indeterminate=current.some(w=>selection.has(String(w.id)))&&!selectAll.checked;}document.querySelectorAll('.pick').forEach(x=>x.onchange=()=>{if(x.checked)selection.add(x.value);else selection.delete(x.value);drawMembers();});$('batchBar').hidden=!selection.size;$('selectedCount').textContent=`已選取 ${selection.size} 位`;
document.querySelectorAll('[data-details]').forEach(b=>b.onclick=()=>openDetails(b.dataset.details));document.querySelectorAll('[data-extend]').forEach(b=>b.onclick=()=>run(()=>api('member',{id:b.dataset.extend,op:'extend',days:30}),b));document.querySelectorAll('[data-toggle]').forEach(b=>b.onclick=()=>toggleMember(b.dataset.toggle,b));}
async function toggleMember(id,button,dialog){const w=data.whitelist.find(w=>String(w.id)===String(id));if(w.enabled){confirmAction('停用會員授權',`確定停用「${w.username}」？此會員將無法繼續使用。`,async b=>{if(await run(()=>api('member',{id,op:'toggle'}),b,'confirmDialog')){close('confirmDialog');if(dialog)updateDetails();}});}else if(await run(()=>api('member',{id,op:'toggle'}),button,dialog))if(dialog)updateDetails();}
function confirmAction(title,text,fn){$('confirmTitle').textContent=title;$('confirmOkay').textContent=title.includes('刪除')?'確認刪除':'確認';$('confirmOkay').classList.toggle('danger-button',title.includes('刪除'));$('confirmText').textContent=text;errorIn('confirmDialog','');$('confirmOkay').onclick=()=>fn($('confirmOkay'));$('confirmCancel').onclick=()=>close('confirmDialog');$('confirmDialog').showModal();}
function assign(){const id=$('assignAgent').value;if(!selection.size||!id)return toast('請選取會員並選擇代理',true);const a=agents().find(a=>String(a.id)===id);confirmAction('批次移轉會員',`將 ${selection.size} 位會員移轉到「${agentName(a.parent_id)} / ${a.name}」。原授權、期限與備註會保留。`,async b=>{if(await run(()=>api('member',{op:'assign',ids:[...selection],agent_id:id}),b,'confirmDialog')){selection.clear();close('confirmDialog');drawMembers();}});}
function bindOfficeFilter(officeSelect,agentSelect,current,includeDisabled=false){if(agentRole()){const own=agents().find(a=>String(a.id)===String(data.identity.id));officeSelect.innerHTML=own?`<option value="${e(own.parent_id)}">所屬辦公室</option>`:'';officeSelect.closest('.field').hidden=true;agentSelect.innerHTML=own?`<option value="${e(own.id)}">${e(own.name)}</option>`:'';return;}const selectable=agents().filter(a=>includeDisabled||a.enabled);officeSelect.innerHTML=opts(offices(),'請選擇辦公室');officeSelect.value=current?.parent_id||(root()?'':data.identity.id);officeSelect.closest('.field').hidden=!root();const update=()=>{agentSelect.innerHTML=opts(selectable.filter(a=>String(a.parent_id)===String(officeSelect.value)),'請選擇代理');};officeSelect.onchange=update;update();if(current)agentSelect.value=current.id;}
function openMember(){const f=$('memberForm');f.reset();const current=agentRole()?agents().find(a=>String(a.id)===String(data.identity.id)):null;bindOfficeFilter($('memberOffice'),f.elements.agent_id,current);$('memberAgentField').hidden=agentRole();f.elements.agent_id.required=!agentRole();$('days').innerHTML='<option value="7">7天</option><option value="30" selected>30天</option><option value="90">90天</option>'+(can('permanent')?'<option value="permanent">永久</option>':'');$('memberPrograms').innerHTML=switches(Object.fromEntries(Object.keys(programs).map(id=>[id,id==='scarab-heart'&&allowedPrograms().includes(id)])),'member_program_',id=>allowedPrograms().includes(id));const sync=()=>{const owner=agents().find(a=>String(a.id)===String(f.elements.agent_id.value));$('memberPrograms').querySelectorAll('input').forEach(i=>{i.disabled=!root()&&(!allowedPrograms().includes(i.dataset.programId)||!owner?.programs_allowed?.includes(i.dataset.programId));if(i.disabled)i.checked=false;i.parentElement.querySelector('small').textContent=i.checked?'已開啟':'已關閉';});};f.elements.agent_id.onchange=sync;sync();errorIn('memberDialog','');$('memberDialog').showModal();}
$('memberForm').onsubmit=async ev=>{ev.preventDefault();const f=ev.target,b=Object.fromEntries(new FormData(f));b.program_access=readSwitches(f,'member_program_');if(await run(()=>api('member',b),f.querySelector('[type=submit]'),'memberDialog'))close('memberDialog');};
function openDetails(id){detailId=String(id);updateDetails();$('memberDetails').showModal();}
function updateDetails(){const w=data.whitelist.find(w=>String(w.id)===detailId);if(!w){close('memberDetails');return;}$('detailTitle').innerHTML=e(w.username)+copyButton(w.username);const editable=can('assign');$('saveDetails').hidden=!editable;$('detailBody').innerHTML=`<div class="profile-summary"><div class="profile-avatar">${e(w.username.slice(0,1).toUpperCase())}</div><div><span class="platform-tag">${e(w.platform)}</span><div>${status(w)}</div></div></div><div class="detail-section member-activity-section"><div class="detail-pair"><span>上次使用時間</span><strong>${e(lastUsed(w.last_used_at))}</strong></div>${programUsageDetails(w)}${memberRecordLinks(w)}</div><div class="detail-section"><h3>程式使用權限</h3>${switches(memberPrograms(w),'detail_program_',id=>!!can('toggle')&&(root()||allowedPrograms().includes(id)&&data.agents.find(a=>String(a.id)===String(w.agent_id))?.programs_allowed?.includes(id)))}${sportsMemberSwitch(w)}</div><div class="detail-section"><h3>授權管理</h3><div class="detail-pair"><span>授權期限</span><strong>${e(date(w.expires_at))}</strong></div><div class="detail-actions">${can('extend')?'<select id="extendDays" aria-label="延長天數"><option value="7">延長7天</option><option value="30" selected>延長30天</option><option value="90">延長90天</option></select><button id="extendDetail">延長授權</button>':''}${can('permanent')&&w.expires_at?'<button id="permanentDetail" class="gold-button">設為永久</button>':''}${can('toggle')||can('deleteMembers')?'<span class="detail-danger-actions">':''}${can('toggle')?`<button id="toggleDetail" class="${w.enabled?'danger-button':''}">${w.enabled?'停用會員':'恢復授權'}</button>`:''}${can('deleteMembers')?'<button type="button" id="deleteMember" class="danger-button member-delete-button">刪除會員</button>':''}${can('toggle')||can('deleteMembers')?'</span>':''}</div></div><div class="detail-section"><h3>會員歸屬</h3>${editable&&!agentRole()?'<label class="field"><span>辦公室</span><select id="detailOffice"></select></label><label class="field"><span>推廣代理</span><select id="detailAgent"></select></label>':`<div class="detail-pair"><span>辦公室</span><strong>${e(w.office_name||'待核對')}</strong></div><div class="detail-pair"><span>推廣代理</span><strong>${e(w.agent_name||'待核對')}</strong></div>`}</div><div class="detail-section"><h3>備註</h3>${editable?`<textarea id="detailNote" rows="4" maxlength="255" placeholder="額外說明">${e(w.note||'')}</textarea><p class="helper">修改備註不會變更代理歸屬。</p>`:`<p class="muted">${e(w.note||'尚無備註')}</p>`}</div><div class="form-error" hidden></div>`;

$('detailSports')?.addEventListener('change',async ev=>{const i=ev.target;const ok=await run(()=>api('member',{id:w.id,op:'sports',enabled:i.checked}),i,'memberDetails');if(ok)updateDetails();else{i.checked=!!w.sports_enabled;i.parentElement.querySelector('small').textContent=i.checked?'已開啟':'已關閉';}});$('detailBody').querySelectorAll('[name^=detail_program_]').forEach(i=>i.onchange=async()=>{await run(()=>api('member',{id:w.id,op:'programs',program_access:readSwitches($('detailBody'),'detail_program_')}),i,'memberDetails');updateDetails();});$('deleteMember')?.addEventListener('click',()=>confirmAction('刪除會員',`確定刪除 ${w.platform} 會員「${w.username}」？\n此帳號的網站授權將被移除，操作紀錄仍會保留。`,async b=>{if(await run(async()=>{await api('member',{id:w.id,op:'delete',confirm_username:w.username});selection.delete(String(w.id));},b,'confirmDialog')){close('confirmDialog');close('memberDetails');detailId=null;}}));if($('detailAgent'))bindOfficeFilter($('detailOffice'),$('detailAgent'),agents().find(a=>String(a.id)===String(w.agent_id)),true);$('extendDetail')?.addEventListener('click',async ev=>{if(await run(()=>api('member',{id:detailId,op:'extend',days:Number($('extendDays').value)}),ev.target,'memberDetails'))updateDetails();});$('permanentDetail')?.addEventListener('click',async ev=>{if(await run(()=>api('member',{id:detailId,op:'permanent'}),ev.target,'memberDetails'))updateDetails();});$('toggleDetail')?.addEventListener('click',ev=>toggleMember(detailId,ev.target,'memberDetails'));}
$('detailsForm').onsubmit=async ev=>{ev.preventDefault();const id=$('detailAgent')?.value;if($('detailAgent')&&!id)return errorIn('memberDetails','請選擇所屬代理');if(await run(()=>api('member',{id:detailId,op:'details',agent_id:id,note:$('detailNote').value}),$('saveDetails'),'memberDetails'))close('memberDetails');};
function updateAgentCounts(){if(tab!=='agents'||!onlineData||onlineData.appId!=='scarab-heart')return;document.querySelectorAll('[data-agent-online]').forEach(n=>n.textContent=num((onlineData.users||[]).filter(u=>String(u.agent_id)===n.dataset.agentOnline).length));}
function canDelete(a){return a.role==='agent'&&!a.superadmin&&(root()||data.identity.role==='office'&&can('deleteAgents')&&String(a.parent_id)===String(data.identity.id));}
function openDeleteAgent(id){const a=data.agents.find(x=>String(x.id)===String(id));if(!a||!canDelete(a))return;deleteAgentId=String(id);const count=data.whitelist.filter(w=>String(w.agent_id)===deleteAgentId).length;$('deleteAgentSummary').textContent=`確定刪除「${a.name}」？${count?'目前有 '+count+' 位會員，請指定接收代理。':'此代理目前沒有會員。'}`;$('transferField').hidden=!count;$('transferTarget').required=!!count;$('transferTarget').innerHTML=agentOpts(agents().filter(x=>x.enabled&&String(x.id)!==deleteAgentId),'請選擇接收代理');errorIn('deleteAgentDialog','');$('deleteAgentDialog').showModal();}
$('deleteAgentForm').onsubmit=async ev=>{ev.preventDefault();if(await run(()=>api('delete',{id:deleteAgentId,target_id:$('transferTarget').value||null}),ev.target.querySelector('[type=submit]'),'deleteAgentDialog')){close('deleteAgentDialog');if($('agentDialog').open)close('agentDialog');}};
function mayEdit(a){return root()||!a.superadmin&&can('agents')&&String(a.parent_id)===String(data.identity.id);}
function renderAgents(){const button=(root()?'<button id="addOffice">＋ 新增辦公室</button>':'')+(root()||can('agents')?'<button class="primary" id="addAgent">＋ 新增代理</button>':'');$('content').innerHTML=pageHeading('agents','依辦公室管理代理、登入密碼與操作權限。',button)+`${root()?`<div class="office-directory-tools"><label for="directoryOffice">篩選辦公室</label><select id="directoryOffice" aria-label="篩選辦公室">${opts(offices(),'全部辦公室')}</select><button type="button" id="directoryAll">查看全部</button><small>顯示 ${directoryOffice?'1':offices().length} 間辦公室</small></div>`:''}<div class="office-sections">${offices().filter(o=>!directoryOffice||String(o.id)===directoryOffice).map(o=>{const children=agents().filter(a=>String(a.parent_id)===String(o.id)),members=data.whitelist.filter(w=>String(w.office_id)===String(o.id));return `<section class="office-section"><div class="office-heading"><div class="office-emblem">${e(o.name.slice(0,1))}</div><div><h2>${e(o.name)} <span class="subtle-badge">辦公室</span></h2><p>${children.length} 位代理 · ${num(members.length)} 位會員</p></div><div class="office-actions">${o.has_password?'<span class="small-status">密碼已設定</span>':'<span class="small-status amber">尚未設定密碼</span>'}${root()?`<button data-edit="${o.id}">辦公室設定</button>`:''}</div></div><div class="agent-cards">${children.map(a=>{const ws=data.whitelist.filter(w=>String(w.agent_id)===String(a.id));return `<article class="agent-card"><div class="agent-card-top"><div class="agent-avatar">${e(a.name.slice(0,1))}</div><div><h3>${e(a.name)}</h3><span class="small-status ${a.enabled?'':'amber'}">${a.superadmin?'最高管理權限':a.enabled?'管理帳號啟用':'管理帳號停用'}</span></div>${mayEdit(a)?`<button class="more-button" data-edit="${a.id}" aria-label="設定 ${e(a.name)}">•••</button>`:''}</div>${can('online')?`<div class="agent-live"><img src="/media/scarab-logo.webp" alt="聖甲之心 Logo"><strong data-agent-online="${a.id}">—</strong><span>人在線</span><button class="text-button" data-agent-view="${a.id}">查看</button></div>`:''}<div class="agent-numbers"><div><b>${num(ws.length)}</b><span>所屬會員</span></div><div><b>${num(ws.filter(w=>state(w)==='active').length)}</b><span>有效授權</span></div></div>${Object.entries(a.entry_links||{}).length?`<div class="agent-entry-links">${Object.entries(programs).filter(([id])=>a.entry_links?.[id]).map(([id,[name,img]])=>`<div class="agent-entry-item"><div class="agent-entry-label"><img src="/admin-brand-v3215/${img}" alt=""><span>${id==='scarab-heart'?'聖甲':id==='baccarat-helper'?'多桌':'自動'}</span></div><button type="button" class="agent-entry-copy" data-copy="${e(a.entry_links[id])}" aria-label="複製${e(name)}專屬連結">複製</button></div>`).join('')}</div>`:''}<div class="agent-card-bottom"><span class="${a.has_password?'muted':'amber'}">${a.has_password?'● 帳密已設定':'○ 尚未設定密碼'}</span>${mayEdit(a)?`<button class="text-button" data-edit="${a.id}">設定</button>`:''}${canDelete(a)?`<button class="text-button delete-agent-button" data-delete-agent="${a.id}">刪除</button>`:''}</div></article>`;}).join('')||'<div class="office-empty"><h3>尚無推廣代理</h3><p>新增第一位代理，開始建立所屬會員。</p></div>'}</div></section>`;}).join('')}</div>`;if($('directoryOffice')){$('directoryOffice').value=directoryOffice;$('directoryOffice').onchange=()=>{directoryOffice=$('directoryOffice').value;render();};$('directoryAll').onclick=()=>{directoryOffice='';render();};}$('addAgent')?.addEventListener('click',()=>openAgent());$('addOffice')?.addEventListener('click',()=>openAgent(null,'office'));document.querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>openAgent(data.agents.find(a=>String(a.id)===b.dataset.edit)));document.querySelectorAll('[data-delete-agent]').forEach(b=>b.onclick=()=>openDeleteAgent(b.dataset.deleteAgent));document.querySelectorAll('[data-agent-view]').forEach(b=>b.onclick=()=>{onlineAgentFilter=b.dataset.agentView;ownOnline=false;selectedApp='scarab-heart';onlineData=null;setTab('online');});updateAgentCounts();refreshOnline();}
function openAgent(a,newRole='agent'){const f=$('agentForm');f.reset();f.elements.id.value=a?.id||'';f.elements.role.value=a?.role||newRole;f.elements.role.disabled=!!a;f.elements.name.value=a?.name||'';f.elements.login_username.value=a?.login_username||'';f.elements.parent_id.innerHTML=opts(offices(),'請選擇辦公室');f.elements.parent_id.value=a?.parent_id||(root()?directoryOffice:data.identity.id);f.elements.parent_id.disabled=!!a||!root();f.elements.password.required=!a;f.elements.password.type='password';$('showAgentPassword').textContent='顯示';f.elements.enabled.checked=a?.enabled!==false;$('agentPrograms').hidden=!root();$('agentPrograms').innerHTML=root()?'<h3>程式管理與在線權限</h3>'+switches(a?.superadmin?Object.fromEntries(Object.keys(programs).map(id=>[id,true])):a?.program_access||{'scarab-heart':true},'agent_program_',()=>!a?.superadmin)+nexusOfficeSwitch(a?.nexus_access===true):'';$('agentLinks').innerHTML=agentLinkFields(a)+(a&&root()?`<div class="agent-totp-controls"><button type="button" id="resetAgentTotp" class="text-button">重置 Google Authenticator</button><small>僅最高管理員可操作；重置後代理必須重新掃描綁定</small></div>`:'');
$('resetAgentTotp')?.addEventListener('click',()=>confirmAction('重置驗證器',`確定重置「${a.name}」的 Google Authenticator？目前登入將失效，下次使用帳密登入時需要重新綁定。`,async b=>{if(await run(()=>api('totp-reset',{id:a.id}),b,'confirmDialog')){close('confirmDialog');close('agentDialog');toast('驗證器已重置，請通知代理重新綁定');}}));$('agentTitle').textContent=a?'設定 '+a.name:newRole==='office'?'新增辦公室':'新增代理';f.elements.name.placeholder=newRole==='office'?'例如：新辦公室':'例如：小安';$('permissionChecks').innerHTML=Object.entries(labels).map(([k,[title,desc]])=>`<label class="permission-option ${can(k)?'':'unavailable'}"><input type="checkbox" name="perm_${k}" ${a?.permissions[k]?'checked':''} ${can(k)?'':'disabled'}><span><strong>${title}</strong><small>${desc}</small></span></label>`).join('');if(a?.superadmin){$('permissionChecks').innerHTML='<div class="superadmin-note">小隻具最高管理權限，可管理所有辦公室、代理與會員。一般權限開關不限制此身分。</div>';for(const k of Object.keys(labels)){const input=document.createElement('input');input.type='checkbox';input.name='perm_'+k;input.checked=true;input.hidden=true;$('permissionChecks').append(input);}}const update=()=>{const isOffice=f.elements.role.value==='office';if($('nexusOfficeSwitch')){$('nexusOfficeSwitch').hidden=!isOffice;$('nexusOfficeSwitch').style.display=isOffice?'':'none';f.elements.nexus_access.disabled=!isOffice;}$('agentLinks').hidden=isOffice;$('parentField').hidden=f.elements.role.value==='office';f.elements.parent_id.required=f.elements.role.value==='agent';};f.elements.role.onchange=update;update();errorIn('agentDialog','');$('editorDelete')?.remove();if(a&&canDelete(a)){const b=document.createElement('button');b.type='button';b.id='editorDelete';b.className='danger-button editor-delete';b.textContent='刪除代理';b.onclick=()=>openDeleteAgent(a.id);$('agentDialog').querySelector('.dialog-footer').prepend(b);}$('agentDialog').showModal();}
$('showAgentPassword').onclick=()=>{const p=$('agentForm').elements.password;p.type=p.type==='password'?'text':'password';$('showAgentPassword').textContent=p.type==='password'?'顯示':'隱藏';};$('selectPermissions').onclick=()=>{const inputs=[...$('permissionChecks').querySelectorAll('input:not(:disabled)')];const all=inputs.every(i=>i.checked);inputs.forEach(i=>i.checked=!all);};
$('agentForm').onsubmit=async ev=>{ev.preventDefault();const f=ev.target,b=Object.fromEntries(new FormData(f));b.role=f.elements.role.value;b.parent_id=f.elements.parent_id.value;b.enabled=f.elements.enabled.checked;if(root()){b.program_access=readSwitches(f,'agent_program_');if(b.role==='office')b.nexus_access=!!f.elements.nexus_access.checked;else delete b.nexus_access;}b.program_links={shared:{support:f.elements.support_shared.value,register:f.elements.register_shared.value,threads:f.elements.threads_shared.value,threadsName:f.elements.threadsName_shared.value}};b.permissions=Object.fromEntries(Object.keys(labels).map(k=>[k,f.elements['perm_'+k].checked&&!f.elements['perm_'+k].disabled]));if(await run(()=>api('manage',b),f.querySelector('[type=submit]'),'agentDialog'))close('agentDialog');};
const entrySourceLabel=v=>v==='nexus'?'天眼進入':v==='direct'?'獨立登入':'來源未記錄';
const sourceCount=(data,id,key)=>{const v=data?.applications?.find(a=>a.appId===id)?.sources?.[key];return v==null?'—':num(v)};

 let lineOffice='',lineAgent='',lineOffset=0;
 let nexusQuery='',nexusCreditRequest=null,lineSearchTimer,reportChoice='全部';
 const diamondAward=c=>c.art==='vvip';
 const ncDiamond=c=>(c.art==='diamond1'||c.prize_id==='diamond1')&&Number(c.face_value)===0;
 const drawWon=c=>ncDiamond(c)||Number(c.face_value)>0;
 const physicalAward=c=>diamondAward(c)&&!/^vvip-\d+$/.test(c.prize_id);
 const cash=value=>'NT$ '+num(value);
 const prizeName=c=>diamondAward(c)&&!physicalAward(c)?cash(c.face_value):c.prize_name;
 const prizeValue=c=>ncDiamond(c)?'1 顆鑽石':physicalAward(c)&&c.method!=='points'?'等值 '+cash(c.face_value):cash(c.face_value);
 const deliveryName=method=>({ship:'超商寄送',meet:'中部面交',points:'兌換現金',win:'領取獎金'})[method]||'待選擇';
 const prizeDelivery=c=>physicalAward(c)?deliveryName(c.method):'領取獎金';
 const prizeNames={pending:'待領取',claimed:'待發放',fulfilled:'已發放',cancelled:'已取消',expired:'已過期',not_won:'未中獎'};
 const contactLabels={name:'姓名',phone:'手機號碼',chain:'超商名稱',store:'門市名稱',code:'門市店號',address:'超商門市地址',time:'方便面交的時間'};
 function prizeHead(c,caption=prizeNames[c.status],tone=''){
  const physical=physicalAward(c)&&c.method!=='points';
  return `<header class="nx-id nx-award-head"><div><strong>${e(c.username)}</strong><small>${e(branch(c))}</small></div>
   <div><strong class="${tone}">${e(physical?c.prize_name:prizeValue(c))}</strong>
   ${physical?'<small class="nx-equivalent">'+e(prizeValue(c))+'</small>':''}<small class="${tone}">${e(caption)}</small></div></header>`;
 }
 function prizeBox(c){
  return `<div class="nx-inset nx-award-box"><div><b>${e(c.username)}</b><small>#${e(c.id)} · ${e(prizeNames[c.status])}</small></div>
   <strong data-prize-value>${e(prizeValue(c))}</strong>
   ${!diamondAward(c)||physicalAward(c)?'<div>'+e(c.prize_name)+'</div>':''}
   ${diamondAward(c)?'<small data-method-info>'+e(prizeDelivery(c))+'</small>':''}</div>`;
 }
 function prizeModal(c,title,content,accept,submit,icon){
  const f=modal(title,prizeBox(c)+content,accept,submit,icon);
  const d=f.closest('dialog');
  d.classList.add('nx-award-dialog');
  d.addEventListener('close',()=>d.remove(),{once:true});
  return f;
 }
 function prizeDetails(c){
  const gem=diamondAward(c),item=physicalAward(c);
  const heading=gem?'鑽石抽獎':'NC 幣抽獎';
  const award=`<div class="nx-detail-award" data-state="${e(c.status)}">
   <div><span>${heading} <i>·</i> #${e(c.id)}</span><b>${e(prizeNames[c.status])}</b></div>
   <strong>${e(prizeValue(c))}</strong>
   ${!gem||item?'<span>'+e(c.prize_name)+'</span>':''}
  </div>`;
  const rows=[
   ['會員帳號',c.username,'user'],['代理線',branch(c),'tree'],
   ['中獎時間',nxTime(c.created_at),'clock'],
   ['領取期限',c.status==='pending'&&c.expires_at&&nxTime(c.expires_at),'check'],
   ['領取時間',c.claimed_at&&nxTime(c.claimed_at),'check'],
   ['發放時間',c.fulfilled_at&&nxTime(c.fulfilled_at),'ok'],
   ['取消時間',c.cancelled_at&&nxTime(c.cancelled_at),'close'],
   ['領取方式',gem&&prizeDelivery(c),'gift'],
   ['取消原因',c.cancel_reason,'close'],['備註',c.admin_note,'edit']
  ];
  const fields=list=>'<dl class="nx-detail-fields">'+list.filter(([,v])=>v).map(([key,value,icon])=>
   `<div><dt>${icon?svg(icon):''}${e(key)}</dt><dd>${e(value)}</dd></div>`).join('')+'</dl>';
  const contact=root()&&c.contact&&['ship','meet'].includes(c.method)
   ?Object.entries(contactLabels).filter(([key])=>c.contact[key]).map(([key,label])=>[label,c.contact[key]]):[];
  const shipping=contact.length?'<section><h3>'+svg('gift')+(c.method==='ship'?'寄送資料':'面交資料')+'</h3>'+fields(contact)+'</section>':'';
  const history=(c.history||[]).map(h=>`<li><b>${e(h.action)}</b>
   <small>${e(h.actor)} · ${e(nxTime(h.at))}</small>
   ${h.method?'<div>'+e(deliveryName(h.method))+'</div>':''}${h.note?'<p>'+e(h.note)+'</p>':''}</li>`).join('');
  const log='<section class="nx-detail-log"><h3>'+svg('history')+'操作歷程</h3>'+
   (history?'<ol>'+history+'</ol>':'<small>尚無操作紀錄</small>')+'</section>';
  const f=modal('獎項明細',award+fields(rows)+shipping+log,null,null,'gift');
  f.closest('dialog').classList.add('nx-award-dialog','prize-detail');
 }
 function deliveryFields(method){
  const field=(key,hint,max,optional=false)=>`<label>${contactLabels[key]}${optional?'（選填）':''}
   <input name="${key}" autocomplete="off" ${optional?'':'required'} maxlength="${max}" placeholder="${hint}"
    ${key==='phone'?'type="tel" inputmode="tel" pattern="09[0-9]{8}" title="請輸入 09 開頭的 10 碼手機號碼"':''}></label>`;
  return field('name','請填寫姓名',40)+field('phone','09 開頭，共 10 碼',10)+(method==='ship'?
   field('chain','例如 7-ELEVEN',20)+field('store','例如 中央門市',60)+field('code','門市代號',12,true)+field('address','請填門市地址，無需住家地址',120):
   field('time','例如 週六下午 2 點後',60));
 }
 function prizeOperation(c,action,save){
  const labels={
   claim:['代會員確認領取','確認領取','領取後，這筆獎項會轉為待發放。'],
   direct:['確認獎項發放','確認已發放','請確認獎項已實際發放。此操作只標記為已發放，不會轉帳或調整會員餘額。'],
   fulfill:['確認獎項發放','確認已發放','請確認獎項已實際發放。此操作只標記為已發放，不會轉帳或調整會員餘額。'],
   change:['修改領取方式','確認修改','請先與會員確認新的領取方式。'],
   cancel:['取消獎項','確認取消獎項','取消後，這筆獎項將移至歷史紀錄。']
  };
  const [title,accept,hint]=labels[action];
  const needsMethod=diamondAward(c)&&['claim','direct','change'].includes(action),choose=needsMethod&&physicalAward(c);
  const options=['ship','meet','points'].filter(m=>m!==c.method).map(m=>'<option value="'+m+'">'+deliveryName(m)+(m==='points'?' · '+cash(c.face_value):'')+'</option>').join('');
  const body='<p>'+hint+'</p>'+(choose?`<label>${action==='change'?'新的領取方式':'領取方式'}<select required name="method"><option value="">請選擇領取方式</option>${options}</select></label><div class="nx-recipient" hidden></div>`:'')+
   (action==='cancel'?'<label>取消原因<textarea name="reason" rows="3" maxlength="200" required placeholder="請輸入取消原因"></textarea></label>':'');
  const f=prizeModal(c,title,body,accept,async values=>{
   const payload={};
   if(action==='cancel'){
    payload.reason=values.reason.trim();
    if(!payload.reason)throw Error('請輸入取消原因');
   }
   if(needsMethod){
    payload.method=choose?values.method:'win';
    if(choose&&!['ship','meet','points'].includes(payload.method))throw Error('請選擇領取方式');
    if(action!=='direct'&&['ship','meet'].includes(payload.method)){
     payload.contact={};
     for(const input of f.querySelectorAll('.nx-recipient input')){
      const v=input.value.trim();
      if((input.required&&!v)||/[<>]/.test(v))throw Error('請檢查'+contactLabels[input.name]);
      if(v)payload.contact[input.name]=v;
     }
    }
   }
   await save(action,payload);
  },action==='cancel'?'close':action==='change'?'tune':'ok');
  const submit=f.querySelector('[type=submit]');
  if(action==='cancel')submit.classList.add('nx-danger');
  if(action==='direct'||action==='fulfill')submit.setAttribute('data-confirm','');
  if(choose){
   const selector=f.elements.namedItem('method'),fields=f.querySelector('.nx-recipient');
   selector.onchange=()=>{
    const m=selector.value,collect=action!=='direct'&&['ship','meet'].includes(m);
    fields.hidden=!collect;fields.innerHTML=collect?deliveryFields(m):'';
    f.querySelector('[data-prize-value]').textContent=prizeValue({...c,method:m||c.method});
    f.querySelector('[data-method-info]').textContent=action==='change'?'原領取方式 · '+prizeDelivery(c):deliveryName(m);
    submit.disabled=!m;
   };
   selector.onchange();
  }
 }
 function editPrizeNote(c,save){
  const form=prizeModal(c,'編輯備註',`
   <textarea name="note" rows="3" maxlength="200" autofocus aria-label="備註內容" placeholder="輸入備註"></textarea>
   <div class="nx-between nx-note-tools"><button type="button" data-erase>清除</button><small data-length></small></div>`,
   '儲存',async values=>{
    const reason=values.note.trim();
    if(reason!==(c.admin_note||''))await save('note',{reason,note_revision:c.note_revision??''});
   },'edit');
  const input=form.elements.note,clear=form.querySelector('[data-erase]');
  form.closest('dialog').classList.add('nx-note-dialog');
  const update=()=>{
   form.querySelector('[data-length]').textContent=input.value.length+' / 200';
   clear.disabled=!input.value;
  };
  input.value=c.admin_note||'';input.oninput=update;update();
  input.setSelectionRange(input.value.length,input.value.length);
  clear.onclick=()=>{input.value='';update();input.focus()};
 }
 let prizeRequest=0;
 async function openPrize(id,action,{active,refresh,scope={},queue='open',expectedStatus,expectedMethod,revision}){
  if(busy||!active()||!/^\d+$/.test(id)||document.querySelector('dialog[open]'))return;
  const token=++prizeRequest,valid=()=>token===prizeRequest&&active();
  try{
   const c=await api('nexus-claims?'+new URLSearchParams({queue,draw:id,...scope}));
   if(!valid()||busy||document.querySelector('dialog[open]'))return;
   if(String(c.id)!==id||!Object.hasOwn(prizeNames,c.status))throw Error('獎項已變更，請重新查詢');
   if(action!=='detail'&&((expectedStatus!=null&&expectedStatus!==c.status)||(expectedMethod!=null&&expectedMethod!==(c.method||''))||
      (revision!=null&&revision!==(c.delivery_revision||'')))){
    toast('獎項已變更，請核對最新資料後再操作',true);await refresh();return;
   }
   const pending=c.status==='pending',claimed=c.status==='claimed';
   async function save(kind,extra){
    if(!valid()||busy)throw Error('畫面已變更，請重新開啟獎項');
    const expected=kind==='note'?{}:{expectedStatus:c.status,expectedMethod:c.method||'',deliveryRevision:c.delivery_revision||''};
    busy=true;
    try{
     const result=await api('nexus-claim-action',{...scope,id,action:kind,...expected,...extra});
     if(!result.ok)throw Error('請重新確認獎項狀態');
    }finally{busy=false}
    if(!valid())return;
    toast(({note:extra.reason?'備註已儲存':'備註已清除',claim:'已確認領取',fulfill:'已確認發放',direct:'已確認發放',cancel:'已取消獎項',change:'領取方式已更新'})[kind]);
    // A failed list reload must never invite resubmission of a successful change.
    try{await refresh()}catch{toast('已儲存，清單更新失敗，請按刷新',true)}
   }
   function choose(kind){
    if(!valid())return;
    if(kind==='detail')return prizeDetails(c);
    if(kind==='note')return editPrizeNote(c,save);
    if((pending&&['claim','direct','cancel'].includes(kind))||(claimed&&(kind==='fulfill'||kind==='cancel'||(kind==='change'&&physicalAward(c))))){
     return prizeOperation(c,kind,save);
    }
    toast('獎項狀態已變更，請核對最新資料',true);
    prizeDetails(c);
   }
   if(action!=='more')return choose(action);
   const options=[['detail','查看詳情','search'],['note','編輯備註','edit']];
   if(pending)options.push(['claim','代會員確認領取','user']);
   if(claimed&&physicalAward(c))options.push(['change','修改領取方式','tune']);
   if(pending||claimed)options.push(['cancel','取消獎項','close']);
   const menu=options.map(([key,label,icon])=>`<button type="button" data-prize-action="${key}">${svg(icon)}${label}</button>`).join('');
   const f=prizeModal(c,'更多操作','<div class="nx-prize-options">'+menu+'</div>',null,null,'tune');
   f.querySelectorAll('[data-prize-action]').forEach(b=>b.onclick=()=>{f.closest('dialog').close();choose(b.dataset.prizeAction)});
  }catch(ex){if(valid())toast(ex.message,true)}
 }
 document.addEventListener('nexus:prize',event=>{
  const {id,action,refresh,expectedStatus,expectedMethod,revision}=event.detail||{},version=requestVersion;
  if(!data||!root()||!['more','detail','direct','fulfill'].includes(action)||typeof refresh!=='function')return;
  const list=$('nexusWorkspace')?.querySelector('.nx-global-awards');
  openPrize(String(id),action,{refresh,expectedStatus,expectedMethod,revision,
   active:()=>tab==='global-claims'&&requestVersion===version&&root()&&(!list||(list.isConnected&&!list.closest('[inert]')))});
 });
 const prizeFilters={open:{status:'',from:'',until:''},closed:{status:'',from:'',until:''}};
 async function showPrizeQueue(version,scope){
  const mode=tab==='nx-prizes'?'open':'closed',filter=prizeFilters[mode],host=$('nexusClaimsBody');
  const names=prizeNames;
  const types=mode==='open'?['pending','claimed']:['fulfilled','cancelled','expired'];
  const active=()=>host.isConnected&&requestVersion===version;
  const params=()=>new URLSearchParams({...scope,...filter,q:nexusQuery,queue:mode,offset:lineOffset});
  const query=()=>api('nexus-claims?'+params());

  host.innerHTML=`<section class="prize-desk"><div class="prize-tally" aria-live="polite"></div><div class="chips"></div>
   ${titleRow(mode==='open'?'待處理獎金':'獎金歷史','實物按等值計入','gift')}<div class="prize-list nx-list"></div><div class="prize-pages nx-pages"></div></section>`;
  const list=host.querySelector('.prize-list'),chips=host.querySelector('.chips'),tally=host.querySelector('.prize-tally'),pages=host.querySelector('.prize-pages');
  let sequence=0,items=new Map();
  function button(label,action){return '<button type="button" data-act="'+action+'">'+label+'</button>'}
  function row(c){
   const action=c.status==='pending'?'direct':c.status==='claimed'?'fulfill':'detail';
   const primary=button(action==='detail'?'查看詳情':'確認發放',action);
   return prizeHead(c,names[c.status],mode==='open'?'nx-amber':'')+
    `<button type="button" class="nx-claim-note" data-act="note" aria-haspopup="dialog" aria-label="編輯備註" title="編輯備註"><small>備註</small><span>${e(c.admin_note||'—')}</span>${svg('edit')}</button>`+
    facts([['獎品名稱',prizeName(c)],...(diamondAward(c)?[['鑽石抽獎',prizeDelivery(c)]]:[]),['中獎時間',nxTime(c.created_at)]])+
    '<footer>'+primary+button('更多操作 '+svg('tune'),'more')+'</footer>';
  }
  function paint(data){
   items=new Map(data.items.map(c=>[String(c.id),c]));
   for(const old of [...list.children])if(!items.has(old.dataset.id))old.remove();
   let previous=null;
   for(const [id,c] of items){
    let el=[...list.children].find(n=>n.dataset.id===id);
    if(!el){el=document.createElement('article');el.className='nx-paper case-row';el.dataset.id=id}
    el.classList.toggle('is-vvip',diamondAward(c));
    if(el.previousElementSibling!==previous||!el.isConnected)list.insertBefore(el,previous?previous.nextElementSibling:list.firstChild);
    const signature=JSON.stringify(c);
    if(el.dataset.signature!==signature){el.innerHTML=row(c);el.dataset.signature=signature}
    previous=el;
   }
   if(!items.size)list.innerHTML='<div class="nx-empty">'+(mode==='open'?'目前沒有符合條件的待處理獎金':'目前沒有符合條件的歷史紀錄')+'</div>';
   chips.innerHTML=['',...types].map(s=>'<button type="button" data-status="'+s+'" aria-pressed="'+(filter.status===s)+'">'+(names[s]||'全部')+' <b>'+num(s?data.counts[s]:types.reduce((sum,k)=>sum+Number(data.counts[k]||0),0))+'</b></button>').join('');
   tally.innerHTML=statsRow([['coin',mode==='open'?'待處理獎項總額':'歷史獎項總額',cash(data.amount)],['task','案件數量',num(data.total),'筆']],0);
   pages.innerHTML=Number(data.total)>50?button('上一頁','prev')+'<span>第 '+(1+lineOffset/50)+' 頁</span>'+button('下一頁','next'):'';
   if(pages.firstChild){pages.firstChild.disabled=!lineOffset;pages.lastChild.disabled=lineOffset+50>=Number(data.total)}
  }
  async function sync(){
   const seq=++sequence;
   try{let result=await query();if(!active()||seq!==sequence)return;
    if(!result.items.length&&lineOffset&&Number(result.total)<=lineOffset){lineOffset=Math.max(0,Math.floor((Number(result.total)-1)/50)*50);return sync()}
    paint(result);
   }catch(err){if(active()&&seq===sequence){toast(err.message,true);tally.textContent='資料讀取失敗，可按刷新重試'}}
  }
  $('nxRefresh').onclick=()=>{if(!busy)sync()};
  chips.onclick=ev=>{
   const b=ev.target.closest('[data-status]');
   if(b&&!busy){filter.status=b.dataset.status;lineOffset=0;sync()}
  };
  pages.onclick=ev=>{
   const b=ev.target.closest('[data-act]');
   if(b&&!busy){lineOffset+=b.dataset.act==='prev'?-50:50;sync()}
  };
  list.onclick=ev=>{
   const b=ev.target.closest('[data-act]'),el=b?.closest('[data-id]'),current=sequence;
   const c=el&&items.get(el.dataset.id);
   if(!c)return;
   openPrize(el.dataset.id,b.dataset.act,{scope,queue:mode,refresh:sync,expectedStatus:c.status,expectedMethod:c.method||'',
    revision:c.delivery_revision||'',active:()=>active()&&sequence===current&&el.isConnected});
  };
  await sync();
 }

 const isLinePage=()=>tab==='nexus-claims'||tab.startsWith('nx-');
 const walletStyle=document.createElement('style');
 walletStyle.textContent=`
 .nx .prize-list.nx-list{grid-template-columns:repeat(auto-fill,minmax(min(100%,320px),1fr));align-items:stretch}
 .nx .prize-list.nx-list>article:only-child{grid-column:auto}
 .nx .prize-list .case-row,.nx .nx-case-full{display:flex;flex-direction:column}
 .nx :is(.case-row,.nx-case-full)>footer{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));margin-top:auto;padding-top:14px}
 .nx :is(.case-row,.nx-case-full)>footer button{width:100%;min-height:43px;padding:9px 4px}
 .nx :is(.case-row,.nx-case-full)>footer :is([data-act=detail],[data-act=direct]){color:white;background:var(--forest);border-color:var(--forest)}
 .nx :is(.case-row,.nx-case-full)>footer button:hover{filter:brightness(.96)}
 .nx :is(.case-row,.nx-case-full,.nx-record-full) .nx-id>div:last-child,.nx .nx-award-head>div:last-child{max-width:58%}
 .nx :is(.case-row,.nx-case-full,.nx-record-full) .nx-id>div:last-child strong,.nx .nx-award-head>div:last-child strong{font-size:clamp(17px,1.55vw,21px)}
 .nx .nx-list :is(.case-row,.nx-case-full,.nx-record-full) :is(.nx-id,.nx-facts) :is(strong,small,dd),.nx .nx-award-head :is(strong,small){overflow:visible;white-space:normal;text-overflow:clip;overflow-wrap:anywhere;word-break:normal;min-width:0}
 .nx .nx-award-head .nx-equivalent{font-size:13px;font-weight:650;color:var(--ink)}
 .nx .prize-tally .nx-stats{grid-auto-columns:auto;grid-template-columns:minmax(0,1.65fr) minmax(0,1fr)}
 .nx .prize-tally .nx-stats article strong{font-size:clamp(18px,4.5vw,30px)}
 .nx .prize-desk .nx-title small{font-size:12px}
 dialog.nx-award-dialog{width:min(396px,calc(100vw - 26px));max-height:90dvh;overscroll-behavior:contain}
 dialog.nx-award-dialog form{float:none;gap:14px}
 dialog.nx-award-dialog .nx-award-box{display:grid;gap:4px;padding:13px 14px;border-radius:13px;background:#f2f6f2}
 .nx .nx-award-box>div:first-child{display:flex;align-items:baseline;justify-content:space-between;gap:10px}
 .nx .nx-award-box>div:first-child small{text-align:right;flex-shrink:0;max-width:55%}
 dialog.nx-award-dialog .nx-award-box strong{font-size:22px;font-weight:700;color:var(--forest)}
 .nx.nx-award-dialog .nx-prize-options,.nx.nx-award-dialog .nx-recipient{display:grid;gap:9px}
 .nx .nx-prize-options button{justify-content:flex-start;gap:12px;padding:12px 14px;min-height:46px}
 .nx .nx-prize-options button:after{content:'›';margin-left:auto;color:#70877b;font-size:18px}
 .nx .nx-prize-options [data-prize-action=cancel]{color:#a2302b;background:#fff8f7;border-color:#f3dbd8}
 .nx .nx-prize-options .nx-icon{width:18px;height:18px}
 .nx.nx-award-dialog .nx-danger{background:#a2302b;border-color:#a2302b}
 .nx.nx-award-dialog :is(select,input,textarea){font-size:16px}
 .nx.nx-award-dialog footer button{padding:9px 5px;min-height:44px}
 @media(max-width:720px){.nx .prize-list.nx-list{grid-template-columns:1fr}.nx .prize-tally .nx-stats article strong{font-size:clamp(16px,4.6vw,24px)}}
 .nx .member-balances{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin:12px 0 8px}
 .nx .member-balances>div{border-radius:11px;padding:10px 12px;min-width:0;background:#f8f4e9;color:#855d18}
 .nx .member-balances>div+div{background:#edf5f8;color:#225e75}
 .nx .member-balances small{display:flex;align-items:center;gap:6px;font-size:13px;font-weight:600;color:inherit}
 .nx .member-balances svg{width:16px;height:16px}
 .nx .member-balances strong{display:block;font:700 clamp(16px,4vw,20px)/1.3 system-ui;font-variant-numeric:tabular-nums;overflow-wrap:anywhere;margin-top:4px;letter-spacing:-.02em}
 .nx .gem-tools{display:grid;grid-template-columns:1fr 1fr .9fr;gap:6px}
 .nx .gem-tools button{padding:8px 3px;font-size:13px;border-color:#d7e4e8;background:#f9fcfd;color:#245a70}
 .nx .gem-tools button:hover{background:#e8f3f6}
 .nx .gem-tools button[data-gem=grant]{background:#24617a;border-color:#24617a;color:white}
 .nx .gem-tools button[data-gem=grant]:hover{background:#1f5266}
 .nx [data-wallet]+footer{margin-top:8px}
 .nx .gem-history{max-height:54dvh;overflow:auto;overscroll-behavior:contain}
 .nx .gem-entry{padding:12px 0;border-bottom:1px solid var(--edge)}
 .nx .gem-entry:first-child{padding-top:0}
 .nx .gem-entry div{display:flex;justify-content:space-between;align-items:baseline;gap:8px}
 .nx .gem-entry small{margin-top:4px;overflow-wrap:anywhere}
 .nx .gem-entry strong{font-variant-numeric:tabular-nums}
 @media(max-width:375px){.nx .member-balances>div{padding:8px}.nx .member-balances strong{font-size:15px}.nx .gem-tools button{font-size:12px}}
 `;
 document.head.append(walletStyle);
 const diamondIcon='<svg viewBox="0 0 24 20" aria-hidden="true"><path fill="#5397c2" d="M5 1h14l5 6-12 13L0 7z"/><path fill="#a6d7ee" d="M5 1h14l5 6H0z"/><path fill="#e7f9ff" d="M7 7l5-6 5 6z"/><path fill="#84c8ef" d="M7 7h10l-5 13z"/></svg>';
 function diamondActions(x,scope=null){
  if(!root())return '';
  const key=scope?{whitelistId:String(x.id),office:String(x.office_id??scope.office),agent:String(x.agent_id??scope.agent)}:{memberId:String(x.id)};
  const disabled=x.active===false?'disabled':'';
  return `<div data-wallet="${e(JSON.stringify({...key,username:x.username}))}">
   <div class="member-balances"><div><small>${svg('coin')}NC 幣餘額</small><strong data-nc-balance>${num(x.points)}</strong></div>
    <div><small>${diamondIcon}鑽石餘額</small><strong data-diamond-balance>${num(x.diamond_balance)}</strong></div></div>
   <div class="gem-tools"><button type="button" data-gem="grant" ${disabled}>派發鑽石</button><button type="button" data-gem="recall" ${disabled}>回收鑽石</button><button type="button" data-gem="ledger" ${disabled}>鑽石紀錄</button></div>
  </div>`;
 }
 function diamondHistory(account){
  const entries=account.records.map(r=>{
   const type={spin:'鑽石抽獎',task:'任務獎勵',grant:r.delta<0?'回收鑽石':'派發鑽石'}[r.kind]||'鑽石異動';
   return `<div class="gem-entry"><div><b>${type}</b><strong class="${r.delta>0?'nx-positive':'nx-amber'}">${r.delta>0?'+':''}${num(r.delta)} 顆</strong></div>
    <div><small>${nxTime(r.created_at)}</small><small>餘額 ${num(r.balance)}</small></div>
    ${r.prize?'<small>獎項　'+e(r.prize)+' · '+e(deliveryName(r.method))+'</small>':''}
    ${r.actor&&r.kind==='grant'?'<small>操作人員　'+e(r.actor)+'</small>':''}</div>`;
  }).join('');
  modal('鑽石紀錄','<div class="nx-inset">'+cardHead(account.username,'鑽石餘額',num(account.balance)+' 顆','','','')+'</div><div class="gem-history">'+(entries||empty('尚無鑽石異動'))+'</div>',null,null,'clock');
 }
 let walletRead=0;
 document.addEventListener('click',async ev=>{
  const b=ev.target.closest('[data-gem]'),box=b?.closest('[data-wallet]');
  if(!box||b.disabled||busy||!root())return;
  const identity=JSON.parse(box.dataset.wallet),action=b.dataset.gem;
  const token=++walletRead,version=requestVersion;
  const current=()=>token===walletRead&&version===requestVersion&&box.isConnected&&!box.closest('[hidden]')&&root();
  const update=n=>{box.querySelector('[data-diamond-balance]').textContent=num(n)};
  b.disabled=true;
  try{
   const account=await api('nexus-diamonds?'+new URLSearchParams(identity));
   if(!current()||document.querySelector('dialog[open]'))return;
   if(account.username!==identity.username.toLowerCase()||!account.whitelistId||
    (identity.whitelistId&&identity.whitelistId!==account.whitelistId))throw Error('會員已變更，請重新查詢');
   const balance=account.balance;
   update(balance);
   if(action==='ledger')return diamondHistory(account);
   const recall=action==='recall',label=recall?'回收':'派發',max=recall?Math.min(balance,100000):100000;
   if(max<1)return toast('此會員目前沒有可回收的鑽石',true);
   const requestId=crypto.randomUUID();
   const f=modal(label+'鑽石',`
    <div class="nx-inset">${cardHead(identity.username,'目前餘額',num(balance)+' 顆','','','')}</div>
    <label>${label}數量<input name="amount" type="number" step="1" inputmode="numeric" min="1" max="${max}" required autofocus placeholder="1 至 ${num(max)} 顆"></label>
    <div class="nx-between"><small>${label}後餘額</small><strong data-gem-after></strong></div>`,
    '確認'+label,async values=>{
     if(!current())throw Error('會員已變更，請重新查詢');
     const amount=Number(values.amount);
     if(!Number.isSafeInteger(amount)||amount<1||amount>max)throw Error('請確認鑽石數量');
     f.elements.amount.readOnly=true;
     busy=true;
     try{
      const result=await api('nexus-diamonds',{...identity,whitelistId:account.whitelistId,action,amount,expectedBalance:balance,requestId});
      if(!result.ok||!Number.isSafeInteger(result.balance))throw Error('請查閱鑽石紀錄確認異動結果');
      if(current())update(result.balance);
      toast(identity.username+'　'+(result.already?'此筆已處理':'已'+label+' '+num(amount)+' 顆鑽石')+'，餘額 '+num(result.balance)+' 顆');
     }finally{busy=false}
    },'gift');
   f.oninput=()=>{
    const n=Number(f.elements.amount.value),valid=Number.isSafeInteger(n)&&n>0&&n<=max;
    f.querySelector('[data-gem-after]').textContent=valid?num(balance+(recall?-n:n))+' 顆':n>max?'超過可'+label+'數量':'—';
    f.querySelector('[type=submit]').disabled=!valid;
   };
   f.oninput();f.elements.amount.focus();
  }catch(err){if(current())toast(err.message,true)}
  finally{b.disabled=false}
 });

 function bindLineSearch(search,body,top){
  const q=search.elements.q;
  // Invalidate the previous request on input, before the debounce interval starts.
  // Keep the form mounted so IME composition, caret and mobile keyboard stay intact.
  let composing=false;
  function searchChanged(immediate=false){
   clearTimeout(lineSearchTimer);
   const pending=++requestVersion;
   if(!body.inert)body.style.minHeight=body.offsetHeight+'px';
   body.inert=true;
   body.setAttribute('aria-busy','true');
   body.innerHTML='<div class="nx-empty">搜尋中…</div>';
   top.querySelectorAll('.nx-stats strong').forEach(el=>{el.textContent='…'});
   if(composing)return;
   nexusQuery=q.value.trim();lineOffset=0;
   function runSearch(){
    if(pending!==requestVersion||!q.isConnected)return;
    if(busy){lineSearchTimer=setTimeout(runSearch,150);return}
    renderNexusClaims();
   }
   if(immediate||!nexusQuery)runSearch();
   else lineSearchTimer=setTimeout(runSearch,150);
  }
  q.addEventListener('compositionstart',()=>{composing=true;searchChanged()});
  q.addEventListener('compositionend',()=>{composing=false;searchChanged()});
  q.oninput=ev=>{if(!ev.isComposing&&!composing)searchChanged()};
  search.onsubmit=ev=>{ev.preventDefault();if(!composing)searchChanged(true)};
  $('nexusClear').onclick=()=>{composing=false;q.value='';searchChanged(true);q.focus({preventScroll:true})};
 }
 async function renderNexusClaims(){
  clearTimeout(lineSearchTimer);
  const version=++requestVersion;
  const lineFilter={office:lineOffice,agent:lineAgent};
  const lineParams=new URLSearchParams({...lineFilter,offset:lineOffset}).toString();
  const host=$('content'),isLines=tab==='nx-lines';
  const select=(id,name,list,v)=>`<label>${name}<select id="${id}">${opts(list,'全部'+name)}</select></label>`;
  const active=()=>isLinePage()&&requestVersion===version;
  const newTab=host.dataset.nexusTab!==tab;
  if(newTab){
   host.dataset.nexusTab=tab;
   host.innerHTML=`<div id="nxTop"></div><form class="nx-paper nx-filters" id="lineSearch">
    <div class="nx-scope">${root()?select('nxOffice','辦公室',offices()):cardHead(data.identity.name,agentRole()?'我的代理線':'我的辦公室','','','','tree')}
    ${agentRole()?'':select('nxAgent','代理',agents())}</div>
    ${finder('nexusClear',nexusQuery,isLines?'搜尋代理名稱':'輸入會員帳號')}</form>
    <div id="nexusClaimsBody"><div class="nx-empty">資料讀取中…</div></div>`;
  }
  const top=$('nxTop'),body=$('nexusClaimsBody'),search=$('lineSearch');
  if(newTab)bindLineSearch(search,body,top);
  const reload=()=>{if(!busy){lineOffset=0;renderNexusClaims()}};
  $('nxRefresh').onclick=()=>{if(!busy)renderNexusClaims()};
  if($('nxOffice')){
   $('nxOffice').value=lineOffice;
   $('nxOffice').onchange=ev=>{lineOffice=ev.target.value;lineAgent='';reload()};
  }
  if($('nxAgent')){
   $('nxAgent').innerHTML=opts(agents().filter(a=>!lineOffice||String(a.parent_id)===lineOffice),'全部代理');
   $('nxAgent').value=lineAgent;
   $('nxAgent').onchange=ev=>{lineAgent=ev.target.value;reload()};
  }
  function pageButtons(step,more){
   if(!lineOffset&&!more)return;
   body.insertAdjacentHTML('beforeend',`<div class="nx-pages"><button id="nxPrev" ${!lineOffset?'disabled':''}>上一頁</button><span>第 ${1+lineOffset/step} 頁</span><button id="nxNext" ${more?'':'disabled'}>下一頁</button></div>`);
   const move=delta=>{lineOffset+=delta;renderNexusClaims();search.scrollIntoView({block:'start'})};
   $('nxPrev').onclick=()=>move(-step);$('nxNext').onclick=()=>move(step);
  }
  try{
   if(['nx-prizes','nx-closed'].includes(tab)){await showPrizeQueue(version,lineFilter);return}
   const report=['nx-summary','nx-lines','nx-check','nx-draws','nx-history','nx-tasks'].includes(tab)?tab.slice(3):'';
   const taskFilters={'全部':'all','娛樂吧發文':'forum','每日流水':'day','每週流水':'week'};
   const endpoint='nexus-claims?report='+report+'&'+lineParams+'&q='+encodeURIComponent(isLines?'':nexusQuery)+(tab==='nexus-claims'?'&view=directory':'')+
    (report==='tasks'?'&task='+taskFilters[reportChoice]:'');
   body.setAttribute('aria-busy','true');
   const result=await api(endpoint);
   if(!active())return;
   const rows=result.rows||[],line=result.line;
   if(report==='tasks'){
    const filters=Object.keys(taskFilters).map(label=>
     `<button type="button" data-task="${label}" aria-pressed="${label===reportChoice}">${label}</button>`).join('');
    body.innerHTML='<div class="chips nx-task-filter" role="group" aria-label="任務類別">'+filters+'</div>'+
     titleRow('任務領取','本頁 '+rows.length+' 筆','task')+cards(rows,x=>timeline(x,true));
    body.querySelectorAll('[data-task]').forEach(b=>b.onclick=()=>{
     if(busy||b.dataset.task===reportChoice)return;
     reportChoice=b.dataset.task;reload();
    });
    pageButtons(100,result.more);return;
   }
   if(report==='summary'){
    const x=rows[0]||{};
    body.innerHTML=titleRow('會員總覽','','people')+topStats(x)+'<div class="nx-dashboard">'+
     metrics('會員活躍與任務','check',[['login','今日登入',number(x.logins)],['check','今日簽到',number(x.signed)],['task','今日任務領取',number(x.daily)],['check','本週任務領取',number(x.weekly)]])+
     metrics('NC 幣統計','coin',[['down','累計入帳',num(x.issued),'nx-positive'],['up','累計支出',num(x.spent),'nx-amber']])+
     metrics('抽獎與獎金統計','award',[['gift','抽獎次數',number(x.draws)],['award','中獎次數',number(x.wins)],['clock','待發放金額',cash(x.pending),'nx-amber'],['ok','已發放金額',cash(x.paid),'nx-positive']])+'</div>';
    return;
   }
   if(isLines){
    const list=rows.filter(x=>branch(x).toLowerCase().includes(nexusQuery.toLowerCase()));
    body.innerHTML=titleRow('代理線統計','本頁 '+list.length+' 組','tree')+cards(list,(x,i)=>
     cardHead(x.agent_name||'直屬',x.office_name||'未分配',num(x.balance)+' NC','總餘額','','tree')+
     facts([['TZ 白名單',num(x.total)+' 人'],['天眼會員',num(x.registered)+' 人']],'nx-columns')+
     `<footer><button class="nx-primary" data-line="${i}">${svg('chart')}查看營運統計</button></footer>`);
    body.querySelectorAll('[data-line]').forEach(b=>{
     const x=list[b.dataset.line],office=offices().filter(a=>a.name===x.office_name),agent=agents().filter(a=>a.name===x.agent_name&&(!root()||office.length===1&&String(a.parent_id)===String(office[0].id)));
     if(!agentRole()&&(!x.agent_name||agent.length!==1)){b.parentElement.remove();return}
     b.onclick=()=>{lineOffice=root()?String(office[0].id):'';lineAgent=agentRole()?'':String(agent[0].id);setTab('nx-summary')};
    });
    pageButtons(50,result.more);return;
   }
   if(report){
    const check=report==='check',draws=report==='draws';
    const filters=draws?['全部','中獎','未中獎']:check?[]:['全部','發放','取消','備註'];
    const won=rows.filter(drawWon).length;
    const head=draws?statsRow([['gift','本頁抽獎',num(rows.length),'次'],['award','中獎',num(won),'次']],-1):'';
    function show(value){
     reportChoice=value;
     const list=rows.filter(x=>value==='全部'||(draws?drawWon(x)===(value==='中獎'):String(x.action).includes(value)));
     body.innerHTML=head+(filters.length?'<div class="chips">'+filters.map(k=>`<button data-choice="${k}" aria-pressed="${value===k}">${k}</button>`).join('')+'</div>':'')+
      titleRow(titles[tab],'本頁 '+list.length+' 筆',nxIcons[tab])+cards(list,x=>{
       if(check)return cardHead(x.username,branch(x),'+'+num(x.delta)+' NC','簽到獎勵','nx-positive','check')+facts([['簽到時間',nxTime(x.created_at)],['簽到後餘額',num(x.balance)+' NC']]);
       const head=draws?prizeHead(x,ncDiamond(x)&&x.status==='fulfilled'?'已入帳':prizeNames[x.status]||x.status):cardHead(x.username,branch(x),x.action,'','','');
       const info=draws?[ncDiamond(x)?['領取方式','自動入帳']:['獎品名稱',prizeName(x)],['抽獎時間',nxTime(x.created_at)]]:
        [...(x.face_value!=null?[['獎品名稱',prizeName(x)],...(ncDiamond(x)?[]:[['獎項金額',prizeValue(x)]])]:[]),['操作人員',x.actor],['操作時間',nxTime(x.created_at)]];
       const details=[['紀錄編號',x.id],draws?[diamondAward(x)?'消耗鑽石':'消耗 NC 幣',num(x.cost)]:['操作內容',x.note||'—']];
       if(diamondAward(x)&&(draws||x.method))details.push(['領取方式',prizeDelivery(x)]);
       return '<div class="nx-record-full">'+head+facts(info)+'<details class="nx-more"><summary>查看詳情</summary>'+facts(details)+'</details></div>';
      });
     body.querySelectorAll('[data-choice]').forEach(b=>b.onclick=()=>show(b.dataset.choice));pageButtons(50,result.more);
    }
    show(reportChoice);return;
   }
   if(tab==='nx-ledger'){
    const owners=new Map(data.whitelist.filter(w=>w.platform==='TZ').map(x=>[x.username.toLowerCase(),x]));
    const section=(name,list,task,credit)=>titleRow(name,list.length+' 筆',task?'task':'arrows')+cards(list,x=>timeline(credit?{...owners.get(x.username.toLowerCase()),...x}:x,task,credit));
    body.innerHTML=section('NC 幣異動',line.changes||[])+section('手動發放紀錄',result.credits||[],false,true);
    return;
   }
   const list=line.directory||[];
   const stats=top.querySelector('.nx-stats');
   if(stats)stats.outerHTML=topStats(line);
   else top.insertAdjacentHTML('afterbegin',topStats(line));
   body.innerHTML=titleRow(root()?'旗下會員':'我的旗下會員','共 '+num(line.total)+' 人','people')+cards(list,(x,i)=>
    cardHead(x.username,branch(x),root()?'':num(x.points)+' NC',root()?'':'目前餘額')+
    facts([['暱稱',x.nickname||'—'],['VIP 等級',x.tz_vip_level??'—'],['連續簽到',num(x.streak)+' 天']],'nx-columns')+
    diamondActions(x,lineFilter)+
    `<footer><button class="nx-primary" data-credit="${i}" ${x.active===false?'disabled':''}>${svg('coin')}${x.active===false?'未開通':'發放 NC 幣'}</button><button data-manage="${i}">${svg('tune')}會員管理</button></footer>`);
   pageButtons(25,lineOffset+25<line.total);
   body.querySelectorAll('[data-manage]').forEach(b=>b.onclick=()=>{
    if(!active())return;
    const x=list[b.dataset.manage];
    if(data.whitelist.some(w=>String(w.id)===String(x.id)))openDetails(x.id);
    else toast('會員資料已變更，請重新整理',true);
   });
   body.querySelectorAll('[data-credit]').forEach(b=>b.onclick=async()=>{
    if(!active())return;
    const x=list[b.dataset.credit];b.disabled=true;
    try{
     const r=await api('nexus-claims?'+new URLSearchParams({...lineFilter,balanceOnly:'1',q:x.username}));
     if(!active())return;
     if(r.members.length!==1||String(r.members[0].id)!==String(x.id))throw Error('無法確認會員資格，請重新查詢');
     creditModal({...x,...r.members[0]},async payload=>{
      if(!active())throw Error('請重新選擇會員');
      busy=true;
      try{
       const out=await api('nexus-credit',{...lineFilter,id:String(x.id),...payload});
       line.balance=Number(line.balance)+Number(out.balance)-Number(x.points);
       x.points=out.balance;
       const article=b.closest('article');
       if(root())article.querySelector('[data-nc-balance]').textContent=num(out.balance);
       else article.querySelector('.nx-id div:last-child strong').textContent=num(out.balance)+' NC';
       $('nxTotalBalance').textContent=num(line.balance);
       toast('已發放 '+num(payload.points)+' NC 幣');
      }finally{busy=false}
     });
    }catch(err){if(active())toast(err.message,true)}finally{b.disabled=false}
   });
  }catch(err){if(active()){top.replaceChildren();body.innerHTML=empty(err.message)}}
  finally{if(active()){body.inert=false;body.style.minHeight='';body.removeAttribute('aria-busy')}}
 }
function programOverview(){const ids=allowedPrograms();if(!ids.length)return '';return `<section class="program-overview"><div class="section-heading"><h2>${root()?'所有程式在線':'所屬代理線在線'}</h2><span class="live-indicator">LIVE</span></div><div class="program-cards">${ids.map(id=>{const [name,img]=programs[id];return `<article class="program-card"><div><img src="/admin-brand-v3215/${img}" alt=""><h3>${name}</h3></div><div class="program-numbers"><strong data-program="${id}">${programData?num(programData.applications.find(a=>a.appId===id)?.onlineAccounts):'—'}</strong><span>人在線</span><a href="/admin/online?app=${id}">查看</a></div><div style="display:flex;flex-wrap:wrap;gap:4px 12px;margin:6px 0;font-size:12px;color:#64776b"><span>天眼進入 <b data-source-app="${id}" data-source-key="nexus">${sourceCount(programData,id,'nexus')}</b></span><span>獨立登入 <b data-source-app="${id}" data-source-key="direct">${sourceCount(programData,id,'direct')}</b></span><span data-unknown-app="${id}" ${sourceCount(programData,id,'unknown')==='0'?'hidden':''}>來源未記錄 <b data-source-app="${id}" data-source-key="unknown">${sourceCount(programData,id,'unknown')}</b></span></div>${root()?`<small>小隻名下 <b data-own-program="${id}">${ownPrograms?num(ownPrograms.applications.find(a=>a.appId===id)?.onlineAccounts):'—'}</b> 人在線</small>`:''}</article>`;}).join('')}</div></section>`;}
async function refreshPrograms(){await Promise.allSettled([api('programs').then(json=>{programData=json;document.querySelectorAll('[data-source-app]').forEach(n=>n.textContent=sourceCount(json,n.dataset.sourceApp,n.dataset.sourceKey));document.querySelectorAll('[data-unknown-app]').forEach(n=>n.hidden=sourceCount(json,n.dataset.unknownApp,'unknown')==='0');document.querySelectorAll('[data-program]').forEach(n=>n.textContent=num(json.applications.find(a=>a.appId===n.dataset.program)?.onlineAccounts));}).catch(()=>{document.querySelectorAll('[data-program]').forEach(n=>n.textContent='待同步');}),root()?api('programs?own=1').then(json=>{ownPrograms=json;document.querySelectorAll('[data-own-program]').forEach(n=>n.textContent=num(json.applications.find(a=>a.appId===n.dataset.ownProgram)?.onlineAccounts));}):Promise.resolve()]);}
async function refreshOnline(){if(!data||!can('online')||document.hidden)return;refreshPrograms();const requestedApp=tab==='online'?selectedApp:(allowedPrograms().includes('scarab-heart')?'scarab-heart':allowedPrograms()[0]),requestedOwn=tab==='online'&&ownOnline,requestedAgent=tab==='online'?onlineAgentFilter:null;try{const response=await api('online?app='+encodeURIComponent(requestedApp)+(requestedOwn?'&own=1':'')+(requestedAgent?'&agent='+encodeURIComponent(requestedAgent):''));if(requestedApp!==(tab==='online'?selectedApp:(allowedPrograms().includes('scarab-heart')?'scarab-heart':allowedPrograms()[0]))||requestedOwn!==(tab==='online'&&ownOnline)||requestedAgent!==(tab==='online'?onlineAgentFilter:null))return;onlineData=response;updateAgentCounts();if($('onlineCount'))$('onlineCount').textContent=num(onlineData.online);if(tab==='online')drawOnline();}catch{if($('onlineCount'))$('onlineCount').textContent='待同步';if(tab==='online'&&$('onlineRoster'))$('onlineRoster').innerHTML='<div class="empty-state"><h3>在線資料暫時無法同步</h3><p>稍後會自動更新。</p></div>';}}
function renderOnline(){$('content').innerHTML=pageHeading('online',root()?'查看所有程式在線人數，以及聖甲之心在線會員。':'查看已開放程式的所屬代理線在線會員。')+programOverview()+`<section class="panel online-panel"><div class="panel-title"><h2><i class="dot green"></i> ${`<select id="onlineApp" aria-label="選擇程式">${allowedPrograms().map(id=>`<option value="${id}">${programs[id][0]}</option>`).join('')}</select>`}</h2>${root()?'<div class="scope-switch"><button id="onlineAll">全部會員</button><button id="onlineMine">小隻名下</button></div>':''}<span class="live-indicator">每 10 秒更新</span></div>${onlineAgentFilter?`<div class="roster-filter-label">所屬代理：${e(agentName(onlineAgentFilter))} <button class="text-button" id="clearOnlineAgent">清除篩選</button></div>`:''}<div id="onlineRoster"></div></section>`;$('clearOnlineAgent')?.addEventListener('click',()=>{onlineAgentFilter=null;onlineData=null;renderOnline();});if(!can('online')){$('onlineRoster').innerHTML='<div class="empty-state"><h3>尚未開放查看在線會員</h3><p>請聯繫上層管理員調整權限。</p></div>';return;}if(!allowedPrograms().includes(selectedApp))selectedApp=allowedPrograms()[0];$('onlineApp').value=selectedApp;$('onlineApp').onchange=()=>{selectedApp=$('onlineApp').value;onlineData=null;drawOnline();refreshOnline();};if(root()){$('onlineAll').classList.toggle('active',!ownOnline);$('onlineMine').classList.toggle('active',ownOnline);$('onlineAll').onclick=()=>{ownOnline=false;onlineAgentFilter=null;onlineData=null;renderOnline();};$('onlineMine').onclick=()=>{ownOnline=true;onlineAgentFilter=null;onlineData=null;renderOnline();};}drawOnline();refreshOnline();}
function drawOnline(){
if(!$('onlineRoster'))return;
if(!onlineData){$('onlineRoster').innerHTML='<div class="loading-panel"><span class="spinner"></span><p>同步在線會員…</p></div>';return;}
const users=onlineData.users||[];
const stamp=u=>u.openedAt?new Date(u.openedAt).toLocaleString('zh-TW',{timeZone:'Asia/Taipei',hour12:false,month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'}):'舊連線未記錄';
const owner=u=>[u.office_name,u.agent_name].filter(Boolean).join(' / ')||'待核對';
$('onlineRoster').innerHTML=`<div class="roster-summary"><span><i class="dot green"></i><strong>${num(onlineData.online)}</strong> 位會員在線</span><small>同一平台帳號只計算一位</small></div>${users.length?`<div class="roster-table-wrap"><table class="roster-table"><thead><tr><th>會員帳號</th><th>平台</th><th>辦公室／代理</th><th>登入來源</th><th>開啟時間</th><th>狀態</th></tr></thead><tbody>${users.map(u=>`<tr><td><strong>${e(u.username)}</strong>${copyButton(u.username)}</td><td><span class="roster-platform">${e(u.platform)}</span></td><td>${e(owner(u))}</td><td>${entrySourceLabel(u.entrySource)}</td><td class="roster-time">${e(stamp(u))}</td><td><span class="roster-status"><i></i>在線</span></td></tr>`).join('')}</tbody></table></div><div class="roster-mobile">${users.map(u=>`<article class="roster-mobile-row"><div class="roster-mobile-top"><strong>${e(u.username)}</strong>${copyButton(u.username)}<span class="roster-platform">${e(u.platform)}</span><span class="roster-status"><i></i>在線</span></div><div class="roster-mobile-meta"><span>${e(owner(u))} · ${entrySourceLabel(u.entrySource)}</span><time>開啟 ${e(stamp(u))}</time></div></article>`).join('')}</div>`:'<div class="empty-state"><h3>目前沒有在線會員</h3><p>會員開始使用後會自動出現在這裡。</p></div>'}`;
}
const auditLabels={office_id:'辦公室',agent_id:'推廣代理',note:'備註',enabled:'啟用狀態',expires_at:'授權到期',username:'會員帳號',platform:'平台',name:'名稱',role:'管理層級',parent:'所屬辦公室',permissions:'權限',program_access:'程式權限',nexus_access:'天眼使用權限',program_links:'代理連結',passwordReset:'重設密碼',op:'操作',days:'授權天數',agent_name:'代理名稱',targetAgent:'接收代理',memberCount:'原會員數',movedCount:'移轉會員數'};
function auditValue(key,v){if(v==null)return key==='expires_at'?'永久':'—';if(['office_id','agent_id','parent'].includes(key))return agentName(v);if(typeof v==='boolean')return v?'是':'否';if(key==='permissions')return Object.entries(v).filter(([k,val])=>val).map(([k])=>labels[k]?.[0]||k).join('、')||'無';if(key==='expires_at')return date(v);return typeof v==='object'?JSON.stringify(v):String(v);}
async function renderAudit(){const version=++requestVersion;$('content').innerHTML=pageHeading('audit','查看最近 200 筆會員、代理與權限變更。')+'<section class="panel" id="auditContent"><div class="loading-panel"><span class="spinner"></span><p>讀取操作紀錄…</p></div></section>';try{const r=await api('audit');if(tab!=='audit'||version!==requestVersion)return;$('auditContent').innerHTML=r.rows.map(x=>{const before=x.before_data||{},after=x.after_data||{},keys=[...new Set([...Object.keys(before),...Object.keys(after)])];return `<article class="audit-entry"><div class="audit-marker"></div><div class="audit-main"><div><strong>${e(x.action)}</strong><time>${e(new Date(x.created_at).toLocaleString('zh-TW',{timeZone:'Asia/Taipei'}))}</time></div><p>${e(x.actor)} <span>·</span> ${e(after.username||before.username||after.name||before.name||'資料 #'+x.target)}</p><details><summary>查看變更內容</summary><div class="audit-changes">${keys.filter(k=>auditLabels[k]).map(k=>`<div><span>${e(auditLabels[k])}</span><del>${e(auditValue(k,before[k]))}</del><b>→</b><strong>${e(auditValue(k,after[k]))}</strong></div>`).join('')}</div></details></div></article>`;}).join('')||'<div class="empty-state"><h3>尚無操作紀錄</h3></div>';}catch(err){if(tab==='audit')$('auditContent').innerHTML=`<div class="empty-state"><h3>讀取失敗</h3><p>${e(err.message)}</p></div>`;}}
document.addEventListener('click',event=>{if(!event.target.closest('#changeOwnLinks'))return;
  const own=data?.agents?.find(a=>String(a.id)===String(data.identity?.id));
  if(!own)return toast('代理設定尚未載入，請重新整理後再試',true);
  const shared=own.program_links?.shared||own.program_links?.['scarab-heart']||{};
  const form=$('ownLinksForm');
  form.reset();
  form.elements.support.value=shared.support||'';
  form.elements.register.value=shared.register||'';
  form.elements.threads.value=shared.threads||'';
  form.elements.threadsName.value=shared.threadsName||'';
  errorIn('ownLinksDialog','');
  document.body.classList.remove('menu-open');
  $('menuToggle')?.setAttribute('aria-expanded','false');
  $('ownLinksDialog').showModal();
});
if($('ownLinksForm'))$('ownLinksForm').onsubmit=async ev=>{
  ev.preventDefault();
  const form=ev.target,body=Object.fromEntries(new FormData(form));
  if(!body.support||!body.register)return errorIn('ownLinksDialog','請填寫 LINE 客服及註冊連結');
  if(await run(()=>api('my-links',body),form.querySelector('[type=submit]'),'ownLinksDialog')){
    form.elements.current_password.value='';
    close('ownLinksDialog');
    toast('代理連結與 Threads 設定已更新');
  }
};
document.addEventListener('click',event=>{if(!event.target.closest('#changeOwnUsername'))return;$('ownUsernameForm').reset();errorIn('ownUsernameDialog','');document.body.classList.remove('menu-open');$('menuToggle')?.setAttribute('aria-expanded','false');$('ownUsernameDialog').showModal();});
if($('ownUsernameForm'))$('ownUsernameForm').onsubmit=async ev=>{
 ev.preventDefault();const form=ev.target,b=Object.fromEntries(new FormData(form)),button=form.querySelector('[type=submit]');
 button.disabled=true;
 try{
  const r=await fetch('/api/admin/agent/username',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b),cache:'no-store'});
  let data;try{data=await r.json();}catch{throw Error('伺服器暫時無法回應');}
  if(!r.ok)throw Error(data.error||'帳號修改失敗');
  if(data.unchanged){toast('登入帳號沒有變更');close('ownUsernameDialog');return;}
  toast('登入帳號已更新，請使用新帳號重新登入');
  location.assign('/admin');
 }catch(err){errorIn('ownUsernameDialog',err.message||'帳號修改失敗');}finally{button.disabled=false;}
};
document.addEventListener('click',event=>{if(!event.target.closest('#changeOwnPassword'))return;$('ownPasswordForm').reset();errorIn('ownPasswordDialog','');document.body.classList.remove('menu-open');$('menuToggle').setAttribute('aria-expanded','false');$('ownPasswordDialog').showModal();});
$('ownPasswordForm').onsubmit=async ev=>{ev.preventDefault();const form=ev.target,body=Object.fromEntries(new FormData(form));if(body.new_password!==body.confirm_password)return errorIn('ownPasswordDialog','兩次輸入的新密碼不一致');if(await run(()=>api('password',body),form.querySelector('[type=submit]'),'ownPasswordDialog')){form.reset();close('ownPasswordDialog');toast('密碼已更新，其他舊登入已失效');}};
document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>setTab(b.dataset.tab));document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>{if(!busy)close(b.dataset.close);});document.querySelectorAll('dialog').forEach(d=>{d.addEventListener('cancel',ev=>{if(busy)ev.preventDefault();});d.addEventListener('click',ev=>{if(ev.target===d&&!busy){const r=d.getBoundingClientRect();if(ev.clientX<r.left||ev.clientX>r.right||ev.clientY<r.top||ev.clientY>r.bottom)close(d.id);}});});$('menuToggle').onclick=()=>{const open=document.body.classList.toggle('menu-open');$('menuToggle').setAttribute('aria-expanded',String(open));};$('sidebarScrim').onclick=()=>{document.body.classList.remove('menu-open');$('menuToggle').setAttribute('aria-expanded','false');};
api('data').then(r=>{data=r;setTab(tab);refreshOnline();}).catch(err=>{$('content').innerHTML=`<div class="empty-state error-panel"><h2>暫時無法讀取資料</h2><p>${e(err.message)}</p><button class="primary" onclick="location.reload()">重新載入</button></div>`;});setInterval(refreshOnline,10000);
})();

