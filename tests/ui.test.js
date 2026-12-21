'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const M = require('../model.js');
const { createRepository } = require('../repository.js');
const N = require('../navigation.js');
const Dots = require('../dots.js');
const { event, dom, flush } = require('./dom-fixture.cjs');
const source = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
function confirmation(b) { return { ...b?.replyState }; }
const chat = n => `https://chatgpt.com/c/${String(n).padStart(8, '0')}-abcd-4000-8000-123456789abc`;
test('settings omit current sync while retaining the refresh-all control', async () => {
  const f = panelFixture(); await flush();
  assert.equal(f.document.getElementById('sync-current'), null);
  assert.match(source('panel.html'), /<button id="refresh-sessions">刷新全部已收藏会话<\/button>/);
  assert.equal(f.document.getElementById('refresh-sessions').disabled, false);
  f.close();
});
function panelFixture({ delaySelection = false, delayTabs = false, live = true, tutorialStatus, empty = false, manualPro = false, dotsObservation = null, dotsGuidePending = false, now = Date.now } = {}) {
  const { document, panelHTML } = dom(); panelHTML(source('panel.html'));
  const window = { addEventListener() {} }; let release, releaseTabs;
  let state = M.createCategory(M.createCategory(M.emptyState(), { id: 'a', name: '甲' }), { id: 'b', name: '乙' });
  state = M.addBookmark(state, { url: chat(1), title: '保留', categoryId: 'b' });
  if (empty) state = M.emptyState();
  const stored = { sessionBookmarksManualPro: manualPro, sessionBookmarks: state, sessionBookmarksSelectedCategory: 'a' }, reports = [], queries = [], creations = [], groupRequests = [], groupURLs = [], closes = [];
  const O = require('../onboarding.js');
  const DG = require('../dots-guide.js');
  if (!dotsGuidePending) stored[DG.KEY] = { version:1, status:'shown', shownAt:1 };
  if (tutorialStatus) stored[O.KEY] = { version: 1, status: tutorialStatus, runId: null, windowId: null, step: 0, hint: 'off', claim: null };
  const changes = event(); const connections = [];
  const api = { runtime: { id: 'test', getURL: file => `chrome-extension://test/${file}`, connect() { const p = { onDisconnect: event(), postMessage: m => reports.push(m), disconnect() { void this.onDisconnect.emit(); } }; connections.push(p); return p; },
    async sendMessage(m) { return { ok: true, ...await repo.dispatch(m.action, m.payload) }; } },
    storage: { local: { async get(key) { if (key === 'sessionBookmarksSelectedCategory' && delaySelection) await new Promise(r => release = r); return structuredClone(stored); },
      async set(data) { Object.assign(stored, structuredClone(data)); await changes.emit(data, 'local'); } }, onChanged: changes },
    windows: { async get() {return {id:1,type:'normal',focused:true,incognito:false};}, async getCurrent() { return { id: 1 }; }, async getLastFocused() { return { id: 2 }; } },
    tabs: { onActivated: event(), onUpdated: event(), onRemoved: event(), onCreated: event(),
      async create(options) { creations.push(structuredClone(options)); return { ...options, id: 100 + creations.length }; },
      async get(id) { return api.currentTabs.find(tab => tab.id === id); },
      async remove(id) {
        closes.push({ id, bookmarks: structuredClone(stored.sessionBookmarks.bookmarks) });
        if (api.failClose) throw Error('测试关闭失败');
        api.currentTabs = api.currentTabs.filter(tab => tab.id !== id); await api.tabs.onRemoved.emit(id);
      },
      async query(options) { queries.push(options); if (!options.active && delayTabs) await new Promise(resolve => { releaseTabs = resolve; }); if (api.failQuery) throw Error('query failed'); return api.currentTabs.filter(t => !options.active || t.active && t.windowId === options.windowId); } },
    currentTabs: [{ id: 1, windowId: 1, active: true, url: chat(2), title: '新对话' }, { id: 2, windowId: 2, active: true, url: chat(1) }] };
  api.runtime.onMessage = event(); api.dotsObservation = dotsObservation;
  const repo = createRepository(api.storage.local,{onProjection(){void api.runtime.onMessage.emit({channel:'session-bookmarks-marker',action:'projected'});}});
  const dots = Dots.createService({ browser: api, repository: repo, readObservation: async () => api.dotsObservation,
    groupCreated: async (tabId, url) => { groupRequests.push(tabId); groupURLs.push(url); return { grouped: true }; } });
  const statistics = require('../statistics.js').createRepository(api.storage.local);
  const groups = require('../tab-groups.js').createManager(api);
  const bookmarkOpen = require('../bookmark-open.js').create({browser:api,repository:repo,sourceEpoch:()=>0,
    selection:{run:async()=>{throw Error('UI fixture has no eligible generation');}},
    groupCreated:async(tabId,url)=>{groupRequests.push(tabId);groupURLs.push(url);if(api.failGroup)throw Error('group failed');}});
  const guide = O.createStore(api.storage.local, { hasPanel: () => true, getTab:id=>api.tabs.get(id) });
  const dotsGuide = DG.createService(api.storage.local, { now });
  api.runtime.sendMessage = async m => {
    if(m.action==='open-bookmark'){
      try{return {ok:true,...await bookmarkOpen.open(m.payload.id,m.payload.windowId)};}
      catch(error){return {ok:false,error:error.message,opened:error.opened===true};}
    }
    if(m.action==='marker-status')return{ok:true,projections:api.markerProjections||repo.projections(),permissionViews:api.permissionViews||[],openedArchive:api.openedArchive||[]};
    if (m.action === 'receiver-status') return { ok: true, records: api.receiverRecords || api.currentTabs.flatMap(tab => {
      try { return [{ tabId: tab.id, id: M.normalizeURL(tab.url).id, status: 'available', confirmed: confirmation(stored.sessionBookmarks.bookmarks.find(b => b.id === M.normalizeURL(tab.url).id)), checkedAt: now() }]; } catch { return []; }
    }) };
    if (m.channel === Dots.UNREAD_CHANNEL && m.action === 'changed') return api.runtime.onMessage.emit(m);
    if (m.action === 'dots-guide-shown') return {ok:true,...(m.payload.runId ? await guide.dotsPresented(m.payload.windowId,m.payload.runId) ? await dotsGuide.shownInTour() : {shown:false} : await dotsGuide.shown(m.payload.windowId,m.payload.token))};
    if (['dots-get','dots-pro-set'].includes(m.action)) {
      const result=await dots.dispatch(m.action,m.payload);
      if (result.snapshot?.eligible) result.guide=await dotsGuide.claim(m.payload.windowId,true);
      return {ok:true,...result};
    }
    if (m.action.startsWith('dots-')) return { ok: true, ...await dots.dispatch(m.action, m.payload) };
    if (m.action.startsWith('tutorial-')) return { ok: true, ...await guide.dispatch(m.action, m.payload) };
    if (m.action === 'group-created-tab') { groupRequests.push(m.payload.tabId); groupURLs.push(m.payload.createdURL); return { ok: !api.failGroup }; }
    if (m.action === 'auto-group-get') return { ok: true, enabled: await groups.getEnabled() };
    if (m.action === 'auto-group-set') { await groups.setEnabled(m.payload.enabled); return { ok: true, enabled: m.payload.enabled }; }
    return { ok: true, ...await (m.action === 'stats-today' ? statistics : repo).dispatch(m.action, m.payload) };
  };
  vm.runInNewContext(source('panel.js'), { document, window, chrome: live ? api : undefined, BookmarkModel: M, BookmarkNavigation: N,
    BookmarkDiagnostics: require('../diagnostics.js'), BookmarkPanelDiagnostics: require('../panel-diagnostics.js'),
    getComputedStyle: node => ({ display: node.hidden ? 'none' : 'block', visibility: 'visible', getPropertyValue: () => '', ...node.style }),
    BookmarkPreferences: require('../preferences.js'), BookmarkLibraries: require('../libraries.js'), BookmarkStatistics: require('../statistics.js'), BookmarkOnboarding: O,
    BookmarkTutorial: require('../tutorial.js'), BookmarkDots: Dots, BookmarkDotsGuide:DG, Date: class extends Date { static now() { return now(); } }, queueMicrotask,
    setTimeout(fn, delay) { const timer = setTimeout(fn, delay); timer.unref(); return timer; }, clearTimeout, console });
  return { document, api, stored, repo, guide, dots, reports, queries, creations, groupRequests, groupURLs, closes, release: () => release(), releaseTabs: () => { delayTabs = false; releaseTabs(); }, close: () => connections.forEach(p => p.disconnect()) };
}

async function drag058(f, sourceId, target) {
  const source = f.document.querySelector(`[data-bookmark-id="${sourceId}"]`);
  const dataTransfer = { clearData() {}, setData() {} };
  await source.emit('dragstart', { dataTransfer });
  await target.emit('dragover', { dataTransfer });
  await target.emit('drop', { dataTransfer });
  await source.emit('dragend', { dataTransfer }); await flush();
}

test('0.4.27 unavailable open page and closed history retain confirmed red and category count', async t => {
  const f = panelFixture(); t.after(f.close); await flush();
  const id = M.normalizeURL(chat(1)).id;
  await f.repo.dispatch('reply-observe', { id, author: 'assistant', phase: 'complete', messageId: 'old-answer',
    userMessageId: 'old-user', userMessageIds: ['old-user'], observedAt: Date.now(), baseRevision: 0 });
  await f.document.getElementById('filter-all').click(); await flush();
  assert.equal(f.document.querySelector('.reply-marker')?.textContent, '!');
  const before = structuredClone(f.stored.sessionBookmarks);
  f.api.receiverRecords = [{ id, status: 'unavailable', checkedAt: Date.now() }];
  await f.api.storage.onChanged.emit({ sessionBookmarksReceivers: {} }, 'session'); await flush();
  assert.equal(f.document.querySelector('.reply-marker')?.textContent, '!');
  assert.equal(f.document.querySelector('.receiver-unavailable'),null);
  assert.equal(f.document.querySelector('.reply-count')?.textContent, '1');
  assert.deepEqual(f.stored.sessionBookmarks, before);
  f.api.receiverRecords = [{ id, status: 'available', confirmed: confirmation(f.stored.sessionBookmarks.bookmarks.find(b => b.id === id)), checkedAt: Date.now() }];
  await f.api.storage.onChanged.emit({ sessionBookmarksReceivers: {} }, 'session'); await flush();
  assert.equal(f.document.querySelector('.reply-marker')?.textContent, '!');
  f.api.receiverRecords = []; f.api.currentTabs = [];
  await f.api.tabs.onRemoved.emit(2); await new Promise(r => setTimeout(r, 80)); await flush();
  assert.equal(f.document.querySelector('.reply-marker')?.textContent, '!');
});

test('0.4.23 archive detail uses edited values, retains failed form and restores into selected category', async t => {
  const f = panelFixture(); t.after(f.close); await flush();
  await f.repo.dispatch('remove', { id: M.normalizeURL(chat(1)).id });
  await f.document.getElementById('filter-removed').click(); await flush();
  const entry = f.stored.sessionBookmarksRemoved.archive[0];
  await f.document.querySelector(`[data-focus-key="archive-edit:${entry.id}"]`).click();
  const get = id => f.document.getElementById(id);
  assert.equal(get('dialog-title').textContent, '编辑收藏');
  assert.equal(get('delete-button').textContent, '恢复');
  assert.equal(get('delete-button').classList.contains('restore-archive'), true);
  f.document.querySelector('[name="title"]').value = 'Restored title';
  f.document.querySelector('[name="category"]').value = 'a';
  const set = f.api.storage.local.set;
  f.api.storage.local.set = async () => { throw Error('QUOTA'); };
  await get('delete-button').click(); await flush();
  assert.equal(get('editor').open, true); assert.match(get('dialog-error').textContent, /QUOTA/);
  assert.equal(f.stored.sessionBookmarksRemoved.archive.length, 1);
  f.api.storage.local.set = set;
  await get('delete-button').click(); await flush();
  assert.equal(get('editor').open, false); assert.equal(f.stored.sessionBookmarksRemoved.archive.length, 0);
  assert.equal(f.stored.sessionBookmarksSelectedCategory, 'a');
  assert.equal(f.document.querySelector('.bookmark-title').textContent, 'Restored title');
});

test('bookmark details can switch between ChatGPT and Codex without changing the bookmark placement', async t => {
  const f = panelFixture(); t.after(f.close);
  const get = id => f.document.getElementById(id);
  const original = f.stored.sessionBookmarks.bookmarks[0];
  await f.repo.dispatch('add', { url: chat(2), title: '伙伴', categoryId: 'b' });
  await f.repo.dispatch('project-create', { name: '项目', sourceId: original.id, targetId: M.normalizeURL(chat(2)).id });
  await f.repo.dispatch('reply-observe', { id: original.id, author: 'assistant', phase: 'complete', messageId: 'old-assistant',
    userMessageId: 'old-user', userMessageIds: ['old-user'], observedAt: Date.now(), baseRevision: 0 });
  await flush(); await get('filter-all').click();
  const edit = () => f.document.querySelector('[aria-label="编辑收藏：保留"]').click();
  const save = async url => {
    const input = f.document.querySelector('[name="url"]');
    assert.equal(input.readOnly, false); input.value = url;
    await get('editor-form').emit('submit'); await flush();
  };
  const before = structuredClone(f.stored.sessionBookmarks);
  const codex = 'codex://threads/33333333-2222-3333-4444-555555555555';
  await edit(); await save('https://example.org/');
  assert.match(get('dialog-error').textContent, /仅支持/);
  assert.deepEqual(f.stored.sessionBookmarks, before);
  await save(chat(2));
  assert.match(get('dialog-error').textContent, /此链接已收藏/);
  assert.deepEqual(f.stored.sessionBookmarks, before);
  const find = () => f.stored.sessionBookmarks.bookmarks.find(b => b.title === original.title);
  const projectURL = chat(1).replace('/c/', '/g/g-test/c/');
  await save(projectURL);
  assert.equal(find().url, projectURL);
  assert.deepEqual(find().replyState, before.bookmarks.find(b => b.id === original.id).replyState);
  await edit(); await save(codex);
  const changed = find();
  assert.equal(changed.id, M.normalizeURL(codex).id); assert.equal(changed.url, codex); assert.equal(changed.kind, 'codex');
  assert.equal(changed.categoryId, original.categoryId); assert.equal(changed.createdAt, original.createdAt);
  assert.equal(changed.projectId, before.bookmarks.find(b => b.id === original.id).projectId);
  assert.equal(changed.replyState, undefined); assert.equal(f.document.querySelector('.reply-marker'), null);
  await edit(); await save(chat(3));
  assert.equal(find().url, chat(3)); assert.equal(find().kind, 'chatgpt'); assert.equal(find().projectId, changed.projectId);
  assert.equal(f.stored.sessionBookmarks.bookmarks.length, 2); assert.deepEqual(f.closes, []);
});

test('0.4.23 independent archive drag restores without dispatching active move and reveals destination', async t => {
  const f = panelFixture(); t.after(f.close); await flush();
  await f.repo.dispatch('remove', { id: M.normalizeURL(chat(1)).id });
  await f.document.getElementById('filter-removed').click(); await flush();
  const row = f.document.querySelector('.archived-bookmark'), target = f.document.querySelector('[data-category-id="a"]');
  const payloads = [], dataTransfer = { clearData() {}, setData(type, value) { payloads.push(JSON.parse(value)); } };
  await row.emit('dragstart', { dataTransfer }); assert.equal(payloads[0].kind, 'archive');
  await target.emit('dragover', { dataTransfer }); await target.emit('drop', { dataTransfer }); await row.emit('dragend', { dataTransfer }); await flush();
  assert.equal(f.stored.sessionBookmarksSelectedCategory, 'a');
  assert.equal(f.stored.sessionBookmarks.bookmarks[0].categoryId, 'a');
  assert.equal(f.stored.sessionBookmarksRemoved.archive.length, 0);
});

test('the archive restore button returns a session to its original category and project', async t => {
  const f = panelFixture(); t.after(f.close); await flush();
  const id = n => M.normalizeURL(chat(n)).id;
  await f.repo.dispatch('add', { url: chat(2), title: '伙伴', categoryId: 'b' });
  await f.repo.dispatch('project-create', { name: '原项目', sourceId: id(1), targetId: id(2) });
  const project = f.stored.sessionBookmarks.projects[0];
  await f.repo.dispatch('remove', { id: id(1) });
  assert.deepEqual(f.stored.sessionBookmarks.projects, []);
  await f.document.getElementById('filter-removed').click(); await flush();
  const entry = f.stored.sessionBookmarksRemoved.archive[0];
  await f.document.querySelector(`[data-focus-key="archive-edit:${entry.id}"]`).click();
  await f.document.getElementById('delete-button').click(); await flush();
  assert.equal(f.stored.sessionBookmarksSelectedCategory, 'b');
  assert.deepEqual(f.stored.sessionBookmarks.projects, [project]);
  assert.equal(f.document.querySelector(`[data-project-id="${project.id}"]`).querySelectorAll('.bookmark').length, 2);
  assert.deepEqual(f.stored.sessionBookmarksRemoved.archive, []);
});

test('passive unread events update the existing Dots badge and tooltip without enabling eligibility or navigating', async t => {
  const f = panelFixture({ manualPro:true });t.after(f.close);await flush();
  const get=id=>f.document.getElementById(id);
  for(const unread of [7,100,0,null,2]) {
    await f.dots.observeUnread(f.api.currentTabs[0],unread);await flush();
    assert.equal(get('dots-unread').textContent,Dots.badge(unread));
    assert.equal(get('dots-unread').hidden,unread===0||unread===null);
    assert.equal(get('open-dots').title,unread>0?`${unread}条消息未读`:'打开 Dots');
  }
  assert.equal(f.creations.length,0);
  await f.dots.dispatch('dots-pro-set',{enabled:false});await flush();
  assert.equal(await f.dots.observeUnread(f.api.currentTabs[0],9),false);
  assert.equal(get('open-dots').hidden,true);
});

test('manual Pro success retains the Dots guide while settings is open even if preference notifications are missed',async t=>{
 const f=panelFixture({dotsGuidePending:true,tutorialStatus:'existing'});t.after(f.close);await flush();
 const get=id=>f.document.getElementById(id);
 await get('settings-toggle').click();
 // Exercise the direct successful response, independent of asynchronous storage notifications.
 f.api.storage.local.set=async data=>Object.assign(f.stored,structuredClone(data));
 get('dots-pro').checked=true;await get('dots-pro').emit('change');await flush();
 assert.equal(get('dots-guide').open,false);
 assert.equal(f.stored.sessionBookmarksDotsGuide.status,'claimed');
 await get('settings-close').click();await flush();
 assert.equal(get('dots-guide').open,true);
 assert.equal(f.stored.sessionBookmarksDotsGuide.status,'shown');
 await get('dots-guide').querySelector('.tutorial-actions').querySelector('button').click();await flush();
 await get('settings-toggle').click();await get('settings-close').click();await flush();assert.equal(get('dots-guide').open,false);
});

test('fixed-clock settings deferral renews the Dots claim once and displays without a request loop',async t=>{
 let clock=1000000;
 const f=panelFixture({dotsGuidePending:true,tutorialStatus:'existing',now:()=>clock});t.after(f.close);await flush();
 const get=id=>f.document.getElementById(id);
 await get('settings-toggle').click();get('dots-pro').checked=true;await get('dots-pro').emit('change');await flush();
 assert.equal(get('dots-guide').open,false);assert.equal(f.stored.sessionBookmarksDotsGuide.status,'claimed');
 clock+=require('../dots-guide.js').CLAIM_MS-500;
 const send=f.api.runtime.sendMessage;let requests=0;
 f.api.runtime.sendMessage=async message=>{
   // Bound the broken implementation too: a fixed clock must not hang the test process.
   if(message.action==='dots-get'&&++requests>3)return {ok:true,snapshot:{eligible:true},guide:{show:false}};
   return send(message);
 };
 await get('settings-close').click();await flush();
 assert.equal(requests,1,'one renewal request is sufficient even while the clock is fixed');
 assert.equal(get('dots-guide').open,true);assert.equal(f.stored.sessionBookmarksDotsGuide.status,'shown');
 await flush();assert.equal(requests,1,'no further request is scheduled after display');
});

test('already enabled Pro waits for a handed-off main tutorial to finish before consuming the Dots tip',async t=>{
 const f=panelFixture({dotsGuidePending:true,manualPro:true});t.after(f.close);
 f.stored.sessionBookmarksOnboarding={version:3,status:'active',runId:'current-tour',windowId:1,step:1,part:0,hint:'pending',claim:null,pageTabId:1};
 await flush();const get=id=>f.document.getElementById(id);
 assert.equal(get('tutorial').open,false,'main tutorial remains transferred to its page');
 assert.equal(get('dots-guide').open,false,'handed off does not mean finished');
 assert.equal(f.stored.sessionBookmarksDotsGuide.status,'claimed');
 f.stored.sessionBookmarksOnboarding.status='skipped';
 await f.api.storage.onChanged.emit({sessionBookmarksOnboarding:{}},'local');await flush();
 assert.equal(get('dots-guide').open,true);assert.equal(f.stored.sessionBookmarksDotsGuide.status,'shown');
});

test('manual Pro replay includes the existing Dots step despite shown history and stays navigable after opt-out',async t=>{
 const f=panelFixture({manualPro:true,tutorialStatus:'existing'});t.after(f.close);await flush();const get=id=>f.document.getElementById(id);
 const shown=structuredClone(f.stored.sessionBookmarksDotsGuide);
 await get('settings-toggle').click();await get('tutorial-button').click();await flush();
 assert.equal(get('tutorial-progress').textContent,'1 / 10');assert.equal(f.stored.sessionBookmarksOnboarding.includeDots,true);
 for(let i=0;i<4;i++){await get('tutorial-next').click();await flush();}
 assert.equal(get('tutorial').dataset.step,'dots');assert.equal(get('tutorial-progress').textContent,'4 / 10');
 assert.equal(get('dots-guide').open,false);assert.deepEqual(f.stored.sessionBookmarksDotsGuide,shown);
 f.stored.sessionBookmarksManualPro=false;await f.api.storage.onChanged.emit({sessionBookmarksManualPro:{newValue:false}},'local');await flush();
 assert.equal(get('add-dots').hidden,true);assert.equal(get('tutorial-next').disabled,false);
 await get('tutorial-next').click();await flush();assert.equal(get('tutorial').dataset.step,'organize');
 await get('tutorial-previous').click();await flush();assert.equal(get('tutorial').dataset.step,'dots');
 await get('tutorial-skip').click();await flush();assert.equal(get('tutorial').open,false);assert.equal(get('dots-guide').open,false);
 assert.equal(f.stored.sessionBookmarksManualPro,false);assert.deepEqual(f.stored.sessionBookmarksDotsGuide,shown);
});
test('row drops move sessions across categories and project members can join another project', async t => {
  const f = panelFixture(); t.after(f.close); await flush();
  for (let n = 2; n <= 30; n++) await f.repo.dispatch('add', { url: chat(n), title: `会话${n}`, categoryId: n === 2 ? 'a' : 'b' });
  await flush();
  await f.document.getElementById('filter-all').click();
  const id = n => M.normalizeURL(chat(n)).id;
  const row = n => f.document.querySelector(`[data-bookmark-id="${id(n)}"]`);
  let writes = 0; const set = f.api.storage.local.set;
  f.api.storage.local.set = async data => { if (data.sessionBookmarks) writes++; return set(data); };
  const get = id => f.document.getElementById(id);
  const saved = n => f.stored.sessionBookmarks.bookmarks.find(b => b.id === id(n));
  await drag058(f, id(1), row(2));
  assert.equal(get('editor').open, true);
  assert.equal(writes, 0);
  f.document.querySelector('[name="project-name"]').value = 'P';
  await get('editor-form').emit('submit'); await flush();
  assert.equal(saved(1).categoryId, 'a'); assert.equal(saved(1).projectId, saved(2).projectId);
  assert.equal(writes, 1);
  await drag058(f, id(1), row(2)); assert.equal(writes, 1);
  await f.repo.dispatch('project-create', { name: 'Q', sourceId: id(4), targetId: id(5) });
  await flush();
  await drag058(f, id(1), row(4));
  assert.equal(get('editor').open, false);
  assert.equal(saved(1).categoryId, 'b'); assert.equal(saved(1).projectId, saved(4).projectId);
  assert.equal(saved(2).projectId, null);
  assert.equal(f.stored.sessionBookmarks.projects.length, 1);
  const project = f.document.querySelector(`[data-project-id="${saved(4).projectId}"]`);
  await drag058(f, id(2), project);
  assert.equal(saved(2).categoryId, 'b'); assert.equal(saved(2).projectId, saved(4).projectId);
  assert.equal(get('status').textContent, '');
});

test('the single manual Pro checkbox defaults off, persists both choices, and legacy invalidation never changes eligibility',async t=>{
 const f=panelFixture();t.after(f.close);await flush();const get=id=>f.document.getElementById(id),p=get('dots-pro');
 assert.match(source('panel.html'),/<span>此账户是pro计划<\/span><input id="dots-pro"/);
 assert.equal(p.checked,false);assert.equal(get('open-dots').hidden,true);
 for(const enabled of [true,false]){
  p.checked=enabled;await p.emit('change');await flush();
  assert.equal(f.stored.sessionBookmarksManualPro,enabled);assert.equal(get('open-dots').hidden,!enabled);
  await f.api.runtime.onMessage.emit({channel:Dots.CHANNEL,action:'invalidate',windowId:1});await flush();
  assert.equal(get('open-dots').hidden,!enabled);
  assert.equal((await Dots.createService({browser:f.api,repository:f.repo}).refresh()).eligible,enabled);
 }
 assert.deepEqual(f.creations,[]);
});

test('058 keyboard editor retains title/category changes while leaving a project', async t => {
  const f = panelFixture(); t.after(f.close); await flush();
  await f.repo.dispatch('add', { url: chat(2), title: '伙伴', categoryId: 'b' });
  await f.repo.dispatch('project-create', { name: 'P', sourceId: M.normalizeURL(chat(1)).id, targetId: M.normalizeURL(chat(2)).id });
  await flush(); await f.document.getElementById('filter-all').click();
  await f.document.querySelector('[aria-label="编辑收藏：保留"]').click();
  f.document.querySelector('[name=title]').value = '修改后';
  const action = f.document.getElementById('bookmark-project-action'); action.focus(); await action.click();
  await f.document.getElementById('editor-form').emit('submit'); await flush();
  assert.equal(f.stored.sessionBookmarks.projects.length, 0);
  assert.equal(f.stored.sessionBookmarks.bookmarks.find(b => b.title === '修改后').categoryId, 'b');
});

test('058 tooltip dynamic copy, blank suppression and names', async t => {
  const f = panelFixture({ manualPro: true, dotsObservation: { account: { plan: 'pro' }, dots: { identity: 'builtin:orbit', url: 'https://chatgpt.com/dots/home', unread: 100 } } });
  t.after(f.close); await flush(); const get = id => f.document.getElementById(id);
  assert.equal(get('add-dots').title, ''); assert.equal(get('add-dots').getAttribute('aria-label'), '添加 Dots');
  assert.equal(get('open-dots').title, '打开 Dots'); assert.equal(get('dots-unread').textContent, '');
  for (const unread of [0, null, 1, 100, 1234]) {
    f.api.dotsObservation.dots.unread = unread;
    await f.api.runtime.onMessage.emit({ channel: Dots.CHANNEL, action: 'invalidate', windowId: 1 }); await flush();
    assert.equal(get('open-dots').title, '打开 Dots');
  }
  await get('filter-all').click();
  const id = f.stored.sessionBookmarks.bookmarks[0].id;
  for (const [author, phase, expected] of [['assistant', 'complete', '待你回复'], ['tool', 'awaiting_permission', '等待权限确认'], ['assistant', 'generating', '工作中'], ['assistant', 'unknown', ''], ['user', 'complete', ''], ['user', 'generating', '']]) {
    f.stored.sessionBookmarks.bookmarks[0].replyState = { author, phase, observedAt: 1, revision: 1 };
    f.api.permissionViews=phase==='awaiting_permission'?[{id,key:M.permissionViewKey(f.stored.sessionBookmarks.bookmarks[0]),status:'present'}]:[];
    await f.api.storage.onChanged.emit({sessionBookmarks:{}}, 'local'); await flush();
    assert.equal(f.document.querySelector('.bookmark-link').title, expected, `${author}/${phase}`);
    const marker = f.document.querySelector('.reply-marker');
    if (marker) { assert.equal(marker.title, ''); assert.ok(marker.getAttribute('aria-label')); }
    assert.equal(f.document.querySelector('[data-focus-key="category:b"]').title, `${expected === '待你回复' ? 1 : 0} 个会话待你回复`);
  }
  assert.equal(f.document.querySelector(`[data-focus-key="edit:${id}"]`).title, '编辑：保留');
  assert.equal(f.document.querySelector(`[data-focus-key="close:${id}"]`).title, '关闭标签页');
  await get('add-dots').click(); assert.equal(get('dialog-title').title, '');
});

test('058 tooltips 02-06 11-12 18-22 have exact text and preserve blank attributes', async t => {
  const f = panelFixture({tutorialStatus: 'pending'}); t.after(f.close); await flush(); const get = id => f.document.getElementById(id);
  for (const [id, expected] of [['settings-toggle','设置'],['new-category','新建类别'],['new-chat','新建会话'],['add-current','收藏当前对话'],['tutorial-close','关闭教程']]) {
    assert.equal(get(id).getAttribute('title') ?? get(id).title, expected, id);
  }
  await get('tutorial-close').click(); await get('filter-all').click();
  assert.equal(f.document.querySelector('[data-focus-key="category-edit:b"]').title, '编辑类别：乙');
  await f.repo.dispatch('quick-add', {url:chat(3), title:'示例2', categoryId:'b'}); await flush();
  const [first, second] = f.stored.sessionBookmarks.bookmarks;
  await f.repo.dispatch('project-create', {name:'真实项目', sourceId:first.id, targetId:second.id}); await flush();
  assert.equal(f.document.querySelector('.project-name').title, '');
  const project = f.stored.sessionBookmarks.projects[0];
  assert.equal(f.document.querySelector(`[data-focus-key="project-edit:${project.id}"]`).title, '编辑项目：真实项目');
  await f.document.querySelector(`[data-focus-key="edit:${first.id}"]`).click();
  assert.equal(get('inline-category-toggle').title, '新建类别');
  await get('cancel-button').click();
  const b = f.stored.sessionBookmarks.bookmarks.find(b=>b.id===first.id);
  b.replyState = {author:'assistant', phase:'complete', revision:1, observedAt:1};
  await f.api.storage.onChanged.emit({sessionBookmarks:{}},'local'); await flush();
  assert.equal(f.document.querySelector('.reply-count').title,'1 个会话待你回复');
});

test('054 Dots pending message stays clickable, times out, and late replies cannot unlock another operation', { timeout: 8000 }, async t => {
  const f = panelFixture({ manualPro: true, dotsObservation: { account: { plan: 'pro' } } }); t.after(f.close); await flush();
  const button = f.document.getElementById('open-dots'), send = f.api.runtime.sendMessage;
  const pending = []; let calls = 0;
  f.api.runtime.sendMessage = message => message.action !== 'dots-open' ? send(message) :
    new Promise(resolve => { calls++; pending.push(resolve); });
  const first = button.click(); await flush();
  assert.equal(button.disabled, false); assert.equal(button.hidden, false);
  await button.click(); assert.equal(calls, 1);
  await first; assert.match(f.document.getElementById('status').textContent, /超时/);
  const second = button.click(); await flush(); assert.equal(calls, 2);
  pending[0]({ ok: true, opened: true }); await flush();
  await button.click(); assert.equal(calls, 2); assert.equal(button.disabled, false);
  pending[1]({ ok: true, opened: true }); await second;
  const third = button.click(); await flush(); assert.equal(calls, 3);
  pending[2]({ ok: true, opened: true }); await third;
  assert.equal(f.document.getElementById('open-dots'), button);
});

test('Dots repairs an explicitly rejected panel registration and opens exactly once',async t=>{
 const f=panelFixture({manualPro:true});t.after(f.close);await flush();
 let connections=0,opens=0;const send=f.api.runtime.sendMessage;
 f.api.runtime.connect=()=>{
  connections++;const port={onMessage:event(),onDisconnect:event(),disconnect(){void this.onDisconnect.emit();},
   postMessage(m){queueMicrotask(()=>port.onMessage.emit({channel:'session-bookmarks-panel',action:'ready',windowId:m.windowId}));}};
  return port;
 };
 f.api.runtime.sendMessage=m=>m.action==='dots-open'&&++opens===1?Promise.resolve({ok:false,code:'panel-not-registered'}):send(m);
 await f.document.getElementById('open-dots').click();await flush();
 assert.equal(connections,1);assert.equal(opens,2);assert.equal(f.creations.length,1);
 assert.equal(f.creations[0].url,'https://chatgpt.com/dots/home');assert.equal(f.document.getElementById('status').textContent,'');
});

test('Dots does not replay a request with an absent response',async t=>{
 const f=panelFixture({manualPro:true});t.after(f.close);await flush();
 const send=f.api.runtime.sendMessage;let opens=0;
 f.api.runtime.sendMessage=m=>{if(m.action!=='dots-open')return send(m);opens++;return Promise.resolve(undefined);};
 await f.document.getElementById('open-dots').click();assert.equal(opens,1);assert.equal(f.creations.length,0);
 assert.match(f.document.getElementById('status').textContent,/操作失败/);
});

test('046 unchanged storage/tab/Dots events perform no toolbar writes or list rebuilds', async () => {
  const f = panelFixture({ manualPro: true, dotsObservation: { account: { plan: 'pro' }, dots: { identity: 'builtin:orbit', url: 'https://chatgpt.com/dots/home', unread: 3 } } });
  await flush(); const get = id => f.document.getElementById(id);
  const nodes = ['add-current', 'add-dots', 'open-dots', 'add-dots-label', 'dots-unread', 'category-list', 'bookmark-list'].map(get);
  const writes = [];
  for (const node of nodes) {
    for (const method of ['replaceChildren', 'setAttribute', 'removeAttribute']) {
      const original = node[method]; node[method] = function (...args) { writes.push([node.id, method]); return original.apply(this, args); };
    }
    for (const property of ['hidden', 'disabled', 'title']) {
      let value = node[property]; Object.defineProperty(node, property, { configurable: true, get: () => value,
        set(next) { writes.push([node.id, property]); value = next; } });
    }
  }
  let storageWrites = 0; const set = f.api.storage.local.set;
  f.api.storage.local.set = async data => { storageWrites++; return set(data); };
  for (let i = 0; i < 3; i++) {
    await f.api.storage.onChanged.emit({ sessionBookmarks: { oldValue: f.stored.sessionBookmarks, newValue: f.stored.sessionBookmarks } }, 'local');
    await f.api.tabs.onUpdated.emit(1, {}, f.api.currentTabs[0]);
    await f.api.runtime.onMessage.emit({ channel: Dots.CHANNEL, action: 'invalidate', windowId: 1 });
    await new Promise(resolve => setTimeout(resolve, 70)); await flush();
  }
  assert.deepEqual(writes, []); assert.equal(storageWrites, 0);
  assert.ok(nodes.every(node => get(node.id) === node));
  f.api.dotsObservation.dots.unread = 4;
  await f.api.runtime.onMessage.emit({ channel: Dots.CHANNEL, action: 'invalidate', windowId: 1 }); await flush();
  assert.equal(get('dots-unread').textContent, '');
  assert.ok(writes.every(([id]) => ['dots-unread', 'open-dots'].includes(id)));
  f.close();
});

test('046 fixed Dots entry survives pending navigation and uses its own window for active highlight', async () => {
  const f = panelFixture({ manualPro: true, dotsObservation: { account: { plan: 'pro' } } }); await flush();
  const get = id => f.document.getElementById(id), entry = get('open-dots'), add = get('add-dots');
  f.api.currentTabs[0].pendingUrl = 'https://chatgpt.com/dots/home'; f.api.currentTabs[0].status = 'loading';
  await f.api.tabs.onUpdated.emit(1, { status: 'loading' }, f.api.currentTabs[0]);
  await new Promise(resolve => setTimeout(resolve, 70)); await flush();
  assert.equal(entry.hidden, false); assert.equal(add.hidden, false);
  delete f.api.currentTabs[0].pendingUrl; f.api.currentTabs[0].url = 'https://chatgpt.com/dots/home'; f.api.currentTabs[0].status = 'complete';
  f.api.dotsObservation = { contextVersion: 'dots-page:0', account: null,
    dots: { identity: 'builtin:orbit', url: 'https://chatgpt.com/dots/home', unread: null } };
  await f.api.tabs.onUpdated.emit(1, { status: 'complete' }, f.api.currentTabs[0]);
  await new Promise(resolve => setTimeout(resolve, 70)); await flush();
  assert.equal(entry.hidden, false); assert.equal(add.hidden, false);
  assert.equal(entry.classList.contains('tab-open'), true); assert.equal(entry.classList.contains('tab-active'), true);
  f.api.currentTabs[0].active = false;
  f.api.currentTabs.push({ id: 9, windowId: 1, active: true, url: chat(2) });
  f.api.currentTabs[1].url = 'https://chatgpt.com/dots/home'; // Other window remains active on Dots.
  await f.api.tabs.onActivated.emit({ tabId: 9, windowId: 1 });
  await new Promise(resolve => setTimeout(resolve, 70)); await flush();
  assert.equal(entry.hidden, false); assert.equal(entry.classList.contains('tab-open'), true);
  assert.equal(entry.classList.contains('tab-active'), false); assert.equal(entry.getAttribute('aria-current'), null);
  f.api.dotsObservation = { loggedOut: true };
  await f.api.runtime.onMessage.emit({ channel: Dots.CHANNEL, action: 'invalidate', windowId: 1 }); await flush();
  assert.equal(entry.hidden, false); f.close();
});


test('Dots 添加复用名称/类别/内联创建，重复目标各自保存；无已打开页时正常移除且条目无回复标记', async () => {
  const observation = { account: { id: 'fixture-account', workspaceId: 'fixture-space', plan: 'pro' },
    dots: { identity: 'builtin:orbit', url: 'https://chatgpt.com/dots/home', name: 'kitten', unread: 3 } };
  const f = panelFixture({ manualPro: true, dotsObservation: observation }); await flush(); const get = id => f.document.getElementById(id);
  for (const title of ['跟进甲', '跟进乙']) {
    await get('add-dots').click();
    assert.equal(f.document.querySelector('[name=url]'), null);
    f.document.querySelector('[name=title]').value = title;
    assert.ok(get('dialog-fields').querySelector('.category-select'));
    f.document.querySelector('[name=category]').value = 'b';
    await get('editor-form').emit('submit'); await flush(); assert.equal(get('editor').open, false);
  }
  const entries = f.stored.sessionBookmarks.bookmarks.filter(b => b.kind === 'dots');
  assert.equal(entries.length, 2); assert.notEqual(entries[0].id, entries[1].id);
  assert.ok(entries.every(b => b.categoryId === 'b')); await get('filter-all').click();
  const row = f.document.querySelector(`[data-bookmark-id="${entries[0].id}"]`);
  assert.equal(row.querySelector('.bookmark-meta').textContent, 'Dots 正在跟进 · 乙');
  assert.equal(row.querySelector('.bookmark-link').tagName, 'button');
  assert.equal(row.querySelector('.reply-marker'), null); assert.equal(row.querySelector('.close-tab').disabled, true);
  assert.equal(get('dots-unread').textContent, '');
  await row.querySelector('.icon-button').click(); assert.equal(f.document.querySelector('[name=url]'), null);
  f.document.querySelector('[name=title]').value = '跟进改名'; await get('editor-form').emit('submit'); await flush();
  await f.document.querySelector('[aria-label="编辑收藏：跟进改名"]').click(); await get('delete-button').click(); await flush();
  assert.equal(f.stored.sessionBookmarks.bookmarks.filter(b => b.kind === 'dots').length, 1);
  assert.deepEqual(f.closes, []); assert.equal(get('editor').open, false); f.close();
});

test('Dots 同 URL 别名共享打开/当前状态，X 只关一个页，移除只删选中 ID 并再关至多一个', async () => {
  const observation = { contextVersion: 'fixture:0', account: { id: 'fixture-account', workspaceId: 'fixture-space', plan: 'pro' },
    dots: { identity: 'builtin:orbit', url: 'https://chatgpt.com/dots/home', name: 'Dots', unread: 3 } };
  const f = panelFixture({ manualPro: true, dotsObservation: observation }); await flush(); const get = id => f.document.getElementById(id);
  for (const title of ['别名一', '别名二']) {
    await get('add-dots').click(); f.document.querySelector('[name=title]').value = title;
    await get('editor-form').emit('submit'); await flush();
  }
  const entries = f.stored.sessionBookmarks.bookmarks.filter(b => b.kind === 'dots');
  f.api.currentTabs.forEach(tab => { tab.active = false; });
  f.api.currentTabs.push({ id: 30, windowId: 1, active: true, index: 0, url: observation.dots.url },
    { id: 31, windowId: 1, active: false, index: 1, url: observation.dots.url });
  f.api.windows.getLastFocused = async () => ({ id: 1 });
  await f.api.tabs.onUpdated.emit(); await new Promise(resolve => setTimeout(resolve, 70)); await get('filter-all').click();
  const rows = entries.map(entry => f.document.querySelector(`[data-bookmark-id="${entry.id}"]`));
  assert.ok(rows.every(row => row.classList.contains('tab-open') && row.classList.contains('tab-active')));
  assert.ok(rows.every(row => !row.querySelector('.reply-marker')));
  f.api.currentTabs.find(tab => tab.id === 30).active = false;
  f.api.currentTabs[0].active = true;
  Object.assign(f.api.currentTabs[1], { active: true, url: observation.dots.url });
  f.api.windows.getLastFocused = async () => ({ id: 2 });
  await f.api.tabs.onActivated.emit({ tabId: 1, windowId: 1 }); await new Promise(resolve => setTimeout(resolve, 70));
  assert.ok(rows.every(row => row.classList.contains('tab-open') && !row.classList.contains('tab-active')));
  assert.equal(get('open-dots').hidden, false); assert.equal(get('open-dots').classList.contains('tab-active'), false);
  await rows[0].querySelector('.close-tab').click(); await flush();
  assert.deepEqual(f.closes.map(c => c.id), [30]); assert.equal(f.stored.sessionBookmarks.bookmarks.filter(b => b.kind === 'dots').length, 2);
  await f.document.querySelector(`[aria-label="编辑收藏：${entries[0].title}"]`).click();
  await get('delete-button').click(); await flush();
  assert.deepEqual(f.closes.map(c => c.id), [30, 31]); assert.equal(get('editor').open, false);
  assert.equal(f.stored.sessionBookmarks.bookmarks.filter(b => b.kind === 'dots').length, 1);
  assert.ok(f.stored.sessionBookmarks.bookmarks.some(b => b.id === entries[1].id)); f.close();
});

test('Dots 移除先保存；写入失败不关页，关闭失败仍移除且保留错误', async () => {
  const f = panelFixture({ manualPro: true, dotsObservation: { account: { id: 'fixture-account', workspaceId: 'fixture-space', plan: 'pro' }, dots: { identity: 'builtin:orbit', url: 'https://chatgpt.com/dots/home', name: 'Dots', unread: null } } });
  await flush(); const get = id => f.document.getElementById(id);
  await get('add-dots').click(); f.document.querySelector('[name=title]').value = '待移除';
  await get('editor-form').emit('submit'); await flush(); await get('filter-all').click();
  const entry = f.stored.sessionBookmarks.bookmarks.find(b => b.kind === 'dots');
  f.api.currentTabs.push({ id: 30, windowId: 1, url: entry.url });
  await f.document.querySelector('[aria-label="编辑收藏：待移除"]').click();
  const set = f.api.storage.local.set; f.api.storage.local.set = async () => { throw Error('quota'); };
  await get('delete-button').click(); await flush(); assert.equal(get('editor').open, true); assert.deepEqual(f.closes, []);
  f.api.storage.local.set = set; f.api.failClose = true; await get('delete-button').click(); await flush();
  assert.equal(get('editor').open, false); assert.equal(f.stored.sessionBookmarks.bookmarks.some(b => b.id === entry.id), false);
  assert.match(get('status').textContent, /收藏已移除，但关闭标签页失败/);
  await f.api.storage.onChanged.emit({ sessionBookmarks: {} }, 'local'); await flush(); assert.match(get('status').textContent, /关闭标签页失败/); f.close();
});


test('新建会话按钮仅开所属窗口首页并请求分组，忙碌禁用、失败可重试且元数据不变', async () => {
  const f = panelFixture(); await flush(); const button = f.document.getElementById('new-chat');
  assert.equal(button.getAttribute('aria-label'), '新建会话'); assert.equal(button.getAttribute('title'), '新建会话');
  assert.equal(button.parentElement.className, 'list-heading'); assert.equal(button.disabled, false);
  assert.equal(button.parentElement.children[0].id, 'list-title'); assert.equal(button.parentElement.children[1].id, 'list-count');
  const before = structuredClone(f.stored), create = f.api.tabs.create; let release;
  f.api.tabs.create = async options => { await new Promise(resolve => { release = resolve; }); return create(options); };
  const first = button.click(); await flush(); assert.equal(button.disabled, true);
  await button.click(); release(); await first;
  assert.deepEqual(f.creations, [{ url: 'https://chatgpt.com/', active: true, windowId: 1 }]);
  assert.deepEqual(f.groupRequests, [101]); assert.equal(button.disabled, false);
  assert.deepEqual(f.groupURLs, ['https://chatgpt.com/']);
  f.api.tabs.create = async () => { throw Error('测试创建失败'); };
  await button.click(); assert.match(f.document.getElementById('status').textContent, /新建会话失败.*测试创建失败/);
  assert.equal(button.disabled, false); assert.equal(f.creations.length, 1);
  f.api.tabs.create = create; f.api.failGroup = true;
  await button.click(); assert.equal(f.document.getElementById('status').textContent, '');
  assert.equal(f.document.getElementById('status').classList.contains('error'), false);
  assert.equal(f.creations.length, 2); assert.equal(button.disabled, false);
  f.api.failGroup = false; await button.click();
  assert.equal(f.creations.length, 3); assert.deepEqual(f.groupRequests, [101, 102, 103]);
  assert.equal(f.document.getElementById('status').textContent, ''); assert.deepEqual(f.stored, before);
  const preview = panelFixture({ live: false }); await flush();
  assert.equal(preview.document.getElementById('new-chat').disabled, true); f.close();
});

test('打开收藏分组失败不显示提示且不补偿开页，真实创建或激活失败仍显示错误', async () => {
  const f = panelFixture(); await flush(); await f.document.getElementById('filter-all').click();
  const before = structuredClone(f.stored), link = f.document.querySelector('.bookmark-link'), status = f.document.getElementById('status');
  f.api.currentTabs = []; f.api.failGroup = true;
  await link.click();
  assert.equal(f.creations.length, 1); assert.deepEqual(f.groupURLs, [chat(1)]);
  assert.equal(status.textContent, ''); assert.equal(status.classList.contains('error'), false);
  f.api.tabs.create = async () => { throw Error('收藏页创建失败'); };
  await link.click(); assert.equal(status.textContent, '打开会话失败：收藏页创建失败');
  f.api.currentTabs = [{ id: 50, windowId: 1, url: chat(1) }];
  f.api.tabs.update = async () => { throw Error('收藏页激活失败'); };
  await link.click(); assert.equal(status.textContent, '打开会话失败：收藏页激活失败');
  assert.equal(f.creations.length, 1); assert.equal(f.groupRequests.length, 1);
  const {sessionBookmarksOpenTrace,...unchanged}=f.stored;assert.deepEqual(unchanged,before);
  assert.deepEqual(sessionBookmarksOpenTrace.map(e=>e.stage),['received','failed','received','failed','received','failed']);
  assert.ok(sessionBookmarksOpenTrace.filter(e=>e.stage==='failed').every(e=>e.reason==='open-failed'));f.close();
});

test('首次展开等待标签快照后才绘制收藏，提前到达的存储事件也不显示错误顺序', async () => {
  const f=panelFixture({delaySelection:true,delayTabs:true});await flush();
  f.stored.sessionBookmarksSelectedCategory='all';f.release();
  await f.api.storage.onChanged.emit({sessionBookmarks:{}},'local');await flush();
  assert.equal(f.document.getElementById('bookmark-list').children.length,0);
  f.releaseTabs();await flush();
  assert.equal(f.document.getElementById('bookmark-list').children.length,1);
  assert.equal(f.document.querySelector('.bookmark').classList.contains('tab-open'),true);
});
test('侧栏等待初始类别读取，即使存储事件先到；表单默认类别可手动改变', async () => {
  const f = panelFixture({ delaySelection: true }); await flush();
  await f.api.storage.onChanged.emit({ sessionBookmarks: {} }, 'local'); await flush();
  assert.equal(f.document.getElementById('add-current').disabled, true);
  f.release(); await flush();
  assert.equal(f.document.getElementById('add-current').disabled, false);
  await f.document.getElementById('add-current').click(); await flush();
  assert.equal(f.document.querySelector('[name=category]').value, 'a');
  assert.equal(f.reports.at(-1).categoryId, 'a');
  f.document.querySelector('[name=category]').value = 'b';
  await f.document.getElementById('editor-form').emit('submit'); await flush();
  assert.equal(f.stored.sessionBookmarks.bookmarks.find(b => b.url === chat(2)).categoryId, 'b');
  assert.equal(f.document.getElementById('add-current').title, '此页面已收藏');
});
test('侧栏按钮跟随所属窗口标签、SPA 更新、存储删除新增，重复点击零更改', async () => {
  const f = panelFixture(); await flush(); const button = f.document.getElementById('add-current');
  assert.equal(button.getAttribute('aria-disabled'), 'false'); // Other focused window has a saved conversation.
  f.api.currentTabs[0].url = chat(1); await f.api.tabs.onActivated.emit(); await new Promise(r => setTimeout(r, 70)); await flush();
  assert.equal(button.title, '此页面已收藏'); assert.equal(button.disabled, false);
  assert.equal(button.getAttribute('aria-disabled'), 'true');
  const before = structuredClone(f.stored); await button.click(); assert.deepEqual(f.stored, before);
  assert.equal(f.document.getElementById('editor').open, false);
  await f.repo.dispatch('remove', { id: M.normalizeURL(chat(1)).id }); await flush();
  assert.equal(button.getAttribute('aria-disabled'), 'false');
  await f.repo.dispatch('quick-add', { url: chat(1), title: '外部新增' }); await flush();
  assert.equal(button.title, '此页面已收藏');
  f.api.currentTabs[0].url = chat(3); await f.api.tabs.onUpdated.emit(); await new Promise(r => setTimeout(r, 70)); await flush();
  assert.equal(button.getAttribute('aria-disabled'), 'false');
  f.api.failQuery = true; await f.api.tabs.onUpdated.emit(); await new Promise(r => setTimeout(r, 70)); await flush();
  assert.equal(button.disabled, false); assert.equal(button.getAttribute('aria-disabled'), 'false');
  assert.ok(f.queries.filter(q => q.active).every(q => q.windowId === 1));
});
for (const selection of ['all', 'unfiled', 'deleted']) test(`侧栏 ${selection} 默认未分类`, async () => {
  const f = panelFixture({ delaySelection: true }); await flush(); f.stored.sessionBookmarksSelectedCategory = selection; f.release(); await flush();
  await f.document.getElementById('add-current').click();
  assert.equal(f.document.querySelector('[name=category]').value, '');
});
test('content 实际脚本的 aria-disabled、精确 tooltip、只读重复点击与 SPA 路由', async () => {
  const { document } = dom(); const events = {}; const storage = event(); const calls = []; let saved = false, fail = '';
  const listen = (name, fn) => { const previous = events[name]; events[name] = () => { previous?.(); fn(); }; };
  const window = { addEventListener: listen, navigation: { addEventListener: listen } }; window.top = window;
  const location = { href: chat(1) };
  const chrome = { runtime: { id: 'test', async sendMessage(m) { calls.push(m); if (m.action === fail) throw Error('fixture'); if (m.action === 'quick-add') saved = true; return { ok: true, bookmarked: saved }; } }, storage: { onChanged: storage } };
  const context = vm.createContext({ window, document, location, chrome, BookmarkModel: M, queueMicrotask, setTimeout, clearTimeout, URL, crypto,
    getComputedStyle: node => ({ visibility: 'visible', display: 'block', ...node.style }), MutationObserver: class { observe() {} } });
  for (const file of ['chatgpt-dom.js', 'statistics.js', 'onboarding.js', 'quick-button.js', 'quick-guide.js', 'content.js']) vm.runInContext(source(file), context);
  await flush(); const button = document.getElementById('session-bookmarks-quick').shadowRoot.querySelector('button');
  await button.click(); await flush();
  assert.equal(button.title, '此页面已收藏'); assert.equal(button.getAttribute('aria-label'), '此页面已收藏');
  assert.equal(button.getAttribute('aria-disabled'), 'true'); assert.equal(button.disabled, false);
  const count = calls.length; await button.click(); assert.equal(calls.length, count);
  saved = false; location.href = chat(2); events.currententrychange(); await flush();
  assert.equal(button.getAttribute('aria-disabled'), 'false'); assert.equal(button.title, '收藏当前对话');
  saved = true; await storage.emit({ sessionBookmarks: {} }, 'local'); await flush(); assert.equal(button.title, '此页面已收藏');
  fail = 'quick-check'; location.href = chat(3); events.currententrychange(); await flush(); assert.equal(button.title, '无法检查收藏：fixture');
  fail = 'quick-add'; saved = false; location.href = chat(4); events.currententrychange(); await flush(); await button.click(); await flush(); assert.equal(button.title, '收藏失败：fixture');
  location.href = 'https://chatgpt.com/'; events.currententrychange(); await flush(); assert.equal(button.hidden, true);
});

test('收藏只需一次移除点击，项目自动解散并刷新待回复计数；失败后保留表单重试', async () => {
  const f = panelFixture(); await flush();
  f.api.currentTabs.push({ id: 3, windowId: 1, index: 0, url: chat(1).replace('/c/', '/g/g-example/c/').replace('abcd', 'ABCD') + '?source=test' },
    { id: 4, windowId: 1, index: 1, url: chat(1) });
  await f.repo.dispatch('quick-add', { url: chat(3), title: '另一条', categoryId: 'b' });
  const [second, first] = f.stored.sessionBookmarks.bookmarks;
  await f.document.getElementById('filter-all').click();
  const beforeEdit = structuredClone(f.stored.sessionBookmarks);
  await f.document.querySelector('[aria-label="编辑收藏：保留"]').click();
  assert.equal(f.document.getElementById('bookmark-project-action'), null);
  assert.equal(f.document.querySelector('[name=project-target]'), null);
  assert.doesNotMatch(f.document.getElementById('dialog-fields').textContent, /新建项目/);
  assert.deepEqual(f.stored.sessionBookmarks, beforeEdit);
  await f.document.getElementById('cancel-button').click();
  await f.repo.dispatch('project-create', { name: '项目', sourceId: first.id, targetId: second.id });
  await f.repo.dispatch('reply-observe', { id: first.id, author: 'assistant', phase: 'complete', messageId: 'a1', userMessageId: 'u1',
    userMessageIds: ['u1'], observedAt: Date.now(), baseRevision: 0 });
  await flush(); await f.document.getElementById('filter-all').click();
  assert.equal(f.document.querySelector('.reply-count').textContent, '1');
  await f.document.querySelector('[aria-label="编辑收藏：保留"]').click();
  assert.equal(f.document.getElementById('bookmark-project-action').textContent, '移出项目');
  const input = f.document.querySelector('[name=title]'); input.value = '未保存输入';
  const set = f.api.storage.local.set; let calls = 0;
  f.api.storage.local.set = async value => { if (++calls === 1) throw Error('测试存储失败'); return set(value); };
  await f.document.getElementById('delete-button').click(); await flush();
  assert.equal(f.stored.sessionBookmarks.bookmarks.length, 2);
  assert.equal(f.document.getElementById('editor').open, true);
  assert.equal(f.document.getElementById('dialog-title').textContent, '编辑收藏');
  assert.equal(f.document.getElementById('dialog-error').textContent, '测试存储失败');
  assert.equal(f.document.querySelector('[name=title]'), input); assert.equal(input.value, '未保存输入');
  assert.equal(f.document.getElementById('delete-button').disabled, false);
  assert.deepEqual(f.closes, []);
  await f.document.getElementById('delete-button').click(); await flush();
  assert.equal(f.stored.sessionBookmarks.bookmarks.length, 1); assert.equal(f.stored.sessionBookmarks.projects.length, 0);
  assert.equal(f.stored.sessionBookmarks.bookmarks[0].projectId, null);
  assert.equal(f.document.getElementById('editor').open, false);
  assert.equal(f.document.querySelectorAll('.bookmark').length, 1); assert.equal(f.document.querySelectorAll('.reply-count').length, 0);
  assert.equal(f.document.getElementById('status').textContent, '');
  assert.equal(f.closes.length, 1); assert.equal(f.closes[0].id, 3);
  assert.deepEqual(f.closes[0].bookmarks.map(b => b.id), [second.id]); // Storage finished before any tab close.
  assert.ok(f.api.currentTabs.some(tab => tab.id === 2)); assert.ok(f.api.currentTabs.some(tab => tab.id === 4));
});

test('移除遇到关闭失败仍结束表单且错误跨刷新保留；无对应页与 Codex 正常完成', async () => {
  for (const scenario of ['failure', 'missing', 'codex']) {
    const f = panelFixture(); await flush();
    let title = '保留';
    if (scenario === 'failure') f.api.failClose = true;
    if (scenario === 'missing') f.api.currentTabs = [];
    if (scenario === 'codex') {
      title = '桌面会话';
      await f.repo.dispatch('add', { title, url: 'codex://threads/aaaaaaaa-abcd-4000-8000-123456789abc' });
    }
    await flush(); await f.document.getElementById('filter-all').click();
    await f.document.querySelector(`[aria-label="编辑收藏：${title}"]`).click();
    await f.document.getElementById('delete-button').click(); await flush();
    assert.equal(f.stored.sessionBookmarks.bookmarks.some(b => b.title === title), false);
    assert.equal(f.stored.sessionBookmarksRemoved.archive.length, 1);
    assert.equal(f.stored.sessionBookmarksRemoved.archive[0].title, title);
    assert.equal(f.document.getElementById('editor').open, false);
    assert.equal(f.closes.length, scenario === 'failure' ? 1 : 0);
    await f.api.storage.onChanged.emit({ sessionBookmarks: {} }, 'local'); await flush();
    const status = f.document.getElementById('status');
    assert.equal(status.textContent, scenario === 'failure' ? '收藏已移除，但关闭标签页失败：测试关闭失败' : '');
    assert.equal(status.classList.contains('error'), scenario === 'failure');
    if (scenario === 'failure') assert.ok(f.api.currentTabs.some(tab => tab.id === 2));
    f.close();
  }
});

test('062 archive UI isolates history, searches snapshots, opens without readding and leaves counts unchanged', async t => {
  const f = panelFixture(); t.after(f.close); await flush();
  const id = M.normalizeURL(chat(1)).id;
  await f.repo.dispatch('reply-observe', { id, author: 'assistant', phase: 'complete', messageId: 'a1', userMessageId: 'u1',
    userMessageIds: ['u1'], observedAt: Date.now(), baseRevision: 0 });
  await f.repo.dispatch('remove', { id });
  await f.repo.dispatch('category-rename', { id: 'b', name: '新名称' });
  await f.repo.dispatch('category-delete', { id: 'b' }); await flush();
  for (const filter of ['all', 'unfiled']) {
    await f.document.getElementById(`filter-${filter}`).click();
    assert.equal(f.document.querySelectorAll('.bookmark').length, 0);
  }
  await f.document.getElementById('filter-removed').click(); await flush();
  assert.equal(f.document.getElementById('list-title').textContent, '已移除');
  assert.equal(f.document.getElementById('list-count').textContent, '1');
  assert.equal(f.stored.sessionBookmarksSelectedCategory, M.REMOVED);
  const row = f.document.querySelector('.archived-bookmark');
  assert.equal(row.querySelector('.bookmark-title').textContent, '保留');
  assert.equal(row.querySelector('.bookmark-meta').textContent, 'ChatGPT · 乙');
  assert.equal(row.querySelector('.reply-marker'), null); assert.ok(row.querySelector('.close-tab'));
  assert.equal(row.draggable, true);
  assert.equal(row.classList.contains('tab-open'), true); assert.equal(row.classList.contains('tab-active'), true);
  assert.equal(f.document.querySelector('.reply-count'), null);
  const search = f.document.getElementById('search');
  search.value = 'No match'; await search.emit('input');
  search.value = '乙'; await search.emit('input');
  await new Promise(resolve => setTimeout(resolve, 150)); await flush();
  assert.equal(f.document.getElementById('list-count').textContent, '1');
  const before = structuredClone(f.stored.sessionBookmarks);
  const activations = [], focuses = [];
  f.api.tabs.update = async (id, options) => { activations.push([id, options]); };
  f.api.windows.update = async (id, options) => { focuses.push([id, options]); };
  await f.document.querySelector('.archived-bookmark').querySelector('.bookmark-link').click();
  await flush();
  assert.deepEqual(f.stored.sessionBookmarks, before); assert.deepEqual(f.groupRequests, []);
  assert.equal(f.creations.length, 0);
  assert.deepEqual(activations, [[2, { active: true }]]); assert.deepEqual(focuses, [[2, { focused: true }]]);
  f.api.currentTabs = [];
  const link = f.document.querySelector('.archived-bookmark').querySelector('.bookmark-link');
  await Promise.all([link.click(), link.click()]); await flush();
  assert.equal(f.creations.length, 1); assert.equal(f.creations[0].url, chat(1));
  assert.deepEqual(f.groupRequests, [101]); assert.deepEqual(f.groupURLs, [chat(1)]);
  assert.deepEqual(f.stored.sessionBookmarks, before);
  await f.repo.dispatch('add', { url: chat(2), title: 'Active outside archive' }); await flush();
  const retainedRow = f.document.querySelector('.archived-bookmark');
  await f.repo.dispatch('reply-observe', { id: M.normalizeURL(chat(2)).id, author: 'assistant', phase: 'complete',
    messageId: 'active-answer', userMessageId: 'active-user', userMessageIds: ['active-user'], observedAt: Date.now(), baseRevision: 0 });
  await flush(); assert.equal(f.document.querySelector('.archived-bookmark'), retainedRow);
  search.value = 'Not present'; await search.emit('input'); await new Promise(resolve => setTimeout(resolve, 150));
  assert.equal(f.document.getElementById('list-count').textContent, '0');
  assert.equal(f.document.getElementById('empty-text').textContent, '没有匹配的收藏');
  assert.equal(f.document.getElementById('bookmark-list').children.length, 0);
});

test('open archived rows show permission without restoration and closed rows ignore cached states and pending projections',async t=>{
  const f=panelFixture();t.after(f.close);await flush();
  const id=M.normalizeURL(chat(1)).id;
  await f.repo.dispatch('remove',{id});await f.document.getElementById('filter-removed').click();await flush();
  const reply={author:'assistant',phase:'awaiting_permission',messageId:'a1',userMessageId:'u1',revision:1,observedAt:100};
  const live={...M.normalizeURL(chat(1)),title:'保留',replyState:reply};
  f.api.openedArchive=[live];f.api.permissionViews=[{id,key:M.permissionViewKey(live),status:'present'}];
  f.api.markerProjections=[{id,accepted:true,baseRevision:0,current:reply}];
  await f.api.runtime.onMessage.emit({channel:'session-bookmarks-marker',action:'projected'});await flush();
  const row=f.document.querySelector('.archived-bookmark');
  assert.equal(row.querySelector('.permission-marker')?.textContent,'?');
  assert.equal(f.stored.sessionBookmarks.bookmarks.length,0);
  f.api.currentTabs=f.api.currentTabs.filter(tab=>tab.id!==2);
  await f.api.tabs.onRemoved.emit(2);await new Promise(r=>setTimeout(r,100));await flush();
  assert.equal(f.document.querySelector('.archived-bookmark'),row);
  assert.equal(row.querySelector('.reply-marker'),null);
  assert.equal(f.stored.sessionBookmarksRemoved.archive.length,1);
});

test('archive links share Dots, home and native Codex navigation while preserving history', async t => {
  const f = panelFixture(); t.after(f.close); await flush();
  const urls = ['https://chatgpt.com/dots/home', 'https://chatgpt.com/', 'codex://threads/00000009-abcd-4000-8000-123456789abc'];
  const archive = urls.map((url, i) => ({ id: `archive:${String(i + 1).padStart(8, '0')}-abcd-4000-8000-123456789abc`,
    title: `History ${i}`, url, categoryName: '乙', removedAt: i + 1 }));
  await f.api.storage.local.set({ sessionBookmarksRemoved: { version: 1, archive } });
  const updates = [], focuses = [];
  f.api.currentTabs = [{ id: 10, windowId: 1, url: urls[0] }, { id: 11, windowId: 3, url: 'about:blank', pendingUrl: urls[1] }];
  await f.api.tabs.onCreated.emit(f.api.currentTabs[0]); await new Promise(resolve => setTimeout(resolve, 80));
  f.api.tabs.update = async (id, options) => { updates.push([id, options]); };
  f.api.windows.update = async (id, options) => { focuses.push([id, options]); };
  await f.document.getElementById('filter-removed').click(); await flush();
  const row = i => f.document.querySelector(`[data-archive-id="${archive[i].id}"]`);
  assert.equal(row(0).querySelector('.bookmark-meta').textContent, 'Dots · 乙');
  const before = structuredClone(f.stored);
  const dotsLink = row(0).querySelector('.bookmark-link');
  await Promise.all([dotsLink.click(), dotsLink.click()]); await flush();
  await row(1).querySelector('.bookmark-link').click(); await flush();
  assert.deepEqual(updates.map(([id]) => id), [10, 11]); assert.deepEqual(focuses.map(([id]) => id), [1, 3]);
  assert.equal(f.creations.length, 0); assert.equal(f.groupRequests.length, 0);
  let prevented = false;
  await row(2).querySelector('.bookmark-link').emit('click', { preventDefault() { prevented = true; } });
  assert.equal(prevented, false); assert.equal(row(2).querySelector('.bookmark-link').href, urls[2]);
  assert.equal(row(2).querySelector('.close-tab').disabled, true);
  await row(0).querySelector('.close-tab').click(); await flush();
  assert.equal(f.closes.length, 1); assert.equal(f.closes[0].id, 10);
  assert.deepEqual(f.stored.sessionBookmarks, before.sessionBookmarks);
  assert.deepEqual(f.stored.sessionBookmarksRemoved, before.sessionBookmarksRemoved);
});

test('权限等待显示绿色问号且不计入类别红标，恢复生成和完成时同步更新', async () => {
  const f = panelFixture(); await flush(); await f.document.getElementById('filter-all').click();
  const observation = { id: M.normalizeURL(chat(1)).id, author: 'assistant', messageId: 'a1', userMessageId: 'u1', userMessageIds: ['u1'] };
  let witnessed=null;
  for (const [index, phase] of ['awaiting_permission', 'generating', 'complete'].entries()) {
    const result=await f.repo.dispatch('reply-observe', { ...observation, phase, baseRevision: index, observedAt: index + 1,prior:witnessed,
      evidence:{schema:1,documentId:'ui-lifecycle',routeEpoch:1,sequence:index+1,basis:witnessed?.marker,permissionToken:witnessed?.marker?.permissionToken||'request-1'} });
    assert.equal(result.accepted,true,phase+' preparation must commit');witnessed=result.current;await flush();
    f.api.permissionViews=phase==='awaiting_permission'?[{id:observation.id,key:M.permissionViewKey(f.stored.sessionBookmarks.bookmarks[0]),status:'present'}]:[];
    await f.api.runtime.onMessage.emit({channel:'session-bookmarks-marker',action:'projected'});await flush();
    const marker = f.document.querySelector('.reply-marker');
    if (phase === 'generating') assert.equal(marker, null);
    else {
      assert.equal(marker.textContent, phase === 'awaiting_permission' ? '?' : '!');
      assert.equal(marker.classList.contains('permission-marker'), phase === 'awaiting_permission');
      assert.equal(marker.title, '');
      assert.equal(marker.getAttribute('aria-label'), phase === 'awaiting_permission' ? '等待权限确认' : '待你回复');
    }
    assert.equal(f.document.querySelectorAll('.reply-count').length, phase === 'complete' ? 1 : 0);
  }
  f.close();
});

test('今日统计初启隐藏数值；完整零条与区间可显示，重新打开及存储事件实时更新', async () => {
  const S = require('../statistics.js'); const f = panelFixture(); await flush();
  await f.document.getElementById('settings-toggle').click();
  await f.document.getElementById('statistics-button').click(); await flush();
  const get = id => f.document.getElementById(id);
  assert.equal(get('statistics').open, true); assert.equal(get('statistics-unavailable').hidden, false);
  assert.equal(get('statistics-values').hidden, true); assert.equal(get('statistics-range').hidden, true);
  await get('statistics-close').click(); assert.equal(get('settings').open, true);
  const period = S.closedPeriod(Date.now());
  f.stored[S.KEY] = { version: 1, enabledAt: period.startAt, days: {}, events: [] };
  await get('statistics-button').click(); await flush();
  assert.equal(get('statistics-unavailable').hidden, true); assert.equal(get('statistics-values').hidden, false);
  assert.equal(get('statistics-messages').textContent, '0'); assert.equal(get('statistics-characters').textContent, '0');
  assert.equal(get('statistics-range').textContent, S.formatRange(period));
  f.stored[S.KEY].days[period.day] = { messages: 2, characters: 11 };
  await f.api.storage.onChanged.emit({ [S.KEY]: {} }, 'local'); await flush();
  assert.equal(get('statistics-messages').textContent, '2'); assert.equal(get('statistics-characters').textContent, '11');
  await get('statistics-close').click();
});

test('自动分组开关读取持久值，关闭与重开保持，保存失败恢复原选择', async () => {
  const { AUTO_GROUP_KEY } = require('../preferences.js'); const f = panelFixture(); await flush();
  const get = id => f.document.getElementById(id);
  await get('settings-toggle').click(); await flush();
  assert.equal(get('auto-group').checked, true);
  get('auto-group').checked = false; await get('auto-group').emit('change'); await flush();
  assert.equal(f.stored[AUTO_GROUP_KEY], false);
  await get('settings-close').click(); await get('settings-toggle').click(); await flush();
  assert.equal(get('auto-group').checked, false);
  const set = f.api.storage.local.set; f.api.storage.local.set = async () => { throw Error('测试存储失败'); };
  get('auto-group').checked = true; await get('auto-group').emit('change'); await flush();
  assert.equal(f.stored[AUTO_GROUP_KEY], false); assert.equal(get('auto-group').checked, false);
  assert.equal(get('auto-group').disabled, false); assert.match(get('status').textContent, /测试存储失败/);
  f.api.storage.local.set = set;
  f.stored[AUTO_GROUP_KEY] = true; await f.api.storage.onChanged.emit({ [AUTO_GROUP_KEY]: {} }, 'local'); await flush();
  assert.equal(get('auto-group').checked, true);
});

test('070 organize and close retain real rows and every category without padding', async () => {
  const f = panelFixture({ tutorialStatus: 'pending' }); f.api.currentTabs = []; await flush();
  await f.api.tabs.onRemoved.emit(2); await new Promise(resolve => setTimeout(resolve, 80)); await flush();
  const get = id => f.document.getElementById(id), before = structuredClone(f.stored.sessionBookmarks);
  get('search').value = 'no-match'; await get('search').emit('input'); await flush();
  for (let index = 0; index < 4; index++) { await get('tutorial-next').click(); await flush(); }
  assert.equal(get('tutorial').dataset.step, 'organize');
  assert.equal(get('bookmark-list').querySelectorAll('.bookmark').length, 1);
  assert.equal(get('category-list').hidden, false);
  assert.equal(get('category-list').children.length, 2);
  for (let index = 0; index < 2; index++) { await get('tutorial-next').click(); await flush(); }
  assert.equal(get('tutorial').dataset.step, 'close');
  assert.equal(get('category-list').hidden, false);
  assert.equal(get('bookmark-list').querySelectorAll('.bookmark').length, 1);
  assert.equal(get('tutorial').querySelector('.tutorial-target').disabled, true);
  await get('tutorial-close').click(); await flush();
  assert.equal(get('search').value, 'no-match');
  assert.deepEqual(f.stored.sessionBookmarks, before);
  assert.deepEqual(f.creations, []); assert.deepEqual(f.closes, []); f.close();
});

test('060 十步包含两个 Codex 气泡，保留文案且空库不重建示例', async () => {
  const O = require('../onboarding.js'); const f = panelFixture({ tutorialStatus: 'pending', empty: true }); await flush();
  const get = id => f.document.getElementById(id), before = structuredClone(f.stored.sessionBookmarks);
  assert.equal(get('tutorial').open, true); assert.equal(get('tutorial-progress').textContent, '1 / 9');
  assert.equal(get('tutorial-previous').disabled, true);
  const advance = async () => { await get('tutorial-next').click(); await flush(); };
  await advance();
  assert.equal(f.stored[O.KEY].hint, 'pending');
  assert.equal(get('tutorial-handoff'), null);
  assert.equal(get('tutorial').querySelector('img'), null);
  assert.equal(get('tutorial').querySelector('.tutorial-quick-preview').shadowRoot.querySelector('button').getAttribute('aria-disabled'), 'false');
  assert.equal(get('tutorial').querySelector('a'), null);
  await get('tutorial').emit('keydown', { key: 'ArrowLeft' }); await flush();
  assert.equal(get('tutorial-progress').textContent, '1 / 9');
  await get('tutorial').emit('keydown', { key: 'ArrowRight' }); await flush(); await advance();
  assert.equal(get('tutorial-title').textContent, '添加 Codex');
  assert.equal(get('tutorial').querySelectorAll('img').length, 0);
  assert.equal(get('tutorial').dataset.part, '0');
  await advance();
  assert.equal(get('tutorial-progress').textContent, '3 / 9');
  assert.equal(get('tutorial').dataset.part, '1');
  assert.equal(get('tutorial-text').hidden, true);
  assert.equal(get('tutorial').querySelectorAll('img').length, 2);
  for (const image of get('tutorial').querySelectorAll('img')) {
    const link = image.parentElement;
    assert.equal(link.getAttribute('target'), '_blank'); assert.equal(link.getAttribute('rel'), 'noopener noreferrer');
    assert.match(link.getAttribute('href'), /^assets\/tutorial\/codex-/); assert.ok(image.getAttribute('alt'));
    assert.equal(link.closest('[aria-hidden="true"]'), null);
    link.focus(); assert.equal(f.document.activeElement, link);
    await image.emit('error'); assert.equal(link.hidden, true); assert.match(link.parentElement.textContent, /复制深度链接/);
  }
  await get('tutorial-previous').click(); await flush();
  assert.equal(get('tutorial').dataset.part, '0');
  await get('tutorial').emit('keydown', { key: 'ArrowRight' }); await flush();
  assert.equal(get('tutorial').dataset.part, '1');
  await advance();
  assert.equal(get('tutorial-title').textContent, '分类结构：类别—项目（可选）—会话');
  await get('tutorial-previous').click(); await flush(); assert.equal(get('tutorial-title').textContent, '添加 Codex');
  assert.equal(get('tutorial').dataset.part, '1');
  await advance();
  assert.equal(get('tutorial-title').textContent, '分类结构：类别—项目（可选）—会话');
  assert.equal(get('tutorial').querySelector('.tutorial-example').hidden, true);
  await advance(); assert.equal(get('tutorial-title').textContent, '已打开的会话、当前会话');
  await advance(); assert.equal(get('tutorial-title').textContent, '关闭已打开的会话');
  assert.equal(get('tutorial-text').textContent, '点这里会关闭该会话的标签页，不会删除对该会话的收藏哦。');
  assert.equal(get('tutorial').querySelector('.tutorial-example').hidden, true);
  await advance(); assert.equal(get('tutorial-title').textContent, '新建会话');
  assert.equal(get('tutorial-text').textContent, '此处可以跳转 ChatGPT 新对话界面。');
  await advance(); assert.equal(get('tutorial-title').textContent, '会话的状态标识');
  assert.equal(get('tutorial').querySelectorAll('.reply-marker').length, 2);
  await advance(); assert.equal(get('tutorial-next').textContent, '完成');
  assert.equal(get('tutorial').querySelectorAll('img').length, 0);
  assert.equal(get('tutorial').querySelector('.tutorial-example').hidden, true);
  assert.equal(get('editor').open, false);
  await advance();
  assert.equal(get('tutorial').open, false); assert.equal(f.stored[O.KEY].status, 'completed');
  assert.deepEqual(f.stored.sessionBookmarks, before);
  assert.deepEqual(f.creations, []); assert.deepEqual(f.closes, []); f.close();
});

test('升级用户手动重看、跳过/关闭持久化；存储失败保留教程和可重试按钮', async () => {
  const O = require('../onboarding.js'); const f = panelFixture({ tutorialStatus: 'existing' }); await flush(); const get = id => f.document.getElementById(id);
  assert.equal(get('tutorial').open, false); const before = structuredClone(f.stored.sessionBookmarks);
  await get('settings-toggle').click(); await get('tutorial-button').click(); await flush();
  assert.equal(get('settings').open, false); assert.equal(get('tutorial').open, true);
  const first = f.stored[O.KEY].runId, set = f.api.storage.local.set;
  f.api.storage.local.set = async () => { throw Error('教程测试写入失败'); };
  await get('tutorial-next').click(); await flush();
  assert.equal(get('tutorial-progress').textContent, '1 / 9'); assert.equal(get('tutorial-next').disabled, false);
  assert.equal(get('tutorial-error').textContent, '教程测试写入失败');
  f.api.storage.local.set = set; await get('tutorial-next').click(); await flush();
  await get('tutorial-skip').click(); await flush(); assert.equal(f.stored[O.KEY].hint, 'cancelled');
  await f.api.storage.onChanged.emit({ [O.KEY]: {} }, 'local'); await flush(); assert.equal(get('tutorial').open, false);
  await get('settings-toggle').click(); await get('tutorial-button').click(); await flush(); assert.notEqual(f.stored[O.KEY].runId, first);
  assert.equal(get('tutorial-progress').textContent, '1 / 9');
  await get('tutorial').emit('cancel'); await flush(); assert.equal(get('tutorial').open, false); assert.equal(f.stored[O.KEY].status, 'skipped');
  assert.deepEqual(f.stored.sessionBookmarks, before); f.close();
});

test('初装事件晚到仍显示教学，编辑表单打开期间延后，面板隐藏主动报告并在重现后同步', async () => {
  const f = panelFixture(); await flush(); const get = id => f.document.getElementById(id);
  await get('add-current').click(); assert.equal(get('editor').open, true);
  await f.guide.initialize('install'); await flush(); assert.equal(get('tutorial').open, false);
  await get('cancel-button').click(); await flush(); assert.equal(get('tutorial').open, true);
  f.document.hidden = true; await f.document.documentElement.emit('visibilitychange');
  assert.equal(f.reports.at(-1).visible, false);
  f.document.hidden = false; await f.document.documentElement.emit('visibilitychange'); await flush();
  assert.equal(f.reports.at(-1).visible, true); assert.equal(get('tutorial-progress').textContent, '1 / 9');
  await get('tutorial-close').click(); await flush(); assert.equal(get('tutorial').open, false); f.close();
});

test('049 settings has one exact refresh button, blocks repeats and shows all three counts', async () => {
  const f = panelFixture(); await flush(); const get = id => f.document.getElementById(id);
  const messages = []; let release;
  const send = f.api.runtime.sendMessage;
  f.api.runtime.sendMessage = async message => {
    if (message.action !== 'refresh-sessions') return send(message);
    messages.push(structuredClone(message)); return new Promise(resolve => { release = resolve; });
  };
  await get('settings-toggle').click(); assert.equal(messages.length, 0);
  assert.equal(get('refresh-scope'), null);
  assert.match(source('panel.html'), /<button id="refresh-sessions">刷新全部已收藏会话<\/button>/);
  const first = get('refresh-sessions').click(); await flush();
  assert.equal(get('refresh-sessions').disabled, true);
  await get('refresh-sessions').click(); assert.equal(messages.length, 1);
  assert.deepEqual(messages[0].payload, { scope: 'all', windowId: 1 });
  release({ ok: true, success: 2, failed: 1, skipped: 1 }); await first;
  assert.equal(get('refresh-status').textContent, '成功 2 · 失败 1 · 跳过 1');
  const second = get('refresh-sessions').click(); await flush();
  assert.deepEqual(messages[1].payload, { scope: 'all', windowId: 1 });
  release({ ok: true, success: 0, failed: 2, skipped: 0, cleanup: { failed: 1, leakedTabIds: [123] } }); await second;
  assert.equal(get('refresh-status').textContent, '成功 0 · 失败 2 · 跳过 0 · 临时页关闭失败 1 · 标签 ID 123');
  const third = get('refresh-sessions').click(); await flush();
  release({ ok: false, error: '刷新失败，请重试。' }); await third;
  assert.equal(get('refresh-status').textContent, '刷新失败，请重试。');
  assert.equal(get('refresh-sessions').disabled, false); f.close();
});

test('047 source icons are distinct and Dots retains assigned and unfiled categories', async () => {
  const f = panelFixture(); await flush(); const get = id => f.document.getElementById(id);
  let state = f.stored.sessionBookmarks;
  state = M.addBookmark(state, { url: 'codex://threads/00000001-abcd-4000-8000-123456789abc', title: '终端', categoryId: 'a' });
  for (const [n, categoryId] of [[1, 'a'], [2, null]]) state = M.addBookmark(state, { kind: 'dots', id: `dots:0000000${n}-abcd-4000-8000-123456789abc`, url: 'https://chatgpt.com/dots/home', title: `跟进${n}`, categoryId });
  await f.api.storage.local.set({ sessionBookmarks: state }); await flush(); await get('filter-all').click();
  const byTitle = name => [...f.document.querySelectorAll('.bookmark')].find(row => row.querySelector('.bookmark-title').textContent === name);
  for (const [title, meta, symbol] of [['保留', 'ChatGPT · 乙', '#i-chat'], ['终端', 'Codex · 甲', '#i-code'], ['跟进1', 'Dots 正在跟进 · 甲', '#i-dots'], ['跟进2', 'Dots 正在跟进 · 未分类', '#i-dots']]) {
    const row = byTitle(title);
    assert.equal(row.querySelector('.bookmark-meta').textContent, meta);
    assert.equal(row.querySelector('.source-icon').querySelector('use').getAttribute('href'), symbol);
    assert.equal(row.querySelector('.source-icon').querySelector('svg').getAttribute('aria-hidden'), 'true');
    assert.equal(row.querySelector('.bookmark-link').title, '');
    assert.equal(row.querySelector('.icon-button').getAttribute('aria-label'), `编辑收藏：${title}`);
  }
  f.close();
});

test('047 opened Dots header and individually added aliases repeatedly refocus the local tab without duplicates', async t => {
  const url = 'https://chatgpt.com/dots/home';
  const f = panelFixture({ manualPro: true, dotsObservation: { contextVersion: 'native:0', dots: { identity: 'builtin:orbit', url, unread: 0 } } });
  t.after(f.close); await flush();
  const get = id => f.document.getElementById(id), activations = [], focuses = [];
  f.api.tabs.update = async (id, options) => {
    const tab = f.api.currentTabs.find(item => item.id === id); assert.ok(tab);
    assert.deepEqual(options, { active: true }); activations.push(id);
    for (const item of f.api.currentTabs) if (item.windowId === tab.windowId) item.active = item.id === id;
    await f.api.tabs.onActivated.emit({ tabId: id, windowId: tab.windowId }); return tab;
  };
  f.api.windows.update = async (id, options) => { assert.deepEqual(options, { focused: true }); focuses.push(id); };
  const settle = async () => { await new Promise(resolve => setTimeout(resolve, 80)); await flush(); };
  for (const title of ['独立跟进甲', '独立跟进乙']) {
    await get('add-dots').click(); f.document.querySelector('[name=title]').value = title;
    await get('editor-form').emit('submit'); await flush();
  }
  const entries = f.stored.sessionBookmarks.bookmarks.filter(b => b.kind === 'dots');
  assert.equal(entries.length, 2);
  f.api.currentTabs.push({ id: 30, windowId: 1, active: false, index: 0, url }, { id: 31, windowId: 2, active: true, index: 0, url });
  f.api.currentTabs.find(tab => tab.id === 2).active = false;
  await f.api.tabs.onUpdated.emit(30, {}, f.api.currentTabs.find(tab => tab.id === 30)); await settle();
  const rows = () => entries.map(entry => f.document.querySelector(`[data-bookmark-id="${entry.id}"]`));
  const check = active => {
    assert.equal(get('open-dots').hidden, false); assert.equal(get('open-dots').disabled, false);
    assert.equal(get('open-dots').classList.contains('tab-open'), true);
    assert.equal(get('open-dots').classList.contains('tab-active'), active);
    for (const row of rows()) {
      assert.equal(row.classList.contains('tab-open'), true); assert.equal(row.classList.contains('tab-active'), active);
      assert.equal(row.querySelector('.bookmark-link').getAttribute('aria-current'), active ? 'page' : null);
    }
    assert.equal(get('editor').open, false);
    assert.equal(get('status').textContent, '');
  };
  check(false); // Other-window Dots is active; local Dots is open but inactive.
  for (let i = 0; i < 3; i++) {
    await get('open-dots').click(); await settle(); check(true);
    assert.equal(activations.at(-1), 30);
  }
  for (const entry of entries) {
    await f.api.tabs.update(1, { active: true }); await settle(); check(false);
    const row = f.document.querySelector(`[data-bookmark-id="${entry.id}"]`);
    await row.querySelector('.bookmark-link').click(); await settle(); check(true);
    assert.equal(activations.at(-1), 30);
    await row.querySelector('.bookmark-link').click(); await settle(); check(true);
  }
  assert.equal(activations.filter(id => id === 30).length, 7);
  assert.deepEqual(focuses, Array(7).fill(1));
  assert.deepEqual(f.creations, []); assert.deepEqual(f.groupRequests, []);
  assert.equal(f.api.currentTabs.find(tab => tab.id === 31).active, true);
});


test('073 settings removes copy-extension ID and groups the original backup controls',async()=>{
  const f=panelFixture(); await flush();
  const e=f.document.getElementById('export-button'),i=f.document.getElementById('import-button');
  assert.equal(f.document.getElementById('copy-extension-id'),null);
  assert.equal(e.parentElement,i.parentElement);
  assert.equal(e.parentElement.className,'backup-actions');
  assert.equal(e.disabled,false); assert.equal(i.disabled,false);
  // The lightweight DOM adapter parses controls, not their literal text nodes.
  assert.ok(source('panel.html').includes('<button id="export-button">导出备份</button>'));
  assert.ok(source('panel.html').includes('<button id="import-button">导入备份</button>'));
  await f.document.getElementById('settings-toggle').click();
  assert.equal(f.document.getElementById('settings').open,true);
  let clicks=0; f.document.getElementById('import-file').click=()=>{clicks++;};
  await i.click(); assert.equal(clicks,1); f.close();
});

test('verified receiver keeps a completion marker between scans without false unavailability', async t => {
  let clock = Date.now();
  const f = panelFixture({ now: () => clock }); t.after(f.close); await flush();
  const id = M.normalizeURL(chat(1)).id;
  await f.repo.dispatch('reply-observe', { id, author: 'assistant', phase: 'complete',
    messageId: 'latest-answer', userMessageId: 'latest-user', userMessageIds: ['latest-user'],
    observedAt: clock, baseRevision: 0 });
  await f.document.getElementById('filter-all').click(); await flush();
  f.api.receiverRecords = [{ tabId: 2, id, status: 'available', confirmed: confirmation(f.stored.sessionBookmarks.bookmarks.find(b => b.id === id)), checkedAt: clock }];
  await f.api.storage.onChanged.emit({ sessionBookmarksReceivers: {} }, 'session'); await new Promise(resolve => setTimeout(resolve, 50)); await flush();
  assert.equal(f.document.querySelector('.reply-marker')?.textContent, '!');
  clock += 45000; // Before the 60-second alarm, after the old 20-second UI cutoff.
  await f.document.getElementById('filter-unfiled').click();
  await f.document.getElementById('filter-all').click(); await flush();
  assert.equal(f.document.querySelector('.reply-marker')?.textContent, '!',
    'a verified receiver remains valid until a real failure, not a wall-clock cutoff');
  assert.equal(f.document.querySelector('.receiver-unavailable'), null);
});


test('0.4.25 routine checking has no failure circle and actual failure is still visible', async t => {
  const f = panelFixture(); t.after(f.close); await flush();
  const id = M.normalizeURL(chat(1)).id;
  await f.repo.dispatch('reply-observe', { id, author: 'assistant', phase: 'complete', messageId: 'quiet-answer',
    userMessageId: 'quiet-user', userMessageIds: ['quiet-user'], observedAt: Date.now(), baseRevision: 0 });
  await f.document.getElementById('filter-all').click(); await flush();
  const update = async (status, reason) => {
    f.api.receiverRecords = [{ tabId: 2, id, status, reason, confirmed: status === 'available' ? confirmation(f.stored.sessionBookmarks.bookmarks.find(b => b.id === id)) : null, checkedAt: Date.now() }];
    await f.api.storage.onChanged.emit({ sessionBookmarksReceivers: {} }, 'session');
    await new Promise(resolve => setTimeout(resolve, 30)); await flush();
  };
  await update('available', 'rescan');
  const before = f.document.querySelector('.bookmark');
  assert.equal(f.document.querySelector('.reply-marker')?.textContent, '!');
  await f.api.tabs.onActivated.emit({ tabId: 1, windowId: 1 });
  await new Promise(resolve => setTimeout(resolve, 100)); await flush();
  assert.equal(f.document.querySelector('.receiver-unavailable'), null);
  assert.equal(f.document.querySelector('.reply-marker')?.textContent, '!');
  assert.equal(f.document.querySelector('.bookmark'), before, 'plain activation retains existing row nodes');
  await update('checking', 'read-pending');
  assert.equal(f.document.querySelector('.receiver-unavailable'), null);
  assert.equal(f.document.querySelector('.reply-marker')?.textContent, '!', 'checking alone supplies no new-turn evidence');
  await update('unavailable', 'receiver-timeout');
  assert.equal(f.document.querySelector('.receiver-unavailable'),null);
  assert.equal(f.document.querySelector('.reply-marker')?.textContent, '!');
  await update('checking', 'worker-restarted');
  assert.equal(f.document.querySelector('.receiver-unavailable'), null);
  await update('available', 'verified');
  assert.equal(f.document.querySelector('.reply-marker')?.textContent, '!');
});

test('0.4.25 receiver change arriving during a panel read gets one immediate follow-up', async t => {
  const f = panelFixture(); t.after(f.close); await flush();
  const id = M.normalizeURL(chat(1)).id;
  await f.repo.dispatch('reply-observe', { id, author: 'assistant', phase: 'complete', messageId: 'followup-answer',
    userMessageId: 'followup-user', userMessageIds: ['followup-user'], observedAt: Date.now(), baseRevision: 0 });
  await f.document.getElementById('filter-all').click(); await flush();
  const original = f.api.runtime.sendMessage;
  let hold = true, release, reads = 0, started;
  const pending = new Promise(resolve => { started = resolve; });
  f.api.runtime.sendMessage = async message => {
    if (message.action !== 'receiver-status') return original(message);
    reads++;
    if (!hold) return original(message);
    hold = false;
    return new Promise(resolve => {
      release = () => resolve({ ok: true, records: [{ tabId: 2, id, status: 'checking', reason: 'read-pending' }] });
      started();
    });
  };
  await f.api.storage.onChanged.emit({ sessionBookmarksReceivers: {} }, 'session'); await pending;
  f.api.receiverRecords = [{ tabId: 2, id, status: 'available', confirmed: confirmation(f.stored.sessionBookmarks.bookmarks.find(b => b.id === id)), checkedAt: Date.now() }];
  await f.api.storage.onChanged.emit({ sessionBookmarksReceivers: {} }, 'session');
  release(); await new Promise(resolve => setTimeout(resolve, 70)); await flush();
  assert.equal(reads, 2, 'coalesced follow-up before the regular two-second interval');
  assert.equal(f.document.querySelector('.reply-marker')?.textContent, '!');
  assert.equal(f.document.querySelector('.receiver-unavailable'), null);
});

test('a matching healthy duplicate page wins over a failed page and stale revisions never win',async t=>{
  const f=panelFixture();t.after(f.close);await flush();const id=M.normalizeURL(chat(1)).id;
  await f.repo.dispatch('reply-observe',{id,author:'assistant',phase:'complete',messageId:'a',userMessageId:'u',userMessageIds:['u'],observedAt:Date.now(),baseRevision:0});
  await f.document.getElementById('filter-all').click();await flush();
  const saved=confirmation(f.stored.sessionBookmarks.bookmarks.find(b=>b.id===id));
  const show=async records=>{f.api.receiverRecords=records;await f.api.storage.onChanged.emit({sessionBookmarksReceivers:{}},'session');await new Promise(r=>setTimeout(r,30));await flush();};
  await show([{id,status:'unavailable'},{id,status:'available',confirmed:saved}]);assert.equal(f.document.querySelector('.reply-marker')?.textContent,'!');assert.equal(f.document.querySelector('.receiver-unavailable'),null);
  await show([{id,status:'unavailable'},{id,status:'available',confirmed:{...saved,revision:0}}]);assert.equal(f.document.querySelector('.reply-marker')?.textContent,'!');assert.equal(f.document.querySelector('.receiver-unavailable'),null);
  await show([{id,status:'checking',confirmed:saved}]);assert.equal(f.document.querySelector('.reply-marker')?.textContent,'!');
  const original=f.api.runtime.sendMessage;f.api.runtime.sendMessage=async m=>{if(m.action==='receiver-status')throw Error('transient panel error');return original(m);};
  await f.api.storage.onChanged.emit({sessionBookmarksReceivers:{}},'session');await flush();assert.equal(f.document.querySelector('.reply-marker')?.textContent,'!');
});

async function heldMarkerWrite(f, observation, fail=false){
 let release;const set=f.api.storage.local.set;
 f.api.storage.local.set=async value=>{if(value.sessionBookmarks)await new Promise(r=>release=r);if(fail)throw Error('held marker save failed');return set(value);};
 const write=f.repo.dispatch('reply-observe',observation).then(result=>({result}),error=>({error}));
 for(let i=0;i<10&&!release;i++)await flush();assert.equal(typeof release,'function','the reducer must accept before the held save');
 await flush();await new Promise(r=>setTimeout(r,15));
 return async()=>{f.api.storage.local.set=set;release();const result=await write;await flush();return result;};
}
test('accepted new user projection vetoes an old matching duplicate before storage advances',async t=>{
  const f=panelFixture();t.after(f.close);await flush();const id=M.normalizeURL(chat(1)).id;
  await f.repo.dispatch('reply-observe',{id,author:'assistant',phase:'complete',messageId:'a',userMessageId:'u',userMessageIds:['u'],observedAt:Date.now(),baseRevision:0});
  await f.document.getElementById('filter-all').click();await flush();const saved=confirmation(f.stored.sessionBookmarks.bookmarks.find(b=>b.id===id));
  f.api.receiverRecords=[{id,tabId:2,status:'available',confirmed:saved},{id,tabId:3,status:'checking',confirmed:null,invalidation:{revision:saved.revision,observed:{author:'user',phase:'complete',messageId:'new-user',userMessageId:'new-user'}}}];
  await f.api.storage.onChanged.emit({sessionBookmarksReceivers:{}},'session');await new Promise(r=>setTimeout(r,30));await flush();
  assert.equal(f.document.querySelector('.reply-marker')?.textContent,'!','raw invalidation has not been accepted');
  const finish=await heldMarkerWrite(f,{id,author:'user',phase:'complete',messageId:'new-user',userMessageId:'new-user',userMessageIds:['u','new-user'],baseRevision:saved.revision,observedAt:saved.observedAt+1});
  assert.equal(f.stored.sessionBookmarks.bookmarks[0].replyState.phase,'complete');
  assert.equal(f.document.querySelector('.reply-marker'),null);
  assert.equal(f.document.querySelector('.receiver-unavailable'),null);
  assert.equal((await finish()).result.accepted,true);
});

test('0.4.26 temporary confirmation supersedes captured old generation but never a new user or approval',async t=>{
 const f=panelFixture();t.after(f.close);await flush();const id=M.normalizeURL(chat(1)).id;
 await f.repo.dispatch('reply-observe',{id,author:'assistant',phase:'complete',messageId:'a',userMessageId:'u',userMessageIds:['u'],observedAt:Date.now(),baseRevision:0});
 await f.document.getElementById('filter-all').click();await flush();
 const saved=confirmation(f.stored.sessionBookmarks.bookmarks.find(b=>b.id===id)),old={...saved,phase:'generating'};
 const sidecar={id,status:'available',source:'temporary-page',confirmed:saved,supersedes:[{tabId:2,observed:old}]};
 const show=async observed=>{f.api.receiverRecords=[{id,tabId:2,status:'checking',confirmed:null,invalidation:{revision:saved.revision,observed}},sidecar];await f.api.storage.onChanged.emit({sessionBookmarksReceivers:{}},'session');await new Promise(r=>setTimeout(r,30));await flush();};
 await show(old);assert.equal(f.document.querySelector('.reply-marker')?.textContent,'!');assert.equal(f.document.querySelector('.receiver-unavailable'),null);
 for(const observed of [{...old,messageId:'new-answer',userMessageId:'new-user'},
   {...old,author:'tool',phase:'awaiting_permission',messageId:'new-tool',userMessageId:'new-user'},
   {...old,author:'user',phase:'complete',messageId:'new-user',userMessageId:'new-user'}]){
  await show(observed);assert.equal(f.document.querySelector('.reply-marker')?.textContent,'!','rejected or undecided raw observations cannot change display');
  const finish=await heldMarkerWrite(f,{id,...observed,userMessageIds:['u','new-user'],baseRevision:saved.revision,observedAt:saved.observedAt+1},true);
  assert.equal(f.document.querySelector('.reply-marker')?.textContent||null,observed.phase==='awaiting_permission'?'?':null);
  assert.ok((await finish()).error);assert.equal(f.document.querySelector('.reply-marker')?.textContent,'!','failed storage retracts only accepted projection');
 }
});

test('027 checking to checking new-user evidence repaints marker and category count immediately',async t=>{
 const f=panelFixture();t.after(f.close);await flush();const id=M.normalizeURL(chat(1)).id;
 await f.repo.dispatch('reply-observe',{id,author:'assistant',phase:'complete',messageId:'a',userMessageId:'u',userMessageIds:['u'],observedAt:Date.now(),baseRevision:0});await f.document.getElementById('filter-all').click();await flush();
 const revision=f.stored.sessionBookmarks.bookmarks[0].replyState.revision;
 const show=async record=>{f.api.receiverRecords=[{id,tabId:2,status:'checking',...record}];await f.api.storage.onChanged.emit({sessionBookmarksReceivers:{}},'session');await new Promise(r=>setTimeout(r,30));await flush();};
 await show({});assert.equal(f.document.querySelector('.reply-marker')?.textContent,'!');assert.equal(f.document.querySelector('.reply-count')?.textContent,'1');
 await show({invalidation:{revision,observed:{author:'user',phase:'complete',messageId:'new',userMessageId:'new'}}});
 assert.equal(f.document.querySelector('.reply-marker')?.textContent,'!');
 const finish=await heldMarkerWrite(f,{id,author:'user',phase:'complete',messageId:'new',userMessageId:'new',userMessageIds:['u','new'],baseRevision:revision,observedAt:Date.now()+1},true);
 assert.equal(f.document.querySelector('.reply-marker'),null);assert.equal(f.document.querySelector('.reply-count'),null);
 assert.ok((await finish()).error);
 await show({});assert.equal(f.document.querySelector('.reply-marker')?.textContent,'!');assert.equal(f.document.querySelector('.reply-count')?.textContent,'1');
});
