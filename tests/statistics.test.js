'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('../statistics.js');
const time = value => Date.parse(`${value}+08:00`);
function repository(start = '2026-10-17T04:50:00') {
  let now = time(start), fail = false;
  const values = { sessionBookmarks: { untouched: true }, sessionBookmarksLegacyBackup: { untouched: true } }, writes = [];
  const storage = {
    async get() { return structuredClone(values); },
    async set(data) { if (fail) { fail = false; throw Error('storage unavailable'); } writes.push(structuredClone(data)); Object.assign(values, structuredClone(data)); }
  };
  const repo = S.createRepository(storage, () => now);
  return { ...repo, values, writes, now: () => now, clock(value) { now = typeof value === 'string' ? time(value) : value; }, fail() { fail = true; } };
}

test('字数按非空白 Unicode 码点计算，汉字、字母、标点及补充平面字符各计一', () => {
  assert.equal(S.summarize('中文 Ab! \n😀𠀀\u3000\u00a0\u0085').characters, 7);
  assert.equal(S.summarize('e\u0301👩\u200d💻').characters, 5);
  assert.equal(S.summarize(' \t\n\r\ufeff').characters, 0);
  assert.equal(S.summarize('同 一\n条').digest, S.summarize('同一条').digest);
  assert.notEqual(S.summarize('不同').digest, S.summarize('同不').digest);
});

test('Asia/Shanghai 的 05:00 日界线与最近完整区间覆盖月末及年末', () => {
  for (const [input, key, closed] of [
    ['2026-10-17T04:59:59', '2026-10-16', '2026-10-15'],
    ['2026-10-17T05:00:00', '2026-10-17', '2026-10-16'],
    ['2026-11-01T04:59:59', '2026-10-31', '2026-10-30'],
    ['2026-11-01T05:00:00', '2026-11-01', '2026-10-31'],
    ['2027-01-01T04:59:59', '2026-12-31', '2026-12-30'],
    ['2027-01-01T05:00:00', '2027-01-01', '2026-12-31']
  ]) {
    assert.equal(S.dayKey(time(input)), key);
    assert.equal(S.closedPeriod(time(input)).day, closed);
    assert.equal(S.closedPeriod(time(input)).endAt - S.closedPeriod(time(input)).startAt, 86400000);
  }
  assert.equal(S.nextDay(time('2026-10-17T04:59:59')), time('2026-10-17T05:00:00'));
  assert.equal(S.nextDay(time('2026-10-17T05:00:00')), time('2026-10-18T05:00:00'));
  assert.equal(S.formatRange(S.closedPeriod(time('2027-01-01T05:00:00'))), '2026-12-31 05:00 – 2027-01-01 05:00');
});

test('04:50 启用的初始部分周期只记录，次日 05:00 才出现第一份完整统计', async () => {
  const r = repository(); await r.dispatch('stats-start', { startedAt: r.now() });
  const startedAt = r.values[S.KEY].enabledAt;
  assert.equal((await r.dispatch('stats-today')).available, false);
  await r.dispatch('stats-record', { transactionId: 'partial', messageId: 'u1', sentAt: r.now(), characters: 99 });
  r.clock('2026-10-17T05:00:00');
  const partial = await r.dispatch('stats-today');
  assert.equal(partial.available, false); assert.equal(partial.messages, undefined);
  assert.equal(partial.day, '2026-10-16');
  assert.deepEqual(r.values[S.KEY].days['2026-10-16'], { messages: 1, characters: 99 });
  await r.dispatch('stats-record', { transactionId: 'full', messageId: 'u2', sentAt: r.now(), characters: 7 });
  r.clock('2026-10-18T04:59:59'); assert.equal((await r.dispatch('stats-today')).available, false);
  r.clock('2026-10-18T05:00:00');
  assert.deepEqual(await r.dispatch('stats-today'), { available: true, day: '2026-10-17',
    startAt: time('2026-10-17T05:00:00'), endAt: time('2026-10-18T05:00:00'), messages: 1, characters: 7 });
  await r.dispatch('stats-record', { transactionId: 'current', messageId: 'u3', sentAt: r.now(), characters: 1000 });
  assert.equal((await r.dispatch('stats-today')).characters, 7);
  assert.equal(r.values[S.KEY].enabledAt, startedAt);
  assert.deepEqual(r.values.sessionBookmarks, { untouched: true });
  assert.deepEqual(r.values.sessionBookmarksLegacyBackup, { untouched: true });
  assert.ok(r.writes.every(write => Object.keys(write).join() === S.KEY));
});

test('恰好 05:00 启用覆盖完整周期；完整零条周期显示 0 而非 unavailable', async () => {
  const r = repository('2026-12-31T05:00:00'); await r.dispatch('stats-start');
  r.clock('2027-01-01T04:59:59'); assert.equal((await r.dispatch('stats-today')).available, false);
  r.clock('2027-01-01T05:00:00');
  const result = await r.dispatch('stats-today');
  assert.equal(result.available, true); assert.equal(result.messages, 0); assert.equal(result.characters, 0);
  assert.equal(result.day, '2026-12-31'); assert.equal(r.writes.length, 1);
  r.clock('2027-01-02T05:00:00'); assert.equal((await r.dispatch('stats-today')).messages, 0);
});

test('05:00 前发送、05:00 后确认，归属于发送时所在的完整周期', async () => {
  const r = repository('2026-10-16T05:00:00'); await r.dispatch('stats-start');
  const sentAt = time('2026-10-17T04:59:59'); r.clock('2026-10-17T05:00:01');
  await r.dispatch('stats-record', { transactionId: 'boundary', messageId: 'u', sentAt, characters: 12 });
  const result = await r.dispatch('stats-today');
  assert.equal(result.day, '2026-10-16'); assert.equal(result.messages, 1); assert.equal(result.characters, 12);
});

test('并发事务与消息 ID 去重、相同字数的独立发送、跨周期保留及失败后重试', async () => {
  const r = repository('2026-10-16T05:00:00'); await r.dispatch('stats-start');
  const event = { transactionId: 'tx1', messageId: 'u1', sentAt: r.now(), characters: 4 };
  await Promise.all([r.dispatch('stats-record', event), r.dispatch('stats-record', event), r.dispatch('stats-record', { ...event, transactionId: 'other-tab' })]);
  await r.dispatch('stats-record', { ...event, transactionId: 'tx2', messageId: 'u2' });
  r.fail(); await assert.rejects(r.dispatch('stats-record', { ...event, transactionId: 'tx3', messageId: null }));
  await r.dispatch('stats-record', { ...event, transactionId: 'tx3', messageId: null });
  r.clock('2026-10-17T05:00:00');
  assert.equal((await r.dispatch('stats-today')).messages, 3);
  await r.dispatch('stats-record', { ...event, transactionId: 'new-day', messageId: 'u4', sentAt: r.now() });
  assert.equal((await r.dispatch('stats-today')).characters, 12);
  assert.deepEqual(Object.keys(r.values[S.KEY].events[0]).sort(), ['messageId', 'sentAt', 'transactionId']);
  assert.doesNotMatch(JSON.stringify(r.values[S.KEY]), /digest|正文|text/);
  r.clock('2026-10-18T05:00:00');
  await r.dispatch('stats-record', { ...event, transactionId: 'third-day', messageId: 'u5', sentAt: r.now() });
  assert.equal((await r.dispatch('stats-today')).day, '2026-10-17');
  assert.equal((await r.dispatch('stats-today')).messages, 1);
});

test('损坏统计保留原始存储；未启用、旧发送与不合法元数据不生成计数', async () => {
  const r = repository(); const record = { transactionId: 'tx', messageId: 'u', sentAt: r.now(), characters: 3 };
  await assert.rejects(r.dispatch('stats-record', record));
  r.fail(); await assert.rejects(r.dispatch('stats-start')); assert.equal(r.values[S.KEY], undefined);
  await r.dispatch('stats-start');
  assert.equal((await r.dispatch('stats-record', { ...record, sentAt: r.now() - 1 })).recorded, false);
  for (const value of [{ characters: -1 }, { characters: 1.5 }, { sentAt: r.now() + 2000 }, { transactionId: {} }, { messageId: [] }]) {
    await assert.rejects(r.dispatch('stats-record', { ...record, ...value }));
  }
  r.values[S.KEY] = { version: 99, private: 'preserved' }; const before = structuredClone(r.values);
  await assert.rejects(r.dispatch('stats-today')); await assert.rejects(r.dispatch('stats-start'));
  assert.deepEqual(r.values, before);
});

function tracker(route = 'chatgpt:a', baseline = []) {
  let n = 0, now = time('2026-10-17T04:59:59');
  const t = S.createTracker({ route, entries: baseline, readText: entry => entry.text,
    newId: () => `transaction-${++n}`, now: () => now });
  return { ...t, advance(ms) { now += ms; }, now: () => now };
}
const entry = (id, text = '同样文字', author = 'user') => ({ id, text, author, node: {} });

test('首次历史、延迟历史装载、刷新与重开仅建立基线，未收藏消息也可形成发送事务', () => {
  const history = [entry('old')], t = tracker('chatgpt:unbookmarked', history);
  const old = entry('hydrated'); history.push(old);
  assert.equal(t.observe({ route: 'chatgpt:unbookmarked', entries: history }), null);
  t.begin({ route: 'chatgpt:unbookmarked', entries: history, text: '同样文字' });
  const fresh = entry('new'), messages = [...history, fresh];
  const result = t.observe({ route: 'chatgpt:unbookmarked', entries: messages });
  assert.equal(result.characters, 4); assert.equal(result.messageId, 'new');
  assert.equal(t.observe({ route: 'chatgpt:unbookmarked', entries: messages }), null);
  for (let i = 0; i < 2; i++) assert.equal(tracker('chatgpt:unbookmarked', messages).observe({ route: 'chatgpt:unbookmarked', entries: messages }), null);
});

test('草稿、换行和失败提交没有用户消息证据时不计；重复文字的两次发送分别计数', () => {
  const t = tracker(), first = entry('one');
  assert.equal(t.observe({ route: 'chatgpt:a', entries: [] }), null);
  t.begin({ route: 'chatgpt:a', entries: [], text: '同样文字' });
  assert.equal(t.observe({ route: 'chatgpt:a', entries: [entry('assistant', '同样文字', 'assistant')] }), null);
  assert.equal(t.observe({ route: 'chatgpt:a', entries: [entry('unrelated', '别的历史消息')] }), null);
  t.advance(120001);
  assert.equal(t.observe({ route: 'chatgpt:a', entries: [first] }), null);
  t.begin({ route: 'chatgpt:a', entries: [first], text: '同样文字' });
  t.begin({ route: 'chatgpt:a', entries: [first], text: '' }); // submit after the composer was cleared
  const second = entry('two'); const one = t.observe({ route: 'chatgpt:a', entries: [first, second] });
  t.begin({ route: 'chatgpt:a', entries: [first, second], text: '同样文字' });
  const two = t.observe({ route: 'chatgpt:a', entries: [first, second, entry('three')] });
  assert.equal(one.characters, 4); assert.equal(two.characters, 4); assert.notEqual(one.transactionId, two.transactionId);
});

test('新会话路由分配保留首次事务；切入其他现有会话时旧事务和历史节点不计', () => {
  const t = tracker('new:/'); t.begin({ route: 'new:/', entries: [], text: '首条消息' });
  t.advance(2000);
  const first = t.observe({ route: 'chatgpt:first', entries: [entry('u1', '首条消息')] });
  assert.equal(first.characters, 4); assert.equal(S.dayKey(first.sentAt), '2026-10-16');
  t.begin({ route: 'chatgpt:first', entries: [], text: '同样文字' });
  const other = entry('u-other');
  assert.equal(t.observe({ route: 'chatgpt:other', entries: [other] }), null);
  t.begin({ route: 'chatgpt:other', entries: [other], text: '同样文字' });
  assert.equal(t.observe({ route: 'chatgpt:other', entries: [other, entry('u-other-new')] }).characters, 4);
});

test('消息重建/ID 去重及本地事务回退；附件单独发送计一条零字', () => {
  const old = entry('old'), t = tracker('chatgpt:a', [old]);
  t.begin({ route: 'chatgpt:a', entries: [old], text: '同样文字' });
  assert.equal(t.observe({ route: 'chatgpt:a', entries: [entry('old')] }), null);
  t.reset({ route: 'chatgpt:a', entries: [old] });
  t.begin({ route: 'chatgpt:a', entries: [old], text: '' });
  const result = t.observe({ route: 'chatgpt:a', entries: [old, entry(null, '')] });
  assert.equal(result.characters, 0); assert.equal(result.messageId, null); assert.match(result.transactionId, /^transaction-/);
});
