'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { contentFixture } = require('./chatgpt-fixture.cjs');
const { event, flush } = require('./dom-fixture.cjs');
const M = require('../model.js');
const R = require('../repository.js');
const a = '11111111-2222-3333-4444-555555555555';
const b = '22222222-2222-3333-4444-555555555555';
const entries = [{ threadId: a, title: '乐理练习' }, { threadId: b, title: '程序检查' }];
async function fixture({ connected = false, catalog = true, state = M.emptyState(), pageSize = 100 } = {}) {
  let f, hold = false, release, serial = 0;
  const ports = [], requests = [];
  f = await contentFixture({ startedAt: Date.now(), initial: { sessionBookmarks: state }, connectNative() {
    const port = { onMessage: event(), onDisconnect: event(), disconnect() { this.onDisconnect.emit(); }, postMessage(request) {
      requests.push(request);
      const send = () => {
        if (!connected) return port.onDisconnect.emit();
        const { query, offset } = request.catalog || {};
        const matches = request.catalog ? entries.filter(item => item.title.includes(query) || item.threadId.includes(query)) : [];
        const nextOffset = offset + pageSize < matches.length ? offset + pageSize : null;
        port.onMessage.emit({ version: 1, type: 'snapshot', requestId: request.requestId, observedAt: f.now(), hostInstanceId: a, sequence: ++serial,
          capabilities: {}, threads: [], ...(request.catalog && catalog ? { catalog: { threads: matches.slice(offset, offset + pageSize), nextOffset } } : {}) });
      };
      if (hold && request.catalog) release = send; else queueMicrotask(send);
    } };
    ports.push(port); return port;
  } });
  const panel = await f.mountPanel({ nativeAPI: false });
  return { f, panel, requests, set(values) { if ('connected' in values) connected = values.connected; if ('hold' in values) hold = values.hold; },
    release: () => release?.(), close: () => { for (const port of ports) port.onDisconnect.emit(); }, $: id => panel.getElementById(id) };
}

async function typeSession(c, value) {
  const input = c.panel.querySelector('[name="url"]');
  input.value = value;
  await input.emit('input'); await c.f.advance(200);
  return input;
}

test('first-time setup retries into the combined form and saves the selected session with its original title', async () => {
  const c = await fixture();
  try {
    assert.equal(c.requests.length, 0, 'opening an empty panel does not launch the host');
    await c.$('add-codex').click();
    assert.equal(c.$('codex-connector').open, true); assert.equal(c.$('editor').open, false);
    assert.match(c.$('codex-connector-download').href, /\/assets\/codex-connector\.exe$/);
    assert.equal(c.$('codex-connector-download').download, 'codex-connector-test.exe');
    c.set({ connected: true }); await c.$('codex-connector-retry').click();
    assert.equal(c.$('codex-connector').open, false); assert.equal(c.$('editor').open, true);
    assert.equal(c.$('codex-choices').hidden, true);
    const input = await typeSession(c, '乐理');
    const rows = c.panel.querySelectorAll('.codex-choice'); assert.equal(rows.length, 1);
    await rows[0].click();
    assert.equal(input.value, 'codex://threads/' + a);
    assert.equal(c.$('codex-choices').hidden, true);
    await c.$('editor-form').emit('submit');
    assert.equal(c.$('editor').open, false);
    assert.equal(c.f.values.sessionBookmarks.bookmarks.length, 1);
    assert.equal(c.f.values.sessionBookmarks.bookmarks[0].id, 'codex:' + a);
    assert.equal(c.f.values.sessionBookmarks.bookmarks[0].title, '乐理练习');
  } finally { c.close(); }
});

test('connected companion skips setup; saved matches cannot be selected and a custom title takes priority', async () => {
  const state = M.addBookmark(M.emptyState(), { url: 'codex://threads/' + a, title: '已保存的名称' });
  const c = await fixture({ connected: true, state });
  try {
    await c.$('add-codex').click();
    assert.equal(c.$('codex-connector').open, false);
    const input = await typeSession(c, '乐理');
    const saved = c.$('codex-choice-' + a);
    assert.equal(saved.getAttribute('aria-disabled'), 'true');
    await saved.click(); assert.equal(input.value, '乐理');
    await typeSession(c, '程序'); await c.$('codex-choice-' + b).click();
    c.panel.querySelector('[name="title"]').value = '工作台标题';
    await c.$('editor-form').emit('submit');
    assert.equal(c.f.values.sessionBookmarks.bookmarks.length, 2);
    assert.equal(c.f.values.sessionBookmarks.bookmarks.find(item => item.id === 'codex:' + a).title, '已保存的名称');
    assert.equal(c.f.values.sessionBookmarks.bookmarks.find(item => item.id === 'codex:' + b).title, '工作台标题');
  } finally { c.close(); }
});

test('both hosts accept a link directly and only the old host offers a connector upgrade', async () => {
  for (const catalog of [false, true]) {
    const c = await fixture({ connected: true, catalog });
    try {
      await c.$('add-codex').click();
      assert.ok(c.panel.querySelector('[name="url"]')); assert.equal(c.$('codex-connector').open, false);
      if (catalog) assert.equal(c.$('codex-connector-upgrade'), null);
      else {
        await c.$('codex-connector-upgrade').click();
        assert.equal(c.$('editor').open, false); assert.equal(c.$('codex-connector').open, true);
        assert.equal(c.$('codex-connector-title').textContent, '更新 Codex 连接器');
      }
    } finally { c.close(); }
  }
});

test('closing a pending retry prevents a late connection from opening another dialog', async () => {
  const c = await fixture();
  try {
    await c.$('add-codex').click(); c.set({ connected: true, hold: true });
    const retry = c.$('codex-connector-retry').click(); await flush();
    const count = c.requests.length; await c.$('add-codex').click(); assert.equal(c.requests.length, count);
    await c.$('codex-connector-close').click(); c.release(); await retry;
    assert.equal(c.$('codex-connector').open, false); assert.equal(c.$('editor').open, false);
    assert.equal(c.$('add-codex').disabled, false);
  } finally { c.close(); }
});

test('pasting a link bypasses the dropdown and the title lookup uses its exact ID on save', async () => {
  const c = await fixture({ connected: true, pageSize: 1 });
  try {
    await c.$('add-codex').click();
    const requests = c.requests.length;
    await typeSession(c, 'codex://threads/' + b);
    assert.equal(c.requests.length, requests);
    assert.equal(c.$('codex-choices').hidden, true);
    await c.$('editor-form').emit('submit');
    assert.equal(c.requests.filter(request => request.catalog).at(-1).catalog.query, b);
    assert.equal(c.f.values.sessionBookmarks.bookmarks[0].title, '程序检查');
  } finally { c.close(); }
});

test('missing titles can be supplied manually, and a closed editor ignores delayed search results', async () => {
  const c = await fixture({ connected: true });
  try {
    await c.$('add-codex').click();
    await typeSession(c, '无匹配标题'); assert.equal(c.$('codex-choices').hidden, true);
    await typeSession(c, 'codex://threads/33333333-2222-3333-4444-555555555555');
    await c.$('editor-form').emit('submit');
    assert.equal(c.$('editor').open, true);
    assert.match(c.$('dialog-error').textContent, /请填写收藏名称/);
    c.panel.querySelector('[name="title"]').value = '手动标题';
    await c.$('editor-form').emit('submit');
    assert.equal(c.f.values.sessionBookmarks.bookmarks[0].title, '手动标题');
    await c.$('add-codex').click(); c.set({ hold: true });
    await typeSession(c, '乐理');
    await c.$('cancel-button').click(); c.release(); await flush();
    assert.equal(c.$('editor').open, false);
  } finally { c.close(); }
});

test('batch Codex saves commit once and a bad entry leaves the entire selection untouched', async () => {
  let state = M.emptyState(), writes = 0;
  const values = { sessionBookmarks: state };
  const repo = R.createRepository({ async get() { return structuredClone(values); }, async set(next) { Object.assign(values, structuredClone(next)); writes++; } });
  await repo.dispatch('load'); const before = structuredClone(values); writes = 0;
  await assert.rejects(repo.dispatch('codex-add-many', { entries: [{ threadId: a, title: 'ok' }, { threadId: 'bad', title: 'bad' }] }));
  assert.deepEqual(values, before); assert.equal(writes, 0);
  await repo.dispatch('codex-add-many', { entries: [{ threadId: a, title: 'A' }, { threadId: b, title: 'B' }, { threadId: a, title: 'duplicate' }] });
  assert.equal(values.sessionBookmarks.bookmarks.length, 2); assert.equal(writes, 1);
});
