'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, 'public/app.js'), 'utf8');
const block = source.slice(source.indexOf('  const SIM_RECOMMEND_GAMES ='), source.indexOf('  async function probeAtgTables('));
function context(storage = new Map()) {
  const ctx = vm.createContext({
    localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) },
    emptyBoards: () => ({composite: [], volatility: [], premium: [], freegame: []})
  });
  vm.runInContext(block, ctx);
  return ctx;
}
const game = 'tiger-princess';
const keys = ['composite', 'volatility', 'premium', 'freegame'];
const liveTables = Array.from({length: 50}, (_, i) => ({
  machineNum: String(2000 + i), roomId: String(350000 + i), status: i === 0 ? 'busy' : 'Empty',
  todayBet: 10000 + i * 100, todayWin: 9500 + i * 50
}));
function byMachine(board, key) {
  return Object.fromEntries(board[key].map(row => [row.machineNum, row]));
}

test('rapid refresh changes demo scores only, by at most two points, keeping the same live room set and RTP', () => {
  const ctx = context();
  let previous = ctx.applySimulatedScoreRevision(game, ctx.simulatedBoardsFromTables(game, liveTables), 0);
  for (let revision = 1; revision <= 48; revision++) {
    const current = ctx.applySimulatedScoreRevision(game, ctx.simulatedBoardsFromTables(game, liveTables), revision % 24);
    let changes = 0;
    for (const key of keys) {
      const oldRows = byMachine(previous, key);
      const newRows = byMachine(current, key);
      assert.deepEqual(Object.keys(newRows).sort(), Object.keys(oldRows).sort());
      for (const [id, row] of Object.entries(newRows)) {
        const old = oldRows[id];
        assert.ok(Math.abs(row.score - old.score) <= 2);
        if (row.score !== old.score) changes++;
        assert.equal(row.roomId, old.roomId);
        assert.equal(row.rtp, old.rtp);
        assert.equal(row.bet, old.bet);
        assert.equal(row.simulated, true);
        assert.ok(row.score >= 760 && row.score <= 910);
        assert.notEqual(row.machineNum, '2000');
      }
    }
    assert.ok(changes > 0, 'each revision changes at least some scores');
    assert.ok(current.composite.every((row, i, rows) => i === 0 || rows[i-1].score >= row.score));
    previous = current;
  }
});

test('cached and fresh data use identical demo scores; applying the same revision twice never compounds the drift', () => {
  const ctx = context();
  const base = ctx.simulatedBoardsFromTables(game, liveTables);
  const cached = ctx.applySimulatedScoreRevision(game, base, 1);
  const next = ctx.applySimulatedScoreRevision(game, cached, 2);
  const fresh = ctx.applySimulatedScoreRevision(game, ctx.simulatedBoardsFromTables(game, liveTables), 2);
  for (const key of keys) {
    assert.deepEqual(byMachine(next, key), byMachine(fresh, key));
    assert.deepEqual(byMachine(ctx.applySimulatedScoreRevision(game, next, 2), key), byMachine(next, key));
  }
});

test('revision persists across reloads, advances on refresh, and is independent by game', () => {
  const storage = new Map();
  const ctx = context(storage);
  assert.equal(ctx.simulationRevision(game, false, 1000000), 0);
  assert.equal(ctx.simulationRevision(game, true, 1000100), 1);
  assert.equal(ctx.simulationRevision(game, true, 1000200), 2);
  assert.equal(ctx.simulationRevision('hades', false, 1000300), 0);
  const restored = context(storage);
  assert.equal(restored.simulationRevision(game, true, 1000400), 3);
  assert.equal(restored.simulationRevision(game, true, 1900400), 7);
});

test('initial historical preview changes modestly and actual-data boards are never altered', () => {
  const ctx = context();
  const base = ctx.instantSimBoards(game);
  const a = ctx.applySimulatedScoreRevision(game, base, 0);
  const b = ctx.applySimulatedScoreRevision(game, a, 1);
  for (const key of keys) {
    const oldRows = byMachine(a, key);
    const newRows = byMachine(b, key);
    assert.deepEqual(Object.keys(newRows).sort(), Object.keys(oldRows).sort());
    for (const [id,row] of Object.entries(newRows)) {
      assert.ok(Math.abs(row.score - oldRows[id].score) <= 2);
      assert.equal(row.roomId, oldRows[id].roomId);
    }
  }
  const real = { composite: [{score: 975}], simulated: false };
  assert.equal(ctx.applySimulatedScoreRevision('golden-seth', real, 3), real);
  assert.match(source, /模擬指標，僅供展示，不代表勝率或未來遊戲結果/);
});
