'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createManager } = require('../tab-groups.js');
const { createNavigator, createPanelContext } = require('../navigation.js');
const { AUTO_GROUP_KEY, createAutoGroupStore } = require('../preferences.js');
const chat = n => `https://chatgpt.com/c/${String(n).padStart(8, '0')}-abcd-4000-8000-123456789abc`;
function fixture(initial = {}, managerOptions) {
  const tabs = new Map(), groups = new Map(), values = structuredClone(initial), calls = [];
  let nextGroup = 20, nextTab = 100, currentWindow = 1;
  const browser = {
    storage: { local: { async get() { return structuredClone(values); }, async set(data) { calls.push(['storage', structuredClone(data)]); Object.assign(values, structuredClone(data)); } } },
    tabs: {
      async get(id) { if (!tabs.has(id)) throw Error('gone'); return structuredClone(tabs.get(id)); },
      async query() { return [...tabs.values()].map(tab => structuredClone(tab)); },
      async create(options) { const tab = { ...options, id: ++nextTab, windowId: options.windowId ?? currentWindow, groupId: -1 }; tabs.set(tab.id, tab); calls.push(['create', tab.id]); return structuredClone(tab); },
      async update(id, data) { calls.push(['activate', id]); Object.assign(tabs.get(id), data); },
      async group(options) {
        calls.push(['group', structuredClone(options)]);
        let id = options.groupId;
        if (id === undefined) { id = ++nextGroup; groups.set(id, { id, windowId: options.createProperties.windowId, title: '' }); }
        if (!groups.has(id)) throw Error('missing group');
        for (const tabId of options.tabIds) {
          assert.equal(tabs.get(tabId).windowId, groups.get(id).windowId);
          tabs.get(tabId).groupId = id;
        }
        return id;
      }
    },
    tabGroups: {
      async query(options) { calls.push(['query-groups', structuredClone(options)]); return [...groups.values()].filter(group => group.windowId === options.windowId).map(group => structuredClone(group)); },
      async update(id, data) { calls.push(['rename', id, structuredClone(data)]); Object.assign(groups.get(id), data); return structuredClone(groups.get(id)); }
    },
    windows: { async getCurrent() { return { id: currentWindow }; }, async update(id) { calls.push(['focus', id]); } }
  };
  const manager = createManager(browser, managerOptions);
  const onCreated = (tab, createdURL) => manager.groupCreatedTab(tab.id, createdURL);
  const open = createNavigator(browser, { onCreated });
  const addTab = (id, windowId = 1, url = chat(id)) => tabs.set(id, { id, windowId, url, groupId: -1 });
  return { browser, tabs, groups, calls, values, manager, open, onCreated, addTab, setWindow(id) { currentWindow = id; } };
}

test('自动分组默认开启，独立键持久化关闭/开启并保留收藏与旧备份', async () => {
  const original = { version: 1, projects: [], bookmarks: [] };
  const f = fixture({ sessionBookmarks: original, sessionBookmarksLegacyBackup: original });
  assert.equal(await f.manager.getEnabled(), true); assert.equal(f.calls.length, 0);
  await f.manager.setEnabled(false);
  assert.equal(await createAutoGroupStore(f.browser.storage.local).load(), false);
  await f.open(chat(1)); assert.equal(f.groups.size, 0); assert.equal(f.tabs.size, 1);
  await f.manager.setEnabled(true); await f.open(chat(2));
  assert.equal(f.groups.size, 1); assert.equal(f.tabs.get(101).groupId, -1);
  assert.deepEqual(f.values.sessionBookmarks, original); assert.deepEqual(f.values.sessionBookmarksLegacyBackup, original);
  assert.deepEqual(f.calls.filter(call => call[0] === 'storage').map(call => call[1]), [{ [AUTO_GROUP_KEY]: false }, { [AUTO_GROUP_KEY]: true }]);
  await assert.rejects(f.manager.setEnabled('true'));
  f.browser.storage.local.set = async () => { throw Error('quota'); };
  await assert.rejects(f.manager.setEnabled(false), /quota/); assert.equal(await f.manager.getEnabled(), true);
});

test('设置读写串行，较早的延迟写入完成后以最后一次选择为准', async () => {
  const f = fixture(); const set = f.browser.storage.local.set; let release, entered;
  const started = new Promise(resolve => { entered = resolve; });
  f.browser.storage.local.set = async value => { if (value[AUTO_GROUP_KEY] === false) await new Promise(resolve => { release = resolve; entered(); }); await set(value); };
  const off = f.manager.setEnabled(false), on = f.manager.setEnabled(true), read = f.manager.getEnabled();
  await started; release(); await Promise.all([off, on]); assert.equal(await read, true);
});

test('扩展新建加入严格小写 chatgpt 组，复用已有会话保留原分组', async () => {
  const f = fixture(); f.groups.set(1, { id: 1, title: 'ChatGPT', windowId: 1 });
  f.groups.set(2, { id: 2, title: 'chatgpt', windowId: 1 }); f.groups.set(3, { id: 3, title: 'chatgpt', windowId: 2 });
  f.addTab(8); f.tabs.get(8).groupId = 1;
  await f.open(chat(8)); assert.equal(f.tabs.get(8).groupId, 1); assert.equal(f.calls.some(call => call[0] === 'group'), false);
  await f.open(chat(9)); assert.equal(f.tabs.get(101).groupId, 2);
  assert.equal(f.calls.some(call => call[0] === 'rename'), false);
  assert.equal(f.groups.get(1).title, 'ChatGPT');
});

test('后台同窗口队列合并多个面板并发分组，多窗口各自创建一个组', async () => {
  const f = fixture(); for (let i = 1; i <= 6; i++) f.addTab(i, i <= 4 ? 1 : 2);
  await Promise.all([1, 2, 3, 4, 5, 6].map(id => f.manager.groupCreatedTab(id)));
  assert.equal(f.groups.size, 2); assert.ok([...f.groups.values()].every(group => group.title === 'chatgpt'));
  assert.equal(new Set([1, 2, 3, 4].map(id => f.tabs.get(id).groupId)).size, 1);
  assert.equal(f.tabs.get(5).groupId, f.tabs.get(6).groupId);
  assert.notEqual(f.tabs.get(1).groupId, f.tabs.get(5).groupId);
  assert.equal(f.calls.filter(call => call[0] === 'group' && call[1].createProperties).length, 2);
  await f.manager.setEnabled(false); const before = structuredClone([...f.groups.values()]);
  f.addTab(7); assert.deepEqual(await f.manager.groupCreatedTab(7), { grouped: false });
  assert.deepEqual([...f.groups.values()], before); assert.equal(f.tabs.get(7).groupId, -1);
});

test('慢窗口不会阻塞其他窗口的分组', async () => {
  const f = fixture(); f.addTab(1, 1); f.addTab(2, 2); let release;
  const query = f.browser.tabGroups.query;
  f.browser.tabGroups.query = async options => { if (options.windowId === 1) await new Promise(resolve => { release = resolve; }); return query(options); };
  const slow = f.manager.groupCreatedTab(1); await f.manager.groupCreatedTab(2);
  assert.notEqual(f.tabs.get(2).groupId, -1); assert.equal(f.tabs.get(1).groupId, -1);
  release(); await slow;
});

for (const stage of ['query', 'group', 'update']) test(`分组 ${stage} 失败保留网页，同次重复点击只建一页，重试复用已建页`, async () => {
  const f = fixture();
  const object = stage === 'group' ? f.browser.tabs : f.browser.tabGroups;
  const original = object[stage]; object[stage] = async () => { throw Error('API failure'); };
  const results = await Promise.allSettled([f.open(chat(1)), f.open(chat(1))]);
  assert.ok(results.every(result => result.status === 'rejected' && result.reason.opened));
  assert.equal(f.calls.filter(call => call[0] === 'create').length, 1); assert.equal(f.tabs.size, 1);
  object[stage] = original; await f.open(chat(1));
  assert.equal(f.calls.filter(call => call[0] === 'create').length, 1);
});

test('后台再次校验真实 URL 与窗口；移走或已导航的标签不会被归组', async () => {
  const f = fixture(); f.addTab(1, 1, 'https://example.com'); await assert.rejects(f.manager.groupCreatedTab(1));
  f.addTab(2); let calls = 0; const get = f.browser.tabs.get;
  f.browser.tabs.get = async id => { const tab = await get(id); if (id === 2 && ++calls > 1) tab.windowId = 2; return tab; };
  await assert.rejects(f.manager.groupCreatedTab(2)); assert.equal(f.groups.size, 0);
  for (const invalid of [-1, null, '2']) await assert.rejects(f.manager.groupCreatedTab(invalid));
});

test('精确根页可按开关归组且与会话共用窗口队列，收藏仍拒绝根页', async () => {
  const f = fixture(); f.addTab(1, 1, 'https://chatgpt.com/'); f.addTab(2, 1, chat(2));
  await Promise.all([f.manager.groupCreatedTab(1), f.manager.groupCreatedTab(2)]);
  assert.equal(f.groups.size, 1); assert.equal(f.tabs.get(1).groupId, f.tabs.get(2).groupId);
  assert.equal([...f.groups.values()][0].title, 'chatgpt');
  await f.manager.setEnabled(false); f.addTab(3, 2, 'https://chatgpt.com/');
  assert.deepEqual(await f.manager.groupCreatedTab(3), { grouped: false });
  assert.equal(f.tabs.get(3).groupId, -1); assert.equal(f.groups.size, 1);
  await f.manager.setEnabled(true); await f.manager.groupCreatedTab(3);
  assert.equal(f.groups.size, 2); assert.notEqual(f.tabs.get(3).groupId, f.tabs.get(1).groupId);
  assert.throws(() => require('../model.js').normalizeURL('https://chatgpt.com/'));
});

test('根页 pendingUrl 提交后保持身份，排队期间进入合法会话可继续在原窗口分组', async () => {
  for (const url of ['https://chatgpt.com/', chat(9), chat(9).replace('/c/', '/g/g-test/c/') + '?tracking=1']) {
    const f = fixture(); f.addTab(1, 1, 'about:blank'); f.tabs.get(1).pendingUrl = 'https://chatgpt.com/';
    const get = f.browser.tabs.get; let reads = 0;
    f.browser.tabs.get = async id => ++reads === 1 ? get(id) : { id, windowId: 1, url, groupId: -1 };
    assert.deepEqual(await f.manager.groupCreatedTab(1), { grouped: true });
    assert.equal(f.tabs.get(1).groupId, [...f.groups.keys()][0]);
  }
});

test('根页拒绝其他域和非法路径，队列中换窗口或非法导航拒绝，原会话仍要求相同 UUID', async () => {
  const invalid = ['https://example.com/', 'http://chatgpt.com/', 'https://chatgpt.com.evil.test/', 'https://evil.test@chatgpt.com/',
    'https://chatgpt.com/?x=1', 'https://chatgpt.com/#x', 'https://chatgpt.com/c/bad', 'https://chatgpt.com/g/g-test',
    'https://chatgpt.com/x/../', 'about:blank', undefined];
  for (const url of invalid) {
    const f = fixture(); f.addTab(1); f.tabs.get(1).url = url;
    await assert.rejects(f.manager.groupCreatedTab(1)); assert.equal(f.groups.size, 0);
  }
  for (const [initialURL, next] of [
    ['https://chatgpt.com/', { url: 'https://example.com/' }],
    ['https://chatgpt.com/', { url: 'https://chatgpt.com/c/bad' }],
    ['https://chatgpt.com/', { url: 'https://chatgpt.com/', pendingUrl: 'https://example.com/' }],
    ['https://chatgpt.com/', { url: 'https://chatgpt.com/', windowId: 2 }],
    [chat(1), { url: chat(2) }], [chat(1), { url: 'https://chatgpt.com/' }]
  ]) {
    const f = fixture(); f.addTab(1, 1, initialURL); const get = f.browser.tabs.get; let reads = 0;
    f.browser.tabs.get = async id => ++reads === 1 ? get(id) : { id, windowId: 1, groupId: -1, ...next };
    await assert.rejects(f.manager.groupCreatedTab(1)); assert.equal(f.groups.size, 0);
  }
});

test('可信创建 URL 允许短暂空白元数据等待，出现 pendingUrl 即分组且不等待加载完成', async () => {
  for (const requested of ['https://chatgpt.com/', chat(1)]) {
    let waits = 0;
    const f = fixture({}, { wait: async () => { waits++; f.tabs.get(1).pendingUrl = requested; } });
    f.addTab(1, 1, 'about:blank'); f.tabs.get(1).status = 'loading';
    assert.deepEqual(await f.manager.groupCreatedTab(1, requested), { grouped: true });
    assert.equal(waits, 1); assert.equal(f.tabs.get(1).status, 'loading'); assert.equal(f.groups.size, 1);
  }
  const stalled = fixture({}, { wait: async () => {} }); stalled.addTab(1, 1, 'about:blank');
  await assert.rejects(stalled.manager.groupCreatedTab(1, 'https://chatgpt.com/')); assert.equal(stalled.groups.size, 0);
});

test('命名失败后下次创建复用本 worker 已建的未命名组，不额外创建或改动用户重命名组', async () => {
  for (const manual of [false, true]) {
    const f = fixture(), update = f.browser.tabGroups.update;
    f.browser.tabGroups.update = async () => { throw Error('rename temporarily unavailable'); };
    await assert.rejects(f.open(chat(1)), error => error.opened === true);
    const originalGroup = [...f.groups.values()][0]; assert.equal(originalGroup.title, '');
    if (manual) originalGroup.title = '用户项目';
    f.browser.tabGroups.update = update;
    await Promise.all([f.open(chat(2)), f.open(chat(3))]);
    assert.equal(f.groups.size, manual ? 2 : 1);
    assert.equal(originalGroup.title, manual ? '用户项目' : 'chatgpt');
    assert.equal(f.tabs.get(102).groupId, f.tabs.get(103).groupId);
    assert.equal(f.calls.filter(call => call[0] === 'create').length, 3);
  }
});

test('创建 URL 只约束身份，真实页面与窗口仍复核，查询组期间导航也不能归组', async () => {
  const f = fixture(); f.addTab(1, 1, chat(2));
  await assert.rejects(f.manager.groupCreatedTab(1, chat(1)));
  await assert.rejects(f.manager.groupCreatedTab(1, 'https://example.com/'));
  const query = f.browser.tabGroups.query;
  for (const change of [{ pendingUrl: 'https://example.com/' }, { windowId: 2 }, { url: chat(2) }]) {
    f.addTab(1, 1, chat(1));
    f.browser.tabGroups.query = async options => { const result = await query(options); Object.assign(f.tabs.get(1), change); return result; };
    await assert.rejects(f.manager.groupCreatedTab(1, chat(1))); assert.equal(f.groups.size, 0);
  }
});

test('关闭开关不读取未就绪标签；已排队请求及 query 之后关闭均跳过实际分组', async () => {
  const f = fixture({ [AUTO_GROUP_KEY]: false });
  f.browser.tabs.get = async () => assert.fail('关闭状态不应读取标签');
  assert.deepEqual(await f.manager.groupCreatedTab(1, 'https://chatgpt.com/'), { grouped: false });
  const g = fixture(); g.addTab(1); g.addTab(2);
  let release, started; const began = new Promise(resolve => { started = resolve; });
  const query = g.browser.tabGroups.query;
  g.browser.tabGroups.query = async options => { started(); await new Promise(resolve => { release = resolve; }); return query(options); };
  const first = g.manager.groupCreatedTab(1); await began;
  const queued = g.manager.groupCreatedTab(2); await g.manager.setEnabled(false); release();
  assert.deepEqual(await first, { grouped: false }); assert.deepEqual(await queued, { grouped: false });
  assert.equal(g.calls.filter(call => call[0] === 'group').length, 0); assert.equal(g.groups.size, 0);
});

test('列表加号根页和收藏缺失页按开关共用所属窗口 chatgpt 分组，复用页不分组', async () => {
  const f = fixture(); f.setWindow(7);
  const panel = createPanelContext(f.browser, { onCreated: f.onCreated });
  const rootTab = await panel.createChat(); await f.open(chat(1));
  assert.equal(rootTab.url, 'https://chatgpt.com/'); assert.equal(rootTab.windowId, 7);
  assert.equal(f.groups.size, 1); assert.equal([...f.groups.values()][0].windowId, 7);
  assert.equal(f.tabs.get(101).groupId, f.tabs.get(102).groupId);
  const grouped = f.calls.filter(call => call[0] === 'group').length;
  await f.open(chat(1)); assert.equal(f.calls.filter(call => call[0] === 'group').length, grouped);
  await f.manager.setEnabled(false); await panel.createChat(); await f.open(chat(2));
  assert.equal(f.tabs.get(103).groupId, -1); assert.equal(f.tabs.get(104).groupId, -1); assert.equal(f.groups.size, 1);
  panel.destroy();
});
