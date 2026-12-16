'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const M=require('../model.js'),{contentFixture,chat,uuid}=require('./chatgpt-fixture.cjs'),{event}=require('./dom-fixture.cjs');
const settle=async(f,n=30)=>{for(let i=0;i<n;i++)await f.advance(100);};
async function setup(mode){
 const state=M.addBookmark(M.emptyState(),{url:chat(1),title:'Unbound completion'});
 state.bookmarks[0].replyState={author:'assistant',phase:'complete',messageId:'work-'+uuid(2)+'-assistant',userMessageId:'work-'+uuid(2)+'-user',revision:18,observedAt:100};
 state.bookmarks[0].activity={schema:1,phase:'unresolved',instance:'old:2:execution:7',revision:2,generation:1,approval:0,baseReplyRevision:18,
  source:{tabId:1,documentId:'old',browserDocumentId:'old-browser',routeEpoch:2,sequence:16}};
 if(mode==='reloaded-running')state.bookmarks[0].activity.phase='running';
 const repaint=['wheel-then-repaint','repaint-new-pair','repaint-then-turn-change'].includes(mode);
 if(repaint)state.bookmarks[0].activity.messageId=state.bookmarks[0].replyState.messageId;
 let tail;
 const f=await contentFixture({initial:{sessionBookmarks:state},beforeStart(g){tail=g.work(repaint?3:2,{controls:false});g.composer('');}});
 f.document.hidden=false;f.document.visibilityState='visible';f.document.readyState='complete';
 const tab=()=>({id:1,url:f.location.href,active:true,windowId:1,status:'complete'});
 f.chrome.tabs.get=async()=>tab();f.chrome.tabs.query=async()=>[tab()];f.chrome.tabs.update=async()=>tab();
 f.chrome.tabs.create=async()=>{throw Error('reuse source');};
 f.chrome.windows={get:async()=>({id:1,focused:true,type:'normal',incognito:false}),update:async()=>{},onFocusChanged:event()};
 const panel=await f.mountPanel();await settle(f);
 const send=f.chrome.tabs.sendMessage,set=f.chrome.storage.local.set;let prepares=0,interactions=0;
 async function interact(){
  interactions++;
  if(repaint && (mode!=='wheel-then-repaint'||prepares===2)){
   if(mode==='repaint-new-pair')tail.outer.setAttribute('data-turn-key',uuid(4));
   tail.turn.setAttribute('class','repainted');
   await f.mutate(0,[{type:'attributes',attributeName:'class',target:tail.turn}]);
   if(mode==='repaint-then-turn-change'){
    tail.turn.setAttribute('data-talvt-turn-state','in_progress');tail.turn.setAttribute('data-talvt-turn-state','complete');
    await f.mutate(0,[{type:'attributes',attributeName:'data-talvt-turn-state',target:tail.turn}]);
   }
   return;
  }
  for(const handler of f.document.documentElement.events[mode==='pointerdown'?'pointerdown':mode==='keydown'?'keydown':'wheel']||[])await handler({isTrusted:true});
  if(mode==='different-pair')tail.outer.setAttribute('data-turn-key',uuid(3));
  if(mode==='draft')f.D.composer(f.document).textContent='Unsent draft';
  if(mode==='running')f.node('button',{'data-testid':'stop-button'},'Stop',f.D.composer(f.document).closest('form'));
  if(mode==='document')f.chrome.scripting.executeScript=async()=>[{frameId:0,documentId:'changed',result:chat(1)}];
 }
 f.chrome.tabs.sendMessage=async(n,m)=>{const r=await send(n,m);
  if(m.action==='selection-prepare'){prepares++;if(mode!=='write-race'&&(prepares===1||mode==='continuous'||mode==='wheel-then-repaint'&&prepares===2))await interact();}
  return r;
 };
 f.chrome.storage.local.set=async data=>{
  if(mode==='write-race'&&interactions===0&&data.sessionBookmarksSelections&&data.sessionBookmarks?.bookmarks[0].replyState.revision===19)await interact();
  return set(data);
 };
 return {f,panel,state,counts:()=>({prepares,interactions})};
}
for(const mode of ['wheel','pointerdown','keydown','write-race','reloaded-running','different-pair','draft','running','document','continuous','wheel-then-repaint','repaint-new-pair','repaint-then-turn-change'])test('bookmark selection revalidates after interruption: '+mode,async()=>{
 const {f,panel,state,counts}=await setup(mode);
 const task=panel.querySelector('.bookmark-link').click();await settle(f,340);await task;await settle(f);
 const b=f.bookmark(1),success=['wheel','pointerdown','keydown','write-race','reloaded-running','wheel-then-repaint'].includes(mode);
 if(success){
  assert.equal(b.activity,undefined,JSON.stringify(f.values.sessionBookmarksOpenTrace));assert.equal(b.replyState.revision,19);
  assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');
  assert.deepEqual(f.values.sessionBookmarksSelections.at(-1).previousActivity,state.bookmarks[0].activity);
  assert.equal(f.values.sessionBookmarksSelections.length,1);assert.equal(counts().prepares,mode==='wheel-then-repaint'?3:2);
 }else{
  assert.equal(b.replyState.revision,18);assert.ok(b.activity);assert.equal(panel.querySelector('.reply-marker'),null);
  assert.equal(f.values.sessionBookmarksSelections?.length||0,0);assert.ok(counts().prepares<=4);
  if(['repaint-new-pair','repaint-then-turn-change'].includes(mode))assert.equal(counts().prepares,1);
 }
});
