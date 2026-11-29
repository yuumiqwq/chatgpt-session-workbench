'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const M=require('../model.js'),{contentFixture,chat,uuid}=require('./chatgpt-fixture.cjs');
const tick=async(f,n=20)=>{for(let i=0;i<n;i++)await f.advance(100);};
function initial(){
  const state=M.addBookmark(M.emptyState(),{url:chat(1),title:'Departed recovery source'});
  state.bookmarks[0].replyState={author:'assistant',phase:'complete',messageId:`work-${uuid(2)}-assistant`,
    userMessageId:`work-${uuid(2)}-user`,revision:19,observedAt:100};
  state.bookmarks[0].activity={schema:1,phase:'running',instance:'original:2:execution:4',revision:4,generation:1,approval:0,
    baseReplyRevision:19,messageId:`work-${uuid(2)}-assistant`,
    source:{tabId:9,documentId:'temporary',browserDocumentId:'temporary-browser',routeEpoch:1,sequence:1}};
  return state;
}
async function setup(mode='closed',active=false){
  const state=initial(),peers=new Map();let turn;
  if(['live','frozen','navigated','blank','unknown-url','permission','forged'].includes(mode))peers.set(9,{id:9,windowId:1,
    url:mode==='navigated'?chat(3):mode==='blank'?'about:blank':mode==='unknown-url'?'':chat(1),active:false,frozen:mode==='frozen'});
  if(mode==='permission')Object.assign(state.bookmarks[0].activity,{phase:'awaiting_permission',permissionToken:'request-1',approval:1});
  const f=await contentFixture({initial:{sessionBookmarks:state},beforeStart(g){
    turn=g.work(mode==='foreign-head'?3:2,{controls:false,phase:mode==='pending'?'pending':'complete'});
    const composer=g.composer('');
    if(mode==='stop')g.node('button',{'data-testid':'stop-button'},'Stop',composer.form);
    if(mode==='empty')turn.content.querySelector('h4[data-conversation-role="assistant"]').nextElementSibling.textContent='';
    const c=g.context.chrome,own=()=>({id:1,url:chat(1),windowId:1,active,status:'complete'});
    c.tabs.get=async id=>{if(id===1)return own();if(peers.has(id))return peers.get(id);throw Error('No tab with id');};
    c.tabs.query=async()=>{if(mode==='query-failed')throw Error('query unavailable');return [own(),...peers.values()];};
    c.windows={get:async()=>({id:1,focused:active})};
    const send=c.runtime.sendMessage;
    if(mode==='forged')c.runtime.sendMessage=m=>send(m.action==='activity-observe'?{...m,observation:{...m.observation,
      proof:{...m.observation.proof,departedSource:structuredClone(state.bookmarks[0].activity)}}}:m);
    const set=c.storage.local.set;
    if(mode==='source-returned')c.storage.local.set=async data=>{
      if(data.sessionBookmarks?.bookmarks[0].activity?.phase==='complete')peers.set(9,{id:9,url:chat(1),active:false,windowId:1});
      return set(data);
    };
  }});
  await tick(f);return {f,state,peers,turn};
}
for(const mode of ['closed','navigated','blank'])for(const active of [false,true])test(`completed r19 resumes after its recovery source ${mode}, foreground=${active}`,async()=>{
  const {f,state}=await setup(mode,active),current=f.bookmark(1);
  assert.equal(current.activity.phase,'complete');assert.equal(current.activity.instance,state.bookmarks[0].activity.instance);
  assert.equal(current.activity.source.tabId,1);assert.deepEqual(current.replyState,state.bookmarks[0].replyState);
  const panel=await f.mountPanel();await tick(f);assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');
  const health=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'health'});
  assert.equal(health.currentValid,true);assert.equal(health.confirmationBasis,'activity');
  await vm.runInContext('receivers.scan()',f.context);
  const records=await vm.runInContext('receivers.snapshot()',f.context);
  assert.equal(records.find(r=>r.tabId===1).status,'available');
});
for(const mode of ['live','frozen','unknown-url','foreign-head','pending','stop','empty','permission','query-failed','forged','source-returned'])
test('departed source completion preserves the original activity on '+mode,async()=>{
  const {f,state}=await setup(mode);
  assert.deepEqual(f.bookmark(1).activity,state.bookmarks[0].activity);
  assert.notEqual(M.markerState(f.bookmark(1)).marker,'red');
});

test('a superseded original collector recovers after a temporary tab closes',async()=>{
  const {f,peers}=await setup('live',true);
  assert.equal(f.bookmark(1).activity.phase,'running');
  peers.delete(9);await f.advance(6000);await tick(f);
  assert.equal(f.bookmark(1).activity.phase,'complete');assert.equal(M.markerState(f.bookmark(1)).marker,'red');
});

test('departure evidence must name the exact saved activity and cannot end a newer execution',()=>{
  const b=initial().bookmarks[0],a=b.activity;
  const e={kind:'activity',phase:'complete',instance:a.instance,baseRevision:a.revision,baseReplyRevision:19,basis:a,
    messageId:a.messageId,completion:{instance:a.instance,messageId:a.messageId,output:true},
    source:{tabId:1,browserDocumentId:'original-browser',documentId:'original',routeEpoch:2,sequence:9,current:false},
    proof:{adapter:'composer-form-v1',route:b.id,reacquire:true,head:a.messageId,currentHead:a.messageId,
      complete:true,output:true,active:false,currentControl:false,departedSource:a}};
  assert.equal(M.reduceSession(b,e).accepted,true);
  for(const change of [x=>x.proof.departedSource.source.tabId=99,x=>x.proof.departedSource.source.documentId='wrong',
      x=>x.proof.departedSource.instance='new',x=>x.proof.departedSource.revision++,x=>x.basis.approval++,
      x=>x.instance='other',x=>x.proof.currentHead='other',x=>x.proof.output=false,x=>x.proof.currentControl=true,
      x=>x.proof.active=true,x=>x.completion.messageId='other',x=>x.baseRevision--]){
    const changed=structuredClone(e);change(changed);assert.equal(M.reduceSession(b,changed).accepted,false);
  }
});
