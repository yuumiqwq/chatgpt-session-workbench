'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const chat = number => `https://chatgpt.com/c/${String(number).padStart(8, '0')}-abcd-4000-8000-123456789abc`;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function run({ send, runtime, until, worker, origin, version, output, loads }) {
  const steps = [];
  await worker(`chrome.storage.local.set({sessionBookmarksOnboarding:{version:1,status:'existing',step:0,hint:'off'},
    sessionBookmarksSelectedCategory:'all',sessionBookmarks:(()=>{
      let state=BookmarkModel.createCategory(BookmarkModel.emptyState(),{id:'a',name:'Snapshot category'});
      state=BookmarkModel.addBookmark(state,{url:${JSON.stringify(chat(1))},title:'Archive Chat',categoryId:'a'});
      state=BookmarkModel.addBookmark(state,{url:${JSON.stringify(chat(2))},title:'Active Chat'});
      for(let index=1;index<=2;index++)state=BookmarkModel.addBookmark(state,{kind:'dots',
        id:'dots:'+String(index).padStart(8,'0')+'-abcd-4000-8000-123456789abc',url:'https://chatgpt.com/dots/home',
        title:'Dots alias '+index,categoryId:'a',binding:{accountId:'test-account',workspaceId:'test-space'}});
      return state;
    })()})`);
  const originalTab = await worker(`chrome.tabs.create({url:${JSON.stringify(chat(1))},active:false}).then(tab=>tab.id)`);
  await until(() => worker(`repository.dispatch('reply-check',{id:'chatgpt:00000001-abcd-4000-8000-123456789abc'})`), result => result.current?.phase === 'complete', 'content observation');
  const target = await send('Target.createTarget', { url: `${origin}/panel.html` });
  const session = (await send('Target.attachToTarget', { targetId: target.targetId, flatten: true })).sessionId;
  const panel = runtime(session);
  await send('Runtime.enable', {}, session);
  await send('Emulation.setDeviceMetricsOverride', { width: 380, height: 720, deviceScaleFactor: 1, mobile: false }, session);
  await until(() => panel('document.querySelectorAll(".bookmark").length'), value => value === 4, 'initial active rows');
  const action = (name, payload = {}) => panel(`chrome.runtime.sendMessage({channel:'session-bookmarks',action:${JSON.stringify(name)},payload:${JSON.stringify(payload)}})`);
  await panel('document.querySelector(\'[aria-label="编辑收藏：Archive Chat"]\').click()');
  await worker(`globalThis.savedSet=chrome.storage.local.set.bind(chrome.storage.local);chrome.storage.local.set=async values=>{
    if(values.sessionBookmarks)throw Error('062 injected quota');return savedSet(values);
  }`);
  await panel('document.querySelector("#delete-button").click()');
  await until(() => panel('document.querySelector("#dialog-error").textContent'), value => value.includes('062 injected quota'), 'quota failure');
  assert.equal(await worker(`chrome.storage.local.get('sessionBookmarks').then(s=>s.sessionBookmarks.bookmarks.length)`), 4);
  assert.equal(await worker(`chrome.tabs.get(${originalTab}).then(()=>true,()=>false)`), true);
  await worker('chrome.storage.local.set=savedSet');
  await panel(`globalThis.savedRemove=chrome.tabs.remove.bind(chrome.tabs);chrome.tabs.remove=async()=>{throw Error('062 injected close');};document.querySelector('#delete-button').click()`);
  await until(() => panel('document.querySelector("#editor").open'), value => value === false, 'remove commit');
  await until(() => panel('document.querySelector("#status").textContent'), value => value.includes('062 injected close'), 'close failure status');
  await panel('chrome.tabs.remove=savedRemove');
  let stored = await worker(`repository.dispatch('export').then(r=>r.backup)`);
  assert.equal(stored.bookmarks.length, 3); assert.equal(stored.archive.length, 1);
  assert.deepEqual(Object.keys(stored.archive[0]).sort(), ['id', 'title', 'url', 'categoryName', 'removedAt'].sort());
  const archiveIdentity = stored.archive[0].id;
  steps.push('Real MV3 quota failure retains active record/tab; retry archives before failed tab close');
  for (let index = 1; index <= 2; index++) assert.equal((await action('remove', { id: `dots:${String(index).padStart(8, '0')}-abcd-4000-8000-123456789abc` })).ok, true);
  await action('category-rename', { id: 'a', name: 'Renamed category' }); await action('category-delete', { id: 'a' });
  await until(() => panel('document.querySelectorAll(".bookmark").length'), value => value === 1, 'active excludes archive');
  await panel('document.querySelector("#filter-unfiled").click()');
  assert.equal(await panel('document.querySelectorAll(".bookmark").length'), 1);
  await panel('document.querySelector("#filter-removed").click()');
  await until(() => panel('document.querySelector("#list-count").textContent'), value => value === '3', 'archive-only filter');
  assert.equal(await panel('document.querySelector("#list-title").textContent'), '已移除');
  assert.equal(await panel('document.querySelectorAll(".bookmark-meta")[0].textContent'), 'Snapshot category');
  assert.equal(await panel('document.querySelectorAll(".archived-bookmark .reply-marker,.archived-bookmark .close-tab,.archived-bookmark .icon-button,.archived-bookmark[draggable=true],.archived-bookmark.tab-open,.archived-bookmark.tab-active,.reply-count").length'), 0);
  assert.equal(await worker(`chrome.storage.local.get('sessionBookmarksSelectedCategory').then(s=>s.sessionBookmarksSelectedCategory)`), 'archive:removed');
  steps.push('Dots aliases archive separately; category snapshot survives rename/delete; all/unfiled exclude archive');
  await panel(`document.querySelector('[data-archive-id="${archiveIdentity}"] .bookmark-link').click()`);
  await until(() => worker(`chrome.tabs.query({}).then(t=>t.filter(tab=>tab.url===${JSON.stringify(chat(1))}).length)`), value => value === 2, 'open archive URL');
  assert.equal(await worker(`repository.dispatch('quick-check',{url:${JSON.stringify(chat(1))}}).then(r=>r.bookmarked)`), false);
  const receipt = await worker(`repository.dispatch('reply-observe',{id:'chatgpt:00000001-abcd-4000-8000-123456789abc'})`);
  assert.equal(receipt.bookmarked, false); assert.equal(receipt.accepted, false);
  const originalLoads = loads[chat(1)];
  const refresh = await worker(`sessionRefresh.run({scope:'all',windowId:${await panel('chrome.windows.getCurrent().then(w=>w.id)')}})`);
  assert.deepEqual(refresh.details.map(item => item.id), ['chatgpt:00000002-abcd-4000-8000-123456789abc']);
  assert.equal(loads[chat(1)], originalLoads);
  assert.equal(await worker(`activeRepository.dispatch('load').then(r=>Object.hasOwn(r.state,'archive'))`), false);
  steps.push('Opening history does not rebookmark; production reply and refresh services ignore archived destinations');
  await send('Page.reload', {}, session);
  await until(() => panel('document.querySelector("#filter-removed").getAttribute("aria-pressed")'), value => value === 'true', 'persistent filter');
  await until(() => panel('document.querySelector("#list-count").textContent'), value => value === '3', 'persistent archive');
  const backup = (await action('export')).backup;
  assert.equal(backup.archive.length, 3);
  await action('import', backup); await action('import', backup);
  assert.equal((await action('export')).backup.archive.length, 3);
  assert.equal((await action('restore', { version: 2, categories: [], projects: [], bookmarks: [] })).ok, true);
  assert.equal((await action('export')).backup.archive.length, 3);
  steps.push('Reopen preserves removed filter; export/import deduplicates; old backup restore preserves archive');
  await send('Target.activateTarget', { targetId: target.targetId });
  await worker(`chrome.storage.local.set({sessionBookmarks:{version:2,categories:[],projects:[],bookmarks:[],archiveRevision:'062-performance',
    archive:Array.from({length:10000},(_,index)=>({id:'archive:'+String(index).padStart(8,'0')+'-abcd-4000-8000-123456789abc',
    title:'Needle '+index+' '+('长标题 ABC ').repeat(15),url:'https://chatgpt.com/c/'+String(index).padStart(8,'0')+'-abcd-4000-8000-123456789abc',categoryName:'Snapshot category with a long original category name',removedAt:index}))}})`);
  await until(() => panel('document.querySelector("#list-count").textContent'), value => value === '10003', 'inline migration retains earlier independent history');
  await panel(`document.querySelector('#search').value='Needle';document.querySelector('#search').dispatchEvent(new Event('input',{bubbles:true}))`);
  await until(() => panel('document.querySelector("#list-count").textContent'), value => value === '10000', '10000 archive results');
  const matching = await panel(`(()=>{
    const archive=Array.from({length:10000},(_,index)=>({id:'archive:'+index,title:'Needle '+index,url:'https://chatgpt.com/',categoryName:'Snapshot',removedAt:index}));
    const samples=[];for(let index=0;index<20;index++){const start=performance.now();const matches=BookmarkModel.sortedBookmarks({archive},BookmarkModel.REMOVED,'needle');
      if(matches.length!==10000)throw Error('missing matches');samples.push(performance.now()-start);}
    samples.sort((first,second)=>first-second);return {records:10000,medianMs:samples[10],maxMs:samples.at(-1)};
  })()`);
  await panel(`document.querySelector('#search').value='Needle 9999';document.querySelector('#search').dispatchEvent(new Event('input',{bubbles:true}))`);
  assert.equal(await panel('document.querySelector("#list-count").textContent'), '10000', 'search is debounced');
  await until(() => panel('document.querySelector("#list-count").textContent'), value => value === '1', 'tail search covers full archive');
  const rendering = await panel(`(async()=>{
    const start=performance.now(),list=document.querySelector('#bookmark-list');
    return await new Promise(resolve=>{const observer=new MutationObserver(()=>{
      if(document.querySelector('#list-count').textContent==='10000' && list.querySelector('.archived-bookmark')){
        observer.disconnect();requestAnimationFrame(()=>requestAnimationFrame(()=>resolve({inputToPaintMs:performance.now()-start,renderedRows:list.querySelectorAll('.archived-bookmark').length,total:document.querySelector('#list-count').textContent})));}
    });observer.observe(document.querySelector('main'),{childList:true,subtree:true,characterData:true});
    document.querySelector('#search').value='Needle';document.querySelector('#search').dispatchEvent(new Event('input',{bubbles:true}));});
  })()`);
  assert.ok(rendering.renderedRows < 50); assert.equal(rendering.total, '10000');
  assert.ok(rendering.inputToPaintMs < 1500); assert.ok(matching.maxMs < 1000);
  const layouts = [];
  for (const width of [240, 260, 320, 380, 520]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 720, deviceScaleFactor: 1, mobile: false }, session);
    await pause(80);
    const layout = await panel(`({width:innerWidth,overflow:document.documentElement.scrollWidth>innerWidth,rows:document.querySelectorAll('.archived-bookmark').length,
      filters:[...document.querySelectorAll('.filter-button')].map(button=>({text:button.textContent,left:button.getBoundingClientRect().left,right:button.getBoundingClientRect().right})),
      rowGeometry:[...document.querySelectorAll('.archived-bookmark')].map(row=>({height:row.getBoundingClientRect().height,top:row.getBoundingClientRect().top,contentHeight:row.querySelector('.bookmark-copy').getBoundingClientRect().height}))})`);
    assert.equal(layout.overflow, false); assert.ok(layout.rows < 50);
    assert.ok(layout.filters.every(filter => filter.left >= 0 && filter.right <= width));
    assert.ok(layout.rowGeometry.every((row,index) => row.height === 76 && row.contentHeight <= 62 && (!index || Math.abs(row.top - layout.rowGeometry[index-1].top - 80) < .1)));
    layouts.push(layout);
    const screenshot = await send('Page.captureScreenshot', { format: 'png' }, session);
    await fs.writeFile(path.join(output, `archive-${width}.png`), Buffer.from(screenshot.data, 'base64'));
  }
  await panel('document.querySelector(".archived-bookmark .bookmark-link").focus()');
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'End', code: 'End', windowsVirtualKeyCode: 35 }, session);
  await until(() => panel('document.activeElement.dataset.archiveIndex'), value => value === '9999', 'keyboard End reaches last match');
  assert.ok((await panel('document.activeElement.closest(".archived-bookmark").querySelector(".bookmark-title").textContent')).startsWith('Needle 0 '));
  for (let index = 0; index < 22; index++) await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', modifiers: 8, windowsVirtualKeyCode: 9 }, session);
  assert.equal(await panel('document.activeElement.dataset.archiveIndex'), '9977');
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 }, session);
  assert.equal(await panel('document.activeElement.dataset.archiveIndex'), '0');
  for (const [key,code] of [['ArrowDown',40],['PageDown',34],['PageUp',33],['ArrowUp',38]]) {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key, windowsVirtualKeyCode: code }, session);
  }
  assert.equal(await panel('document.activeElement.dataset.archiveIndex'), '0');
  await panel('document.querySelector("#bookmark-list").scrollTop=800000');
  await until(() => panel('!!document.querySelector(\'[data-archive-index="9999"]\')'), Boolean, 'scroll reaches last match');
  const scroll = await panel(`(()=>{const list=document.querySelector('#bookmark-list'),last=document.querySelector('[data-archive-index="9999"]').closest('.archived-bookmark');
    return {scrollTop:list.scrollTop,scrollHeight:list.scrollHeight,lastBottom:last.getBoundingClientRect().bottom,viewportBottom:list.getBoundingClientRect().bottom};})()`);
  assert.ok(scroll.lastBottom <= scroll.viewportBottom);
  steps.push('10000 full matches render in bounded DOM; offscreen search, scroll, End/Home and Shift+Tab cross virtual windows');
  stored = await worker(`repository.dispatch('export').then(r=>r.backup)`);
  assert.equal(stored.archive.length, 10003); assert.equal(stored.bookmarks.length, 0);
  const storageCost = await worker(`(async()=>{
    await repository.dispatch('add',{url:${JSON.stringify(chat(88888))},title:'Storage performance fixture'});
    const before=JSON.stringify((await chrome.storage.local.get('sessionBookmarksRemoved')).sessionBookmarksRemoved);
    const get=chrome.storage.local.get.bind(chrome.storage.local),set=chrome.storage.local.set.bind(chrome.storage.local);
    const cost={commits:0,reads:0,writes:0,readBytes:0,writeBytes:0,archiveReads:0,archiveWrites:0};
    chrome.storage.local.get=async keys=>{const result=await get(keys);cost.reads++;cost.readBytes+=new TextEncoder().encode(JSON.stringify(result)).length;
      if([keys].flat().includes('sessionBookmarksRemoved'))cost.archiveReads++;return result;};
    chrome.storage.local.set=async values=>{cost.writes++;cost.writeBytes+=new TextEncoder().encode(JSON.stringify(values)).length;
      if(values.sessionBookmarksRemoved || values.sessionBookmarks?.archive)cost.archiveWrites++;return set(values);};
    const start=performance.now();
    try {for(let index=0;index<60;index++){
      const id='chatgpt:00088888-abcd-4000-8000-123456789abc';
      await repository.dispatch('load',{activeOnly:true});const check=await repository.dispatch('reply-check',{id});
      const result=await repository.dispatch('reply-observe',{id,author:'assistant',phase:index%2?'complete':'generating',messageId:'a',userMessageId:'u',userMessageIds:['u'],baseRevision:check.revision,observedAt:index+1});
      if(!result.accepted)throw Error('missing actual commit');cost.commits++;
    }} finally {chrome.storage.local.get=get;chrome.storage.local.set=set;}
    cost.elapsedMs=performance.now()-start;
    cost.historyUnchanged=before===JSON.stringify((await get('sessionBookmarksRemoved')).sessionBookmarksRemoved);
    return cost;
  })()`);
  assert.equal(storageCost.commits, 60); assert.equal(storageCost.archiveReads, 0); assert.equal(storageCost.archiveWrites, 0);
  assert.equal(storageCost.historyUnchanged, true); assert.ok(storageCost.writeBytes < 100000);
  steps.push('Real Chrome storage: 60 changed reply commits never read or rewrite 10003 archived entries');
  return { passed: true, browser: version.product, userAgent: version.userAgent, steps, matching, rendering, layouts, scroll, storageCost };
}
module.exports = { run };
if (require.main === module) {
  process.env.WORKBENCH_REMOVED_062 = '1';
  process.env.WORKBENCH_BROWSER_OUTPUT ||= path.resolve(__dirname, '../codex-generated/task-062/browser');
  require('./session-refresh-mv3.cjs');
}
