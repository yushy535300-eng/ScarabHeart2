'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { validate, format, transmit } = require('./server/nightcat.cjs');

// Static 32 × 32 gray JPEG. These tests never contact Telegram.
const jpeg = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/wAALCAAgACABAREA/8QAFQABAQAAAAAAAAAAAAAAAAAAAAP/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAA/AJAAAAAP/9k=';
const photo = 'data:image/jpeg;base64,' + jpeg;
const input = overrides => ({
  action: 'publish', requestId: randomUUID(), title: '公告', text: '晚安',
  photo: '', url: '', label: '', ...overrides
});

test('排程必須指定未來時間', () => {
  const now = Date.parse('2026-12-29T12:00:00Z');
  const schedule = scheduledAt => validate(input({action: 'schedule', scheduledAt}), now);
  for (const time of ['', 'invalid', new Date(now).toISOString(), new Date(now - 60000).toISOString()])
    assert.throws(() => schedule(time));
  assert.doesNotThrow(() => schedule(new Date(now + 3600000).toISOString()));
});

test('必填欄位、長度、連結與圖片驗證', () => {
  for (const fields of [
    {title:' '}, {title:'字'.repeat(81)}, {text:' '}, {text:'字'.repeat(4096)},
    {photo, text:'字'.repeat(1024)}, {photo:'data:image/jpeg;base64,SGVsbG8='},
    {url:'javascript:alert(1)'}, {url:'http://example.org'}, {url:'https://example.org/'+'a'.repeat(1024)},
    {url:'https://example.org', label:'字'.repeat(31)}
  ]) assert.throws(() => validate(input(fields)), JSON.stringify(fields).slice(0, 60));
  assert.doesNotThrow(() => validate(input({title:'字'.repeat(80), text:'文'.repeat(3000)})));
});

test('Telegram HTML 只保留模板格式，跳脫輸入內容', () => {
  const html = format(validate(input({title:'<b>公告</b>', text:'A & B', url:'https://example.org/?a=1&b=2'})));
  assert.match(html, /夜貓行館3\.0/);
  assert.match(html, /&lt;b&gt;公告&lt;\/b&gt;/);
  assert.match(html, /A &amp; B/);
  assert.match(html, /href="https:\/\/example\.org\/\?a=1&amp;b=2">查看詳情<\/a>/);
  assert.doesNotMatch(format(validate(input())), /<a\s/);
});

for (const method of ['sendMessage', 'sendPhoto']) test('離線驗證 ' + method, async t => {
  t.mock.method(globalThis, 'fetch', async () => { throw Error('Unexpected network call'); });
  const to = {token:'dummy', chat:-12345, channel:true, title:'夜貓行館3.0'};
  const post = validate(input({photo:method === 'sendPhoto' ? photo : ''}));
  const stub = t.mock.fn(async () => ({ok:true, status:200, json:async () => ({ok:true,result:{message_id:123}})}));
  await transmit(to, post, stub);
  assert.equal(stub.mock.callCount(), 1);
  const [url, options] = stub.mock.calls[0].arguments;
  assert.equal(new URL(url).pathname, '/botdummy/' + method);
  assert.equal(options.method, 'POST');
  const data = typeof options.body === 'string' ? JSON.parse(options.body) : Object.fromEntries(options.body);
  assert.equal(String(data.chat_id), String(to.chat));
  assert.equal(data.parse_mode, 'HTML');
  assert.equal(method === 'sendPhoto' ? data.caption : data.text, format(post));
  if (method === 'sendPhoto')
    assert.deepEqual(Buffer.from(await data.photo.arrayBuffer()), Buffer.from(jpeg, 'base64'));
});

test('依 Telegram 429 設定重試秒數，逾時不自動重送', async t => {
  t.mock.method(globalThis, 'fetch', async () => { throw Error('Unexpected network call'); });
  const to = {token:'dummy', chat:-12345, channel:true, title:'夜貓行館3.0'};
  const post = validate(input());
  const limited = t.mock.fn(async () => ({
    ok:false, status:429,
    json:async () => ({ok:false, error_code:429, parameters:{retry_after:47}})
  }));
  await assert.rejects(transmit(to, post, limited), {status:429, retry:47});
  assert.equal(limited.mock.callCount(), 1);
  const timeout = t.mock.fn(async () => { throw new DOMException('Timeout', 'TimeoutError'); });
  await assert.rejects(transmit(to, post, timeout), e => e.name === 'TimeoutError' && !('retry' in e));
  assert.equal(timeout.mock.callCount(), 1);
});
