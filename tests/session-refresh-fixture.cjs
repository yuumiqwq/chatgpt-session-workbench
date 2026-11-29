'use strict';
const assert = require('node:assert/strict');
const R = require('../session-refresh.js');
const M = require('../model.js');
const { event } = require('./dom-fixture.cjs');
const version = require('../manifest.json').version;
const chat = n => `https://chatgpt.com/c/${String(n).padStart(8, '0')}-abcd-4000-8000-123456789abc`;
const codex = 'codex://threads/11111111-2222-3333-4444-555555555555';
function fixture(urls = [chat(1), chat(2)], open = [chat(1)]) {
  let state = M.emptyState(), next = 100, maximum = 0, nativeReads = 0;
  for (const [i, url] of urls.entries()) state = M.addBookmark(state, url.includes('/dots/') ?
    { kind: 'dots', id: `dots:${String(i).padStart(8, '0')}-abcd-4000-8000-123456789abc`, url, title: 'Dots' } : { url, title: 'Saved' });
  for (const bookmark of state.bookmarks.filter(b => b.kind === 'chatgpt')) bookmark.replyState = {
    author: 'assistant', phase: 'complete', revision: 1, messageId: 'saved-answer', userMessageId: 'saved-user', observedAt: 100 };
  const tabs = new Map(open.map((url, i) => [i + 1, { id: i + 1, windowId: i + 1, url, status: 'complete', active: true }]));
  const created = [], removed = [], reloads = [], probes = [];
  const saved = {};
  const browser = { storage: { local: { async get() { return structuredClone(saved); }, async set(value) { Object.assign(saved, structuredClone(value)); } } }, runtime: { getManifest: () => ({ version }) }, windows:{get:async()=>({focused:false}),onFocusChanged:event()}, tabs: {
    onUpdated: event(), onRemoved: event(), onActivated: event(),
    async query() { return [...tabs.values()].map(t => ({ ...t })); },
    async get(id) { if (!tabs.has(id)) throw Error('closed'); return { ...tabs.get(id) }; },
    async create(options) {
      assert.equal(options.active, false);
      const tab = { ...options, id: next++, windowId: options.windowId || 1, status: 'complete' };
      tabs.set(tab.id, tab); created.push(tab);
      maximum = Math.max(maximum, [...tabs.keys()].filter(id => id >= 100).length);
      return { ...tab };
    },
    async remove(id) { assert.ok(created.some(t => t.id === id), 'only owned temporary tabs may close'); removed.push(id); tabs.delete(id); },
    async reload(id) { reloads.push(id); },
    async sendMessage(id, message) {
      probes.push({ id, message });
      const tab = tabs.get(id);
      return { version, url: tab.url, id: R.pageId(tab.url), initialized: true, safeToReload: false, requestId: message.requestId, storedRevision: 1, documentId:`doc-${id}`,routeEpoch:1,sampledAt:Date.now(),
        replyState: { author: 'assistant', phase: 'complete', revision: 1,messageId:'saved-answer',userMessageId:'saved-user' },
        dots: tab.url.includes('/dots/') ? { identity: 'builtin:orbit', url: tab.url, name: 'fixture' } : undefined };
    }
  } };
  const repository = { async dispatch(action) { assert.equal(action, 'load'); return { state: structuredClone(state) }; } };
  const codexStatus = { async refresh() { nativeReads++; return { connected: true, capabilities: { completion: true }, threads: state.bookmarks.filter(b => b.kind === 'codex').map(b => ({ threadId: b.id.slice(6), author: 'assistant', phase: 'complete' })) }; } };
  const service = R.createService({ browser, repository, codexStatus, timeoutMs: 70, pollMs: 2, settleMs: 0, stableMs: 0 });
  return { service, browser, tabs, created, removed, reloads, probes, state, codexStatus, saved,
    maximum: () => maximum, nativeReads: () => nativeReads };
}
const counts = r => [r.success, r.failed, r.skipped];

module.exports = { fixture, chat, counts };
