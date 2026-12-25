'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), vm = require('node:vm');
const M = require('../model.js'), R = require('../repository.js'), A = require('../opened-archive.js');
const { contentFixture, chat } = require('./chatgpt-fixture.cjs');
const { event, flush } = require('./dom-fixture.cjs');
const id = M.normalizeURL(chat(1)).id;
function initial() {
  const removed = M.removeBookmark(M.addBookmark(M.emptyState(), { url:chat(1), title:'Removed conversation' }), id);
  const { archive, ...active } = removed;
  return { sessionBookmarks:active, sessionBookmarksRemoved:{version:1,archive}, sessionBookmarksSelectedCategory:M.REMOVED };
}
function serviceFixture() {
  const values=initial(), session={}, writes=[], changes=event();
  const area=(data,kind)=>({async get(){return structuredClone(data);},async set(next){
    writes.push({kind,next:structuredClone(next)});Object.assign(data,structuredClone(next));
    await changes.emit(Object.fromEntries(Object.keys(next).map(key=>[key,{}])),kind);
  }});
  const tabs=new Map(),browser={storage:{local:area(values,'local'),session:area(session,'session'),onChanged:changes},
    tabs:{async query(){return [...tabs.values()];},async get(id){if(!tabs.has(id))throw Error('tab closed');return tabs.get(id);}}};
  const repository=R.createRepository(browser.storage.local), service=A.create({browser,repository,isTemporary:tab=>tab.temporary});
  return {values,session,writes,tabs,browser,repository,service};
}
test('opened archive collects only existing eligible tabs and never changes persistent archive or active membership',async()=>{
  const f=serviceFixture(),before=structuredClone(f.values);
  assert.deepEqual(await f.service.snapshot(),[]);
  assert.equal((await f.service.dispatch('reply-check',{id,sourceTabId:1})).bookmarked,false);
  f.tabs.set(1,{id:1,url:chat(1)});
  const check=await f.service.dispatch('reply-check',{id,sourceTabId:1});
  assert.equal(check.collectionMode,'opened-archive');assert.equal(check.bookmarked,true);
  const observed=await f.service.dispatch('reply-observe',{id,sourceTabId:1,author:'assistant',phase:'complete',
    messageId:'a1',userMessageId:'u1',userMessageIds:['u1'],observedAt:Date.now(),baseRevision:0});
  assert.equal(observed.accepted,true);assert.equal((await f.service.snapshot())[0].replyState.phase,'complete');
  assert.deepEqual(f.values,before);assert.equal(f.writes.some(w=>w.kind==='local'),false);
  f.tabs.set(2,{id:2,url:chat(1)});f.tabs.delete(1);
  assert.equal((await f.service.snapshot())[0].replyState.phase,'complete');
  f.tabs.delete(2);assert.deepEqual(await f.service.snapshot(),[]);
  f.tabs.set(3,{id:3,url:chat(1),temporary:true});assert.deepEqual(await f.service.snapshot(),[]);
  f.tabs.set(5,{id:5,url:chat(2)});assert.deepEqual(await f.service.snapshot(),[]);
});
test('removed chats track each browsing mode until its last matching tab closes',async()=>{
  const f=serviceFixture(),before=structuredClone(f.values);
  const tab=n=>({id:n,url:chat(1),incognito:n!==1});
  for(const n of [1,2,3])f.tabs.set(n,tab(n));
  const observe=(sourceTabId,phase)=>f.service.dispatch('reply-observe',{id,sourceTabId,author:'assistant',phase,
    messageId:'a'+sourceTabId,userMessageId:'u'+sourceTabId,userMessageIds:['u'+sourceTabId],observedAt:Date.now(),baseRevision:0});
  assert.equal((await observe(1,'generating')).accepted,true);
  assert.equal((await observe(2,'complete')).accepted,true);
  const check=sourceTabId=>f.service.dispatch('reply-check',{id,sourceTabId});
  assert.equal((await check(1)).current.phase,'generating');
  assert.equal((await check(3)).current.phase,'complete');
  const count=f.writes.length;
  assert.equal((await f.service.readOpened(true))[0].replyState.phase,'complete');
  assert.equal((await f.service.readOpened(false))[0].replyState.phase,'generating');
  assert.equal(f.writes.length,count);
  const receivers=require('../receiver-recovery.js').createService({browser:f.browser,repository:f.service});
  assert.deepEqual((await receivers.snapshot(true)).map(r=>r.tabId),[2,3]);
  assert.deepEqual((await receivers.snapshot(false)).map(r=>r.tabId),[1]);
  f.tabs.delete(2);
  const restarted=A.create({browser:f.browser,repository:f.repository,isTemporary:t=>t.temporary});
  assert.equal((await restarted.snapshot(true))[0].replyState.phase,'complete');
  f.tabs.set(4,{...tab(4),temporary:true});
  assert.deepEqual((await receivers.snapshot(true)).map(r=>r.tabId),[3]);
  f.tabs.delete(3);
  assert.deepEqual(await restarted.snapshot(true),[]);
  assert.equal((await restarted.snapshot())[0].replyState.phase,'generating');
  assert.equal((await check(4)).bookmarked,false);
  f.tabs.set(5,tab(5));
  assert.equal((await check(5)).current,null);
  assert.deepEqual(f.values,before);
  assert.equal(f.writes.some(w=>w.kind==='local'),false);
});
test('archive writes reject a departed source even if another tab of that conversation remains',async()=>{
  const f=serviceFixture();f.tabs.set(1,{id:1,url:chat(1)});f.tabs.set(2,{id:2,url:chat(1)});
  await f.service.sync();let checks=0;
  await assert.rejects(f.service.dispatch('reply-observe',{id,sourceTabId:1,author:'assistant',phase:'complete',
    messageId:'a1',userMessageId:'u1',userMessageIds:['u1'],observedAt:Date.now(),baseRevision:0},undefined,async()=>{
    if(++checks===4)f.tabs.delete(1);
  }),/tab closed|source-changed/);
  assert.equal((await f.service.snapshot())[0].replyState,undefined);
});
test('worker reconstruction retains an open archive state and restoration removes its temporary copy',async()=>{
  const f=serviceFixture();f.tabs.set(1,{id:1,url:chat(1)});await f.service.sync();
  await f.service.dispatch('reply-observe',{id,sourceTabId:1,author:'assistant',phase:'complete',
    messageId:'a1',userMessageId:'u1',userMessageIds:['u1'],observedAt:Date.now(),baseRevision:0});
  const other=A.create({browser:f.browser,repository:f.repository});
  assert.equal((await other.snapshot())[0].replyState.phase,'complete');
  const entry=f.values.sessionBookmarksRemoved.archive[0];
  await f.repository.dispatch('archive-restore',{id:entry.id,title:entry.title,categoryId:null});
  assert.deepEqual(await other.snapshot(),[]);
  assert.equal((await other.dispatch('reply-check',{id,sourceTabId:1})).collectionMode,'bookmark');
});
async function tick(f,n=20){for(let i=0;i<n;i++)await f.advance(100);await flush();}
test('InPrivate removed Work conversation shows a completed reply without restoring the bookmark',async()=>{
  const values=initial();
  const f=await contentFixture({initial:values,incognito:true,beforeStart(g){
    g.context.chrome.runtime.getManifest=()=>({version:require('../manifest.json').version});
    for(let n=1;n<=4;n++)g.work(n,{controls:false});
    g.composer('');
  }});
  let copied;
  const panel=await f.mountPanel({clipboard:{async writeText(text){copied=text;}}});
  await tick(f);
  const row=panel.querySelector('.archived-bookmark');
  assert.equal(row.querySelector('.reply-marker')?.textContent,'!');
  assert.equal(f.bookmark(1),undefined);
  assert.deepEqual(f.values.sessionBookmarksRemoved,values.sessionBookmarksRemoved);
  await panel.getElementById('copy-diagnostics').click();await flush();
  const report=JSON.parse(copied);
  assert.equal(report.bookmarks.find(b=>b.id===id)?.openedArchive,true);
  assert.equal(report.tabs[0].collection.enabled,true);
  assert.equal(report.panel.rows.find(r=>r.id===id)?.actual,'red');
  assert.equal(report.tabs[0].domVsSaved,'matched');
  assert.doesNotMatch(copied,/Removed conversation|助手正文/);
  f.chrome.tabs.query=async()=>[];
  await vm.runInContext('openedArchive.sync()',f.context);await tick(f);
  assert.equal(row.querySelector('.reply-marker'),null);
});
for(const incognito of [false,true])test('archived collector shows permission then completion and clears on last close, InPrivate='+incognito,async()=>{
  const values=initial();let turn,allow,deny;
  const f=await contentFixture({initial:values,incognito,beforeStart(g){
    turn=g.work(1,{phase:'in_progress'});
    const card=g.node('section',{},'',turn.content);
    g.node('p',{},'允许将文件实体化到工作区吗？',card);
    allow=g.node('button',{},'允许一次',card);deny=g.node('button',{},'拒绝',card);
  }});
  await tick(f);
  const saved=()=>vm.runInContext('openedArchive.snapshot('+incognito+')',f.context);
  assert.equal((await saved())[0]?.replyState?.phase,'awaiting_permission');
  assert.equal(f.bookmark(1),undefined);
  const panel=await f.mountPanel();await tick(f);
  const row=panel.querySelector('.archived-bookmark');
  assert.equal(row.querySelector('.permission-marker')?.textContent,'?');
  allow.disabled=true;deny.disabled=true;turn.turn.setAttribute('data-talvt-turn-state','complete');
  await f.mutate();await tick(f);
  assert.equal(row.querySelector('.reply-marker')?.textContent,'!');
  assert.deepEqual(f.values.sessionBookmarksRemoved,values.sessionBookmarksRemoved);
  f.chrome.tabs.query=async()=>[];f.chrome.tabs.get=async()=>{throw Error('tab closed');};
  await vm.runInContext('openedArchive.sync()',f.context);await tick(f);
  assert.equal((await saved()).length,0);
  assert.equal(row.querySelector('.reply-marker'),null);
  assert.equal(f.bookmark(1),undefined);
});
test('restoring and removing an open permission conversation switches collection without stale activity or archive writes',async()=>{
  const values=initial();
  const f=await contentFixture({initial:values,beforeStart(g){
    const turn=g.work(1,{phase:'in_progress'}),card=g.node('section',{},'',turn.content);
    g.node('button',{},'允许一次',card);g.node('button',{},'拒绝',card);
  }});
  await tick(f);
  const archived=values.sessionBookmarksRemoved.archive[0];
  await vm.runInContext(`repository.dispatch('archive-restore',${JSON.stringify({id:archived.id,title:archived.title,categoryId:null})})`,f.context);
  await tick(f);
  assert.equal(f.bookmark(1)?.replyState?.phase,'awaiting_permission');
  assert.equal((await vm.runInContext('openedArchive.snapshot()',f.context)).length,0);
  await vm.runInContext(`repository.dispatch('remove',{id:${JSON.stringify(id)}})`,f.context);
  await tick(f);
  assert.equal(f.bookmark(1),undefined);
  const reopened=await vm.runInContext('openedArchive.snapshot()',f.context);
  assert.equal(reopened[0]?.replyState?.phase,'awaiting_permission');
  assert.equal(f.values.sessionBookmarksRemoved.archive[0].replyState,undefined);
});
