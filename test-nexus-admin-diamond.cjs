'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const fs=require('node:fs');
const path=require('node:path');
const read=file=>fs.readFileSync(path.join(__dirname,'public',file),'utf8');
const gemTitle='1 顆鑽石';
const nc=['seth1','seth2','seth3','seth4','seth5','none','diamond1'].map((id,i)=>({id,name:[1,2,3,4,5,'銘謝惠顧',gemTitle][i]+'',stock:i<5?2:0,enabled:true,art:id,face_value:i<5?68:0}));
const preset=[63,28,19,9,1,5];
const dino={id:'209',username:'dino0209',nc:true,diamond:true};
// Exercise the string ID all the way through the selector and the API path.
const second={id:'9007199254740993',username:'pilot88',nc:true,diamond:true};
const accountPath=(kind,member=dino)=>'account-weights/'+kind+'/member/'+member.id;
const claims=[
 {id:'1',art:'diamond1',face_value:0,prize_name:gemTitle,status:'fulfilled',cost:20,username:'test'},
 {id:'2',art:'seth1',face_value:68,prize_name:'現金',status:'claimed',cost:20,username:'test'},
 {id:'3',art:'none',face_value:0,prize_name:'銘謝惠顧',status:'not_won',cost:20,username:'test'}
];
let chromium;
try{chromium=require('playwright-core').chromium}catch{}
const check={skip:chromium?false:'此瀏覽器測試需要 playwright-core 及 Chromium'};
async function open(t,embedded=false){
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true});
 t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:390,height:844}});
 page.setDefaultTimeout(6000);
 const errors=[],writes=[],queries=[],saved=new Map();
 page.on('pageerror',err=>errors.push(err.message));
 t.after(()=>assert.deepEqual(errors,[]));
 const weights={active:'V3',profiles:{V1:preset,V3:preset,V5:[...preset,4],V8:preset}};
 const state={config:{rewards:[1,1,1,1,1,1,1]},catalog:[...nc].reverse(),turnover:{daily:[],weekly:[]},claims,members:[],weights};
 const identity={role:'root',name:'test',permissions:{}};
 const html=embedded?require('./server/agent-admin-page').page(identity):read('nexus/admin.html');
 const admin='/api/nexus/admin/';
 await page.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url()),p=url.pathname;
  if(url.hostname!=='example.test')return route.abort();
  if(p==='/admin')return route.fulfill({body:html,contentType:'text/html'});
  if(p.endsWith('.js')||p.endsWith('.css')){
   const file=p.slice(1);
   return route.fulfill({body:fs.existsSync(path.join(__dirname,'public',file))?read(file):'',contentType:p.endsWith('.js')?'text/javascript':'text/css'});
  }
  if(p==='/api/admin/agent/data')return route.fulfill({json:{identity,agents:[],whitelist:[]}});
  if(p==='/api/admin/agent/nexus-claims')return route.fulfill({json:{rows:claims}});
  if(!p.startsWith(admin))return route.fulfill({json:{}});
  const endpoint=p.slice(admin.length),body=req.postDataJSON();
  if(req.method()==='POST')writes.push({endpoint,body});
  if(endpoint==='account-weights/members'&&req.method()==='GET'){
   const q=url.searchParams.get('q');
   queries.push(q);
   const members=[dino,second].filter(m=>m.username.includes((q||'').trim().toLowerCase()));
   return route.fulfill({json:{members}});
  }
  const json=endpoint==='state'?state:endpoint==='overview'?{stats:{},ledger:[],turnover:[]}:endpoint==='policies'?{current:{},versions:[],consents:[]}:response(endpoint,body,saved);
  return route.fulfill({json});
 });
 await page.goto('https://example.test/admin');
 return {page,writes,queries};
}
function response(endpoint,body,saved){
 const vv={kind:'diamond',prizes:Array.from({length:8},(_,i)=>({id:String(i),name:'VVIP '+i})),defaults:[1,2,3,4,5,6,7,8],weights:[8,7,6,5,4,3,2,1],enabled:true,revision:7};
 if(endpoint==='vvip')return {...vv,...body};
 const target=/^account-weights\/(nc|diamond)\/member\/(\d+)$/.exec(endpoint);
 const member=target&&[dino,second].find(m=>m.id===target[2]);
 if(member){
  const model=target[1]==='nc'?{kind:'nc',prizes:nc,defaults:preset,weights:[...preset,member===dino?3:0.25],enabled:true,revision:member===dino?2:11}
   :member===dino?vv:{...vv,weights:[1,2,3,4,5,6,7,0.75],revision:13};
  const current=saved.get(endpoint)||{...model,account:member.username,memberId:member.id};
  if(!body)return current;
  const updated={...current,enabled:body.enabled,weights:body.enabled?body.weights:null,revision:current.revision+1};
  saved.set(endpoint,updated);
  return updated;
 }
 return {ok:true};
}
test('NC 舊方案補零，銘謝惠顧仍在第六項，既有七項和啟用方案保留',check,async t=>{
 const {page,writes}=await open(t);
 const rows=page.locator('#profileRows .weightInput');
 await page.waitForSelector('#profileRows .weightInput');
 assert.equal(await rows.count(),7);
 assert.equal(await rows.nth(5).inputValue(),'5');
 assert.equal(await rows.last().inputValue(),'0');
 await rows.last().fill('11');
 await page.selectOption('#editProfile','V5');
 assert.equal(await rows.last().inputValue(),'4');
 await page.click('#saveProfile');
 await page.waitForFunction(()=>document.querySelector('#status').textContent==='已儲存');
 assert.deepEqual(writes,[{endpoint:'weights',body:{active:'V3',profiles:{V1:[...preset,0],V3:[...preset,11],V5:[...preset,4],V8:[...preset,0]}}}]);
 const gem=page.locator('#catalog [data-id=diamond1]');
 assert.match(await gem.innerText(),/不限名額/);
 assert.equal(await gem.locator('input,button').count(),0);
 assert.equal(await page.locator('#claims [data-fulfill="2"]').count(),1);
 await page.click('[data-claim-filter="fulfilled"]');
 const result=await page.locator('#claims').innerText();
 assert.match(result,/1 顆鑽石/);
 assert.match(result,/已入帳/);
 assert.doesNotMatch(result,/0 元|待發放|待會員領取|未中獎/);
 assert.equal(await page.locator('#claims [data-fulfill],#claims [data-cancel]').count(),0);
});
test('整合後台 NC 全站與個人各自送七項，鑽石可單獨中獎，VVIP 維持八項',check,async t=>{
 const {page,writes,queries}=await open(t,true);
 await page.locator('[data-page=global-weights]').evaluate(b=>b.click());
 const ncGlobal=page.locator('#nxWeights input');
 await ncGlobal.last().waitFor();
 assert.equal(await ncGlobal.count(),7);
 assert.equal(await ncGlobal.last().inputValue(),'0');
 await ncGlobal.last().fill('29');
 await page.locator('[data-config=weights] button[type=submit]').click();
 await page.waitForFunction(()=>document.querySelector('#message').textContent.includes('已儲存'));
 assert.deepEqual(writes,[{endpoint:'weights',body:{active:'V3',profiles:{V1:[...preset,0],V3:[...preset,29],V5:[...preset,4],V8:[...preset,0]}}}]);
 await page.locator('.nx-weight-scope button').last().click();
 const personal=page.locator('form[data-config=account-nc]');
 const inputs=personal.locator('input[name=weight]');
 await inputs.last().waitFor();
 assert.equal(queries[0],dino.username);
 assert.equal(await inputs.count(),7);
 assert.equal(await inputs.last().inputValue(),'3');
 await personal.locator('button[data-defaults]').click();
 await page.waitForFunction(()=>document.querySelector('[data-config=account-nc] [role=status]').textContent.includes('已套用'));
 assert.equal(await inputs.last().inputValue(),'0');
 for(let i=0;i<5;i++)await inputs.nth(i).fill('0');
 const submit=personal.locator('[type=submit]');
 assert.ok(await submit.isDisabled());
 await inputs.nth(5).fill('0');
 await inputs.last().fill('10');
 assert.ok(await submit.isEnabled());
 assert.equal(await personal.locator('.nx-profile-row b').last().innerText(),'100.00%');
 await submit.click();
 await page.waitForFunction(()=>document.querySelector('#message').textContent.includes('已啟用專屬'));
 assert.deepEqual(writes[1],{endpoint:accountPath('nc'),body:{account:dino.username,enabled:true,revision:2,weights:[0,0,0,0,0,0,10]}});
 await page.locator('.vvip-switch button').last().click();
 const vv=page.locator('[data-config=account-diamond] input[name=weight]');
 await vv.last().waitFor();
 assert.equal(await vv.count(),8);
 assert.equal(await vv.last().inputValue(),'1');
 await page.locator('.nx-weight-scope button').first().click();
 const globals=page.locator('[data-config=vvip] input');
 await globals.last().waitFor();
 assert.equal(await globals.count(),8);
 assert.equal(writes.length,2);
});
test('會員專屬搜尋與切換不寫入，NC 和 VVIP 使用同一會員 ID 並分開儲存',check,async t=>{
 const {page,writes,queries}=await open(t,true);
 const form=kind=>page.locator('form[data-config="account-'+kind+'"]');
 const rows=kind=>form(kind).locator('input[name=weight]');
 const type=page.locator('.vvip-switch button');
 const search=page.locator('[data-account-search]:visible');
 const match=member=>page.locator('button[data-account-id="'+member.id+'"]:visible');
 const shot=async name=>{
  if(!process.env.WEIGHT_SHOTS)return;
  fs.mkdirSync(process.env.WEIGHT_SHOTS,{recursive:true});
  await page.screenshot({path:path.join(process.env.WEIGHT_SHOTS,'member-'+name+'.png'),fullPage:true});
 };
 const lookup=async q=>{
  const response=page.waitForResponse(r=>{
   const url=new URL(r.url());
   return r.request().method()==='GET'&&url.pathname==='/api/nexus/admin/account-weights/members'&&url.searchParams.get('q')===q;
  });
  await search.fill(q);
  await (await response).finished();
 };
 const expectRows=async(kind,weights)=>{
  await rows(kind).last().waitFor();
  await page.waitForFunction(({kind,weights})=>{
   const inputs=document.querySelectorAll('form[data-config="account-'+kind+'"] input[name=weight]');
   return inputs.length===weights.length&&weights.every((v,i)=>inputs[i].valueAsNumber===v);
  },{kind,weights});
 };
 const save=async(kind,revision,weights)=>{
  const count=writes.length;
  const endpoint=accountPath(kind,second);
  const response=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/api/nexus/admin/'+endpoint);
  await form(kind).locator('button[type=submit]').click();
  await (await response).finished();
  await form(kind).locator('button[type=submit]:enabled').waitFor();
  assert.deepEqual(writes.slice(count),[{endpoint,body:{account:second.username,revision,enabled:true,weights}}]);
  await expectRows(kind,weights);
 };
 await page.locator('[data-page=global-weights]').evaluate(b=>b.click());
 await page.locator('.nx-weight-scope button').filter({hasText:'會員專屬'}).click();
 await expectRows('nc',[...preset,3]);
 assert.equal(queries[0],dino.username);
 await lookup('pilot');
 await match(second).waitFor();
 assert.match(await match(second).innerText(),/pilot88/);
 assert(await form('nc').evaluate(el=>el.parentElement.inert),'do not edit the old account during search');
 await shot('search');
 await lookup('missing88');
 await match(second).waitFor({state:'hidden'});
 assert.equal(writes.length,0);
 await lookup(second.username);
 await match(second).click();
 await expectRows('nc',[...preset,0.25]);
 assert.equal(writes.length,0,'Searching for a member and selecting them must be read-only');
 await shot('nc');
 await rows('nc').first().fill('0.5');
 await rows('nc').last().fill('0.01');
 const personalNc=[0.5,...preset.slice(1),0.01];
 await save('nc',11,personalNc);
 await type.last().click();
 await expectRows('diamond',[1,2,3,4,5,6,7,0.75]);
 assert.equal(writes.length,1);
 await shot('diamond');
 await rows('diamond').first().fill('0.01');
 await rows('diamond').last().fill('0.5');
 await save('diamond',13,[0.01,2,3,4,5,6,7,0.5]);
 await type.first().click();
 await expectRows('nc',personalNc);
 await lookup(dino.username);
 await match(dino).click();
 await expectRows('nc',[...preset,3]);
 await type.last().click();
 await expectRows('diamond',[8,7,6,5,4,3,2,1]);
 assert.equal(writes.length,2,'Selecting the original member must not overwrite either profile');
 await rows('diamond').first().fill('0.35');
 await lookup(second.username);
 await match(second).click();
 const dialog=page.locator('dialog[aria-label="切換會員"]');
 await dialog.waitFor();
 await dialog.locator('footer [data-exit]').click();
 await page.locator('[data-members]:visible').click();
 assert.equal(await rows('diamond').first().inputValue(),'0.35');
 assert.equal(writes.length,2,'canceling a switch must preserve unsaved edits');
});
test('整合後台銘謝惠顧及入鑽分流，鑽石無庫存與人工派發',check,async t=>{
 const {page,writes}=await open(t,true);
 const show=key=>page.locator('[data-page="'+key+'"]').evaluate(b=>b.click());
 await show('global-catalog');
 const gem=page.locator('[data-view=catalog] section.nx-paper').filter({hasText:gemTitle});
 await gem.waitFor();
 assert.equal(await gem.locator('button,input').count(),0);
 assert.match(await gem.innerText(),/不限名額/);
 await show('global-claims');
 const claim=page.locator('.nx-global-awards [data-item="0"]');
 assert.match(await claim.innerText(),/1 顆鑽石/);
 assert.match(await claim.innerText(),/已入帳/);
 assert.doesNotMatch(await claim.innerText(),/NT\$|未中獎|待發放|確認發放/);
 assert.equal(await claim.locator('button[data-act]').count(),0);
 assert.equal(await page.locator('.nx-global-awards [data-item="1"] [data-act=fulfill]').count(),1);
 await show('nx-draws');
 await page.locator('[data-choice="中獎"]').click();
 assert.equal(await page.locator('.nx-record-full').count(),2);
 const win=await page.locator('.nx-record-full').first().innerText();
 assert.match(win,/1 顆鑽石/);
 assert.match(win,/已入帳/);
 assert.doesNotMatch(win,/NT\$|未中獎|待發放/);
 await page.locator('[data-choice="未中獎"]').click();
 assert.equal(await page.locator('.nx-record-full').count(),1);
 assert.match(await page.locator('.nx-record-full').innerText(),/銘謝惠顧/);
 assert.equal(writes.length,0);
});

async function decimalRows(rows){
 await rows.last().waitFor();
 assert.ok(await rows.evaluateAll(list=>list.every(i=>i.type==='number'&&i.step==='0.01'&&i.inputMode==='decimal'&&i.required&&i.min==='0'&&i.max==='1000000')));
 for(let i=0;i<await rows.count();i++)await rows.nth(i).fill('0');
 await rows.nth(0).fill('0.1');
 await rows.nth(1).fill('0.2');
 assert.ok(await rows.evaluateAll(list=>list.every(i=>i.checkValidity())));
}
test('獨立後台輸入小數，跨方案保留精度，拒絕三位小數或空欄',check,async t=>{
 const {page,writes}=await open(t);
 const rows=page.locator('#profileRows .weightInput');
 await decimalRows(rows);
 assert.equal(await page.textContent('#profileWeight'),'0.3');
 assert.equal(await page.locator('#profileRows .pct span').first().innerText(),'33.33%');
 await rows.last().fill('0.001');
 assert.equal(await rows.last().evaluate(i=>i.checkValidity()),false);
 await page.click('#saveProfile');
 assert.equal(writes.length,0);
 await rows.last().fill('');
 await page.selectOption('#editProfile','V8');
 await page.click('#saveProfile');
 assert.equal(await page.inputValue('#editProfile'),'V3');
 assert.equal(await rows.last().inputValue(),'');
 assert.equal(writes.length,0);
 await rows.last().fill('0.5');
 await page.selectOption('#editProfile','V8');
 await rows.last().fill('0.01');
 await page.selectOption('#editProfile','V3');
 assert.equal(await rows.last().inputValue(),'0.5');
 assert.equal(await page.textContent('#profileWeight'),'0.8');
 assert.equal(await page.locator('#profileRows .pct span').last().innerText(),'62.50%');
 await page.locator('#cost').fill('0.5');
 assert.ok(await page.locator('#cost').evaluate(i=>i.validity.stepMismatch));
 await page.click('#saveProfile');
 await page.waitForFunction(()=>document.querySelector('#status').textContent==='已儲存');
 assert.deepEqual(writes,[{endpoint:'weights',body:{active:'V3',profiles:{V1:[...preset,0],V3:[0.1,0.2,0,0,0,0,0.5],V5:[...preset,4],V8:[...preset,0.01]}}}]);
});
test('整合後台 NC 與 VVIP 全站及指定會員皆能以兩位小數儲存',check,async t=>{
 const {page,writes}=await open(t,true);
 await page.locator('[data-page=global-weights]').evaluate(b=>b.click());
 const globalNc=[0.5,0.01,0,0,0,0,0],vvip=[0.5,0.01,0,0,0,0,0,0];
 const scope=page.locator('.nx-weight-scope button');
 const type=page.locator('.vvip-switch button');
 for(const [kind,endpoint,weights] of [['weights','weights',globalNc],['account-nc',accountPath('nc'),globalNc],['account-diamond',accountPath('diamond'),vvip],['vvip','vvip',vvip]]){
  if(kind==='account-nc')await scope.last().click();
  if(kind==='account-diamond')await type.last().click();
  if(kind==='vvip')await scope.first().click();
  const form=page.locator('form[data-config="'+kind+'"]'),rows=form.locator('input[name=weight]');
  const total=form.locator('#nxSum,[data-total]'),submit=form.locator('button[type=submit]');
  const count=writes.length;
  await decimalRows(rows);
  assert.equal(await total.textContent(),'0.3');
  assert.equal(await form.locator('b').first().innerText(),'33.33%');
  for(const invalid of ['0.001','','-0.5','1000000.01']){
   await rows.nth(1).fill(invalid);
   assert.equal(await rows.nth(1).evaluate(i=>i.checkValidity()),false);
   assert.equal(await total.textContent(),'—');
   if(await submit.isEnabled())await submit.click();
   assert.equal(writes.length,count);
  }
  await rows.nth(1).fill('1000000');
  assert.ok(await rows.nth(1).evaluate(i=>i.checkValidity()));
  await rows.nth(1).fill('0.01');
  await rows.first().fill('0.5');
  assert.equal(await total.textContent(),'0.51');
  assert.equal(await form.locator('b').first().innerText(),'98.04%');
  if(kind==='weights'){
   await form.locator('select[name=edit]').selectOption('V8');
   await rows.last().fill('');
   await form.locator('select[name=edit]').selectOption('V3');
   await submit.click();
   assert.equal(await form.locator('select[name=edit]').inputValue(),'V8');
   assert.equal(await rows.last().inputValue(),'');
   assert.equal(writes.length,count);
   await rows.last().fill('0.29');
   await form.locator('select[name=edit]').selectOption('V3');
   assert.equal(await rows.first().inputValue(),'0.5');
   assert.equal(await rows.nth(1).inputValue(),'0.01');
  }
  assert.ok(await submit.isEnabled());
  const saved=page.waitForResponse(r=>r.url().endsWith('/api/nexus/admin/'+endpoint)&&r.request().method()==='POST');
  await submit.click();
  await saved;
  assert.equal(writes.length,count+1);
  const expected=kind==='weights'?{active:'V3',profiles:{V1:[...preset,0],V3:weights,V5:[...preset,4],V8:[...preset,0.29]}}:
   {revision:kind==='account-nc'?2:7,weights,...(kind==='vvip'?{}:{account:dino.username,enabled:true})};
  assert.deepEqual(writes[count],{endpoint,body:expected});
  await form.locator('input[name=weight]').first().waitFor();
  assert.equal(await form.locator('input[name=weight]').first().inputValue(),'0.5');
 }
});
