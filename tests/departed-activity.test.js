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

async function reopenRunning(mode,hidden){
  const state=initial(),saved=state.bookmarks[0];
  Object.assign(saved.replyState,{phase:'generating',revision:2});
  Object.assign(saved.activity,{revision:1,baseReplyRevision:1});
  let turn,form,stop,card,peer=['peer','returning','backoff','unreadable'].includes(mode);
  const show=()=>{
    stop?.remove();
    card=f.node('section',{},'',turn.content);
    f.node('button',{},'Allow once',card);f.node('button',{},'Deny',card);
  };
  const f=await contentFixture({initial:{sessionBookmarks:state},beforeStart(g){
    g.document.hidden=hidden;g.document.visibilityState=hidden?'hidden':'visible';
    const shell=g.node('div',{'data-app-shell-active-page':'true'}),main=g.node('main',{'data-app-shell-main-surface':'browser'},'',shell);
    const viewport=g.node('div',{'data-thread-frame-scrollbar':''},'',main);
    Object.assign(viewport,{clientHeight:400,scrollHeight:1000,scrollTop:600});
    const transcript=g.node('div',{'data-chatgpt-conversation-selection-target':uuid(1)},'',viewport);
    g.node('div',{'data-thread-scroll-footer':''},'',viewport);
    turn=g.work(2,{controls:false,phase:'in_progress'});transcript.append(turn.outer);
    const owner=g.node('div',{'data-map-composer-conversation':uuid(1)},'',main);
    form=g.composer('').form;owner.append(form);
    if(mode!=='direct')stop=g.node('button',{'aria-label':'停止'},'',form);
    if(mode==='unrelated')form.setAttribute('aria-controls','foreign');
    const c=g.context.chrome,own={id:1,windowId:1,url:chat(1),active:!hidden};
    c.tabs.get=async()=>own;c.windows={get:async()=>({focused:!hidden})};
    c.tabs.query=async()=>[own,...(peer?[{id:mode==='peer'?8:9,windowId:1,url:mode==='unreadable'?'':chat(1)}]:[]),
      ...(mode==='navigated'?[{id:9,windowId:1,url:chat(3)}]:[])];
    const set=c.storage.local.set;
    if(mode==='returning')c.storage.local.set=async data=>{
      await set(data);
      if(data.sessionBookmarks?.bookmarks[0].activity?.phase==='awaiting_permission')peer=true;
    };
  }});
  await tick(f,10);
  if(mode==='backoff'||mode==='returning')peer=false;
  show();await f.mutate();await tick(f,10);
  return {f,saved,turn,card,form};
}
for(const hidden of [false,true])for(const mode of ['closed','navigated','direct','backoff'])
test('reopened Work shows a short permission after '+mode+', hidden='+hidden,async()=>{
  const {f,saved,turn,card,form}=await reopenRunning(mode,hidden);
  const current=f.bookmark(1);
  assert.equal(current.activity.phase,'awaiting_permission');
  assert.equal(current.activity.instance,saved.activity.instance);
  assert.equal(current.activity.source.tabId,1);
  const panel=await f.mountPanel();
  assert.equal(panel.querySelector('.permission-marker')?.textContent,'?');
  card.remove();const stop=f.node('button',{'aria-label':'停止'},'',form);
  await f.mutate();await tick(f,8);
  assert.equal(f.bookmark(1).activity.phase,'running');
  assert.equal(panel.querySelector('.permission-marker'),null);
  stop.remove();turn.turn.setAttribute('data-talvt-turn-state','complete');
  await f.mutate();await tick(f,12);
  assert.equal(M.markerState(f.bookmark(1)).marker,'red');
});
for(const mode of ['peer','unreadable','unrelated','returning'])
test('reopened Work keeps the previous source on '+mode,async()=>{
  const {f,saved}=await reopenRunning(mode,false);
  assert.deepEqual(f.bookmark(1).activity,saved.activity);
  assert.equal(M.awaitingPermission(f.bookmark(1)),false);
});

test('a reopened prompt requires both an exact saved Work turn and an exclusive replacement',()=>{
  const b=initial().bookmarks[0],a=b.activity;
  b.replyState.phase='generating';
  const e={kind:'activity',phase:'awaiting_permission',instance:a.instance,baseRevision:a.revision,baseReplyRevision:19,
    basis:a,messageId:a.messageId,permissionToken:'question',
    source:{tabId:1,browserDocumentId:'new-browser',documentId:'new',routeEpoch:1,sequence:1,current:false},
    proof:{adapter:'composer-form-v1',route:b.id,reacquire:true,head:a.messageId,currentHead:a.messageId,
      replyId:a.messageId,permission:true,permissionTurnId:uuid(2),currentControl:true,complete:false,
      departedSource:a,soleOpenChat:true}};
  assert.equal(M.reduceSession(b,e).accepted,true);
  for(const change of [x=>x.proof.departedSource=null,x=>x.proof.soleOpenChat=false,x=>x.proof.permission=false,
      x=>x.proof.permissionTurnId=uuid(3),x=>x.proof.head='other',x=>x.proof.replyId='other',x=>x.proof.currentControl=false,
      x=>x.proof.complete=true,x=>x.baseReplyRevision--,x=>x.proof.departedSource={...a,revision:a.revision+1}]){
    const changed=structuredClone(e);change(changed);assert.equal(M.reduceSession(b,changed).accepted,false);
  }
});
