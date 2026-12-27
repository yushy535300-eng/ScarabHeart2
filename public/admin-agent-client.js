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
function setTab(next){
 if(busy||!data)return;
 const sub=subPages.find(b=>b.dataset.page===next);
 const group=sub?.dataset.group||next;
 if(next!==tab){lineOffset=0;delete $('content').dataset.nexusTab;}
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
 if($('nexusWorkspace'))$('nexusWorkspace').hidden=!globalPage;
 $('content').hidden=!!globalPage;
 if(globalPage){
  $('content').replaceChildren();
  document.dispatchEvent(new CustomEvent('admin:global',{detail:globalPage}));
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
 let nexusQuery='',nexusStatus='',nexusCreditRequest=null;
 const prizeFilters={open:{status:'',from:'',until:''},closed:{status:'',from:'',until:''}};
 async function showPrizeQueue(version,scope){
  const mode=tab==='nx-prizes'?'open':'closed',filter=prizeFilters[mode],host=$('nexusClaimsBody');
  const names={pending:'待領取',claimed:'待發放',fulfilled:'已發放',cancelled:'已取消',expired:'已過期'};
  const types=mode==='open'?['pending','claimed']:['fulfilled','cancelled','expired'];
  const formatDate=v=>v?new Date(v).toLocaleString('zh-TW',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'Asia/Taipei'}):'—';
  const active=()=>host.isConnected&&requestVersion===version;
  const params=()=>new URLSearchParams({...scope,...filter,q:nexusQuery,queue:mode,offset:lineOffset});
  const query=()=>api('nexus-claims?'+params());
  host.innerHTML='<section class="prize-desk"><div class="prize-bar"><div class="chips"></div></div><div class="prize-tally" aria-live="polite"></div><div class="prize-list"></div><div class="prize-pages"></div></section>';
  const list=host.querySelector('.prize-list'),chips=host.querySelector('.chips'),tally=host.querySelector('.prize-tally'),pages=host.querySelector('.prize-pages');
  let sequence=0,items=new Map(),editing=null;
  function button(label,action){return '<button type="button" data-act="'+action+'">'+label+'</button>'}
  function row(c){
   const primary=c.status==='pending'?button('確認領取','claim'):c.status==='claimed'?button('確認發放','fulfill'):'';
   return '<div class="prize-identity"><button class="who" data-act="detail">'+e(c.username)+'</button><small>'+e(c.office_name||'未分配')+' ／ '+e(c.agent_name||'直屬')+'</small></div><div class="prize-value"><strong>NT$ '+num(c.face_value)+'</strong><small>'+e(c.prize_name)+'</small></div><div><span class="case-state s-'+e(c.status)+'">'+e(names[c.status])+'</span><small>'+e(formatDate(c.created_at))+'</small></div><div class="case-mark">'+button(e(c.admin_status_text||'加標記')+' ✎','label')+'</div><div class="case-actions">'+primary+'<details><summary aria-label="更多操作">更多操作 ▾</summary><div>'+button('查看詳情','detail')+button('新增備註','note')+(primary?button('取消獎項','cancel'):'')+'</div></details></div>';
  }
  function paint(data){
   items=new Map(data.items.map(c=>[String(c.id),c]));
   for(const old of [...list.children])if(!items.has(old.dataset.id))old.remove();
   let previous=null;
   for(const [id,c] of items){
    let el=[...list.children].find(n=>n.dataset.id===id);
    if(!el){el=document.createElement('article');el.className='case-row';el.dataset.id=id}
    if(el.previousElementSibling!==previous||!el.isConnected)list.insertBefore(el,previous?previous.nextElementSibling:list.firstChild);
    const signature=JSON.stringify(c);
    if(el.dataset.signature!==signature&&editing!==id){el.innerHTML=row(c);el.dataset.signature=signature}
    previous=el;
   }
   if(!items.size)list.innerHTML='<div class="queue-empty">'+(mode==='open'?'目前沒有符合條件的待處理獎金':'目前沒有符合條件的歷史紀錄')+'</div>';
   chips.innerHTML=['',...types].map(s=>'<button type="button" data-status="'+s+'" aria-pressed="'+(filter.status===s)+'">'+(names[s]||'全部')+' <b>'+num(s?data.counts[s]:types.reduce((sum,k)=>sum+Number(data.counts[k]||0),0))+'</b></button>').join('');
   tally.innerHTML='<article><small>獎金合計</small><strong>NT$ '+num(data.amount)+'</strong></article><article><small>案件數量</small><strong>'+num(data.total)+'</strong></article>';
   pages.innerHTML=Number(data.total)>50?button('上一頁','prev')+'<span>第 '+(1+lineOffset/50)+' 頁</span>'+button('下一頁','next'):'';
   if(pages.firstChild){pages.firstChild.disabled=!lineOffset;pages.lastChild.disabled=lineOffset+50>=Number(data.total)}
  }
  async function sync(){
   const seq=++sequence;
   try{let result=await query();if(!active()||seq!==sequence)return;
    if(!result.items.length&&lineOffset&&Number(result.total)<=lineOffset){lineOffset=Math.max(0,Math.floor((Number(result.total)-1)/50)*50);return sync()}
    paint(result);
   }catch(err){if(active()){toast(err.message,true);tally.textContent='資料讀取失敗，可按刷新重試'}}
  }
  const refresh=$('refreshData');refresh.onclick=()=>{if(busy)return;if(editing){toast('請先儲存或關閉編輯');return}sync()};refresh.textContent='↻ 刷新';
  function switchFilter(){editing=null;lineOffset=0;sync()}
  chips.onclick=ev=>{const b=ev.target.closest('[data-status]');if(b&&!busy){filter.status=b.dataset.status;switchFilter()}};
  for(const input of host.querySelectorAll('[type=date]')){input.value=filter[input.dataset.key];input.onchange=()=>{if(busy)return;filter[input.dataset.key]=input.value;switchFilter()}}
  pages.onclick=ev=>{const b=ev.target.closest('[data-act]');if(b&&!busy){lineOffset+=b.dataset.act==='prev'?-50:50;editing=null;sync()}};
  async function detail(id){
   const request=params();request.set('draw',id);
   const c=await api('nexus-claims?'+request);if(!active())return;
   const dlg=document.createElement('dialog');dlg.className='prize-detail';
   dlg.innerHTML='<form method="dialog"><button aria-label="關閉">關閉</button></form><small>獎金明細　#'+e(c.id)+'</small><h2>'+e(c.username)+'</h2><strong>NT$ '+num(c.face_value)+'</strong><p>'+e(c.prize_name)+' · '+e(names[c.status])+'</p><dl>'+[['辦公室／代理',[c.office_name,c.agent_name].filter(Boolean).join(' ／ ')],['中獎',formatDate(c.created_at)],['領取',formatDate(c.claimed_at)],['發放',formatDate(c.fulfilled_at)],['取消原因',c.cancel_reason],['處理標記',c.admin_status_text]].filter(x=>x[1]).map(([k,v])=>'<dt>'+k+'</dt><dd>'+e(v)+'</dd>').join('')+'</dl><h3>操作歷程</h3>'+(c.history||[]).map(h=>'<p><b>'+e(h.action)+'</b><br>'+e(h.note||'')+'<small>'+e(h.actor)+' · '+e(formatDate(h.at))+'</small></p>').join('');
   document.body.append(dlg);dlg.onclose=()=>dlg.remove();dlg.showModal();
  }
  list.onclick=async ev=>{
   const b=ev.target.closest('[data-act]'),el=b?.closest('[data-id]');if(!el||busy)return;
   const id=el.dataset.id,c=items.get(id),action=b.dataset.act;if(!c)return;
   if(action==='detail'){try{await detail(id)}catch(err){toast(err.message,true)}return}
   if(editing&&editing!==id){toast('請先儲存或關閉目前的編輯');return}
   if(action==='dismiss'){editing=null;el.innerHTML=row(c);return}
   if(action==='save'){
    const form=el.querySelector('.case-editor'),kind=form.dataset.kind,input=form.querySelector('input'),reason=input.value.trim();
    if(kind!=='label'&&!reason){input.focus();return}
    busy=true;b.disabled=true;
    try{const out=await api('nexus-claim-action',{...scope,id,action:kind,reason,previous:c.admin_status_text||''});
     if(!active())return;
     editing=null;c.status=out.status;if(kind==='label')c.admin_status_text=out.admin_status_text;
     if(!types.includes(c.status)||(filter.status&&filter.status!==c.status)){el.remove();items.delete(id)}else{el.innerHTML=row(c);el.dataset.signature=JSON.stringify(c)}
     toast('已儲存');if(['claim','fulfill','cancel'].includes(kind))await sync();
    }catch(err){toast(err.message,true);input.focus()}finally{busy=false;b.disabled=false}
    return;
   }
   if(action==='fulfill'){
    el.querySelector('details')?.removeAttribute('open');
    const dlg=document.createElement('dialog');dlg.className='prize-confirm';
    dlg.innerHTML='<h2>確認獎金發放</h2><p>請確認此筆獎金已實際發放</p><div class="confirm-info"><span>會員帳號</span><b>'+e(c.username)+'</b><span>獎項</span><b>'+e(c.prize_name)+'</b></div><strong>NT$ '+num(c.face_value)+'</strong><p class="confirm-error" role="alert" hidden></p><div class="confirm-actions"><button type="button" data-cancel>取消</button><button type="button" data-confirm>確認已發放</button></div>';
    const yes=dlg.querySelector('[data-confirm]'),no=dlg.querySelector('[data-cancel]'),error=dlg.querySelector('.confirm-error');
    editing=id;document.body.append(dlg);
    dlg.onclose=()=>{editing=null;dlg.remove()};
    dlg.oncancel=event=>{if(busy)event.preventDefault()};
    no.onclick=()=>{if(!busy)dlg.close()};
    yes.onclick=async()=>{if(busy)return;busy=true;yes.disabled=no.disabled=true;yes.textContent='處理中…';error.hidden=true;
     try{const out=await api('nexus-claim-action',{...scope,id,action:'fulfill',reason:''});editing=null;dlg.close();if(active()){c.status=out.status;if(!types.includes(c.status)||(filter.status&&filter.status!==c.status)){el.remove();items.delete(id)}else{el.innerHTML=row(c);el.dataset.signature=JSON.stringify(c)}toast('已確認發放');await sync()}}
     catch(err){error.textContent=err.message;error.hidden=false}
     finally{busy=false;yes.disabled=no.disabled=false;yes.textContent='確認已發放'}
    };dlg.showModal();no.focus();return;
   }
   const labels={claim:'確認會員已領取',fulfill:'確認獎金已實際發放',cancel:'確定取消這筆獎項？',note:'新增處理備註',label:'編輯處理標記'};
   if(!labels[action])return;
   editing=id;el.querySelector('details')?.removeAttribute('open');el.querySelector('.case-editor')?.remove();
   const editor=document.createElement('div');editor.className='case-editor';editor.dataset.kind=action;
   editor.innerHTML='<label>'+labels[action]+'<input maxlength="200" aria-label="'+labels[action]+'" placeholder="'+(action==='label'?'自由輸入，留白清除':'輸入處理原因')+'"></label>'+button(action==='fulfill'?'確認已發放':action==='cancel'?'確認取消獎項':'儲存','save')+button('關閉','dismiss');
   el.append(editor);const input=editor.querySelector('input');input.value=action==='label'?c.admin_status_text||'':'';input.focus({preventScroll:true});
   input.onkeydown=event=>{if(!event.isComposing&&['Escape','Enter'].includes(event.key)){event.preventDefault();editor.querySelector('[data-act="'+(event.key==='Enter'?'save':'dismiss')+'"]').click()}};
  };
  await sync();
 }

 const isLinePage=()=>tab==='nexus-claims'||tab.startsWith('nx-');
 async function renderNexusClaims(){
  const version=++requestVersion;
  const lineFilter={office:lineOffice,agent:lineAgent};
  const lineParams=new URLSearchParams({...lineFilter,offset:lineOffset}).toString();
  const selectLine=(id,title,list,value)=>'<label class="field" style="flex:1;min-width:140px"><span>'+title+'</span><select id="'+id+'"><option value="">全部'+title+'</option>'+list.map(x=>'<option value="'+e(x.id)+'" '+(String(x.id)===value?'selected':'')+'>'+e(x.name)+'</option>').join('')+'</select></label>';
  const lineControls=(root()?selectLine('nxOffice','辦公室',offices(),lineOffice):'<strong>'+e(data.identity.name)+'</strong>')+
   (agentRole()?'':selectLine('nxAgent','代理',agents().filter(x=>!lineOffice||String(x.parent_id)===lineOffice),lineAgent));
  const existingShell=$('content').dataset.nexusTab===tab&&$('lineSearch');
  $('content').dataset.nexusTab=tab;
  if(!existingShell)$('content').innerHTML=pageHeading(tab,tab==='nx-prizes'?'已發放與已取消案件可在歷史紀錄查詢。':'沿用聖甲之心的會員歸屬。可輸入完整 TZ 帳號查詢。')+
   `<style>
#nexusClaimsBody .panel{min-width:0}
#nexusClaimsBody .nx-overview,#nexusClaimsBody .nx-metric-group{display:grid;gap:10px;min-width:0}
#nexusClaimsBody .nx-overview{grid-template-columns:repeat(3,minmax(0,1fr));margin:12px 0}
#nexusClaimsBody .nx-metric-group{grid-template-columns:repeat(2,minmax(0,1fr));background:#fff;border:1px solid #e5ebe3;border-radius:14px;padding:12px}
#nexusClaimsBody .nx-metric{display:flex;align-items:center;gap:10px;min-width:0;color:#203d31;padding:8px}
#nexusClaimsBody .nx-overview .nx-metric{background:#fff;border:1px solid #e5ebe3;border-radius:12px;flex-direction:column;align-items:flex-start;padding:12px;gap:6px}
#nexusClaimsBody .nx-overview .nx-metric:last-child{background:#203d31;color:white}
#nexusClaimsBody .nx-icon{display:grid;place-items:center;background:#e8eee7;color:#426052;border-radius:9px;width:34px;height:34px;flex:none;font-size:19px}
#nexusClaimsBody .nx-metric>div{min-width:0}
#nexusClaimsBody .nx-metric small{display:block;font-size:12px;opacity:.8;line-height:1.4}
#nexusClaimsBody .nx-metric strong{display:block;font-size:clamp(16px,2.4vw,24px);font-variant-numeric:tabular-nums;overflow-wrap:anywhere;line-height:1.35}
#nexusClaimsBody .nx-pending{color:#a07835}
#nexusClaimsBody .nx-group-title{font-size:16px;color:#203d31;margin:16px 0 8px}
@media(max-width:420px){#nexusClaimsBody .nx-metric-group{gap:4px;padding:8px}#nexusClaimsBody .nx-metric{gap:6px;padding:5px}#nexusClaimsBody .nx-icon{width:27px;height:27px;font-size:16px}#nexusClaimsBody .nx-overview .nx-metric{padding:8px}#nexusClaimsBody .nx-metric strong{font-size:16px}}

#nexusClaimsBody td{overflow-wrap:anywhere}
#nexusClaimsBody [data-nexus-action]{min-height:40px;padding:6px 10px}
#nexusClaimsBody [data-nexus-action=cancel]{color:#c23748}
@media(max-width:880px){
 #nexusClaimsBody :is(table,tbody,tr,td,.table-wrap){display:block;width:100%;min-width:0;box-sizing:border-box}
 #nexusClaimsBody thead{display:none}
 #nexusClaimsBody tr{border:1px solid #8595ab40;border-radius:14px;padding:10px;margin:12px 0}
 #nexusClaimsBody td{position:relative;padding:8px 0 8px 84px;white-space:normal!important;text-align:right;border:0}
 #nexusClaimsBody td:before{content:attr(data-field);position:absolute;left:0;top:8px;font-size:13px;opacity:.76}
 #nexusClaimsBody td[data-field="操作"]{border-top:1px solid #8595ab40;padding:8px 0 0;display:flex;flex-wrap:wrap;justify-content:flex-end}
 #nexusClaimsBody td[data-field="操作"]:before{display:none}
 #nexusClaimsBody [data-nexus-action]{min-height:44px}
 #nexusClaimsBody .stats-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}
 #nexusClaimsBody .stat-card{padding:10px;min-width:0}
}
@media(max-width:560px){#nexusCredit>*{flex-basis:100%!important}#nexusCredit input,#lineSearch input{font-size:16px}}
</style>`+'<section class="panel" style="padding:16px"><form id="lineSearch" style="display:flex;gap:8px;flex-wrap:wrap;align-items:end">'+lineControls+'<label class="field" style="flex:1;min-width:160px"><span>會員帳號</span><input name="q" maxlength="128" placeholder="輸入完整會員帳號" value="'+e(nexusQuery)+'"></label><button class="primary" type="submit">搜尋</button><button class="text-button" type="button" id="nexusClear">清除</button></form></section><div id="nexusClaimsBody">讀取中…</div>';
  if(existingShell){
   const office=$('nxOffice'),agent=$('nxAgent'),query=$('lineSearch').elements.q;
   if(office)office.value=lineOffice;
   if(agent){
    const options=agents().filter(x=>!lineOffice||String(x.parent_id)===lineOffice);
    agent.innerHTML='<option value="">全部代理</option>'+options.map(x=>'<option value="'+e(x.id)+'">'+e(x.name)+'</option>').join('');
    agent.value=lineAgent;
   }
   if(document.activeElement!==query)query.value=nexusQuery;
  }
  $('refreshData').textContent='↻ 刷新';
  $('refreshData').onclick=async()=>{
   if(busy)return;
   const previous=$('nexusCredit'),values=previous?new FormData(previous):null,position=window.scrollY;
   await renderNexusClaims();
   if($('nexusCredit')&&values&&values.get('id')===$('nexusCredit').elements.id.value){
    for(const key of ['points','reason'])$('nexusCredit').elements[key].value=values.get(key)||'';
   }
   if(isLinePage())window.scrollTo({top:position,behavior:'instant'});
  };
  const switchLine=(office,agent)=>{if(busy)return;lineOffice=office;lineAgent=agent;lineOffset=0;renderNexusClaims();};
  if($('nxOffice'))$('nxOffice').onchange=ev=>switchLine(ev.target.value,'');
  if($('nxAgent'))$('nxAgent').onchange=ev=>switchLine(lineOffice,ev.target.value);
  $('lineSearch').onsubmit=ev=>{ev.preventDefault();lineOffset=0;nexusQuery=String(new FormData(ev.target).get('q')||'').trim();renderNexusClaims();bindRefresh();};
  $('nexusClear').onclick=()=>{lineOffset=0;nexusQuery='';renderNexusClaims();bindRefresh();};
  try{
   if(tab==='nx-prizes'||tab==='nx-closed'){await showPrizeQueue(version,lineFilter);return}
   const report=['nx-summary','nx-lines','nx-check','nx-draws','nx-history'].includes(tab)?tab.slice(3):'';
   const result=await api('nexus-claims?report='+report+'&'+lineParams+'&q='+encodeURIComponent(nexusQuery));if(!isLinePage()||requestVersion!==version)return;
   const target=result.members?.length===1?result.members[0]:null;
   const label={pending:'待領取',claimed:'待發放',fulfilled:'已發放',expired:'已過期',cancelled:'已取消'};
   const dt=v=>v?e(new Date(v).toLocaleString('zh-TW',{timeZone:'Asia/Taipei'})):'—';
   const table=(heads,rows,empty)=>rows.length?'<div class="table-wrap" style="overflow-x:auto"><table class="member-table"><thead><tr>'+heads.map(h=>'<th>'+h+'</th>').join('')+'</tr></thead><tbody>'+rows.map(row=>{let i=0;return row.replace(/<td(?=[ >])/g,()=>'<td data-field="'+e(heads[i++])+'"')}).join('')+'</tbody></table></div>':'<div class="empty-state">'+empty+'</div>';
   const section=(title,body)=>'<section class="panel" style="margin-top:14px;padding:16px"><div class="section-heading"><h2>'+title+'</h2></div>'+body+'</section>';
   const line=result.line;
   const path=x=>'<td>'+e(x.office_name||'未分配')+' ／ '+e(x.agent_name||'直屬')+'</td>';
   if(report){
    const body=$('nexusClaimsBody');
    if(report==='summary'){
     const x=result.rows[0]||{};
     const metric=([key,name,icon])=>'<div class="nx-metric"><span class="nx-icon" aria-hidden="true">'+icon+'</span><div><small>'+name+'</small><strong class="'+(key==='pending'?'nx-pending':'')+'">'+(['pending','paid'].includes(key)?'NT$ ':'')+(x[key]==null?'—':num(x[key]))+'</strong></div></div>';
     const group=(title,fields)=>'<h2 class="nx-group-title">'+title+'</h2><section class="nx-metric-group">'+fields.map(metric).join('')+'</section>';
     body.innerHTML='<div class="nx-overview">'+[['total','TZ 白名單','♙'],['registered','天眼會員','◎'],['balance','NC 總餘額','◉']].map(metric).join('')+'</div>'+
      group('會員活躍統計',[['logins','今日登入','↪'],['signed','今日簽到','✓'],['daily','今日任務領取','▤'],['weekly','本週任務領取','▦']])+
      group('NC 幣統計',[['issued','累計入帳','↙'],['spent','累計支出','↗']])+
      group('抽獎與獎金統計',[['draws','抽獎次數','◇'],['wins','中獎次數','☆'],['pending','待發放金額','◷'],['paid','已發放金額','✓']]);
     return;
    }
    const formats={
     lines:[['白名單','天眼會員','NC 餘額'],x=>[num(x.total),num(x.registered),num(x.balance)]],
     check:[['會員','簽到時間','獎勵','簽到後餘額'],x=>[e(x.username),dt(x.created_at),num(x.delta),num(x.balance)]],
     draws:[['會員','編號','時間','獎項','金額','消耗 NC','狀態'],x=>[e(x.username),e(x.id),dt(x.created_at),e(x.prize_name),num(x.face_value),num(x.cost),e(label[x.status]||'未中獎')]],
     history:[['會員','編號','時間','操作人','動作','內容'],x=>[e(x.username),e(x.id),dt(x.created_at),e(x.actor),e(x.action),e(x.note||'—')]]
    };
    const [heads,fields]=formats[report];
    body.innerHTML=section(titles[tab],'<div class="nx-record-list">'+(result.rows.map(x=>'<article class="nx-record"><header>'+e(x.office_name||'未分配')+' ／ '+e(x.agent_name||'直屬')+'</header><dl>'+fields(x).map((v,i)=>'<div><dt>'+heads[i]+'</dt><dd>'+v+'</dd></div>').join('')+'</dl></article>').join('')||'<p>此範圍沒有紀錄</p>')+'</div>'+
     '<button class="text-button" id="lineBack" '+(lineOffset?'':'disabled')+'>上一頁</button> 第 '+(lineOffset/50+1)+' 頁 <button class="text-button" id="lineMore" '+(result.more?'':'disabled')+'>下一頁</button>');
    $('lineBack').onclick=()=>{lineOffset=Math.max(0,lineOffset-50);renderNexusClaims();};
    $('lineMore').onclick=()=>{lineOffset+=50;renderNexusClaims();};
    return;
   }
   const owners=new Map(data.whitelist.filter(w=>String(w.platform).toUpperCase()==='TZ').map(w=>[String(w.username).toLowerCase(),w]));
   const ownerCell=x=>path(owners.get(String(x.username).toLowerCase())||{});
   const directory='<div class="nx-member-list">'+(line.directory||[]).map(x=>'<article class="nx-member"><header><div><strong>'+e(x.username)+'</strong><small>'+e(x.office_name||'未分配')+' ／ '+e(x.agent_name||'直屬')+'</small></div><div><small>NC 餘額</small><strong data-field="NC 餘額">'+num(x.points)+'</strong></div></header><div class="nx-member-meta"><span>暱稱 <b>'+e(x.nickname||'—')+'</b></span><span>VIP <b>'+e(x.tz_vip_level??'—')+'</b></span><span>連續簽到 <b>'+num(x.streak||0)+' 天</b></span></div><footer><button type="button" class="primary" data-credit-account="'+e(x.username)+'">發放 NC 幣</button><button type="button" class="text-button" data-account="'+e(x.username)+'">會員管理</button></footer></article>').join('')+'</div>';

   const pages='<div style="display:flex;justify-content:space-between;align-items:center"><button class="text-button" id="nxPrev" '+(lineOffset?'':'disabled')+'>上一頁</button><span>第 '+(lineOffset/25+1)+' 頁</span><button class="text-button" id="nxNext" '+(lineOffset+25>=line.total?'disabled':'')+'>下一頁</button></div>';
   $('nexusClaimsBody').innerHTML=
    section('旗下會員','<div class="nx-overview">'+[['TZ 白名單',line.total],['天眼會員',line.registered],['NC 總餘額',line.balance]].map(([k,v],i)=>'<article class="nx-metric"><small>'+k+'</small><strong '+(i===2?'id="nxTotalBalance"':'')+'>'+num(v)+'</strong></article>').join('')+'</div>'+directory+pages)+
    section('NC 幣發放',!target?'<p class="helper">'+(nexusQuery?'查無唯一有效會員，請確認帳號及權限。':'請先搜尋會員帳號。')+'</p>':'<form id="nexusCredit" style="display:flex;gap:12px;flex-wrap:wrap;align-items:end"><div style="flex:2;min-width:150px;overflow-wrap:anywhere"><input type="hidden" name="id" value="'+e(target.id)+'"><strong>'+e(target.username)+'</strong><br>目前餘額 <b id="ncBalance">'+num(target.points)+' NC</b></div><label class="field" style="flex:1;min-width:100px"><span>數量</span><input name="points" type="number" min="1" max="100000" step="1" required></label><label class="field" style="flex:2;min-width:150px"><span>發放原因</span><input name="reason" maxlength="80" required></label><button class="primary" type="submit">發放 NC 幣</button></form><p class="helper">派發後立即更新餘額。</p>')+
    section('NC 幣手動發放紀錄',table(['辦公室 ／ 代理','會員','發放數量','發放後餘額','原因','處理人','發放時間'],result.credits.map(c=>'<tr>'+ownerCell(c)+'<td>'+e(c.username)+'</td><td>+'+num(c.delta)+'</td><td>'+num(c.balance)+'</td><td>'+e(c.kind)+'</td><td>'+e(c.actor||'—')+'</td><td>'+dt(c.created_at)+'</td></tr>'),'目前沒有發放紀錄'));
   $('nexusClaimsBody').insertAdjacentHTML('beforeend',
    section('任務領取 · 最近 100 筆',table(['辦公室 ／ 代理','會員','任務','門檻','NC','時間'],(line.tasks||[]).map(x=>'<tr>'+path(x)+'<td>'+e(x.username)+'</td><td>'+(x.period_kind==='week'?'本週':'每日')+'</td><td>'+num(x.threshold)+'</td><td>'+num(x.nc)+'</td><td>'+dt(x.observed_at)+'</td></tr>'),'尚無任務領取紀錄'))+
    section('NC 異動 · 最近 100 筆',table(['辦公室 ／ 代理','會員','類別','異動','餘額','時間'],(line.changes||[]).map(x=>'<tr>'+path(x)+'<td>'+e(x.username)+'</td><td>'+e(x.kind)+'</td><td>'+num(x.delta)+'</td><td>'+num(x.balance)+'</td><td>'+dt(x.created_at)+'</td></tr>'),'尚無異動')));
   const sections=$('nexusClaimsBody').children;
   const views=['nexus-claims','nexus-claims','nx-ledger','nx-tasks','nx-ledger'];
   Array.from(sections).forEach((panel,i)=>{panel.hidden=views[i]!==tab;});
   $('nxPrev').onclick=()=>{lineOffset=Math.max(0,lineOffset-25);renderNexusClaims();};
   $('nxNext').onclick=()=>{lineOffset+=25;renderNexusClaims();};
   document.querySelectorAll('#nexusClaimsBody [data-credit-account]').forEach(b=>b.onclick=async()=>{nexusQuery=b.dataset.creditAccount;lineOffset=0;await renderNexusClaims();$('nexusCredit')?.scrollIntoView({block:'center'});$('nexusCredit')?.elements.points.focus();});
   document.querySelectorAll('#nexusClaimsBody [data-account]').forEach(b=>b.onclick=()=>{nexusQuery=b.dataset.account;lineOffset=0;renderNexusClaims();});
   if(target&&tab==='nexus-claims')$('nexusCredit').onsubmit=async ev=>{
    ev.preventDefault();if(busy)return;const form=ev.target,b=Object.fromEntries(new FormData(form)),member=result.members.find(m=>String(m.id)===b.id),points=Number(b.points),reason=b.reason.trim();
    if(!member||!Number.isInteger(points)||points<1||points>100000||!reason)return toast('請確認發放資料',true);
    if(!confirm('確認發放 '+num(points)+' NC 幣給 '+member.username+'？'))return;
    const signature=JSON.stringify([b.id,points,reason]);
    if(!nexusCreditRequest||nexusCreditRequest.signature!==signature)nexusCreditRequest={signature,id:crypto.randomUUID()};
    const submit=form.querySelector('button[type=submit]');
    busy=true;submit.disabled=true;
    try{
     const response=await api('nexus-credit',{...lineFilter,id:b.id,username:member.username,points,reason,requestId:nexusCreditRequest.id});
     nexusCreditRequest=null;form.reset();$('ncBalance').textContent=num(response.balance)+' NC';
     const memberButton=Array.from(document.querySelectorAll('[data-account]')).find(btn=>btn.dataset.account===member.username);
     const cell=memberButton?.closest('.nx-member')?.querySelector('[data-field="NC 餘額"]');
     if(cell)cell.textContent=num(response.balance);
     const summary=$('nxTotalBalance');
     if(summary){line.balance=Number(line.balance)+Number(response.balance)-Number(member.points);summary.textContent=num(line.balance)}
     member.points=response.balance;toast('已派發 '+num(points)+' NC 幣');
    }catch(err){toast(err.message,true)}finally{busy=false;submit.disabled=false}
   };
  }catch(err){if(isLinePage()&&requestVersion===version)$('nexusClaimsBody').textContent=err.message;}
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

