'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const M=require('../model.js'),{contentFixture,fixture,chat,uuid}=require('./chatgpt-fixture.cjs');
const mid=n=>`work-${uuid(n)}-assistant`,uid=n=>`work-${uuid(n)}-user`;
const tick=async(f,n=25)=>{for(let i=0;i<n;i++)await f.advance(100);};
function initial(phase='complete'){
  const state=M.addBookmark(M.emptyState(),{url:chat(1),title:'Completed successor'});
  state.bookmarks[0].replyState={author:'assistant',phase,messageId:mid(3),userMessageId:uid(3),revision:7,observedAt:100,
    marker:{schema:1,generation:6,approval:0,documentId:'saved',routeEpoch:1,sequence:8}};
  state.bookmarks[0].activity={schema:1,phase:'unresolved',instance:'old:1:execution:1',revision:3,generation:1,approval:0,
    baseReplyRevision:6,messageId:mid(2),source:{tabId:1,documentId:'old',browserDocumentId:'old-browser',routeEpoch:1,sequence:4}};
  return state;
}
async function setup(mode='same-tab',phase='complete'){
  const state=initial(phase),peers=new Map();let old,next,composer;
  if(['closed','navigated','live-source','unknown-source','query-error','returned-source','forged-departure'].includes(mode)){
    state.bookmarks[0].activity.source.tabId=9;
    if(['navigated','live-source','unknown-source','forged-departure'].includes(mode))peers.set(9,{id:9,windowId:1,active:false,
      url:mode==='navigated'?'about:blank':mode==='unknown-source'?'':chat(1)});
  }
  if(mode==='permission')Object.assign(state.bookmarks[0].activity,{phase:'awaiting_permission',permissionToken:'still-pending',approval:1});
  if(mode==='same-turn')state.bookmarks[0].activity.messageId=mid(3);
  if(mode==='unbound')delete state.bookmarks[0].activity.messageId;
  if(mode==='reverse-order')state.bookmarks[0].replyState.retiredMessageIds=[mid(2),uid(2)];
  if(mode==='real-alias')state.bookmarks[0].activity.messageId=uuid(30);
  const f=await contentFixture({initial:{sessionBookmarks:state},beforeStart(g){
    old=g.work(2,{phase:'in_progress',controls:false});next=g.work(3,{controls:false,phase:phase==='generating'?'in_progress':'complete'});composer=g.composer();
    if(mode==='real-alias')old.content.querySelector('h4[data-conversation-role="assistant"]').setAttribute('data-chatgpt-search-message-ids',uuid(30));
    if(mode==='missing-old')old.outer.remove();
    if(mode==='missing-old-user')old.heading.parentElement.remove();
    if(mode==='missing-new-user')next.heading.parentElement.remove();
    if(mode==='reverse-order')g.document.body.append(old.outer);
    if(mode==='duplicate-old')g.work(2,{phase:'in_progress'});
    if(mode==='duplicate-new')g.work(3);
    if(mode==='reversed-final-roles')next.content.insertBefore(next.content.children.at(-1),next.content.firstElementChild);
    if(mode==='empty-output')next.content.querySelector('h4[data-conversation-role="assistant"]').nextElementSibling.textContent='';
    if(mode==='hidden-output')next.content.querySelector('h4[data-conversation-role="assistant"]').nextElementSibling.setAttribute('hidden','');
    if(mode==='stop')g.node('button',{'data-testid':'stop-button'},'Stop',composer.form);
    if(mode==='draft')composer.input.textContent='Unsent draft';
    if(mode==='duplicate-composer')g.composer();
    if(mode==='old-permission'){const card=g.node('section',{},'',old.content);g.node('button',{},'Allow',card);g.node('button',{},'Deny',card);}
    const c=g.context.chrome,own=()=>({id:1,url:chat(1),windowId:1,active:false,status:'complete'});
    c.tabs.get=async id=>{if(id===1)return own();if(peers.has(id))return peers.get(id);throw Error('No tab');};
    c.tabs.query=async()=>{if(mode==='query-error')throw Error('query failed');return [own(),...peers.values()];};
    c.windows={get:async()=>({id:1,focused:false})};
    const send=c.runtime.sendMessage;
    if(mode==='forged-departure')c.runtime.sendMessage=m=>send(m.action==='reply-observe'?{...m,observation:{...m.observation,
      activitySuccessor:{...m.observation.activitySuccessor,sourceTabId:9,departedSource:state.bookmarks[0].activity}}}:m);
    const set=c.storage.local.set;
    if(['returned-source','stop-during-write'].includes(mode))c.storage.local.set=async data=>{
      if(data.sessionBookmarks?.bookmarks[0].replyState?.revision===8&&!data.sessionBookmarks.bookmarks[0].activity){
        if(mode==='returned-source')peers.set(9,{id:9,url:chat(1),windowId:1});
        if(mode==='stop-during-write')g.node('button',{'data-testid':'stop-button'},'Stop',composer.form);
      }
      return set(data);
    };
  }});
  await tick(f);return {f,state,old,next,composer,peers};
}
for(const mode of ['same-tab','closed','navigated','reversed-final-roles','real-alias'])test('persisted r7 completion retires the proven earlier activity: '+mode,async()=>{
  const {f,state}=await setup(mode),b=f.bookmark(1);
  assert.equal(b.activity,undefined);assert.equal(b.replyState.revision,8);
  assert.equal(b.replyState.messageId,mid(3));assert.equal(b.replyState.marker.generation,6);assert.equal(b.replyState.marker.approval,0);
  assert.ok(b.replyState.retiredMessageIds.includes(state.bookmarks[0].activity.messageId));assert.ok(b.replyState.retiredMessageIds.includes(uid(2)));
  const panel=await f.mountPanel();await tick(f);assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');
  const health=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'health'});
  assert.equal(health.currentValid,true);assert.equal(health.confirmationBasis,'history');
  assert.equal(state.bookmarks[0].replyState.revision,7);
});
test('completion transition also retires activity bound to a different earlier turn',async()=>{
  const {f,next}=await setup('same-tab','generating');
  next.turn.setAttribute('data-talvt-turn-state','complete');await f.mutate();await tick(f);
  assert.equal(f.bookmark(1).activity,undefined);assert.equal(f.bookmark(1).replyState.phase,'complete');
  assert.equal(f.bookmark(1).replyState.revision,8);
});
for(const mode of ['live-source','unknown-source','query-error','forged-departure','permission','unbound','missing-old','missing-old-user',
    'missing-new-user','reverse-order','duplicate-old','duplicate-new','empty-output','hidden-output','stop','draft','duplicate-composer',
    'old-permission','returned-source','stop-during-write'])test('incomplete or stale successor evidence preserves activity: '+mode,async()=>{
  const {f,state}=await setup(mode);
  assert.deepEqual(f.bookmark(1).activity,state.bookmarks[0].activity);
  assert.notEqual(M.markerState(f.bookmark(1)).marker,'red');
});
test('completion of the bound turn keeps its own activity receipt',async()=>{
  const {f,state}=await setup('same-turn');
  assert.equal(f.bookmark(1).activity.instance,state.bookmarks[0].activity.instance);
  assert.equal(f.bookmark(1).activity.phase,'complete');assert.equal(f.bookmark(1).replyState.revision,7);
});
test('successor retries after the old source closes without another DOM mutation',async()=>{
  const {f,peers}=await setup('live-source');
  assert.ok(f.bookmark(1).activity);peers.delete(9);await f.advance(6000);await tick(f);
  assert.equal(f.bookmark(1).activity,undefined);assert.equal(f.bookmark(1).replyState.revision,8);
});
test('late coalesced activity reconciles an already acknowledged complete reply',async()=>{
  const state=initial(),activity=structuredClone(state.bookmarks[0].activity);delete state.bookmarks[0].activity;
  const f=await contentFixture({initial:{sessionBookmarks:state},beforeStart(g){g.work(2,{phase:'in_progress'});g.work(3);g.composer();}});
  await tick(f);assert.equal(f.bookmark(1).replyState.revision,7);
  f.values.sessionBookmarks.bookmarks[0].activity=activity;
  await f.chrome.storage.onChanged.emit({sessionBookmarks:{}},'local');await tick(f);
  assert.equal(f.bookmark(1).activity,undefined);assert.equal(f.bookmark(1).replyState.revision,8);
});
test('long mounted history retains the actual activity user as an ordered anchor',async()=>{
  const f=await contentFixture({initial:{sessionBookmarks:initial()},beforeStart(g){
    g.work(2,{phase:'in_progress'});for(let n=4;n<265;n++)g.work(n,{controls:false});g.work(3);g.composer();
  }});
  await tick(f,10);assert.equal(f.bookmark(1).activity,undefined);assert.equal(M.markerState(f.bookmark(1)).marker,'red');
});
function observation(b){
  return {id:b.id,author:'assistant',phase:'complete',messageId:mid(3),userMessageId:uid(3),userMessageIds:[uid(2),uid(3)],precedingMessageIds:[],
    baseRevision:7,observedAt:200,prior:{...b.replyState},activityBasis:structuredClone(b.activity),
    evidence:{schema:1,documentId:'saved',routeEpoch:1,sequence:9,basis:{generation:6,approval:0}},
    activitySuccessor:{adapter:'work-successor-v1',route:b.id,predecessorId:mid(2),predecessorTurnId:uuid(2),messageId:mid(3),userMessageId:uid(3),sourceTabId:1}};
}
test('successor reconciliation advances one revision and retains reply generation and approval',()=>{
  const b=initial().bookmarks[0],e=observation(b),r=M.reduceSession(b,e);
  assert.equal(r.accepted,true);assert.equal(r.current.activity,undefined);assert.equal(r.current.replyState.revision,8);
  assert.equal(r.current.replyState.marker.generation,6);assert.equal(r.current.replyState.marker.approval,0);
  assert.equal(M.reduceSession(r.current,e).reason,'unchanged');
});
for(const [name,change] of Object.entries({
  'stale revision':e=>e.baseRevision--,'old observation':e=>e.observedAt=99,'exact old event':e=>{e.observedAt=100;e.evidence.sequence=8;},
  'old sequence':e=>e.evidence.sequence=7,'wrong generation':e=>e.evidence.basis.generation++,
  'wrong approval':e=>e.evidence.basis.approval++,'missing evidence':e=>delete e.evidence,'missing history witness':e=>delete e.prior,
  'old activity revision':e=>e.activityBasis.revision--,'old activity source':e=>e.activityBasis.source.documentId='stale',
  'missing activity basis':e=>delete e.activityBasis,'foreign source':e=>e.activitySuccessor.sourceTabId=9,
  'different predecessor':e=>e.activitySuccessor.predecessorId=mid(4),'different next turn':e=>e.activitySuccessor.messageId=mid(4),
  'missing old user':e=>e.userMessageIds=[uid(3)],'reversed users':e=>e.userMessageIds.reverse()
}))test('successor reducer rejects '+name,()=>{
  const b=initial().bookmarks[0],e=observation(b);change(e);
  const r=M.reduceSession(b,e);assert.equal(r.accepted,false);assert.deepEqual(r.current,b);
});
test('a newly saved execution invalidates an older successor basis',()=>{
  const b=initial().bookmarks[0],e=observation(b);b.activity={...b.activity,instance:'replacement',revision:4};
  const r=M.reduceSession(b,e);assert.equal(r.accepted,false);assert.deepEqual(r.current,b);
});
test('an old retired assistant cannot bind another activity',()=>{
  const b=initial().bookmarks[0],r=M.reduceSession(b,observation(b));
  const attempted=M.reduceSession(r.current,{kind:'activity',baseRevision:0,baseReplyRevision:8,phase:'running',instance:'new',messageId:mid(2),
    proof:{adapter:'composer-form-v1',route:b.id,currentControl:true},source:{tabId:1,browserDocumentId:'b',documentId:'c',routeEpoch:1,sequence:1,current:true}});
  assert.equal(attempted.accepted,false);assert.equal(attempted.reason,'activity-retired-message');
});
test('DOM successor proof rejects an older pair physically after the complete pair',()=>{
  const f=fixture(),old=f.work(2,{phase:'in_progress'}),next=f.work(3);f.composer();
  assert.ok(f.D.completedActivitySuccessor(f.document,mid(2)));
  f.document.body.insertBefore(old.outer,next.outer.nextElementSibling);
  assert.equal(f.D.completedActivitySuccessor(f.document,mid(2)),null);
});
