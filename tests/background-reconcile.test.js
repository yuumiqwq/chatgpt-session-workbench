'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const M=require('../model.js'),{contentFixture,chat,uuid}=require('./chatgpt-fixture.cjs');
const id=M.normalizeURL(chat(1)).id,mid=n=>`work-${uuid(n)}-assistant`,uid=n=>`work-${uuid(n)}-user`;
const settle=async f=>{for(let i=0;i<30;i++)await f.advance(100);};
async function fixture(mode='valid',bound=false){
 const state=M.addBookmark(M.emptyState(),{url:chat(1),title:'Background reconciliation'});
 state.bookmarks[0].replyState={author:'assistant',phase:'complete',messageId:mid(1),userMessageId:uid(1),revision:12,observedAt:100,
  ...(mode==='retired'?{retiredMessageIds:[mid(3)]}:{})};
 if(bound)state.bookmarks[0].activity={schema:1,phase:'unresolved',instance:'old-execution',revision:31,generation:5,approval:0,
  baseReplyRevision:12,messageId:mid(1),source:{tabId:2,browserDocumentId:'source-browser',documentId:'source-document',routeEpoch:1,sequence:31}};
 const f=await contentFixture({initial:{sessionBookmarks:state},beforeStart(g){
  g.work(3,{controls:false});g.composer('');g.document.hidden=true;g.document.visibilityState='hidden';
 }});await settle(f);
 const read=f.chrome.tabs.sendMessage;let proof,changed=false,accepted=false;
 f.chrome.scripting.executeScript=async({target})=>[{frameId:0,documentId:target.tabId===2&&mode!=='same-browser'?'source-browser':'browser-document',result:chat(1)}];
 f.chrome.tabs.sendMessage=async(tabId,message)=>{
  if(tabId!==2)return read(tabId,message);
  if(message.action==='reconcile-source-accept'){accepted=true;return{accepted:true};}
  if(mode==='missing-source'||changed)return null;
  proof||={author:'assistant',phase:'complete',turnId:uuid(3),messageId:mid(3),userMessageId:uid(3),id,
   documentId:mode==='same-content'?(await read(1,{channel:'session-bookmarks-refresh',action:'health'})).documentId:'source-document',
   routeEpoch:1,sequence:7,requestId:message.requestId,sampledAt:f.now()};
  if(mode==='different-pair')return{...proof,messageId:mid(4),turnId:uuid(4),userMessageId:uid(4)};
  if(mode==='interacted'&&message.action.endsWith('verify'))return{selectionError:'selection-user-interaction'};
  return proof;
 };
 const set=f.chrome.storage.local.set;
 f.chrome.storage.local.set=async values=>{await set(values);if(mode==='post-write-change'&&values.sessionBookmarksSelections)changed=true;};
 await read(1,{channel:'session-bookmarks-refresh',action:'rescan',id,temporary:true});
 f.context.reconcileInput={id,tabId:1,sourceTabId:mode==='same-tab'?1:2,baseRevision:12,
  baseActivity:state.bookmarks[0].activity||null,runId:'automatic-reconcile',trigger:'background-reconcile',guard:async()=>{}};
 const before=structuredClone(f.values.sessionBookmarks);
 return{f,before,accepted:()=>accepted};
}
async function recover(f){const task=vm.runInContext('currentSelection.refresh(reconcileInput)',f.context).then(value=>({value}),error=>({error}));
 await settle(f);return task;}
for(const bound of [false,true])test('two independent completed views resolve missing ancestry in background, bound='+bound,async()=>{
 const {f,accepted}=await fixture('valid',bound);const result=await recover(f);assert.ifError(result.error);assert.equal(result.value.accepted,true);
 assert.equal(f.bookmark(1).replyState.messageId,mid(3));assert.equal(f.bookmark(1).activity,undefined);assert.equal(accepted(),true);
 assert.equal(f.values.sessionBookmarksSelections.at(-1).trigger,'background-reconcile');
 assert.equal((await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'rescan',id})).stateConflict,false);
});
for(const mode of ['same-tab','same-browser','same-content','missing-source','different-pair','interacted','post-write-change','retired'])test('automatic independent confirmation rejects or rolls back '+mode,async()=>{
 const {f,before,accepted}=await fixture(mode);const result=await recover(f);
 assert.ok(result.error||result.value?.accepted===false);assert.deepEqual(f.values.sessionBookmarks,before);assert.equal(accepted(),false);
 assert.equal(f.values.sessionBookmarksSelections?.length||0,0);
});

test('hidden source receipts invalidate when its pair or user interaction changes',async()=>{
 const {f}=await fixture();const read=f.contentReceivers;
 const message=action=>new Promise(resolve=>{for(const fn of read)fn({channel:'session-bookmarks-refresh',action,id,requestId:'source-test'},
  {id:'test',url:f.chrome.runtime.getURL('background.js')},resolve);});
 assert.equal((await message('reconcile-source-prepare')).messageId,mid(3));
 await f.dispatch('pointerdown',f.document.body,{isTrusted:true});
 assert.equal((await message('reconcile-source-verify')).selectionError,'selection-user-interaction');
 assert.equal((await message('reconcile-source-prepare')).messageId,mid(3));
 f.work(4,{controls:false});await f.mutate();
 assert.equal((await message('reconcile-source-verify')).selectionError,'selection-dom-changed');
});
