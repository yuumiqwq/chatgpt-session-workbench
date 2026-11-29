'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const M = require('../model.js');
const D = require('../dots.js');
const R = require('../repository.js');
const G = require('../tab-groups.js');
const P = require('../preferences.js');
const destination = 'https://chatgpt.com/dots/home'; // Route verified by root; accounts/names/counts below are fixtures.
const binding = { accountId: 'fixture-account', workspaceId: 'fixture-workspace' };
const observation = () => ({ contextVersion: 'fixture-document:0', account: { id: binding.accountId, workspaceId: binding.workspaceId, plan: 'pro' },
  dots: { identity: 'builtin:orbit', url: destination, name: 'kitten', unread: 7 } });
function fixture() {
  const values = { [P.MANUAL_PRO_KEY]: true }, tabs = new Map([[1, { id: 1, active: true, windowId: 8, url: 'https://chatgpt.com/' }]]), groups = new Map();
  const calls = [], f = { observation: observation(), tabs, groups, values, calls };
  let nextTab = 1, nextGroup = 20, token = 0;
  const browser = {
    storage: { local: { async get() { return structuredClone(values); }, async set(data) { Object.assign(values, structuredClone(data)); } } },
    tabs: {
      async query({ active, windowId }) { return [...tabs.values()].filter(t => (!active || t.active) && (windowId === undefined || t.windowId === windowId)).map(t => structuredClone(t)); },
      async get(id) { if (!tabs.has(id)) throw Error('missing tab'); return structuredClone(tabs.get(id)); },
      async create(options) {
        if (f.failCreate) throw Error('create failed');
        calls.push(['create', structuredClone(options)]);
        const tab = { ...options, id: ++nextTab };
        for (const t of tabs.values()) if (t.windowId === tab.windowId) t.active = false;
        tabs.set(tab.id, tab); return structuredClone(tab);
      },
      async update(id, options) { calls.push(['activate', id]); for (const tab of tabs.values()) if (tab.windowId === tabs.get(id).windowId) tab.active = false; Object.assign(tabs.get(id), options); },
      async group(options) {
        if (f.failGroup) throw Error('group failed');
        calls.push(['group', structuredClone(options)]);
        const id = options.groupId ?? ++nextGroup;
        if (options.createProperties) groups.set(id, { id, title: '', windowId: options.createProperties.windowId });
        for (const tabId of options.tabIds) tabs.get(tabId).groupId = id;
        return id;
      }
    },
    windows: { async update(id) { calls.push(['focus', id]); } },
    tabGroups: {
      async query({ windowId }) { return [...groups.values()].filter(g => g.windowId === windowId).map(g => structuredClone(g)); },
      async update(id, value) { Object.assign(groups.get(id), value); }
    }
  };
  const repo = R.createRepository(browser.storage.local), manager = G.createManager(browser, { wait: async () => {} });
  const service = D.createService({ browser, repository: repo, newToken: () => `token-${++token}`,
    readObservation: async tab => { await f.beforeRead?.(tab); return structuredClone(f.observation); },
    groupCreated: (id, url) => manager.groupCreatedTab(id, url) });
  return Object.assign(f, { browser, repo, manager, service,
    async payload() { return { windowId: 8, ...(await service.dispatch('dots-get', { windowId: 8 })).snapshot }; } });
}
const add = (f, payload, title = '跟进甲') => f.service.dispatch('dots-add', { ...payload, title, categoryId: null });

test('Dots syntax excludes homepage, conversation, credentials and non-ChatGPT without broadening conversation URL rules', () => {
  for (const url of ['https://chatgpt.com/', 'https://chatgpt.com/?dots=1', 'https://example.com/dots', 'javascript:alert(1)',
    'https://chatgpt.com@evil.example/dots', 'https://chatgpt.com/../foo', 'https://chatgpt.com/a/%2e%2e/foo',
    'https://chatgpt.com/c/12345678-abcd-4000-8000-123456789abc']) assert.throws(() => M.normalizeDotsURL(url));
  assert.equal(M.normalizeDotsURL(destination), destination);
  for(const url of [destination+'?source=nav',destination+'/', 'https://chatgpt.com/dots/17caa7b5-2d6b-440e-a052-416d37f5fdc3~6abcdfbdaca8819ab40644fe733d8112'])assert.equal(M.isDotsPage(url),true);
  for(const url of ['https://chatgpt.com.evil/dots/home','https://chatgptXcom/dots/home','https://chatgpt.com/dots/home/../settings','https://chatgpt.com/dots/settings','https://chatgpt.com/dots/home?x=\\foo','https://chatgpt.com/dots/home?x= a'])assert.equal(M.isDotsPage(url),false,url);
  assert.throws(() => M.normalizeURL(destination)); assert.throws(() => M.normalizeURL('https://chatgpt.com/'));
});

test('manual Pro defaults off regardless of legacy caches; explicit true and false survive service rebuilds without detecting pages',async()=>{
 const f=fixture();delete f.values[P.MANUAL_PRO_KEY];
 f.values.sessionBookmarksDots={eligible:true,account:{plan:'pro'}};
 f.browser.storage.session={async get(key){assert.equal(key,D.UNREAD_KEY,'only ephemeral count cache, never retired qualification');return {};},async set(){}};
 f.browser.tabs.sendMessage=()=>assert.fail('no content probe');
 f.browser.tabs.query=()=>assert.fail('no tab scan for qualification');
 f.browser.runtime={connectNative(){assert.fail('no host probe');}};
 assert.equal((await f.service.refresh()).eligible,false);
 assert.equal(f.values[P.MANUAL_PRO_KEY],undefined);
 for(const enabled of [true,false,true,false]){
  await f.service.dispatch('dots-pro-set',{enabled});
  const rebuilt=D.createService({browser:f.browser,repository:f.repo});
  const snapshot=await rebuilt.refresh();assert.equal(snapshot.eligible,enabled);assert.equal(snapshot.unread,null);
 }
 assert.deepEqual(f.calls,[]);
});
test('manual preference serializes writes, preserves explicit false and rejects invalid values without redundant writes',async()=>{
 const values={},writes=[],storage={async get(){return {...values};},async set(x){writes.push(x);Object.assign(values,x);}};
 const p=P.createManualProStore(storage);
 assert.equal(await p.load(),false);
 await Promise.all([p.save(true),p.save(false),p.save(false)]);
 assert.deepEqual(writes,[{[P.MANUAL_PRO_KEY]:true},{[P.MANUAL_PRO_KEY]:false}]);
 assert.equal(await P.createManualProStore(storage).load(),false);
 await assert.rejects(p.save('true'));assert.equal(writes.length,2);
});

test('Dots opens the existing detail route in this window without creating a duplicate home tab', async () => {
  const f=fixture(), detail='https://chatgpt.com/dots/17caa7b5-2d6b-440e-a052-416d37f5fdc3~6abcdfbdaca8819ab40644fe733d8112';
  f.tabs.set(2,{id:2,windowId:8,url:detail,active:false});
  const result=await f.service.dispatch('dots-open',{windowId:8});
  assert.equal(result.reused,true);assert.deepEqual(f.calls,[['activate',2],['focus',8]]);
});
test('saved bound links remain intact and explicitly open locally after manual opt-out, without account lookups',async()=>{
 const f=fixture(),payload=await f.payload();await add(f,payload);
 const saved=f.values[R.KEY].bookmarks[0];saved.binding=binding;
 f.values[P.MANUAL_PRO_KEY]=false;const before=structuredClone(f.values[R.KEY]);
 f.tabs.set(90,{id:90,windowId:9,url:destination});
 await assert.rejects(f.service.dispatch('dots-open',{windowId:8}),/不可用/);
 await assert.rejects(add(f,payload),/不可用/);
 assert.equal((await f.service.dispatch('dots-open',{windowId:8,id:saved.id,url:'https://example.com'})).opened,true);
 assert.equal(f.calls.find(c=>c[0]==='create')[1].url,destination);
 assert.ok(!f.calls.some(c=>c[0]==='activate'&&c[1]===90));
 assert.deepEqual(f.values[R.KEY],before);
});
test('timed out explicit navigation cannot start late or duplicate a still pending create',async()=>{
 for(const slow of ['query','create']){
  const f=fixture();let release;const original=f.browser.tabs[slow];
  f.browser.tabs[slow]=async(...args)=>{await new Promise(r=>release=r);return original(...args);};
  const service=D.createService({browser:f.browser,repository:f.repo,navigationTimeoutMs:35});
  await assert.rejects(service.dispatch('dots-open',{windowId:8}),/超时/);
  f.browser.tabs[slow]=original;
  const again=service.dispatch('dots-open',{windowId:8});
  release();await again;await new Promise(setImmediate);
  assert.equal(f.calls.filter(c=>c[0]==='create').length,1);
 }
});


test('same native destination creates distinct persistent IDs; export, strict normalization and idempotent merge retain both', async () => {
  const f = fixture(), payload = await f.payload();
  await add(f, payload); await add(f, payload, '跟进乙');
  const { backup } = await f.repo.dispatch('export'), entries = backup.bookmarks;
  assert.equal(entries.length, 2); assert.notEqual(entries[0].id, entries[1].id);
  assert.equal(entries[0].url, entries[1].url); assert.equal(entries[0].binding, null);
  assert.deepEqual(M.normalizeState(backup, { strict: true }).state, backup);
  let merged = M.mergeImport(M.emptyState(), backup); merged = M.mergeImport(merged, backup);
  assert.equal(merged.bookmarks.length, 2); assert.equal(M.sortedBookmarks(merged, 'unfiled', '跟进乙').length, 1);
  assert.deepEqual(Object.keys(f.values).sort(), [P.MANUAL_PRO_KEY,R.KEY].sort());
  assert.equal(JSON.stringify(backup).includes('unread'), false); assert.equal(JSON.stringify(backup).includes('token'), false);
});

test('Dots participates in category/project operations, preserving destination and binding; reply metadata cannot create markers/counts', async () => {
  const f = fixture(), payload = await f.payload(); await add(f, payload); await add(f, payload, '乙');
  let { state } = await f.repo.dispatch('load'); const [a, b] = state.bookmarks;
  state = M.createCategory(state, { id: 'category', name: '类别' });
  state = M.moveBookmark(state, { id: b.id, categoryId: 'category' });
  state = M.moveBookmark(state, { id: a.id, categoryId: 'category' });
  state = M.createProject(state, { id: 'project', name: '跟进项目', sourceId: a.id, targetId: b.id });
  assert.ok(state.bookmarks.every(item => item.projectId === 'project' && item.categoryId === 'category'));
  const dirty = { ...a, replyState: { author: 'assistant', phase: 'complete', revision: 1, observedAt: 1 } };
  assert.equal(M.awaitingReply(dirty), false); assert.equal(M.awaitingPermission({ ...dirty, replyState: { ...dirty.replyState, phase: 'awaiting_permission' } }), false);
  state.bookmarks[0] = { ...state.bookmarks[0], replyState: dirty.replyState };
  assert.equal(M.replyCounts(state).size, 0); assert.equal(M.observeReply(state, { id: a.id }), state);
  const clean = M.normalizeState(state, { strict: true }).state;
  assert.equal(clean.bookmarks[0].replyState, undefined);
  state = M.updateBookmark(clean, { id: a.id, title: '改名', categoryId: null });
  assert.equal(state.projects.length, 0); assert.ok(state.bookmarks.every(item => !item.projectId));
  assert.equal(state.bookmarks.find(item => item.id === a.id).binding, null);
  assert.equal(M.removeBookmark(state, a.id).bookmarks.length, 1);
});

test('repository authorization occurs after queued writes, rejects direct panel payloads and preserves retry after storage failure', async () => {
  const f = fixture(), payload = await f.payload(); let release;
  const set = f.browser.storage.local.set;
  f.browser.storage.local.set = async values => { await new Promise(resolve => { release = resolve; }); await set(values); };
  const category = f.repo.dispatch('category-create', { name: 'ahead' }); await new Promise(setImmediate);
  const pending = add(f, payload); f.values[P.MANUAL_PRO_KEY] = false; release(); await category;
  await assert.rejects(pending, /不可用/); assert.equal(f.values[R.KEY].bookmarks.length, 0);
  await assert.rejects(f.repo.dispatch('dots-add', { title: 'forged', url: destination, binding }), /尚未确认/);
  await assert.rejects(f.repo.dispatch('add', { kind: 'dots', title: 'forged', url: destination }), /添加 Dots/);
  f.values[P.MANUAL_PRO_KEY] = true; f.browser.storage.local.set = async () => { throw Error('quota'); }; const current = await f.payload();
  await assert.rejects(add(f, current), /quota/); assert.equal(f.values[R.KEY].bookmarks.length, 0);
  f.browser.storage.local.set = set; await add(f, current); assert.equal(f.values[R.KEY].bookmarks.length, 1);
});

test('two aliases coalesce pending navigation and reuse the exact Dots interface without regrouping', async () => {
  const f = fixture(), payload = await f.payload(); await add(f, payload); await add(f, payload, '乙');
  const [a, b] = f.values[R.KEY].bookmarks;
  const first = f.service.dispatch('dots-open', { id: a.id, windowId: 8 }), second = f.service.dispatch('dots-open', { id: b.id, windowId: 8 });
  assert.deepEqual(await first, { opened: true, grouped: true }); assert.deepEqual(await second, { opened: true, grouped: true });
  assert.equal((await f.service.dispatch('dots-open', { id: b.id, windowId: 8 })).reused, true);
  assert.deepEqual(f.calls.filter(c => c[0] === 'create').map(c => c[1]), [{ url: destination, active: true, windowId: 8 }]);
  assert.equal(f.groups.size, 1); assert.equal([...f.groups.values()][0].title, 'chatgpt');
  assert.equal(f.values[R.KEY].bookmarks.length, 2);
});

test('Dots grouping follows switch, handles pending URL, and never compensates with another tab on group failure', async () => {
  const f = fixture(), payload = await f.payload(); await add(f, payload); const id = f.values[R.KEY].bookmarks[0].id;
  f.values[P.AUTO_GROUP_KEY] = false;
  assert.deepEqual(await f.service.dispatch('dots-open', { windowId: 8, id }), { opened: true, grouped: false });
  assert.equal(f.groups.size, 0);
  f.tabs.delete(2); f.tabs.get(1).active = true;
  f.values[P.AUTO_GROUP_KEY] = true; f.failGroup = true;
  assert.deepEqual(await f.service.dispatch('dots-open', { windowId: 8, id }), { opened: true, grouped: false });
  assert.equal(f.calls.filter(c => c[0] === 'create').length, 2);
  f.failGroup = false; f.tabs.set(10, { id: 10, windowId: 8, url: 'about:blank', pendingUrl: destination });
  assert.equal((await f.manager.groupCreatedTab(10, destination)).grouped, true);
  await assert.rejects(f.manager.groupCreatedTab(10, 'https://chatgpt.com/unverified-path'));
});

test('create failure remains visible to caller and permits a later retry', async () => {
  const f = fixture(), payload = await f.payload(); f.failCreate = true;
  await assert.rejects(f.service.dispatch('dots-open', payload), /create failed/);
  assert.equal(f.calls.length, 0); f.failCreate = false;
  assert.equal((await f.service.dispatch('dots-open', payload)).opened, true);
  assert.equal(f.calls.filter(c => c[0] === 'create').length, 1);
});

test('confirmed Dots grouping rechecks exact destination/window after group lookup', async () => {
  for (const changes of [{ url: 'https://chatgpt.com/unrelated-fixture' }, { url: 'https://example.com/' }, { windowId: 9 }]) {
    const f = fixture(); f.tabs.set(10, { id: 10, windowId: 8, url: destination });
    f.browser.tabGroups.query = async () => { Object.assign(f.tabs.get(10), changes); return []; };
    await assert.rejects(f.manager.groupCreatedTab(10, destination));
    assert.equal(f.calls.filter(c => c[0] === 'group').length, 0);
  }
});
