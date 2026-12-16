'use strict';
const assert = require('node:assert/strict');

exports.run = async ({ send, runtime, until, worker, origin, chat, version }) => {
  await worker('chrome.storage.local.set({sessionBookmarks:BookmarkModel.emptyState(),sessionBookmarksOnboarding:{version:3,status:"existing",step:0,part:0,hint:"off"}})');
  await worker(`repository.dispatch('add', { url: ${JSON.stringify(chat(1))}, title: '默认收藏' })`);

  async function openPanel() {
    const { targetId } = await send('Target.createTarget', { url: `${origin}/panel.html` });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    return { sessionId, evaluate: runtime(sessionId) };
  }
  const { evaluate, sessionId } = await openPanel();
  const { evaluate: otherPanel } = await openPanel();
  const titles = read => read('[...document.querySelectorAll(".bookmark-title")].map(node => node.textContent)');
  await until(() => titles(evaluate), list => list.includes('默认收藏'), 'existing default library');
  await until(() => titles(otherPanel), list => list.includes('默认收藏'), 'second panel default library');

  await evaluate('document.querySelector("#settings-toggle").click()');
  assert.deepEqual(await evaluate(`(() => {
    const button = document.querySelector('#library-new');
    return { heading: !!document.querySelector('label[for="library-select"]'), text: button.textContent.trim(), icon: button.querySelector('use')?.getAttribute('href') };
  })()`), { heading: false, text: '', icon: '#i-plus' });
  await evaluate('document.querySelector("#library-new").click()');
  assert.deepEqual(await evaluate('[...document.querySelector("#library-select").options].map(option=>option.textContent)'), ['默认库']);
  await send('Emulation.setDeviceMetricsOverride', { width: 260, height: 740, deviceScaleFactor: 1, mobile: false }, sessionId);
  assert.deepEqual(await evaluate(`(() => {
    const opener = document.querySelector('#library-new').getBoundingClientRect();
    const bubble = document.querySelector('#library-form').getBoundingClientRect();
    const confirm = document.querySelector('#library-confirm');
    return { anchored: bubble.top > opener.bottom && bubble.right === opener.right && bubble.left >= 0, focus: document.activeElement.id,
      text: confirm.textContent.trim(), icon: confirm.querySelector('use')?.getAttribute('href') };
  })()`), { anchored: true, focus: 'library-name', text: '', icon: '#i-check' });
  await evaluate(`document.querySelector('#library-name').dispatchEvent(new KeyboardEvent('keydown', { key:'Escape', bubbles:true, cancelable:true }))`);
  assert.equal(await evaluate('document.querySelector("#library-form").hidden && document.querySelector("#settings").open'), true);
  await evaluate('document.querySelector("#library-new").click(); document.querySelector("#library-name").value = "备用账号"; document.querySelector("#library-confirm").click()');
  const id = await until(() => evaluate('document.querySelector("#library-select").value'), value => value && value !== 'default', 'new library selected');
  await until(() => evaluate('document.querySelector("#settings").open'), open => !open, 'creation returns to the new library');
  await until(() => titles(evaluate), list => list.length === 0, 'new library starts empty');
  await until(() => titles(otherPanel), list => list.length === 0, 'other panel switches to the new library');

  const add = await evaluate(`chrome.runtime.sendMessage({channel:'session-bookmarks', action:'add', libraryRevision:1, payload:{url:${JSON.stringify(chat(2))}, title:'备用收藏'}})`);
  assert.equal(add.ok, true);
  await until(() => titles(evaluate), list => list.includes('备用收藏'), 'new bookmark');
  await until(() => titles(otherPanel), list => list.includes('备用收藏'), 'new bookmark appears in both panels');
  assert.equal((await evaluate(`chrome.runtime.sendMessage({channel:'session-bookmarks', action:'remove', libraryRevision:0, payload:{id:${JSON.stringify(add.state.bookmarks[0].id)}}})`)).ok, false);

  const select = async libraryId => {
    await evaluate(`(() => { const menu = document.querySelector('#library-select'); menu.value = ${JSON.stringify(libraryId)}; menu.dispatchEvent(new Event('change')); })()`);
  };
  await evaluate('document.querySelector("#settings-toggle").click()');
  await until(() => evaluate('document.querySelector("#auto-group").disabled'), disabled => !disabled, 'settings respond in the new library');
  await evaluate('document.querySelector("#auto-group").click()');
  await until(() => worker('chrome.storage.local.get("sessionBookmarksAutoGroup").then(values => values.sessionBookmarksAutoGroup)'), value => value === false, 'setting is saved in the new library');
  await select('default');
  await until(() => titles(evaluate), list => list.join() === '默认收藏', 'original library restored');
  await until(() => titles(otherPanel), list => list.join() === '默认收藏', 'other panel restores original library');
  await select(id);
  await until(() => titles(evaluate), list => list.join() === '备用收藏', 'second library restored');

  await send('Page.reload', {}, sessionId);
  await until(() => titles(evaluate), list => list.join() === '备用收藏', 'selected library persists after panel reload');
  const originalWorker = (await send('Target.getTargets')).targetInfos.find(item => item.url === `${origin}/background.js`);
  await worker('setTimeout(() => chrome.runtime.reload(), 50)');
  await until(async () => (await send('Target.getTargets')).targetInfos.find(item => item.url === `${origin}/background.js` &&
    item.targetId !== originalWorker.targetId), Boolean, 'extension worker restarts');
  const { evaluate: afterRestart } = await openPanel();
  await until(() => titles(afterRestart), list => list.join() === '备用收藏', 'selected library persists after worker restart');
  return { browser: version.product, passed: ['default library', 'icon-only creation bubble', 'confirmation enters empty library', 'settings in the new library', 'two-panel synchronization', 'stale request rejection', 'switch back and reload', 'worker restart'] };
};
