'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),M=require('../model.js');
const {contentFixture}=require('./chatgpt-fixture.cjs');
const session='08880000-c0de-4000-8000-000000000004',id='chatgpt:'+session,url='https://chatgpt.com/c/'+session,key='a6fe80b9-d421-441c-aeb3-ead0344880f3';
const saved={author:'assistant',phase:'generating',messageId:'work-'+key+'-assistant',userMessageId:'work-'+key+'-user',revision:10,observedAt:1793676634500};
const tick=async f=>{for(let i=0;i<16;i++)await f.advance(100);};
async function setup(mode='paired'){
 const state=M.addBookmark(M.createCategory(M.emptyState(),{id:'case',name:'Case'}),{url,title:'same turn reorder',categoryId:'case'});state.bookmarks[0].replyState=structuredClone(saved);
 let tail,assistant;const f=await contentFixture({route:url,startedAt:1793676980000,initial:{sessionBookmarks:state},beforeStart(g){
  for(let n=1;n<=3;n++)g.work(n,{controls:false});tail=g.work(4,{controls:false});tail.outer.setAttribute('data-turn-key',key);
  assistant=tail.turn.querySelector('[data-conversation-role="assistant"]').parentElement;tail.content.insertBefore(assistant,tail.heading.parentElement);g.composer('');
  if(mode==='new-user')g.work(5,{assistant:false,controls:false});
  if(mode==='user-only')assistant.remove();
  if(mode==='empty')assistant.children[1].textContent='';
  if(mode==='hidden')assistant.setAttribute('hidden','');
  if(mode==='pending')tail.turn.setAttribute('data-talvt-turn-state','pending');
  if(mode==='stop')g.node('button',{'data-testid':'stop-button'},'Stop',g.D.composer(g.document).closest('form'));
  if(mode==='permission'||mode==='permission-new-user'){
    tail.turn.setAttribute('data-talvt-turn-state','in_progress');
    const card=g.node('div',{},'',assistant);
    g.node('button',{},'Allow once',card);g.node('button',{},'Deny',card);
    const form=g.D.composer(g.document).closest('form');
    g.node('button',{'aria-label':'停止'},'',form);
    if(mode==='permission-new-user')g.work(5,{assistant:false,controls:false});
  }
  if(mode==='duplicate'){const dup=g.work(9,{controls:false});dup.outer.setAttribute('data-turn-key',key);g.document.body.insertBefore(dup.outer,tail.outer);}
 }});return {f,tail,assistant};
}
test('same Work turn reversed physical tail finishes r10 without a new user or actions',async()=>{
 const {f}=await setup(),panel=await f.mountPanel();await tick(f);
 const physical=f.D.messages(f.document);assert.equal(physical.length,8);assert.equal(physical[6].author,'assistant');assert.equal(physical[7].author,'user');
 assert.equal(f.D.reply(f.document).author,'assistant');assert.equal(f.D.replyEvidence(f.document).completion.actions,false);
 const b=f.values.sessionBookmarks.bookmarks[0];assert.equal(b.replyState.revision,11);assert.equal(b.replyState.phase,'complete');assert.equal(b.replyState.messageId,saved.messageId);
 assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');assert.equal(panel.querySelector('.reply-count')?.textContent,'1');
 const d=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-diagnostics',action:'read'});assert.equal(d.evidence.lineage.storedAssistantIndex,6);assert.equal(d.evidence.lineage.storedUserIndex,7);
 const r=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'rescan',id,requestId:'same-turn'});assert.equal(r.initialized,true);assert.equal(r.health.currentValid,true);assert.equal(r.storedRevision,11);
});
for(const mode of ['new-user','user-only','empty','hidden','pending','stop','permission','duplicate'])test('same-turn completion does not manufacture red: '+mode,async()=>{
 const {f}=await setup(mode),panel=await f.mountPanel();await tick(f);const reply=f.values.sessionBookmarks.bookmarks[0].replyState;assert.equal(reply.author==='assistant'&&reply.phase==='complete',false);assert.equal(panel.querySelector('.reply-marker')?.textContent==='!',false);assert.equal(panel.querySelector('.reply-count'),null);
});
test('reversed running Work pair displays its permission marker while Stop is present',async()=>{
 const {f,assistant}=await setup('permission'),panel=await f.mountPanel();await tick(f);
 assert.equal(f.D.reply(f.document).phase,'awaiting_permission');
 assert.equal(f.D.executionHead(f.document).replyId,saved.messageId);
 assert.equal(panel.querySelector('.permission-marker')?.textContent,'?');
 assistant.children.at(-1).remove();await f.mutate();await tick(f);
 assert.equal(Boolean(panel.querySelector('.reply-marker')),false);
});
test('permission from a reversed older Work pair does not belong to a later user',async()=>{
 const {f}=await setup('permission-new-user'),panel=await f.mountPanel();await tick(f);
 assert.equal(f.D.reply(f.document).author,'user');
 assert.equal(Boolean(panel.querySelector('.permission-marker')),false);
});
test('same-turn completion rolls back failed storage and retries',async()=>{
 const {f}=await setup(),set=f.chrome.storage.local.set;f.chrome.storage.local.set=async data=>{if(data.sessionBookmarks?.bookmarks[0]?.replyState?.revision===11)throw Error('injected write failure');return set(data);};
 const panel=await f.mountPanel();await tick(f);assert.deepEqual(f.values.sessionBookmarks.bookmarks[0].replyState,saved);assert.equal(panel.querySelector('.reply-marker'),null);
 f.chrome.storage.local.set=set;await f.advance(31000);await tick(f);assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.revision,11);assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');
});
test('same-turn receipt cannot cross documents or overwrite a later user from another source',async()=>{
 const {f}=await setup();await tick(f);assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.revision,11);
 const request=structuredClone(f.calls.find(c=>c.action==='reply-observe'&&c.observation.author==='assistant'));
 assert.notEqual((await f.chrome.runtime.sendMessage({...request,documentId:'another-tab-document'})).accepted,true);
 const s=structuredClone(f.values.sessionBookmarks);s.bookmarks[0].replyState={author:'user',phase:'complete',messageId:'later-user',userMessageId:'later-user',revision:12,observedAt:f.now()};await f.chrome.storage.local.set({sessionBookmarks:s});assert.equal((await f.chrome.runtime.sendMessage(request)).accepted,false);assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.revision,12);
});
module.exports={};
