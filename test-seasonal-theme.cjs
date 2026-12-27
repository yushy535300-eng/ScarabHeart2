const {test}=require('node:test'), assert=require('node:assert/strict');
const {active,validate,taipeiDate,initial,baseline,THEMES}=require('./server/seasonal-theme.cjs');
test('台灣時間聖誕節排程邊界',()=>{assert.equal(active(initial,Date.parse('2026-12-23T15:59:59Z')).theme,'default');assert.equal(active(initial,Date.parse('2026-12-23T16:00:00Z')).theme,'christmas');assert.equal(active(initial,Date.parse('2026-12-26T15:59:59Z')).theme,'christmas');assert.equal(active(initial,Date.parse('2026-12-26T16:00:00Z')).theme,'default');});
test('十個合法主題與手動切換',()=>{assert.equal(THEMES.length,10);for(const theme of THEMES)assert.equal(active({...baseline,theme}).theme,theme);});
test('拒絕非法日期、未知主題、反向排程、非法旗標',()=>{assert.ok(Number.isNaN(taipeiDate('2026-02-30T00:00')));assert.throws(()=>validate({...initial,theme:'bad'}));assert.throws(()=>validate({...initial,end:'2026-12-23T00:00'}));assert.throws(()=>validate({...initial,background:'true'}));});
test('回傳資料不包含管理設定或帳號',()=>{assert.deepEqual(Object.keys(active(initial)).sort(),['announcement','background','cards','expiresAt','intensity','logo','theme']);});
