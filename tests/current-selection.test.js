'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const M=require('../model.js');
const {contentFixture}=require('./chatgpt-fixture.cjs');
const id='chatgpt:08880000-c0de-4000-8000-000000000002',url='https://chatgpt.com/c/'+id.slice(8);
const old='9a14a81a-33ed-4d32-8c69-c5541cdeae5a',head='8cef4ddb-ad25-44eb-8a6c-df1fcff6ffd4';
const saved={author:'assistant',phase:'generating',messageId:'work-'+old+'-assistant',userMessageId:'work-'+old+'-user',revision:7,observedAt:1793621809012};
const tick=async f=>{for(let i=0;i<24;i++)await f.advance(100);};
async function setup(mode='complete'){
 const state=M.addBookmark(M.createCategory(M.emptyState(),{id:'case',name:'Case'}),{url,title:'AlphaStar fixture',categoryId:'case'});state.bookmarks[0].replyState={...saved};
 let tail;
 const f=await contentFixture({route:url,startedAt:1793622804591,initial:{sessionBookmarks:state},beforeStart(g){
  for(let n=1;n<=3;n++)g.work(n,{controls:false});tail=g.work(4,{controls:false});tail.outer.setAttribute('data-turn-key',head);g.composer('');
  if(mode==='no-user')tail.heading.parentElement.remove();
  if(mode==='no-assistant')tail.turn.querySelector('[data-conversation-role="assistant"]').parentElement.remove();
  if(mode==='hidden')tail.turn.style.display='none';
  if(mode==='empty')tail.turn.querySelector('[data-conversation-role="assistant"]').parentElement.children[1].textContent='';
  if(mode==='running')tail.turn.setAttribute('data-talvt-turn-state','in_progress');
  if(mode==='stop')g.node('button',{'data-testid':'stop-button'},'Stop',g.D.composer(g.document).closest('form'));
  if(mode==='permission'){tail.turn.setAttribute('data-talvt-turn-state','in_progress');const card=g.node('div',{},'',tail.turn.querySelector('[data-conversation-role="assistant"]').parentElement);g.node('button',{},'Allow once',card);g.node('button',{},'Deny',card);}
  if(mode==='new-user')g.work(5,{assistant:false,controls:false});
 }});
 f.document.visibilityState='visible';f.document.hidden=false;
 f.chrome.tabs.get=async()=>({id:1,windowId:1,active:true,status:'complete',url:f.location.href});
 f.chrome.windows={async get(){return {id:1,focused:true,type:'normal',incognito:false};}};
 const panel=await f.mountPanel();await tick(f);
 return {f,panel,tail};
}
// Exercise the internal service retained for automatic recovery, without a UI action.
const sync=async(f,panel)=>{
 assert.equal(panel.getElementById('sync-current'),null);
 const pending=vm.runInContext('currentSelection.run(1)',f.context).catch(error=>({error:error.message}));
 await tick(f);return pending;
};
test('unanchored r7: automatic observation still rejects; internal selection persists r8 and red/count without a settings button',async()=>{
 const {f,panel}=await setup();assert.equal(f.D.messages(f.document).length,8);assert.equal(f.D.replyEvidence(f.document).completion.actions,false);
 assert.deepEqual(f.values.sessionBookmarks.bookmarks[0].replyState,saved);assert.equal(panel.querySelector('.reply-marker'),null);
 await sync(f,panel);const current=f.values.sessionBookmarks.bookmarks[0].replyState;
 assert.equal(current.revision,8);assert.equal(current.messageId,'work-'+head+'-assistant');assert.equal(current.phase,'complete');
 assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');assert.equal(panel.querySelector('.reply-count')?.textContent,'1');
 assert.deepEqual(f.values.sessionBookmarksSelections.at(-1).previousReply,saved);
 assert.ok(current.retiredMessageIds.includes(saved.messageId));
 await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'rescan',id});await tick(f);
 assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.revision,8);
 f.work(5,{assistant:false,controls:false});await f.mutate();await tick(f);
 assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.author,'user');assert.equal(panel.querySelector('.reply-marker'),null);assert.equal(panel.querySelector('.reply-count'),null);
});
for(const mode of ['no-user','no-assistant','hidden','empty','running','stop','permission','new-user'])test('explicit selection rejects unsuitable current tail: '+mode,async()=>{
 const {f,panel}=await setup(mode);const before=structuredClone(f.values.sessionBookmarks);await sync(f,panel);assert.deepEqual(f.values.sessionBookmarks,before);assert.equal(f.values.sessionBookmarksSelections,undefined);
});
test('page sender cannot invoke panel selection or repository selection without an authorizer',async()=>{
 const {f}=await setup();const r=await f.chrome.runtime.sendMessage({channel:'session-bookmarks',action:'sync-current',payload:{windowId:1}});assert.equal(r,undefined);
 await assert.rejects(vm.runInContext("repository.dispatch('reply-select',{})",f.context));assert.deepEqual(f.values.sessionBookmarks.bookmarks[0].replyState,saved);
});
for(const mode of ['inactive','unfocused','duplicate','document','navigation','new-user','new-revision','storage-failure','save-race','draft'])test('selection final guards and rollback: '+mode,async()=>{
 const {f,panel}=await setup();const originalGet=f.chrome.tabs.get,send=f.chrome.tabs.sendMessage,set=f.chrome.storage.local.set;
 if(mode==='inactive')f.chrome.tabs.get=async()=>({...await originalGet(),active:false});
 if(mode==='unfocused')f.chrome.windows.get=async()=>({id:1,type:'normal',focused:false});
 if(mode==='duplicate')f.chrome.tabs.query=async query=>query.active?[await originalGet()]:[await originalGet(),{id:2,windowId:1,url}];
 if(mode==='draft')f.D.composer(f.document).textContent='Unsent draft';
 let prepared=false;
 f.chrome.tabs.sendMessage=async(tab,message)=>{
  if(message.action==='selection-verify' && prepared){
   prepared=false;
   if(mode==='document')f.chrome.scripting.executeScript=async()=>[{frameId:0,documentId:'replacement-document',result:url}];
   if(mode==='navigation')f.location.href='https://chatgpt.com/c/00000099-abcd-4000-8000-123456789abc';
   if(mode==='new-user')f.work(5,{assistant:false,controls:false});
   if(mode==='new-revision'){const state=structuredClone(f.values.sessionBookmarks);state.bookmarks[0].replyState={...saved,revision:8};await set({sessionBookmarks:state});}
  }
  const result=await send(tab,message);if(message.action==='selection-prepare')prepared=true;return result;
 };
 f.chrome.storage.local.set=async data=>{
  if(data.sessionBookmarksSelections && data.sessionBookmarks?.bookmarks[0]?.replyState?.phase==='complete'){
   if(mode==='storage-failure')throw Error('injected write failure');
   await set(data);if(mode==='save-race')f.work(5,{assistant:false,controls:false});return;
  }return set(data);
 };
 await sync(f,panel);await vm.runInContext("repository.dispatch('load')",f.context);
 assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.phase,'generating');
 assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.revision,mode==='new-revision'?8:7);
 assert.equal(f.values.sessionBookmarksSelections?.length||0,0);assert.equal(panel.querySelector('.reply-marker'),null);
});
test('explicit selected state survives reads/closing semantics, while old r7 receipt remains rejected',async()=>{
 const {f,panel}=await setup(),oldRequest=structuredClone(f.calls.find(m=>m.action==='reply-observe'));
 await sync(f,panel);await f.emitWindow('focus');await tick(f);
 assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.revision,8);assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');
 const late=await f.chrome.runtime.sendMessage(oldRequest);assert.equal(late.accepted,false);
 const state=await vm.runInContext("repository.dispatch('load')",f.context);assert.equal(M.awaitingReply(state.state.bookmarks[0]),true);
});
test('worker reconstruction rolls back an interrupted selection checkpoint before returning state',async()=>{
 const {f}=await setup();const before=structuredClone(f.values.sessionBookmarks),after=structuredClone(before);after.bookmarks[0].replyState={...saved,phase:'complete',revision:8};
 f.values.sessionBookmarks=after;f.values.sessionBookmarksSelections=[{id}];f.values.sessionBookmarksSelectionPending={schema:1,before,after,historyBefore:[],historyAfter:[{id}]};
 const result=await vm.runInContext("BookmarkRepository.createRepository(chrome.storage.local).dispatch('load')",f.context);
 assert.deepEqual(structuredClone(result.state.bookmarks[0].replyState),saved);assert.equal(f.values.sessionBookmarksSelections.length,0);assert.equal(f.values.sessionBookmarksSelectionPending,null);
});
