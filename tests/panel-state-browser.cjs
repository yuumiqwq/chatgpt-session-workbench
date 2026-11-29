'use strict';
const assert = require('node:assert/strict');
module.exports = async ({ command, evaluate, waitFor, shot, viewport, layout, click, results }) => {
  const chat = n => `https://chatgpt.com/c/${String(n).padStart(8,'0')}-abcd-4000-8000-123456789abc`;
  const item = n => `[data-bookmark-id="chatgpt:${String(n).padStart(8,'0')}-abcd-4000-8000-123456789abc"]`;
  await evaluate(`setTestRaw(BookmarkModel.addBookmark(readTestState(),{url:'codex://threads/aaaaaaaa-abcd-4000-8000-123456789abc',title:'本地 Codex 会话',categoryId:'a'},6))`);
  await waitFor('document.querySelectorAll(".bookmark").length === 7');
  const raw = await evaluate('readTestState()');
  const backup = await evaluate('readTestBackup()');
  await evaluate(`testTabs=[
    {id:1,windowId:10,active:true,url:${JSON.stringify(chat(5).replace('/c/','/g/g-test/c/')+'?x=1')}},
    {id:2,windowId:11,active:false,discarded:true,url:${JSON.stringify(chat(4))}},
    {id:3,windowId:11,active:true,url:${JSON.stringify(chat(3))}},
    {id:4,windowId:10,active:false,url:'codex://threads/aaaaaaaa-abcd-4000-8000-123456789abc'}
  ];testFocusedWindow=10;chrome.tabs.onCreated.emit();`);
  await waitFor('document.querySelectorAll(".tab-open").length === 3');
  assert.equal(await evaluate(`document.querySelector('${item(5)}').classList.contains('tab-active')`),true);
  assert.equal(await evaluate(`document.querySelector('a[href^="codex:"]').closest('.bookmark').classList.contains('tab-open')`),false);
  for (const width of [260,320,380,520]) {
    await viewport(width,width<=320?568:800);await layout();await shot(`highlight-${width}.png`);
  }
  await viewport(320,568);
  await evaluate(`globalThis.originalRows=[...document.querySelectorAll('.bookmark')];globalThis.focusedBookmark=document.querySelector('${item(4)} .bookmark-link');focusedBookmark.focus({preventScroll:true});document.querySelector('#bookmark-list').scrollTop=90;globalThis.previousScroll=document.querySelector('#bookmark-list').scrollTop;testFocusedWindow=11;chrome.windows.onFocusChanged.emit(11);`);
  await waitFor(`document.querySelector('${item(3)}').classList.contains('tab-active')`);
  assert.equal(await evaluate('document.activeElement === focusedBookmark'),true);
  assert.equal(await evaluate('document.querySelector("#bookmark-list").scrollTop === previousScroll'),true);
  assert.equal(await evaluate('Array.from(document.querySelectorAll(".bookmark")).every((row,i)=>row===originalRows[i])'),true);
  await evaluate('testTabs[2].active=false;testTabs[1].active=true;chrome.tabs.onActivated.emit({tabId:2,windowId:11})');
  await waitFor(`document.querySelector('${item(4)}').classList.contains('tab-active')`);
  await evaluate(`testTabs[0].url='https://example.com/';chrome.tabs.onUpdated.emit(1,{url:'https://example.com/'})`);
  await waitFor(`!document.querySelector('${item(5)}').classList.contains('tab-open')`);
  await evaluate('testTabs.splice(1,1);chrome.tabs.onRemoved.emit(2)');
  await waitFor('document.querySelectorAll(".tab-open").length === 1 && !document.querySelector(".tab-active")');
  await evaluate('testTabError="query";chrome.tabs.onUpdated.emit()');
  await waitFor('document.querySelectorAll(".tab-open").length === 0');
  assert.equal(await evaluate('document.querySelector("#status").textContent'),'');
  await evaluate('testTabError="";chrome.tabs.onCreated.emit()');
  await waitFor('document.querySelectorAll(".tab-open").length === 1');
  assert.deepEqual(await evaluate('readTestState()'),raw);
  results.push('Opened/active ChatGPT highlights follow create/update/remove/activation/window focus; UUID variants and discarded tabs match, Codex excluded; query failure graceful; DOM, focus and scroll preserved');

  for (const [selected,selector] of [['a','[data-category-id="a"] .category-button'],['unfiled','#filter-unfiled'],['all','#filter-all']]) {
    await click(selector);await waitFor(`readTestSelection() === '${selected}'`);
    await command('Page.reload');await waitFor('document.querySelector("#new-category") && !document.querySelector("#new-category").disabled');
    assert.equal(await evaluate(selected==='a' ? 'document.querySelector(".category-row.active").dataset.categoryId' : `document.querySelector('#filter-${selected}').getAttribute('aria-pressed')`),selected==='a'?'a':'true');
    assert.deepEqual(await evaluate('readTestState()'),raw);assert.deepEqual(await evaluate('readTestBackup()'),backup);
  }
  await click('[data-category-id="a"] .category-button');
  const delayed = await command('Page.addScriptToEvaluateOnNewDocument',{source:'globalThis.delaySelectionRead=true;'});
  await command('Page.reload');await waitFor('typeof releaseSelectionRead === "function"');
  await click('#filter-unfiled');await waitFor('readTestSelection() === "unfiled"');
  await evaluate('releaseSelectionRead()');await waitFor('!document.querySelector("#new-category").disabled');
  assert.equal(await evaluate('document.querySelector("#filter-unfiled").getAttribute("aria-pressed")'),'true');
  await command('Page.removeScriptToEvaluateOnNewDocument',{identifier:delayed.identifier});
  await click('[data-category-id="a"] .category-button');
  await evaluate('testDispatch("category-create",{name:"刷新时保持筛选"})');
  await waitFor('readTestState().categories.length === 5');
  assert.equal(await evaluate('document.querySelector(".category-row.active").dataset.categoryId'),'a');
  await evaluate('testDispatch("category-delete",{id:"a"})');
  await waitFor('readTestSelection() === "all" && document.querySelector("#filter-all").getAttribute("aria-pressed") === "true"');
  assert.equal(await evaluate('readTestState().bookmarks.length'),7);
  await command('Page.reload');await waitFor('document.querySelector("#new-category") && !document.querySelector("#new-category").disabled');
  assert.equal(await evaluate('document.querySelector("#filter-all").getAttribute("aria-pressed")'),'true');
  assert.deepEqual(await evaluate('readTestBackup()'),backup);
  results.push('Category/All/Unfiled survive panel recreation with independent key; delayed initialization respects newer user selection; data refresh preserves selection and deletion falls back to All; bookmark/legacy backup untouched');
};
