'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const M=require('../model.js'),{contentFixture,chat,uuid}=require('./chatgpt-fixture.cjs');
const mid=n=>`work-${uuid(n)}-assistant`,uid=n=>`work-${uuid(n)}-user`;
const settle=async(f,n=20)=>{for(let i=0;i<n;i++)await f.advance(100);};
const diagnostic=f=>f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-diagnostics',action:'read'});
function permissionCard(f,turn){
 const card=f.node('section',{},'',turn.content);
 f.node('button',{},'允许一次',card);f.node('button',{},'拒绝',card);
 return card;
}

for(const hiddenBy of ['opacity','contentVisibility'])test('CSS-hidden retained messages and Stop do not suppress a completed background reply: '+hiddenBy,async()=>{
 const state=M.addBookmark(M.emptyState(),{url:chat(1),title:'Retained pane'});
 const f=await contentFixture({initial:{sessionBookmarks:state},contentTimerDelay:()=>60000,beforeStart(g){
  g.document.hidden=true;g.document.visibilityState='hidden';g.work(1,{controls:false});
  const old=g.work(2,{phase:'in_progress',controls:false}),c=g.composer(''),wrapper=g.node('div',{},'',c.form);
  old.outer.style[hiddenBy]=wrapper.style[hiddenBy]=hiddenBy==='opacity'?'0':'hidden';
  g.node('button',{'aria-label':'停止'},'',wrapper);
 }});
 await settle(f);const panel=await f.mountPanel(),d=await diagnostic(f);
 assert.equal(f.bookmark(1).replyState.messageId,mid(1));assert.equal(f.bookmark(1).activity,undefined);
 assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');assert.equal(d.evidence.generation.stop,false);
 assert.equal(d.structure.stops[0].cssHidden,true);assert.equal(d.structure.turns.at(-1).recognized,0);
 assert.equal(f.document.hidden,true);
});

for(const phase of ['running','complete'])for(const sameTab of [true,false])test('a hidden replacement document reacquires current permission only from its own tab: '+phase+', '+sameTab,async()=>{
 const state=M.addBookmark(M.emptyState(),{url:chat(1),title:'Reloaded background'});
 state.bookmarks[0].replyState={author:'assistant',phase:phase==='running'?'generating':'complete',messageId:mid(1),userMessageId:uid(1),revision:42,observedAt:100};
 state.bookmarks[0].activity={schema:1,phase,instance:'previous-execution',revision:3,generation:1,approval:0,baseReplyRevision:42,messageId:mid(1),
  source:{tabId:sameTab?1:2,browserDocumentId:'previous-browser-document',documentId:'previous-document',routeEpoch:1,sequence:3}};
 const f=await contentFixture({initial:{sessionBookmarks:state},contentTimerDelay:()=>60000,beforeStart(g){
  g.document.hidden=true;g.document.visibilityState='hidden';
  const turn=g.work(1,{phase:'pending',controls:false}),composer=g.composer('');
  turn.turn.id='permission-owner';composer.form.setAttribute('aria-controls','permission-owner');
  const card=g.node('section',{},'',turn.content);g.node('button',{},'Allow once',card);g.node('button',{},'Deny',card);
  g.context.chrome.tabs.get=async n=>({id:n,url:chat(1),active:false,windowId:1});
 }});await settle(f);
 assert.equal(f.bookmark(1).activity.phase,sameTab?'awaiting_permission':phase);
 if(sameTab)assert.notEqual(f.bookmark(1).activity.source.documentId,'previous-document');
});

test('open removed chats collect while hidden and stop when their last tab closes',async()=>{
 const vm=require('node:vm'),A=require('../opened-archive.js');
 const removed=M.removeBookmark(M.addBookmark(M.emptyState(),{url:chat(1),title:'Removed'}),M.normalizeURL(chat(1)).id);
 const {archive,...active}=removed;let current,card;
 const initial={sessionBookmarks:active,sessionBookmarksRemoved:{version:1,archive},sessionBookmarksSelectedCategory:M.REMOVED};
 const f=await contentFixture({initial,contentTimerDelay:()=>60000,beforeStart(g){
  g.document.hidden=true;g.document.visibilityState='hidden';current=g.work(1,{phase:'in_progress',controls:false});
  g.composer('');card=g.node('section',{},'',current.content);g.node('button',{},'允许一次',card);g.node('button',{},'拒绝',card);
  g.context.chrome.tabs.get=async()=>({id:1,url:chat(1),active:false,windowId:1});
 }});await settle(f);const panel=await f.mountPanel();
 assert.equal(panel.querySelector('.permission-marker')?.textContent,'?');
 card.remove();current.turn.setAttribute('data-talvt-turn-state','complete');await f.mutate();await settle(f);
 assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');
 assert.deepEqual(f.values.sessionBookmarksRemoved,initial.sessionBookmarksRemoved);
 f.chrome.tabs.query=async()=>[];f.chrome.tabs.get=async()=>{throw Error('tab closed');};
 await vm.runInContext('openedArchive.sync()',f.context);await settle(f);
 assert.equal(panel.querySelector('.reply-marker'),null);
 assert.deepEqual((await f.chrome.storage.session.get())[A.KEY].bookmarks,[]);
 const count=f.calls.filter(c=>c.action==='sample-after').length;await settle(f,50);
 assert.equal(f.calls.filter(c=>c.action==='sample-after').length,count);
});

async function setup(){
 const state=M.addBookmark(M.emptyState(),{url:chat(1),title:'Background collection'});
 state.bookmarks[0].replyState={author:'assistant',phase:'complete',messageId:mid(1),userMessageId:uid(1),revision:42,observedAt:100};
 let composer,hidden=false;
 const f=await contentFixture({initial:{sessionBookmarks:state},contentTimerDelay:()=>hidden?60000:0,beforeStart(g){
  g.work(1,{controls:false});composer=g.composer('new question');
  g.context.chrome.tabs.get=async()=>({id:1,url:chat(1),active:!hidden,windowId:1});
  g.context.chrome.windows={get:async()=>({focused:true})};
 }});
 await settle(f);const panel=await f.mountPanel();
 const hide=()=>{hidden=true;f.document.hidden=true;f.document.visibilityState='hidden';};
 const send=async(assistantId)=>{
  await f.dispatch('click',composer.send,{isTrusted:true});composer.input.textContent='';
  const current=f.work(3,{text:'new question',controls:false,phase:'in_progress'});
  if(assistantId)f.D.messages(f.document).at(-1).body.setAttribute('data-chatgpt-search-message-ids',assistantId);
  const stop=f.node('button',{'aria-label':'停止'},'',composer.form);
  await f.mutate();await settle(f);return{current,stop};
 };
 return{f,composer,panel,hide,send};
}

test('background completion and permission update with all page timers delayed by one minute',async()=>{
 const {f,panel,hide,send}=await setup();const {current,stop}=await send();hide();
 assert.equal(f.bookmark(1).activity?.phase,'running');
 stop.remove();const card=f.node('section',{},'',current.content);
 f.node('button',{},'Allow once',card);f.node('button',{},'Deny',card);
 await f.mutate();await settle(f);
 assert.equal(panel.querySelector('.reply-marker')?.textContent,'?');
 card.remove();current.turn.setAttribute('data-talvt-turn-state','complete');await f.mutate();await settle(f);
 assert.equal(f.bookmark(1).activity?.phase,'complete');
 assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');
 assert.equal((await diagnostic(f)).collection.health.currentValid,true);
 assert.equal(f.document.hidden,true);
});

for (const phase of ['running','unresolved']) test('a background completion retries after its reply history is saved before '+phase+' activity',async()=>{
 const {f,panel,hide,send}=await setup();
 const {current,stop}=await send();
 hide();
 const transmit=f.chrome.runtime.sendMessage;
 let release,firstDecision;
 f.chrome.runtime.sendMessage=async message=>{
  const observation=message.observation;
  if(!release && message.action==='activity-observe' && observation.basis?.phase===phase && observation.proof.complete){
   await new Promise(resolve=>{release=resolve;});
   firstDecision=await transmit(message);
   return firstDecision;
  }
  return transmit(message);
 };
 stop.remove();current.turn.setAttribute('data-talvt-turn-state','complete');
 await f.mutate();await settle(f,5);
 assert.equal(typeof release,'function');
 const activity=f.bookmark(1).activity;
 assert.equal(activity.phase,phase);
 const rescan=()=>f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'rescan',id:f.bookmark(1).id});
 await rescan();await settle(f,5);
 const completed=f.bookmark(1).replyState;
 assert.equal(completed.phase,'complete');assert.equal(completed.messageId,mid(3));
 assert.deepEqual(f.bookmark(1).activity,activity);assert.equal(panel.querySelector('.reply-marker'),null);
 release();await settle(f,15);
 assert.equal(firstDecision?.reason,'activity-stale-revision');
 assert.deepEqual(f.bookmark(1).replyState,completed);
 assert.equal(f.bookmark(1).activity.phase,'complete');
 assert.equal(f.bookmark(1).activity.instance,activity.instance);
 assert.equal(f.bookmark(1).activity.baseReplyRevision,completed.revision);
 assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');
});

for (const mode of ['hidden','visible','composer unmounted']) test('a second permission on the completed reply replaces red without a composer link: '+mode,async()=>{
 const {f,panel,hide,send,composer}=await setup();
 const {current,stop}=await send();
 const hidden=mode!=='visible';
 if(hidden)hide();
 const marker=()=>panel.querySelector('.reply-marker')?.textContent;
 stop.remove();const first=permissionCard(f,current);await f.mutate();await settle(f);
 assert.equal(marker(),'?');
 const firstApproval=f.bookmark(1).activity;
 first.remove();current.turn.setAttribute('data-talvt-turn-state','complete');await f.mutate();await settle(f);
 assert.equal(marker(),'!');assert.equal(f.bookmark(1).replyState.phase,'complete');
 if(mode==='composer unmounted')composer.form.remove();
 current.turn.setAttribute('data-talvt-turn-state','pending');const second=permissionCard(f,current);await f.mutate();await settle(f);
 assert.equal(composer.form.getAttribute('aria-controls'),null);
 assert.equal(f.bookmark(1).replyState.phase,'awaiting_permission');
 assert.equal(marker(),'?');
 const nextApproval=f.bookmark(1).activity;
 assert.equal(nextApproval.phase,'awaiting_permission');assert.equal(nextApproval.messageId,mid(3));
 assert.ok(nextApproval.approval>firstApproval.approval);assert.notEqual(nextApproval.permissionToken,firstApproval.permissionToken);
 second.remove();current.turn.setAttribute('data-talvt-turn-state','in_progress');
 const resumed=f.node('button',{'aria-label':'停止'},'',composer.form);
 await f.mutate();await settle(f);assert.equal(f.bookmark(1).activity.phase,'running');assert.equal(marker(),undefined);
 resumed.remove();current.turn.setAttribute('data-talvt-turn-state','complete');await f.mutate();await settle(f);
 assert.equal(marker(),'!');assert.equal(Boolean(f.document.hidden),hidden);
});

test('a repeated permission is recorded when its reply observation precedes the new activity receipt',async()=>{
 const {f,panel,hide,send}=await setup();
 const {current,stop}=await send();hide();
 stop.remove();const first=permissionCard(f,current);await f.mutate();await settle(f);
 first.remove();current.turn.setAttribute('data-talvt-turn-state','complete');await f.mutate();await settle(f);
 const complete=f.bookmark(1);
 assert.equal(complete.replyState.phase,'complete');assert.equal(complete.activity.phase,'complete');
 const original=f.chrome.runtime.sendMessage;
 let release,rejected;
 f.chrome.runtime.sendMessage=async message=>{
   if(message.action==='activity-observe' && message.observation.phase==='awaiting_permission' && !release)
     await new Promise(resolve=>{release=resolve;});
   const result=await original(message);
   if(message.action==='reply-observe' && message.observation.phase==='awaiting_permission' && !result?.accepted)rejected=result?.reason;
   return result;
 };
 current.turn.setAttribute('data-talvt-turn-state','pending');permissionCard(f,current);
 await f.mutate();await settle(f,2);assert.equal(typeof release,'function');
 await f.mutate();await settle(f,5);
 assert.equal(rejected,'activity-instance-required');
 release();await settle(f);
 assert.equal(f.bookmark(1).activity.phase,'awaiting_permission');
 assert.equal(f.bookmark(1).replyState.phase,'awaiting_permission');
 assert.equal(panel.querySelector('.reply-marker')?.textContent,'?');
});

for(const scenario of ['original tab','real assistant ID','other tab','older history','other collector','different reply','handled card','other composer target']){
 test('reload with a permission saved after a completed activity: '+scenario,async()=>{
  const state=M.addBookmark(M.emptyState(),{url:chat(1),title:'Pending permission'});
  const b=state.bookmarks[0],doc='previous-collector';
  b.activity={schema:1,instance:'previous-execution',phase:'complete',revision:4,generation:1,approval:1,
   baseReplyRevision:1,messageId:scenario==='real assistant ID'?uuid(77):mid(1),
   source:{tabId:scenario==='other tab'?2:1,browserDocumentId:'previous-browser-document',documentId:doc,routeEpoch:4,sequence:8}};
  b.replyState={author:'assistant',phase:'awaiting_permission',messageId:mid(1),userMessageId:uid(1),
   revision:scenario==='older history'?1:3,observedAt:100,marker:{schema:1,generation:3,approval:3,sequence:3,
    permissionToken:'saved-second-request',documentId:scenario==='other collector'?'another-document':doc,routeEpoch:4}};
  const f=await contentFixture({initial:{sessionBookmarks:state},contentTimerDelay:()=>60000,beforeStart(g){
   g.document.hidden=true;g.document.visibilityState='hidden';
   const turn=g.work(scenario==='different reply'?2:1,{controls:false,phase:'pending'}),composer=g.composer('');
   if(scenario==='real assistant ID')g.D.messages(g.document).at(-1).body.setAttribute('data-chatgpt-search-message-ids',uuid(77));
   if(scenario==='other composer target'){
    g.node('div',{id:'other-turn'},'',g.document.body);composer.form.setAttribute('aria-controls','other-turn');
   }
   const card=permissionCard(g,turn);
   if(scenario==='handled card')card.querySelectorAll('button').forEach(button=>button.disabled=true);
   g.context.chrome.tabs.get=async()=>({id:1,url:chat(1),active:false,windowId:1});
  }});
  await settle(f);const panel=await f.mountPanel();
  const recovered=scenario==='original tab'||scenario==='real assistant ID';
  assert.equal(panel.querySelector('.reply-marker')?.textContent,recovered?'?':'!');
  assert.equal(f.bookmark(1).activity.phase,recovered?'awaiting_permission':'complete');
  if(recovered)assert.notEqual(f.bookmark(1).activity.source.documentId,doc);
  else assert.deepEqual(f.bookmark(1).activity,b.activity);
 });
}

test('a send committed after hiding the tab is still collected before page timers wake',async()=>{
 const {f,composer,panel,hide}=await setup();
 await f.dispatch('click',composer.send,{isTrusted:true});composer.input.textContent='';hide();
 const current=f.work(3,{text:'new question',controls:false,phase:'in_progress'});
 const stop=f.node('button',{'aria-label':'停止'},'',composer.form);await f.mutate();await settle(f);
 assert.equal(f.bookmark(1).replyState.userMessageId,uid(3));
 assert.equal(panel.querySelector('.reply-marker'),null);
 stop.remove();current.turn.setAttribute('data-talvt-turn-state','complete');await f.mutate();await settle(f);
 assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');
 assert.equal(f.bookmark(1).replyState.messageId,mid(3));
});

test('dismissing a permission during its write leaves the running activity intact even when Stop stays mounted',async()=>{
 const {f,composer,panel,hide,send}=await setup(), {current}=await send();hide();
 current.turn.id='current-turn';composer.form.setAttribute('aria-controls','current-turn');
 const card=permissionCard(f,current);
 let release;
 const save=f.chrome.storage.local.set;
 f.chrome.storage.local.set=async values=>{
  if(!release && values.sessionBookmarks?.bookmarks[0].activity?.phase==='awaiting_permission')
   await new Promise(resolve=>release=resolve);
  return save(values);
 };
 await f.mutate();await settle(f,3);assert.equal(typeof release,'function');
 card.remove();await f.mutate();release();await settle(f);
 assert.equal(f.bookmark(1).activity.phase,'running');assert.equal(panel.querySelector('.reply-marker'),null);
});

for(const linked of [true,false])for(const stillVisible of [true,false])test('a background permission is sampled again after its preceding history write, linked='+linked+', still visible='+stillVisible,async()=>{
 const {f,composer,panel,hide,send}=await setup(), {current,stop}=await send(linked?undefined:uuid(77));
 hide();stop.remove();
 const permission=()=>{
  const card=f.node('section',{},'',current.content);
  f.node('button',{},'Allow once',card);f.node('button',{},'Deny',card);
  return card;
 };
 const first=permission();
 await f.mutate();await settle(f);
 assert.equal(f.bookmark(1).activity.phase,'awaiting_permission');
 const transmit=f.chrome.runtime.sendMessage;
 let commitHistory,committed,firstDecision,nextCard;
 f.chrome.runtime.sendMessage=async message=>{
  if (message.action==='reply-observe' && message.observation.phase==='complete' && !commitHistory) {
   return new Promise(resolve=>{commitHistory=async()=>{committed=await transmit(message);resolve(committed);};});
  }
  if (message.action==='activity-observe' && message.observation.phase==='awaiting_permission' && commitHistory && !committed) {
   await commitHistory();
   firstDecision=await transmit(message);
   if(!stillVisible){nextCard.remove();current.turn.setAttribute('data-talvt-turn-state','complete');}
   return firstDecision;
  }
  return transmit(message);
 };
 first.remove();current.turn.setAttribute('data-talvt-turn-state','complete');
 await f.mutate();await settle(f);
 assert.equal(f.bookmark(1).activity.phase,'complete');
 assert.equal(typeof commitHistory,'function');
 if(linked){current.turn.id='permission-owner';composer.form.setAttribute('aria-controls','permission-owner');}
 current.turn.setAttribute('data-talvt-turn-state','pending');nextCard=permission();
 await f.mutate();await settle(f);
 assert.equal(committed?.accepted,true);
 assert.equal(firstDecision?.reason,'activity-stale-revision');
 assert.equal(f.bookmark(1).activity.phase,stillVisible?'awaiting_permission':'complete');
 assert.equal(panel.querySelector('.reply-marker')?.textContent,stillVisible?'?':'!');
});

for(const mode of ['permission','generation'])test('the same open document can start a later activity while hidden: '+mode,async()=>{
 const {f,composer,panel,hide,send}=await setup();const {current,stop}=await send();
 stop.remove();current.turn.setAttribute('data-talvt-turn-state','complete');await f.mutate();await settle(f);
 assert.equal(f.bookmark(1).activity.phase,'complete');const oldInstance=f.bookmark(1).activity.instance;
 hide();let card;
 if(mode==='permission'){
  current.turn.id='permission-owner';composer.form.setAttribute('aria-controls','permission-owner');
  current.turn.setAttribute('data-talvt-turn-state','pending');
  card=f.node('section',{},'',current.content);f.node('button',{},'Allow once',card);f.node('button',{},'Deny',card);
 }else card=f.node('button',{'aria-label':'停止'},'',composer.form);
 await f.mutate();await settle(f);
 assert.equal(f.bookmark(1).activity.phase,mode==='permission'?'awaiting_permission':'running');
 assert.notEqual(f.bookmark(1).activity.instance,oldInstance);
 assert.equal(panel.querySelector('.reply-marker')?.textContent,mode==='permission'?'?':undefined);
 card.remove();current.turn.setAttribute('data-talvt-turn-state','complete');await f.mutate();await settle(f);
 if(mode==='permission')assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');
});

test('a missing pinned turn does not turn an unrelated mounted candidate into empty history',async()=>{
 const {f,send}=await setup();const {current,stop}=await send();
 current.outer.remove();stop.remove();f.work(4,{controls:false});await f.mutate();await settle(f);
 const d=await diagnostic(f);
 const health=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'health'});
 assert.equal(health.candidate.messageId,mid(4));
 assert.notEqual(d.collection.snapshotReason,'no-messages');
 assert.equal(f.bookmark(1).replyState.messageId,mid(3),'unproven history still cannot replace the sent turn');
 // The known predecessor later remounts before the current pair. That order is
 // fresh evidence, which the missing-pin filter must not have poisoned.
 f.document.body.querySelectorAll('[data-turn-key]').forEach(n=>n.remove());
 f.work(3,{text:'new question',controls:false});f.work(4,{controls:false});await f.mutate();await settle(f);
 assert.equal(f.bookmark(1).replyState.messageId,mid(4));
});

test('a witnessed user message keeps its lineage when Work replaces the rendered turn key in a background tab',async()=>{
 const {f,panel,hide,send}=await setup();const {current,stop}=await send();hide();
 current.outer.setAttribute('data-turn-key',uuid(4));stop.remove();current.turn.setAttribute('data-talvt-turn-state','complete');
 await f.mutate();await settle(f);
 assert.equal(f.bookmark(1).replyState.messageId,mid(4));
 assert.equal(f.bookmark(1).activity,undefined);
 assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');
 const d=await diagnostic(f);assert.equal(d.collection.health.currentValid,true);
 assert.doesNotMatch(JSON.stringify(d),/new question|digest|characters/);
});

test('actual user identity can hydrate after a render-key replacement without another submit',async()=>{
 const {f,send}=await setup();const {current,stop}=await send();
 current.outer.setAttribute('data-turn-key',uuid(4));current.wrapper.removeAttribute('data-chatgpt-search-message-ids');
 stop.remove();current.turn.setAttribute('data-talvt-turn-state','complete');await f.mutate();await settle(f);
 assert.equal(f.bookmark(1).replyState.messageId,mid(3));
 current.wrapper.setAttribute('data-chatgpt-search-message-ids',uuid(3));await f.mutate();await settle(f);
 assert.equal(f.bookmark(1).replyState.messageId,mid(4));
});

test('a later confirmed submit advances after an unproven mounted tail',async()=>{
 const {f,composer,send}=await setup();const {current,stop}=await send();
 current.outer.remove();stop.remove();f.work(4,{controls:false});await f.mutate();await settle(f);
 assert.equal(f.bookmark(1).replyState.messageId,mid(3));
 composer.input.textContent='next question';await f.dispatch('click',composer.send,{isTrusted:true});composer.input.textContent='';
 f.work(5,{text:'next question',controls:false});await f.mutate();await settle(f);
 assert.equal(f.bookmark(1).replyState.messageId,mid(5));
});

for(const mode of ['different-id','ambiguous','different-text'])test('a replacement Work key needs the same unique witnessed user identity: '+mode,async()=>{
 const {f,send}=await setup();const {current,stop}=await send();
 current.outer.setAttribute('data-turn-key',uuid(4));stop.remove();current.turn.setAttribute('data-talvt-turn-state','complete');
 if(mode==='different-id')current.wrapper.setAttribute('data-chatgpt-search-message-ids',uuid(4));
 if(mode==='different-text')current.body.textContent='some older question';
 if(mode==='ambiguous'){const extra=f.work(5,{text:'new question',controls:false});extra.wrapper.setAttribute('data-chatgpt-search-message-ids',uuid(3));}
 await f.mutate();await settle(f);
 assert.equal(f.bookmark(1).replyState.messageId,mid(3));
});
