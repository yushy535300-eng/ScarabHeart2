// ==UserScript==
// @name         聖甲之心｜TZ 程式總控
// @namespace    scarabheart
// @version      1.0.19
// @updateURL    https://scarabheart2.onrender.com/ScarabHeart-TZ-iPhone.meta.js
// @downloadURL  https://scarabheart2.onrender.com/ScarabHeart-TZ-iPhone.user.js
// @description  在 TZ 頁面開啟聖甲之心的程式授權與開關面板
// @match        https://tz6868.com/*
// @match        https://*.tz6868.com/*
// @match        https://gsb.ofalive99.net/*
// @match        https://gsa.ofalive99.net/*
// @match        https://scarabheart2.onrender.com/*
// @match        https://play.godeebxp.com/*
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
  let presencePending = false;
  const reportPresence = async () => {
    if (document.visibilityState !== 'visible' || presencePending || typeof GM === 'undefined') return;
    presencePending = true;
    try {
      const state = await GM.getValue('scarab-shared-floating-v1', null);
      if (!/^[A-Za-z0-9_-]{32}$/.test(state?.token || '')) return;
      await GM.xmlHttpRequest({
        url:origin+'/api/floating-license/presence',method:'POST',
        headers:{'Content-Type':'application/json'},data:JSON.stringify({token:state.token}),timeout:10000
      });
    } catch (_) {
      // Presence is independent of authorization and the game controls.
    } finally { presencePending = false; }
  };
  setInterval(reportPresence,30000);
  document.addEventListener('visibilitychange',reportPresence);
  addEventListener('pageshow',reportPresence);
  void reportPresence();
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
      for (const item of tools.values()) if (item.ready) sendToolData(item);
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
          if(changed){ table.road=[];table.roadSnapshot=false;table.lastRound=0;table.round=0; }
          table.shoe=shoe;
          if(Number.isFinite(round))table.round=Math.max(table.round,round);
          if(road.length>=table.road.length){table.road=road.slice(0,200);table.roadSnapshot=true;}
          const dealer=source.dealer??source.dealer_info??{};
          const label=dealer.nick_name??dealer.nickname??dealer.name??source.dealer_name;
          if(typeof label==='string'&&label.trim())table.dealer=label.slice(0,40);
          const history = hand(source.game_data??source.gameData);
          // Lobby metadata can advance to the betting round before its game_data
          // changes. It may seed a newly opened panel, but never starts a new hand.
          if(history?.some(Boolean) &&
             (!table.cardRound || (round === table.cardRound && (!shoe || shoe === table.cardShoe)))) {
            mergeCards(table,history,shoe,round);
          }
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
        // A new face-down show_poker packet marks the start of the reveal.
        // Some streams jump straight to visible cards. In that case mergeCards
        // starts a fresh hand before publishing any cards from the new round.
        const visible=cards?.some(Boolean);
        const poker=name.endsWith('/show_poker');
        const sameShoe=!shoe||!table.cardShoe||shoe===table.cardShoe;
        const knownRound=Number.isFinite(round)&&round>0;
        const staleRound=sameShoe&&knownRound&&table.cardRound>0&&round<table.cardRound;
        const staleShoe=table.shoe&&shoe&&shoe!==table.shoe&&table.cardShoe===table.shoe;
        if(cards&&(visible||(poker&&knownRound))&&!staleRound&&!staleShoe){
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
  async function startSharedCollector(site) {
    const setting = await GM.getValue('scarab-shared-floating-v1', null);
    if (!/^[A-Za-z0-9_-]{32}$/.test(setting?.token || '')) return;
    const hash = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(setting.token));
    const owner = Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,'0')).join('');
    const prefix = 'scarab-diagnostics-v14:'+owner+':';
    const key = prefix+site;
    const otherKey = prefix+(site === 'TZ' ? 'ATG' : 'TZ');
    const eventName = 'scarab-collector:' + crypto.randomUUID();
    const [response, restore, other] = await Promise.all([
      GM.xmlHttpRequest({url:origin+'/ScarabHeart-Console-Collector.js?v=1.5',
        method:'GET',responseType:'text',timeout:12000}),
      GM.getValue(key,''), GM.getValue(otherKey,'')
    ]);
    if(response.status!==200||!response.responseText.startsWith('/* ScarabHeart Console Collector 1.5'))return;
    const parseArchive = raw => {
      try {
        const report=JSON.parse(raw);
        return Array.isArray(report.events)?report.events.filter(row=>typeof row?.time==='string').slice(-12000):[];
      }catch{return [];}
    };
    let writeQueue=Promise.resolve();
    document.addEventListener(eventName, event => {
      const value=event.detail;
      if(value==='refresh'){
        void GM.getValue(otherKey,'').then(raw=>document.dispatchEvent(
          new CustomEvent(eventName+':archive',{detail:JSON.stringify(parseArchive(raw))}))).catch(()=>{});
        return;
      }
      if(typeof value!=='string'||value.length>800000)return;
      if(value!=='clear'&&!parseArchive(value).length)return;
      writeQueue=writeQueue.catch(()=>{}).then(async()=>{
        if(value==='clear'){await Promise.all([GM.setValue(key,''),GM.setValue(otherKey,'')]);return;}
        const snapshot=JSON.parse(value);
        const recent=await GM.getValue(key,'');
        const merged=new Map([...parseArchive(recent),...parseArchive(value)].map(row=>[
          row.id || [row.time,row.kind,row.seq].join('|'),row]));
        snapshot.events=[...merged.values()].sort((a,b)=>a.time.localeCompare(b.time)).slice(-12000);
        let output=JSON.stringify(snapshot);
        while(output.length>500000&&snapshot.events.length>1){
          const count=Math.max(1,Math.ceil(snapshot.events.length*.15));
          snapshot.events.splice(0,count);
          snapshot.retention.droppedEvents+=count;
          output=JSON.stringify(snapshot);
        }
        if(output.length<=500000)await GM.setValue(key,output);
      });
    });
    const configure=(name, snapshot, archive, currentSite) => {
      const emit=value=>document.dispatchEvent(new CustomEvent(name,{detail:value}));
      const storage={restore:snapshot,archive,site:currentSite,navigationOnly:currentSite==='TZ',
        save:emit,refresh:()=>emit('refresh'),clear:()=>{storage.archive=[];emit('clear');}};
      document.addEventListener(name+':archive',event=>{try{storage.archive=JSON.parse(event.detail);}catch(_){}});
      window.__SCARAB_COLLECTOR_STORAGE=storage;
    };
    const collector=document.createElement('script');
    collector.textContent='('+configure.toString()+')('+JSON.stringify(eventName)+','+
      JSON.stringify(restore)+','+JSON.stringify(parseArchive(other))+','+JSON.stringify(site)+');\n'+response.responseText;
    try{document.documentElement.append(collector);}finally{collector.remove();}
  }
  if (/(^|\.)tz6868\.com$/i.test(location.hostname)) {
    const collectTz=()=>{
      if(!document.getElementById('scarab-collector-panel'))void startSharedCollector('TZ').catch(()=>{});
    };
    window.addEventListener('focus',collectTz);
    if(document.body)collectTz();else document.addEventListener('DOMContentLoaded',collectTz,{once:true});
  }
  if (location.hostname === 'play.godeebxp.com') {
    const collectAtg=()=>void startSharedCollector('ATG').catch(()=>{});
    if(document.body)collectAtg();else document.addEventListener('DOMContentLoaded',collectAtg,{once:true});
    if (!/^\/egames\/[a-f0-9]{40}\/game\/$/i.test(location.pathname)) return;
    if (new URLSearchParams(location.search).get('gn') !== 'golden-seth') return;
    let starting = false, mounted = false, needsReload = false;
    const showStatus = (message, retry = false) => {
      let panel = document.getElementById('scarab-iphone-status');
      if (!panel) {
        panel = document.createElement('aside');
        panel.id = 'scarab-iphone-status';
        panel.setAttribute('role', 'status');
        panel.style.cssText = 'position:fixed;right:12px;top:max(12px,env(safe-area-inset-top));z-index:2147483647;max-width:min(290px,calc(100vw - 24px));padding:10px;border:1px solid #766342;border-radius:10px;background:#151d2b;color:#f3d28e;font:13px system-ui;';
        document.body.append(panel);
      }
      const label = document.createElement('span');
      label.textContent = message;
      const close = document.createElement('button');
      close.textContent = '×';
      close.setAttribute('aria-label','關閉狀態');
      close.onclick = () => panel.remove();
      panel.replaceChildren(label, close);
      if (retry) {
        const button = document.createElement('button');
        button.textContent = needsReload ? '重新整理' : '重試';
        button.onclick = needsReload ? () => location.reload() : run;
        panel.append(button);
      }
    };
    const start = async () => {
      const setting = await GM.getValue('scarab-shared-floating-v1', null);
      if (setting?.scarab !== true || !/^[A-Za-z0-9_-]{32}$/.test(setting.token || '')) { showStatus('聖甲之心未啟用或尚未完成授權', true); return; }
      const reply = await GM.xmlHttpRequest({
        url: origin+'/api/floating-license/check',method:'POST',
        headers:{'Content-Type':'application/json'},data:JSON.stringify({token:setting.token}),
        responseType:'text',timeout:12000
      });
      if (reply.status >= 500 || reply.status === 0) throw Error('授權服務暫時無法連線');
      if (reply.status !== 200 || JSON.parse(reply.responseText).programs?.['scarab-heart'] !== true) { showStatus('聖甲之心授權未通過', true); return; }
      const scripts = await Promise.all(['signal-data','signal-runtime'].map(async name => {
        const response = await GM.xmlHttpRequest({url:origin+'/__runtime/'+name+'.js',method:'GET',
          responseType:'text',timeout:12000});
        if (response.status !== 200) throw Error('訊號模組載入失敗');
        return response.responseText;
      }));
      const bridge = crypto.randomUUID();
      let lastSignalRequest = 0;
      const onRuleRequest = async event => {
        const room = String(event.detail || '');
        const now = Date.now();
        if (!/^[1-9][0-9]{0,5}$/.test(room) || now-lastSignalRequest<500) return;
        lastSignalRequest = now;
        try {
          const answer = await GM.xmlHttpRequest({url:origin+'/api/signals?game=golden-seth&room='+room,
            method:'GET',responseType:'text',timeout:8000});
          const rule = answer.status === 200 ? JSON.parse(answer.responseText) : null;
          document.dispatchEvent(new CustomEvent(bridge+':rule:'+room,{detail:JSON.stringify(rule)}));
        } catch {
          document.dispatchEvent(new CustomEvent(bridge+':rule:'+room,{detail:'null'}));
        }
      };
      document.addEventListener(bridge, onRuleRequest);
      const setup = (eventName, assetOrigin) => {
        window.__SC_GAME_CODE = 'golden-seth';
        window.__SCARAB_VISIBLE_SIGNAL = {assetOrigin,loadRule:(_game,room)=>new Promise(resolve=>{
          const replyName=eventName+':rule:'+room;
          const finish=event=>{clearTimeout(timer);document.removeEventListener(replyName,finish);try{resolve(event?JSON.parse(event.detail):null);}catch(_){resolve(null);}};
          const timer=setTimeout(finish,9000);
          document.addEventListener(replyName,finish,{once:true});
          document.dispatchEvent(new CustomEvent(eventName,{detail:room}));
        })};
      };
      const script = document.createElement('script');
      script.textContent='('+setup.toString()+')('+JSON.stringify(bridge)+','+JSON.stringify(origin)+');\n'+scripts.join('\n');
      try {
        needsReload = true;
        script.textContent += '\n;if(window.__SCARAB_SIGNALS && window.__SCARAB_SIGNAL_DATA) document.documentElement.dataset.scarabIphoneReady='+JSON.stringify(bridge)+';';
        document.documentElement.append(script);
        if (document.documentElement.dataset.scarabIphoneReady !== bridge) throw Error('訊號模組未完成初始化');
        mounted = true;
        document.getElementById('scarab-iphone-status')?.remove();
        window.addEventListener('pagehide', event => { if (!event.persisted) document.removeEventListener(bridge,onRuleRequest); });
      } finally {
        script.remove();
        delete document.documentElement.dataset.scarabIphoneReady;
        if (!mounted) document.removeEventListener(bridge,onRuleRequest);
      }
    };
    const run = async () => {
      if (starting || mounted) return;
      starting = true;
      showStatus('正在確認聖甲之心授權與訊號模組…');
      try { await start(); }
      catch (_) { showStatus('聖甲之心初始化失敗，請重試或重新整理遊戲頁', true); }
      finally { starting = false; }
    };
    if(document.body)run();else document.addEventListener('DOMContentLoaded',run,{once:true});
    return;
  }
  if (location.origin === origin) {
    if (location.pathname !== '/' || new URLSearchParams(location.search).get('tzScarabTest') !== '1') return;
    let checkId = 0;
    const check = async () => {
      const id = ++checkId;
      const status = document.documentElement.dataset;
      status.tzScarabTest = 'pending';
      try {
        const setting = await GM.getValue('scarab-shared-floating-v1', null);
        let result = 'unpaired';
        if (/^[A-Za-z0-9_-]{32}$/.test(setting?.token || '')) {
          const response = await GM.xmlHttpRequest({
            url: origin + '/api/floating-license/check', method: 'POST',
            headers: {'Content-Type': 'application/json'}, data: JSON.stringify({token:setting.token}),
            responseType: 'text', timeout: 12000
          });
          const allowed = response.status === 200 && JSON.parse(response.responseText).programs?.['scarab-heart'] === true;
          result = allowed ? (setting.scarab === true ? 'on' : 'off') : 'denied';
        }
        if (id === checkId) status.tzScarabTest = result;
      } catch {
        if (id === checkId) status.tzScarabTest = 'error';
      }
    };
    if (document.documentElement) void check();
    else document.addEventListener('DOMContentLoaded', check, {once:true});
    window.addEventListener('pageshow', check);
    window.addEventListener('focus', check);
    return;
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
    section.mt{height:min(240px,calc(100dvh - 110px));background:transparent;border:0;border-radius:9px;box-shadow:none}
    section{position:absolute;right:16px;bottom:max(92px,calc(env(safe-area-inset-bottom) + 75px));
      width:min(360px,calc(100vw - 32px));height:min(430px,calc(100dvh - 110px));
      pointer-events:auto;background:#151d2b;border:1px solid #766342;border-radius:14px;
      overflow:hidden;box-shadow:0 12px 35px #0008}
    iframe{display:block;width:100%;height:100%;border:0}
    .mt-tool{position:absolute;pointer-events:auto;max-width:calc(100vw - 16px);
      max-height:calc(100dvh - 20px);background:transparent;border:0;overflow:hidden;
      border-radius:var(--mt-radius);clip-path:inset(0 round var(--mt-radius));
      -webkit-clip-path:inset(0 round var(--mt-radius))}
    .mt-tool iframe{background:transparent}
    .mt-drag-handle{position:absolute;z-index:1;pointer-events:auto;touch-action:none;
      user-select:none;-webkit-user-select:none;cursor:grab}
    .mt-drag-handle:active{cursor:grabbing}
    #status{position:absolute;left:12px;right:12px;top:9px;color:#f5eee0;font:14px system-ui;
      background:#151d2b;margin:0;padding:8px}
    #toggle[aria-busy="true"] .connection{background:#e8bf6f;animation:scarab-pulse 850ms ease-in-out infinite alternate}
    @keyframes scarab-pulse{to{opacity:.25}}
    #mtNotice{position:absolute;bottom:94px;right:16px;max-width:calc(100vw - 32px);
      margin:0;padding:7px 10px;border-radius:7px;background:#0b2030;color:#eaf9ff;font:13px system-ui}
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
    button.hidden = true;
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
    return {token:result.token,mode:result.mode==='multi' ? 'multi' : null,scarab:result.scarab};
  }

  const toolOrigin = 'https://mt-assistant-web-v3.onrender.com';
  const tools = new Map();
  let selectedMtTable = '';
  let mainAuthorized = false;
  let mainPosition;
  let mtPending = false;
  let mainWanted = false;
  let preloadQueued = false;
  let noticeTimeout;
  const mtNotice=document.createElement('p');
  mtNotice.id='mtNotice';
  mtNotice.hidden=true;
  mtNotice.setAttribute('role','status');
  function mtNoticeText(message){
    clearTimeout(noticeTimeout);
    mtNotice.textContent=message;
    mtNotice.hidden=false;
    noticeTimeout=setTimeout(()=>{mtNotice.hidden=true;},3500);
  }
  function setMtPending(value){
    mtPending=value;
    button.setAttribute('aria-busy',String(value));
  }

  function sendToolData(item) {
    item.frame.contentWindow.postMessage({
      type:'scarab-mt-live',snapshot:mtSnapshot??{tables:[]},selectedTable:selectedMtTable
    },toolOrigin);
  }
  function placeTool(item,left,top,rect=item.surface.getBoundingClientRect()) {
    item.surface.style.left=Math.max(0,Math.min(window.innerWidth-rect.width,left))+'px';
    item.surface.style.top=Math.max(0,Math.min(window.innerHeight-rect.height,top))+'px';
  }
  function attachDragHandle(item) {
    const handle=document.createElement('div');
    handle.className='mt-drag-handle';
    handle.hidden=true;
    handle.setAttribute('aria-hidden','true');
    let drag;
    handle.addEventListener('pointerdown',event=>{
      if(!event.isPrimary||event.button!==0)return;
      drag={id:event.pointerId,x:event.clientX,y:event.clientY,rect:item.surface.getBoundingClientRect()};
      item.dragging=true;
      handle.setPointerCapture(event.pointerId);
      for(const other of tools.values())other.surface.style.zIndex=other===item?'4':'2';
    });
    handle.addEventListener('pointermove',event=>{
      if(drag?.id!==event.pointerId)return;
      placeTool(item,drag.rect.left+event.clientX-drag.x,drag.rect.top+event.clientY-drag.y,drag.rect);
    });
    const finish=event=>{
      if(drag?.id!==event.pointerId)return;
      drag=undefined;
      item.dragging=false;
      const rect=item.surface.getBoundingClientRect();
      placeTool(item,rect.left,rect.top,rect);
    };
    for(const type of ['pointerup','pointercancel','lostpointercapture'])handle.addEventListener(type,finish);
    item.surface.append(handle);
    return handle;
  }
  function updateDragHandle(item,rect) {
    if(!rect||![rect.x,rect.y,rect.width,rect.height].every(Number.isFinite)||rect.width<=0||rect.height<=0){
      item.handle.hidden=true;
      return;
    }
    const bounds=item.surface.getBoundingClientRect();
    const left=Math.max(0,rect.x),top=Math.max(0,rect.y);
    const width=Math.max(0,Math.min(rect.width,bounds.width-left));
    const height=Math.max(0,Math.min(rect.height,bounds.height-top));
    Object.assign(item.handle.style,{left:left+'px',top:top+'px',width:width+'px',height:height+'px'});
    item.handle.hidden=width===0||height===0;
  }
  function hideMain() {
    mainWanted=false;
    setMtPending(false);
    button.setAttribute('aria-expanded','false');
    const item=tools.get('main');
    if(item)item.surface.style.visibility='hidden';
  }
  function preloadMain() {
    if(preloadQueued||frame||button.hidden)return;
    preloadQueued=true;
    const start=()=>{
      preloadQueued=false;
      if(!frame&&!button.hidden)open(true);
    };
    if(typeof window.requestIdleCallback==='function')window.requestIdleCallback(start,{timeout:700});
    else setTimeout(start,150);
  }
  function removeTool(tool) {
    const item=tools.get(tool);
    clearTimeout(item?.loadTimeout);
    const target=item?.surface;
    if(tool==='main'&&target){
      const rect=target.getBoundingClientRect();
      mainPosition={left:rect.left,top:rect.top};
      button.setAttribute('aria-expanded','false');
      setMtPending(false);
    }
    target?.remove();
    tools.delete(tool);
    if(!tools.size&&panel.hidden)open(false);
  }
  let visibilityCheck = 0;
  async function syncMtOrbVisibility() {
    if (!isMt || !canSync) return;
    const id=++visibilityCheck;
    let state;
    try { state=await GM.getValue(storageKey,null); } catch { return; }
    if(id!==visibilityCheck)return;
    const visible=state?.mode==='multi'&&/^[A-Za-z0-9_-]{32}$/.test(state.token||'');
    button.hidden=!visible;
    if(!visible){
      mainAuthorized=false;
      for(const tool of [...tools.keys()])removeTool(tool);
      if(frame)open(false);
      hideMain();
    } else preloadMain();
  }
  function toggleTool(tool) {
    if(tools.has(tool)){removeTool(tool);return;}
    const child=document.createElement('iframe');
    const surface=document.createElement('div');
    surface.className='mt-tool';
    surface.style.setProperty('--mt-radius',tool==='main'?'clamp(4px, 1.6vw, 9px)':tool==='cards'?'10px':'9px');
    surface.append(child);
    child.title=tool==='main'?'MATRIX ASSIST':tool==='cards'?'V38 四式算牌':'終值奇偶模型';
    child.referrerPolicy='no-referrer';
    child.setAttribute('sandbox','allow-scripts allow-same-origin');
    const width=tool==='main'?Math.min(520,window.innerWidth-20):tool==='cards'?340:300;
    surface.style.width=width+'px';
    surface.style.height='220px';
    surface.style.visibility='hidden';
    surface.style.zIndex=String(2+tools.size);
    child.src=toolOrigin+'/?scarabFloating=1&scarabHost='+encodeURIComponent(location.origin)+
      (tool==='main'?'':'&scarabTool='+tool);
    const item={frame:child,surface,ready:false,measured:false};
    item.handle=attachDragHandle(item);
    item.loadTimeout=setTimeout(()=>{
      if(tools.get(tool)!==item)return;
      if(tool!=='main'||mainWanted)mtNoticeText('面板尚未載入，請再點一次。');
      removeTool(tool);
    },15000);
    tools.set(tool,item);
    shadow.append(surface);
    if(tool==='main'){
      panel.hidden=true;
      placeTool(item,mainPosition?.left??window.innerWidth-width-10,mainPosition?.top??window.innerHeight-330);
    }else placeTool(item,window.innerWidth-width-12,115+32*(tools.size-1));
  }
  function revealTool(tool,item){
    if(!item.ready||!item.measured)return;
    clearTimeout(item.loadTimeout);
    if(tool==='main'){
      item.surface.style.visibility=mainWanted?'visible':'hidden';
      button.setAttribute('aria-expanded',String(mainWanted));
      setMtPending(false);
    }else item.surface.style.visibility='visible';
  }
  function handleToolMessage(event) {
    if(event.origin!==toolOrigin)return false;
    const found=[...tools.entries()].find(([,item])=>item.frame.contentWindow===event.source);
    if(!found)return false;
    const [tool,item]=found, data=event.data;
    if(data?.type==='scarab-mt-original-ready'){
      item.ready=true;
      sendToolData(item);
      revealTool(tool,item);
    }else if(data?.type==='scarab-mt-original-size'&&Number.isFinite(data.height)&&data.height>0){
      const rect=item.surface.getBoundingClientRect();
      item.surface.style.height=Math.min(620,Math.ceil(data.height))+'px';
      item.measured=true;
      updateDragHandle(item,data.handle);
      revealTool(tool,item);
      if(!item.dragging)placeTool(item,rect.left,rect.top);
    }else if(data?.type==='scarab-mt-original-drag'&&Number.isFinite(data.dx)&&Number.isFinite(data.dy)){
      const rect=item.surface.getBoundingClientRect();
      placeTool(item,rect.left+data.dx,rect.top+data.dy);
      for(const other of tools.values())other.surface.style.zIndex=other===item?'4':'2';
    }else if(tool==='main'&&data?.type==='scarab-mt-original-sync'){
      sendToolData(item);
    }else if(tool==='main'&&data?.type==='scarab-mt-original-tool'&&['cards','parity'].includes(data.tool)){
      toggleTool(data.tool);
    }else if(tool==='main'&&data?.type==='scarab-mt-original-table'){
      const table=data.tableId;
      if(typeof table==='string'&&/^(BAG|BAV|SBG)[A-Z0-9_]{1,23}$/.test(table))selectedMtTable=table;
      for(const child of tools.values())if(child!==item&&child.ready)sendToolData(child);
    }else if(data?.type==='scarab-mt-original-close'){
      if(tool==='main')hideMain();
      else removeTool(tool);
    }
    return true;
  }

  function open(value) {
    panel.hidden = isMt || !value;
    if(!isMt)button.setAttribute('aria-expanded', String(value));
    if (!value) {
      if(isMt)hideMain();
      if (isMt && tools.size && frame) return;
      clearTimeout(timeout);
      link?.close();
      link = undefined;
      frame?.remove();
      frame = undefined;
      return;
    }
    if (frame) return;
    if (isMt) panel.style.removeProperty('height');
    status.hidden = false;
    status.textContent = '正在載入程式總控…';
    frame = document.createElement('iframe');
    frame.title = isMt ? 'MATRIX ASSIST' : '聖甲之心程式總控';
    frame.referrerPolicy = 'no-referrer';
    frame.setAttribute('sandbox', isMt ? 'allow-scripts allow-same-origin' : 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox');
    const game = /^gs[ab]\.ofalive99\.net$/i.test(location.hostname);
    frame.src = origin + '/tz-floating-control-test.html?embed=1&site=' +
      (game ? 'mt' : 'tz') + '&sync=' + (canSync ? '1' : '0') + '&direct='+(isMt?'1':'0')+'&loaded=' + Date.now();
    panel.prepend(frame);
    timeout = setTimeout(() => {
      status.textContent = '總控頁無法載入。請關閉再開啟重試。';
      if(isMt&&mainWanted){hideMain();mtNoticeText('連線逾時，請再點一次。');}
      frame.remove();
      frame = undefined;
    }, 12000);
  }

  window.addEventListener('message', async event => {
    if (isMt&&handleToolMessage(event))return;
    if (event.origin !== origin || event.source !== frame?.contentWindow) return;
    if (event.data?.type === 'scarab-floating-close') { open(false);return; }
    if(isMt&&event.data?.type==='scarab-floating-drag'&&Number.isFinite(event.data.dx)&&Number.isFinite(event.data.dy)){
      const rect=panel.getBoundingClientRect();
      panel.style.left=Math.max(0,Math.min(window.innerWidth-rect.width,rect.left+event.data.dx))+'px';
      panel.style.top=Math.max(0,Math.min(window.innerHeight-rect.height,rect.top+event.data.dy))+'px';
      panel.style.right='auto';
      panel.style.bottom='auto';
      return;
    }
    if(isMt&&event.data?.type==='scarab-floating-tool'&&['cards','parity'].includes(event.data.tool)){
      toggleTool(event.data.tool);return;
    }
    if(isMt&&event.data?.type==='scarab-floating-main'){
      mainAuthorized=true;
      if(!tools.has('main')&&!button.hidden)toggleTool('main');
      return;
    }
    if(isMt&&event.data?.type==='scarab-floating-unavailable'){
      if(mainWanted)mtNoticeText('請到 TZ 主頁確認共用授權。');
      hideMain();
      open(false);
      return;
    }
    if(isMt&&event.data?.type==='scarab-floating-tools-off'){
      mainAuthorized=false;
      for(const tool of [...tools.keys()])removeTool(tool);
      return;
    }
    if(isMt&&event.data?.type==='scarab-floating-table'){
      const table=event.data.tableId;
      if(typeof table==='string'&&/^(BAG|BAV|SBG)[A-Z0-9_]{1,23}$/.test(table))selectedMtTable=table;
      for(const item of tools.values())if(item.ready)sendToolData(item);
      return;
    }
    if (isMt && event.data?.type === 'scarab-floating-size' && Number.isFinite(event.data.height)) {
      const height = Math.max(1,Math.min(530,event.data.height));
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
            if(!isMt&&!document.getElementById('scarab-collector-panel'))void startSharedCollector('TZ').catch(()=>{});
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
              token:current.token,mode:data.mode==='multi' ? data.mode : null,scarab:data.scarab === true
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
      if(isMt){if(mainWanted)mtNoticeText('無法讀取授權，請重新開啟。');open(false);}
    }
  });
  button.addEventListener('click', () => {
    if(button.hidden)return;
    if(isMt){
      if(mainWanted){hideMain();return;}
      mainWanted=true;
      const item=tools.get('main');
      if(item?.ready&&item.measured){revealTool('main',item);return;}
      setMtPending(true);
      if(!item&&frame&&mainAuthorized)toggleTool('main');
      else if(!frame)open(true);
      return;
    }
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
  window.addEventListener('resize', () => {
    restorePosition();
    for(const item of tools.values()){
      const rect=item.surface.getBoundingClientRect();
      placeTool(item,rect.left,rect.top);
    }
  });
  shadow.append(style, panel, button, mtNotice);
  function mount() {
    if (!document.body || host.isConnected) return;
    document.body.append(host);
    restorePosition();
    if(isMt){
      void syncMtOrbVisibility();
      window.addEventListener('pageshow',syncMtOrbVisibility);
      window.addEventListener('focus',syncMtOrbVisibility);
      document.addEventListener('visibilitychange',()=>{
        if(document.visibilityState==='visible')void syncMtOrbVisibility();
      });
    }
  }
  if (document.body) mount();
  else document.addEventListener('DOMContentLoaded',mount,{once:true});
})();
