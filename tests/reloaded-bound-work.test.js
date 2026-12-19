'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const M = require('../model.js');
const {contentFixture, chat, uuid} = require('./chatgpt-fixture.cjs');

const url = chat(1), id = M.normalizeURL(url).id, startedAt = 100000;
const userId = turn => `work-${uuid(turn)}-user`;
const replyId = turn => `work-${uuid(turn)}-assistant`;
const saved = {author:'assistant', phase:'generating', messageId:replyId(12), userMessageId:userId(12),
  revision:24, observedAt:90000, retiredMessageIds:[replyId(11),userId(11)],
  marker:{schema:1,generation:24,approval:0,documentId:'previous-document',routeEpoch:1,sequence:7}};
const activity = {schema:1,phase:'unresolved',instance:'previous-execution',messageId:saved.messageId,
  revision:3,generation:1,approval:0,baseReplyRevision:saved.revision,
  source:{tabId:1,browserDocumentId:'previous-browser',documentId:'previous-document',routeEpoch:1,sequence:7}};

function history(turn, complete = true, at = startedAt) {
  const answer = uuid(112), exchange = uuid(20);
  return {latestPage:true,route:id,sequence:1,requestedAt:at,current:answer,messages:[
    {id:uuid(turn),role:'user',exchange},
    {id:answer,role:'assistant',parent:uuid(turn),exchange,complete,publicAnswer:complete}]};
}

async function open(mode) {
  let view = mode==='pending' || mode==='late' ? null :
    history(mode==='old reply'?11:12, mode!=='still working', mode==='stale'?startedAt-1:startedAt);
  const initial = M.addBookmark(M.emptyState(),{url,title:'Reloaded conversation'});
  Object.assign(initial.bookmarks[0],{replyState:structuredClone(saved),activity:structuredClone(activity)});
  const f = await contentFixture({route:url,startedAt,initial:{sessionBookmarks:initial},beforeStart(g) {
    g.document.readyState='complete';
    const page=g.node('div',{'data-app-shell-active-page':'true'});
    const main=g.node('main',{'data-app-shell-main-surface':'browser'},'',page);
    const viewport=g.node('div',{'data-thread-frame-scrollbar':''},'',main);
    const transcript=g.node('div',{'data-chatgpt-conversation-selection-target':uuid(1)},'',viewport);
    for (const turn of [8,9,10,11]) transcript.append(g.work(turn,{controls:false}).outer);
    g.node('div',{'data-thread-scroll-footer':''},'',viewport);
    const owner=g.node('div',{'data-map-composer-conversation':uuid(1)},'',main);
    const composer=g.composer('');
    owner.append(composer.form);
    if (mode==='open permission') {
      const turn=transcript.children.at(-1);
      turn.querySelector('[data-talvt-turn-state]').setAttribute('data-talvt-turn-state','pending');
      const card=g.node('section',{},'',turn);
      g.node('button',{},'Allow once',card);
      g.node('button',{},'Deny',card);
    }
    const c=g.context.chrome, own={id:1,windowId:1,url,active:true};
    c.tabs.get=async()=>own;
    c.tabs.query=async()=>mode==='duplicate tab'?[own,{...own,id:2}]:[own];
    c.scripting.executeScript=async args=>[{frameId:0,documentId:'browser-document',result:args.world==='MAIN'?
      {view,rendered:mode==='render busy'?{state:'busy'}:null,pending:!view}:url}];
    if (mode==='history changes during write') {
      const write=c.storage.local.set.bind(c.storage.local);
      c.storage.local.set=async values=>{
        await write(values);
        if (values.sessionBookmarks?.bookmarks[0]?.activity?.phase==='complete') view=null;
      };
    }
  }});
  await f.elapse(1900);
  return {f,async arrive() {
    view=history(12);
    await f.emitWindow('message',{source:f.window,origin:f.location.origin,data:{channel:'session-bookmarks-work-execution',route:id}});
    await f.elapse(1400);
  }};
}

for (const mode of ['fresh','late']) test('recovers the saved Work execution in a reloaded tab: '+mode,async()=>{
  const {f,arrive}=await open(mode);
  if (mode==='late') {
    assert.equal(M.markerState(await f.bookmark(1)).marker,null);
    await arrive();
  }
  const bookmark=await f.bookmark(1);
  const diagnostic=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-diagnostics',action:'read'});
  assert.deepEqual(bookmark.replyState,saved);
  assert.equal(bookmark.activity.messageId,saved.messageId);
  assert.equal(bookmark.activity.source.browserDocumentId,'browser-document',JSON.stringify({
    result:diagnostic.collection.decision,recovery:diagnostic.collection.boundWorkCheck
  }));
  assert.equal(M.markerState(bookmark).marker,'red');
});

for (const mode of ['old reply','still working','stale','pending','render busy','open permission','duplicate tab','history changes during write'])
  test('keeps the saved execution unresolved with '+mode,async()=>{
    const {f}=await open(mode), bookmark=await f.bookmark(1);
    assert.deepEqual(bookmark.replyState,saved);
    assert.deepEqual(bookmark.activity,activity);
    assert.equal(M.markerState(bookmark).marker,null);
  });
