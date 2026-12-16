'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const a = '11111111-2222-3333-4444-555555555555', b = '22222222-2222-3333-4444-555555555555';
const programs = Array.from({ length: 16 }, (_, i) => ({
  threadId: `33333333-2222-3333-4444-${String(i + 1).padStart(12, '0')}`, title: `程序练习 ${i + 1}`
}));
async function run({ send, runtime, until, worker, origin, output, version, extensionRoot }) {
  const checks = [], downloads = path.join(output, 'downloads');
  await fs.mkdir(downloads, { recursive: true });
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads, eventsEnabled: true });
  await worker(`chrome.storage.local.set({sessionBookmarksOnboarding:{version:1,status:'existing',step:0,hint:'off'},sessionBookmarks:BookmarkModel.emptyState()})`);
  // Replace only the native transport in the isolated test worker before opening
  // a panel. No call is made to the user's installed native host or registry.
  await worker(`globalThis.connectorFixture={connected:false,hold:false,old:false,requests:[],ports:[],sequence:0};
    chrome.runtime.connectNative=()=>{const f=connectorFixture,listeners=[],disconnects=[];
      const port={onMessage:{addListener:fn=>listeners.push(fn)},onDisconnect:{addListener:fn=>disconnects.push(fn)},
        disconnect(){if(this.closed)return;this.closed=true;disconnects.forEach(fn=>fn())},
        postMessage(request){f.requests.push(request);const reply=()=>{
          if(!f.connected)return port.disconnect();
          const all=[{threadId:'${a}',title:'乐理练习'},{threadId:'${b}',title:'程序检查'},...${JSON.stringify(programs)}];
          const {query='',offset=0}=request.catalog||{};
          const matches=all.filter(item=>item.title.includes(query)||item.threadId.includes(query));
          const nextOffset=offset+14<matches.length?offset+14:null;
          const snapshot={version:1,type:'snapshot',requestId:request.requestId,observedAt:Date.now(),hostInstanceId:'${a}',sequence:++f.sequence,capabilities:{completion:true},threads:request.threadIds.map(threadId=>({threadId,author:'assistant',phase:'complete'})),
            ...(!f.old&&request.catalog?{catalog:{threads:matches.slice(offset,offset+14),nextOffset}}:{})};
          listeners.forEach(fn=>fn(snapshot));};if(f.hold&&request.catalog)f.release=reply;else queueMicrotask(reply);}};f.ports.push(port);return port;};`);
  const tab = await worker(`chrome.tabs.create({url:'${origin}/panel.html',active:true})`);
  const target = await until(async () => (await send('Target.getTargets')).targetInfos.find(t => t.url === origin + '/panel.html'), Boolean, 'connector panel');
  const session = (await send('Target.attachToTarget', { targetId: target.targetId, flatten: true })).sessionId, panel = runtime(session);
  await send('Runtime.enable', {}, session);
  const click = async selector => {
    const box = await panel(`(()=>{const b=document.querySelector(${JSON.stringify(selector)});b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...box }, session);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...box }, session);
  };
  const typeSession = value => panel(`(()=>{const input=document.querySelector('[name="url"]');input.focus();input.value=${JSON.stringify(value)};input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  const press = async key => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key }, session);
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key }, session);
  };
  await until(() => panel(`!document.querySelector('#add-codex').disabled`), Boolean, 'panel ready');
  assert.equal(await worker('connectorFixture.requests.length'), 0);
  await click('#add-codex');
  await until(() => panel(`document.querySelector('#codex-connector').open`), Boolean, 'missing connector modal');
  assert.equal(await panel(`document.querySelector('#editor').open`), false);
  checks.push('first use with no Codex bookmarks probes the host and opens only the installation modal');
  const extensionId = origin.slice('chrome-extension://'.length), filename = `codex-connector-${extensionId}.exe`, downloaded = path.join(downloads, filename);
  assert.match(extensionId, /^[a-p]{32}$/);
  assert.equal(await panel(`document.querySelector('#codex-connector-download').download`), filename);
  await click('#codex-connector-download');
  const expected = await fs.readFile(path.join(extensionRoot, 'assets/codex-connector.exe'));
  await until(async () => { try { return (await fs.stat(downloaded)).size; } catch { return 0; } }, size => size === expected.length, 'actual EXE download');
  const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
  assert.equal(hash(await fs.readFile(downloaded)), hash(expected));
  assert.equal(await panel(`document.querySelector('#codex-connector').open`), true);
  checks.push('actual browser download saves the bundled executable with the running extension ID and matching SHA256 without a downloads permission');
  const home = path.join(output, 'fixture-home'), installed = path.join(output, 'never-installed'), plan = path.join(output, 'downloaded-plan.json');
  await fs.mkdir(home, { recursive: true });
  const planned = spawnSync(downloaded, ['--headless', '--plan-only', '--result', plan, '--codex-home', home, '--install-directory', installed], { windowsHide: true, timeout: 20000 });
  const plannedText = await fs.readFile(plan, 'utf8'); assert.equal(planned.status, 0, plannedText);
  const parsed = JSON.parse(plannedText);
  assert.equal(parsed.extensionId, extensionId); assert.equal(parsed.extensionDirectory || null, null);
  assert.deepEqual(parsed.allowedOrigins, [origin + '/']);
  assert.equal(await fs.stat(installed).then(() => true, () => false), false);
  checks.push('the downloaded EXE independently produces the correct installation plan with no adjacent files and no registry or native installation');
  await worker('connectorFixture.connected=true'); await click('#codex-connector-retry');
  await until(() => panel(`document.querySelector('#editor').open`), Boolean, 'connected editor');
  await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 760, deviceScaleFactor: 1, mobile: false }, session);
  assert.equal(await panel(`document.querySelector('#codex-connector').open`), false);
  assert.equal(await panel(`document.activeElement.name`), 'url');
  assert.equal(await panel(`document.activeElement.placeholder`), '可以在此输入会话名称搜索……');
  assert.deepEqual(await panel(`Array.from(document.querySelectorAll('#editor [name="url"],#editor [name="title"],#editor [name="category"]'),
    input=>input.labels[0].textContent)`), ['Codex 链接', '名称', '类别']);
  assert.deepEqual(await panel(`Array.from(document.querySelectorAll('#editor .dialog-actions button:not([hidden])'),
    button=>button.textContent)`), ['取消', '收藏']);
  assert.equal(await panel(`getComputedStyle(document.activeElement).backgroundColor`), 'rgb(245, 245, 245)');
  assert.equal(await panel(`document.querySelector('#codex-choices').hidden`), true);
  assert.equal(await panel(`!!document.querySelector('#codex-picker-link,#codex-picker-more')`), false);
  assert.equal(await worker(`connectorFixture.requests.filter(r=>r.catalog).at(-1).catalog.offset`), 0);
  await typeSession('程序');
  const countRows = () => panel(`document.querySelectorAll('.codex-choice').length`);
  await until(countRows, n => n === 7, 'first visible page');
  assert.deepEqual(await panel(`(()=>{const choices=document.querySelector('#codex-choices');
    const label=document.querySelector('.codex-session-picker label span');
    return [choices.scrollHeight<=choices.clientHeight,getComputedStyle(choices.firstElementChild).fontSize,getComputedStyle(label).fontSize];})()`),
    [true, '15.5px', '16px']);
  const box = await panel(`(()=>{const r=document.querySelector('#codex-choices').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  assert.deepEqual(await worker(`connectorFixture.requests.filter(r=>r.catalog?.query==='程序').map(r=>r.catalog.offset)`), [0]);
  for (const count of [14, 17]) {
    await send('Input.dispatchMouseEvent', { type: 'mouseWheel', deltaX: 0, deltaY: 600, ...box }, session);
    await until(countRows, n => n === count, `scroll to ${count} results`);
  }
  assert.deepEqual(await worker(`connectorFixture.requests.filter(r=>r.catalog?.query==='程序').map(r=>r.catalog.offset)`), [0, 14]);
  const last = programs.at(-1);
  await click(`#codex-choice-${last.threadId}`);
  assert.equal(await panel(`document.activeElement.value`), 'codex://threads/' + last.threadId);
  assert.equal(await panel(`document.querySelector('#codex-choices').hidden`), true);
  await click('#save-button');
  await until(() => worker(`repository.dispatch('load').then(r=>r.state.bookmarks[0]?.title)`), title => title === last.title, 'save original title');
  await until(() => panel(`!document.querySelector('#editor').open`), Boolean, 'saved editor closes');
  checks.push('only seven results appear initially, at 15.5px under the 16px label; wheel scrolling reveals additional pages and selecting a result saves its original title');
  await click('#add-codex');
  await until(() => panel(`document.querySelector('#editor').open`), Boolean, 'connected editor reopens');
  assert.equal(await panel(`document.querySelector('#codex-connector').open`), false);
  await typeSession('乐理');
  await until(countRows, n => n === 1, 'one title match');
  await press('ArrowDown'); await press('Enter');
  assert.equal(await panel(`document.activeElement.value`), 'codex://threads/' + a);
  await typeSession('codex://threads/' + b);
  assert.equal(await panel(`document.querySelector('#codex-choices').hidden`), true);
  await panel(`document.querySelector('[name="title"]').value='工作台标题'`);
  await click('#save-button');
  await until(() => worker(`repository.dispatch('load').then(r=>r.state.bookmarks.find(item=>item.id==='codex:${b}')?.title)`), title => title === '工作台标题', 'save pasted link and custom title');
  await until(() => panel(`!document.querySelector('#editor').open`), Boolean, 'pasted link editor closes');
  checks.push('an already connected host skips setup, a result can be chosen with the keyboard, and a pasted link saves directly with a custom title');
  const editedBookmark = () => worker(`repository.dispatch('load').then(r=>r.state.bookmarks.find(b=>b.title==='工作台标题'))`);
  const original = await editedBookmark();
  for (const [kind, url] of [['chatgpt', 'https://chatgpt.com/c/' + a], ['codex', 'codex://threads/' + b]]) {
    await click('[aria-label="编辑收藏：工作台标题"]');
    assert.equal(await panel(`document.querySelector('#editor [name="url"]').readOnly`), false);
    await panel(`document.querySelector('#editor [name="url"]').value=${JSON.stringify(url)}`);
    await click('#save-button');
    const saved = await until(editedBookmark, bookmark => bookmark?.url === url, `edit link to ${kind}`);
    assert.equal(saved.kind, kind); assert.equal(saved.categoryId, original.categoryId);
    assert.equal(saved.createdAt, original.createdAt);
    await until(() => panel(`!document.querySelector('#editor').open`), Boolean, 'edit closes');
  }
  checks.push('the real details form converts a saved link in either direction and preserves its title and category');
  await worker('connectorFixture.connected=false;connectorFixture.ports.forEach(port=>port.disconnect())');
  await click('#add-codex');
  await until(() => panel(`document.querySelector('#codex-connector').open`), Boolean, 'disconnected setup');
  await worker('connectorFixture.connected=true;connectorFixture.hold=true');
  await click('#codex-connector-retry');
  await until(() => worker(`typeof connectorFixture.release==='function'`), Boolean, 'held retry');
  await click('#codex-connector-close'); await worker('connectorFixture.release();connectorFixture.hold=false');
  await until(() => panel(`!document.querySelector('#add-codex').disabled`), Boolean, 'canceled retry settles');
  assert.equal(await panel(`document.querySelector('#editor').open||document.querySelector('#codex-connector').open`), false);
  checks.push('disconnect is rechecked and closing a pending retry suppresses its late modal transition');
  await worker('connectorFixture.old=true'); await click('#add-codex');
  await until(() => panel(`document.querySelector('#editor').open&&!!document.querySelector('[name="url"]')`), Boolean, 'legacy companion form');
  await click('#codex-connector-upgrade');
  await until(() => panel(`document.querySelector('#codex-connector').open&&!document.querySelector('#editor').open`), Boolean, 'legacy upgrade entry');
  assert.equal(await panel(`document.querySelector('#codex-connector-title').textContent`), '更新 Codex 连接器');
  await click('#codex-connector-close');
  checks.push('a connected older native host retains the link editor and has an explicit connector update action');
  // Inspect the installation modal at the same sidebar width.
  await worker('connectorFixture.connected=false;connectorFixture.ports.forEach(port=>port.disconnect())'); await click('#add-codex');
  await until(() => panel(`document.querySelector('#codex-connector').open`), Boolean, 'narrow modal');
  assert.equal(await panel(`(()=>{const d=document.querySelector('#codex-connector');return d.scrollWidth<=d.clientWidth+1 && [...d.querySelectorAll('button,a')].every(b=>b.getBoundingClientRect().right<=d.getBoundingClientRect().right)})()`), true);
  await fs.writeFile(path.join(output, 'connector-modal.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' }, session)).data, 'base64'));
  checks.push('the installation modal fits a 320px sidebar with all actions inside its bounds');
  await worker(`chrome.tabs.remove(${tab.id})`);
  const report = { passed: true, browser: version.product, extensionVersion: await worker('chrome.runtime.getManifest().version'), checks,
    download: { filename, sha256: hash(expected), bytes: expected.length }, scope: 'isolated headless Edge, production MV3/panel, synthetic native connection; downloaded production EXE tested in PlanOnly' };
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report)); return report;
}
module.exports = { run };
