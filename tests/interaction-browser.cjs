'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
module.exports = async ({ command, evaluate, waitFor, shot, root, output, version }) => {
  const model = await fs.readFile(path.join(root, 'model.js'), 'utf8');
  const repository = await fs.readFile(path.join(root, 'repository.js'), 'utf8');
  await command('Page.addScriptToEvaluateOnNewDocument', { source: `${model}\n${repository}\n(() => {
    const event = () => { const handlers = new Set(); return { addListener: fn => handlers.add(fn), removeListener: fn => handlers.delete(fn), emit: (...args) => handlers.forEach(fn => fn(...args)) }; };
    const changed = event(), values = {}, actions = [], writes = [], created = [];
    const local = { async get() { return structuredClone(values); }, async set(data) {
      writes.push(structuredClone(data)); Object.assign(values, structuredClone(data));
      changed.emit(Object.fromEntries(Object.entries(data).map(([key, newValue]) => [key, { newValue }])), 'local');
    } };
    const repo = BookmarkRepository.createRepository(local);
    globalThis.test = { repo, values, actions, writes, created, set: state => local.set({ sessionBookmarks: state }) };
    Object.defineProperty(globalThis, 'chrome', { configurable: true, value: {
      runtime: { id: 'interaction-test', getURL: path => new URL(path, location.href).href,
        onMessage: event(), connect() { return { onDisconnect: event(), postMessage() {} }; },
        async sendMessage(m) { actions.push(m); if (['dots-get','codex-status'].includes(m.action)) return { ok: true, snapshot: {} };
          if (m.action.startsWith('tutorial-')) return { ok: true, show: false };
          if (m.action === 'stats-today') return { ok: true, available: false };
          if (m.action === 'auto-group-get') return { ok: true, enabled: false };
          return { ok: true, ...await repo.dispatch(m.action, m.payload) }; } },
      storage: { local, onChanged: changed }, windows: { async getCurrent() { return { id: 1 }; } },
      tabs: { onCreated: event(), onUpdated: event(), onRemoved: event(), onActivated: event(), async query() { return []; },
        async create(options) { created.push(options); return { id: 1, ...options }; } }
    } });
  })();` });
  await command('Page.navigate', { url: pathToFileURL(path.join(root, 'panel.html')).href });
  await waitFor('globalThis.test?.actions.some(m => m.action === "load") && !document.querySelector("#new-category").disabled');
  await evaluate(`test.repo.initialize('install')`);
  await waitFor('document.querySelectorAll(".bookmark").length === 2');
  const item = id => `[data-bookmark-id="${id}"]`;
  const drag = async (from, to) => {
    await evaluate(`(() => {
      const source = document.querySelector(${JSON.stringify(from)}), target = document.querySelector(${JSON.stringify(to)});
      const dataTransfer = new DataTransfer();
      source.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer }));
      target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer }));
      target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
      source.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer }));
    })()`);
    await new Promise(resolve => setTimeout(resolve, 250));
  };
  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const demo1 = item('demo:example-1'), demo2 = item('demo:example-2');
  await click(`${demo1} .bookmark-link`);
  assert.deepEqual(await evaluate('test.created'), [{ url: 'https://chatgpt.com/', active: true }]);
  await drag(demo1, demo2);
  assert.equal(await evaluate('document.querySelector("#editor").open'), true);
  await evaluate(`document.querySelector('[name=project-name]').value = '演示项目'`); await click('#save-button');
  await waitFor('test.values.sessionBookmarks.projects.length === 1');
  await drag(demo1, '.list-heading');
  await waitFor('test.values.sessionBookmarks.projects.length === 0');
  assert.equal(await evaluate('document.querySelector("#editor").open'), false);
  // Exercise drops onto session rows in a full list.
  await evaluate(`(() => {
    const M = BookmarkModel; let state = M.createCategory(M.createCategory(M.demoState(1), {id:'a',name:'A'}), {id:'b',name:'B'});
    for (let n=1;n<=40;n++) state = M.addBookmark(state, {url:'https://chatgpt.com/c/'+String(n).padStart(8,'0')+'-abcd-4000-8000-123456789abc', title:'会话'+n, categoryId:n===2?'b':'a'}, n);
    test.set(state);
  })()`);
  await waitFor('document.querySelectorAll(".bookmark").length === 42');
  const id = n => `chatgpt:${String(n).padStart(8, '0')}-abcd-4000-8000-123456789abc`;
  const row = n => item(id(n));
  const count = await evaluate('test.writes.length');
  await drag(row(1), row(2));
  assert.equal(await evaluate('test.writes.length'), count);
  assert.equal(await evaluate('document.querySelector("#editor").open'), true);
  await evaluate(`document.querySelector('[name=project-name]').value = '跨类别项目'`); await click('#save-button');
  await waitFor('document.querySelectorAll(".session-project").length === 1');
  assert.equal(await evaluate('test.values.sessionBookmarks.projects[0].categoryId'), 'b');
  const unchanged = await evaluate('test.writes.length');
  await drag(row(1), row(2));
  assert.equal(await evaluate('test.writes.length'), unchanged);
  await evaluate(`test.repo.dispatch('project-create', { name:'Q', sourceId:${JSON.stringify(id(4))}, targetId:${JSON.stringify(id(5))} })`);
  await waitFor('document.querySelectorAll(".session-project").length === 2');
  await drag(row(1), row(4));
  await waitFor('test.values.sessionBookmarks.projects.length === 1');
  assert.equal(await evaluate('test.values.sessionBookmarks.bookmarks.filter(b=>b.projectId).length'), 3);
  await drag(row(2), '.session-project');
  await waitFor('test.values.sessionBookmarks.bookmarks.filter(b=>b.projectId && b.categoryId=== "a").length === 4');
  await drag(row(1), '[data-category-id="b"]');
  await waitFor(`test.values.sessionBookmarks.bookmarks.find(b=>b.id===${JSON.stringify(id(1))}).categoryId === 'b'`);
  assert.equal(await evaluate(`test.values.sessionBookmarks.bookmarks.find(b=>b.id===${JSON.stringify(id(1))}).projectId`), null);
  // Native keyboard activation of the existing edit action, with unsaved title retained.
  await click(`${row(4)} [data-focus-key^="edit:"]`);
  await evaluate(`document.querySelector('[name=title]').value='键盘修改'; document.querySelector('#bookmark-project-action').focus()`);
  await command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r', unmodifiedText: '\r' });
  await command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  assert.equal(await evaluate('document.querySelector("#bookmark-project-action").hidden'), true);
  await click('#save-button');
  await new Promise(resolve => setTimeout(resolve, 100));
  await waitFor(`test.values.sessionBookmarks.bookmarks.some(b=>b.title==='键盘修改' && b.projectId===null)`);
  await evaluate(`test.repo.dispatch('remove', { id: ${JSON.stringify(id(5))} })`);
  await waitFor('test.values.sessionBookmarks.projects.length === 0');
  await click('#filter-removed');
  await waitFor('document.querySelector(".archived-bookmark")');
  await click('.archived-bookmark [data-focus-key^="archive-edit:"]');
  await click('#delete-button');
  await waitFor('document.querySelectorAll(".session-project .bookmark").length === 2');
  assert.equal(await evaluate('test.values.sessionBookmarks.projects[0].name'), 'Q');
  await click('#filter-all');
  const layouts = [];
  await command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  for (const width of [260, 320, 380]) {
    await command('Emulation.setDeviceMetricsOverride', { width, height: 568, deviceScaleFactor: 1, mobile: false });
    const result = await evaluate(`(() => {
      const row = document.querySelector(${JSON.stringify(row(40))});
      row.scrollIntoView();
      const metrics = () => ['.bookmark-title','.icon-button','.source-icon'].map(s=>{const r=row.querySelector(s).getBoundingClientRect();return [r.width,r.height];});
      const before=metrics(); row.classList.add('tab-open'); const after=metrics();
      const style=getComputedStyle(row), meta=getComputedStyle(row.querySelector('.bookmark-meta'));
      const rgb = text => text.match(/[\\d.]+/g).slice(0,3).map(Number);
      const lum = color => rgb(color).map(n=>{n/=255;return n<=.04045?n/12.92:((n+.055)/1.055)**2.4;}).reduce((v,n,i)=>v+n*[.2126,.7152,.0722][i],0);
      const background=style.backgroundColor, shadow=style.boxShadow, contrast=(lum(background)+.05)/(lum(meta.color)+.05);
      row.classList.add('tab-active'); const active=getComputedStyle(row).backgroundColor; row.classList.remove('tab-active');
      return { width:innerWidth, overflow:document.documentElement.scrollWidth>innerWidth, before, after, background, shadow, active, contrast, className:row.className, sheets:[...document.styleSheets].map(s=>s.href) };
    })()`);
    assert.equal(result.overflow, false); assert.deepEqual(result.before, result.after);
    assert.equal(result.background, 'rgb(244, 245, 247)', JSON.stringify(result)); assert.equal(result.active, 'rgb(255, 247, 138)');
    assert.ok(result.shadow.includes('inset') && result.shadow.includes('1.5px'));
    assert.ok(result.contrast >= 4.5, JSON.stringify(result));
    layouts.push(result); await shot(`058-interaction-${width}.png`);
  }
  await command('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] });
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.tab-open')).outlineStyle`), 'solid');
  await shot('058-interaction-forced-colors.png');
  const report = { browser: version.product, mode: 'isolated headless Edge; production panel/model/repository with in-memory Chrome adapter',
    passed: ['two fixed demos and official URL click', 'unfiled demo project and heading detach', 'cross-category project creation', 'own project no write', 'direct transfer between projects', 'cross-category project join', 'explicit category transfer', 'native Enter editor detach', 'archive restores the dissolved project', '260/320/380 layout and text contrast >= 4.5', 'forced colors outline'], layouts };
  await fs.writeFile(path.join(output, '058-browser-report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
};
