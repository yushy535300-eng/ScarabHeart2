/* ScarabHeart ATG recommendation probe.
   Supports explicit manual lobby sync and legacy short-lived recommendation frames.
   It observes the authenticated game WebSocket, decodes ATG's deflate payload,
   extracts the real slot-table array, posts it to the parent, then the parent
   destroys the iframe. It never selects a room or spins the game. */
(function () {
  'use strict';
  if (window.__scarabRecommendationProbeInstalled) return;
  window.__scarabRecommendationProbeInstalled = true;

  var manual = window.__SCARAB_WEB_PAYLOAD?.manualBoardSync === true;
  var gameCode = String(window.__SC_GAME_CODE || '');
  // These three ATG titles can publish a smaller valid table list than the
  // legacy probe threshold. Keep every other title on its original rules.
  var smallCatalogGames = new Set(['wuxia-caishen', 'son-go-ku', 'new-jinlian']);
  var minRows = smallCatalogGames.has(gameCode) ? 1 : 10;
  var sent = false;
  var stage = 0;
  function progress(n) {
    if (manual || !strictCatalog || sent || n <= stage) return;
    stage = n;
    try { parent.postMessage({__scarabRecommendationProbe:true,gameCode:gameCode,stage:n}, location.origin); } catch (_) {}
  }
  var startedAt = Date.now();
  var NativeWebSocket = window.WebSocket;

  function num(v) {
    var n = Number(v);
    return Number.isFinite(n) ? n : 0;
  }

  var strictCatalog = smallCatalogGames.has(gameCode);
  progress(1);
  function stat(v) {
    if (!strictCatalog) return num(v);
    if (typeof v !== 'number' && !(typeof v === 'string' && v.trim())) return null;
    return Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : null;
  }

  function normalizeTable(t) {
    if (!t || t.roomId == null) return null;
    var machineNumber = t.number != null ? t.number :
      (t.machineNum != null ? t.machineNum :
      (t.machineNo != null ? t.machineNo :
      (t.tableNumber != null ? t.tableNumber : t.roomNumber)));
    if (machineNumber == null) return null;
    var today = t.today && typeof t.today === 'object' ? t.today : {};
    var todayWin = stat(today.win != null ? today.win : (t.todayWin != null ? t.todayWin : t.winToday));
    var todayBet = stat(today.bet != null ? today.bet : (t.todayBet != null ? t.todayBet : t.betToday));
    var win = stat(t.win);
    var bet = stat(t.bet);
    var status = String(t.status || '');
    return {
      roomId: String(t.roomId),
      machineNum: String(machineNumber),
      status: status,
      isLocked: !!t.isLocked || /locked/i.test(status),
      todayWin: todayWin,
      todayBet: todayBet,
      win: win,
      bet: bet,
      todayRtp: todayBet > 0 ? todayWin / todayBet * 100 : null,
      rtp: bet > 0 ? win / bet * 100 : null,
      rawFree: t.freeGameCount != null ? num(t.freeGameCount) :
        (t.freeSpinCount != null ? num(t.freeSpinCount) :
        (t.fg != null ? num(t.fg) : null))
    };
  }

  function findBestTables(root) {
    var best = null;
    var bestValidRows = 0;
    var seen = typeof WeakSet !== 'undefined' ? new WeakSet() : null;
    var nodes = 0;
    function walk(value, depth) {
      if (!value || depth > 14 || nodes > 80000) return;
      if (typeof value !== 'object') return;
      nodes++;
      if (seen) {
        try { if (seen.has(value)) return; seen.add(value); } catch (_) {}
      }
      if (strictCatalog && value instanceof Map) value = Array.from(value.values());
      if (Array.isArray(value)) {
        var valid = 0;
        for (var i = 0; i < value.length && i < 2000; i++) {
          var x = value[i];
          if (x && typeof x === 'object' && x.roomId != null && (x.number != null || x.machineNum != null ||
            x.machineNo != null || x.tableNumber != null || x.roomNumber != null)) valid++;
        }
        // Preserve the legacy three-row discovery rule for all other titles.
        // The affected titles only need one confirmed room to identify their
        // actual table array; rank candidates by valid rows, not array length.
        var enough = smallCatalogGames.has(gameCode) ? valid >= 1 : valid >= Math.min(3, value.length);
        if (enough && valid > bestValidRows) {
          best = value;
          bestValidRows = valid;
        }
        for (var j = 0; j < value.length && j < 5000; j++) walk(value[j], depth + 1);
        return;
      }
      var keys;
      try { keys = Object.keys(value); } catch (_) { return; }
      for (var k = 0; k < keys.length && k < 500; k++) {
        var key = keys[k];
        if (key === 'parent' || key === '_parent' || key === 'node' || key === '_node') continue;
        try { walk(value[key], depth + 1); } catch (_) {}
      }
    }
    walk(root, 0);
    return best;
  }

  function publish(array, source) {
    if (sent || !Array.isArray(array)) return false;
    var rows = [];
    var seen = Object.create(null);
    array.forEach(function (item) {
      var row = normalizeTable(item);
      if (!row || !/^\d+$/.test(row.machineNum)) return;
      if (strictCatalog) {
        progress(3);
        if (!row.roomId.trim() || row.isLocked || item.available === false ||
            /full|busy|occupied|playing|closed|unavailable|offline/i.test(row.status)) return;
        if (!(row.todayBet > 0 && row.todayWin != null) && !(row.bet > 0 && row.win != null)) return;
      }
      if (seen[row.machineNum]) return;
      seen[row.machineNum] = true;
      rows.push(row);
    });
    if (rows.length < minRows) return false;
    sent = true;
    try {
      parent.postMessage({
        __scarabRecommendationProbe: !manual,
        manualBoardSync: manual,
        roomSession: window.__SC_ROOM_SESSION_ID,
        ok: true,
        gameCode: gameCode,
        source: source || 'atg-websocket',
        capturedAt: Date.now(),
        tables: rows
      }, location.origin);
    } catch (_) {}
    return true;
  }

  function findKnownTables(root) {
    // ATG initial handshakes expose the catalogue directly at platform.tables.
    // Check common event envelopes before running the recursive fallback.
    var candidates = [];
    function add(value) {
      if (Array.isArray(value)) candidates.push(value);
      else if (strictCatalog && value && typeof value === 'object') {
        var rows = value instanceof Map ? Array.from(value.values()) : Object.values(value);
        if (rows.length) candidates.push(rows);
      }
    }
    function inspect(node) {
      if (!node || typeof node !== 'object') return;
      add(node.tables);
      add(node.platform && node.platform.tables);
      add(node.data && node.data.tables);
      add(node.data && node.data.platform && node.data.platform.tables);
      add(node.content && node.content.tables);
      add(node.content && node.content.platform && node.content.platform.tables);
      add(node.payload && node.payload.platform && node.payload.platform.tables);
      add(node.initial && node.initial.platform && node.initial.platform.tables);
    }
    inspect(root);
    if (Array.isArray(root)) root.slice(0, 8).forEach(inspect);
    var best = null, bestCount = 0;
    candidates.forEach(function (list) {
      var count = 0;
      for (var i = 0; i < list.length && i < 2000; i++) {
        var row = list[i];
        if (row && typeof row === 'object' && row.roomId != null &&
            (row.number != null || row.machineNum != null || row.machineNo != null ||
             row.tableNumber != null || row.roomNumber != null)) count++;
      }
      if (count > bestCount) { best = list; bestCount = count; }
    });
    return best;
  }

  function inspectObject(value, source) {
    if (sent) return;
    try {
      var direct = findKnownTables(value);
      if (direct && publish(direct, source + ':platform.tables')) return;
      var found = findBestTables(value);
      if (found) publish(found, source);
    } catch (_) {}
  }

  function inspectDecodedText(decoded, source) {
    if (!decoded || sent) return;
    var text = String(decoded).replace(/^\\uFEFF/, '').trim();
    var candidates = [text];
    // Some Socket.IO service payloads wrap JSON in a short binary/text prefix.
    var objectAt = text.indexOf('{');
    var arrayAt = text.indexOf('[');
    var start = objectAt < 0 ? arrayAt : (arrayAt < 0 ? objectAt : Math.min(objectAt, arrayAt));
    if (start > 0) candidates.push(text.slice(start));
    for (var i = 0; i < candidates.length && !sent; i++) {
      try {
        var value = JSON.parse(candidates[i]);
        if (typeof value === 'string') {
          try { value = JSON.parse(value); } catch (_) {}
        }
        inspectObject(value, source);
      } catch (_) {}
    }
  }

  async function inspectBinary(data) {
    if (sent) return;
    try {
      var buffer;
      if (data instanceof ArrayBuffer) buffer = data;
      else if (ArrayBuffer.isView(data)) buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
      else if (data && typeof data.arrayBuffer === 'function') buffer = await data.arrayBuffer();
      else return;
      var bytes = new Uint8Array(buffer);
      // Socket.IO binary attachments may have an Engine.IO prefix (e.g. 0x04)
      // before a zlib stream. Search the bounded prefix for known compression headers.
      var attempts = [];
      for (var i = 0; i < Math.min(64, bytes.length - 1); i++) {
        if (bytes[i] === 0x78 && (bytes[i+1] === 0x01 || bytes[i+1] === 0x5e || bytes[i+1] === 0x9c || bytes[i+1] === 0xda)) {
          attempts.push({ offset: i, format: 'deflate' });
        }
        if (bytes[i] === 0x1f && bytes[i+1] === 0x8b) attempts.push({ offset: i, format: 'gzip' });
      }
      for (var j = 0; j < attempts.length && !sent; j++) {
        var attempt = attempts[j];
        try {
          var sliced = bytes.subarray(attempt.offset);
          var stream = new Blob([sliced]).stream().pipeThrough(new DecompressionStream(attempt.format));
          var decoded = await new Response(stream).text();
          inspectDecodedText(decoded, 'atg-websocket-' + attempt.format);
        } catch (_) {}
      }
      // If the attachment is already UTF-8 JSON (or has a text envelope),
      // inspect it without attempting decompression.
      if (!sent) {
        try {
          var plain = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
          if (plain.indexOf('{') >= 0 || plain.indexOf('[') >= 0) {
            inspectDecodedText(plain, 'atg-websocket-plain');
          }
        } catch (_) {}
      }
    } catch (_) {}
  }

  // In a visible lobby do not modify any game handlers or JSON parsing.
  if (manual) {
    if (!strictCatalog) return;
    var sockets = new Set();
    var watch = new Proxy(NativeWebSocket, {
      construct: function (target,args,ctor) {
        var socket = Reflect.construct(target,args,ctor);
        if (!sent) {
          sockets.add(socket);
          socket.addEventListener('message',observeMessage);
        }
        return socket;
      }
    });
    window.WebSocket = watch;
    var timer = setInterval(function () {
      if (!sent) {
        try { inspectLobbyScene(); } catch (_) {}
        try { if (window.App?.serviceManager?.services) inspectObject(window.App.serviceManager.services,'manual-service'); } catch (_) {}
      }
      if (sent || Date.now() - startedAt > 90000) {
        clearInterval(timer);
        sent = true;
        if (window.WebSocket === watch) window.WebSocket = NativeWebSocket;
        sockets.forEach(function (socket) { socket.removeEventListener('message',observeMessage); });
        sockets.clear();
      }
    },750);
    return;
  }

  // Some games parse the lobby internally before the service state is observable.
  if (strictCatalog) {
    var parseJSON = JSON.parse;
    JSON.parse = function (input, reviver) {
      var result = parseJSON.apply(this, arguments);
      if (!sent && typeof input === 'string' && input.includes('"tables"') && input.includes('"roomId"')) {
        try {
          var list = findKnownTables(result);
          if (list) publish(list, 'atg-lobby-json');
        } catch (_) {}
      }
      return result;
    };
  }

  function observeMessage(event) {
    progress(2);
    try {
      if (event && (event.data instanceof ArrayBuffer || (event.data && typeof event.data.arrayBuffer === 'function'))) {
        inspectBinary(event.data);
      } else if (event && typeof event.data === 'string' && event.data.indexOf('roomId') >= 0) {
        var text = event.data.replace(/^\d+/, '');
        try { inspectObject(JSON.parse(text), 'atg-websocket-text'); } catch (_) {}
      }
    } catch (_) {}
  }

  // Patch WebSocket before the game creates its socket. The original game
  // listeners continue to receive every message unchanged.
  try {
    var nativeAdd = NativeWebSocket.prototype.addEventListener;
    var nativeDesc = Object.getOwnPropertyDescriptor(NativeWebSocket.prototype, 'onmessage');
    NativeWebSocket.prototype.addEventListener = function (type, fn, opts) {
      if (type === 'message') {
        try { nativeAdd.call(this, 'message', observeMessage); } catch (_) {}
      }
      return nativeAdd.call(this, type, fn, opts);
    };
    if (nativeDesc && nativeDesc.set && nativeDesc.get) {
      Object.defineProperty(NativeWebSocket.prototype, 'onmessage', {
        configurable: true,
        enumerable: nativeDesc.enumerable,
        get: nativeDesc.get,
        set: function (fn) {
          try { nativeAdd.call(this, 'message', observeMessage); } catch (_) {}
          return nativeDesc.set.call(this, fn);
        }
      });
    }
    window.WebSocket = function (url, protocols) {
      var ws = protocols ? new NativeWebSocket(url, protocols) : new NativeWebSocket(url);
      try { nativeAdd.call(ws, 'message', observeMessage); } catch (_) {}
      return ws;
    };
    window.WebSocket.prototype = NativeWebSocket.prototype;
    ['CONNECTING','OPEN','CLOSING','CLOSED'].forEach(function(k){
      try { Object.defineProperty(window.WebSocket,k,{value:NativeWebSocket[k],configurable:true}); } catch (_) {}
    });
  } catch (_) {}

  // Socket.IO v2 (EIO=3) has no onAny(). Hook the game's existing service
  // emitters so non-zlib/protobuf packets can be inspected after game decoding.
  function hookEmitter(target, source) {
    if (!target || (typeof target !== 'object' && typeof target !== 'function')) return;
    ['emit', 'onevent', 'emitEvent', 'dispatchEvent'].forEach(function (method) {
      try {
        var original = target[method];
        if (typeof original !== 'function' || original.__scarabProbeWrapped) return;
        var wrapped = function () {
          try { inspectObject(Array.prototype.slice.call(arguments), source + ':' + method); } catch (_) {}
          return original.apply(this, arguments);
        };
        wrapped.__scarabProbeWrapped = true;
        target[method] = wrapped;
      } catch (_) {}
    });
  }

  function hookDecodedServices(app) {
    if (!app) return;
    try { hookEmitter(app.serviceManager, 'atg-service-manager'); } catch (_) {}
    var manager = app.serviceManager;
    var services = manager && manager.services;
    if (!services) return;
    var list = Array.isArray(services) ? services :
      (typeof services === 'object' ? Object.keys(services).map(function (key) { return services[key]; }) : []);
    list.forEach(function (service) {
      try {
        if (strictCatalog && service) {
          var catalogue = findKnownTables(service);
          if (catalogue) publish(catalogue, 'atg-service-tables');
        }
        hookEmitter(service, 'atg-service');
        var client = service && service._client;
        hookEmitter(client, 'atg-socketio-client');
        hookEmitter(client && client._io, 'atg-socketio-manager');
        hookEmitter(client && client.io, 'atg-socketio-io');
        hookEmitter(service && service.socket, 'atg-service-socket');
      } catch (_) {}
    });
  }

  // Fallback: the game can finish decoding before a binary observer catches it.
  // Scan service state and decoded Socket.IO events for the real table array.
  // Cocos lobby components keep per-room view models in slotTableMap.
  // Read only the current scene. Never select a table or send a game action.
  function inspectLobbyScene() {
    var director = window.cc && window.cc.director;
    if (!director || typeof director.getScene !== 'function') return;
    var scene = director.getScene();
    if (!scene) return;
    var nodes = [scene], mapped = [], visible = [];
    function collect(entry) {
      if (!entry || mapped.length >= 5000) return;
      var row = entry.tableVO || entry;
      if (row.roomId != null) mapped.push(row);
    }
    for (var i = 0; i < nodes.length && i < 4000; i++) {
      var node = nodes[i];
      if (!node || node.activeInHierarchy === false) continue;
      var children = node.children || [];
      for (var j = 0; j < children.length && nodes.length < 4000; j++) nodes.push(children[j]);
      var components = node.components || node._components || [];
      for (var k = 0; k < components.length; k++) {
        try {
          var component = components[k];
          if (!component) continue;
          var map = component.slotTableMap || component._slotTableMap;
          if (map instanceof Map) map.forEach(collect);
          else if (map && typeof map === 'object') Object.values(map).forEach(collect);
          var row = component.tableVO;
          if (row && row.roomId != null) visible.push(row);
        } catch (_) {}
      }
    }
    if (mapped.length && publish(mapped, 'atg-lobby-map')) return;
    if (visible.length) publish(visible, 'atg-lobby-visible');
  }

  var lastSceneScan = 0;
  var lastStateScanAt = 0;
  var scanTimer = setInterval(function () {
    if (sent) { clearInterval(scanTimer); return; }
    try {
      if (strictCatalog && Date.now() - lastSceneScan >= 750) {
        lastSceneScan = Date.now();
        try { inspectLobbyScene(); } catch (_) {}
        if (sent) return;
      }
      var app = window.App;
      var services = app && app.serviceManager && app.serviceManager.services;
      // Some titles (notably non-zlib/protobuf variants) expose the catalogue
      // only after the game's own service layer decodes the wire payload.
      if (app) {
        hookDecodedServices(app);
        if (Date.now() - lastStateScanAt >= 500) {
          lastStateScanAt = Date.now();
          inspectObject(app, 'atg-app-state');
          if (services) inspectObject(services, 'atg-service-state');
        }
      }
      if (Array.isArray(services)) {
        services.forEach(function(service){
          try {
            var socket = service && service._client && service._client._io;
            if (socket && !socket.__scarabProbeAny && typeof socket.onAny === 'function') {
              socket.__scarabProbeAny = true;
              socket.onAny(function(){ inspectObject([].slice.call(arguments), 'atg-socketio-event'); });
            }
          } catch (_) {}
        });
      }
    } catch (_) {}
    if (Date.now() - startedAt > 55000) {
      clearInterval(scanTimer);
      if (!sent) {
        try { parent.postMessage({__scarabRecommendationProbe:true,ok:false,gameCode:gameCode,error:'ATG 即時機台資料逾時'}, location.origin); } catch (_) {}
      }
    }
  }, 160);
})();
