'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

// Production panel DOM/CSS/scripts, synthetic browser events and account snapshots.
module.exports = async ({ command, evaluate, waitFor, shot, root, output, version }) => {
  await command('Page.addScriptToEvaluateOnNewDocument', { source: `(${function () {
    const event = () => ({ listeners: [], addListener(fn) { this.listeners.push(fn); }, removeListener(fn) { this.listeners = this.listeners.filter(f => f !== fn); }, emit(...args) { this.listeners.forEach(f => f(...args)); } });
    const f = globalThis.ui046 = { writes: 0, state: null, snapshot: { eligible: true, unread: 3 },
      tabs: [{ id: 1, windowId: 1, active: true, url: 'https://chatgpt.com/c/11111111-1111-4111-8111-111111111111' }] };
    const chrome = globalThis.chrome = { runtime: { id: 'synthetic-panel', onMessage: event(),
      connect() { return { onMessage: event(), onDisconnect: event(), postMessage() {}, disconnect() {} }; },
      async sendMessage(message) {
        if (message.action === 'dots-get') return { ok: true, snapshot: f.snapshot };
        if (message.action === 'tutorial-status') return { ok: true, show: false };
        if (message.action === 'load') {
          if (!f.state) f.state = BookmarkModel.addBookmark(BookmarkModel.emptyState(), { url: f.tabs[0].url, title: '合成会话' });
          return { ok: true, state: f.state };
        }
        return { ok: true };
      } }, storage: { onChanged: event(), local: { async get() { return { sessionBookmarksSelectedCategory: 'all' }; }, async set() { f.writes++; } } },
      windows: { async getCurrent() { return { id: 1 }; }, async getLastFocused() { return { id: 2 }; }, onFocusChanged: event() },
      tabs: { onCreated: event(), onUpdated: event(), onActivated: event(), onRemoved: event(),
        async query(query) { return f.tabs.filter(t => (!query.active || t.active) && (query.windowId === undefined || t.windowId === query.windowId)); } } };
    f.repeat = () => {
      chrome.storage.onChanged.emit({ sessionBookmarks: { newValue: f.state, oldValue: f.state } }, 'local');
      chrome.tabs.onUpdated.emit(1, {}, f.tabs[0]);
      chrome.runtime.onMessage.emit({ channel: 'session-bookmarks-dots-unread', action: 'changed', windowId: 1 });
    };
  }.toString()})()` });
  await command('Page.navigate', { url: pathToFileURL(path.join(root, 'panel.html')).href });
  await waitFor('document.readyState === "complete" && !document.querySelector("#add-current").disabled && !document.querySelector("#open-dots").hidden');
  await evaluate(`(() => {
    const f = ui046; f.nodes = [...document.querySelectorAll('.tools, .tools *, .list-heading, .list-heading *, .bookmark')];
    f.mutations = [];
    f.observer = new MutationObserver(records => f.mutations.push(...records.map(r => ({ id:r.target.id, type:r.type, attribute:r.attributeName }))));
    f.observer.observe(document.body, { subtree:true, attributes:true, childList:true, characterData:true });
    f.writes = 0;
  })()`);
  for (let i = 0; i < 5; i++) await evaluate('ui046.repeat(); new Promise(resolve => setTimeout(resolve, 90))');
  const unchanged = await evaluate('({ mutations:ui046.mutations, writes:ui046.writes, stable:ui046.nodes.every(n=>n.isConnected) })');
  assert.deepEqual(unchanged, { mutations: [], writes: 0, stable: true });
  await evaluate('ui046.snapshot.unread = 4; ui046.repeat(); new Promise(resolve => setTimeout(resolve, 90))');
  const unread = await evaluate('({ mutations:ui046.mutations, badge:document.querySelector("#dots-unread").textContent })');
  assert.equal(unread.badge, '4'); assert.ok(unread.mutations.every(m => ['dots-unread', 'open-dots'].includes(m.id)));
  await evaluate(`ui046.snapshot = { pending:true }; ui046.tabs[0].pendingUrl = 'https://chatgpt.com/dots/home'; ui046.repeat(); new Promise(resolve => setTimeout(resolve, 90))`);
  assert.equal(await evaluate('document.querySelector("#open-dots").hidden'), false);
  await evaluate(`delete ui046.tabs[0].pendingUrl; ui046.tabs[0].url = 'https://chatgpt.com/dots/home'; ui046.snapshot = { eligible:true, qualification:'native-entry', unread:null }; ui046.repeat(); new Promise(resolve => setTimeout(resolve, 90))`);
  assert.equal(await evaluate('document.querySelector("#open-dots").classList.contains("tab-active")'), true);
  await evaluate(`ui046.tabs[0].url='https://chatgpt.com/dots/17caa7b5-2d6b-440e-a052-416d37f5fdc3~6abcdfbdaca8819ab40644fe733d8112'; ui046.repeat(); new Promise(resolve=>setTimeout(resolve,90))`);
  assert.equal(await evaluate('document.querySelector("#open-dots").classList.contains("tab-active")'),true);
  assert.equal(await evaluate('document.querySelector("#open-dots").classList.contains("tab-open")'),true);
  const layouts = [];
  for (const width of [260, 320, 380, 520]) {
    await command('Emulation.setDeviceMetricsOverride', { width, height: 600, deviceScaleFactor: 1, mobile: false });
    const layout = await evaluate(`(() => {
      const open = document.querySelector('#open-dots'), style = getComputedStyle(open);
      return { width:innerWidth, overflow:document.documentElement.scrollWidth>innerWidth, visible:open.getClientRects().length>0,
        background:style.backgroundColor, shadow:style.boxShadow,
        buttons:['add-current','add-codex','add-dots'].map(id=>{const n=document.getElementById(id);return {id,width:n.getBoundingClientRect().width,clipped:n.scrollWidth>n.clientWidth};}) };
    })()`);
    assert.equal(layout.overflow, false); assert.equal(layout.visible, true); assert.equal(layout.background, 'rgb(255, 247, 138)');
    assert.ok(layout.buttons.every(b => !b.clipped)); assert.ok(layout.buttons.slice(1).every(b => b.width < layout.buttons[0].width));
    layouts.push(layout); await shot('dots-ui-' + width + '.png');
  }
  await evaluate(`ui046.tabs[0].active=false; ui046.tabs.push({id:2,windowId:1,active:true,url:'https://chatgpt.com/'},{id:3,windowId:2,active:true,url:'https://chatgpt.com/dots/home'}); ui046.repeat(); new Promise(resolve=>setTimeout(resolve,90))`);
  const inactive = await evaluate(`({visible:!document.querySelector('#open-dots').hidden,open:document.querySelector('#open-dots').classList.contains('tab-open'),active:document.querySelector('#open-dots').classList.contains('tab-active')})`);
  assert.deepEqual(inactive, { visible: true, open: true, active: false });
  const report = { browser: version.product, mode: 'isolated synthetic panel; production DOM/CSS/scripts; mocked browser transport', unchanged, unread, inactive, layouts };
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
};
