// ==UserScript==
// @name         聖甲之心｜TZ 程式總控
// @namespace    scarabheart
// @version      0.8.0
// @updateURL    https://scarabheart2.onrender.com/ScarabHeart-TZ-iPhone.meta.js
// @downloadURL  https://scarabheart2.onrender.com/ScarabHeart-TZ-iPhone.user.js
// @description  在 TZ 頁面開啟聖甲之心的程式授權與開關面板
// @match        https://tz6868.com/*
// @match        https://*.tz6868.com/*
// @match        https://gsb.ofalive99.net/*
// @match        https://gsa.ofalive99.net/*
// @run-at       document-start
// @noframes
// @grant        GM.getValue
// @grant        GM.setValue
// @grant        GM.xmlHttpRequest
// @inject-into  content
// @connect      scarabheart2.onrender.com
// ==/UserScript==

(() => {
  'use strict';
  if (window.top !== window || document.getElementById('scarab-tz-controller')) return;

  const origin = 'https://scarabheart2.onrender.com';
  let link;
  const isMt = /^gs[ab]\.ofalive99\.net$/i.test(location.hostname);
  const feedEvent = 'scarab-mt-observation-v1';
  let mtSnapshot = null;
  if (isMt) document.addEventListener(feedEvent, event => {
    try {
      const snapshot = JSON.parse(event.detail);
      if (!Array.isArray(snapshot.tables)) return;
      mtSnapshot = snapshot;
      link?.postMessage({type:'mt-snapshot',snapshot});
      updateMtOrb();
    } catch {}
  });

  function observeMt(eventName) {
    const NativeSocket = window.WebSocket;
    if (typeof NativeSocket !== 'function' || window.__scarabMtObservation) return;
    window.__scarabMtObservation = true;
    const tables = new Map();
    let pnl = null;
    let latestTable = '';
    let activeSocket;
    const day = () => new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei'}).format(new Date());
    const winner = value => ({'1':'閒','2':'莊','3':'和',PLAYER:'閒',BANKER:'莊',TIE:'和',閒:'閒',莊:'莊',和:'和'})[String(value).toUpperCase()];
    const nameOf = p => String(typeof p.action === 'string' ? p.action : p.action?.name ?? p.action?.path ?? p.path ?? p.name ?? '');
    const tableId = value => {
      const id = String(value ?? '').toUpperCase();
      return /^(?:BAG|BAV|SBG)[A-Z0-9_]{1,23}$/.test(id) ? id : '';
    };
    const toNumber = value => value == null || String(value).trim() === '' ? NaN : Number(String(value).replace(/,/g,''));
    const getTable = id => {
      if (!tables.has(id)) tables.set(id,{id,shoe:'',round:0,cards:[],road:[]});
      return tables.get(id);
    };
    function emit() {
      document.dispatchEvent(new CustomEvent(eventName,{detail:JSON.stringify({
        tables:[...tables.values()].slice(0,100), latestTable, pnl:pnl?.day === day() ? pnl : null
      })}));
    }
    function unpack(value) {
      if (typeof value !== 'string') return value;
      try { return JSON.parse(value); } catch { return null; }
    }
    function roadOf(value) {
      if (Array.isArray(value)) return value.map(item=>winner(item?.winner??item?.result??item)).filter(Boolean);
      const digits = typeof value === 'string' ? value.replace(/\D/g,'') : '';
      return (digits.match(/../g)||[]).map(pair=>winner(pair[1])).filter(Boolean);
    }
    function hand(value) {
      const parsed = unpack(value);
      const result = Array.isArray(parsed) ? parsed : unpack(parsed?.result);
      if (!Array.isArray(result) || result.length < 4) return null;
      return Array.from({length:6},(_,i)=>{
        const n=Number(result[i]);return Number.isInteger(n)&&n>0&&n<=52?n:0;
      });
    }
    function mergeCards(table, incoming, shoe, round) {
      if (!incoming) return;
      if ((round > 0 && table.cardRound > 0 && round !== table.cardRound) ||
          (shoe && table.cardShoe && shoe !== table.cardShoe)) table.cards = [];
      table.cards = incoming.map((card,index)=>card||table.cards[index]||0);
      table.cardRound = round || table.cardRound;
      table.cardShoe = shoe || table.cardShoe;
    }
    function consume(p, reports) {
      if (!p || typeof p !== 'object') return;
      const name = nameOf(p);
      const roots = [p,...[p.body,p.msg,p.data,p.payload,p.payload?.msg,p.msg?.game,p.body?.game,p.data?.game]
        .map(unpack).filter(value=>value&&typeof value==='object')];
      if (/\/bet\/history(?:$|\?)/i.test(name)) {
        const request = reports.length===1 ? reports[0] : null;
        reports.shift();
        const total = roots.find(root=>root.total?.all)?.total?.all;
        const value = toNumber(total?.w??total?.win);
        if (request?.day===day() && Number.isFinite(value)) {pnl={day:request.day,value};emit();}
        return;
      }
      if (/\/(tables|tablesvg)$/.test(name)) {
        const sources = roots.flatMap(root=>[root.tables?.tables,root.tables]).find(Array.isArray);
        if (!sources) return;
        for (const source of sources.slice(0,100)) {
          const id=tableId(source.table_id??source.id);
          if(!id)continue;
          const table=getTable(id), trend=source.trend??{};
          const shoe=String(trend.current_shoe??source.shoe??table.shoe);
          const round=toNumber(trend.current_round??source.round);
          const road=roadOf(trend.bead_plate2??trend.bead_plate??source.bead_plate2);
          const changed=table.shoe&&shoe&&table.shoe!==shoe;
          if(changed&&!(round<=3&&road.length<=3))continue;
          if(changed){ table.road=[];table.roadSnapshot=false;table.cards=[];table.lastRound=0;table.cardRound=0;table.cardShoe='';table.round=0; }
          table.shoe=shoe;
          if(Number.isFinite(round))table.round=Math.max(table.round,round);
          if(road.length>=table.road.length){table.road=road.slice(0,200);table.roadSnapshot=true;}
          const dealer=source.dealer??source.dealer_info??{};
          const label=dealer.nick_name??dealer.nickname??dealer.name??source.dealer_name;
          if(typeof label==='string'&&label.trim())table.dealer=label.slice(0,40);
          mergeCards(table,hand(source.game_data??source.gameData),shoe,round);
        }
        emit();return;
      }
      if (!/\/(show_poker|summary|show_win|wait|end)$/.test(name)) return;
      const data=roots.find(root=>tableId(root.table_id??root.tableId));
      if(!data)return;
      const table=getTable(tableId(data.table_id??data.tableId));
      const round=toNumber(roots.find(root=>root.round!=null)?.round);
      const shoe=String(roots.find(root=>root.shoe!=null)?.shoe??table.shoe);
      if(Number.isFinite(round))table.round=Math.max(table.round,round);
      if(name.endsWith('/wait')){
        const count=toNumber(roots.find(root=>root.count!=null)?.count);
        if(Number.isFinite(count)&&count>=0&&count<=120)table.deadline=Date.now()+count*1000;
        if(round>0&&table.cardRound>0&&round>table.cardRound){table.cards=[];table.cardRound=round;}
      }
      if(name.endsWith('/end')||name.endsWith('/show_win'))table.deadline=0;
      if(name.endsWith('/show_win')){
        const outcome=winner(roots.find(root=>root.winner!=null)?.winner);
        if(outcome&&round>0&&round>(table.lastRound||0)&&round>table.road.length){
          table.road=[...table.road,outcome].slice(-200);table.lastRound=round;
        }
      }
      if(name.endsWith('/show_poker')||name.endsWith('/summary')){
        const cards=roots.map(root=>hand(root.result)).find(Boolean);
        if(cards&&(!table.cardRound||!round||round>=table.cardRound||shoe!==table.cardShoe)){
          mergeCards(table,cards,shoe,round);latestTable=table.id;
        }
      }
      emit();
    }
    function watch(socket, url) {
      let dest;
      try {dest=new URL(url,location.href);} catch {return;}
      if(dest.protocol!=='wss:'||!/(^|\.)ofalive99\.net$/i.test(dest.hostname)||!/^\/game\/ws(?:\/|$)/i.test(dest.pathname))return;
      const reports=[];
      activeSocket=socket;
      tables.clear();latestTable='';pnl=null;emit();
      const send=socket.send;
      socket.send=function(data) {
        const packet=typeof data==='string'&&data.length<=12000?unpack(data):null;
        if(packet&&/\/bet\/history$/.test(nameOf(packet))){
          const b=packet.body??{};
          const current=day();
          reports.push({day:b.begin_at===current+'T00:00:00.000Z'&&b.end_at===current+'T23:59:59.000Z'?current:null});
          if(reports.length>32)reports.splice(0,reports.length-32);
        }
        return Reflect.apply(send,this,arguments);
      };
      let pending=Promise.resolve();
      socket.addEventListener('message',event=>{
        pending=pending.then(async()=>{
          if(activeSocket!==socket)return;
          const text=typeof event.data==='string'?event.data:event.data instanceof Blob?await event.data.text():
            event.data instanceof ArrayBuffer?new TextDecoder().decode(event.data):'';
          if(activeSocket===socket&&text.length<2000000)consume(unpack(text),reports);
        }).catch(()=>{});
      });
      socket.addEventListener('close',()=>{
        if(activeSocket!==socket)return;
        tables.clear();latestTable='';pnl=null;emit();
      },{once:true});
    }
    window.WebSocket = new Proxy(NativeSocket,{construct(target,args,newTarget){
      const socket=Reflect.construct(target,args,newTarget);
      watch(socket,args[0]);
      return socket;
    }});
  }
  function installMtObservation() {
    if (!isMt) return;
    const script = document.createElement('script');
    script.textContent = '('+observeMt.toString()+')('+JSON.stringify(feedEvent)+');';
    (document.head || document.documentElement).append(script);
    script.remove();
  }
  if (document.documentElement) installMtObservation();
  else {
    const observer = new MutationObserver(() => {
      if (document.documentElement) { observer.disconnect(); installMtObservation(); }
    });
    observer.observe(document,{childList:true});
  }

  const host = document.createElement('div');
  host.id = 'scarab-tz-controller';
  const shadow = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = `
    :host{position:fixed;inset:0;z-index:2147483647;pointer-events:none}
    button{pointer-events:auto;cursor:pointer;font:inherit}
    #toggle{position:absolute;right:16px;bottom:max(22px,env(safe-area-inset-bottom));
      width:58px;height:58px;border-radius:50%;border:1px solid #e8bf6f;background:#18140f;
      color:#f3d28e;touch-action:none;box-shadow:0 4px 22px #0009;font:bold 25px system-ui}
    #toggle.mt{right:16px;bottom:max(34px,env(safe-area-inset-bottom));width:clamp(48px,13vw,56px);
      height:clamp(48px,13vw,56px);display:grid;place-items:center;border:2px solid #6CC8FF;
      background:#07131E;color:#EAF9FF;box-shadow:0 5px 10px #0008;font:900 10px system-ui}
    #toggle .matrix{display:grid;place-items:center;width:30px;height:30px;border-radius:7px;
      border:1px solid #4DA8D8;background:#071521;box-shadow:0 0 6px #57C7FF42}
    #toggle .matrix span{position:relative;display:grid;place-items:center;width:72%;height:72%;
      border:1px solid #6bcdff73;border-radius:5px;background:#14486638;letter-spacing:-.9px}
    #toggle .matrix span::after{content:'';position:absolute;bottom:13%;height:2px;width:46%;
      border-radius:1px;background:#53D1F5;box-shadow:0 0 4px #53D1F5}
    #toggle .connection{position:absolute;right:4px;top:4px;width:8px;height:8px;border-radius:50%;
      border:1px solid #fff;background:#788C9B}
    #toggle[data-live="true"] .connection{background:#36C46B}
    section.mt{background:#061019;border-color:#416C88;border-radius:9px}
    section{position:absolute;right:16px;bottom:max(92px,calc(env(safe-area-inset-bottom) + 75px));
      width:min(360px,calc(100vw - 32px));height:min(430px,calc(100dvh - 110px));
      pointer-events:auto;background:#151d2b;border:1px solid #766342;border-radius:14px;
      overflow:hidden;box-shadow:0 12px 35px #0008}
    iframe{display:block;width:100%;height:100%;border:0}
    #status{position:absolute;left:12px;right:12px;top:9px;color:#f5eee0;font:14px system-ui;
      background:#151d2b;margin:0;padding:8px}
    [hidden]{display:none!important}
  `;
  const panel = document.createElement('section');
  panel.id = 'panel';
  panel.hidden = true;
  panel.setAttribute('aria-label', '聖甲之心程式總控');
  const status = document.createElement('p');
  status.id = 'status';
  status.setAttribute('role', 'status');
  panel.append(status);

  const button = document.createElement('button');
  button.id = 'toggle';
  button.type = 'button';
  if (isMt) {
    button.className = 'mt';
    panel.className = 'mt';
    button.innerHTML = '<span class="matrix" aria-hidden="true"><span>MT</span></span><span class="connection" aria-hidden="true"></span>';
    button.setAttribute('aria-label', 'MT 多桌輔助');
    panel.setAttribute('aria-label', 'MT 多桌輔助');
  } else {
    button.textContent = '聖';
    button.setAttribute('aria-label', '聖甲之心程式總控');
  }
  function updateMtOrb() {
    if (isMt) button.dataset.live = String(Boolean(mtSnapshot?.tables?.length));
  }
  button.setAttribute('aria-controls', panel.id);
  button.setAttribute('aria-expanded', 'false');

  let frame;
  let timeout;
  const storageKey = 'scarab-shared-floating-v1';
  const canSync = typeof GM !== 'undefined' && Boolean(GM.getValue && GM.setValue && GM.xmlHttpRequest);
  async function exchange(code) {
    const response = await GM.xmlHttpRequest({
      url:origin+'/api/floating-license/join', method:'POST',
      headers:{'Content-Type':'application/json'}, data:JSON.stringify({code}), responseType:'text', timeout:12000
    });
    const result = JSON.parse(response.responseText);
    if (response.status !== 200 || !/^[A-Za-z0-9_-]{32}$/.test(result.token || '')) {
      throw Error(result.error || '無法同步授權');
    }
    return {token:result.token,mode:result.mode,scarab:result.scarab};
  }

  function open(value) {
    panel.hidden = !value;
    button.setAttribute('aria-expanded', String(value));
    if (!value) {
      clearTimeout(timeout);
      link?.close();
      link = undefined;
      frame?.remove();
      frame = undefined;
      return;
    }
    if (frame) return;
    status.hidden = false;
    status.textContent = '正在載入程式總控…';
    frame = document.createElement('iframe');
    frame.title = isMt ? 'MATRIX ASSIST' : '聖甲之心程式總控';
    frame.referrerPolicy = 'no-referrer';
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');
    const game = /^gs[ab]\.ofalive99\.net$/i.test(location.hostname);
    frame.src = origin + '/tz-floating-control-test.html?embed=1&site=' +
      (game ? 'mt' : 'tz') + '&sync=' + (canSync ? '1' : '0') + '&loaded=' + Date.now();
    panel.prepend(frame);
    timeout = setTimeout(() => {
      status.textContent = '總控頁無法載入。請關閉再開啟重試。';
      frame.remove();
      frame = undefined;
    }, 12000);
  }

  window.addEventListener('message', async event => {
    if (event.origin !== origin || event.source !== frame?.contentWindow) return;
    if (event.data?.type === 'scarab-floating-close') { open(false);return; }
    if (isMt && event.data?.type === 'scarab-floating-size' && Number.isFinite(event.data.height)) {
      const height = Math.max(130,Math.min(530,event.data.height));
      panel.style.height = `min(${height}px,calc(100dvh - 110px))`;
      return;
    }
    if (event.data?.type !== 'scarab-floating-ready') return;
    clearTimeout(timeout);
    status.hidden = true;
    if (!canSync || link) return;
    const target = frame;
    const channel = new MessageChannel();
    link = channel.port1;
    try {
      let existing = await GM.getValue(storageKey, null);
      if (frame !== target) return;
      link.onmessage = async ({data}) => {
        if (frame !== target) return;
        try {
          if (data?.type === 'mt-sync' && isMt && mtSnapshot) {
            link.postMessage({type:'mt-snapshot',snapshot:mtSnapshot});
          } else if (data?.type === 'activate' && /^[A-Za-z0-9_-]{32}$/.test(data.code || '')) {
            const state = await exchange(data.code);
            await GM.setValue(storageKey, state);
            existing = state;
            if (frame === target) link.postMessage({type:'state',state});
          } else if (data?.type === 'invalid') {
            const current = await GM.getValue(storageKey, null);
            if (current?.token && current.token === existing?.token) {
              await GM.setValue(storageKey, null);
              existing = null;
            }
          } else if (data?.type === 'settings') {
            const current = await GM.getValue(storageKey, null);
            if (current?.token) await GM.setValue(storageKey, {
              token:current.token,mode:['multi','auto'].includes(data.mode) ? data.mode : null,scarab:data.scarab === true
            });
          }
        } catch (error) {
          if (frame === target) link.postMessage({type:'sync-error',message:error.message});
        }
      };
      target.contentWindow.postMessage({type:'scarab-floating-link',state:existing},origin,[channel.port2]);
      if (mtSnapshot) link.postMessage({type:'mt-snapshot',snapshot:mtSnapshot});
    } catch (error) {
      status.hidden = false;
      status.textContent = '共享授權儲存無法使用。請確認 Userscripts 已更新。';
    }
  });
  button.addEventListener('click', () => {
    if (!frame) status.hidden = false;
    open(panel.hidden);
  });
  const positionKey = isMt ? 'scarab-mt-float-position-v1' : 'scarab-tz-float-position-v1';
  let drag;
  let suppressClick = false;

  function place(top) {
    const max = Math.max(8, window.innerHeight - button.offsetHeight - 8);
    const y = Math.min(max, Math.max(8, top));
    button.style.top = y + 'px';
    button.style.bottom = 'auto';
  }
  function restorePosition() {
    try {
      const saved = localStorage.getItem(positionKey);
      if (saved !== null && Number.isFinite(Number(saved))) place(Number(saved));
    } catch {}
  }
  button.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0) return;
    suppressClick = false;
    drag = {id:event.pointerId, start:event.clientY, top:button.getBoundingClientRect().top, moved:false};
    button.setPointerCapture(event.pointerId);
  });
  button.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    const distance = event.clientY - drag.start;
    if (!drag.moved && Math.abs(distance) < 6) return;
    drag.moved = true;
    place(drag.top + distance);
  });
  function finishDrag(event) {
    if (drag?.id !== event.pointerId) return;
    if (drag.moved) {
      suppressClick = true;
      try { localStorage.setItem(positionKey, String(button.getBoundingClientRect().top)); } catch {}
    }
    drag = undefined;
  }
  button.addEventListener('pointerup', finishDrag);
  button.addEventListener('pointercancel', finishDrag);
  button.addEventListener('click', event => {
    if (!suppressClick || event.detail === 0) return;
    event.stopImmediatePropagation();
    suppressClick = false;
  }, true);
  window.addEventListener('resize', restorePosition);
  shadow.append(style, panel, button);
  function mount() {
    if (!document.body || host.isConnected) return;
    document.body.append(host);
    restorePosition();
  }
  if (document.body) mount();
  else document.addEventListener('DOMContentLoaded',mount,{once:true});
})();
