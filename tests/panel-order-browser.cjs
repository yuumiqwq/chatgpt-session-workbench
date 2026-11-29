'use strict';
const assert = require('node:assert/strict');
module.exports = async ({ evaluate, waitFor, shot, viewport, layout, click, fill, results }) => {
  await viewport(260,568);
  await click('#filter-all');
  await evaluate(`(() => {
    let s=BookmarkModel.emptyState();
    for(const id of ['a','b']) s=BookmarkModel.createCategory(s,{id,name:'类别 '+id});
    for(let i=0;i<18;i++) s=BookmarkModel.addBookmark(s,{url:'https://chatgpt.com/c/'+String(i).padStart(8,'0')+'-abcd-4000-8000-123456789abc',title:'排序会话 '+i,categoryId:i===17?'b':i===16?null:'a'},i);
    const id=n=>'chatgpt:'+String(n).padStart(8,'0')+'-abcd-4000-8000-123456789abc';
    s=BookmarkModel.createProject(s,{id:'p',name:'项目 P',sourceId:id(0),targetId:id(1)});
    s=BookmarkModel.joinProject(s,{id:id(2),projectId:'p'});
    s=BookmarkModel.createProject(s,{id:'q',name:'项目 Q',sourceId:id(3),targetId:id(4)});
    s=BookmarkModel.addBookmark(s,{url:'codex://threads/aaaaaaaa-abcd-4000-8000-123456789abc',title:'本地会话',categoryId:'a'},20);
    testTabs=[];testActiveTabs=testTabs;chrome.tabs.onRemoved.emit();
    globalThis.orderKey=node=>node.dataset.projectId || (node.dataset.bookmarkId.startsWith('codex:')?'codex':Number(node.dataset.bookmarkId.slice(8,16)));
    globalThis.topOrder=()=>[...document.querySelector('#bookmark-list').children].map(orderKey);
    globalThis.memberOrder=project=>[...document.querySelector('[data-project-id='+project+']').querySelectorAll('.bookmark')].map(orderKey);
    globalThis.orderRow=n=>document.querySelector('[data-bookmark-id="'+id(n)+'"]');
    globalThis.orderTab=(n,windowId=1)=>({id:n+windowId*100,windowId,active:false,url:'https://chatgpt.com/c/'+String(n).padStart(8,'0')+'-abcd-4000-8000-123456789abc'});
    return setTestRaw(s);
  })()`);
  await waitFor('document.querySelectorAll(".bookmark").length===19 && !document.querySelector(".tab-open")');
  const original = await evaluate('readTestState()');
  const base = ['codex',17,16,15,14,13,12,11,10,9,8,7,6,5,'q','p'];
  assert.deepEqual(await evaluate('topOrder()'),base);
  const expected = (opened, order=base) => [...opened.filter(id=>order.includes(id)),...order.filter(id=>!opened.includes(id))];
  const preserve = async () => evaluate(`(() => {
    globalThis.orderNodes=[...document.querySelectorAll('.bookmark,.session-project')];
    globalThis.orderFocus=orderRow(0).querySelector('.bookmark-link');orderFocus.focus({preventScroll:true});
    document.querySelector('#bookmark-list').scrollTop=180;globalThis.orderScroll=document.querySelector('#bookmark-list').scrollTop;
  })()`);
  const preserved = async () => {
    // Let browser layout/scroll anchoring complete before checking the saved position.
    await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    assert.deepEqual(await evaluate(`[
      orderNodes.every(n=>n.isConnected && document.querySelector(n.dataset.projectId?'[data-project-id="'+n.dataset.projectId+'"]':'[data-bookmark-id="'+n.dataset.bookmarkId+'"]')===n),
      document.activeElement===orderFocus,document.querySelector('#bookmark-list').scrollTop===orderScroll,orderScroll>0
    ]`),[true,true,true,true]);
  };
  await preserve();
  await evaluate('testTabs=[orderTab(0),orderTab(3),orderTab(5),orderTab(0,2)];testTabs[0].active=true;testFocusedWindow=1;for(const tab of testTabs)chrome.tabs.onCreated.emit(tab);testTabs.reverse()');
  await waitFor('document.querySelectorAll(".tab-open").length===3');
  assert.deepEqual(await evaluate('topOrder()'),expected(['p','q',5]));
  assert.deepEqual(await evaluate('memberOrder("p")'),[0,2,1]);
  assert.deepEqual(await evaluate('memberOrder("q")'),[3,4]);
  await preserved();
  for(const width of [260,320,380,520]) {
    await viewport(width,width<=320?568:800);await layout();
    assert.equal(await evaluate('Array.from(document.querySelectorAll(".session-project,.bookmark")).every(n=>n.scrollWidth<=n.clientWidth && n.getBoundingClientRect().right<=innerWidth && n.getBoundingClientRect().left>=0)'),true);
    await evaluate('document.querySelector("#bookmark-list").scrollTop=0');
    await shot('open-order-'+width+'.png');
  }
  await viewport(260,568);await preserve();
  await evaluate('testTabs.find(t=>t.id===100).active=false;testTabs.find(t=>t.id===103).active=true;chrome.tabs.onActivated.emit()');
  await waitFor('orderRow(3).classList.contains("tab-active")');
  assert.deepEqual(await evaluate('topOrder()'),expected(['p','q',5]));await preserved();
  await evaluate('testTabs.find(t=>t.id===200).active=true;testFocusedWindow=2;chrome.windows.onFocusChanged.emit(2)');
  await waitFor('orderRow(0).classList.contains("tab-active")');
  assert.deepEqual(await evaluate('topOrder()'),expected(['p','q',5]));await preserved();

  await evaluate('testTabs=testTabs.filter(t=>t.id!==100);chrome.tabs.onRemoved.emit(100)');
  await waitFor('topOrder()[0]==="q"');
  assert.deepEqual(await evaluate('topOrder()'),expected(['q',5,'p']));await preserved();

  // Exercise insertBefore fallback as well as modern Edge's state-preserving moveBefore.
  await evaluate('document.querySelector("#bookmark-list").moveBefore=undefined;document.querySelectorAll(".session-project").forEach(n=>n.moveBefore=undefined);testTabs=testTabs.filter(t=>t.id!==103);chrome.tabs.onRemoved.emit(103)');
  await waitFor('!orderRow(3).classList.contains("tab-open")');
  assert.deepEqual(await evaluate('topOrder()'),expected([5,'p']));
  assert.deepEqual(await evaluate('memberOrder("q")'),[4,3]);await preserved();
  await evaluate('testTabs.find(t=>t.id===105).url="https://example.com/";chrome.tabs.onUpdated.emit(105)');
  await waitFor('!orderRow(5).classList.contains("tab-open")');
  assert.deepEqual(await evaluate('topOrder()'),expected(['p']));await preserved();

  // Sorting is deferred throughout a drag, then uses the newest snapshot on dragend.
  await evaluate('globalThis.orderDrag=new DataTransfer();orderRow(1).dispatchEvent(new DragEvent("dragstart",{bubbles:true,dataTransfer:orderDrag}));testTabs.push(orderTab(3));chrome.tabs.onCreated.emit()');
  await waitFor('orderRow(3).classList.contains("tab-open")');
  assert.deepEqual(await evaluate('topOrder()'),expected(['p']));
  assert.deepEqual(await evaluate('memberOrder("q")'),[4,3]);
  await evaluate('orderRow(1).dispatchEvent(new DragEvent("dragend",{bubbles:true,dataTransfer:orderDrag}))');
  assert.deepEqual(await evaluate('topOrder()'),expected(['p','q']));
  assert.deepEqual(await evaluate('memberOrder("q")'),[3,4]);await preserved();
  // Let the existing post-drag click suppression expire before selecting categories.
  await evaluate('new Promise(resolve=>setTimeout(resolve,220))');
  await click('[data-category-id=a] .category-button');
  const categoryBase = base.filter(id=>id!==17 && id!==16);
  assert.deepEqual(await evaluate('topOrder()'),expected(['p','q'],categoryBase));
  await click('[data-category-id=b] .category-button');assert.deepEqual(await evaluate('topOrder()'),[17]);
  await click('#filter-unfiled');assert.deepEqual(await evaluate('topOrder()'),[16]);
  await click('#filter-all');
  await fill('#search','排序会话 1');
  await waitFor('topOrder().length === 9 && document.querySelectorAll(".session-project").length === 1');
  assert.deepEqual(await evaluate('topOrder()'),['p',17,16,15,14,13,12,11,10]);
  assert.deepEqual(await evaluate('memberOrder("p")'),[1]);
  assert.equal(await evaluate('document.querySelectorAll(".session-project").length'),1);
  await fill('#search','');
  await waitFor(`JSON.stringify(topOrder()) === ${JSON.stringify(JSON.stringify(expected(['p','q'])))}`);
  assert.deepEqual(await evaluate('topOrder()'),expected(['p','q']));
  await preserve();
  await evaluate('testTabs=testTabs.filter(t=>t.id!==200);chrome.tabs.onRemoved.emit(200)');
  await waitFor('!orderRow(0).classList.contains("tab-open")');
  assert.deepEqual(await evaluate('topOrder()'),expected(['q']));
  assert.deepEqual(await evaluate('memberOrder("p")'),[2,1,0]);await preserved();
  await evaluate('testTabs=[];chrome.tabs.onRemoved.emit()');
  await waitFor('!document.querySelector(".tab-open")');
  assert.deepEqual(await evaluate('topOrder()'),base);await preserved();
  assert.deepEqual(await evaluate('readTestState()'),original);
  // Reopening joins the end of the open region; activity updates only reorder unopened entries.
  await evaluate('testTabs=[orderTab(5),orderTab(0)];for(const tab of testTabs)chrome.tabs.onCreated.emit(tab)');
  await waitFor('document.querySelectorAll(".tab-open").length===2');
  assert.deepEqual(await evaluate('topOrder()'),expected([5,'p']));
  await evaluate(`(() => {const s=readTestState();s.bookmarks.find(b=>b.id===orderRow(0).dataset.bookmarkId).lastConversationAt=9000;s.bookmarks.find(b=>b.id===orderRow(7).dataset.bookmarkId).activityAt=8000;return setTestRaw(s);})()`);
  await waitFor('topOrder()[2]===7');
  assert.deepEqual((await evaluate('topOrder()')).slice(0,3),[5,'p',7]);
  await evaluate('testTabs=testTabs.filter(t=>t.id!==100);chrome.tabs.onRemoved.emit(100)');
  await waitFor('!orderRow(0).classList.contains("tab-open")');
  assert.deepEqual((await evaluate('topOrder()')).slice(0,3),[5,'p',7]);
  assert.deepEqual(await evaluate('memberOrder("p")'),[0,2,1]);
  await evaluate('testTabs.push(orderTab(0));chrome.tabs.onCreated.emit(testTabs.at(-1))');
  await waitFor('orderRow(0).classList.contains("tab-open")');
  assert.deepEqual((await evaluate('topOrder()')).slice(0,3),[5,'p',7]);
  await evaluate('testTabs=[];chrome.tabs.onRemoved.emit()');
  await waitFor('!document.querySelector(".tab-open")');
  assert.deepEqual((await evaluate('topOrder()')).slice(0,2),['p',7]);
  results.push('Open-order regression: first-open event order wins over tab query order, chat activity, activation and focus; oldest surviving duplicate determines project/member priority; last-close and reopen handled; category/title filters including hidden open members; Codex unopened and real activity fields used only in unopened region');
  results.push('All five tab/window events update existing DOM; node identity, keyboard focus and nonzero scroll preserved across actual reorders and insertBefore fallback; drag defers ordering until dragend; four viewport screenshots and no overflow; storage unchanged');
};
