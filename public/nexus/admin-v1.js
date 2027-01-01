(()=>{
'use strict';
const root=document.getElementById('nexusWorkspace')||document;const $=s=>root.querySelector(s);const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));const val=s=>$(s).value;const num=s=>Number(val(s));
let busy=false,creditRequest=null,profileConfig=null,profileNames=[],claims=[],claimFilter='pending';
const claimStatus={pending:'待會員領取',claimed:'待發放',fulfilled:'已發放',expired:'已過期',cancelled:'已取消',not_won:'未中獎'};
function claimTime(v){return v?esc(new Date(v).toLocaleString('zh-TW',{timeZone:'Asia/Taipei'})):'—'}
const prizeIds=['seth1','seth2','seth3','seth4','seth5','none','diamond1'];
const ncDiamond=c=>(c.art==='diamond1'||c.prize_id==='diamond1')&&Number(c.face_value)===0;
function loadProfiles(x){
 profileConfig=x.weights;
 for(const weights of Object.values(profileConfig.profiles))if(weights.length===6)weights.push(0);
 profileNames=prizeIds.map(k=>x.catalog.find(p=>p.id===k)?.name||(k==='diamond1'?'1 顆鑽石':k));
 $('#editProfile').value=x.weights.active;
 $('#activeProfile').value=x.weights.active;
 showProfile();
}
function renderClaims(){
 const list=claims.filter(c=>claimFilter==='all'||(claimFilter==='pending'?['pending','claimed'].includes(c.status):c.status===claimFilter));
 $('#claims').innerHTML=list.length?list.map(c=>{
  const gem=ncDiamond(c),actual=gem&&c.status==='fulfilled'?'已入帳':claimStatus[c.status]||c.status;
  const amount=gem?'1 顆鑽石':Number(c.face_value).toLocaleString('zh-TW')+' 元';
  const actions=!gem&&['pending','claimed'].includes(c.status)?
   '<button data-fulfill="'+esc(c.id)+'">已發放</button> <button data-cancel="'+esc(c.id)+'">取消</button>':'—';
  return '<tr><td>'+esc(c.username)+'</td><td>'+esc(c.prize_name)+'</td><td>'+amount+'</td><td>抽獎 '+esc(c.cost)+' NC幣</td><td>'+claimTime(c.created_at)+'</td><td>'+claimTime(c.expires_at)+'</td><td>'+
   esc(c.admin_status_text||actual)+' <button type="button" data-edit-status="'+esc(c.id)+'" title="編輯狀態文字" aria-label="編輯狀態文字" style="padding:3px 6px;min-height:0">✎</button>'+
   (c.admin_status_text?'<small style="display:block">實際：'+esc(actual)+'</small>':'')+'</td><td>'+actions+'</td></tr>';
 }).join(''):'<tr><td colspan="8">目前沒有此類紀錄</td></tr>';
}

function prizeIcon(id){if(id==='diamond1')return '<span aria-hidden="true" style="display:inline-block;vertical-align:middle;width:48px;text-align:center;margin-right:10px;font-size:26px">💎</span>';const i=prizeIds.indexOf(id);if(i<0)return '';return '<span aria-hidden="true" style="display:inline-block;vertical-align:middle;width:48px;height:48px;margin-right:10px;border-radius:8px;background-image:url(https://verification-service-200w.onrender.com/nexus/assets/reward-icons.webp);background-size:300% 200%;background-position:'+((i%3)*50)+'% '+(i<3?0:100)+'%"></span>'}

function renderCatalog(catalog){
 const ordered=catalog.slice().sort((a,b)=>prizeIds.indexOf(a.id)-prizeIds.indexOf(b.id));
 $('#catalog').innerHTML=ordered.map(p=>p.id==='diamond1'?
  '<tr data-id="diamond1"><td>'+prizeIcon(p.id)+esc(p.name)+'</td><td class="prize-name"><strong>1 顆鑽石</strong></td><td>不限名額</td><td colspan="2">由權重控制</td></tr>':
  '<tr data-id="'+esc(p.id)+'"><td>'+prizeIcon(p.id)+'<input class="name" value="'+esc(p.name)+'" maxlength="80"></td><td class="prize-name"><strong>'+Number(p.face_value).toLocaleString('zh-TW')+' 元</strong></td><td><input class="stock" type="number" min="0" max="100000" value="'+p.stock+'" '+(p.id==='none'?'disabled':'')+'></td><td><input class="enabled" type="checkbox" '+(p.enabled?'checked':'')+'></td><td><button data-save="'+esc(p.id)+'">儲存</button></td></tr>').join('');
}
// Keep the editable values in their original units. Sum hundredths only.
const weightUnits=n=>Math.round(n*100);
const validWeight=n=>Number.isFinite(n)&&n>=0&&n<=1000000&&weightUnits(n)/100===n;
const weightError='請填寫 0 到 1,000,000 的權重，最多兩位小數。';
function captureProfile(){
 const inputs=[...$('#profileRows').querySelectorAll('.weightInput')];
 const values=inputs.map(i=>i.valueAsNumber);
 profileConfig.profiles[val('#editProfile')]=values;
 const valid=values.every(validWeight);
 const total=valid?values.reduce((sum,n)=>sum+weightUnits(n),0):0;
 $('#profileWeight').textContent=valid?total/100:'—';
 $('#profileSum').textContent=!valid?'—':total?'100%':'0%';
 $('#profileRows').querySelectorAll('.pct').forEach((d,i)=>{
  const pct=total?weightUnits(values[i])*100/total:0;
  inputs[i].setCustomValidity(validWeight(values[i])?'':weightError);
  d.querySelector('span').textContent=total?(pct>0&&pct<.005?'<0.01':pct<100&&pct>=99.995?'>99.99':pct.toFixed(2))+'%':'—';
  d.querySelector('i').style.width=pct+'%';
 });
}
function showProfile(){
 const a=profileConfig.profiles[val('#editProfile')];
 $('#profileRows').innerHTML=a.map((w,i)=>'<tr><td>'+prizeIcon(prizeIds[i])+esc(profileNames[i])+'</td><td><input type="number" step="0.01" inputmode="decimal" required class="weightInput" aria-label="'+esc(profileNames[i])+' 權重" min="0" max="1000000" value="'+(Number.isFinite(w)?w:'')+'"></td><td><div class="pct"><span></span><div class="pct-bar"><i></i></div></div></td></tr>').join('');
 captureProfile();
}
function saveProfile(){
 captureProfile();
 const invalid=Object.keys(profileConfig.profiles).find(key=>!profileConfig.profiles[key].every(validWeight));
 if(invalid){
  $('#editProfile').value=invalid;
  showProfile();
  $('#profileRows').querySelector(':invalid')?.reportValidity();
  return;
 }
 profileConfig.active=val('#activeProfile');
 action(()=>api('weights',profileConfig));
}

async function api(path,body){const res=await fetch('/api/nexus/admin/'+path,{credentials:'same-origin',cache:'no-store',method:body===undefined?'GET':'POST',headers:body===undefined?{}:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const x=await res.json().catch(()=>({}));if(!res.ok)throw new Error(res.status===403||res.status===401?'僅總管理員可操作，請先登入後台':({close_raffle_before_edit:'請先暫停抽獎，再修改機率或名額。',invalid_weight_profile:'每組方案至少要有一個中獎項目的權重大於 0。',insufficient_points:'餘額不足，無法扣除超過現有 NC 幣的數量',points_overflow:'調整後餘額超過上限',invalid_credit:'請輸入有效的 NC 幣調整數量及原因',credit_request_mismatch:'請求內容已變更，請重新操作'})[x.error]||x.error||'資料載入失敗');return x}
function tierRow(t={threshold:'',nc:''}){return '<tr><td><input class="threshold" type="number" required min="1" max="1000000000" value="'+esc(t.threshold)+'"></td><td><input class="nc" type="number" required min="1" max="100000" value="'+esc(t.nc)+'"></td><td><button type="button" data-remove-tier>移除</button></td></tr>'}
function getTiers(id){return [...$(id).querySelectorAll('tr')].map(r=>({threshold:Number(r.querySelector('.threshold').value),nc:Number(r.querySelector('.nc').value)})).sort((a,b)=>a.threshold-b.threshold)}
function status(s){$('#status').textContent=s;$('#status').setAttribute('role','status')}
async function load(section='all'){
 const x=await api('state');
 const includes=key=>section==='all'||section===key;
 if(includes('weights')){loadProfiles(x);}
 if(includes('turnover')){const t=x.turnover;$('#dailyEnabled').checked=t.dailyEnabled;$('#weeklyEnabled').checked=t.weeklyEnabled;$('#dailyTiers').innerHTML=t.daily.map(tierRow).join('');$('#weeklyTiers').innerHTML=t.weekly.map(tierRow).join('');}
 if(includes('activity')){const c=x.config;$('#checkin').checked=c.checkinEnabled;$('#raffle').checked=c.raffleEnabled;$('#cost').value=c.raffleCost;$('#claimDays').value=c.claimDays;$('#rules').value=c.rules;$('#week').innerHTML=c.rewards.map((p,i)=>'<label>第 '+(i+1)+' 天<input id="day'+i+'" type="number" min="1" max="10000" value="'+p+'" required></label>').join('');const total=$('#nxRewardTotal');if(total){const update=()=>total.textContent='七日累計 '+[...$('#week').querySelectorAll('input')].reduce((a,b)=>a+Number(b.value||0),0)+' NC';$('#week').oninput=update;update();}}
 if(includes('catalog')){renderCatalog(x.catalog);}
 if(includes('members')){$('#members').innerHTML=x.members.length?x.members.map(m=>'<tr><td>'+esc(m.username)+'</td><td>'+esc(m.nickname)+'</td><td>'+(Number.isInteger(m.tz_vip_level)?'VIP'+esc(m.tz_vip_level):'尚未同步')+'<br><small>'+claimTime(m.tz_vip_synced_at)+'</small></td><td>'+esc(m.points)+'</td><td>'+esc(m.streak)+'</td></tr>').join(''):'<tr><td colspan="5">尚無天眼會員紀錄</td></tr>';}
 if(includes('claims')){claims=x.claims;renderClaims();}
 $('#body').hidden=false;status('');
}
async function action(fn){if(busy)return;busy=true;try{await fn();status('已儲存')}catch(e){status(e.message)}finally{busy=false}}
$('#profileRows').addEventListener('input',captureProfile);
$('#editProfile').addEventListener('change',()=>showProfile());
$('#saveProfile').addEventListener('click',saveProfile);
$('#turnoverSettings').addEventListener('submit',e=>{e.preventDefault();action(()=>api('turnover',{dailyEnabled:$('#dailyEnabled').checked,weeklyEnabled:$('#weeklyEnabled').checked,daily:getTiers('#dailyTiers'),weekly:getTiers('#weeklyTiers')}))});
$('#settings').addEventListener('submit',e=>{e.preventDefault();action(()=>api('settings',{checkinEnabled:$('#checkin').checked,raffleEnabled:$('#raffle').checked,raffleCost:num('#cost'),claimDays:num('#claimDays'),rules:val('#rules'),rewards:Array.from({length:7},(_,i)=>num('#day'+i))}))});
$('#credit').addEventListener('submit',e=>{e.preventDefault();if(busy)return;const username=val('#account').trim(),points=num('#points'),reason=val('#reason').trim();if(!username||!reason||!Number.isSafeInteger(points)||!points||Math.abs(points)>100000){status('請輸入非零整數，單次調整最多 100,000 NC幣');return}const verb=points<0?'扣除':'發放';if(!confirm('確認'+verb+' '+Math.abs(points).toLocaleString('zh-TW')+' NC幣？\n會員：'+username))return;const signature=JSON.stringify([username.toLowerCase(),points,reason]);action(async()=>{if(!creditRequest||creditRequest.signature!==signature)creditRequest={signature,id:crypto.randomUUID()};await api('credit',{username,points,reason,requestId:creditRequest.id});creditRequest=null;
 const state=await api('state');const member=state.members.find(m=>m.username.toLowerCase()===username.toLowerCase());
 if(member)for(const row of $('#members').rows){if(row.cells[0].textContent===member.username)row.cells[3].textContent=member.points}
 $('#credit').reset()})});
root.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;if(b.dataset.editStatus){const c=claims.find(x=>String(x.id)===b.dataset.editStatus);if(!c||busy)return;const value=prompt('編輯狀態顯示文字（留空恢復原狀態，最多 200 字）',c.admin_status_text??(ncDiamond(c)&&c.status==='fulfilled'?'已入帳':claimStatus[c.status]??c.status));if(value===null)return;if(value.length>200){status('狀態文字最多 200 字');return}busy=true;b.disabled=true;api('claim-status-text/'+encodeURIComponent(c.id),{text:value}).then(x=>{c.admin_status_text=x.admin_status_text;renderClaims();status('已儲存狀態文字')}).catch(err=>status(err.message)).finally(()=>{busy=false;b.disabled=false});return}if(b.dataset.claimFilter){claimFilter=b.dataset.claimFilter;renderClaims();return}if(b.dataset.cancel){const reason=prompt('取消原因（不會自動退還 NC幣）');if(reason?.trim())action(async()=>{await api('cancel/'+b.dataset.cancel,{reason:reason.trim()});const c=claims.find(x=>String(x.id)===b.dataset.cancel);if(c)c.status='cancelled';renderClaims()});return}if(b.dataset.addTier){$('#'+b.dataset.addTier+'Tiers').insertAdjacentHTML('beforeend',tierRow());return}if(b.hasAttribute('data-remove-tier')){b.closest('tr').remove();return}if(b.dataset.save){const r=b.closest('tr');action(()=>api('prize/'+b.dataset.save,{name:r.querySelector('.name').value,art:b.dataset.save,stock:Number(r.querySelector('.stock').value),weight:0,enabled:r.querySelector('.enabled').checked}))}if(b.dataset.fulfill&&confirm('請確認客服已完成實際獎金發放，再更新紀錄。'))action(async()=>{await api('fulfill/'+b.dataset.fulfill,{});const c=claims.find(x=>String(x.id)===b.dataset.fulfill);if(c)c.status='fulfilled';renderClaims()})});
const overview=document.createElement('section');
overview.innerHTML='<h2>天眼營運總覽</h2><div id="nexusStats" class="row">讀取中…</div><form id="nexusSearch" class="row"><label>會員帳號（留空查全部）<input id="nexusUser" maxlength="128"></label><button>查詢紀錄</button></form><p id="nexusOverviewStatus" role="status"></p><h3>NC 收支紀錄</h3><div class="scroll"><table><thead><tr><th>會員</th><th>項目</th><th>增減</th><th>餘額</th><th>時間</th></tr></thead><tbody id="nexusLedger"></tbody></table></div><h3>流水任務領取紀錄</h3><div class="scroll"><table><thead><tr><th>會員</th><th>週期</th><th>起始日</th><th>門檻</th><th>已驗證流水</th><th>NC</th><th>資料時間</th></tr></thead><tbody id="nexusTurnover"></tbody></table></div><p>各顯示最近 200 筆紀錄；流水為領取當下驗證值，並非即時總流水。</p>';
$('#body').prepend(overview);
async function loadOverview(){const msg=$('#nexusOverviewStatus');msg.textContent='讀取中…';try{const x=await api('overview?username='+encodeURIComponent(val('#nexusUser').trim()));const labels={members:'天眼會員',points:'NC 總餘額',pending:'待處理獎項',daily_claims:'今日任務領取',weekly_claims:'本週任務領取'};$('#nexusStats').innerHTML=Object.keys(labels).map(k=>'<div><small>'+labels[k]+'</small><h2>'+esc(Number(x.stats[k]).toLocaleString('zh-TW'))+'</h2></div>').join('');const rows=(a,cols)=>a.length?a.map(r=>'<tr>'+cols.map(fn=>'<td>'+esc(fn(r))+'</td>').join('')+'</tr>').join(''):'<tr><td colspan="'+cols.length+'">無符合紀錄</td></tr>';$('#nexusLedger').innerHTML=rows(x.ledger,[r=>r.username,r=>r.kind,r=>r.delta,r=>r.balance,r=>new Date(r.created_at).toLocaleString('zh-TW',{timeZone:'Asia/Taipei'})]);$('#nexusTurnover').innerHTML=rows(x.turnover,[r=>r.username,r=>r.period_kind==='day'?'每日':'每週',r=>String(r.period_start).slice(0,10),r=>r.threshold,r=>r.valid_turnover,r=>r.nc,r=>new Date(r.observed_at).toLocaleString('zh-TW',{timeZone:'Asia/Taipei'})]);msg.textContent='資料已更新'}catch(e){msg.textContent=e.message}}
const memberTable=$('#members');const memberFilter=document.createElement('div');memberFilter.className='row';memberFilter.innerHTML='<label>搜尋會員<input type="search" placeholder="帳號或暱稱" id="nexusMemberSearch"></label><label>TZ VIP<select id="nexusVipFilter"><option value="">全部等級</option><option value="unknown">尚未同步</option>'+Array.from({length:10},(_,i)=>'<option value="VIP'+(i+1)+'">VIP'+(i+1)+'</option>').join('')+'</select></label>';memberTable.closest('.scroll').before(memberFilter);function filterMembers(){const q=$('#nexusMemberSearch').value.trim().toLowerCase(),vip=$('#nexusVipFilter').value;for(const row of memberTable.rows){if(row.cells.length<5)continue;const name=(row.cells[0].textContent+' '+row.cells[1].textContent).toLowerCase(),level=row.cells[2].firstChild?.textContent||'';row.hidden=!!((q&&!name.includes(q))||(vip&&(vip==='unknown'?level!=='尚未同步':level!==vip)))}}memberFilter.addEventListener('input',filterMembers);memberFilter.addEventListener('change',filterMembers);new MutationObserver(filterMembers).observe(memberTable,{childList:true});
$('#nexusSearch').addEventListener('submit',e=>{e.preventDefault();loadOverview()});
const policyPanel=document.createElement('details');policyPanel.className='policy-fold';policyPanel.innerHTML='<summary>使用條款與隱私政策</summary><p id="policyStatus" role="status">讀取中…</p><form id="policyForm"><label>新版本編號<input id="policyVersion" required maxlength="40" placeholder="例如 1.0"></label><label>服務條款<textarea id="policyTerms" rows="12" required maxlength="30000"></textarea></label><label>隱私權政策<textarea id="policyPrivacy" rows="12" required maxlength="30000"></textarea></label><label class="check"><input id="policyConfirm" type="checkbox" required>已確認營運主體、個資告知事項及正式內容</label><button type="submit">發布新版本並要求重新登入同意</button></form><h3>歷史版本</h3><div id="policyVersions"></div><h3>會員同意紀錄（最近 200 筆）</h3><div class="scroll"><table><thead><tr><th>會員</th><th>版本</th><th>同意時間</th></tr></thead><tbody id="policyConsents"></tbody></table></div>';$('#settings').after(policyPanel);
async function loadPolicies(){try{const x=await api('policies');$('#policyStatus').textContent='目前版本：'+x.current.version+(x.current.draft?'（待確認草稿）':'');$('#policyTerms').value=x.current.terms;$('#policyPrivacy').value=x.current.privacy;$('#policyVersions').textContent=x.versions.map(v=>v.version+' · '+claimTime(v.created_at)).join(' ｜ ');$('#policyConsents').innerHTML=x.consents.map(c=>'<tr><td>'+esc(c.username)+'</td><td>'+esc(c.version)+'</td><td>'+claimTime(c.accepted_at)+'</td></tr>').join('')||'<tr><td colspan="3">尚無同意紀錄</td></tr>'}catch(e){$('#policyStatus').textContent=e.message}}
$('#policyForm').addEventListener('submit',async e=>{e.preventDefault();if(!confirm('發布後將結束現有天眼登入工作階段，會員須重新登入並同意。確認發布？'))return;const b=e.target.querySelector('button');b.disabled=true;try{await api('policies',{version:val('#policyVersion').trim(),terms:val('#policyTerms'),privacy:val('#policyPrivacy'),confirm:$('#policyConfirm').checked});$('#policyVersion').value='';$('#policyConfirm').checked=false;await loadPolicies()}catch(e){$('#policyStatus').textContent=e.message}finally{b.disabled=false}});loadPolicies();
function labelCells(){
 for(const table of root.querySelectorAll('table')){
  const headings=Array.from(table.querySelectorAll('thead th'),th=>th.textContent.trim());
  if(!headings.length)continue;
  for(const tr of table.querySelectorAll('tbody tr'))Array.from(tr.cells).forEach((cell,index)=>{cell.dataset.caption=cell.colSpan>1?'':headings[index]||''});
 }
}
new MutationObserver(labelCells).observe(root,{subtree:true,childList:true});
labelCells();
const refresh=document.createElement('button');
refresh.type='button';refresh.className='nexus-refresh';refresh.textContent='↻ 刷新';
root.querySelector('h1').after(refresh);
refresh.onclick=async()=>{if(busy)return;busy=true;refresh.disabled=true;try{if(root.dataset.active==='overview')await loadOverview();else {await load(root.dataset.active);if(root.dataset.active==='activity')await loadPolicies();if(root.dataset.active==='members')filterMembers()}status('已更新')}catch(err){status(err.message)}finally{busy=false;refresh.disabled=false}};
load().then(loadOverview).catch(e=>status(e.message));

})();

