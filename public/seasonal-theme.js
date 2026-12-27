(() => {
'use strict';
const themes={
'christmas':['❄','🎄','聖誕快樂'],'new-year':['✦','🎆','新年快樂'],'lunar-new-year':['✿','🧧','新春如意'],'lantern':['✧','🏮','元宵佳節'],'valentine':['♡','💝','情人節快樂'],'dragon-boat':['✧','🌿','端午安康'],'mid-autumn':['✦','🌕','中秋佳節'],'halloween':['✦','🎃','萬聖節快樂'],'national-day':['✦','🇹🇼','國慶快樂']};
const root=document.documentElement;
let signature='', expiryTimer, pending=false, lastSuccess=0;
function clear(){
 for(const k of ['seasonal','seasonal-bg','seasonal-logo','seasonal-cards'])root.removeAttribute('data-'+k);
 document.querySelectorAll('#seasonal-ambient,#seasonal-greeting,.seasonal-mark').forEach(n=>n.remove());
 clearTimeout(expiryTimer);signature='';
}
function apply(v){
 const t=themes[v.theme];
 if(!t||(v.expiresAt&&v.expiresAt<=Date.now())){clear();return;}
 const key=JSON.stringify(v);
 if(signature===key)return;
 clear();signature=key;root.dataset.seasonal=v.theme;
 for(const [k,enabled] of [['bg',v.background],['logo',v.logo],['cards',v.cards]])if(enabled)root.setAttribute('data-seasonal-'+k,'');
 if(v.background){
   const layer=document.createElement('div');layer.id='seasonal-ambient';layer.setAttribute('aria-hidden','true');
   const count=Math.min({low:8,medium:16,high:26}[v.intensity]||8,innerWidth<700?14:26);
   for(let i=0;i<count;i++){const el=document.createElement('span');el.textContent=t[0];el.style.setProperty('--x',((i*37)%100)+'%');el.style.setProperty('--size',(9+i%13)+'px');el.style.setProperty('--delay',(-i*.9)+'s');el.style.setProperty('--duration',(12+i%8)+'s');layer.append(el);}
   document.body.append(layer);
 }
 if(v.logo)document.querySelectorAll('.hero-content,.topbrand,.mobile-login-brand,.header .brand').forEach(n=>{const mark=document.createElement('span');mark.className='seasonal-mark';mark.textContent=t[1];mark.setAttribute('aria-hidden','true');n.append(mark);});
 if(v.announcement){
   const day=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
   const noticeKey='seasonal-greeting:'+v.theme+':'+day;
   let seen=false;try{seen=localStorage.getItem(noticeKey)==='1';}catch{}
   if(!seen){const n=document.createElement('aside');n.id='seasonal-greeting';n.setAttribute('role','status');const label=document.createElement('strong');label.textContent=t[1]+' '+t[2];const close=document.createElement('button');close.type='button';close.textContent='×';close.setAttribute('aria-label','關閉節慶公告');close.onclick=()=>{try{localStorage.setItem(noticeKey,'1');}catch{}n.remove();};n.append(label,close);document.body.append(n);}
 }
 if(v.expiresAt)expiryTimer=setTimeout(clear,Math.min(Math.max(v.expiresAt-Date.now(),0),2147483647));
}
async function refresh(){
 if(pending||document.hidden)return;pending=true;
 const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),6500);
 try{const r=await fetch('/api/seasonal-theme',{cache:'no-store',signal:controller.signal});if(!r.ok)throw Error();const v=await r.json();apply(v);lastSuccess=Date.now();}
 catch{if(Date.now()-lastSuccess>90000)clear();}
 finally{clearTimeout(timeout);pending=false;}
}
refresh();setInterval(refresh,30000);document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
})();
