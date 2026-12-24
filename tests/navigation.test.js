'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createNavigator, createCloser, createTabTracker, createPanelContext } = require('../navigation.js');

test('panel reconnection coalesces callers and waits for its new document registration receipt',async()=>{
 const {event}=require('./dom-fixture.cjs'),ports=[];
 const browser={windows:{getCurrent:async()=>({id:7})},runtime:{connect(){
  const p={onMessage:event(),onDisconnect:event(),postMessage(){},disconnect(){void this.onDisconnect.emit();}};ports.push(p);return p;
 }}};
 const context=createPanelContext(browser);await context.getWindowId();await Promise.resolve();
 const first=context.reconnect(),second=context.reconnect();assert.equal(first,second);await Promise.resolve();
 let resolved=false;void first.then(()=>{resolved=true;});
 await ports[0].onMessage.emit({channel:'session-bookmarks-panel',action:'ready',windowId:7});assert.equal(resolved,false);
 await ports[1].onMessage.emit({channel:'session-bookmarks-panel',action:'ready',windowId:8});assert.equal(resolved,false);
 await ports[1].onMessage.emit({channel:'session-bookmarks-panel',action:'ready',windowId:7});assert.equal(await first,7);
 assert.equal(ports.length,2);context.destroy();
});
const { flush } = require('./dom-fixture.cjs');
const uuid = '12345678-abcd-4000-8000-123456789abc';
const chat = `https://chatgpt.com/c/${uuid}`;
test('Dots detail routes preserve open state and the current window highlight through SPA navigation',async()=>{
  const detail='https://chatgpt.com/dots/17caa7b5-2d6b-440e-a052-416d37f5fdc3~6abcdfbdaca8819ab40644fe733d8112';
  const tab={id:1,windowId:8,active:true,url:detail};let snapshot;
  const tracker=createTabTracker({tabs:{query:async()=>[tab]},windows:{getLastFocused:async()=>({id:8})}},s=>snapshot=s);
  try{
    await tracker.refresh();assert.equal(snapshot.openIds.has('dots:home'),true);assert.equal(snapshot.windowActiveIds.get(8),'dots:home');
    tab.pendingUrl='https://chatgpt.com/dots/home?source=nav';await tracker.refresh();assert.equal(snapshot.activeId,'dots:home');
    tab.pendingUrl='https://chatgpt.com/c/'+uuid;await tracker.refresh();assert.equal(snapshot.openIds.has('dots:home'),false);
  }finally{tracker.destroy();}
});
test('close one exact UUID per click, current window first, stable duplicates; no bookmark mutation API', async () => {
  const tabs = [{ id: 1, windowId: 2, index: 0, url: chat }, { id: 3, windowId: 1, index: 2, url: chat },
    { id: 2, windowId: 1, index: 1, url: `https://chatgpt.com/g/g-test/c/${uuid.toUpperCase()}?x` },
    { id: 4, windowId: 1, index: 0, url: 'https://example.com' }];
  const removed = [];
  const api = { tabs: { async query() { return [...tabs]; }, async get(id) { return tabs.find(t => t.id === id); },
    async remove(id) { removed.push(id); tabs.splice(tabs.findIndex(t => t.id === id), 1); } }, windows: { async getCurrent() { return { id: 1 }; } } };
  const close = createCloser(api);
  await Promise.all([close(chat), close(chat)]); assert.deepEqual(removed, [2]);
  await close(chat); await close(chat); await close(chat); assert.deepEqual(removed, [2, 3, 1]);
  assert.deepEqual(tabs.map(t => t.id), [4]);
  assert.equal(await close(`codex://threads/${uuid}`), false);
});
test('close rechecks live URL and pending navigation; API errors never broaden removal', async () => {
  const removed = [];
  const api = { tabs: { async query() { return [{ id: 1, windowId: 1, url: chat }]; },
    async get() { return { id: 1, url: chat, pendingUrl: 'https://example.com' }; }, async remove(id) { removed.push(id); } }, windows: { async getCurrent() { return { id: 1 }; } } };
  const close = createCloser(api); assert.equal(await close(chat), false); assert.deepEqual(removed, []);
  api.tabs.get = async () => { throw Error('gone'); }; await assert.rejects(close(chat), /gone/); assert.deepEqual(removed, []);
});
test('a query/get removal race continues to just one remaining duplicate; ambiguous get and denied close still fail', async () => {
  const tabs = [1,2,3].map(id => ({ id, windowId:1, index:id, url:chat })), removed=[];
  let queries=0;
  const api={windows:{async getCurrent(){return {id:1};}},tabs:{
    async query(){return ++queries===1 ? tabs : tabs.slice(1);},
    async get(id){if(id===1)throw Error('No tab with id: 1.');return tabs.find(t=>t.id===id);},
    async remove(id){removed.push(id);}
  }};
  assert.equal(await createCloser(api)(chat),2);assert.deepEqual(removed,[2]);
  queries=0;removed.length=0;api.tabs.remove=async()=>{throw Error('close denied');};
  await assert.rejects(createCloser(api)(chat),/close denied/);assert.deepEqual(removed,[]);
  api.tabs.query=async()=>tabs;
  await assert.rejects(createCloser(api)(chat),/No tab/);assert.deepEqual(removed,[]);
});
function fixture(tabs = []) {
  const calls = [];
  const api = {
    tabs: {
      async query(options) { calls.push(['query', options]); return tabs; },
      async get(id) { calls.push(['get', id]); return tabs.find(tab => tab.id === id); },
      async update(id, options) { calls.push(['update', id, options]); return { ...tabs.find(tab => tab.id === id), ...options }; },
      async create(options) { calls.push(['create', options]); return { id: 99 }; }
    },
    windows: { async update(id, options) { calls.push(['focus', id, options]); } }
  };
  return { api, calls, open: createNavigator(api) };
}
test('normal and InPrivate clicks never share a pending activation or cross modes', async () => {
  const f = fixture([{id:8, url:chat, windowId:7, incognito:false}, {id:9, url:chat, windowId:3, incognito:true}]);
  const [normal,privateTab] = await Promise.all([f.open(chat,{id:7}),f.open(chat,{id:3,incognito:true})]);
  assert.equal(normal.id,8);
  assert.equal(privateTab.id,9);
});
for(const incognito of [true,false])test('open, highlight and close stay in the panel browsing mode: '+incognito, async () => {
  const f = fixture([{id:9, url:chat, windowId:3, incognito:!incognito}]);
  const owner = {id:7,incognito};
  f.api.windows.getCurrent=async()=>owner;
  let snapshot;
  const tracker=createTabTracker(f.api,s=>snapshot=s);
  await tracker.refresh();tracker.destroy();
  assert.equal(snapshot.openIds.size,0);
  assert.equal(await createCloser(f.api)(chat),false);
  await f.open(chat,owner);
  assert.deepEqual(f.calls.at(-1),['create',{url:chat,active:true,windowId:7}]);
});
test('同 UUID 的路径、大小写、跟踪参数差异复用另一窗口的非活动标签页', async () => {
  const f = fixture([{ id: 1, url: 'https://example.com/', windowId: 2, active: true },
    { id: 8, url: `https://chatgpt.com/g/g-test/c/${uuid.toUpperCase()}/?utm_source=x#end`, windowId: 7, active: false }]);
  await f.open(chat);
  assert.deepEqual(f.calls, [['query', {}], ['get', 8], ['update', 8, { active: true }], ['focus', 7, { focused: true }]]);
});
test('已 discard 的会话直接激活，多个匹配只激活一个', async () => {
  const f = fixture([{ id: 8, url: chat, windowId: 7, discarded: true }, { id: 9, url: chat, windowId: 2 }]);
  await f.open(chat);
  assert.deepEqual(f.calls, [['query', {}], ['get', 8], ['update', 8, { active: true }], ['focus', 7, { focused: true }]]);
});
test('无匹配时只新建一个规范化链接，并合并同 ID 的并发点击', async () => {
  const f = fixture([{ id: 1, url: 'about:blank' }, { id: 2, url: `https://evil.test/c/${uuid}` }]);
  await Promise.all([f.open(chat + '?tracking=x'), f.open(`https://chatgpt.com/g/g-test/c/${uuid}`)]);
  assert.deepEqual(f.calls, [['query', {}], ['create', { url: chat, active: true }]]);
});
test('正在导航的新标签页按 pendingUrl 复用，避免尚未提交 URL 的重复创建', async () => {
  const f = fixture([{ id: 8, url: 'about:blank', pendingUrl: chat, windowId: 7 }]);
  await f.open(chat);
  assert.equal(f.calls[2][0], 'update');
});
test('Codex 保留原生协议行为，不调用任何 tabs/windows API', async () => {
  const f = fixture();
  assert.equal(await f.open(`codex://threads/${uuid}`), false);
  assert.deepEqual(f.calls, []);
});
for (const stage of ['query', 'get', 'update', 'focus', 'create']) test(`${stage} 失败传递错误，不回退新建，后续可重试`, async () => {
  const f = fixture(stage === 'create' ? [] : [{ id: 8, url: chat, windowId: 7 }]);
  const object = stage === 'focus' ? f.api.windows : f.api.tabs;
  const method = stage === 'focus' ? 'update' : stage;
  const original = object[method];
  object[method] = async () => { throw Error('API failed'); };
  await assert.rejects(f.open(chat), /API failed/);
  assert.equal(f.calls.some(c => c[0] === 'create'), false);
  object[method] = original;
  await f.open(chat);
  assert.equal(f.calls.at(-1)[0], stage === 'create' ? 'create' : 'focus');
});

test('标签页高亮按 ID 聚合跨窗口及 discard 会话，当前窗口活动会话更明确且排除 Codex', async () => {
  const snapshots=[];
  const tracker=createTabTracker({tabs:{async query(options){assert.deepEqual(options,{});return [
    {url:`https://chatgpt.com/g/g-test/c/${uuid.toUpperCase()}?x=1`,windowId:2,active:true,discarded:true},
    {url:chat,windowId:1,active:true}, {url:`codex://threads/${uuid}`,windowId:2}, {url:'https://example.com/'}
  ];}},windows:{async getLastFocused(){return {id:2};}}},s=>snapshots.push(s));
  await tracker.refresh();tracker.destroy();
  assert.deepEqual([...snapshots[0].openIds],[`chatgpt:${uuid}`]);
  assert.equal(snapshots[0].activeId,`chatgpt:${uuid}`);
});
test('无法查询标签页时高亮降级为空，窗口查询失败时仍标出打开会话', async () => {
  let current;
  const api={tabs:{async query(){throw Error('unavailable');}},windows:{async getLastFocused(){throw Error('unavailable');}}};
  const tracker=createTabTracker(api,s=>current=s);
  await tracker.refresh();assert.equal(current.openIds.size,0);assert.equal(current.activeId,null);
  api.tabs.query=async()=>[{url:chat,active:true,windowId:1}];
  await tracker.refresh();assert.equal(current.openIds.has(`chatgpt:${uuid}`),true);assert.equal(current.activeId,null);
  tracker.destroy();
});
test('高亮刷新异步乱序时只接收最新快照', async () => {
  let release; let count=0; const snapshots=[];
  const api={tabs:{query(){return ++count===1 ? new Promise(r=>release=r) : Promise.resolve([]);}}};
  const tracker=createTabTracker(api,s=>snapshots.push(s));
  const old=tracker.refresh();await tracker.refresh();release([{url:chat}]);await old;
  assert.equal(snapshots.length,1);assert.equal(snapshots[0].openIds.size,0);tracker.destroy();
});
test('标签及窗口事件合并刷新，销毁时移除订阅', async () => {
  const events=Array.from({length:5},()=>{const listeners=new Set();return {listeners,addListener:f=>listeners.add(f),removeListener:f=>listeners.delete(f)};});
  let queries=0;
  const tracker=createTabTracker({tabs:{async query(){queries++;return [];},onCreated:events[0],onUpdated:events[1],onRemoved:events[2],onActivated:events[3]},windows:{onFocusChanged:events[4]}},()=>{});
  for(const e of events)for(const fn of e.listeners)fn();
  await new Promise(resolve=>setTimeout(resolve,80));assert.equal(queries,1);
  tracker.destroy();assert.ok(events.every(e=>e.listeners.size===0));
});

test('面板以固定所属窗口查询，端口先报告空类别、选择后即时报告，断开重连及销毁', async () => {
  const { event } = require('./dom-fixture.cjs'); const reports = [], connections = [], queries = [];
  const browser = { windows: { async getCurrent() { return { id: 7 }; } },
    tabs: { async query(q) { queries.push(q); return [{ id: 10, windowId: 7, url: chat }]; } },
    runtime: { connect(options) { assert.deepEqual(options,{name:'session-bookmarks-panel'}); const port = {onDisconnect:event(),postMessage:m=>reports.push(m),disconnect(){void this.onDisconnect.emit();}}; connections.push(port); return port; } } };
  let visible = true;
  const panel = createPanelContext(browser, { isVisible: () => visible }); await panel.getActiveTab();
  assert.equal(await panel.getWindowId(), 7);
  assert.deepEqual(queries,[{active:true,windowId:7}]); assert.deepEqual(reports,[{windowId:7,categoryId:null,visible:true}]);
  panel.setCategory('a'); assert.deepEqual(reports.at(-1),{windowId:7,categoryId:'a',visible:true});
  visible = false; panel.reportVisibility(); assert.deepEqual(reports.at(-1),{windowId:7,categoryId:'a',visible:false});
  await connections[0].onDisconnect.emit(); await new Promise(resolve=>setTimeout(resolve,280));
  assert.equal(connections.length,2); assert.deepEqual(reports.at(-1),{windowId:7,categoryId:'a',visible:false});
  panel.destroy(); await new Promise(resolve=>setTimeout(resolve,280)); assert.equal(connections.length,2);
});
test('面板窗口读取失败时使用活动 tab 的窗口，窗口仍未知时不登记', async () => {
  let connects = 0; const { event } = require('./dom-fixture.cjs');
  const browser = { windows: { async getCurrent(){throw Error('no window');} }, tabs:{async query(q){return q.currentWindow ? [{windowId:8}] : [{windowId:q.windowId}];}},
    runtime:{connect(){connects++;return {postMessage(){},onDisconnect:event(),disconnect(){}};}} };
  const panel = createPanelContext(browser); assert.equal((await panel.getActiveTab()).windowId,8); panel.destroy();
  browser.tabs.query=async()=>[];const unknown=createPanelContext(browser);await assert.rejects(unknown.getActiveTab(),/窗口/);unknown.destroy();assert.equal(connects,1);
});

test('新会话在固定侧栏窗口新开根页，创建及分组期间合并，完成后独立新开', async () => {
  const calls = [], grouped = []; let releaseCreate, releaseGroup;
  const browser = { windows: { async getCurrent() { return { id: 7 }; } }, tabs: {
    async query() { assert.fail('新会话不查询或复用已有空白页'); },
    async create(options) {
      calls.push(structuredClone(options));
      if (calls.length === 1) await new Promise(resolve => { releaseCreate = resolve; });
      return { ...options, id: calls.length };
    }
  } };
  const panel = createPanelContext(browser, { onCreated: async tab => {
    grouped.push(tab.id);
    if (grouped.length === 1) await new Promise(resolve => { releaseGroup = resolve; });
  } });
  const first = panel.createChat(); assert.equal(panel.createChat(), first);
  await flush(); assert.equal(calls.length, 1); releaseCreate(); await flush();
  assert.equal(panel.createChat(), first); assert.deepEqual(grouped, [1]);
  releaseGroup(); assert.equal((await first).id, 1);
  browser.windows.getCurrent = async () => ({ id: 99 });
  assert.equal((await panel.createChat()).id, 2);
  assert.deepEqual(calls, Array(2).fill({ url: 'https://chatgpt.com/', active: true, windowId: 7 }));
  assert.deepEqual(grouped, [1, 2]); panel.destroy();
});

for (const stage of ['create', 'group']) test(`新会话 ${stage} 失败释放连击锁，分组失败不补偿开页，后续点击可再创建`, async () => {
  let creates = 0, groups = 0, fail = true; const created = [];
  const browser = { windows: { async getCurrent() { return { id: 7 }; } }, tabs: {
    async create(options) {
      creates++;
      if (fail && stage === 'create') throw Error('create failed');
      const tab = { ...options, id: creates }; created.push(tab); return tab;
    }
  } };
  const panel = createPanelContext(browser, { onCreated: async () => { groups++; if (fail) throw Error('group failed'); } });
  const results = await Promise.allSettled([panel.createChat(), panel.createChat()]);
  assert.ok(results.every(result => result.status === 'rejected'));
  assert.equal(creates, 1); assert.equal(groups, stage === 'group' ? 1 : 0);
  assert.equal(created.length, stage === 'group' ? 1 : 0);
  assert.equal(Boolean(results[0].reason.opened), stage === 'group');
  fail = false; await panel.createChat();
  assert.equal(creates, 2); assert.equal(created.length, stage === 'group' ? 2 : 1); panel.destroy();
});
