'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const vm = require('node:vm');
const M = require('../model.js');
const {KEY:archiveKey} = require('../opened-archive.js');
const {contentFixture,chat,uuid} = require('./chatgpt-fixture.cjs');
const url = chat(1), id = M.normalizeURL(url).id, startedAt = 100000;
const saved = {author:'assistant', phase:'complete', messageId:'work-'+uuid(10)+'-assistant', userMessageId:'work-'+uuid(10)+'-user',
  revision:59, observedAt:90000, retiredMessageIds:['earlier-message'],
  marker:{schema:1,generation:57,approval:2,documentId:'old',routeEpoch:1,sequence:4}};
const running = {schema:1, phase:'running', revision:1, instance:'unbound-execution', generation:1, approval:0, baseReplyRevision:59,
  source:{tabId:1,browserDocumentId:'old-browser',documentId:'old',routeEpoch:1,sequence:5}};
function metadata(n=10) {
  const exchange=uuid(20), current=uuid(n+1000);
  return {latestPage:true, route:id, sequence:1, requestedAt:startedAt, current, messages:[
    {id:uuid(n),role:'user',exchange}, {id:current,role:'assistant',exchange,parent:uuid(n),complete:true,publicAnswer:true}]};
}
async function setup(mode) {
  const departed = mode.startsWith('departed-');
  const successor = departed || mode.startsWith('successor-');
  const gap = mode.includes('-gap-');
  const state = M.addBookmark(M.emptyState(),{url,title:'Reloaded Work chat'});
  const entry = state.bookmarks[0];
  Object.assign(entry,{replyState:structuredClone(saved),activity:structuredClone(running)});
  if (successor) Object.assign(entry.activity,{phase:'unresolved',messageId:saved.messageId});
  if (gap) entry.activity.messageId='work-'+uuid(mode==='successor-gap-current'?11:12)+'-assistant';
  if (gap && mode.endsWith('retired')) entry.replyState.retiredMessageIds.push(entry.activity.messageId);
  if (departed) entry.activity.source.tabId=2;
  if (mode==='same-browser') entry.activity.source.browserDocumentId='browser-document';
  if (mode==='other-tab') entry.activity.source.tabId=2;
  if (mode==='old-revision') entry.activity.baseReplyRevision--;
  if (mode==='older-document') entry.replyState.observedAt=startedAt+500;
  if (mode==='permission-activity') Object.assign(entry.activity,{phase:'awaiting_permission',permissionToken:'active-request'});
  if (mode==='retired') entry.replyState.retiredMessageIds.push(saved.messageId);
  if (mode==='unresolved') entry.activity.phase='unresolved';
  const archived = mode==='opened-archive';
  const {archive,...active} = M.removeBookmark(state,id);
  const initial = archived?{sessionBookmarks:active,sessionBookmarksRemoved:{version:1,archive}}:{sessionBookmarks:state};
  let viewport, turn, composer, peer = ['two-tabs','departed-source-present'].includes(mode), switched=false, attempts=0;
  let view = ['server','different-turn','running-history','stale-history','history-during-write','different-index'].includes(mode)?metadata(mode==='different-turn'?11:10):null;
  if (successor && mode!=='successor-no-history') {
    view=metadata(mode==='successor-old-view'?10:11);
    if (departed) {
      if (mode!=='departed-missing-time') view.messages[0].userCreatedAt=mode==='departed-old-time'?saved.observedAt-1:saved.observedAt+1000;
      if (mode!=='departed-unverified-progress') view.messages.unshift({id:uuid(9),role:'user',exchange:uuid(12)});
      if (mode==='departed-running-history') view.messages.at(-1).complete=false;
    } else if (mode!=='successor-no-ancestry' && mode!=='successor-old-view') view.messages.unshift({id:uuid(10),role:'user',exchange:uuid(12)});
  }
  if (mode==='running-history') view.messages.at(-1).complete=false;
  if (mode==='stale-history') view.requestedAt=startedAt-1;
  if (mode==='different-index') {view.current=uuid(66);view.messages.at(-1).id=view.current;}
  if (gap && !mode.endsWith('missing-activity') && mode!=='successor-gap-current') {
    const current=view.messages.findIndex(item=>item.id===uuid(11));
    view.messages.splice(mode.endsWith('before-saved')?0:mode.endsWith('after-current')?current+1:current,0,
      {id:uuid(12),role:'user',exchange:uuid(22)});
  }
  let requested = Boolean(view) || mode==='history-pending';
  const f = await contentFixture({route:url,startedAt,initial,contentTimerDelay:()=>60000,async beforeStart(g) {
    g.document.readyState='complete';g.document.hidden=true;g.document.visibilityState='hidden';
    const page = g.node('div',{'data-app-shell-active-page':'true'});
    const main = g.node('main',{'data-app-shell-main-surface':'browser'},'',page);
    viewport = g.node('div',{'data-thread-frame-scrollbar':''},'',main);
    Object.assign(viewport,{clientHeight:400,scrollHeight:1000,scrollTop:['older-viewport','server'].includes(mode)?200:600});
    const transcript = g.node('div',{'data-chatgpt-conversation-selection-target':uuid(1)},'',viewport);
    g.node('div',{'data-thread-scroll-footer':''},'',viewport);
    turn=g.work(successor?11:10,{controls:false,indexed:mode==='different-index'});transcript.append(turn.outer);
    if (mode==='offscreen') turn.turn.rect={top:-90,bottom:-10};
    const owner=g.node('div',{'data-map-composer-conversation':uuid(1)},'',main);
    composer=g.composer(mode==='draft'?'Unsent text':'');owner.append(composer.form);
    if (mode==='dialog') g.node('dialog',{open:''},'',main);
    if (mode==='stop') g.node('button',{'aria-label':'停止'},'',composer.form);
    if (mode==='permission-card') {
      const card=g.node('section',{},'',turn.content.children.at(-1));
      g.node('button',{},'Allow once',card);g.node('button',{},'Deny',card);
      turn.turn.setAttribute('data-talvt-turn-state','pending');
    }
    if (mode==='unmounted-running') transcript.insertBefore(g.node('div',{'data-turn-key':uuid(9)}),turn.outer)
      .append(g.node('div',{'data-talvt-turn-state':'in_progress'}));
    if (departed) {
      const prior=g.work(9,{controls:false,status:'in_progress'});
      prior.turn.setAttribute('data-talvt-turn-state','in_progress');
      transcript.insertBefore(prior.outer,turn.outer);
      if (mode==='departed-live-progress') prior.turn.setAttribute('aria-busy','true');
      if (mode==='departed-stop') g.node('button',{'aria-label':'停止'},'',composer.form);
    }
    const c = g.context.chrome;
    c.tabs.get=async()=>({id:1,windowId:1,url,active:false});
    c.tabs.query=async()=>[{id:1,windowId:1,url,active:false},...(peer?[{id:2,url,active:true}]:[]),
      ...(mode==='departed-another-copy'?[{id:3,url,active:true}]:[])];
    c.scripting.executeScript=async args=>[{frameId:0,documentId:switched?'third-browser':'browser-document',
      result:args.world==='MAIN'?{view,requested}:url}];
    const storage=archived?c.storage.session:c.storage.local, key=archived?archiveKey:'sessionBookmarks';
    if(archived) await storage.set({[key]:state});
    const set=storage.set.bind(storage);
    storage.set=async values=>{
      const recovery=values[key]?.bookmarks[0]?.replyState?.revision===60 && !values[key].bookmarks[0].activity;
      if (recovery) {attempts++;if (mode==='storage-error') throw Error('write failed');}
      if (recovery && mode==='key-order-during-write') {
        values=structuredClone(values);
        const written=values[key].bookmarks[0];
        written.replyState=Object.fromEntries(Object.entries(written.replyState).reverse());
      }
      await set(values);
      if (!recovery) return;
      if (mode==='peer-during-write' || mode==='departed-source-returns') peer=true;
      if (mode==='document-during-write') switched=true;
      if (mode==='stop-during-write' || mode==='key-order-during-write') g.node('button',{'aria-label':'停止'},'',composer.form);
      if (mode==='send-during-write') {
        composer.input.textContent='Next question';
        await g.document.documentElement.emit('click',{target:composer.send,isTrusted:true});
        composer.input.textContent='';
      }
      if (mode==='history-during-write' || mode==='successor-history-during-write' || mode==='successor-gap-history-during-write') {view=null;requested=true;}
    };
  }});
  await f.elapse(1900);
  const read=async()=>archived?(await f.chrome.storage.session.get(archiveKey))[archiveKey]?.bookmarks[0]:f.bookmark(1);
  return {f,read,attempts:()=>attempts,async freshHistory(){
    view=metadata();requested=true;
    await f.emitWindow('message',{source:f.window,origin:f.location.origin,data:{channel:'session-bookmarks-work-execution',route:id}});
    await f.elapse(1100);
  }};
}
for (const mode of ['bottom','server','unresolved','opened-archive']) test('replacement document restores the same completed history: '+mode,async()=>{
  const {f,read,attempts}=await setup(mode), b=await read();
  assert.equal(attempts(),1);
  assert.equal(b.activity,undefined);assert.deepEqual(b.replyState,{...saved,revision:60});
  assert.equal(M.markerState(b).marker,'red');
  const h=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'health'});
  assert.equal(h.currentValid,true);assert.equal(h.confirmationBasis,'history');
  if(mode==='opened-archive') {
    f.chrome.tabs.query=async()=>[];
    await vm.runInContext('openedArchive.sync()',f.context);
    assert.equal(await read(),undefined);assert.equal(f.bookmark(1),undefined);
    assert.equal(f.values.sessionBookmarksRemoved.archive[0].replyState,undefined);
  }
});
test('a background replacement selects a newer completed pair in the latest history and retires the old bound activity',async()=>{
  const {f,read,attempts}=await setup('successor-confirmed'), b=await read();
  assert.equal(attempts(),1);assert.equal(b.activity,undefined);assert.equal(b.replyState.revision,60);
  assert.equal(b.replyState.messageId,'work-'+uuid(11)+'-assistant');assert.equal(M.markerState(b).marker,'red');
  assert.equal((await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'health'})).currentValid,true);
});
test('reopening a chat retires a departed tab’s bound activity after confirming a newer reply',async()=>{
  const {f,read,attempts}=await setup('departed-confirmed'), b=await read();
  assert.equal(attempts(),1);assert.equal(b.activity,undefined);assert.equal(b.replyState.revision,60);
  assert.equal(b.replyState.messageId,'work-'+uuid(11)+'-assistant');assert.equal(M.markerState(b).marker,'red');
  assert.equal((await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'health'})).currentValid,true);
});

for (const mode of ['successor-gap-confirmed','departed-gap-confirmed'])
  test('latest completed history recovers an activity that advanced beyond saved history: '+mode,async()=>{
    const {f,read,attempts}=await setup(mode), b=await read();
    assert.equal(attempts(),1);assert.equal(b.activity,undefined);assert.equal(b.replyState.revision,60);
    assert.equal(b.replyState.messageId,'work-'+uuid(11)+'-assistant');assert.equal(M.markerState(b).marker,'red');
    assert.ok(b.replyState.retiredMessageIds.includes('work-'+uuid(12)+'-assistant'));
    assert.ok(b.replyState.retiredMessageIds.includes('work-'+uuid(12)+'-user'));
    assert.equal((await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'health'})).currentValid,true);
  });
test('a completed bound turn keeps its own activity receipt when history lags',async()=>{
  const {read,attempts}=await setup('successor-gap-current'), b=await read();
  assert.equal(attempts(),0);assert.equal(b.activity.phase,'complete');assert.equal(M.markerState(b).marker,'red');
  assert.equal(b.activity.messageId,'work-'+uuid(11)+'-assistant');
});
for (const mode of ['missing-activity','before-saved','after-current','retired','history-during-write'])
  test('unrecorded activity remains unresolved when history is '+mode,async()=>{
    const {read,attempts}=await setup('successor-gap-'+mode), b=await read();
    assert.equal(attempts(),mode==='history-during-write'?1:0);
    assert.equal(b.activity.messageId,'work-'+uuid(12)+'-assistant');
    assert.equal(b.replyState.messageId,saved.messageId);assert.equal(b.replyState.revision,saved.revision);
    assert.notEqual(M.markerState(b).marker,'red');
  });
for (const mode of ['source-present','another-copy','missing-time','old-time','running-history','unverified-progress','live-progress','stop','source-returns'])
  test('reopening a chat keeps the old activity with '+mode,async()=>{
    const {read,attempts}=await setup('departed-'+mode), b=await read();
    assert.equal(attempts(),mode==='source-returns'?1:0);
    assert.equal(b.activity.messageId,saved.messageId);assert.deepEqual(b.replyState,saved);
  });
for (const mode of ['no-history','old-view','no-ancestry','history-during-write'])
  test('a replacement cannot advance a bound reply with '+mode,async()=>{
    const {read,attempts}=await setup('successor-'+mode), b=await read();
    assert.equal(attempts(),mode==='history-during-write'?1:0);
    assert.equal(b.activity.messageId,saved.messageId);assert.deepEqual(b.replyState,saved);
  });
for (const mode of ['same-browser','other-tab','old-revision','older-document','retired','permission-activity','two-tabs','older-viewport','offscreen','dialog',
  'draft','stop','permission-card','unmounted-running','history-pending','different-turn','different-index','running-history','stale-history'])
  test('replacement document leaves unresolved execution with '+mode,async()=>{
    const {read,attempts}=await setup(mode), b=await read();
    assert.equal(attempts(),0);
    assert.ok(b.activity);assert.equal(b.replyState.revision,59);
    assert.notEqual(M.markerState(b).marker,'red');
  });
for (const mode of ['peer-during-write','stop-during-write','key-order-during-write','send-during-write','document-during-write','history-during-write','storage-error'])
  test('replacement confirmation rolls back when '+mode,async()=>{
    const {read,attempts}=await setup(mode), b=await read();
    assert.equal(attempts(),1);assert.deepEqual(b.replyState,saved);assert.deepEqual(b.activity,running);
  });
test('new latest history wakes the hidden replacement after an outstanding read',async()=>{
  const {read,freshHistory}=await setup('history-pending');
  assert.ok((await read()).activity);await freshHistory();assert.equal((await read()).activity,undefined);
});
test('a replacement receipt cannot clear a later activity or reply revision',()=>{
  const bookmark={id,replyState:saved,activity:running};
  const observation={...saved,baseRevision:59,sourceTabId:1,activityBasis:running,
    replacementSource:{documentId:'new',browserDocumentId:'new-browser'}};
  assert.equal(M.reduceSession(bookmark,observation).accepted,true);
  for(const changed of [{...bookmark,activity:{...running,revision:2}}, {...bookmark,activity:{...running,instance:'next'}},
    {...bookmark,replyState:{...saved,revision:60}},{...bookmark,activity:{...running,messageId:saved.messageId}}])
    assert.equal(M.reduceSession(changed,observation).accepted,false);
});

test('an unrecorded activity needs the worker-confirmed turn and the unchanged activity basis',()=>{
  const activity={...running,phase:'unresolved',messageId:'work-'+uuid(12)+'-assistant'},bookmark={id,replyState:saved,activity};
  const input={author:'assistant',phase:'complete',messageId:'work-'+uuid(11)+'-assistant',userMessageId:'work-'+uuid(11)+'-user',
    observedAt:startedAt,sourceTabId:1,baseRevision:59,activityBasis:activity,
    evidence:{schema:1,documentId:'new',routeEpoch:1,sequence:1},
    replacementSource:{successor:true,documentId:'new',browserDocumentId:'new-browser',activityTurnId:uuid(12)}};
  assert.equal(M.reduceSession(bookmark,input).accepted,true);
  for(const activityTurnId of [undefined,uuid(9)]) assert.equal(M.reduceSession(bookmark,
    {...input,replacementSource:{...input.replacementSource,activityTurnId}}).accepted,false);
  assert.equal(M.reduceSession({...bookmark,activity:{...activity,revision:activity.revision+1}},input).accepted,false);
});

test('closed checks retry an earlier paused activity gap once after upgrade',async()=>{
  const W=require('../closed-watch.js'),{fixture}=require('./closed-watch-fixture.cjs');
  const f=fixture({open:false}),bookmark=f.values.sessionBookmarks.bookmarks[0];
  Object.assign(bookmark,{replyState:structuredClone(saved),activity:{...structuredClone(running),phase:'unresolved',messageId:'work-'+uuid(12)+'-assistant'}});
  f.values[W.KEY]={schema:2,conflicts:[{id,revision:59,activityRevision:1,activityInstance:running.instance,
    at:f.now(),successorRecovery:true,userCompletionRecovery:true}]};
  await f.service.recover();
  assert.equal(f.jobs().length,1);assert.equal(f.jobs()[0].dueAt,f.now()+W.INTERVAL);assert.equal(f.values[W.KEY].conflicts.length,0);
  f.browser.tabs.sendMessage=async(tabId,message)=>({id,url:f.tabs.get(tabId).url,version:f.browser.runtime.getManifest().version,
    requestId:message.requestId,sampledAt:f.now(),initialized:true,storedRevision:59,
    replyState:structuredClone(bookmark.replyState),activity:structuredClone(bookmark.activity),stateConflict:true});
  f.advance();await f.service.tick();f.advance();await f.service.tick();
  assert.equal(f.jobs().length,0);assert.equal(f.created.length,2);assert.equal(f.values[W.KEY].conflicts[0].activityGapRecovery,true);
  f.restart();await f.service.recover();f.advance();await f.service.tick();
  assert.equal(f.jobs().length,0);assert.equal(f.created.length,2);
});
