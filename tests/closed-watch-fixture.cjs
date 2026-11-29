'use strict';
const assert = require('node:assert/strict');
const W = require('../closed-watch.js'), M = require('../model.js'), R = require('../repository.js');
const version = require('../manifest.json').version;
const chat = n => `https://chatgpt.com/c/${String(n).padStart(8, '0')}-abcd-4000-8000-123456789abc`;
function fixture({ count = 1, open = true, stored, timeoutMs = 45, startupRestoreMs = 8, serviceOptions = {} } = {}) {
  let clock = 1000000, next = 100, maximum = 0, service;
  let state = M.emptyState();
  for (let n = 1; n <= count; n++) {
    state = M.addBookmark(state, { url: chat(n), title: 'Fixture' });
    state.bookmarks.find(b => b.url === chat(n)).replyState = { author: 'assistant', phase: 'generating', revision: 1,
      messageId: `answer-${n}`, userMessageId: `user-${n}`, observedAt: 100 };
  }
  const values = { sessionBookmarks: state, sessionBookmarksRefresh: { sentinel: 'manual journal' }, ...structuredClone(stored) };
  const tabs = new Map(open ? Array.from({ length: count }, (_, i) => [i + 1, { id: i + 1, url: chat(i + 1), windowId: 1, active: false, status: 'complete' }]) : []);
  tabs.set(0,{id:0,url:'https://example.com/',windowId:1,active:true,status:'complete'});
  const created = [], closed = [], probes = [], writes = [], alarms = new Map();
  const windows = new Map([[1, { id: 1, type: 'normal', state: 'normal', focused: false }]]), closedWindows = [];
  let nextWindow = 1000;
  const browser = { runtime: { getManifest: () => ({ version }) }, windows: {
    async getAll() { return [...windows.values()].filter(w => w.type === 'normal').map(w => ({ ...w })); },
    async get(id, options) {
      if (!windows.has(id)) throw Error('window closed');
      return { ...windows.get(id), ...(options?.populate ? { tabs: [...tabs.values()].filter(t => t.windowId === id).map(t => ({ ...t })) } : {}) };
    },
    async create(options) {
      assert.equal(options.focused, false); assert.equal(options.state, 'minimized'); assert.equal(options.type, 'popup');
      const id = nextWindow++, window = { id, type: 'popup', state: 'minimized', focused: false };
      windows.set(id, window);
      const tab = await browser.tabs.create({ url: options.url, active: false, windowId: id });
      tabs.get(tab.id).active = true;
      return { ...window, tabs: [{ ...tabs.get(tab.id) }] };
    },
    async update(id, data) { Object.assign(windows.get(id), data); return browser.windows.get(id); },
    async remove(id) {
      assert.ok(id >= 1000, 'only checker-created popup windows may be removed');
      for (const tab of [...tabs.values()].filter(t => t.windowId === id)) await browser.tabs.remove(tab.id);
      if (windows.has(id)) { windows.delete(id); closedWindows.push(id); void service.windowRemoved(id); }
    }
  }, alarms: {
    async create(name, options) { alarms.set(name, structuredClone(options)); }, async clear(name) { alarms.delete(name); }
  }, storage: { local: { async get() { return structuredClone(values); }, async set(data) { writes.push(structuredClone(data)); Object.assign(values, structuredClone(data)); } } }, tabs: {
    async query() { return [...tabs.values()].map(t => ({ ...t })); },
    async get(id) { if (!tabs.has(id)) throw Error('closed'); return { ...tabs.get(id) }; },
    async create(options) {
      assert.equal(options.active, false);
      const tab = { ...options, id: next++, windowId: options.windowId ?? 1, status: 'complete' };
      tabs.set(tab.id, tab); created.push({ ...tab }); maximum = Math.max(maximum, [...tabs.keys()].filter(i => i >= 100).length);
      void service.tabSeen(tab); return { ...tab };
    },
    async update(id, data) { Object.assign(tabs.get(id), data); Object.assign(created.find(t => t.id === id) || {}, data); return { ...tabs.get(id) }; },
    async remove(id) {
      assert.ok(id >= 100, 'only checker-created tabs may be removed'); const windowId = tabs.get(id)?.windowId;
      tabs.delete(id); closed.push(id); void service.tabRemoved(id);
      if (windows.get(windowId)?.type === 'popup' && ![...tabs.values()].some(t => t.windowId === windowId)) {
        windows.delete(windowId); closedWindows.push(windowId); void service.windowRemoved(windowId);
      }
    },
    async reload() { assert.fail('closed checks must never reload'); },
    async sendMessage(id, message) {
      probes.push({ id, message });
      const current = values.sessionBookmarks.bookmarks.find(b => b.id === W.pageId(tabs.get(id).url));
      return { version, url: tabs.get(id).url, id: current.id, requestId: message.requestId, sampledAt: clock,
        initialized: true, storedRevision: current.replyState.revision, replyState: structuredClone(current.replyState) };
    }
  } };
  const repository = R.createRepository(browser.storage.local);
  const restart = () => service = W.createService({ browser, repository, now: () => clock, timeoutMs, pollMs: 2,
    // Historical reconciliation transactions remain testable independently of
    // the production policy, which only opens collectors after a source closes.
    startupRestoreMs, startupQuietMs: 4, startupMaxMs: 40, allowOpenedRecovery: true, ...serviceOptions });
  restart();
  return { get service() { return service; }, browser, repository, values, tabs, windows, created, closed, closedWindows, probes, writes, alarms, restart,
    maximum: () => maximum, now: () => clock, advance(ms = W.INTERVAL) { clock += ms; },
    jobs: () => values[W.KEY]?.jobs || [], history: () => values[W.KEY]?.history || [],
    async close(id = 1) { tabs.delete(id); await service.tabRemoved(id); },
    async open(n = 1, id = next++) { const tab = { id, url: chat(n), windowId: 1, status: 'complete', active: false }; tabs.set(id, tab); await service.tabSeen(tab); return tab; },
    async complete(n = 1) {
      const b = values.sessionBookmarks.bookmarks.find(b => b.url === chat(n)), r = b.replyState;
      await repository.dispatch('reply-observe', { id: b.id, author: 'assistant', phase: 'complete', messageId: r.messageId,
        userMessageId: r.userMessageId, userMessageIds: [r.userMessageId], observedAt: clock, baseRevision: r.revision });
    }
  };
}
module.exports = { fixture, chat };
