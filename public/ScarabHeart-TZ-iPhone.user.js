// ==UserScript==
// @name         聖甲之心｜TZ 程式總控
// @namespace    scarabheart
// @version      1.0.31
// @updateURL    https://scarabheart2.onrender.com/ScarabHeart-TZ-iPhone.meta.js
// @downloadURL  https://scarabheart2.onrender.com/ScarabHeart-TZ-iPhone.user.js
// @description  在 TZ 頁面開啟聖甲之心的程式授權與開關面板
// @match        https://tz6868.com/*
// @match        https://*.tz6868.com/*
// @match        https://gsb.ofalive99.net/*
// @match        https://gsa.ofalive99.net/*
// @match        https://new-dd-cn.ahsy114.com/ddnewpc/*
// @match        https://new-dd-cn.ahsy114.com/ddnewwap/*
// @match        https://*.dingdangmail.com/*
// @match        https://new-dd-cn.20299999.com/ddnewpc/*
// @match        https://new-dd-cn.20299999.com/ddnewwap/*
// @run-at       document-start
// @grant        GM.getValue
// @grant        GM.setValue
// @grant        GM.xmlHttpRequest
// @inject-into  content
// @connect      scarabheart2.onrender.com
// ==/UserScript==

(() => {
  'use strict';
  const isDgGame = (
    ['new-dd-cn.ahsy114.com','new-dd-cn.20299999.com'].includes(location.hostname) &&
    /^\/(?:ddnewpc|ddnewwap)\//i.test(location.pathname)
  ) || /^[a-z0-9-]+-dd-cn\.dingdangmail\.com$/i.test(location.hostname);
  if ((!isDgGame && window.top !== window) || document.getElementById('scarab-tz-controller')) return;

  const origin = 'https://scarabheart2.onrender.com';
  if (isDgGame) {
    function mtCardRank(cardId) {
      if (!Number.isFinite(cardId) || cardId <= 0) return null;
      const rank = ((Math.trunc(cardId) - 1) % 13) + 1;
      if (rank === 1) return "A";
      if (rank === 11) return "J";
      if (rank === 12) return "Q";
      if (rank === 13) return "K";
      return String(rank);
    }
    function terminalParityFaceValue(card) {
      if (card === "A") return 1;
      if (card === "J") return 11;
      if (card === "Q") return 12;
      if (card === "K") return 13;
      const n = Number(card);
      return Number.isFinite(n) && n >= 2 && n <= 10 ? n : 0;
    }
    function terminalParityResult(cards) {
      const values = cards.map(terminalParityFaceValue);
      const total = values.reduce((sum, n) => sum + n, 0);
      const first = Math.floor(total / 10) + (total % 10);
      const finalValue = first >= 10 ? first % 10 : first;
      return {
        values,
        total,
        first,
        finalValue,
        side: (finalValue % 2 === 0 ? "莊" : "閒"),
      };
    }
    function baccaratCardValue(card) {
      if (card === "A") return 1;
      const n = Number(card);
      return Number.isFinite(n) && n >= 2 && n <= 9 ? n : 0;
    }
    function baccaratPoint(cards) {
      return cards.reduce((sum, c) => sum + baccaratCardValue(c), 0) % 10;
    }
    function isBaccaratPokerComplete(player, banker) {
      if (player.length < 2 || banker.length < 2) return false;
      const playerInitial = baccaratPoint(player.slice(0, 2)),
        bankerInitial = baccaratPoint(banker.slice(0, 2));
      if (playerInitial >= 8 || bankerInitial >= 8) return true;
      const playerDraws = playerInitial <= 5;
      if (playerDraws && player.length < 3) return false;
      const bankerDraws = (() => {
        if (!playerDraws) return bankerInitial <= 5;
        const third = baccaratCardValue(player[2]);
        if (bankerInitial <= 2) return true;
        if (bankerInitial === 3) return third !== 8;
        if (bankerInitial === 4) return third >= 2 && third <= 7;
        if (bankerInitial === 5) return third >= 4 && third <= 7;
        if (bankerInitial === 6) return third === 6 || third === 7;
        return false;
      })();
      return !bankerDraws || banker.length >= 3;
    }
    function v38RawFormulas(banker, player) {
      const sum = [...banker, ...player].reduce(
        (n, c) => n + baccaratCardValue(c),
        0,
      );
      const pb = baccaratPoint(banker),
        pp = baccaratPoint(player);
      const formulas = {
        A: (sum % 3 === 0 ? "莊" : "閒"),
        B: (sum % 2 === 0 ? "莊" : "閒"),
        MUL: ((pb * pp) % 2 === 0 ? "莊" : "閒"),
        ADD: ((pb + pp) % 2 === 0 ? "莊" : "閒"),
      };
      const votes = Object.values(formulas);
      const b = votes.filter((x) => x === "莊").length,
        p = votes.filter((x) => x === "閒").length;
      return {
        formulas,
        recommendation: (b === p ? "觀望" : b > p ? "莊" : "閒"),
      };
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

    function observeDgRoads(eventName) {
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
      function consume(bytes) {
        let cmd=0,currentId=0;
        const snapshots=[],roadUpdate=[];
        fields(bytes,(id,wire,value)=>{
          if(wire===0&&id===1)cmd=value;
          if(wire===0&&id===6)currentId=value;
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
          let key=0,id='',game=0,round,shoe,poker;
          const roads=[];
          fields(bytes,(field,wire,value)=>{
            if(wire===0&&field===1)key=value;
            if(wire===0&&field===2)shoe=value;
            if(wire===0&&field===3)round=value;
            if(wire===0&&field===18)game=value;
            if(wire===2&&field===7&&value.length<=1024)poker=decodeText.decode(value);
            if(wire===2&&field===10&&roads.length<120&&value.length<64)roads.push(decodeText.decode(value));
            if(wire===2&&field===12&&value.length<20)id=decodeText.decode(value).toUpperCase();
          });
          if(!key||!Number.isSafeInteger(key))continue;
          const old=tables.get(key);
          if((!old&&game!==1)||(game&&game!==1))continue;
          id=id||old?.id||'';
          if(!/^[A-Z]{1,4}\d{1,5}$/.test(id))continue;
          const sameShoe=old&&(shoe==null||old.shoe===shoe);
          if(!old&&tables.size>=100)continue;
          let hand=sameShoe?old.hand:undefined;
          const hasIdentity=Number.isSafeInteger(shoe)&&shoe>0&&Number.isSafeInteger(round)&&round>0;
          if(poker!==undefined&&hasIdentity){
            try{
              const payload=JSON.parse(poker);
              const cards=value=>typeof value==='string'&&value.length<=24
                ? value.split('-').map(parsePokerFace).filter(Boolean).slice(0,3):[];
              const player=cards(payload.player),banker=cards(payload.banker);
              hand={shoe,round,player,banker};
            }catch(_){hand=undefined;}
          }
          tables.set(key,{id,shoe:shoe??old?.shoe,round:round??old?.round,hand,
            road:roads.length?parseRoad(roads):sameShoe?old.road:[]});
          changed=true;
        }
        if(changed)document.dispatchEvent(new CustomEvent(eventName,{detail:JSON.stringify([...tables.values()])}));
      }
      window.WebSocket=new Proxy(NativeSocket,{construct(target,args,newTarget){
        const socket=Reflect.construct(target,args,newTarget);
        let url;
        try{url=new URL(String(args[0]),location.href);}catch(_){return socket;}
        if(url.protocol!=='wss:'||!/^newappa\d*\.ywjxi\.com$/i.test(url.hostname))return socket;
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
    let host, validation = 0, canvasTables = [], repaintTables;
    let roadTables=[], dgReport=null;
    const roadEvent='scarab-dg-visible-roads-v1';
    document.addEventListener(roadEvent+':pnl',event=>{
      try{
        const data=JSON.parse(event.detail);
        if(Number.isFinite(data?.value)&&/^\d{4}-\d{2}-\d{2}$/.test(data.day)){
          dgReport=data;
          repaintTables?.();
        }
      }catch(_){}
    });
    document.addEventListener(roadEvent,event=>{
      try{
        const next=JSON.parse(event.detail);
        if(!Array.isArray(next))return;
        roadTables=next.slice(0,100).filter(x=>x&&/^[A-Z]{1,4}\d{1,5}$/.test(x.id)&&Array.isArray(x.road));
        repaintTables?.();
      }catch(_){}
    });
    const canvasEvent = 'scarab-dg-visible-tables-v1';
    document.addEventListener(canvasEvent,event=>{
      try{
        const ids=JSON.parse(event.detail);
        if(!Array.isArray(ids))return;
        canvasTables=ids.slice(0,80).filter(id=>typeof id==='string'&&/^[A-Z]{1,3}\d{2,4}$/.test(id));
        repaintTables?.();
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
    function mountDgPanel() {
      host = document.createElement('div');
      host.id = 'scarab-tz-controller';
      const ui = host.attachShadow({mode:'closed'});
      const style = document.createElement('style');
      style.textContent = `
        :host{position:fixed;right:16px;bottom:max(34px,env(safe-area-inset-bottom));z-index:2147483647;color:#eafaff;font:14px system-ui}
        button{font:inherit;cursor:pointer;color:inherit}
        .orb{width:52px;height:52px;border:2px solid #6cc8ff;border-radius:50%;background:#07131e;font-weight:800;box-shadow:0 0 14px #6cc8ff66}
        section{position:absolute;right:0;bottom:62px;width:min(300px,calc(100vw - 32px));box-sizing:border-box;border:1px solid #416e89;border-radius:14px;background:#0b1724;box-shadow:0 10px 28px #0008;padding:12px}
        [hidden]{display:none!important}
        header{display:flex;align-items:center;justify-content:space-between;gap:12px}
        .close{padding:4px 8px;background:#173049;border:1px solid #416e89;border-radius:6px}
        p{margin:8px 0 0;line-height:1.45}
      `;
      const panel = document.createElement('section');
      panel.hidden = true;
      panel.setAttribute('aria-label','DG 多桌輔助');
      const header = document.createElement('header');
      const title = document.createElement('strong');
      title.textContent = 'DG 多桌輔助';
      const close = document.createElement('button');
      close.className = 'close';
      close.type = 'button';
      close.textContent = '關閉';
      header.append(title,close);
      const status = document.createElement('p');
      status.setAttribute('role','status');
      const picker=document.createElement('select');
      picker.setAttribute('aria-label','DG 桌台');
      picker.style.cssText='width:100%;margin-top:10px;padding:6px;background:#12273b;color:#eafaff;border:1px solid #416e89;border-radius:6px';
      const road=document.createElement('div');
      road.style.cssText='margin-top:10px;display:grid;grid-template-columns:repeat(10,1fr);gap:3px';
      const pnlStatus=document.createElement('p');
      const handStatus=document.createElement('p');
      const tools=document.createElement('div');
      tools.style.cssText='display:flex;gap:6px;margin-top:8px';
      const toolWindows=new Map();
      for(const [name,label] of [['v38','四式算牌'],['parity','終值奇偶']]){
        const button=document.createElement('button');
        button.type='button';button.className='close';button.textContent=label;
        const window=document.createElement('section');
        window.hidden=true;
        window.style.bottom='auto';window.style.top='-200px';
        window.style.right=name==='v38'?'0':'12px';
        const heading=document.createElement('header');
        heading.style.touchAction='none';
        const title=document.createElement('strong');title.textContent=label;
        const close=document.createElement('button');close.type='button';close.className='close';close.textContent='關閉';
        const detail=document.createElement('p');detail.style.whiteSpace='pre-line';
        heading.append(title,close);window.append(heading,detail);
        let drag;
        heading.addEventListener('pointerdown',event=>{
          if(event.target===close)return;
          const rect=window.getBoundingClientRect();
          const parent=host.getBoundingClientRect();
          drag={id:event.pointerId,x:event.clientX-rect.left,y:event.clientY-rect.top,parent};
          heading.setPointerCapture(event.pointerId);
        });
        heading.addEventListener('pointermove',event=>{
          if(drag?.id!==event.pointerId)return;
          const left=Math.max(0,Math.min(innerWidth-window.offsetWidth,event.clientX-drag.x));
          const top=Math.max(0,Math.min(innerHeight-window.offsetHeight,event.clientY-drag.y));
          window.style.right='auto';
          window.style.left=(left-drag.parent.left)+'px';
          window.style.top=(top-drag.parent.top)+'px';
        });
        heading.addEventListener('lostpointercapture',()=>{drag=undefined;});
        close.onclick=()=>{window.hidden=true;};
        button.onclick=()=>{window.hidden=!window.hidden;renderTables();};
        toolWindows.set(name,{window,detail});
        tools.append(button);ui.append(window);
      }
      panel.append(header,status,picker,road,pnlStatus,handStatus,tools);
      let selected='';
      let shownIds='';
      function renderTables() {
        const visible=document.body.innerText.slice(0,20000);
        const ids=[...new Set([...roadTables.map(x=>x.id),...canvasTables,
          ...Array.from(visible.matchAll(/(?:百家樂|百家|Baccarat)\s*([A-Z]{1,3}\d{2,4})\b/gi),m=>m[1].toUpperCase())])].slice(0,100);
        if(!ids.includes(selected))selected=ids[0]||'';
        const fingerprint=ids.join(',');
        if(shownIds!==fingerprint){
          shownIds=fingerprint;
          picker.replaceChildren(...ids.map(id=>{
            const option=document.createElement('option');option.value=id;option.textContent=id;return option;
          }));
        }
        picker.value=selected;
        picker.hidden=!ids.length;
        const table=roadTables.find(x=>x.id===selected);
        status.textContent=table
          ? ('第 '+(Number.isSafeInteger(table.round)?table.round:'—')+' 局 · 最近已結算牌路')
          : (selected?'等待此桌的牌路':'等待 DG 桌況');
        const today=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
        pnlStatus.textContent=dgReport?.day===today
          ? ('今日損益 '+dgReport.value.toLocaleString('zh-TW',{maximumFractionDigits:2}))
          : '今日損益：等待 DG 今日報表';
        const hand=table?.hand;
        const complete=hand&&isBaccaratPokerComplete(hand.player,hand.banker);
        handStatus.textContent=hand
          ? ('靴 '+hand.shoe+' · 第 '+hand.round+' 局｜莊 '+(hand.banker.join(' ')||'—')+'｜閒 '+(hand.player.join(' ')||'—'))
          : '等待這桌的牌面';
        for(const [name,{detail}] of toolWindows){
          if(!complete){detail.textContent='等待完整牌面';continue;}
          if(name==='v38'){
            const result=v38RawFormulas(hand.banker,hand.player);
            detail.textContent=Object.entries(result.formulas).map(([key,value])=>key+' '+value).join(' · ')+'\n四式投票 '+result.recommendation;
          }else{
            const result=terminalParityResult([...hand.banker,...hand.player]);
            detail.textContent='終值 '+result.finalValue+' · '+result.side;
          }
        }
        road.replaceChildren(...(table?.road||[]).slice(-60).filter(value=>['莊','閒','和'].includes(value)).map(value=>{
          const bead=document.createElement('span');
          bead.textContent=value;
          bead.style.cssText='text-align:center;border-radius:8px;padding:2px;background:'+
            ({莊:'#8d2738',閒:'#204b7a',和:'#23684d'}[value]);
          return bead;
        }));
      }
      picker.addEventListener('change',()=>{selected=picker.value;renderTables();});
      const orb = document.createElement('button');
      orb.type = 'button';
      orb.id = 'scarab-dg-multitable-orb';
      orb.className = 'orb';
      orb.textContent = 'DG';
      orb.setAttribute('aria-label','展開 DG 多桌輔助');
      function setOpen(open) {
        panel.hidden = !open;
        orb.setAttribute('aria-expanded', String(open));
        if(open)renderTables();
      }
      repaintTables=()=>{if(!panel.hidden||[...toolWindows.values()].some(tool=>!tool.window.hidden))renderTables();};
      setOpen(false);
      orb.addEventListener('click',()=>setOpen(panel.hidden));
      close.addEventListener('click',()=>setOpen(false));
      ui.append(style,panel,orb);
    }
    async function syncDgOrb() {
      if (!document.body || document.visibilityState !== 'visible') return;
      const check = ++validation;
      try {
        const state = await GM.getValue('scarab-shared-floating-v1', null);
        if (check !== validation) return;
        if (state?.mode !== 'multi' || !/^[A-Za-z0-9_-]{32}$/.test(state.token || '')) {
          host?.remove();
          return;
        }
        const reply = await GM.xmlHttpRequest({
          url:origin+'/api/floating-license/check',method:'POST',
          headers:{'Content-Type':'application/json'},data:JSON.stringify({token:state.token}),
          responseType:'text',timeout:10000
        });
        if (check !== validation) return;
        if (reply.status !== 200 || JSON.parse(reply.responseText).programs?.['baccarat-helper'] !== true) {
          host?.remove();
          return;
        }
        if (!host) mountDgPanel();
        if (!host.isConnected) document.body.append(host);
      } catch (_) {
        if (check === validation) host?.remove();
      }
    }
    if (document.body) void syncDgOrb();
    else document.addEventListener('DOMContentLoaded',syncDgOrb,{once:true});
    addEventListener('pageshow',syncDgOrb);
    document.addEventListener('visibilitychange',syncDgOrb);
    setInterval(syncDgOrb,30000);
    return;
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
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');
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
