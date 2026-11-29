'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const M=require('../model.js'),{contentFixture,chat,uuid}=require('./chatgpt-fixture.cjs');
const mid=n=>'work-'+uuid(n)+'-assistant';
const settle=async(f,n=30)=>{for(let i=0;i<n;i++)await f.advance(100);};
async function setup(){
 const state=M.addBookmark(M.emptyState(),{url:chat(1),title:'Completion handoff'});
 state.bookmarks[0].replyState={author:'assistant',phase:'complete',messageId:mid(1),userMessageId:'work-'+uuid(1)+'-user',revision:18,observedAt:100};
 let composer;
 const f=await contentFixture({initial:{sessionBookmarks:state},beforeStart(g){g.work(1,{controls:false});composer=g.composer('');
  g.context.chrome.tabs.get=async()=>({id:1,url:chat(1),active:true,windowId:1});g.context.chrome.windows={get:async()=>({focused:true})};
 }});
 await settle(f);const panel=await f.mountPanel();
 const stop=f.node('button',{'aria-label':'停止'},'',composer.form);await f.mutate();await settle(f);
 assert.equal(f.bookmark(1).activity.phase,'running');assert.equal(f.bookmark(1).activity.messageId,undefined);
 return {f,panel,stop,composer};
}
for(const mode of ['late-stop','early-stop','lost-reply-ack','hidden','reload'])test('completed successor retains its execution across '+mode,async()=>{
 const {f,panel,stop}=await setup();
 const original=structuredClone(f.bookmark(1).activity);
 if(mode==='early-stop'){stop.remove();await f.mutate();await settle(f);}
 if(mode==='hidden'){f.document.hidden=true;f.document.visibilityState='hidden';}
 if(mode==='lost-reply-ack'){
  const send=f.chrome.runtime.sendMessage;let lost=false;
  f.chrome.runtime.sendMessage=async message=>{const r=await send(message);if(message.action==='reply-observe'&&r?.accepted&&!lost){lost=true;return undefined;}return r;};
 }
 f.work(2,{controls:false});await f.mutate();await settle(f);
 assert.equal(f.bookmark(1).replyState.messageId,mid(2));
 assert.equal(f.bookmark(1).activity.instance,original.instance);
 assert.equal(f.bookmark(1).activity.messageId,mid(2));
 if(mode==='reload'){
  const peer=await contentFixture({initial:structuredClone(f.values),beforeStart(g){g.work(2,{controls:false});g.composer('');}});
  await settle(peer);assert.equal(peer.bookmark(1).activity.phase,'complete');assert.equal(peer.bookmark(1).activity.instance,original.instance);
  assert.equal(M.markerState(peer.bookmark(1)).marker,'red');return;
 }
 stop.remove();await f.mutate();await settle(f);
 assert.equal(M.markerState(f.bookmark(1)).marker,'red',JSON.stringify(f.bookmark(1)));
 assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');
 const health=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'health'});
 assert.equal(health.currentValid,true);assert.equal(health.confirmationBasis,'activity');
});

test('successive immediate completions do not reuse an ended execution',async()=>{
 const {f,composer,stop:firstStop}=await setup();let previous;
 for(let n=2;n<=4;n++){
  const stop=n===2?firstStop:f.node('button',{'aria-label':'停止'},'',composer.form);
  await f.mutate();await settle(f);const instance=f.bookmark(1).activity.instance;assert.notEqual(instance,previous);
  f.work(n,{controls:false});await f.mutate();await settle(f);
  stop.remove();await f.mutate();await settle(f);assert.equal(f.bookmark(1).activity.instance,instance);
  assert.equal(f.bookmark(1).activity.phase,'complete');assert.equal(f.bookmark(1).activity.messageId,mid(n));previous=instance;
 }
});

for(const mode of ['valid','foreign-tab','foreign-document','foreign-route','stale-activity','missing-turn','wrong-turn','permission'])test('history binding requires same-source accepted successor: '+mode,async()=>{
 const {f}=await setup(),b=structuredClone(f.bookmark(1)),a=b.activity;
 const observation={author:'assistant',phase:'complete',messageId:mid(2),userMessageId:'work-'+uuid(2)+'-user',
  userMessageIds:[b.replyState.userMessageId,'work-'+uuid(2)+'-user'],precedingMessageIds:[mid(1)],baseRevision:18,observedAt:200,
  sourceTabId:1,activityBasis:structuredClone(a),completedTurn:{route:b.id,turnId:uuid(2)},
  evidence:{schema:1,documentId:a.source.documentId,routeEpoch:a.source.routeEpoch,sequence:1}};
 if(mode==='foreign-tab')observation.sourceTabId=2;
 if(mode==='foreign-document')observation.evidence.documentId='other';
 if(mode==='foreign-route')observation.evidence.routeEpoch++;
 if(mode==='stale-activity')observation.activityBasis.source.sequence++;
 if(mode==='missing-turn')delete observation.completedTurn;
 if(mode==='wrong-turn')observation.completedTurn.turnId=uuid(3);
 if(mode==='permission'){a.phase='awaiting_permission';a.permissionToken='request';observation.activityBasis=structuredClone(a);}
 const result=M.reduceSession(b,observation);
 assert.equal(result.current.activity?.messageId===mid(2),mode==='valid');
 if(mode==='valid'){assert.equal(result.current.activity.instance,a.instance);assert.equal(result.current.activity.generation,a.generation);}
});
