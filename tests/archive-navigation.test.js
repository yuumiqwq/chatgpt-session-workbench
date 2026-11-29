'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createNavigator } = require('../navigation.js');
const { createService } = require('../dots.js');
const { createManager } = require('../tab-groups.js');

const HOME = 'https://chatgpt.com/';
const DOTS = HOME + 'dots/home';
const UUID = '12345678-abcd-4000-8000-123456789abc';
const CHAT = HOME + 'c/' + UUID;
const ARCHIVE = 'archive:11111111-abcd-4000-8000-123456789abc';
const ACTIVE = 'dots:22222222-abcd-4000-8000-123456789abc';
const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};

function fixture({ tabs = [], autoGroup = true, archive = [{ id: ARCHIVE, url: DOTS }] } = {}) {
  const calls = [], callbacks = [], repositoryCalls = [], groups = [];
  const stored = { sessionBookmarksManualPro: false, sessionBookmarksAutoGroup: autoGroup };
  const currentTabs = structuredClone(tabs);
  let nextTab = 100;
  const browser = {
    storage: { local: {
      async get() { return structuredClone(stored); },
      async set(data) { Object.assign(stored, structuredClone(data)); }
    } },
    tabs: {
      async query(options = {}) {
        calls.push(['query', structuredClone(options)]);
        return structuredClone(currentTabs.filter(tab => options.windowId === undefined || tab.windowId === options.windowId));
      },
      async get(id) {
        const tab = currentTabs.find(item => item.id === id);
        if (!tab) throw Error('missing tab');
        return structuredClone(tab);
      },
      async create(options) {
        calls.push(['create', structuredClone(options)]);
        const tab = { id: nextTab++, windowId: 1, groupId: -1, ...options };
        currentTabs.push(tab);
        return structuredClone(tab);
      },
      async update(id, options) {
        calls.push(['update', id, structuredClone(options)]);
        Object.assign(currentTabs.find(tab => tab.id === id), options);
      },
      async group(options) {
        calls.push(['group', structuredClone(options)]);
        const id = options.groupId ?? groups.length + 50;
        if (options.groupId === undefined) groups.push({ id, windowId: options.createProperties.windowId, title: '' });
        for (const tabId of options.tabIds) currentTabs.find(tab => tab.id === tabId).groupId = id;
        return id;
      }
    },
    windows: { async update(id, options) { calls.push(['focus', id, structuredClone(options)]); } },
    tabGroups: {
      async query({ windowId }) { return structuredClone(groups.filter(group => group.windowId === windowId)); },
      async update(id, options) { Object.assign(groups.find(group => group.id === id), options); }
    }
  };
  const manager = createManager(browser);
  const onCreated = async (tab, url) => {
    callbacks.push({ id: tab.id, url });
    return manager.groupCreatedTab(tab.id, url);
  };
  const repository = { async dispatch(action) {
    repositoryCalls.push(action);
    if (action === 'archive-load') return { archive: structuredClone(archive) };
    if (action === 'load') return { state: { bookmarks: [{ id: ACTIVE, kind: 'dots', url: DOTS }] } };
    assert.fail('Opening must not mutate bookmarks or archive: ' + action);
  } };
  const dots = createService({ browser, repository, groupCreated: (id, url) => onCreated({ id }, url) });
  return { browser, calls, callbacks, repositoryCalls, stored, currentTabs, onCreated,
    open: createNavigator(browser, { onCreated }), dots };
}

for (const pending of [false, true]) test(`archived home reuses ${pending ? 'pending' : 'committed'} cross-window tab without regrouping`, async () => {
  const f = fixture({ tabs: [{ id: 8, windowId: 7, url: pending ? 'about:blank' : HOME, ...(pending ? { pendingUrl: HOME } : {}) }] });
  await f.open(HOME);
  assert.deepEqual(f.calls, [['query', {}], ['update', 8, { active: true }], ['focus', 7, { focused: true }]]);
  assert.deepEqual(f.callbacks, []);
});

test('archived home clicks share creation and grouping in flight, then reuse the created tab', async () => {
  const f = fixture(), entered = deferred(), release = deferred();
  const open = createNavigator(f.browser, { onCreated: async (tab, url) => {
    entered.resolve(); await release.promise; return f.onCreated(tab, url);
  } });
  const first = open(HOME), second = open(HOME);
  assert.equal(first, second);
  await entered.promise;
  assert.equal(open(HOME), first);
  assert.equal(f.calls.filter(call => call[0] === 'create').length, 1);
  release.resolve(); await Promise.all([first, second]); await open(HOME);
  assert.deepEqual(f.callbacks, [{ id: 100, url: HOME }]);
  assert.equal(f.calls.filter(call => call[0] === 'group').length, 1);
  assert.equal(f.calls.filter(call => call[0] === 'create').length, 1);
  assert.throws(() => open(HOME + '?other=1'), /仅支持/);
});

test('shared ChatGPT navigator merges archive and normal URL variants and groups only the new tab', async () => {
  const f = fixture();
  await Promise.all([f.open(CHAT + '?tracking=1'), f.open(HOME + 'g/g-example/c/' + UUID.toUpperCase())]);
  assert.deepEqual(f.callbacks, [{ id: 100, url: CHAT }]);
  assert.equal(f.calls.filter(call => call[0] === 'create').length, 1);
  await f.open(HOME + 'g/g-another/c/' + UUID);
  assert.equal(f.calls.filter(call => call[0] === 'create').length, 1);
  assert.equal(f.calls.filter(call => call[0] === 'group').length, 1);
});

test('archived home and conversation creation use the current automatic-group setting', async () => {
  const f = fixture({ autoGroup: false });
  await f.open(HOME);
  assert.equal(f.calls.some(call => call[0] === 'group'), false);
  f.stored.sessionBookmarksAutoGroup = true;
  await f.open(CHAT);
  assert.deepEqual(f.callbacks, [{ id: 100, url: HOME }, { id: 101, url: CHAT }]);
  assert.deepEqual(f.calls.filter(call => call[0] === 'group'), [['group', { tabIds: [101], createProperties: { windowId: 1 } }]]);
});

test('archived navigation failures do not create fallback pages and grouping failure reuses its existing page on retry', async () => {
  const f = fixture();
  const query = f.browser.tabs.query;
  f.browser.tabs.query = async () => { throw Error('query failed'); };
  await assert.rejects(f.open(HOME), /query failed/);
  assert.equal(f.calls.some(call => call[0] === 'create'), false);
  f.browser.tabs.query = query;
  const open = createNavigator(f.browser, { onCreated: async () => { throw Error('group failed'); } });
  const results = await Promise.allSettled([open(HOME), open(HOME)]);
  assert.ok(results.every(result => result.status === 'rejected' && result.reason.opened));
  await open(HOME);
  assert.equal(f.calls.filter(call => call[0] === 'create').length, 1);
});

test('saved and archived Dots both reuse the current-window pending tab after Pro is unchecked', async () => {
  const f = fixture({ tabs: [{ id: 8, windowId: 1, url: 'about:blank', pendingUrl: DOTS }, { id: 7, windowId: 2, url: DOTS }] });
  const active = await f.dots.dispatch('dots-open', { windowId: 1, id: ACTIVE });
  const archived = await f.dots.dispatch('dots-open', { windowId: 1, archiveId: ARCHIVE });
  assert.deepEqual(archived, active);
  assert.equal(archived.reused, true);
  assert.deepEqual(f.repositoryCalls, ['load', 'archive-load']);
  assert.deepEqual(f.calls.filter(call => call[0] === 'update'), Array(2).fill(['update', 8, { active: true }]));
  assert.deepEqual(f.callbacks, []);
  assert.equal(f.stored.sessionBookmarksManualPro, false);
});

for (const enabled of [false, true]) test(`archived Dots coalesces clicks, creates only in its own window and honors grouping ${enabled}`, async () => {
  const f = fixture({ autoGroup: enabled, tabs: [{ id: 8, windowId: 2, url: DOTS }] });
  const payload = { windowId: 1, archiveId: ARCHIVE };
  const result = await Promise.all([f.dots.dispatch('dots-open', payload), f.dots.dispatch('dots-open', payload)]);
  assert.ok(result.every(item => item.opened && item.grouped === enabled));
  assert.deepEqual(f.repositoryCalls, ['archive-load']);
  assert.deepEqual(f.calls.filter(call => call[0] === 'create'), [['create', { url: DOTS, windowId: 1, active: true }]]);
  assert.deepEqual(f.callbacks, [{ id: 100, url: DOTS }]);
  assert.equal(f.calls.filter(call => call[0] === 'group').length, Number(enabled));
  assert.equal((await f.dots.dispatch('dots-open', payload)).reused, true);
  assert.equal(f.calls.filter(call => call[0] === 'create').length, 1);
});

test('unknown and non-Dots archive records are rejected before any tab operation', async () => {
  for (const archive of [[], [{ id: ARCHIVE, url: CHAT }]]) {
    const f = fixture({ archive });
    await assert.rejects(f.dots.dispatch('dots-open', { windowId: 1, archiveId: ARCHIVE }), /已被移除/);
    assert.deepEqual(f.calls, []);
    assert.deepEqual(f.callbacks, []);
    assert.deepEqual(f.repositoryCalls, ['archive-load']);
  }
});

test('Dots archive lookup and activation failures never fall back to creating another page', async () => {
  for (const stage of ['query', 'update', 'create']) {
    const f = fixture({ tabs: stage === 'update' ? [{ id: 8, windowId: 1, url: DOTS }] : [] });
    const original = f.browser.tabs[stage];
    let attempts = 0;
    f.browser.tabs[stage] = async () => { attempts++; throw Error(stage + ' failed'); };
    const payload = { windowId: 1, archiveId: ARCHIVE };
    const result = await Promise.allSettled([f.dots.dispatch('dots-open', payload), f.dots.dispatch('dots-open', payload)]);
    assert.ok(result.every(item => item.status === 'rejected' && item.reason.message === stage + ' failed'));
    assert.equal(attempts, 1);
    assert.equal(f.calls.some(call => call[0] === 'create'), false);
    f.browser.tabs[stage] = original;
    await f.dots.dispatch('dots-open', payload);
    assert.equal(f.calls.filter(call => call[0] === 'create').length, stage === 'update' ? 0 : 1);
  }
});
