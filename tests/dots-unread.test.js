'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { dom, event, flush } = require('./dom-fixture.cjs');
const D = require('../dots.js');
const P = require('../preferences.js');
const source = fs.readFileSync(path.join(__dirname, '../dots-unread.js'), 'utf8');
function fixture(enabled = true) {
  const { document } = dom(), sent = [], sendResults = [], observers = [], changes = event(), listeners = {};
  const context = vm.createContext({ module: { exports: {} }, document, setTimeout, clearTimeout,
    getComputedStyle: node => ({ visibility: 'visible', display: 'block', ...node.style }) });
  vm.runInContext(source, context);
  const reader = context.module.exports;
  const make = (tag, attrs = {}, text = '', parent = document.body) => {
    const node = document.createElement(tag); for (const [k,v] of Object.entries(attrs)) node.setAttribute(k,v);
    node.textContent = text; parent.append(node); return node;
  };
  const nav = make('nav', { 'aria-label': '首页' }), header = make('div', {}, '', nav);
  const list = make('div', { class: 'group/nav-list' }, '', header);
  const button = make('button', { 'data-sidebar-destination': 'builtin:orbit', 'data-sidebar-cycle-item': '' }, '', list);
  const label = make('span', { class: 'text-fade-truncate' }, 'Dots 未读消息：999 条', button);
  const badge = make('span', {}, '未读消息：7 条', button);
  class Observer { constructor(callback) { this.callback = callback; this.nodes = []; observers.push(this); } observe(node, options) { this.nodes.push([node, options]); } disconnect() { this.nodes = []; } }
  const stop = () => reader.connect({ runtime: { async sendMessage(m) { sent.push(m); return sendResults.length ? sendResults.shift()() : {accepted:true}; } },
    storage: { onChanged: changes, local: { async get() { return { [P.MANUAL_PRO_KEY]: enabled }; } } }, document,
    location: { href: 'https://chatgpt.com/c/fixture' }, observe: Observer,
    window: { addEventListener(n, fn) { listeners[n] = fn; }, removeEventListener(n) { delete listeners[n]; } } });
  return { reader, document, make, nav, header, list, button, label, badge, stop, sent, sendResults, observers, listeners, changes };
}
test('passive unread preserves closed-peek, excludes label, rejects hidden/ambiguous badges and retains numeric badge rules', () => {
  const f = fixture();
  assert.equal(f.reader.readUnread(f.document), 7);
  f.header.style.display = 'none'; assert.equal(f.reader.readUnread(f.document), 7);
  f.list.style.display = 'none'; assert.equal(f.reader.readUnread(f.document), null); delete f.list.style.display;
  for (const n of [0,1,99,100,1234]) { f.badge.textContent = `未读消息：${n} 条`; assert.equal(f.reader.readUnread(f.document), n); }
  for (const text of ['', '未读消息：1 条 未读消息：2 条', '未读消息：999999999999999999999 条']) {
    f.badge.textContent = text; assert.equal(f.reader.readUnread(f.document), null);
  }
  assert.deepEqual([null,0,1,99,100,1234].map(D.badge), ['','','1','99','99+','99+']);
});

test('Dots diagnostics records source structure and numeric evidence without names or page text',()=>{
  const f=fixture();f.label.textContent='PRIVATE DOT NAME';f.button.setAttribute('aria-label','未读消息：1 条');
  const reading=f.reader.inspect(f.document);
  assert.equal(reading.unread,7);assert.equal(reading.matchingButtonCount,1);
  assert.deepEqual(Array.from(reading.candidates[0].ariaCounts),[1]);
  assert.equal(JSON.stringify(reading).includes('PRIVATE'),false);
  f.nav.setAttribute('aria-label','Home');assert.equal(f.reader.inspect(f.document).matchingNavCount,0);
});
test('unread ignores hidden badge subtrees while preserving closed peek, sr-only and aria-hidden visual counts', () => {
  for (const hidden of ['hidden', 'display', 'visibility', 'collapse']) {
    const f=fixture();f.header.style.display='none';
    const wrapper=f.make('div',{},'',f.button);wrapper.append(f.badge);
    if(hidden==='hidden')wrapper.hidden=true;
    else if(hidden==='display')wrapper.style.display='none';
    else wrapper.style.visibility=hidden==='collapse'?'collapse':'hidden';
    assert.equal(f.reader.readUnread(f.document),null,'hidden-only count stays unknown: '+hidden);
    const live=f.make('span',{'class':'sr-only','aria-hidden':'true','inert':''},'未读消息：8 条',f.button);
    assert.equal(f.reader.readUnread(f.document),8,'visible replacement ignores the old count and label 999');
    f.make('span',{},'未读消息：9 条',f.button);assert.equal(f.reader.readUnread(f.document),null,'real ambiguity stays unknown');
    live.remove();assert.equal(f.reader.readUnread(f.document),9);
  }
});

test('count-only observer gates on manual Pro, merges changes, ignores stream text and pauses/resumes without network', async t => {
  const f = fixture(false), close = f.stop(); t.after(close); await flush(); assert.equal(f.observers.length,0);
  await f.changes.emit({ [P.MANUAL_PRO_KEY]: { newValue: true } }, 'local');
  await new Promise(r => setTimeout(r,180)); assert.equal(f.sent.length,1); assert.equal(f.sent[0].unread,7);
  const [nav, discovery] = f.observers;
  assert.equal(nav.nodes[0][0],f.nav); assert.equal(discovery.nodes[0][1].characterData,undefined);
  for(let n=0;n<20;n++) nav.callback([]);
  await new Promise(r=>setTimeout(r,180)); assert.equal(f.sent.length,1);
  f.badge.textContent='未读消息：101 条'; for(let n=0;n<20;n++) nav.callback([]);
  await new Promise(r=>setTimeout(r,180)); assert.equal(f.sent.length,2); assert.equal(f.sent[1].unread,101);
  f.listeners.pagehide(); f.badge.textContent='未读消息：0 条'; nav.callback([]);
  await new Promise(r=>setTimeout(r,180)); assert.equal(f.sent.length,2);
  f.listeners.pageshow(); await new Promise(r=>setTimeout(r,180)); assert.equal(f.sent.at(-1).unread,0);
  await f.changes.emit({ [P.MANUAL_PRO_KEY]: { newValue:false } },'local');
  assert.ok(f.observers.every(o=>!o.nodes.length));
  assert.ok(f.sent.every(m=>Object.keys(m).sort().join(',')==='action,channel,documentURL,sampledAt,unread'&&Number.isSafeInteger(m.sampledAt)));
});
test('unread is session-only, never summed across tabs, deduplicated and forgotten on removal; preference alone grants eligibility',async()=>{
  const local={ [P.MANUAL_PRO_KEY]:true }, session={}, writes=[], notifications=[];
  const browser={ storage:{local:{async get(){return local;},async set(v){Object.assign(local,v);}},session:{async get(){return session;},async set(v){writes.push(v);Object.assign(session,v);}}},
    runtime:{async sendMessage(m){notifications.push(m);}}, tabs:{async get(id){return {...(id===1?a:b)};},query(){assert.fail('no discovery query');},create(){assert.fail('no navigation');}} };
  const s=D.createService({browser}), a={id:1,windowId:8,active:true,url:'https://chatgpt.com/'}, b={id:2,windowId:8,active:false,url:'https://chatgpt.com/'};
  await s.observeUnread(a,7);await s.observeUnread(b,7);await s.observeUnread(b,7);
  assert.equal(writes.length,2);assert.equal((await s.refresh(8)).unread,7);
  assert.equal((await D.createService({browser}).refresh(8)).unread,7);
  assert.equal((await s.refresh(9)).unread,null);await s.observeUnread(b,99);
  assert.equal((await s.refresh(8)).unread,7);await s.activateTab(2,8);assert.equal((await s.refresh(8)).unread,99);
  assert.equal(await s.observeUnread(b,1,()=>false),false);assert.equal((await s.refresh(8)).unread,99);
  await s.observeUnread({...b,active:true},null);assert.equal((await s.refresh(8)).unread,7,'an unreadable active entry does not hide another numeric source');
  await s.observeUnread({...b,active:true},0);assert.equal((await s.refresh(8)).unread,0,'an explicit zero clears the number');
  await s.forgetTab(1);await s.forgetTab(2);assert.equal((await s.refresh(8)).unread,null);
  await s.dispatch('dots-pro-set',{enabled:false});assert.equal(await s.observeUnread(a,8),false);
  assert.deepEqual(Object.keys(local),[P.MANUAL_PRO_KEY]);assert.equal((await s.refresh(8)).eligible,false);
  assert.ok(notifications.every(m=>m.channel===D.UNREAD_CHANNEL&&m.action==='changed'));
});
test('unaccepted or failed count delivery retries only on the next passive event; late old callbacks cannot clear a newer acknowledgement',async t=>{
 const f=fixture(),wait=()=>new Promise(r=>setTimeout(r,180));f.sendResults.push(()=>({accepted:false}));
 const close=f.stop();t.after(close);await wait();assert.equal(f.sent.length,1);
 await wait();assert.equal(f.sent.length,1,'no immediate retry');
 f.sendResults.push(()=>{throw Error('worker unavailable');});f.observers[0].callback([]);await wait();assert.equal(f.sent.length,2);
 f.observers[0].callback([]);await wait();assert.equal(f.sent.length,3);assert.equal(f.sent.at(-1).unread,7);
 let release;f.sendResults.push(()=>new Promise(r=>release=r));f.badge.textContent='未读消息：8 条';f.observers[0].callback([]);await wait();
 f.badge.textContent='未读消息：9 条';f.observers[0].callback([]);await wait();assert.equal(f.sent.length,5);
 release({accepted:false});await flush();f.observers[0].callback([]);await wait();assert.equal(f.sent.length,5);
});
test('dragged source moves its count between windows and worker restoration validates existing source metadata',async()=>{
  const values={},notice=[],tab={id:1,windowId:8,active:true,url:'https://chatgpt.com/c/source'};
  const browser={storage:{local:{async get(){return {[P.MANUAL_PRO_KEY]:true};}},session:{async get(){return values;},async set(v){Object.assign(values,structuredClone(v));}}},
    tabs:{async get(){if(tab.closed)throw Error('closed');return {...tab};}},runtime:{async sendMessage(m){notice.push(m.windowId);}}};
  const s=D.createService({browser});await s.observeUnread(tab,7);
  await s.detachTab(1);assert.equal((await s.refresh(8)).unread,null);
  tab.windowId=9;await s.attachTab(1);
  assert.equal((await s.refresh(8)).unread,null);assert.equal((await s.refresh(9)).unread,7);
  assert.ok(notice.includes(8)&&notice.includes(9));
  tab.windowId=10;const restored=D.createService({browser});
  assert.equal((await restored.refresh(9)).unread,null);assert.equal((await restored.refresh(10)).unread,7);
  tab.closed=true;assert.equal((await D.createService({browser}).refresh(10)).unread,null);
});
