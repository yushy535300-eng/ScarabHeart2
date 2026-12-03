/* Browser launcher: TZ/OFA login stays in the browser; ATG runs inside the
   ScarabHeart page through the same-origin game proxy. */
(function () {
  'use strict';

  var nativeFetch = window.fetch.bind(window);
  var NativeWebSocket = window.WebSocket;
  var loadTimer = null;
  // Serialize provider cleanup before a new iframe opens, to prevent an old
  // /__game/close response from clearing the next RSG session cookie.
  var pendingProviderClose = Promise.resolve();
  // Remove the v2.60 root worker. It is no longer needed and an old worker
  // should never affect a fresh deploy/recovery.
  try {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.getRegistrations().then(function(list) {
        list.forEach(function(reg) { try { reg.unregister(); } catch (_) {} });
      }).catch(function(){});
    }
  } catch (_) {}

  var frameLoaded = false;
  var currentOpenId = 0;
  var currentRoomSessionId = '';
  var currentKind = '';
  var rsgSessionId = '';
  var rsgSeenLobby = false;
  var rsgAtLobby = false;
  // Inform the embedding official website only when the REAL provider game
  // overlay opens or closes. No tokens or credentials are included.
  function notifyTrialGameWindow(opened) {
    if (window.parent === window) return;
    try {
      window.parent.postMessage({ type: opened ? 'sc:trial:game-open' : 'sc:trial:game-close' }, '*');
    } catch (_) {}
  }
  function rsgPageChange(page) {
    try { window.dispatchEvent(new CustomEvent('scarab:rsg-page',{detail:{page:page}})); } catch (_) {}
  }

  function syncRsgFramePage() {
    if (currentKind !== 'rsg') return;
    var ui = elements(), href = '';
    try { href = String(ui.frame && ui.frame.contentWindow && ui.frame.contentWindow.location.href || ''); }
    catch (_) { return; }
    if (!href) return;
    try {
      var local = new URL(href, location.origin);
      if (local.origin !== location.origin) return;
      var match = local.pathname.match(/^\/__game\/([a-f0-9]{24})(?:\/|$)/i);
      if (!match) return;
      rsgSessionId = match[1];
      var effectivePath = local.pathname.slice(('/__game/' + match[1]).length);
      if (effectivePath === '/__remote') {
        var remote = local.searchParams.get('url');
        if (remote) effectivePath = new URL(remote).pathname;
      }
      if (/^\/Lobby2?\/Index(?:\/|$)/i.test(effectivePath)) {
        rsgAtLobby = true;
        rsgSeenLobby = true;
        rsgPageChange('lobby');
      } else if (/^\/Web\/SlotGame\d+(?:\/|$)/i.test(effectivePath)) {
        rsgAtLobby = false;
        rsgPageChange('game');
      }
    } catch (_) {}
  }

  function returnToRsgLobby() {
    if (currentKind !== 'rsg') return false;
    syncRsgFramePage();
    // Pressing Return while already at the original RSG lobby exits the platform.
    if (rsgAtLobby || !rsgSessionId) return false;
    var ui = elements();
    if (!ui.frame) return false;
    frameLoaded = false;
    setLoading('正在返回 RSG 選遊戲畫面…', false);
    rsgPageChange('loading');
    ui.frame.src = '/__game/' + rsgSessionId + '/__rsg-return';
    return true;
  }

  function needsBackendProxy(raw) {
    try {
      var url = new URL(raw, location.href);
      var host = url.hostname.toLowerCase();
      return url.origin !== location.origin &&
        (host === 'seth-eye.com' || /\.seth-eye\.com$/.test(host));
    } catch (_) {
      return false;
    }
  }

  // Only the ScarabHeart member API uses the server proxy. TZ/OFA must be
  // requested directly from the user's browser; routing it through Render is
  // what produced the repeated HTTP 403 responses.
  window.fetch = function (input, init) {
    var raw = typeof input === 'string' ? input : (input && input.url) || '';
    if (needsBackendProxy(raw)) {
      return nativeFetch('/__api?url=' + encodeURIComponent(new URL(raw, location.href).href), init);
    }
    return nativeFetch(input, init);
  };

  // The short lobby exchange is proxied because the ATG Socket.IO endpoint
  // validates Origin. The game itself gets its own session-bound socket route.
  window.WebSocket = function (url, protocols) {
    try {
      var parsed = new URL(url, location.href);
      var host = parsed.hostname.toLowerCase();
      if (/^wss?:$/.test(parsed.protocol) &&
          (host === 'godeebxp.com' || /\.godeebxp\.com$/.test(host))) {
        var local = (location.protocol === 'https:' ? 'wss:' : 'ws:') + '//' +
          location.host + '/__lobby-socket?url=' + encodeURIComponent(parsed.href);
        return protocols ? new NativeWebSocket(local, protocols) : new NativeWebSocket(local);
      }
    } catch (_) {}
    return protocols ? new NativeWebSocket(url, protocols) : new NativeWebSocket(url);
  };
  window.WebSocket.prototype = NativeWebSocket.prototype;
  Object.keys(NativeWebSocket).forEach(function (key) {
    try { window.WebSocket[key] = NativeWebSocket[key]; } catch (_) {}
  });
  // Chrome exposes these constants as non-enumerable properties. Socket.IO
  // checks them on the constructor, so copy them explicitly to the wrapper.
  ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED'].forEach(function (key) {
    try {
      Object.defineProperty(window.WebSocket, key, {
        value: NativeWebSocket[key],
        configurable: true
      });
    } catch (_) {}
  });

  function base64url(value) {
    var bytes = new TextEncoder().encode(JSON.stringify(value || {}));
    var binary = '';
    for (var i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }

  function elements() {
    return {
      view: document.getElementById('gameView'),
      frame: document.getElementById('gameFrame'),
      loading: document.getElementById('gameLoading'),
      status: document.getElementById('gameLoadStatus')
    };
  }

  function setLoading(message, done) {
    var ui = elements();
    if (ui.status && message) ui.status.textContent = message;
    if (ui.loading) ui.loading.classList.toggle('done', !!done);
  }

  function roomPickVisual(state, message) {
    // v3.14: the game already has the original centered Scarab Heart locator.
    // Keep the old outer page toast permanently hidden so two locators never overlap.
    var box=document.getElementById('roomPickToast');
    if(box) box.classList.add('hide');
  }

  function readTzScarabSetting() {
    var root = document.documentElement;
    return new Promise(function (resolve) {
      var observer = new MutationObserver(read);
      var timer = setTimeout(function () { finish(root.dataset.tzScarabTest || 'missing'); }, 14000);
      function finish(value) { clearTimeout(timer); observer.disconnect(); resolve(value); }
      function read() {
        var state = root.dataset.tzScarabTest;
        if (state && state !== 'pending') finish(state);
      }
      observer.observe(root, {attributes: true, attributeFilter: ['data-tz-scarab-test']});
      read();
    });
  }

  async function openInApp(raw, payload) {
    var launchPayload = payload || {};
    if (new URLSearchParams(location.search).get('tzScarabTest') === '1') {
      var setting = await readTzScarabSetting();
      if (setting !== 'on' && setting !== 'off') {
        throw new Error({
          missing: '找不到 TZ iPhone 腳本，請更新至 1.0.9 並允許在此網站執行。',
          unpaired: '此 Safari 尚未讀到 TZ 共用授權，請回 TZ 浮球確認共用授權。',
          denied: '目前授權未開通聖甲之心或已失效。'
        }[setting] || 'TZ 共用授權確認逾時，請重新整理測試入口。');
      }
      launchPayload = Object.assign({}, launchPayload, {scarabAssistant: setting === 'on'});
      document.documentElement.dataset.scarabAssistant = setting;
    }
    var kind = String(payload && payload.kind || 'atg');
    currentKind = kind;
    rsgSessionId = '';
    rsgSeenLobby = false;
    rsgAtLobby = false;
    rsgPageChange('loading');
    var label = kind === 'qt' ? '月兔' : kind === 'rsg' ? 'RSG平台' : 'ATG';
    currentRoomSessionId = String(payload && payload.cfg && payload.cfg.ROOM_SESSION_ID || '');
    try {
      sessionStorage.removeItem('SCARAB_FORCE_MANUAL_ROOM');
      sessionStorage.removeItem('scarab_force_manual_room');
      sessionStorage.removeItem('SCARAB_ROOM_FALLBACK');
      sessionStorage.removeItem('SCARAB_ROOM_DONE');
      sessionStorage.removeItem('SCARAB_LAST_ROOM');
      sessionStorage.removeItem('SCARAB_LAST_MACHINE');
      sessionStorage.removeItem('SCARAB_ROOM_SESSION');
      sessionStorage.removeItem('seth_seated');
      sessionStorage.removeItem('seth_switched');
    } catch (_) {}
    var source;
    try {
      source = new URL(raw, location.href);
      if (source.protocol !== 'https:') throw new Error('invalid protocol');
    } catch (_) {
      throw new Error(label + '遊戲網址無效');
    }
    var ui = elements();
    if (!ui.view || !ui.frame) throw new Error('找不到程式內遊戲視窗');
    clearTimeout(loadTimer);
    frameLoaded = false;
    var openId = ++currentOpenId;
    setLoading('正在連線 ' + label + ' 遊戲…', false);
    ui.view.classList.remove('hide');
    notifyTrialGameWindow(true);
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
    var encoded = base64url(launchPayload);
    try {
      ui.frame.setAttribute('loading', 'eager');
      ui.frame.setAttribute('fetchpriority', 'high');
    } catch (_) {}

    ui.frame.onload = function () {
      if (openId !== currentOpenId) return;
      frameLoaded = true;
      syncRsgFramePage();
      setLoading('遊戲已載入，懸浮工具背景連線中…', true);
      clearTimeout(loadTimer);
    };

    try {
      var currentSrc = String(ui.frame.getAttribute('src') || '');
      if (currentSrc && currentSrc !== 'about:blank') ui.frame.src = 'about:blank';
    } catch (_) {}

    // A quick Back -> RSG re-entry must not race the previous session cleanup.
    return pendingProviderClose.catch(function () {}).then(function () {
      if (openId !== currentOpenId || currentKind !== kind) return false;
      ui.frame.src = '/__game/open?url=' + encodeURIComponent(source.href) +
        '&cfg=' + encodeURIComponent(encoded);
      return true;
    });
  }

  function closeInApp() {
    var ui = elements();
    if (currentKind === 'rsg') syncRsgFramePage();
    var closingSid = rsgSessionId;
    pendingProviderClose = pendingProviderClose.catch(function () {}).then(function () {
      return nativeFetch('/__game/close', {
        method: 'POST', credentials: 'same-origin',
        headers: closingSid ? { 'X-Scarab-Game-Session': closingSid } : {}
      });
    }).catch(function () { /* Allow re-entry even if cleanup request fails. */ });
    clearTimeout(loadTimer);
    frameLoaded = false;
    currentOpenId++;
    currentRoomSessionId = '';
    currentKind = '';
    rsgSessionId = '';
    rsgSeenLobby = false;
    rsgAtLobby = false;
    rsgPageChange('closed');
    if (ui.frame) {
      ui.frame.onload = null;
      ui.frame.src = 'about:blank';
    }
    if (ui.view) ui.view.classList.add('hide');
    notifyTrialGameWindow(false);
    roomPickVisual('hide');
    if (ui.loading) ui.loading.classList.remove('done');
    document.documentElement.style.overflow = '';
    document.body.style.overflow = '';
  }

  function activeGameSource(source) {
    var ui=elements();if(!ui.frame||!source)return false;
    try { for(var depth=0;depth<8;depth++){if(source===ui.frame.contentWindow)return true;if(source===source.parent)break;source=source.parent;} } catch(_) {}
    return false;
  }
  window.__SCARAB_GAME_COMMAND=function(url,source){
    if(!activeGameSource(source)||!/^https:\/\/__(?:seth|thor|lunar)cmd__\//.test(String(url)))return false;
    window.dispatchEvent(new CustomEvent('scarab:web-command',{detail:{url:String(url)}}));return true;
  };
  window.addEventListener('message', function (event) {
    var ui = elements();
    if (!activeGameSource(event.source)) return;
    var data = event.data;
    if (data && data.__scarabProviderPage === true && data.provider === 'rsg' && currentKind === 'rsg') {
      syncRsgFramePage();
      if (data.page === 'lobby') {
        rsgAtLobby = true;
        rsgSeenLobby = true;
        rsgPageChange('lobby');
      } else if (data.page === 'game') {
        rsgAtLobby = false;
        rsgPageChange('game');
      }
      return;
    }
    var messageRoomSessionId = data && data.roomSessionId != null ? String(data.roomSessionId) : '';
    // Old game documents are allowed to finish loading, but they are never
    // allowed to control the current room selection.
    if (messageRoomSessionId && currentRoomSessionId && messageRoomSessionId !== currentRoomSessionId) return;
    if (data && data.__scarabCommand === true && typeof data.url === 'string') {
      window.dispatchEvent(new CustomEvent('scarab:web-command', {
        detail: { url: data.url, roomSessionId: messageRoomSessionId }
      }));
      return;
    }
    if (data && data.__scarabStatus === true) {
      if (data.state === 'engine-ready') {
        setLoading('懸浮工具已連線', true);
      } else if (data.state === 'engine-wait' || data.state === 'engine-loading') {
        // Before iframe load this is useful progress. After iframe load it must
        // stay non-blocking or the user sees a fake "game cannot enter" screen.
        setLoading(data.message || '遊戲載入中…', frameLoaded);
      } else if (data.state === 'room-fallback') {
        setLoading(data.message || '已切換手動選房', true);
      } else if (data.state === 'room-searching') {
        roomPickVisual('show', data.message || '正在定位機台中…');
      } else if (data.state === 'room-entered') {
        roomPickVisual('done');
      } else if (data.state === 'room-exact-wait') {
        roomPickVisual('show', data.message || '正在等待指定機台資料');
        setLoading(data.message || '正在等待指定機台資料', true);
      } else if (data.state === 'engine-error') {
        // Assistant failure must never take down the real ATG game.
        setLoading('遊戲可繼續操作；懸浮工具暫時未連線', true);
      }
    }
  });

  window.ScarabWebLauncher = {
    isWeb: true,
    reserve: function () { return true; },
    cancelReserve: function () {},
    open: openInApp,
    close: closeInApp,
    returnToRsgLobby: returnToRsgLobby
  };
  window.Capacitor = window.Capacitor || {
    getPlatform: function () { return 'web'; },
    Plugins: {}
  };
})();
