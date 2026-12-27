(()=>{
'use strict';
const designs={
 christmas:['聖誕快樂','#12483d','#edcc89','#972f36','#eef5ee'],
 'new-year':['新年快樂','#192541','#ffdb88','#654475','#f5f1e8'],
 'lunar-new-year':['新春如意','#841925','#ffcf73','#ad3c1f','#fff3dd'],
 lantern:['元宵佳節','#572037','#ffc469','#a72f27','#fff1dd'],
 valentine:['情人節快樂','#792f50','#ffdcbd','#9d4161','#fff0f1'],
 'dragon-boat':['端午安康','#095345','#eddb95','#17625f','#edf8ef'],
 'mid-autumn':['中秋團圓','#1b305b','#ffe297','#5f4e89','#fff6df'],
 halloween:['萬聖之夜','#37194e','#ffb659','#802d38','#fff0e2'],
 'national-day':['國慶快樂','#173664','#f4e5cc','#a32b45','#f5f7fc']
};
const root=document.documentElement, nexus=!!document.querySelector('.header .nexus-logo'), main=document.querySelector('#main');
let last=0,busy=false,key='',timer,watch;
const props=['deep','metal','accent','paper','x','y'];
function reset(){
 clearTimeout(timer);watch?.disconnect();key='';
 for(const name of ['','-bg','-cards','-logo','-brand'])root.removeAttribute('data-seasonal'+name);
 for(const name of props)root.style.removeProperty('--fv-'+name);
 document.querySelectorAll('[data-fv-node]').forEach(n=>n.remove());
}
function node(tag,id){
 const el=document.createElement(tag);el.dataset.fvNode='';el.className='fv-'+id;return el;
}
function render(v){
 const i=Object.keys(designs).indexOf(v.theme),day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei'}).format(new Date());
 if(i<0||(v.expiresAt&&v.expiresAt<=Date.now()))return reset();
 const next=JSON.stringify(v)+day;if(next===key)return;reset();key=next;
 const [title,...palette]=designs[v.theme];
 root.dataset.seasonal=v.theme;root.dataset.seasonalBrand=nexus?'nexus':'scarab';
 [...palette,[0.6,50,99.4][i%3]+'%',[0.6,50,99.4][Math.floor(i/3)]+'%'].forEach((value,j)=>root.style.setProperty('--fv-'+props[j],value));
 for(const [flag,name] of [[v.background,'bg'],[v.logo,'logo'],[v.cards,'cards']])if(flag)root.setAttribute('data-seasonal-'+name,'');
 if(v.background){
  const stage=node('div','stage');stage.setAttribute('aria-hidden','true');
  if(!matchMedia('(prefers-reduced-motion: reduce)').matches){
   const count={low:6,medium:12,high:20}[v.intensity]||6;
   for(let j=0;j<count;j++){
    const light=document.createElement('i');light.style.cssText='left:'+((j*37)%100)+'%;top:'+((j*23)%99)+'%;animation-delay:-'+(j*1.7)+'s;animation-duration:'+(6+j%6)+'s';stage.append(light);
   }
  }
  document.body.prepend(stage);
 }
 if(v.logo){
  const host=document.querySelector(nexus?'.header .brand':'.hero-content,.v4-login-art');
  if(host){const mark=node('span','jewel');mark.setAttribute('aria-hidden','true');host.append(mark)}
 }
 if(v.cards&&nexus&&main){
  const detail=()=>main.querySelectorAll('.nexus-home-missions,#banner').forEach(el=>{
   if(el.querySelector('.fv-corner'))return;
   const corner=node('span','corner');corner.setAttribute('aria-hidden','true');el.append(corner);
  });
  detail();watch=new MutationObserver(detail);watch.observe(main,{childList:true,subtree:true});
 }
 if(v.announcement){
  const id='seasonal-greeting:'+v.theme+':'+day;let seen=false;
  try{seen=localStorage.getItem(id)==='1'}catch{}
  if(!seen){
   const toast=node('aside','greeting'),close=document.createElement('button');
   toast.setAttribute('role','status');toast.append(title);close.type='button';close.setAttribute('aria-label','關閉節慶公告');close.textContent='×';
   close.onclick=()=>{try{localStorage.setItem(id,'1')}catch{}toast.remove()};
   toast.append(close);document.body.append(toast);setTimeout(()=>toast.remove(),4600);
  }
 }
 if(v.expiresAt){const expire=()=>{const left=v.expiresAt-Date.now();if(left<=0)reset();else timer=setTimeout(expire,Math.min(2147483647,left+20))};expire()}
}
async function refresh(){
 if(document.hidden||busy)return;busy=true;const ctrl=new AbortController(),timeout=setTimeout(()=>ctrl.abort(),6500);
 try{const r=await fetch('/api/seasonal-theme',{cache:'no-store',signal:ctrl.signal});if(!r.ok)throw Error();render(await r.json());last=Date.now()}
 catch{if(Date.now()-last>90000)reset()}finally{busy=false;clearTimeout(timeout)}
}
refresh();setInterval(refresh,30000);document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh()});
})();
