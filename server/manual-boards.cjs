'use strict';
// Snapshots originate in an authenticated member's lobby. Never share them across logins.
module.exports = function registerBoards(app, {express, resolveSession}) {
  const games = new Set(['wuxia','goku','jinlian']);
  const cache = new WeakMap();
  const ttl = 120000;
  async function handle(req,res) {
    res.set('Cache-Control','private, no-store');
    const game = req.query.game;
    if (!games.has(game)) return res.status(400).json({error:'invalid_game'});
    try {
      const session = await resolveSession(req.get('X-Scarab-Session'));
      if (!session || !['TZ','OFA'].includes(session.platform)) return res.status(401).json({error:'invalid_session'});
      const key = session.platform + '/' + game;
      let slots = cache.get(session);
      if (!slots) cache.set(session,slots = new Map());
      if (req.method === 'GET') {
        const value = slots.get(key);
        if (value && Date.now() < value.expiresAt) return res.json(value);
        slots.delete(key);
        return res.status(204).end();
      }
      const {tables} = req.body || {};
      if (!Array.isArray(tables) || tables.length > 2000) return res.status(422).json({error:'invalid_snapshot'});
      const rows = tables.filter(t => t && !t.simulated && /^\d{1,16}$/.test(String(t.roomId)) &&
        /^\d{1,10}$/.test(String(t.machineNum)) && typeof t.status === 'string' && /^[a-zA-Z0-9_ -]{0,24}$/.test(t.status));
      const value = realBoardsFromTables(rows,true);
      if (!value) return res.status(422).json({error:'no_usable_tables'});
      value.updatedAt = Date.now();
      value.expiresAt = value.updatedAt + ttl;
      value.game = game;
      value.operator = session.platform.toLowerCase();
      slots.set(key,value);
      return res.json(value);
    } catch (_) { return res.status(503).json({error:'boards_unavailable'}); }
  }
  app.get('/api/boards',handle);
  app.post('/api/boards',express.json({limit:'768kb'}),handle);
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

  function realBoardsFromTables(tables, strict = false) {
    const rows = (Array.isArray(tables) ? tables : []).filter(Boolean).map(raw => {
      const machineNum = String(raw.machineNum == null ? '' : raw.machineNum);
      const roomId = String(raw.roomId == null ? '' : raw.roomId);
      const status = String(raw.status || '');
      const unavailableStatus = /locked|full|busy|occupied|playing|closed|unavailable|offline/i.test(status);
      const valid = v => (typeof v === 'number' || typeof v === 'string' && v.trim() !== '') && Number.isFinite(Number(v)) && Number(v) >= 0;
      const daily = Number(raw.todayBet) > 0 && (!strict || valid(raw.todayBet) && valid(raw.todayWin));
      if (strict && !daily && !(valid(raw.bet) && Number(raw.bet) > 0 && valid(raw.win))) return null;
      const liveBet = Number((daily ? raw.todayBet : raw.bet) || 0);
      const liveWin = Number((daily ? raw.todayWin : raw.win) || 0);
      const rtp = liveBet > 0 ? liveWin / liveBet * 100 : 0;
      if (!Number.isFinite(rtp * 100)) return null;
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
        rawFree: raw.rawFree == null || (strict && !valid(raw.rawFree)) ? null : Number(raw.rawFree)
      };
    }).filter(x => x && /^\d+$/.test(x.machineNum) && x.roomId);

    const unique = [];
    const seen = new Set();
    rows.forEach(row => { if (!seen.has(row.machineNum)) { seen.add(row.machineNum); unique.push(row); } });
    const available = unique.filter(x => x.available);
    const pool = available.length >= 10 ? available : unique.filter(x => !x.isLocked);
    if (!pool.length) return null;

    const rtpRank = rankPercent(pool, x => x.rtp, true);
    const betRank = rankPercent(pool, x => Math.log10(Math.max(1, x.bet)), true);
    const profitRank = rankPercent(pool, x => x.profit, true);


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

    return {composite,volatility,premium,freegame:[],source:'ATG_SESSION'};
  }
};
