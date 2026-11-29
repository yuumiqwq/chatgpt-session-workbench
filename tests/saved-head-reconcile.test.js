'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const W=require('../work-execution.js'),M=require('../model.js');
const {contentFixture,chat,uuid}=require('./chatgpt-fixture.cjs');
const id='chatgpt:'+uuid(1),mid=n=>'work-'+uuid(n)+'-assistant',uid=n=>'work-'+uuid(n)+'-user';
const tick=async f=>{for(let i=0;i<35;i++)await f.advance(100);};
const saved={author:'assistant',phase:'complete',revision:36,observedAt:100,messageId:mid(3),userMessageId:uid(3)};
const pair={author:'assistant',phase:'complete',turnId:uuid(3),messageId:mid(3),userMessageId:uid(3),realMessageId:uuid(1003),realUserMessageId:uuid(3)};
const old={author:'assistant',phase:'complete',turnId:uuid(2),messageId:mid(2),userMessageId:uid(2)};
function metadata(){return W.snapshot({conversation_id:uuid(1),current_node:uuid(1003),page_info:{has_next_page:false,end_cursor:uuid(1003)},messages:[
 {id:uuid(2),author:{role:'user'},metadata:{turn_exchange_id:uuid(20)}},
 {id:uuid(3),author:{role:'user'},metadata:{turn_exchange_id:uuid(30)}},
 {id:uuid(1003),author:{role:'assistant'},status:'finished_successfully',end_turn:true,metadata:{turn_exchange_id:uuid(30)}}]},uuid(1));}
test('latest page confirms the saved completion while source is scrolled to an earlier known turn',()=>{
 assert.equal(W.confirmsSavedHead(metadata(),pair,saved,old),true);
});
for(const [name,change]of Object.entries({
 'not latest':v=>v.latestPage=false,'different final':v=>v.current=uuid(1004),'unfinished':v=>v.messages.at(-1).complete=false,
 'different execution':v=>v.messages.at(-1).exchange=uuid(40),'newer source':v=>v.messages.splice(2,0,v.messages.shift()),
 'missing source':v=>v.messages.shift(),'duplicate identity':v=>v.messages.splice(1,0,v.messages[0]),
 'later user':v=>v.messages.splice(2,0,{id:uuid(4),role:'user',exchange:uuid(30)}),
 'mixed execution':v=>v.messages.splice(2,0,{id:uuid(4),role:'tool',exchange:uuid(40)}),
 'forward parent':v=>v.messages[1].parent=uuid(1003),'foreign parent':v=>v.messages[2].parent=uuid(2)
}))test('saved completion proof rejects '+name,()=>{const v=metadata();change(v);assert.equal(W.confirmsSavedHead(v,pair,saved,old),false);});
async function setup(mode='valid'){
 const state=M.addBookmark(M.emptyState(),{url:chat(1),title:'Saved head'});
 Object.assign(state.bookmarks[0],{replyState:structuredClone(saved),activity:{schema:1,phase:'running',instance:'stale',revision:3,generation:1,approval:0,
  baseReplyRevision:36,messageId:mid(9),source:{tabId:2,browserDocumentId:'original-browser',documentId:'original-content',routeEpoch:3,sequence:7}}});
 const f=await contentFixture({initial:{sessionBookmarks:state},beforeStart(g){
  g.work(3,{controls:false,indexed:true});g.composer();g.document.hidden=true;g.document.visibilityState='hidden';
 }});await tick(f);
 const send=f.chrome.tabs.sendMessage;let sourceReceipt,changed=false,accepted=null;
 f.chrome.scripting.executeScript=async args=>[{frameId:0,documentId:args.target.tabId===2?'original-browser':'browser-document',
  result:args.world==='MAIN'?mode.endsWith('missing-metadata')?null:metadata():chat(1)}];
 f.chrome.tabs.sendMessage=async(tab,message)=>{
  if(tab!==2)return send(tab,message);
  if(message.action==='reconcile-source-accept'){accepted=message;return{accepted:true};}
  if(mode==='interacted'&&message.action.endsWith('verify'))return{selectionError:'selection-user-interaction'};
  if(changed)return null;
  sourceReceipt||={...(mode.startsWith('same-pair')?pair:old),id,documentId:'original-content',routeEpoch:6,sequence:10,requestId:message.requestId,sampledAt:f.now()};
  return mode==='unknown-source'?{...sourceReceipt,turnId:uuid(8),messageId:mid(8),userMessageId:uid(8)}:sourceReceipt;
 };
 const set=f.chrome.storage.local.set;f.chrome.storage.local.set=async v=>{await set(v);if(mode==='post-write-change'&&v.sessionBookmarksSelections)changed=true;};
 if(mode==='awaiting-permission'){state.bookmarks[0].activity.phase='awaiting_permission';await set({sessionBookmarks:state});}
 await send(1,{channel:'session-bookmarks-refresh',action:'rescan',id,temporary:true});
 f.context.input={id,tabId:1,sourceTabId:2,baseRevision:36,baseActivity:state.bookmarks[0].activity,runId:'saved-head-reconcile',trigger:'background-reconcile',guard:async()=>{}};
 return{f,state,accepted:()=>accepted};
}
async function recover(f){const task=vm.runInContext('currentSelection.refresh(input)',f.context).then(value=>({value}),error=>({error}));await tick(f);return task;}
test('independent latest snapshot removes stale running overlay without replacing the saved reply',async()=>{
 const {f,accepted}=await setup(),r=await recover(f);assert.ifError(r.error);assert.equal(r.value.accepted,true);
 assert.equal(f.bookmark(1).replyState.messageId,saved.messageId);assert.equal(f.bookmark(1).replyState.revision,37);assert.equal(f.bookmark(1).activity,undefined);
 assert.equal(accepted().preserveHead,true);assert.equal(M.markerState(f.bookmark(1)).marker,'red');
});
for(const mode of ['missing-metadata','same-pair-missing-metadata','unknown-source','interacted','post-write-change','awaiting-permission'])test('saved-head recovery preserves prior state on '+mode,async()=>{
 const {f,state,accepted}=await setup(mode),r=await recover(f);
 assert.ok(r.error||!r.value?.accepted);assert.deepEqual(f.bookmark(1),state.bookmarks[0]);assert.equal(accepted(),null);
});

test('a saved completion covered by another execution reports a conflict without changing storage',async()=>{
 const {f}=await setup('same-pair');
 const receipt=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'rescan',id,temporary:true});
 assert.equal(receipt.stateConflict,true);assert.equal(receipt.initialized,false);
 assert.equal(f.bookmark(1).replyState.revision,36);assert.equal(f.bookmark(1).activity.messageId,mid(9));
 const result=await recover(f);assert.ifError(result.error);assert.equal(result.value.accepted,true);
 assert.equal(f.bookmark(1).replyState.revision,37);assert.equal(f.bookmark(1).activity,undefined);
});

test('a background source accepts saved-head confirmation without adopting its older DOM tail',async()=>{
 const state=M.addBookmark(M.emptyState(),{url:chat(1),title:'Older source'});state.bookmarks[0].replyState=structuredClone(saved);
 const f=await contentFixture({initial:{sessionBookmarks:state},beforeStart(g){
  g.work(2,{controls:false});g.composer();g.document.hidden=true;g.document.visibilityState='hidden';
 }});await tick(f);
 const send=action=>f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action,id,requestId:'source-accept',
  preserveHead:true,current:{...saved,revision:37}});
 assert.equal((await send('reconcile-source-prepare')).messageId,mid(2));
 const next=structuredClone(state);next.bookmarks[0].replyState.revision=37;await f.chrome.storage.local.set({sessionBookmarks:next});await tick(f);
 assert.equal((await send('reconcile-source-accept'))?.accepted,true);await tick(f);
 const diagnostic=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-diagnostics',action:'read'});
 assert.equal(diagnostic.collection.acknowledged,null);assert.equal(diagnostic.collection.localHead,uid(3));
 assert.equal(f.bookmark(1).replyState.messageId,mid(3));assert.equal(f.bookmark(1).replyState.revision,37);
});
