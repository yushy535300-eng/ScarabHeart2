// ==UserScript==
// @name         MATRIX ASSIST｜百家多桌輔助
// @namespace    scarabheart
// @version      1.0.42
// @updateURL    https://scarabheart2.onrender.com/ScarabHeart-TZ-iPhone.meta.js
// @downloadURL  https://scarabheart2.onrender.com/ScarabHeart-TZ-iPhone.user.js
// @description  MATRIX ASSIST｜MT・DG 專屬多桌輔助系統
// @match        https://tz6868.com/*
// @match        https://*.tz6868.com/*
// @match        https://gsb.ofalive99.net/*
// @match        https://gsa.ofalive99.net/*
// @match        https://*.ahsy114.com/ddnewpc/*
// @match        https://*.ahsy114.com/ddnewwap/*
// @match        https://*.dingdangmail.com/*
// @match        https://*.20299999.com/ddnewpc/*
// @match        https://*.20299999.com/ddnewwap/*
// @match        https://*.ywjxi.com/ddnewpc/*
// @match        https://*.ywjxi.com/ddnewwap/*
// @run-at       document-start
// @grant        GM.getValue
// @grant        GM.setValue
// @grant        GM.xmlHttpRequest
// @inject-into  content
// @connect      scarabheart2.onrender.com
// ==/UserScript==

(() => {
  'use strict';
  const knownDgLauncher=/^new-dd(?:-[a-z0-9]+)*\.(?:ahsy114\.com|20299999\.com|dingdangmail\.com|ywjxi\.com)$/i.test(location.hostname);
  const isDgGame=(knownDgLauncher&&/^\/(?:ddnewpc|ddnewwap)\//i.test(location.pathname))||
    /^[a-z0-9-]+-dd-cn\.dingdangmail\.com$/i.test(location.hostname);
  if ((!isDgGame && window.top !== window) || document.getElementById('scarab-tz-controller')) return;

  const origin = 'https://scarabheart2.onrender.com';
  let dgSnapshot = null;
  if (isDgGame) {
    function observeDgRoads(eventName) {
      function mtCardRank(cardId) {
        if (!Number.isFinite(cardId) || cardId <= 0) return null;
        const rank = ((Math.trunc(cardId) - 1) % 13) + 1;
        if (rank === 1) return "A";
        if (rank === 11) return "J";
        if (rank === 12) return "Q";
        if (rank === 13) return "K";
        return String(rank);
      }
      function parsePokerFace(token) {
        const value = String(token || "").trim().toUpperCase();
        if (!value) return null;
        if (value === "A" || value === "J" || value === "Q" || value === "K") return value;
        const n = Number(value);
        if (!Number.isFinite(n) || n <= 0) return null;
        if (n > 13) return mtCardRank(n);
        if (n === 1) return "A";
        if (n === 11) return "J";
        if (n === 12) return "Q";
        if (n === 13) return "K";
        return String(n);
      }

      const NativeSocket = window.WebSocket;
      if (typeof NativeSocket !== 'function') return;
      const decodeText = new TextDecoder();
      const tables = new Map();
      function fields(bytes, visit) {
        let pos = 0;
        function number() {
          let value = 0, scale = 1;
          for (let i=0;i<10 && pos<bytes.length;i++){
            const byte=bytes[pos++];
            value+=(byte&127)*scale;
            if(!(byte&128))return value;
            scale*=128;
          }
          throw Error('invalid integer');
        }
        while(pos<bytes.length){
          const key=number(), wire=key%8, id=Math.floor(key/8);
          if(!id)throw Error('invalid field');
          if(wire===0){visit(id,wire,number());continue;}
          const size=wire===2?number():wire===1?8:wire===5?4:-1;
          if(size<0||size>bytes.length-pos)throw Error('invalid size');
          if(wire===1||wire===2)visit(id,wire,bytes.subarray(pos,pos+size));
          pos+=size;
        }
      }
      const reportDay=()=>new Date(Date.now()+8*3600000).toISOString().slice(0,10);
      function readReport(bytes,request){
        let command=0, code=-1, lobby=0, table=0, type=0, records=false, objectBytes;
        const list=[],totals=[];
        fields(bytes,(id,wire,value)=>{
          if(wire===0){
            if(id===1)command=value;
            if(id===3)code=value;
            if(id===4)lobby=value;
            if(id===6)table=value;
            if(id===10)type=value;
          }
          if(wire===2&&id===12&&list.length<5&&value.length<=32)list.push(decodeText.decode(value));
          if(wire===2&&id===14&&value.length<=262144)objectBytes=value;
          if(!request&&id===9&&(wire===1||wire===2)&&value.length%8===0&&value.length<=24){
            const data=new DataView(value.buffer,value.byteOffset,value.byteLength);
            for(let offset=0;offset<value.length;offset+=8)totals.push(data.getFloat64(offset,true));
          }
        });
        if(command!==13||type!==1||lobby||table||list.length!==4||list[0]!==''||
           list[1]!==''||list[2]!=='12'||list[3]!=='1')return null;
        if(request)return objectBytes&&decodeText.decode(objectBytes)==='1'?true:null;
        if(code!==0||totals.length!==3||!totals.every(Number.isFinite)||!objectBytes)return null;
        try{records=Array.isArray(JSON.parse(decodeText.decode(objectBytes))?.records);}catch(_){}
        return records?{value:totals[2]}:null;
      }
      function asBytes(data){
        if(data instanceof ArrayBuffer)return new Uint8Array(data);
        if(ArrayBuffer.isView(data))return new Uint8Array(data.buffer,data.byteOffset,data.byteLength);
        return null;
      }
      function parseRoad(roads) {
        return roads.slice(0,120).reverse().map(value=>{
          const parts=value.split('#',2), number=Number(parts[1]??parts[0]);
          return Number.isInteger(number)&&number>=1&&number<=12
            ? (number<=4?'莊':number<=8?'閒':'和') : null;
        }).filter(Boolean);
      }
      function readHand(poker, shoe, round) {
        if(!Number.isSafeInteger(shoe)||shoe<=0||!Number.isSafeInteger(round)||round<=0)return undefined;
        try{
          const payload=JSON.parse(poker);
          const cards=value=>{
            if(typeof value!=='string'||value.length>24)return null;
            const ranks=value.split('-');
            if(ranks.length>3)return null;
            const decoded=ranks.filter(rank=>rank!==''&&rank!=='0').map(rank=>
              /^(?:[AJQK]|[1-9]|[1-4][0-9]|5[0-2])$/i.test(rank)?parsePokerFace(rank):null);
            return decoded.includes(null)?null:decoded;
          };
          const player=cards(payload?.player),banker=cards(payload?.banker);
          return player&&banker?{shoe,round,player,banker}:undefined;
        }catch(_){return undefined;}
      }
      function mergeHand(previous, incoming) {
        if(!previous||previous.shoe!==incoming.shoe||previous.round!==incoming.round)return incoming;
        const keep=(before,after)=>after.length<before.length&&after.every((card,i)=>card===before[i])?before:after;
        return {...incoming,player:keep(previous.player,incoming.player),banker:keep(previous.banker,incoming.banker)};
      }
      function readGameRef(value) {
        const ref=decodeText.decode(value);
        return /^\d{4,20}R\d{1,7}$/i.test(ref)?ref.toUpperCase():'';
      }
      function referenceMatches(ref, tableId, table){
        if(!ref||!table)return false;
        if(ref===table.gameRef)return true;
        // DG renders an identifier composed of the table, zero-padded shoe and R-round.
        const match=/^(\d+)(\d{4})R(\d{4})$/.exec(ref);
        return Boolean(match&&Number(match[1])===tableId&&Number(match[2])===table.shoe&&
          Number(match[3])%1000===table.round);
      }
      function applyDealEnvelope(bytes, depth=0){
        if(depth>2||bytes.length>32768)return false;
        let cmd=0,key=0,ref='';
        const segments=[];
        try{
          fields(bytes,(id,wire,value)=>{
            if(wire===0&&id===1)cmd=value;
            if(wire===0&&id===6)key=value;
            if(wire===2&&id!==2&&value.length<=4096&&segments.length<24){
              if(id===5&&value.length<=32)ref=readGameRef(value)||ref;
              if(value.length>=2)segments.push(value);
            }
          });
        }catch(_){return false;}
        if((cmd===1002||cmd===1003)&&referenceMatches(ref,key,tables.get(key))){
          const current=tables.get(key);
          const hands=[];
          for(const value of segments){
            const text=decodeText.decode(value);
            for(const match of text.matchAll(/\{[^{}]{1,1022}\}/g)){
              const hand=readHand(match[0],current.shoe,current.round);
              if(hand&&(hand.player.length||hand.banker.length))hands.push(hand);
            }
          }
          if(hands.length===1){
            tables.set(key,{...current,gameRef:ref,hand:mergeHand(current.hand,hands[0])});
            return true;
          }
        }
        if(depth===2)return false;
        let changed=false;
        for(const child of segments)if(child[0]!==123&&applyDealEnvelope(child,depth+1))changed=true;
        return changed;
      }
      function consume(bytes) {
        let cmd=0,currentId=0,gameRef='',cardObject;
        const snapshots=[],roadUpdate=[];
        fields(bytes,(id,wire,value)=>{
          if(wire===0&&id===1)cmd=value;
          if(wire===0&&id===6)currentId=value;
          if(wire===2&&id===5&&value.length<=32)gameRef=readGameRef(value);
          if(wire===2&&id===14&&value.length<=1024)cardObject=value;
          if(wire===2&&id===12&&roadUpdate.length<120&&value.length<64)roadUpdate.push(value);
          if(wire===2&&id===17&&snapshots.length<100)snapshots.push(value);
        });
        let changed=false;
        if(cmd===1004&&tables.has(currentId)&&roadUpdate.length){
          const table=tables.get(currentId);
          tables.set(currentId,{...table,road:parseRoad(roadUpdate.map(value=>decodeText.decode(value)))});
          changed=true;
        }
        for(const bytes of snapshots){
          let key=0,id='',game=0,round,shoe,poker,tableGameRef='';
          const roads=[];
          fields(bytes,(field,wire,value)=>{
            if(wire===0&&field===1)key=value;
            if(wire===0&&field===2)shoe=value;
            if(wire===0&&field===3)round=value;
            if(wire===0&&field===18)game=value;
            if(wire===2&&field===7&&value.length<=1024)poker=decodeText.decode(value);
            if(wire===2&&field===10&&roads.length<120&&value.length<64)roads.push(decodeText.decode(value));
            if(wire===2&&field===11&&value.length<=32)tableGameRef=readGameRef(value);
            if(wire===2&&field===12&&value.length<20)id=decodeText.decode(value).toUpperCase();
          });
          if(!key||!Number.isSafeInteger(key))continue;
          const old=tables.get(key);
          if((!old&&game!==1)||(game&&game!==1))continue;
          id=id||old?.id||'';
          if(!/^[A-Z]{1,4}\d{1,5}$/.test(id))continue;
          const sameShoe=old&&(shoe==null||old.shoe===shoe);
          if(!old&&tables.size>=100)continue;
          const ref=tableGameRef||(currentId===key?gameRef:'');
          const sameContext=sameShoe&&((ref&&ref===old.gameRef)||
            (!ref&&Number.isSafeInteger(round)&&round===old.round));
          const resolvedShoe=shoe??old?.shoe;
          const resolvedRound=round??old?.round;
          let hand=sameShoe?old.hand:undefined;
          if(poker!==undefined&&((shoe!=null&&round!=null)||sameContext)){
            const incoming=readHand(poker,resolvedShoe,resolvedRound);
            if(incoming&&(incoming.player.length||incoming.banker.length))hand=mergeHand(hand,incoming);
          }
          tables.set(key,{id,shoe:resolvedShoe,round:resolvedRound,hand,
            gameRef:ref||(sameShoe&&resolvedRound===old.round?old.gameRef:''),
            road:roads.length?parseRoad(roads):sameShoe?old.road:[]});
          changed=true;
        }
        const current=tables.get(currentId);
        if(cardObject&&referenceMatches(gameRef,currentId,current)&&[1002,1003].includes(cmd)){
          const hand=readHand(decodeText.decode(cardObject),current.shoe,current.round);
          if(hand&&(hand.player.length||hand.banker.length)){
            tables.set(currentId,{...current,hand:mergeHand(current.hand,hand)});
            changed=true;
          }
        }
        if(applyDealEnvelope(bytes))changed=true;
        if(changed)document.dispatchEvent(new CustomEvent(eventName,{detail:JSON.stringify([...tables.values()])}));
      }
      window.WebSocket=new Proxy(NativeSocket,{construct(target,args,newTarget){
        const socket=Reflect.construct(target,args,newTarget);
        let url;
        try{url=new URL(String(args[0]),location.href);}catch(_){return socket;}
        // Match the DG hosts used by the existing multitable application.
        const dgSocketHost=/(?:^|\.)(?:kindlestone\.com|taxyss\.com|ahsy114\.com|ywjxi\.com|20299999\.com|dingdangmail\.com)$/i;
        if(url.protocol!=='wss:'||!(dgSocketHost.test(url.hostname)||url.hostname===location.hostname))return socket;
        let queue=Promise.resolve();
        const pending=[];
        const nativeSend=socket.send;
        socket.send=function(data){
          const result=Reflect.apply(nativeSend,this,arguments);
          try{
            const bytes=asBytes(data);
            if(bytes?.length<=12000&&readReport(bytes,true)){
              pending.push({day:reportDay(),at:Date.now()});
              if(pending.length>4)pending.shift();
            }
          }catch(_){}
          return result;
        };
        socket.addEventListener('message',event=>{
          const data=event.data;
          const raw=asBytes(data);
          if(!((raw&&raw.byteLength<=1000000)||(data instanceof Blob&&data.size<=1000000)))return;
          queue=queue.then(async()=>{
            const bytes=raw??new Uint8Array(await data.arrayBuffer());
            if(pending.length){
              const report=readReport(bytes,false);
              if(report){
                const known=pending.shift();
                if(known.day===reportDay()&&Date.now()-known.at<=15000)
                  document.dispatchEvent(new CustomEvent(eventName+':pnl',{detail:JSON.stringify({...report,day:known.day})}));
              }
            }
            consume(bytes);
          }).catch(()=>{});
        });
        socket.addEventListener('close',()=>{pending.length=0;});
        return socket;
      }});
    }
    function observeDgTableLabels(eventName) {
      const prototype = window.CanvasRenderingContext2D?.prototype;
      if (!prototype) return;
      const rendered = new Map();
      const isTableLabel = /^(?:百家樂|百家|Baccarat)\s*([A-Z]{1,3}\d{2,4})$/i;
      for (const method of ['fillText','strokeText']) {
        const original = prototype[method];
        if (typeof original !== 'function') continue;
        prototype[method] = function (text) {
          const result = Reflect.apply(original,this,arguments);
          const match = typeof text === 'string' && text.length <= 32 && isTableLabel.exec(text.trim());
          if (match && this.canvas?.isConnected) {
            const id = match[1].toUpperCase();
            if (!rendered.has(id) && rendered.size >= 80) rendered.delete(rendered.keys().next().value);
            rendered.set(id,Date.now());
          }
          return result;
        };
      }
      let last = '';
      window.setInterval(()=>{
        const now=Date.now();
        for(const [id,seen] of rendered)if(now-seen>15000)rendered.delete(id);
        const value=JSON.stringify([...rendered.keys()].sort());
        if(value===last)return;
        last=value;
        document.dispatchEvent(new CustomEvent(eventName,{detail:value}));
      },500);
    }
    let canvasTables = [], roadTables = [], dgReport = null;
    const roadEvent='scarab-dg-visible-roads-v1';
    document.addEventListener(roadEvent+':pnl',event=>{
      try{
        const data=JSON.parse(event.detail);
        if(Number.isFinite(data?.value)&&/^\d{4}-\d{2}-\d{2}$/.test(data.day)){
          dgReport=data;
          publishDgSnapshot();
        }
      }catch(_){}
    });
    document.addEventListener(roadEvent,event=>{
      try{
        const next=JSON.parse(event.detail);
        if(!Array.isArray(next))return;
        roadTables=next.slice(0,100).filter(x=>x&&/^[A-Z]{1,4}\d{1,5}$/.test(x.id)&&Array.isArray(x.road));
        publishDgSnapshot();
      }catch(_){}
    });
    const canvasEvent = 'scarab-dg-visible-tables-v1';
    document.addEventListener(canvasEvent,event=>{
      try{
        const ids=JSON.parse(event.detail);
        if(!Array.isArray(ids))return;
        canvasTables=ids.slice(0,80).filter(id=>typeof id==='string'&&/^[A-Z]{1,3}\d{2,4}$/.test(id));
        publishDgSnapshot();
      }catch(_){}
    });
    function installDgCanvasObserver(){
      const script=document.createElement('script');
      script.textContent='('+observeDgRoads.toString()+')('+JSON.stringify(roadEvent)+');\n'+
        '('+observeDgTableLabels.toString()+')('+JSON.stringify(canvasEvent)+');';
      document.documentElement.append(script);
      script.remove();
    }
    if(document.documentElement)installDgCanvasObserver();
    else document.addEventListener('DOMContentLoaded',installDgCanvasObserver,{once:true});
    function publishDgSnapshot(){
      const current=new Map(roadTables.map(table=>[table.id,table]));
      for(const id of canvasTables)if(!current.has(id))current.set(id,{id,road:[]});
      dgSnapshot={tables:[...current.values()].slice(0,100),pnl:dgReport};
      for(const item of tools.values())if(item.ready)sendToolData(item);
      updateMtOrb();
    }
  }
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
  const usesInlineTools = isMt || isDgGame;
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
    #toggle{padding:0;box-sizing:border-box} #toggle .brand-logo{display:block;width:100%;height:100%;object-fit:contain;border-radius:50%;pointer-events:none}
    #toggle .matrix{display:grid;place-items:center;width:30px;height:30px;border-radius:7px;
      border:1px solid #4DA8D8;background:#071521;box-shadow:0 0 6px #57C7FF42}
    #toggle .matrix span{position:relative;display:grid;place-items:center;width:72%;height:72%;
      border:1px solid #6bcdff73;border-radius:5px;background:#14486638;letter-spacing:-.9px}
    #toggle .matrix span::after{content:'';position:absolute;bottom:13%;height:2px;width:46%;
      border-radius:1px;background:#53D1F5;box-shadow:0 0 4px #53D1F5}
    #toggle .connection{position:absolute;right:4px;top:4px;width:8px;height:8px;border-radius:50%;
      border:1px solid #fff;background:#788C9B}
    #toggle[data-live="true"] .connection{background:#36C46B}
    section:not(.mt){width:min(310px,calc(100vw - 24px));height:min(450px,calc(100dvh - 110px));background:transparent;border:0;border-radius:22px;box-shadow:none;padding:0;overflow:hidden}
    section.mt{height:min(240px,calc(100dvh - 110px));background:transparent;border:0;border-radius:9px;box-shadow:none}
    section{position:absolute;right:16px;bottom:max(92px,calc(env(safe-area-inset-bottom) + 75px));
      width:min(360px,calc(100vw - 32px));height:min(430px,calc(100dvh - 110px));
      pointer-events:auto;background:#151d2b;border:1px solid #766342;border-radius:14px;
      overflow:hidden;box-shadow:0 12px 35px #0008}
    iframe{display:block;width:100%;height:100%;border:0;background:transparent}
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
  panel.setAttribute('aria-label', 'MATRIX ASSIST');
  const status = document.createElement('p');
  status.id = 'status';
  status.setAttribute('role', 'status');
  panel.append(status);

  const button = document.createElement('button');
  button.id = 'toggle';
  button.type = 'button';
  if (usesInlineTools) {
    button.className = 'mt';
    button.hidden = true;
    panel.className = 'mt';
    button.innerHTML = '<span class="matrix" aria-hidden="true"><span>'+ (isDgGame?'DG':'MT') +'</span></span><span class="connection" aria-hidden="true"></span>';
    button.setAttribute('aria-label', (isDgGame?'DG':'MT')+' 多桌輔助');
    panel.setAttribute('aria-label', (isDgGame?'DG':'MT')+' 多桌輔助');
  } else {
    button.textContent = '聖';
    button.setAttribute('aria-label', 'MATRIX ASSIST');
  }
  const logo=document.createElement('img');
  logo.className='brand-logo';logo.alt='';logo.draggable=false;logo.src='data:image/webp;base64,UklGRpAFAABXRUJQVlA4WAoAAAAQAAAALwAALwAAQUxQSBQBAAART6CgjSQ1dSKY7yEiAjB/dfsRwLG2PZXyZdhAksv0jNcuLU7p0jq0DrWnv/bvN/LBCiL6r7Bt24bq7ifw02a0eXy81bEG8XT76kdExJ124kMPvyToLjp0K5zesCHzKNF+31aCfb2WREtfq5BU78rbLyRdg9xFMgB6X4j6CtAfjD0DtCqGywDm7l25u8ie0iXnvTGsOZLtC1nzgTX4YC1y1l7Bui9pFev9/3HPf1Ow7nPW3gdr8cAa7LOaw5rjsrWKc690zlkoXJA/APfxbgHuulAADqi7AtAq084tAOiLtJ4C0ltkB/RBHedWFfxaT3Ezg7DWV8yORSTdeqqD35lViKVbhy+1iLudGIVEpjXamHSsCU9WUDggVgQAALASAJ0BKjAAMAA+lTSUSaWioiE8ffgAsBKJbACdMsJEx5X5gle6YgRSvx6ltsj5gPNj9Gf+g30feMv7p/yKEjyM+wY1rWFg/vgyn+CmkUmgeOv6Q9gr9Z+sx6KH6ulu2V/4al3QZDBAKgzPUKMd8vrzm05FjRSNU5Rf3fyfxqqdbu45FYWERZynj0lA6QErQoHvNFPWH+tfDNOruxgAAP6upS1E+CkCuTGn0FnJ3dIueVMOIBrR0Z0H2DmZIL7vIyb6gj7ldW+q/2TEfqOCCh1WrFPEm8YveK6vKRvYdpsvtmcYIy1pvSiW78HE+u63UmyTxvJy4GtARwmHzC8f8SdvL/oYQBDqaQoXvovocvdihERS6W3KvhZdM5e+t2td3HuZJP68CJ3OMIQqphPc+p63NDXw64vHRNFRDrgJgU+IHHzDC9DvLXPpKBV3NhpNkLr7CGClVrLV9Br5LJH2s7O/Pdzl11tjJydwg7wnrsX4jGNxDM+eY5tb1U/PW6kkv1D+MZYM4z/7hzscjJAF9tGOU/eVE5ScORxBZRPceIvZuon29M/mYLU/n42OfaUkx/txo6DM4DQqCJjqqPGJKfbKGEkPpdz2Eue01fN/2WtixVWHydDrSRmLYMviNnxjT3Zx919/k5rm1wuugT78pxhmcrm3QxorG5hZb4tEebUpj0x9+jnZSqo0j8QE737usO5r4Z1/scfaZI2O3fj9Bbz7iyfdpXpk4/fAwVyhWc34POIIZqTEKI08miqiZmseShhgRHec4/+7bWH0JlU9HPoj4W5cbo/B4rcxQf79oB15gNumYV2QM+pBu9Ce+CfzsE6WDO3zVNjugzs2ETeWvoz2QU/P9/8jLcrRMscRySJ0sPT41MX5/8rZae50ROReO4DwM/1/FuYlM3dd/7E6wDCbgP3CcguUXbdQ8hYfnP+Fy4c/mb24zHKGF9Orrm2DnSIy2IIeCGASi9B97TqN4nrfqrTVl4YhVZci5gEHEdwM8fkiNS3CB5L1DtAsCT9kZN1UFuy7ehzb/mxeT92cSVzs3skgoe6S9MxZddeRzNjDR92y+DnOO5kTo3OQHLiVZCL1ixCgzQgysAkZGs0vZO86RZyiiOm4v2L5iThR6wf4LH8oyg5cwqJER13fVQZlohXUSy03nBAIt57W918a9b2VC58OQuqHBSut8otgoLijokXhknTl13EMrEzMnB1TO490bWYS4oMds31hAPHXZukpqiHeiWKufmvHLk/mZ1vq2qPyCFUR0/fR5qZYK8qBPNtq3uynBhFitN5xtsQUMWd8o8QKIAqsxBQFqhxgWvqa/0g6Ns8YDyZ2JkLylQuDRxKFLK6ksj4GirjH4+cX0veCvlIqmc/CM3pa6faq7SW2BgQ7eA5veFiQmaKHnOaJZoro07tW9KcGmbI+8DArstckBGy/9LcqkLrezKP2iygO7m3g+ndh11HFiTdZxPlS/0+GOoAAAA==';
  const dot=button.querySelector('.connection');
  button.replaceChildren(logo);if(dot)button.append(dot);
  function updateMtOrb() {
    if (usesInlineTools) button.dataset.live = String(Boolean((isDgGame?dgSnapshot:mtSnapshot)?.tables?.length));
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
    return {token:result.token,mode:result.mode==='multi' ? 'multi' : null};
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
      type:isDgGame?'scarab-dg-live':'scarab-mt-live',
      snapshot:(isDgGame?dgSnapshot:mtSnapshot)??{tables:[]},selectedTable:selectedMtTable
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
    if(preloadQueued||frame||button.hidden||tools.has('main'))return;
    preloadQueued=true;
    const start=()=>{
      preloadQueued=false;
      if(frame||button.hidden||tools.has('main'))return;
      if(isDgGame){if(mainAuthorized)toggleTool('main');}
      else open(true);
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
    if (!usesInlineTools || !canSync) return;
    const id=++visibilityCheck;
    let state;
    try { state=await GM.getValue(storageKey,null); } catch { return; }
    if(id!==visibilityCheck)return;
    let visible=state?.mode==='multi'&&/^[A-Za-z0-9_-]{32}$/.test(state.token||'');
    if(isDgGame&&visible){
      try{
        const reply=await GM.xmlHttpRequest({
          url:origin+'/api/floating-license/check',method:'POST',
          headers:{'Content-Type':'application/json'},data:JSON.stringify({token:state.token}),
          responseType:'text',timeout:10000
        });
        visible=reply.status===200&&JSON.parse(reply.responseText).programs?.['baccarat-helper']===true;
      }catch(_){visible=false;}
      if(id!==visibilityCheck)return;
      mainAuthorized=visible;
    }
    button.hidden=!visible;
    if(!visible){
      mainAuthorized=false;
      for(const tool of [...tools.keys()])removeTool(tool);
      if(frame)open(false);
      hideMain();
    } else preloadMain();
  }
  function preloadSecondaryTools(){
    if(!mainAuthorized||button.hidden||!tools.get('main')?.ready)return;
    for(const tool of ['cards','parity'])if(!tools.has(tool))toggleTool(tool,true);
  }
  function toggleTool(tool,preload=false) {
    if(tool!=='main'&&(!mainAuthorized||button.hidden))return;
    const existing=tools.get(tool);
    if(existing){if(preload)return;if(tool==='main'){removeTool(tool);return;}existing.wanted=!existing.wanted;if(existing.wanted&&existing.ready)sendToolData(existing);revealTool(tool,existing);return;}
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
    const item={frame:child,surface,ready:false,measured:false,wanted:!preload};
    item.handle=attachDragHandle(item);
    item.loadTimeout=setTimeout(()=>{
      if(tools.get(tool)!==item)return;
      if((tool!=='main'&&item.wanted)||(tool==='main'&&mainWanted))mtNoticeText('面板尚未載入，請再點一次。');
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
    }else item.surface.style.visibility=item.wanted?'visible':'hidden';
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
      if(tool==='main')preloadSecondaryTools();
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
      if(typeof table==='string'&&(isDgGame?/^[A-Z]{1,4}\d{1,5}$/:/^(BAG|BAV|SBG)[A-Z0-9_]{1,23}$/).test(table))selectedMtTable=table;
      for(const child of tools.values())if(child!==item&&child.ready)sendToolData(child);
    }else if(data?.type==='scarab-mt-original-close'){
      if(tool==='main')hideMain();
      else {item.wanted=false;revealTool(tool,item);}
    }
    return true;
  }

  function open(value) {
    panel.hidden = usesInlineTools || !value;
    if(!usesInlineTools)button.setAttribute('aria-expanded', String(value));
    if (!value) {
      if(usesInlineTools)hideMain();
      if (usesInlineTools && tools.size && frame) return;
      clearTimeout(timeout);
      link?.close();
      link = undefined;
      frame?.remove();
      frame = undefined;
      return;
    }
    if (frame) return;
    if (usesInlineTools) panel.style.removeProperty('height');
    status.hidden = false;
    status.textContent = '正在載入程式總控…';
    frame = document.createElement('iframe');
    frame.title = usesInlineTools ? 'MATRIX ASSIST' : 'MATRIX ASSIST';
    frame.referrerPolicy = 'no-referrer';
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms');
    const game = /^gs[ab]\.ofalive99\.net$/i.test(location.hostname);
    frame.src = origin + '/tz-floating-control-test.html?embed=1&site=' +
      (game ? 'mt' : 'tz') + '&sync=' + (canSync ? '1' : '0') + '&direct='+(usesInlineTools?'1':'0')+'&loaded=' + Date.now();
    panel.prepend(frame);
    timeout = setTimeout(() => {
      status.textContent = '總控頁無法載入。請關閉再開啟重試。';
      if(usesInlineTools&&mainWanted){hideMain();mtNoticeText('連線逾時，請再點一次。');}
      frame.remove();
      frame = undefined;
    }, 12000);
  }

  window.addEventListener('message', async event => {
    if (usesInlineTools&&handleToolMessage(event))return;
    if (event.origin !== origin || event.source !== frame?.contentWindow) return;
    if (!usesInlineTools && event.data?.type === 'matrix-tz-portrait-size' && Number.isFinite(event.data.height)) { panel.style.height = `min(${Math.max(1,Math.min(650,event.data.height))}px,calc(100dvh - 110px))`; return; }
    if (event.data?.type === 'scarab-floating-close') { open(false);return; }
    if(usesInlineTools&&event.data?.type==='scarab-floating-drag'&&Number.isFinite(event.data.dx)&&Number.isFinite(event.data.dy)){
      const rect=panel.getBoundingClientRect();
      panel.style.left=Math.max(0,Math.min(window.innerWidth-rect.width,rect.left+event.data.dx))+'px';
      panel.style.top=Math.max(0,Math.min(window.innerHeight-rect.height,rect.top+event.data.dy))+'px';
      panel.style.right='auto';
      panel.style.bottom='auto';
      return;
    }
    if(usesInlineTools&&event.data?.type==='scarab-floating-tool'&&['cards','parity'].includes(event.data.tool)){
      toggleTool(event.data.tool);return;
    }
    if(usesInlineTools&&event.data?.type==='scarab-floating-main'){
      mainAuthorized=true;
      if(!tools.has('main')&&!button.hidden)toggleTool('main');
      return;
    }
    if(usesInlineTools&&event.data?.type==='scarab-floating-unavailable'){
      if(mainWanted)mtNoticeText('請到 TZ 主頁確認共用授權。');
      hideMain();
      open(false);
      return;
    }
    if(usesInlineTools&&event.data?.type==='scarab-floating-tools-off'){
      mainAuthorized=false;
      for(const tool of [...tools.keys()])removeTool(tool);
      return;
    }
    if(usesInlineTools&&event.data?.type==='scarab-floating-table'){
      const table=event.data.tableId;
      if(typeof table==='string'&&(isDgGame?/^[A-Z]{1,4}\d{1,5}$/:/^(BAG|BAV|SBG)[A-Z0-9_]{1,23}$/).test(table))selectedMtTable=table;
      for(const item of tools.values())if(item.ready)sendToolData(item);
      return;
    }
    if (usesInlineTools && event.data?.type === 'scarab-floating-size' && Number.isFinite(event.data.height)) {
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
          if (data?.type === 'mt-sync' && usesInlineTools && mtSnapshot) {
            link.postMessage({type:'mt-snapshot',snapshot:mtSnapshot});
          } else if(data?.type==='persist-license' && /^[A-Za-z0-9_-]{32}$/.test(data.state?.token||'')) {
            const state={token:data.state.token,mode:data.state.mode==='multi'?'multi':null};
            const reply=await GM.xmlHttpRequest({url:origin+'/api/floating-license/check',method:'POST',headers:{'Content-Type':'application/json'},data:JSON.stringify({token:state.token}),responseType:'text',timeout:12000});
            if(reply.status!==200)throw Error('授權確認失敗');
            await GM.setValue(storageKey,state);
            existing=state;
            if(frame===target)link.postMessage({type:'state',state});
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
              token:current.token,mode:data.mode==='multi' ? data.mode : null
            });
          }
        } catch (error) {
          if (frame === target) link.postMessage({type:'sync-error',message:error.message});
        }
      };
      target.contentWindow.postMessage({type:'scarab-floating-link',state:existing,persistLicense:1},origin,[channel.port2]);
      if (mtSnapshot) link.postMessage({type:'mt-snapshot',snapshot:mtSnapshot});
    } catch (error) {
      status.hidden = false;
      status.textContent = '共享授權儲存無法使用。請確認 Userscripts 已更新。';
      if(usesInlineTools){if(mainWanted)mtNoticeText('無法讀取授權，請重新開啟。');open(false);}
    }
  });
  button.addEventListener('click', () => {
    if(button.hidden)return;
    if(usesInlineTools){
      if(mainWanted){hideMain();return;}
      mainWanted=true;
      const item=tools.get('main');
      if(item?.ready&&item.measured){revealTool('main',item);return;}
      setMtPending(true);
      if(!item&&mainAuthorized&&(isDgGame||frame))toggleTool('main');
      else if(!isDgGame&&!frame)open(true);
      return;
    }
    if (!frame) status.hidden = false;
    open(panel.hidden);
  });
  const positionKey = isDgGame ? 'scarab-dg-float-position-v1' : usesInlineTools ? 'scarab-mt-float-position-v1' : 'scarab-tz-float-position-v1';
  let drag;
  let suppressClick = false;

  function place(left,top) {
    const x=Math.min(Math.max(8,window.innerWidth-button.offsetWidth-8),Math.max(8,left));
    const y=Math.min(Math.max(8,window.innerHeight-button.offsetHeight-8),Math.max(8,top));
    Object.assign(button.style,{left:x+'px',top:y+'px',right:'auto',bottom:'auto'});
  }
  function restorePosition() {
    try {
      const saved=localStorage.getItem(positionKey);
      if(saved===null)return;
      const p=JSON.parse(saved);
      if(typeof p==='number'&&Number.isFinite(p))place(button.getBoundingClientRect().left,p);
      else if(Number.isFinite(p?.x)&&Number.isFinite(p?.y))place(p.x,p.y);
    }catch{}
  }
  button.addEventListener('pointerdown',event=>{
    if(!event.isPrimary||event.button!==0)return;
    suppressClick=false;
    const rect=button.getBoundingClientRect();
    drag={id:event.pointerId,x:event.clientX,y:event.clientY,left:rect.left,top:rect.top,moved:false};
    button.setPointerCapture(event.pointerId);
  });
  button.addEventListener('pointermove',event=>{
    if(drag?.id!==event.pointerId)return;
    const dx=event.clientX-drag.x,dy=event.clientY-drag.y;
    if(!drag.moved&&Math.hypot(dx,dy)<6)return;
    drag.moved=true;
    place(drag.left+dx,drag.top+dy);
  });
  function finishDrag(event){
    if(drag?.id!==event.pointerId)return;
    if(drag.moved){
      suppressClick=true;
      const rect=button.getBoundingClientRect();
      try{localStorage.setItem(positionKey,JSON.stringify({x:rect.left,y:rect.top}));}catch{}
    }
    drag=undefined;
  }
  button.addEventListener('pointerup', finishDrag);
  button.addEventListener('pointercancel', finishDrag);
  button.addEventListener('lostpointercapture', finishDrag);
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
    if(usesInlineTools){
      void syncMtOrbVisibility();
      if(isDgGame)setInterval(()=>{if(document.visibilityState==='visible')void syncMtOrbVisibility();},30000);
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
