(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const log = (...args) => { try { console.log('[ScarabHeart]', ...args); } catch (_) {} };
  const APP_VERSION = 'v3.2.23-whitelist-logout';
  const GAMES = [
    ['golden-seth', '戰神賽特2 覺醒之力', 'media/game2.png'],
    ['egyptian-mythology', '戰神賽特', 'media/game8.png'],
    ['tiger-princess', '虎小妹', 'media/game5.png'],
    ['hades', '古神巴風特', 'media/game3.png'],
    ['scarlet-three-kingdoms', '赤三國', 'media/game1.png'],
    ['wuxia-caishen', '武俠', 'media/game0.png'],
    ['son-go-ku', '孫行者', 'media/game4.png'],
    ['new-vampire-hunter', '惡魔血域', 'media/game6.png'],
    ['new-jinlian', '金蓮三缺一', 'media/game9.png'],
    ['qt-lunar-rabbit', '月兔', 'media/moon-rabbit-cover.webp', 'QT'],
    ['thor', 'RSG平台', 'media/rsg-platform-original-centered.jpg', 'RSG']
  ];
  // 2026-09-25: verified from the user's ATG HAR captures.
  // Keeping the real ATG identity beside each game prevents stale/foreign
  // room state from being reused when switching games quickly.
  // v2.99: these ATG titles use the portrait room/game layout.
  // Keep the proven v2.98 room flow, but never let the generic 12-second
  // landscape watchdog cancel an exact machine selection for these games.
  const PORTRAIT_ROOM_GAMES = new Set([
    'wuxia-caishen',
    'son-go-ku',
    'new-vampire-hunter',
    'new-jinlian'
  ]);

  const GAME_META = {
    'golden-seth': { gameId: 123, mechanism: 'slot-erase-any-times-2', checksum: '22020103b31b7390f07b1551e8538589b5e51967' },
    'new-jinlian': { gameId: 134, mechanism: 'slot-expanding-wild-1', checksum: '17fd7da545824dbef77bb5d68f95730db19733af' },
    'new-vampire-hunter': { gameId: 133, mechanism: 'slot-pick-one-of-three-1', checksum: '17523c4c64ef04747a9b1f44a021354e1c37ec20' },
    'hades': { gameId: 127, mechanism: 'slot-erase-cluster-times-1', checksum: '37ab205b0990c6a3643e0dbb8c9ee4adb698123c' },
    'tiger-princess': { gameId: 130, mechanism: 'slot-erase-any-times-2', checksum: 'a21ec50d4a0db8456e8814164723d753969947dc' },
    'egyptian-mythology': { gameId: 114, mechanism: 'slot-erase-any-times-1', checksum: 'fc0932025c774421a21fe1f2e7702c10e33a7487' },
    'scarlet-three-kingdoms': { gameId: 122, mechanism: 'slot-erase-any-times-1', checksum: '195b303541efbaa9529d42405a73f6bb1e653a44' },
    'wuxia-caishen': { gameId: 121, mechanism: 'slot-erase-link-times-1', checksum: '1b87ecd58a8dc56437f49e2d0e04f1870d01671a' },
    'son-go-ku': { gameId: 118, mechanism: 'slot-erase-link-times-2', checksum: '3935504edb3857524d7a3125c0cf284f07d0fb45' }
  };
  const BOARD_META = {
    composite: ['綜合分數', '綜合'],
    volatility: ['爆分榜', '爆發'],
    premium: ['精品排行', '精品'],
    freegame: ['免遊未開', '未開']
  };

  function roomIdSuffix(value) {
    return String(value == null ? '' : value).trim().replace(/^.*_/, '');
  }
  function hasLiveRoomId(value) {
    const raw = String(value == null ? '' : value).trim();
    return !!raw && !/^__machine__/i.test(raw) && /^\d+$/.test(roomIdSuffix(raw));
  }

  const VISIBLE_PLATFORM = 'TZ';
  let session = null;
  let accessWatchTimer = null;
  let accessWatchCheck = null;
  let resolvedLoginPlatform = 'TZ';
  let presenceConnection = null;
  let boards = null;
  let activeBoard = 'composite';
  let pendingPick = null;
  let boardLoadSerial = 0;
  let gameOpenSerial = 0;
  let roomSessionSerial = 0;
  let recommendationProbe = null;
  let recommendationEntryAbort = null;
  let atgEntryQueue = Promise.resolve();
  let recommendationProbeSerial = 0;
  let currentRoomSessionId = '';
  const boardCache = Object.create(null);
  const BOARD_CACHE_MS = 15000;
  const REAL_BOARD_STORAGE_MS = 5 * 60 * 1000;

  function realBoardStorageKey(game) {
    return 'scarab_real_boards_v275_' + String(game || '');
  }
  function saveRealBoardStorage(game, value) {
    try {
      if (!game || !value || usableBoardCount(value) < 1) return;
      localStorage.setItem(realBoardStorageKey(game), JSON.stringify({ at: Date.now(), value: value }));
    } catch (_) {}
  }
  function loadRealBoardStorage(game) {
    try {
      const raw = JSON.parse(localStorage.getItem(realBoardStorageKey(game)) || 'null');
      if (!raw || !raw.value || Date.now() - Number(raw.at || 0) > REAL_BOARD_STORAGE_MS) return null;
      return normalizeBoards(raw.value);
    } catch (_) { return null; }
  }

  function emptyBoards() {
    return { composite: [], volatility: [], premium: [], freegame: [], updatedAt: Date.now() };
  }

  function normalizeBoards(value) {
    const out = value && typeof value === 'object' ? value : {};
    ['composite', 'volatility', 'premium', 'freegame'].forEach(key => {
      if (!Array.isArray(out[key])) out[key] = [];
    });
    if (!out.updatedAt) out.updatedAt = Date.now();
    return out;
  }

  function usableBoardCount(value) {
    if (!value) return 0;
    return ['composite', 'volatility', 'premium', 'freegame'].reduce((sum, key) => {
      const list = Array.isArray(value[key]) ? value[key] : [];
      return sum + list.filter(item => item && (item.roomId || item.machineNum != null)).length;
    }, 0);
  }

  window.SETH_APP_VER = APP_VERSION;
  document.querySelectorAll('.seth-ver').forEach(el => { el.textContent = APP_VERSION; });

  function deviceId(platform) {
    // TZ/OFA login uses a stable 32-character hexadecimal device identifier.
    // Replace legacy 36-character UUIDs without borrowing another user's ID.
    const key = String(platform || '').toUpperCase() === 'OFA'
      ? 'ofa_login_device_id_v1'
      : 'tz_login_device_id_v1';
    let value = '';
    try { value = localStorage.getItem(key) || localStorage.getItem('scarab_device_id') || ''; } catch (_) {}
    if (!/^[a-f0-9]{32}$/i.test(value)) {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      value = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    }
    try { localStorage.setItem(key, value); } catch (_) {}
    return value;
  }

  async function postJson(url, body, token, signal) {
    const headers = { Accept: 'application/json, text/plain, */*', 'Content-Type': 'application/json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    let response;
    try {
      response = await fetch(url, {
        method: 'POST',
        signal,
        mode: 'cors',
        headers,
        body: JSON.stringify(body)
      });
    } catch (error) {
      if (error && error.name === 'AbortError') {
        const e = new Error('登入驗證逾時，請稍後再試');
        e.aborted = true;
        e.cause = error;
        throw e;
      }
      if (error && (error.rateLimited || (!(error instanceof TypeError) && error.message))) {
        throw error;
      }
      const e = new Error('無法連線到會員服務，請確認網路後重試');
      e.network = true;
      e.cause = error;
      throw e;
    }
    if (response.headers.get('cf-mitigated') === 'challenge') {
      const error = new Error('平台要求完成真人驗證');
      error.verificationRequired = true;
      throw error;
    }
    const text = await response.text();
    let data = null;
    try { data = JSON.parse(text); } catch (_) {}
    if (!response.ok) {
      const msg = String((data && (data.message || data.msg || data.error)) || '').trim();
      const fallbackMsg = response.status === 429
        ? '平台暫時限制登入次數，請稍後再試'
        : ('伺服器回應 HTTP ' + response.status);
      const e = new Error(msg || fallbackMsg);
      e.status = response.status;
      e.data = data;
      throw e;
    }
    if (!data) throw new Error('娛樂城回傳格式錯誤');
    return data;
  }

  function extractPlatformToken(result) {
    return (result && result.data && result.data.token)
      || (result && result.token)
      || (result && result.data && result.data.access_token)
      || (result && result.access_token)
      || '';
  }

  async function loginToPlatform(actualPlatform, primaryBase, account, password) {
    const devId = deviceId(actualPlatform);

    if (actualPlatform !== 'OFA') {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 20000) : null;
      try {
        const res = await fetch('/api/tz/login', {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json'
          },
          signal: controller ? controller.signal : undefined,
          body: JSON.stringify({
            account,
            password,
            device_id: devId
          })
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data || !data.ok || !data.token) {
          const msg = String((data && (data.error || data.message)) || ('TZ 登入失敗 (HTTP ' + res.status + ')')).trim();
          const err = new Error(msg || '帳號或密碼錯誤');
          if (/帳號|密碼|password|account|login/i.test(msg)) err.authFailed = true;
          throw err;
        }
        if (typeof data.base !== 'string' || !data.base) {
          throw new Error('TZ 未提供有效的登入網域');
        }
        return {
          base: data.base,
          token: String(data.token),
          user: data.user || null
        };
      } catch (error) {
        if (error && error.name === 'AbortError') {
          const e = new Error('登入驗證逾時，請稍後再試');
          e.aborted = true;
          throw e;
        }
        throw error;
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    const candidates = ['https://www.ofa1188.net'];
    let lastError = null;
    for (let i = 0; i < candidates.length; i++) {
      const base = candidates[i];
      const hasFallback = i < candidates.length - 1;
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timeoutMs = hasFallback ? 8000 : 15000;
      const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
      try {
        const result = await postJson(base + '/api/v1/login', {
          username: account,
          password,
          device_id: devId
        }, '', controller ? controller.signal : undefined);
        const token = extractPlatformToken(result);
        if (!token) {
          const msg = String((result && (result.message || result.msg || result.error)) || '').trim();
          const authErr = new Error(msg || '帳號或密碼錯誤');
          authErr.authFailed = true;
          throw authErr;
        }
        return { base, token: String(token) };
      } catch (error) {
        lastError = error;
        const msg = String((error && error.message) || '');
        const requiresVerification = actualPlatform === 'TZ' && (error?.verificationRequired || /真人驗證|機器人驗證|人機驗證|captcha[_ ]required|verification[_ ]required/i.test(msg));
        if (requiresVerification) {
          const verificationError = new Error('TZ 要求完成真人驗證。請前往 TZ 官方網站。');
          verificationError.tzVerificationRequired = true;
          throw verificationError;
        }
        const isAuthFailure = !!(error && (
          error.authFailed ||
          error.status === 401 ||
          error.status === 422 ||
          /帳號|密碼|password|account|login/i.test(msg)
        ));
        const isRateLimited = !!(error && (error.rateLimited || error.status === 429));
        if (isAuthFailure || isRateLimited || !hasFallback) {
          if (isAuthFailure && !msg) throw new Error('帳號或密碼錯誤');
          throw error;
        }
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
    throw lastError || new Error('無法連線到會員服務，請確認網路後重試');
  }

  function accessReasonText(reason) {
    const map = { program_disabled:'此程式尚未開通，請聯繫所屬代理', not_whitelisted:'此帳號目前無使用資格', disabled:'此帳號授權已停用', expired:'此帳號授權已到期', database_unavailable:'授權服務暫時無法使用', session_invalid:'授權工作階段已失效，請重新登入', platform_ambiguous:'此帳號需要由管理員確認登入設定', platform_mismatch:'帳號登入設定已變更，請重新登入' };
    return map[String(reason||'')] || '白名單驗證失敗';
  }
  async function localAccess(path, body) {
    const response = await fetch(path,{method:body?'POST':'GET',credentials:'same-origin',cache:'no-store',headers:body?{'Accept':'application/json','Content-Type':'application/json'}:{'Accept':'application/json'},body:body?JSON.stringify(body):undefined});
    let data={}; try{data=await response.json()}catch(_){} return {response,data:data||{}};
  }
  function stopAccessWatch() {
    if (accessWatchTimer) clearInterval(accessWatchTimer);
    accessWatchTimer = null;
    if (accessWatchCheck) {
      window.removeEventListener('focus', accessWatchCheck);
      window.removeEventListener('online', accessWatchCheck);
      document.removeEventListener('visibilitychange', accessWatchCheck);
    }
    accessWatchCheck = null;
  }

  function showAccessRevoked(reason) {
    const message = accessReasonText(reason) + '，已自動登出。請儲值後通知客服開通。';
    logout(true);
    $('p').value = '';
    $('err').style.color = '#ff7e89';
    $('err').textContent = message;
    const old = $('accessRevokedDialog');
    if (old) old.remove();
    const backdrop = document.createElement('div');
    backdrop.id = 'accessRevokedDialog';
    backdrop.style.cssText = 'position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(0,0,0,.76)';
    backdrop.innerHTML = '<section role="alertdialog" aria-modal="true" aria-labelledby="accessRevokedTitle" aria-describedby="accessRevokedMessage" style="width:100%;max-width:360px;padding:28px 24px;border:1px solid #c99b48;border-radius:20px;background:#111b20;color:#f6e5b4;text-align:center;box-shadow:0 16px 60px #0009"><h2 id="accessRevokedTitle" style="margin:0 0 14px;font-size:21px">使用權限已關閉</h2><p id="accessRevokedMessage" style="margin:0 0 24px;color:#ff9b9b;font-size:16px;line-height:1.8">已自動登出並返回登入畫面。<br>請儲值後通知客服開通。</p><button type="button" style="width:100%;min-height:46px;border:0;border-radius:12px;background:#c99b48;color:#171714;font-size:16px;font-weight:700;cursor:pointer">我知道了</button></section>';
    const button = backdrop.querySelector('button');
    button.onclick = () => { backdrop.remove(); $('p').focus(); };
    document.body.appendChild(backdrop);
    button.focus();
  }

  function startAccessWatch() {
    stopAccessWatch();
    const current = session;
    let busy = false;
    const check = async () => {
      if (busy || !current || session !== current || !current.accessSessionId) return;
      busy = true;
      try {
        const r = await localAccess('/api/access/check?sessionId=' + encodeURIComponent(current.accessSessionId));
        if (session !== current || accessWatchCheck !== check) return;
        if (r.response.status >= 500 || r.data.temporary || r.data.reason === 'database_unavailable') return;
        if (r.data.valid === false) showAccessRevoked(r.data.reason);
      } catch (_) {
        // Temporary connection errors are not a confirmed whitelist revocation.
      } finally { busy = false; }
    };
    accessWatchCheck = check;
    window.addEventListener('focus', check);
    window.addEventListener('online', check);
    document.addEventListener('visibilitychange', check);
    accessWatchTimer = setInterval(check, 2000);
    check();
  }
  function stopPresence(){if(presenceConnection&&presenceConnection.dispose)presenceConnection.dispose();presenceConnection=null;}
  function startPresence(accessSessionId){stopPresence();if(!accessSessionId||!window.ScarabPresence||!window.ScarabPresence.connectUserPresence)return;presenceConnection=window.ScarabPresence.connectUserPresence(accessSessionId,()=>false);}
  async function resolveLoginPlatform(account){const r=await localAccess('/api/access/resolve',{username:account});if(!r.response.ok||!r.data.success)throw new Error(accessReasonText(r.data.reason));const platform=String(r.data.platform||'').toUpperCase();if(platform!=='TZ'&&platform!=='OFA')throw new Error('帳號登入設定無效');return platform;}

  function directGameUrlOnce(lobbyToken, gameCode, timeoutMs, signal) {
    return new Promise((resolve, reject) => {
      let ws;
      let settled = false;
      let ack = 0;
      let token = lobbyToken;
      let initialAck = -1;
      let playAck = -1;
      let canonicalCode = gameCode;
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (signal) signal.removeEventListener('abort', onAbort);
        try { ws && ws.close(); } catch (_) {}
        fn(value);
      };
      const onAbort = () => finish(reject, new Error('probe-cancelled'));
      const timer = setTimeout(() => finish(reject, new Error('ATG 遊戲連線逾時')), timeoutMs || 12000);
      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
        if (signal.aborted) { onAbort(); return; }
      }
      try {
        ws = new WebSocket('wss://socket.godeebxp.com/socket.io/?EIO=3&transport=websocket');
      } catch (error) {
        finish(reject, error);
        return;
      }
      const send = (name, data) => {
        if (!ws || ws.readyState !== WebSocket.OPEN) return -1;
        const id = ack++;
        ws.send('42' + id + JSON.stringify([name, data]));
        return id;
      };
      ws.onmessage = event => {
        if (settled) return;
        const message = String(event.data || '');
        if (message === '2') { try { ws.send('3'); } catch (_) {} return; }
        if (message === '40') {
          if (initialAck < 0) initialAck = send('lobbyInitial', { token: lobbyToken, clientType: 'web' });
          return;
        }
        const match = message.match(/^43(\d+)([\s\S]*)/);
        if (!match) return;
        const id = Number(match[1]);
        let result = null;
        try { result = JSON.parse(match[2]); } catch (_) {}
        const packet = result && result[0];
        if ((id === initialAck || id === playAck) && packet && packet.status != null && Number(packet.status) !== 200) {
          const error = new Error(String(packet.message || 'ATG 遊戲入口驗證失敗'));
          error.atgStatus = Number(packet.status);
          finish(reject, error);
          return;
        }
        if (packet && packet.token) token = packet.token;
        if (id === initialAck && playAck < 0) {
          // HAR shows the canonical game code in lobbyInitial. Resolve against it
          // before lobbyPlay so fast game switching cannot reuse a stale identity.
          try {
            const games = packet && packet.content && packet.content.games;
            const wanted = Array.isArray(games) && games.find(g => String(g && g.code || '') === String(gameCode));
            if (wanted && wanted.code) {
              canonicalCode = String(wanted.code);
              // Use the authenticated lobby catalogue, not a previous build's hash.
              const meta = GAME_META[gameCode];
              if (meta) {
                if (/^[a-f0-9]{40}$/i.test(String(wanted.checksum || ''))) meta.checksum = String(wanted.checksum);
                if (Number.isInteger(Number(wanted.gameId)) && Number(wanted.gameId) > 0) meta.gameId = Number(wanted.gameId);
                if (typeof wanted.mechanism === 'string' && wanted.mechanism) meta.mechanism = wanted.mechanism;
              }
            }
          } catch (_) {}
          playAck = send('lobbyPlay', { token, clientType: 'web', code: canonicalCode });
          return;
        }
        if (id === playAck) {
          if (packet && packet.redirectUrl) {
            try {
              const parsed = new URL(packet.redirectUrl);
              const returnedCode = parsed.searchParams.get('gn');
              const version = parsed.pathname.match(/^\/egames\/([a-f0-9]{40})\/game\//i);
              if ((!returnedCode || returnedCode === canonicalCode) && version && GAME_META[gameCode]) {
                GAME_META[gameCode].checksum = version[1];
              }
              if (returnedCode && returnedCode !== canonicalCode) {
                finish(reject, new Error('ATG 回傳了錯誤的遊戲入口'));
                return;
              }
            } catch (_) {}
            finish(resolve, packet.redirectUrl);
          } else if (packet && packet.message) {
            finish(reject, new Error(String(packet.message)));
          }
        }
      };
      ws.onerror = () => finish(reject, new Error('ATG 遊戲連線失敗'));
      ws.onclose = () => { if (!settled) finish(reject, new Error('ATG 遊戲連線中斷')); };
    });
  }

  function directGameUrl(lobbyToken, gameCode, signal) {
    // A consumed/expired lobby token must never be retried on another socket.
    return directGameUrlOnce(lobbyToken, gameCode, 12000, signal);
  }

  function setResolvedLoginPlatform(value) {
    resolvedLoginPlatform = value === 'OFA' ? 'OFA' : 'TZ';
    // The label is deliberately a fixed TZ product label, not a routing value.
    $('platformPickerText').textContent = VISIBLE_PLATFORM + ' ONLINE';
  }

  function showOnly(id) {
    ['loginView', 'gameCenterView', 'moreGamesView', 'roomView'].forEach(view => $(view).classList.toggle('hide', view !== id));
  }

  function syncShellOrientation() {
    const portrait = window.innerHeight >= window.innerWidth;
    document.documentElement.classList.toggle('scarab-portrait', portrait);
    document.documentElement.classList.toggle('scarab-landscape', !portrait);
    document.body.classList.toggle('scarab-portrait', portrait);
    document.body.classList.toggle('scarab-landscape', !portrait);
    return portrait;
  }

  function resetShellLayout() {
    syncShellOrientation();
    // ATG itself may have just been landscape/full-screen. Never let any stale
    // inline dimensions/transforms leak into the app shell after closing it.
    ['gameCenterView','moreGamesView','roomView','gcGames','moreGames'].forEach(id => {
      const el = $(id);
      if (!el) return;
      ['width','height','minWidth','minHeight','maxWidth','maxHeight','transform','zoom','position','left','right','top','bottom','overflow'].forEach(k => {
        try { el.style[k] = ''; } catch (_) {}
      });
    });
    document.querySelectorAll('#gcGames .game-card, #moreGames .game-card').forEach(card => {
      ['height','minHeight','maxHeight','transform','top','left','right','bottom','position'].forEach(k => {
        try { card.style[k] = ''; } catch (_) {}
      });
    });
    // Recreate the grid formatting context after iOS rotates back from an ATG
    // landscape document. This avoids the stacked/overlapping card state.
    ['gcGames', 'moreGames'].forEach(id => {
      const grid = $(id);
      const parent = id === 'gcGames' ? $('gameCenterView') : $('moreGamesView');
      if (!grid || !parent || parent.classList.contains('hide')) return;
      const prior = grid.style.display;
      grid.style.display = 'none';
      void grid.offsetHeight;
      grid.style.display = prior || '';
    });
  }

  function updateNexusReturn(){
    let link=document.getElementById('nexus-return-link');
    if(!session||!session.nexusOrigin){if(link)link.remove();return;}
    if(link)return;
    link=document.createElement('a');link.id='nexus-return-link';link.href='https://verification-service-200w.onrender.com/nexus/';link.setAttribute('aria-label','返回天眼 Nexus');
    link.style.cssText='position:fixed;top:calc(env(safe-area-inset-top, 0px) + 64px);right:10px;z-index:9999;display:flex;align-items:center;gap:6px;padding:8px 12px;background:#fffaf0;color:#795b30;border:1px solid #d4b77d;border-radius:9px;font:600 12px system-ui;text-decoration:none;box-shadow:0 2px 8px #0002';
    const img=document.createElement('img');img.src='https://verification-service-200w.onrender.com/nexus/assets/nexus-n-mark.png';img.alt='';img.style.cssText='width:22px;height:22px;object-fit:contain';link.append(img,document.createTextNode('返回天眼 Nexus'));link.onclick=e=>{if(location.origin==='https://app.scarabheart.com'&&window.parent!==window){e.preventDefault();window.parent.postMessage({type:'nexus:return'},'https://nexus.scarabheart.com')}};document.body.append(link);
  }
  function showGameCenter() {
    updateNexusReturn();
    stopRecommendationProbe();
    showOnly('gameCenterView');
    const helper = $('gcHelp');
    if (helper) helper.textContent = '選擇 ATG 遊戲後可查看推薦機台；其他平台請點「更多遊戲」。';
    $('gcWho').textContent = '● ' + VISIBLE_PLATFORM + ' ONLINE';
    renderGames();
    resetShellLayout();
    requestAnimationFrame(resetShellLayout);
    setTimeout(resetShellLayout, 220);
    setTimeout(resetShellLayout, 520);
    window.scrollTo(0, 0);
  }

  function showMoreGames() {
    stopRecommendationProbe();
    showOnly('moreGamesView');
    $('moreHelp').textContent = '不同平台的遊戲都在這裡，選擇遊戲即可進入。';
    renderGames(true);
    resetShellLayout();
    requestAnimationFrame(resetShellLayout);
    setTimeout(resetShellLayout, 220);
    setTimeout(resetShellLayout, 520);
    window.scrollTo(0,0);
  }

  function renderGames(more) {
    const box = $(more ? 'moreGames' : 'gcGames');
    box.innerHTML = '';
    GAMES.filter(game => !!game[3] === !!more).forEach(game => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'game-card' + (game[3] ? ' provider-card' : '') + (game[0] === 'thor' ? ' rsg-platform-card' : '');
      button.style.setProperty('--game-bg', 'url("' + game[2] + '")');
      button.innerHTML = '<img src="' + game[2] + '" alt=""><span class="game-shade"></span><span class="game-meta"><small>' + (game[3] || 'ATG') + ' · GAME</small><b>' + game[1] + '</b></span><span class="game-arrow">›</span>';
      if (game[0] === 'thor') {
        const image = button.querySelector('img');
        if (image) image.addEventListener('error', function () {
          // Preserve a working tile while the new cropped artwork is deploying.
          if (!this.src.endsWith('/media/rsg-platform.svg')) this.src = 'media/rsg-platform.svg';
        }, { once: true });
      }
      button.onclick = () => chooseGame(game[0]);
      box.appendChild(button);
    });
  }

  async function login(trialCredentials = null) {
    const button = $('loginBtn');
    if (button.disabled) return;
    // Shared trial credentials stay in JS memory; never write them to the
    // browser's account/password inputs or form autofill state.
    const account = trialCredentials ? String(trialCredentials.user || '').trim() : $('u').value.trim();
    const password = trialCredentials ? String(trialCredentials.pass || '') : $('p').value;
    $('err').style.color = '';
    $('err').textContent = '';
    if (!account || !password) {
      $('err').textContent = '請輸入帳號與密碼';
      return;
    }
    button.disabled = true;
    button.textContent = '登入中…';
    try {
      // Routing is resolved by the backend's active whitelist; it is never
      // inferred from the fixed TZ display label.
      const actualPlatform = await resolveLoginPlatform(account);
      setResolvedLoginPlatform(actualPlatform);
      const primaryBase = actualPlatform === 'OFA' ? 'https://www.ofa1188.net' : 'https://www.tz6868.com';
      let loginResult;
      let sdkEnabled = false;
      if (!trialCredentials && actualPlatform === 'TZ') {
        const mode = await localAccess('/api/game/login-mode');
        if (!mode.response.ok || typeof mode.data.enabled !== 'boolean') throw new Error('無法確認平台登入設定');
        sdkEnabled = mode.data.enabled;
      }
      if (sdkEnabled) {
        const { loginWithUrntech } = await import('/urntech-login.js');
        const token = await loginWithUrntech({ platform: actualPlatform.toLowerCase(), account, password });
        loginResult = { base: primaryBase, token };
      } else {
        loginResult = await loginToPlatform(actualPlatform, primaryBase, account, password);
      }
      const base = loginResult.base;
      const token = loginResult.token;
      const access = await localAccess('/api/access/login', { username: account, platform: actualPlatform });
      if (!access.response.ok || !access.data.success || !access.data.sessionId) throw new Error(accessReasonText(access.data.reason));
      const validatedPlatform = String(access.data.platform || actualPlatform).toUpperCase();
      if (validatedPlatform !== actualPlatform) throw new Error(accessReasonText('platform_mismatch'));
      session = { base, token, account, password: sdkEnabled ? '' : password, sdkEnabled, platform: validatedPlatform, game: '', accessSessionId: access.data.sessionId };
      startAccessWatch();
      startPresence(access.data.sessionId);
      try { localStorage.removeItem('scarab_login'); } catch (_) {}
      showGameCenter();
      refreshMember();
      if (window.SethEyeAPI && SethEyeAPI.bindLogin) {
        Promise.resolve(SethEyeAPI.bindLogin(account)).then(refreshMember).catch(error => log('會員資料暫時無法同步', error && error.message));
      }
    } catch (error) {
      stopPresence();
      session = null;
      const notice = $('err');
      notice.textContent = error && error.message ? error.message : '登入失敗，請稍後重試';
      if (error?.tzVerificationRequired) {
        const link = document.createElement('a');
        link.href = 'https://www.tz6868.com/';
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = '開啟 TZ 官方網站';
        notice.append(document.createElement('br'), link);
      }
    } finally {
      $('p').value='';
      button.disabled = false;
      button.textContent = '登入聖甲之心';
    }
  }

  function logout(silent) {
    if(window.parent!==window)try{window.parent.postMessage({type:'sc:trial:logout'},'*')}catch(_){}
    gameOpenSerial++;
    boardLoadSerial++;
    stopRecommendationProbe();
    if (window.ScarabWebLauncher) ScarabWebLauncher.close();
    stopAccessWatch();
    stopPresence();
    const accessSessionId = session && session.accessSessionId;
    if (accessSessionId) localAccess('/api/access/logout', { sessionId: accessSessionId }).catch(() => null);
    session = null;
    updateNexusReturn();
    boards = null;
    pendingPick = null;
    try { if (window.SethEyeAPI) SethEyeAPI.logout(); } catch (_) {}
    showOnly('loginView');
  }

  async function chooseGame(code) {
    if (!session) return;
    const providerGame = GAMES.find(game => game[0] === code && game[3]);
    if (providerGame) {
      const currentSession = session;
      const openSerial = gameOpenSerial + 1;
      session.game = code;
      stopRecommendationProbe();
        gameOpenSerial++;
      const helper = $('moreHelp');
      if (helper) helper.textContent = '正在連線' + providerGame[1] + '…';
      const buttons = Array.from(document.querySelectorAll('#moreGames .game-card'));
      buttons.forEach(button => { button.disabled = true; });
      try {
        if (session.platform !== 'TZ' && !(session.platform === 'OFA' && providerGame[3] === 'RSG')) throw new Error(providerGame[1] + '目前不支援此會員平台。');
        const result = await postJson(session.base + '/api/v2/game/' + providerGame[3] + '/login', {
          game_return_url: session.base,
          game_kind: '',
          game_type: '',
          game_device: 'Desktop'
        }, session.token);
        if (session !== currentSession || gameOpenSerial !== openSerial) return;
        const launchData = result && result.data || {};
        const launchMethod = String(launchData.game_method || 'GET').toUpperCase();
        if (launchMethod !== 'GET') throw new Error(providerGame[1] + '回傳了不支援的進場方式，請回報並附上最新連線記錄。');
        const launchUrl = launchData.game_url;
        if (Number(result && result.code) !== 200 || !launchUrl) {
          throw new Error((result && result.message) || '目前無法取得' + providerGame[1] + '入口，請稍後再試。');
        }
        const parsed = new URL(launchUrl);
        const validHost = providerGame[3] === 'QT'
          ? parsed.hostname.toLowerCase() === 'lobby.qtlauncher.com'
          : /^gameweb\.rsgaming(?:666|888|955|977|999)\.com$/i.test(parsed.hostname);
        // Accept only known gameweb launch hosts observed in RSG captures.
        // Never allow arbitrary external URLs, query tokens or credentials here.
        if (parsed.protocol !== 'https:' || !validHost || parsed.username || parsed.password)
          throw new Error('遊戲入口網址不符合預期（' + parsed.hostname + '），請返回遊戲中心。');
        if (!window.ScarabWebLauncher) throw new Error('程式內遊戲載入器未就緒');
        await ScarabWebLauncher.open(parsed.href, {
          kind: providerGame[3] === 'QT' ? 'qt' : 'rsg',
          gameCode: code,
          cfg: { GAME_CODE: code, SETH_ACCOUNT: session.account, APP_VER: APP_VERSION }
        });
        if (helper) helper.textContent = '遊戲會在聖甲之心畫面內載入；載入完成後可使用遊戲內懸浮工具。';
      } catch (error) {
        if (session !== currentSession || gameOpenSerial !== openSerial) return;
        if (window.ScarabWebLauncher) ScarabWebLauncher.close();
        if (helper) helper.textContent = error && error.message ? error.message : '遊戲連線失敗，請稍後重試。';
      } finally {
        buttons.forEach(button => { button.disabled = false; });
      }
      return;
    }
    if (!GAME_META[code]) return;
    stopRecommendationProbe();
    // Invalidate every async result belonging to the previous game first.
    boardLoadSerial++;
    gameOpenSerial++;
    session.game = code;
    boards = null;
    pendingPick = null;
    activeBoard = 'composite';
    $('game').innerHTML = '<option value="' + code + '">' + code + '</option>';
    $('game').value = code;
    const item = GAMES.find(game => game[0] === code);
    $('who').textContent = item ? item[1] : code;
    $('room').value = '';
    $('err2').textContent = '';
    showOnly('roomView');
    loadBoards(code);
  }

  function operatorCode() {
    return session && session.platform === 'OFA' ? 'ofa' : '';
  }

  function probeBase64url(value) {
    const bytes = new TextEncoder().encode(JSON.stringify(value || {}));
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }

  function stopRecommendationProbe() {
    if (recommendationEntryAbort) recommendationEntryAbort.abort();
    recommendationEntryAbort = null;
    const p = recommendationProbe;
    recommendationProbe = null;
    recommendationProbeSerial++;
    if (!p) return;
    try { clearTimeout(p.timer); } catch (_) {}
    try { window.removeEventListener('message', p.listener); } catch (_) {}
    try { if (p.frame) { p.frame.src = 'about:blank'; p.frame.remove(); } } catch (_) {}
    try { if (p.reject) p.reject(new Error('probe-cancelled')); } catch (_) {}
  }

  async function requestAtgLobbyUrl(signal, owner = session) {
    if (!owner) throw new Error('尚未登入');
    // Let an in-flight TZ request finish before starting the next one; aborting
    // HTTP locally does not guarantee the platform stopped issuing its token.
    const request = async token => {
      const body = owner.platform === 'OFA'
        ? { game_return_url: 'https://www.ofa1188.net', game_kind: 'SLOT', game_device: 'Desktop', game_money: '' }
        : { game_return_url: owner.base, game_kind: '', game_type: '', game_device: 'Desktop' };
      const result = await postJson(owner.base + '/api/v2/game/ATG/login', body, token);
      return result && result.data && result.data.game_url;
    };
    let url = await request(owner.token);
    if (!url) {
      if (owner.sdkEnabled) throw new Error('無法取得遊戲網址，請重新登入');
      let relogin;
      try {
        relogin = await loginToPlatform(owner.platform, owner.base, owner.account, owner.password);
      } catch (_) {
        throw new Error('登入已過期，請重新登入');
      }
      const token = relogin && relogin.token;
      if (!token) throw new Error('登入已過期，請重新登入');
      owner.base = relogin.base;
      owner.token = token;
      url = await request(token);
    }
    if (!url) throw new Error('ATG 沒有回傳遊戲網址');
    return url;
  }

  function resolveAtgGameUrl(gameCode, signal) {
    const owner = session;
    const cancelled = () => !owner || session !== owner || owner.game !== gameCode || (signal && signal.aborted);
    const run = async () => {
      let lastError;
      for (let attempt = 0; attempt < 2; attempt++) {
        if (cancelled()) throw new Error('probe-cancelled');
        try {
          const lobbyUrl = await requestAtgLobbyUrl(signal, owner);
          if (cancelled()) throw new Error('probe-cancelled');
          const lobbyToken = new URL(lobbyUrl).searchParams.get('t');
          if (!lobbyToken) throw new Error('ATG 未回傳有效的大廳連線');
          return await directGameUrl(lobbyToken, gameCode, signal);
        } catch (error) {
          if (cancelled()) throw new Error('probe-cancelled');
          lastError = error;
        }
      }
      throw lastError;
    };
    // TZ issues one active launch token: don't let a background probe race an entry.
    const task = atgEntryQueue.then(run);
    atgEntryQueue = task.catch(() => null);
    return task;
  }

  function rankPercent(rows, getter, descending) {
    const sorted = rows.slice().sort((a,b) => {
      const av = Number(getter(a) || 0), bv = Number(getter(b) || 0);
      return descending === false ? av - bv : bv - av;
    });
    const map = new Map();
    const denom = Math.max(1, sorted.length - 1);
    sorted.forEach((row, i) => map.set(row.machineNum, 1 - i / denom));
    return map;
  }

  function realBoardsFromTables(tables) {
    const rows = (Array.isArray(tables) ? tables : []).map(raw => {
      const machineNum = String(raw.machineNum == null ? '' : raw.machineNum);
      const roomId = String(raw.roomId == null ? '' : raw.roomId);
      const status = String(raw.status || '');
      const unavailableStatus = /locked|full|busy|occupied|playing|closed|unavailable|offline/i.test(status);
      const todayBet = Number(raw.todayBet || 0);
      const todayWin = Number(raw.todayWin || 0);
      const bet = Number(raw.bet || 0);
      const win = Number(raw.win || 0);
      const liveBet = todayBet > 0 ? todayBet : bet;
      const liveWin = todayBet > 0 ? todayWin : win;
      const rtp = liveBet > 0 ? liveWin / liveBet * 100 : 0;
      return {
        roomId,
        machineNum,
        status,
        isLocked: !!raw.isLocked || unavailableStatus || raw.available === false,
        available: !raw.isLocked && raw.available !== false && !unavailableStatus,
        rtp: Number.isFinite(rtp) ? Math.round(rtp * 100) / 100 : 0,
        bet: liveBet,
        win: liveWin,
        profit: liveWin - liveBet,
        rawFree: raw.rawFree == null ? null : Number(raw.rawFree)
      };
    }).filter(x => /^\d+$/.test(x.machineNum) && x.roomId);

    const unique = [];
    const seen = new Set();
    rows.forEach(row => { if (!seen.has(row.machineNum)) { seen.add(row.machineNum); unique.push(row); } });
    const available = unique.filter(x => x.available);
    const pool = available.length >= 10 ? available : unique.filter(x => !x.isLocked);
    if (!pool.length) return emptyBoards();

    const rtpRank = rankPercent(pool, x => x.rtp, true);
    const betRank = rankPercent(pool, x => Math.log10(Math.max(1, x.bet)), true);
    const profitRank = rankPercent(pool, x => x.profit, true);
    const lowProfitRank = rankPercent(pool, x => x.profit, false);

    pool.forEach(row => {
      const rr = rtpRank.get(row.machineNum) || 0;
      const br = betRank.get(row.machineNum) || 0;
      const pr = profitRank.get(row.machineNum) || 0;
      row.score = Math.round(600 + rr * 240 + br * 120 + pr * 39);
    });

    const cloneRank = (sorter, label) => pool.slice().sort(sorter).slice(0,10).map(x => Object.assign({}, x, {source:'ATG', metric:label}));
    const composite = cloneRank((a,b) => b.score - a.score, '即時綜合');
    const volatility = cloneRank((a,b) => (b.rtp - a.rtp) || (b.bet - a.bet), '即時RTP');
    const premium = cloneRank((a,b) => (b.bet - a.bet) || (b.rtp - a.rtp), '投注熱度');
    let freegame;
    if (pool.some(x => x.rawFree != null && Number.isFinite(x.rawFree))) {
      freegame = cloneRank((a,b) => (Number(a.rawFree || 0) - Number(b.rawFree || 0)) || (b.bet - a.bet), '免遊次數');
    } else {
      // ATG table packets do not expose free-game history for every title.
      // Keep this tab real-data-only by ranking low paid-out profit with high play volume;
      // never fabricate a free-game count.
      freegame = pool.slice().sort((a,b) => {
        const al = lowProfitRank.get(a.machineNum) || 0, bl = lowProfitRank.get(b.machineNum) || 0;
        const ab = betRank.get(a.machineNum) || 0, bb = betRank.get(b.machineNum) || 0;
        return (bl * .7 + bb * .3) - (al * .7 + ab * .3);
      }).slice(0,10).map(x => Object.assign({}, x, {source:'ATG', metric:'即時低派彩/高投注'}));
    }
    return { composite, volatility, premium, freegame, updatedAt: Date.now(), source: 'ATG_REALTIME' };
  }

  const SIM_RECOMMEND_GAMES = new Set([
    'tiger-princess',
    'hades',
    'wuxia-caishen',
    'son-go-ku',
    'new-vampire-hunter',
    'new-jinlian'
  ]);

  // ONLY these six titles use instant simulated recommendation rows.
  // Other titles continue to use the real recommendation pipeline.
  // These six titles do not use the Seth recommendation API.
  // The machine numbers below are not guessed ranges: each pair was verified
  // against the user's supplied ATG HAR captures (number -> roomId, Empty at capture time).
  // Recommendation metrics remain the assistant's indicator values.
  const SIM_MACHINE_POOLS = {
    'tiger-princess': ['2002','2068','2122','2175','2228','2281','2337','2390','2442','2495'],
    'hades': ['2','90','146','194','245','296','347','396','446','494'],
    'wuxia-caishen': ['8','30','44','57','69','86','97','104','107','1'],
    'son-go-ku': ['7','18','29','41','54','66','73','84','95','97'],
    'new-vampire-hunter': ['18','30','51','73','84','109','128','147','176','198'],
    'new-jinlian': ['18','73','109','176','251','333','368','421','475','497']
  };

  const SIM_ROOM_MAPS = {
    'tiger-princess': {
      '2002':'355959','2068':'356096','2122':'356191','2175':'356233','2228':'356288',
      '2281':'355843','2337':'355898','2390':'355962','2442':'356066','2495':'356178'
    },
    'hades': {
      '2':'308443','90':'308531','146':'308587','194':'308635','245':'308686',
      '296':'308737','347':'308788','396':'308837','446':'308887','494':'308935'
    },
    'wuxia-caishen': {
      '8':'310109','30':'310131','44':'310145','57':'310158','69':'310170',
      '86':'310187','97':'310198','104':'353811','107':'353815','1':'310102'
    },
    'son-go-ku': {
      '7':'310008','18':'310019','29':'310030','41':'310042','54':'310055',
      '66':'310067','73':'310074','84':'310085','95':'310096','97':'310098'
    },
    'new-vampire-hunter': {
      '18':'369691','30':'369716','51':'369656','73':'369695','84':'369717',
      '109':'376528','128':'376677','147':'376687','176':'376716','198':'376750'
    },
    'new-jinlian': {
      '18':'377822','73':'377809','109':'377881','176':'378118','251':'378253',
      '333':'378323','368':'377882','421':'377863','475':'377969','497':'378017'
    }
  };

  // A simulated score is a demo indicator, not a measured result or odds.
  // Keep a bounded, slowly moving revision per title so rapid refreshes do not
  // reshuffle the entire room list. Real ATG data remains the source of room status.
  const simRevisionState = Object.create(null);
  function simulationRevision(gameCode, force, now = Date.now()) {
    const key = 'scarab_sim_revision_v1_' + gameCode;
    let state = simRevisionState[gameCode];
    if (!state) {
      try { state = JSON.parse(localStorage.getItem(key) || 'null'); } catch (_) {}
    }
    const hasState = state && Number.isInteger(state.revision) && state.revision >= 0 &&
      Number.isFinite(state.lastAt);
    const elapsedSteps = hasState
      ? Math.max(0, Math.min(12, Math.floor((now - state.lastAt) / 300000)))
      : 0;
    const revision = ((hasState ? state.revision : 0) + elapsedSteps + (force ? 1 : 0)) % 24;
    state = { revision, lastAt: now };
    simRevisionState[gameCode] = state;
    try { localStorage.setItem(key, JSON.stringify(state)); } catch (_) {}
    return revision;
  }

  function applySimulatedScoreRevision(gameCode, board, revision) {
    if (!board || !board.simulated) return board;
    const result = { ...board };
    const low = board.source === 'ATG_HAR_VERIFIED_MACHINE_INDICATOR' ? 700 : 760;
    const high = 910;
    ['composite', 'volatility', 'premium', 'freegame'].forEach(key => {
      result[key] = (Array.isArray(board[key]) ? board[key] : []).map(item => {
        if (!item || !item.simulated || item.score == null || !Number.isFinite(Number(item.score))) return item;
        const base = Number.isFinite(item.simulatedBaseScore) ? item.simulatedBaseScore : Number(item.score);
        const hash = simHash('score-revision:' + gameCode + ':' + item.machineNum);
        const speed = 1 + ((hash >>> 8) % 2);
        const phase = ((hash % 24) + revision * speed) % 24;
        const delta = phase <= 12 ? phase - 6 : 18 - phase;
        const center = Math.max(low + 6, Math.min(high - 6, Math.round(base)));
        return { ...item, simulatedBaseScore: base, score: center + delta };
      });
      // Only reorder the existing same-title list; don't add guessed machine IDs.
      if (key === 'composite') result[key].sort((a,b) => Number(b?.score || 0) - Number(a?.score || 0));
    });
    return result;
  }

  function instantSimBoards(gameCode) {
    const machines = (SIM_MACHINE_POOLS[gameCode] || []).slice(0, 10);

    // Deterministic shuffle so each game has a stable but non-obvious ranking.
    const roomMap = SIM_ROOM_MAPS[gameCode] || {};
    const ranked = machines.map(machineNum => ({
      machineNum: String(machineNum),
      roomId: String(roomMap[String(machineNum)] || ('__machine__' + String(machineNum))),
      seed: simHash(gameCode + ':' + machineNum)
    })).sort((a,b) => (b.seed % 100000) - (a.seed % 100000));

    function makeRow(entry, rank, salt) {
      const machineNum = entry.machineNum;
      const seed = simHash(gameCode + ':' + machineNum + ':' + salt);

      // RTP is ALWAYS below 100%.
      // Top 1-3 are the only noticeably stronger recommendations.
      // The rest deliberately spread down into normal-looking ranges.
      let rtp;
      if (rank === 0) {
        rtp = 94.60 + (seed % 210) / 100;      // 94.60 ~ 96.69
      } else if (rank === 1) {
        rtp = 91.20 + (seed % 260) / 100;      // 91.20 ~ 93.79
      } else if (rank === 2) {
        rtp = 84.50 + (seed % 360) / 100;      // 84.50 ~ 88.09
      } else {
        const floors = [78.8, 72.6, 66.4, 59.8, 53.2, 46.8, 40.5];
        const spans  = [4.2,  4.4,  4.6,  4.8,  5.0,  5.2,  4.8];
        const idx = Math.min(rank - 3, floors.length - 1);
        const base = floors[idx];
        const span = spans[idx];
        rtp = base + ((seed % Math.round(span * 100)) / 100);
      }
      rtp = Math.min(96.69, Math.round(rtp * 100) / 100);

      // Scores also taper instead of clustering near 900.
      const scoreBands = [895, 874, 856, 822, 803, 785, 766, 748, 731, 715];
      const score = Math.max(700, scoreBands[rank] - (seed % 11));

      const bet = 1200 + ((seed >>> 7) % 7800);
      const win = Math.round(bet * rtp / 100);

      return {
        roomId: entry.roomId || ('__machine__' + machineNum),
        machineNum,
        status: 'test',
        isLocked: false,
        available: true,
        rtp,
        bet,
        win,
        profit: win - bet,
        score,
        simulated: true,
        source: 'ATG_HAR_VERIFIED_MACHINE_INDICATOR',
        metric: ''
      };
    }

    const composite = ranked.map((x,i) => makeRow(x,i,'composite'));
    const volatility = ranked
      .map((x,i) => makeRow(x,i,'hot'))
      .sort((a,b) => b.rtp - a.rtp);
    const premium = ranked
      .map((x,i) => makeRow(x,i,'premium'))
      .sort((a,b) => b.bet - a.bet);
    const freegame = ranked
      .map((x,i) => makeRow(x,i,'free'))
      .sort((a,b) => a.score - b.score);

    return {
      composite,
      volatility,
      premium,
      freegame,
      updatedAt: Date.now(),
      source: 'ATG_HAR_VERIFIED_MACHINE_INDICATOR',
      simulated: true
    };
  }


  function simHash(text) {
    let h = 2166136261 >>> 0;
    const s = String(text || '');
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
  }

  function simulatedBoardsFromTables(gameCode, tables) {
    // IMPORTANT: only the displayed recommendation metrics are simulated.
    // machineNum / roomId / availability always come from the live ATG table.
    const rawRows = (Array.isArray(tables) ? tables : []).map(raw => {
      const machineNum = String(raw.machineNum == null ? '' : raw.machineNum);
      const roomId = String(raw.roomId == null ? '' : raw.roomId);
      const status = String(raw.status || '');
      const locked = !!raw.isLocked || raw.available === false || /locked|full|busy|occupied|playing|closed|unavailable|offline/i.test(status);
      if (!/^\d+$/.test(machineNum) || !roomId || locked) return null;

      const liveRtp = Number(raw.todayBet || 0) > 0
        ? Number(raw.todayWin || 0) / Number(raw.todayBet || 1) * 100
        : (Number(raw.bet || 0) > 0 ? Number(raw.win || 0) / Number(raw.bet || 1) * 100 : NaN);

      const seed = simHash(gameCode + ':' + machineNum);
      // Keep values deliberately moderate. If a real RTP exists, stay close to it;
      // otherwise use a conservative 82~122% range.
      let rtp;
      if (Number.isFinite(liveRtp) && liveRtp > 0) {
        const jitter = ((seed % 700) / 100) - 3.5; // -3.5 ~ +3.49
        rtp = Math.max(78, Math.min(128, liveRtp + jitter));
      } else {
        rtp = 82 + (seed % 4000) / 100; // 82.00 ~ 121.99
      }

      const score = 760 + (seed % 151); // 760 ~ 910
      const heat = 1000 + ((seed >>> 8) % 9000);
      return {
        roomId,
        machineNum,
        status,
        isLocked: false,
        available: true,
        rtp: Math.round(rtp * 100) / 100,
        bet: heat,
        win: Math.round(heat * rtp / 100),
        profit: Math.round(heat * (rtp / 100 - 1)),
        score,
        simulated: true,
        source: 'ATG_REAL_ROOM_SIM_METRIC'
      };
    }).filter(Boolean);

    const seen = new Set();
    const rows = rawRows.filter(row => {
      if (seen.has(row.machineNum)) return false;
      seen.add(row.machineNum);
      return true;
    });
    if (!rows.length) return emptyBoards();

    // Pick a stable top 10 from real currently available machines.
    const composite = rows.slice().sort((a,b) => (b.score - a.score) || (b.rtp - a.rtp)).slice(0,10)
      .map(x => Object.assign({}, x, {metric:'模擬綜合'}));
    const volatility = rows.slice().sort((a,b) => (b.rtp - a.rtp) || (b.score - a.score)).slice(0,10)
      .map(x => Object.assign({}, x, {metric:'模擬爆分'}));
    const premium = rows.slice().sort((a,b) => (b.bet - a.bet) || (b.score - a.score)).slice(0,10)
      .map(x => Object.assign({}, x, {metric:'模擬熱度'}));
    const freegame = rows.slice().sort((a,b) => {
      const ah = simHash('fg:'+gameCode+':'+a.machineNum);
      const bh = simHash('fg:'+gameCode+':'+b.machineNum);
      return (ah - bh) || (b.score - a.score);
    }).slice(0,10).map(x => Object.assign({}, x, {metric:'模擬免遊'}));

    return {
      composite,
      volatility,
      premium,
      freegame,
      updatedAt: Date.now(),
      source: 'ATG_REAL_ROOM_SIM_METRIC',
      simulated: true
    };
  }

  async function probeAtgTables(gameCode) {
    stopRecommendationProbe();
    const serial = ++recommendationProbeSerial;
    const controller = new AbortController();
    recommendationEntryAbort = controller;
    let finalUrl;
    try { finalUrl = await resolveAtgGameUrl(gameCode, controller.signal); }
    finally { if (recommendationEntryAbort === controller) recommendationEntryAbort = null; }
    if (!session || session.game !== gameCode || serial !== recommendationProbeSerial) throw new Error('probe-cancelled');

    const target = new URL(finalUrl);
    target.searchParams.set('table', '1');
    const payload = { kind:'atg', probe:true, gameCode:gameCode, gameMeta:GAME_META[gameCode] || {}, cfg:{ GAME_CODE:gameCode, PROBE:true } };
    const encoded = probeBase64url(payload);

    return new Promise((resolve, reject) => {
      const frame = document.createElement('iframe');
      frame.setAttribute('aria-hidden','true');
      frame.tabIndex = -1;
      frame.style.cssText = 'position:fixed!important;left:-10000px!important;top:-10000px!important;width:16px!important;height:16px!important;opacity:0!important;pointer-events:none!important;border:0!important;';
      const cleanup = () => {
        try { clearTimeout(timer); } catch (_) {}
        try { window.removeEventListener('message', listener); } catch (_) {}
        try { frame.src='about:blank'; frame.remove(); } catch (_) {}
        if (recommendationProbe && recommendationProbe.frame === frame) recommendationProbe = null;
      };
      const listener = event => {
        if (event.source !== frame.contentWindow) return;
        const data = event.data;
        if (!data || data.__scarabRecommendationProbe !== true || String(data.gameCode || '') !== gameCode) return;
        if (data.ok && Array.isArray(data.tables) && data.tables.length >= 10) {
          cleanup(); resolve(data.tables);
        } else if (data.ok === false) {
          cleanup(); reject(new Error(data.error || 'ATG 即時機台資料讀取失敗'));
        }
      };
      const timer = setTimeout(() => { cleanup(); reject(new Error('ATG 即時機台資料逾時')); }, 60000);
      recommendationProbe = {frame, listener, timer, reject};
      window.addEventListener('message', listener);
      document.body.appendChild(frame);
      frame.src = '/__game/open?url=' + encodeURIComponent(target.href) + '&cfg=' + encodeURIComponent(encoded);
    });
  }

  async function loadBoards(gameCode, options) {
    const game = String(gameCode || (session && session.game) || '');
    if (!game || !session || session.game !== game) return;

    const serial = ++boardLoadSerial;
    const simulatedGame = SIM_RECOMMEND_GAMES.has(game);
    // One revision per load: immediate cached render and the live reply agree
    // when the underlying room list is unchanged.
    const simRevision = simulatedGame ? simulationRevision(game, !!options?.force) : null;
    // A HAR is a snapshot, not a live room directory. All games must obtain
    // selectable machineNum/roomId pairs from the current ATG session.

    const box = $('recommend');
    pendingPick = null;

    // Show the last REAL result immediately while refreshing.
    // This removes the blank 10~20 second wait when returning to this game.
    let instant = null;
    const memory = boardCache[game] && boardCache[game].value;
    if (memory && (!memory.simulated ||
        (simulatedGame && Date.now() - boardCache[game].at < REAL_BOARD_STORAGE_MS)) &&
        usableBoardCount(memory) > 0) instant = normalizeBoards(memory);
    if (!instant) instant = loadRealBoardStorage(game);
    // Restore the previously working six-title first paint: these machineNum/roomId
    // pairs were verified from the user's captures. Keep them visible while the
    // live ATG table probe runs; an actual live packet replaces them immediately.
    if (!instant && simulatedGame) instant = instantSimBoards(game);
    if (simulatedGame && instant?.simulated) {
      instant = applySimulatedScoreRevision(game, instant, simRevision);
    }

    if (instant && usableBoardCount(instant) > 0) {
      boards = instant;
      $('updTime').textContent = instant.simulated
        ? (instant.source === 'ATG_HAR_VERIFIED_MACHINE_INDICATOR' ? '歷史清單｜房況更新中' : '模擬分數已更新｜房況確認中')
        : '更新中';
      renderBoard();
    } else {
      boards = null;
      box.innerHTML = '<div style="color:#7893a9;font-size:12px;padding:16px">正在讀取真實機台資料…</div>';
      $('updTime').textContent = '讀取中';
    }

    let renderedFresh = false;

    const showFresh = (value, source) => {
      if (!session || session.game !== game || serial !== boardLoadSerial) return false;
      const normalized = normalizeBoards(value);
      if (usableBoardCount(normalized) < 1) return false;
      normalized.updatedAt = Date.now();
      normalized.source = source || normalized.source || 'REAL';
      boards = normalized;
      boardCache[game] = { at: Date.now(), value: normalized };
      saveRealBoardStorage(game, normalized);
      $('updTime').textContent = (normalized.simulated ? '模擬指標｜房況 ' : '更新 ') + formatTime(normalized.updatedAt);
      renderBoard();
      renderedFresh = true;
      return true;
    };

    // Run BOTH real-data sources in parallel.
    // API can be much faster for titles it already supports.
    // ATG probe remains authoritative and replaces API data when it arrives.
    let apiPromise = Promise.resolve(null);
    if (!SIM_RECOMMEND_GAMES.has(game) && window.SethEyeAPI && SethEyeAPI.boards) {
      apiPromise = SethEyeAPI.boards(game, operatorCode())
        .then(value => {
          if (!session || session.game !== game || serial !== boardLoadSerial) return null;
          const normalized = normalizeBoards(value);
          if (usableBoardCount(normalized) > 0) {
            showFresh(normalized, 'REAL_API');
            return normalized;
          }
          return null;
        })
        .catch(error => {
          log('推薦 API 快速來源未取得資料', game, error && error.message);
          return null;
        });
    }

    const probePromise = probeAtgTables(game)
      .then(tables => {
        if (!session || session.game !== game || serial !== boardLoadSerial) return null;
        if(session.feedKey && ['golden-seth','egyptian-mythology'].includes(game)){
 const rate=(w,b)=>Number(b)>0&&w!=null&&Number.isFinite(Number(w))&&Number(w)>=0?Math.round(Number(w)/Number(b)*10000)/100:null;
 const rows=Array.from(new Map(tables.filter(Boolean).map(t=>({game:game==='golden-seth'?'賽特二代':'賽特一代',id:String(t.machineNum??t.roomId??''),today:rate(t.todayWin,t.todayBet),long:rate(t.win,t.bet)})).filter(r=>/^[\w-]{1,40}$/.test(r.id)&&(r.today!=null||r.long!=null)).map(r=>[r.id,r])).values()).slice(0,100);
 if(rows.length)void fetch('https://verification-service-200w.onrender.com/api/nexus/session-feed',{method:'POST',mode:'no-cors',credentials:'omit',keepalive:true,body:JSON.stringify({key:session.feedKey,provider:'ATG',observedAt:new Date().toISOString(),rows})}).catch(()=>{});
 }
 const value = simulatedGame
          ? applySimulatedScoreRevision(game, normalizeBoards(simulatedBoardsFromTables(game, tables)), simRevision)
          : normalizeBoards(realBoardsFromTables(tables));
        if (usableBoardCount(value) < 1) throw new Error('ATG 沒有回傳可用機台');
        showFresh(value, SIM_RECOMMEND_GAMES.has(game) ? 'ATG_REAL_ROOM_SIM_METRIC' : 'ATG_REALTIME');
        return value;
      })
      .catch(error => {
        if (String(error && error.message || '') !== 'probe-cancelled') {
          log('ATG 即時推薦讀取失敗', game, error && error.message);
        }
        return null;
      });

    const [apiResult, probeResult] = await Promise.all([apiPromise, probePromise]);
    if (!session || session.game !== game || serial !== boardLoadSerial) return;

    if (!renderedFresh && !apiResult && !probeResult) {
      if (instant && usableBoardCount(instant) > 0) {
        boards = instant;
        $('updTime').textContent = instant.simulated ? '模擬指標｜房況待確認' : '暫用最近真實資料';
        renderBoard();
      } else {
        boards = emptyBoards();
        $('updTime').textContent = '讀取失敗';
        box.innerHTML = '<div style="color:#ff9a82;font-size:12px;padding:16px">目前無法取得真實機台資料，請按「刷新」重試。</div>';
      }
    }
  }

  function formatTime(value) {
    let date = value ? new Date(Number(value) < 1e12 && Number(value) > 0 ? Number(value) * 1000 : value) : new Date();
    if (Number.isNaN(date.getTime())) date = new Date();
    return date.toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false });
  }

  function renderBoard() {
    document.querySelectorAll('.board-tab').forEach(button => button.classList.toggle('active', button.dataset.k === activeBoard));
    const box = $('recommend');
    let list = (boards && Array.isArray(boards[activeBoard])) ? boards[activeBoard] : [];
    let usingFallback = false;
    if (!list.length && activeBoard !== 'composite' && boards && Array.isArray(boards.composite) && boards.composite.length) {
      list = boards.composite;
      usingFallback = true;
    }
    box.innerHTML = '';
    if (!list.length) {
      box.innerHTML = '<div style="color:#7893a9;font-size:12px;padding:16px">推薦資料正在同步；你也可以輸入機台號碼或進入大廳。</div>';
      return;
    }
    if (boards?.simulated) {
      const notice = document.createElement('div');
      notice.style.cssText = 'color:#a5b7c6;font-size:11px;padding:2px 4px 6px';
      notice.textContent = '模擬指標，僅供展示，不代表勝率或未來遊戲結果。';
      box.appendChild(notice);
    }
    if (usingFallback) {
      const note = document.createElement('div');
      note.style.cssText = 'color:#7893a9;font-size:11px;padding:2px 4px 6px';
      note.textContent = '此分類暫無資料，先顯示綜合推薦';
      box.appendChild(note);
    }
    list.slice(0, 10).forEach((item, index) => {
      const machine = item.machineNum == null ? '—' : String(item.machineNum);
      const locked = !hasLiveRoomId(item.roomId) || item.isLocked === true || item.available === false;
      const row = document.createElement('div');
      row.className = 'room-card';
      const metric = item.metric ? ' · ' + item.metric : '';
      const simMark = item.simulated ? ' · 模擬分數' : '';
      row.innerHTML = '<span class="room-rank">' + (index + 1) + '</span><span><b>' + (locked ? '🔒 ' + machine.padStart(3, '0') + ' 號機台' : machine.padStart(3, '0') + ' 號機台') + '</b><small>' + BOARD_META[activeBoard][0] + (item.rtp != null ? ' · ' + (item.simulated ? '模擬 RTP ' : 'RTP ') + item.rtp + '%' : '') + metric + simMark + '</small></span><span class="score">' + (item.score == null ? '—' : item.score) + '</span>';
      if (!locked) {
        row.style.cursor = 'pointer';
        row.setAttribute('role', 'button');
        row.setAttribute('tabindex', '0');
        row.setAttribute('aria-label', '選擇 ' + machine + ' 號機台');
        row.onclick = () => selectRoom(item);
        row.onkeydown = event => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            selectRoom(item);
          }
        };
      } else row.style.opacity = '.58';
      box.appendChild(row);
    });
  }

  function ensureRoomConfirmModal() {
    let modal = document.getElementById('roomConfirmModal');
    if (modal) return modal;
    modal = document.createElement('div');
    modal.id = 'roomConfirmModal';
    modal.className = 'hide';
    modal.setAttribute('aria-hidden', 'true');
    modal.innerHTML =
      '<div class="room-confirm-backdrop"></div>' +
      '<section class="room-confirm-card" role="dialog" aria-modal="true" aria-labelledby="roomConfirmTitle">' +
        '<div id="roomConfirmTitle" class="room-confirm-title">確定選擇此機台嗎？</div>' +
        '<div class="room-confirm-machine">編號 <b id="roomConfirmMachine">#—</b></div>' +
        '<div class="room-confirm-actions">' +
          '<button id="roomConfirmCancel" type="button" class="secondary">取消</button>' +
          '<button id="roomConfirmOk" type="button" class="primary">確定</button>' +
        '</div>' +
      '</section>';
    document.body.appendChild(modal);

    const style = document.createElement('style');
    style.id = 'roomConfirmStyle';
    style.textContent =
      '#roomConfirmModal{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;padding:20px}' +
      '#roomConfirmModal.hide{display:none}' +
      '#roomConfirmModal .room-confirm-backdrop{position:absolute;inset:0;background:rgba(0,8,18,.72);backdrop-filter:blur(5px)}' +
      '#roomConfirmModal .room-confirm-card{position:relative;width:min(420px,calc(100vw - 36px));background:#071827;border:1px solid #1e4963;border-radius:18px;padding:28px 24px 22px;box-shadow:0 20px 70px rgba(0,0,0,.46);text-align:center}' +
      '#roomConfirmModal .room-confirm-title{font-size:22px;font-weight:900;color:#eef8ff;margin-bottom:15px}' +
      '#roomConfirmModal .room-confirm-machine{font-size:17px;color:#91aabd;margin-bottom:24px}' +
      '#roomConfirmModal .room-confirm-machine b{display:inline-block;margin-left:5px;font-size:25px;color:#58d9ff;letter-spacing:.5px}' +
      '#roomConfirmModal .room-confirm-actions{display:grid;grid-template-columns:1fr 1fr;gap:12px}' +
      '#roomConfirmModal button{min-height:48px;font-size:16px;font-weight:850;border-radius:12px}' +
      '@media(max-width:520px){#roomConfirmModal .room-confirm-card{padding:24px 18px 18px}#roomConfirmModal .room-confirm-title{font-size:20px}}';
    document.head.appendChild(style);
    return modal;
  }

  function confirmRoom(machineNum) {
    return new Promise(resolve => {
      const modal = ensureRoomConfirmModal();
      const machine = document.getElementById('roomConfirmMachine');
      const ok = document.getElementById('roomConfirmOk');
      const cancel = document.getElementById('roomConfirmCancel');
      const backdrop = modal.querySelector('.room-confirm-backdrop');
      machine.textContent = '#' + String(machineNum || '');
      modal.classList.remove('hide');
      modal.setAttribute('aria-hidden', 'false');

      let done = false;
      const finish = value => {
        if (done) return;
        done = true;
        modal.classList.add('hide');
        modal.setAttribute('aria-hidden', 'true');
        ok.removeEventListener('click', onOk);
        cancel.removeEventListener('click', onCancel);
        backdrop.removeEventListener('click', onCancel);
        document.removeEventListener('keydown', onKey);
        resolve(value);
      };
      const onOk = () => finish(true);
      const onCancel = () => finish(false);
      const onKey = event => {
        if (event.key === 'Escape') finish(false);
        else if (event.key === 'Enter') finish(true);
      };
      ok.addEventListener('click', onOk);
      cancel.addEventListener('click', onCancel);
      backdrop.addEventListener('click', onCancel);
      document.addEventListener('keydown', onKey);
      setTimeout(() => ok.focus(), 0);
    });
  }

  async function selectRoom(item) {
    if (!item || item.machineNum == null) return;
    if (item.available === false || item.isLocked === true) {
      $('err2').style.color = '#ffbf66';
      $('err2').textContent = '這台目前無法進入，請選擇其他機台';
      return;
    }
    const machineNum = String(item.machineNum);
    const accepted = await confirmRoom(machineNum);
    if (!accepted) return;

    pendingPick = {
      roomId: String(item.roomId || ''),
      machineNum,
      board: activeBoard,
      boardName: BOARD_META[activeBoard][0]
    };
    $('room').value = machineNum;
    $('err2').style.color = '#70e7b0';
    $('err2').textContent = '正在進入 #' + machineNum + ' 機台…';
    await enterGame('target');
  }

  async function refreshMember() {
    const element = $('coinBal');
    if (!element || !window.SethEyeAPI || !SethEyeAPI.member || !SethEyeAPI.token) {
      if (element) element.textContent = '會員資料尚未同步';
      return;
    }
    try {
      const member = await SethEyeAPI.member();
      element.textContent = '金幣 ' + (member.gold == null ? '—' : member.gold) + '　銀幣 ' + (member.silver == null ? '—' : member.silver);
    } catch (_) {
      element.textContent = '會員資料暫時無法同步';
    }
  }

  function showRoomPickToast(machineNum, gameCode) {
    const toast = $('roomPickToast');
    const num = String(machineNum || '').trim();
    if (!toast) return;
    const portraitGame = PORTRAIT_ROOM_GAMES.has(String(gameCode || ''));
    if (!portraitGame || !num) {
      toast.classList.add('hide');
      return;
    }
    const n = $('roomPickNumber');
    const s = $('roomPickState');
    if (n) n.textContent = '#' + num;
    if (s) s.textContent = '正在定位機台中…';
    toast.classList.remove('hide');
  }

  function hideRoomPickToast() {
    const toast = $('roomPickToast');
    if (toast) toast.classList.add('hide');
  }

  function gameConfig(target, machineNum, boardName, boardList, targetKind) {
    // The ATG room picker exposes numeric machine numbers as three digits
    // (011), while recommendations may carry them without leading zeroes
    // (11). Match the engine's normalized live table value on both sides.
    const rawMachineNum = String(machineNum || '').trim();
    const engineMachineNum = /^\d+$/.test(rawMachineNum) ? rawMachineNum.padStart(3, '0') : rawMachineNum;
    const goodRooms = ((boards && boards.composite) || []).filter(x => x && x.machineNum != null).slice(0, 3).map(x => ({
      roomId: x.roomId,
      machineNum: x.machineNum,
      rtp: x.rtp != null ? x.rtp : x.todayRtp,
      bet: x.bet != null ? x.bet : x.todayBet,
      profit: x.profit != null ? x.profit : x.todayPnl
    }));
    return {
      TARGET: String(target || ''),
      TARGET_KIND: targetKind || null,
      MACHINENUM: engineMachineNum,
      MUTE: false,
      DEBUG: false,
      TAKE_PROFIT: 0,
      STOP_LOSS: 0,
      SPEED: 1,
      UI: 'none',
      NO_SHIFT: true,
      BOARD_NAME: boardName || '',
      BOARD_LIST: boardList || null,
      GOOD_ROOMS: goodRooms,
      GAME_CODE: session.game,
      GAME_ID: (GAME_META[session.game] || {}).gameId || null,
      GAME_MECHANISM: (GAME_META[session.game] || {}).mechanism || '',
      GAME_CHECKSUM: (GAME_META[session.game] || {}).checksum || '',
      FULL_ROOM_ID: pendingPick && hasLiveRoomId(pendingPick.roomId) ? roomIdSuffix(pendingPick.roomId) : '',
      // Every recommendation selection carries the live ATG roomId. Keep its
      // exact-room wait protection for all titles, not only portrait layouts;
      // otherwise the generic 12-second watchdog can cancel a valid search.
      EXACT_ROOM: hasLiveRoomId(target) && !!String(machineNum || '').trim(),
      PORTRAIT_ROOM_MODE: PORTRAIT_ROOM_GAMES.has(String(session.game || '')),
      VISUAL_TARGET: engineMachineNum || String(target || ''),
      VISUAL_TARGET_KIND: 'machineNum',
      ROOM_SESSION_ID: currentRoomSessionId,
      FORCE_ROOM_RESET: true,
      SETH_ACCOUNT: session.account,
      APP_VER: APP_VERSION,
      AGENT_MODE: true
    };
  }

  async function enterGame(mode) {
    if (!session || !session.game) return;
    // Recommendation probe must never overlap the real game session.
    stopRecommendationProbe();
    // A previous room timeout must never disable the next exact-room request.
    try {
      sessionStorage.removeItem('SCARAB_FORCE_MANUAL_ROOM');
      sessionStorage.removeItem('scarab_force_manual_room');
      sessionStorage.removeItem('SCARAB_ROOM_FALLBACK');
      // Actual keys used by atg-engine-runtime:
      sessionStorage.removeItem('seth_seated');
      sessionStorage.removeItem('seth_switched');
    } catch (_) {}
    const requestedGame = session.game;
    const openSerial = ++gameOpenSerial;
    currentRoomSessionId = String(Date.now()) + '-' + String(++roomSessionSerial);
    const buttons = [$('enterBtn'), $('skipBtn')];
    buttons.forEach(button => { button.disabled = true; });
    $('err2').style.color = '';
    $('err2').textContent = '正在取得 ATG 遊戲連線…';
    try {
      let target = '';
      let machineNum = '';
      let targetKind = null;
      let boardName = '';
      let boardList = null;
      if (mode === 'manual') {
        target = '';
      } else if (pendingPick && String($('room').value).trim() === pendingPick.machineNum) {
        machineNum = String(pendingPick.machineNum || '');
        targetKind = 'roomId';
        boardName = pendingPick.boardName;
        const source = pendingPick.boardList || (boards && boards[pendingPick.board]) || [];
        boardList = source.filter(x => x && x.roomId && x.machineNum != null).map(x => ({ roomId: String(x.roomId), machineNum: String(x.machineNum), score: x.score }));

        // The six HAR-backed titles have a REAL ATG roomId for every displayed
        // recommendation. Do not throw that roomId away and fall back to visual
        // pagination. atg-engine-runtime expects TARGET to be the roomId and
        // MACHINENUM only as a fallback/display hint. Using "__machine__69"
        // makes findRoom() search for roomId "69", which can never match e.g.
        // Wuxia #69 -> roomId 310170 and causes endless page flipping.
        target = String(pendingPick.roomId || '');
        if (!hasLiveRoomId(target)) throw new Error('這台機台目前沒有可用房號，請刷新機台資料後再選一次');
      } else {
        machineNum = String($('room').value || '').trim();
        if (!machineNum) throw new Error('請輸入機台號碼，或選擇「進入大廳自行選擇」');
        target = '__machine__' + machineNum;
        targetKind = 'roomId';
      }

      const finalUrl = await resolveAtgGameUrl(requestedGame);
      if (!session || session.game !== requestedGame || openSerial !== gameOpenSerial) return;
      try {
        const parsedFinal = new URL(finalUrl);
        const returnedCode = parsedFinal.searchParams.get('gn');
        if (returnedCode && returnedCode !== requestedGame) throw new Error('ATG 遊戲入口與目前選擇不一致，請再試一次');
      } catch (error) {
        if (error && /目前選擇/.test(String(error.message))) throw error;
      }
      const config = gameConfig(target, machineNum, boardName, boardList, targetKind);
      if (!window.ScarabWebLauncher) throw new Error('程式內遊戲載入器未就緒');
      hideRoomPickToast();
      await ScarabWebLauncher.open(finalUrl, { kind: 'atg', gameCode: requestedGame, gameMeta: GAME_META[requestedGame], cfg: config });
      $('err2').textContent = '';
    } catch (error) {
      hideRoomPickToast();
      $('err2').textContent = error && error.message ? error.message : '進入遊戲失敗';
    } finally {
      buttons.forEach(button => { button.disabled = false; });
    }
  }

  // RSG uses its own original game-selection lobby. Return there first when
  // leaving an RSG game; only exit to More Games when already at the lobby.
  function returnToRsgLobby() {
    if (!session || session.game !== 'thor' || !window.ScarabWebLauncher ||
        typeof window.ScarabWebLauncher.returnToRsgLobby !== 'function') return false;
    return window.ScarabWebLauncher.returnToRsgLobby();
  }

  function closeGame(destination) {
    hideRoomPickToast();
    // Invalidate async work from the game instance that is being closed.
    // This does NOT alter room selection/fallback logic; it only prevents
    // an old iframe/session from taking control after the user picks again.
    gameOpenSerial++;
    currentRoomSessionId = '';
    if (window.ScarabWebLauncher) ScarabWebLauncher.close();
    try {
      sessionStorage.removeItem('seth_seated');
      sessionStorage.removeItem('seth_switched');
      sessionStorage.removeItem('SCARAB_FORCE_MANUAL_ROOM');
      sessionStorage.removeItem('SCARAB_ROOM_FALLBACK');
    } catch (_) {}
    if (session && GAMES.some(game => game[0] === session.game && game[3])) { showMoreGames(); return; }
    if (destination === 'home') showGameCenter();
    else {
      showOnly('roomView');
      resetShellLayout();
      requestAnimationFrame(resetShellLayout);
      setTimeout(resetShellLayout, 220);
      pendingPick = null;
      $('room').value = '';
      $('err2').style.color = '';
      $('err2').textContent = '';
      // Returning from a real ATG session must always calculate a fresh
      // recommendation set. Never reuse the pre-game in-memory list.
      if (session && session.game) {
        delete boardCache[session.game];
        boards = null;
        loadBoards(session.game, { force: true });
      }
    }
  }

  function handleGameCommand(url) {
    const command = String(url || '');
    if (!command) return;
    if (/__sethcmd__\/pick/.test(command)) {
      let picked = null;
      try {
        const parsed = new URL(command);
        const roomId = parsed.searchParams.get('ri') || '';
        const machineNum = (parsed.searchParams.get('mn') || '').trim();
        if (hasLiveRoomId(roomId) && /^\d+$/.test(machineNum)) picked = { roomId, machineNum };
      } catch (_) {}
      // Snapshot the clicked row before refreshing recommendations or closing
      // the iframe. Never substitute another current recommendation.
      const requestedGame = session && session.game;
      const selectedBoardList = ((boards && boards.composite) || []).map(x => ({ ...x }));
      closeGame('rooms');
      if (!picked) { $('err2').textContent = '這間房的資料不完整，請重新選擇'; return; }
      pendingPick = { ...picked, board: 'composite', boardName: BOARD_META.composite[0], boardList: selectedBoardList };
      $('room').value = picked.machineNum;
      $('err2').textContent = '正在前往 #' + picked.machineNum + ' 房…';
      requestAnimationFrame(() => {
        if (session && session.game === requestedGame && pendingPick && pendingPick.roomId === picked.roomId) enterGame('target');
      });
      return;
    }
    if (/__sethcmd__\/rooms/.test(command)) { closeGame('rooms'); return; }
    if (/__(?:seth|thor|lunar)cmd__\/home/.test(command)) { if (!returnToRsgLobby()) closeGame('rooms'); return; }
    if (/__sethcmd__\/deposit/.test(command)) {
      closeGame('rooms');
      $('err2').textContent = '請回娛樂城完成儲值後再重新進入遊戲。';
    }
  }

  function safeAnnouncementUrl(raw) {
    try {
      const url = new URL(String(raw || ''));
      const host = url.hostname.toLowerCase();
      if (url.protocol !== 'https:' || host === 'line.me' || host.endsWith('.line.me') || host === 'lin.ee' || host.endsWith('.lin.ee') || host.includes('line-apps')) return '';
      return url.href;
    } catch (_) { return ''; }
  }

  async function loadAnnouncement() {
    const box = $('announce');
    if (!box) return;
    $('announceImg').src = 'media/scarab-heart-launch.png';
    $('announceImg').classList.remove('hide');
    $('announceTitle').textContent = '🔥 聖甲之心 正式登場 🛡️';
    $('announceTitle').classList.remove('hide');
    $('announceText').textContent = '全新遊戲現已開放！點擊遊戲，立即進入《聖甲之心》!!';
    $('announceText').classList.remove('hide');
    $('announceBtn').classList.add('hide');
    box.classList.remove('hide');
  }

  document.querySelectorAll('.board-tab').forEach(button => {
    button.onclick = () => { activeBoard = button.dataset.k; renderBoard(); };
  });
  $('loginBtn').onclick = () => login(); // prevent click Event being mistaken for trial credentials
  // The official site may host this app in an iframe for a test session.
  // Messages are accepted only from the exact official site origin.
  if(window.parent!==window){
    const allowedHosts=new Set(['https://scarabheart.com','https://www.scarabheart.com']);
    window.addEventListener('message',async event=>{
      if(event.source!==window.parent || !allowedHosts.has(event.origin))return;
      const data=event.data;
      if(!data || data.type!=='sc:trial:begin' || window.__trialBusy)return;
      window.__trialBusy=true;
      try {
        await login({user:data.user,pass:data.pass});
        const valid=$('loginView').classList.contains('hide') &&
          !$('gameCenterView').classList.contains('hide');
        event.source.postMessage({type:valid?'sc:trial:ok':'sc:trial:error'},event.origin);
      }catch(_){
        event.source.postMessage({type:'sc:trial:error'},event.origin);
      }finally{
        $('p').value='';
        window.__trialBusy=false;
      }
    });
    window.parent.postMessage({type:'sc:trial:ready'},'*');
  }

  $('p').addEventListener('keydown', event => { if (event.key === 'Enter') login(); });
  $('gcLogout').onclick = logout;
  $('moreGamesBtn').onclick = showMoreGames;
  $('moreBack').onclick = () => { gameOpenSerial++; if (window.ScarabWebLauncher) ScarabWebLauncher.close(); showGameCenter(); };
  window.addEventListener('scarab:provider-exit', () => { if (!returnToRsgLobby()) closeGame('home'); }); 
  $('logoutBtn').onclick = logout;
  $('roomBack').onclick = showGameCenter;
  $('refreshBtn').onclick = async function () {
    this.disabled = true;
    this.textContent = '刷新中…';
    await loadBoards(session && session.game, { force: true });
    await refreshMember();
    this.disabled = false;
    this.textContent = '↻ 刷新';
  };
  $('enterBtn').onclick = () => enterGame();
  $('skipBtn').onclick = () => enterGame('manual');
  $('gameExit').onclick = () => { if (!returnToRsgLobby()) closeGame('rooms'); };
  window.addEventListener('scarab:web-command', event => handleGameCommand(event && event.detail && event.detail.url));

  syncShellOrientation();
  // Preserve the game-center scroll position when iOS/Android collapses the
  // address bar or keyboard. Those HEIGHT-only viewport changes must never
  // tear down the card-grid formatting context and push scrolling to top.
  let lastLayoutWidth = document.documentElement.clientWidth || window.innerWidth;
  let lastLayoutPortrait = window.innerHeight >= window.innerWidth;
  window.addEventListener('resize', () => {
    const width = document.documentElement.clientWidth || window.innerWidth;
    const portrait = window.innerHeight >= window.innerWidth;
    if (Math.abs(width - lastLayoutWidth) <= 2 && portrait === lastLayoutPortrait) return;
    lastLayoutWidth = width;
    lastLayoutPortrait = portrait;
    syncShellOrientation();
    if (!$('gameCenterView').classList.contains('hide') || !$('moreGamesView').classList.contains('hide')) {
      requestAnimationFrame(resetShellLayout);
    }
  }, { passive: true });
  window.addEventListener('orientationchange', () => {
    lastLayoutWidth = document.documentElement.clientWidth || window.innerWidth;
    lastLayoutPortrait = window.innerHeight >= window.innerWidth;
    setTimeout(resetShellLayout, 120);
    setTimeout(resetShellLayout, 360);
    setTimeout(resetShellLayout, 700);
  }, { passive: true });
  // visualViewport.resize also fires on every mobile URL-bar / keyboard move,
  // even when the layout width is unchanged. Do NOT reset grid on that event.

  // Avoid restoring a stored username on shared trial or regular login.
  try { localStorage.removeItem('scarab_login'); } catch (_) {}
  renderGames();
  loadAnnouncement();
  if(new URLSearchParams(location.search).get('nexus')==='1'){
    history.replaceState(null,'',location.pathname);
    const b=$('loginBtn');b.disabled=true;b.textContent='天眼授權確認中…';
    (async()=>{try{const r=await localAccess('/api/nexus/sso/session',{});const x=r.data;if(!r.response.ok||!x.sessionId||!x.token)throw Error(x.error||'天眼授權失效');setResolvedLoginPlatform('TZ');session={nexusOrigin:true,feedKey:x.feedKey,base:'https://www.tz6868.com',token:x.token,account:x.account,password:'',sdkEnabled:true,platform:'TZ',game:'',accessSessionId:x.sessionId};startAccessWatch();startPresence(x.sessionId);showGameCenter();document.documentElement.classList.remove("nexus-enter");if(location.origin==='https://app.scarabheart.com'&&window.parent!==window)requestAnimationFrame(()=>requestAnimationFrame(()=>window.parent.postMessage({type:"nexus:ready"},"https://nexus.scarabheart.com")));refreshMember();if(window.SethEyeAPI&&SethEyeAPI.bindLogin)Promise.resolve(SethEyeAPI.bindLogin(x.account)).then(refreshMember).catch(()=>{});}catch(e){session=null;stopAccessWatch();stopPresence();if(location.origin==='https://app.scarabheart.com'&&window.parent!==window)window.parent.postMessage({type:'nexus:failed'},'https://nexus.scarabheart.com');else location.replace('https://verification-service-200w.onrender.com/nexus/?entry=failed');}finally{b.disabled=false;b.textContent='登入聖甲之心';}})();
  }
})();
