'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sortByOpen, createTabTracker } = require('../navigation.js');
const { event } = require('./dom-fixture.cjs');
const chat = n => `chatgpt:${n}`;
const make = (baseIndex, bookmarkIds) => ({ baseIndex, bookmarkIds });

test('opened groups use tab opening order, independent of base order and chat activity', () => {
  const items = Array.from({length:6}, (_, i) => make(i, [chat(i)]));
  const openOrder = new Map([[chat(4),1],[chat(1),2],[chat(3),3]]);
  items[1].activityAt=999;items[4].activityAt=1;
  const sorted = sortByOpen([...items].reverse(), openOrder);
  assert.deepEqual(sorted.map(i => i.baseIndex), [4,1,3,0,2,5]);
  assert.deepEqual(sortByOpen(sorted, new Map()).map(i=>i.baseIndex), [1,4,0,2,3,5]);
  assert.deepEqual(items.map(i => i.baseIndex), [0,1,2,3,4,5]);
  assert.equal(sorted[0], items[4]);
});

test('projects remain whole and use any open member, including hidden matches', () => {
  const items = [make(0,['codex:0']), make(1,[chat(1)]), make(2,[chat(2),chat(3)]), make(4,[chat(4),chat(5)])];
  assert.deepEqual(sortByOpen(items, new Map([['codex:0',0],[chat(3),2],[chat(5),1]])).map(i=>i.baseIndex), [0,4,2,1]);
  assert.deepEqual(items[2].bookmarkIds, [chat(2),chat(3)]);
  assert.deepEqual(sortByOpen(items.slice(0,3),new Map([[chat(3),1]])).map(i=>i.baseIndex),[2,0,1]);
});

test('a manually opened Codex thread shares tab opening order and rejoins at the end on reopen', async () => {
  const id = n => `chatgpt:${String(n).padStart(8,'0')}-abcd-4000-8000-123456789abc`;
  const makeTab = n => ({id:n,url:'https://chatgpt.com/c/'+id(n).slice(8)});
  const codex = 'codex:00000003-abcd-4000-8000-123456789abc', opened = new Map([[codex,'first']]);
  const created = event(), tabs = [makeTab(1)];
  let snapshot;
  const tracker = createTabTracker({tabs:{query:async()=>tabs,onCreated:created}},value=>snapshot=value);
  const items = [make(0,[id(2)]),make(1,[codex]),make(2,[id(1)])];
  const positions = ids => sortByOpen(items,tracker.includeOpenedCodex(snapshot.openOrder,ids)).map(item=>item.baseIndex);
  try {
    await tracker.refresh();
    assert.deepEqual(positions(opened),[2,1,0]);
    tabs.push(makeTab(2));
    await created.emit(tabs.at(-1));
    await tracker.refresh();
    assert.deepEqual(positions(opened),[2,1,0]);
    assert.deepEqual([...snapshot.openIds],[id(1),id(2)]);
    opened.set(codex,'reopened');
    assert.deepEqual(positions(opened),[2,0,1]);
    assert.deepEqual(positions(new Map()),[2,0,1]);
    await tracker.refresh();
    assert.deepEqual(positions(opened),[2,0,1]);
  } finally { tracker.destroy(); }
});

test('equal base positions are stable and empty inputs are supported', () => {
  const items = [make(0,[chat(1)]),make(0,[chat(2)])];
  assert.deepEqual(sortByOpen(items,new Map([[chat(1),1],[chat(2),1]])),items);
  assert.deepEqual(sortByOpen([],new Map()),[]);
});

test('tracker retains first-seen order across snapshots, focus, activation, URL updates and query failures', async () => {
  const url=n=>`https://chatgpt.com/c/${String(n).padStart(8,'0')}-abcd-4000-8000-123456789abc`;
  const id=n=>`chatgpt:${String(n).padStart(8,'0')}-abcd-4000-8000-123456789abc`;
  const events=Array.from({length:5},()=>event());
  let tabs=[{id:10,url:url(1),windowId:1,active:true},{id:11,url:url(2),windowId:2,active:true}];
  let snapshot, fail=false, focused=1;
  const browser={tabs:{query:async()=>{if(fail)throw Error('query');return tabs;},onCreated:events[0],onUpdated:events[1],onRemoved:events[2],onActivated:events[3]},windows:{getLastFocused:async()=>({id:focused}),onFocusChanged:events[4]}};
  const tracker=createTabTracker(browser,s=>snapshot=s);
  const ordered=()=>[...snapshot.openOrder].sort((a,b)=>a[1]-b[1]).map(([key])=>key);
  const emit=async(i,...args)=>{await events[i].emit(...args);await new Promise(resolve=>setTimeout(resolve,75));};
  try {
    await tracker.refresh();assert.deepEqual(ordered(),[id(1),id(2)]);
    const original=[...snapshot.openOrder];
    tabs.reverse();focused=2;await emit(4,2);assert.deepEqual(ordered(),[id(1),id(2)]);
    await emit(3,{tabId:11});await emit(1,11,{title:'new message'});
    for(const [key,order] of original)assert.equal(snapshot.openOrder.get(key),order);
    fail=true;await tracker.refresh();assert.equal(snapshot.openIds.size,0);
    fail=false;await tracker.refresh();assert.deepEqual(ordered(),[id(1),id(2)]);
    // Creation event order wins even if tabs.query returns a different visual tab order.
    const late={id:12,url:url(3),windowId:1}, duplicate={id:13,url:url(1),windowId:2};
    tabs.unshift(duplicate,late);await events[0].emit(late);await emit(0,duplicate);
    assert.deepEqual(ordered(),[id(1),id(2),id(3)]);
    tabs=tabs.filter(t=>t.id!==10);await emit(2,10);
    assert.deepEqual(ordered(),[id(2),id(3),id(1)]);
    tabs=tabs.filter(t=>t.id!==13);await emit(2,13);assert.equal(snapshot.openIds.has(id(1)),false);
    const reopened={id:14,url:url(1),windowId:1};tabs.unshift(reopened);await emit(0,reopened);
    assert.deepEqual(ordered(),[id(2),id(3),id(1)]);
    const blank={id:15,url:'about:blank',windowId:1};tabs.unshift(blank);await emit(0,blank);
    blank.pendingUrl=url(4);await emit(1,15,{url:blank.pendingUrl});
    assert.deepEqual(ordered(),[id(2),id(3),id(1),id(4)]);
    const second=tabs.find(t=>t.id===11);second.url='https://example.com/';await emit(1,11,{url:second.url});
    second.url=url(2);await emit(1,11,{url:second.url});
    assert.deepEqual(ordered(),[id(3),id(1),id(4),id(2)]);
  } finally { tracker.destroy(); }
});

test('creation during initial query invalidates old snapshot; existing tabs precede event-observed new tabs', async () => {
  const created=event();let release,count=0,snapshot;
  const old={id:1,url:'https://chatgpt.com/c/11111111-abcd-4000-8000-123456789abc'};
  const fresh={id:2,url:'https://chatgpt.com/c/22222222-abcd-4000-8000-123456789abc'};
  const tracker=createTabTracker({tabs:{onCreated:created,query:()=>++count===1?new Promise(r=>release=r):Promise.resolve([fresh,old])}},s=>snapshot=s);
  try {
    const first=tracker.refresh();await created.emit(fresh);release([old]);await first;
    assert.equal(snapshot,undefined);
    await new Promise(resolve=>setTimeout(resolve,80));
    assert.ok(snapshot.openOrder.get('chatgpt:11111111-abcd-4000-8000-123456789abc') < snapshot.openOrder.get('chatgpt:22222222-abcd-4000-8000-123456789abc'));
  } finally {tracker.destroy();}
});

test('closing a duplicate in another window keeps priority until the last matching tab closes', async () => {
  const uuid = '12345678-abcd-4000-8000-123456789abc';
  let tabs = [1,2].map(windowId=>({id:windowId,windowId,active:true,url:`https://chatgpt.com/c/${uuid}`}));
  let snapshot;
  const removed=event();
  const tracker=createTabTracker({tabs:{query:async()=>tabs,onRemoved:removed},windows:{getLastFocused:async()=>({id:2})}}, value=>snapshot=value);
  try {
    await tracker.refresh();
    assert.equal(snapshot.openIds.size,1);
    tabs.shift(); await removed.emit(1); await new Promise(resolve=>setTimeout(resolve,80));
    assert.equal(snapshot.openIds.has(`chatgpt:${uuid}`),true);
    tabs=[]; await removed.emit(2); await new Promise(resolve=>setTimeout(resolve,80));
    assert.equal(snapshot.openIds.size,0);
    assert.equal(snapshot.activeId,null);
  } finally { tracker.destroy(); }
});
