'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const M = require('../model.js');
const {contentFixture,chat,uuid} = require('./chatgpt-fixture.cjs');
const url = chat(1), id = M.normalizeURL(url).id, startedAt = 100000;
const userId = 'work-'+uuid(10)+'-user', answerId = 'work-'+uuid(10)+'-assistant';
const saved = {author:'user',phase:'complete',messageId:userId,userMessageId:userId,revision:49,observedAt:90000,
  retiredMessageIds:['earlier-message'],marker:{schema:1,generation:49,approval:0,documentId:'old',routeEpoch:1,sequence:4}};
const running = {schema:1,phase:'running',revision:1,instance:'user-execution',generation:1,approval:0,baseReplyRevision:49,
  source:{tabId:1,browserDocumentId:'old-browser',documentId:'old',routeEpoch:1,sequence:5}};
function metadata() {
  const exchange=uuid(20), current=uuid(1010);
  return {latestPage:true,route:id,sequence:1,requestedAt:startedAt,current,messages:[
    {id:uuid(9),role:'user',exchange:uuid(19)},
    {id:uuid(10),role:'user',exchange},
    {id:current,role:'assistant',exchange,parent:uuid(10),complete:true,publicAnswer:true}]};
}
async function setup(mode='reloaded') {
  const state=M.addBookmark(M.emptyState(),{url,title:'User awaiting completion'}), original=state.bookmarks[0];
  Object.assign(original,{replyState:structuredClone(saved),activity:structuredClone(running)});
  const departed=mode.startsWith('departed');
  if (departed) original.activity.source.tabId=2;
  if (mode==='unresolved') original.activity.phase='unresolved';
  if (mode==='bound') original.activity.messageId=answerId;
  if (mode==='different-activity') original.activity.messageId='work-'+uuid(11)+'-assistant';
  if (mode==='permission') Object.assign(original.activity,{phase:'awaiting_permission',permissionToken:'request'});
  if (mode==='retired') original.replyState.retiredMessageIds.push(answerId);
  let view=metadata(), requested=true, peer=mode==='departed-source-present', attempts=0, composer;
  if (mode==='no-history' || mode==='pending-history') {view=null;requested=mode==='pending-history';}
  if (mode==='running-history') view.messages.at(-1).complete=false;
  if (mode==='stale-history') view.requestedAt=startedAt-1;
  if (mode==='different-history') view.messages[1].id=uuid(11);
  const f=await contentFixture({route:url,startedAt,initial:{sessionBookmarks:state},contentTimerDelay:()=>60000,async beforeStart(g) {
    g.document.readyState='complete';g.document.hidden=true;g.document.visibilityState='hidden';
    const shell=g.node('div',{'data-app-shell-active-page':'true'});
    const main=g.node('main',{'data-app-shell-main-surface':'browser'},'',shell);
    const viewport=g.node('div',{'data-thread-frame-scrollbar':''},'',main);
    Object.assign(viewport,{clientHeight:400,scrollHeight:1000,scrollTop:600});
    const transcript=g.node('div',{'data-chatgpt-conversation-selection-target':uuid(1)},'',viewport);
    g.node('div',{'data-thread-scroll-footer':''},'',viewport);
    if (departed) transcript.append(g.work(9,{phase:'in_progress',controls:false}).outer);
    const turn=g.work(10,{controls:false});transcript.append(turn.outer);
    const owner=g.node('div',{'data-map-composer-conversation':uuid(1)},'',main);
    composer=g.composer('');owner.append(composer.form);
    if(mode==='stop')g.node('button',{'aria-label':'停止'},'',composer.form);
    const c=g.context.chrome;
    c.tabs.get=async()=>({id:1,windowId:1,url,active:false});
    c.tabs.query=async()=>[{id:1,windowId:1,url,active:false},...(peer?[{id:2,url,active:true}]:[])];
    c.scripting.executeScript=async args=>[{frameId:0,documentId:'browser-document',result:args.world==='MAIN'?{view,requested}:url}];
    const set=c.storage.local.set.bind(c.storage.local);
    c.storage.local.set=async values=>{
      const recovered=values.sessionBookmarks?.bookmarks[0];
      const completing=recovered?.replyState.revision===50 && !recovered.activity;
      if(completing)attempts++;
      await set(values);
      if(!completing)return;
      if(mode==='history-during-write'){view=null;requested=true;}
      if(mode==='peer-during-write')peer=true;
      if(mode==='stop-during-write')g.node('button',{'aria-label':'停止'},'',composer.form);
    };
  }});
  await f.elapse(2100);
  return {f,read:()=>f.bookmark(1),attempts:()=>attempts,original,async completeHistory(){
    view={...metadata(),sequence:2,requestedAt:f.now()};requested=true;
    await f.emitWindow('message',{source:f.window,origin:f.location.origin,data:{channel:'session-bookmarks-work-execution',route:id}});
    await f.elapse(1200);
  }};
}
for (const mode of ['reloaded','unresolved','departed']) test('saved user completes automatically with old activity: '+mode,async()=>{
  const {f,read,attempts}=await setup(mode), b=read();
  assert.equal(attempts(),1);assert.equal(b.activity,undefined);
  assert.equal(b.replyState.revision,50);assert.equal(b.replyState.messageId,answerId);
  assert.equal(b.replyState.userMessageId,userId);assert.equal(M.markerState(b).marker,'red');
  assert.deepEqual(b.replyState.retiredMessageIds,saved.retiredMessageIds);
  const health=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'health'});
  assert.equal(health.currentValid,true);assert.equal(health.confirmationBasis,'history');
  assert.ok(f.calls.some(c=>c.action==='work-recover-head'));
  assert.ok(!f.calls.some(c=>c.channel==='session-bookmarks-selection'));
});
test('a saved user with an exactly bound activity still completes',async()=>{
  const {read}=await setup('bound');assert.equal(read().replyState.messageId,answerId);assert.equal(M.markerState(read()).marker,'red');
});
for (const mode of ['no-history','pending-history','running-history','stale-history','different-history','different-activity','permission','retired','stop','departed-source-present'])
  test('saved user recovery retains the unresolved state with '+mode,async()=>{
    const {read,attempts,original}=await setup(mode);
    assert.equal(attempts(),0);assert.deepEqual(read().replyState,original.replyState);assert.deepEqual(read().activity,original.activity);
    assert.notEqual(M.markerState(read()).marker,'red');
  });
for (const mode of ['history-during-write','peer-during-write','stop-during-write'])
  test('saved user completion rolls back on '+mode,async()=>{
    const {read,attempts,original}=await setup(mode);
    assert.equal(attempts(),1);assert.deepEqual(read().replyState,original.replyState);assert.deepEqual(read().activity,original.activity);
  });
test('fresh terminal history wakes a hidden user completion after an initial conflict',async()=>{
  const {read,f,completeHistory}=await setup('running-history');
  assert.equal(M.markerState(read()).marker,null);
  await completeHistory();assert.equal(M.markerState(read()).marker,'red');assert.equal(read().activity,undefined);
  assert.ok(f.now()-startedAt<5000);
});
test('saved user recovery validates the activity identity and the exact saved turn in the reducer',()=>{
  const bookmark={id,replyState:saved,activity:running};
  const input={author:'assistant',phase:'complete',messageId:answerId,userMessageId:userId,observedAt:startedAt,
    sourceTabId:1,baseRevision:49,activityBasis:running,evidence:{schema:1,documentId:'new',routeEpoch:1,sequence:1},
    replacementSource:{successor:true,documentId:'new',browserDocumentId:'new-browser'}};
  assert.equal(M.reduceSession(bookmark,input).accepted,true);
  for(const changed of [{...bookmark,activity:{...running,revision:2}},{...bookmark,activity:{...running,instance:'next'}},
    {...bookmark,replyState:{...saved,revision:50}},{...bookmark,activity:{...running,messageId:'other-answer'}}])
    assert.equal(M.reduceSession(changed,input).accepted,false);
  assert.equal(M.reduceSession(bookmark,{...input,messageId:'work-'+uuid(11)+'-assistant',userMessageId:'work-'+uuid(11)+'-user'}).accepted,false);
  assert.equal(M.reduceSession(bookmark,{...input,replacementSource:{...input.replacementSource,documentId:'old',browserDocumentId:'old-browser'}}).accepted,false);
});
for (const previousRecovery of [false,true]) test('closed user completion resumes a previously paused check once: '+previousRecovery,async()=>{
  const W=require('../closed-watch.js'), {fixture}=require('./closed-watch-fixture.cjs');
  const f=fixture({open:false}), bookmark=f.values.sessionBookmarks.bookmarks[0];
  Object.assign(bookmark,{replyState:structuredClone(saved),activity:structuredClone(running)});
  f.values[W.KEY]={schema:2,conflicts:[{id,revision:49,activityRevision:1,activityInstance:running.instance,
    at:f.now(),...(previousRecovery?{successorRecovery:true}:{})}]};
  await f.service.recover();
  assert.equal(f.jobs().length,1);assert.equal(f.jobs()[0].dueAt,f.now()+W.INTERVAL);
  assert.equal(f.values[W.KEY].conflicts.length,0);
  f.browser.tabs.sendMessage=async(tabId,message)=>({id,url:f.tabs.get(tabId).url,version:f.browser.runtime.getManifest().version,
    requestId:message.requestId,sampledAt:f.now(),initialized:true,storedRevision:49,
    replyState:structuredClone(bookmark.replyState),activity:structuredClone(bookmark.activity),stateConflict:true});
  f.advance();await f.service.tick();f.advance();await f.service.tick();
  assert.equal(f.jobs().length,0);assert.equal(f.created.length,2);
  assert.equal(f.values[W.KEY].conflicts[0].userCompletionRecovery,true);
  f.restart();await f.service.recover();f.advance();await f.service.tick();
  assert.equal(f.jobs().length,0);assert.equal(f.created.length,2);
});
