'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const W=require('../work-execution.js'),M=require('../model.js');
const {projectJSON}=require('../network-metadata.js');
const {contentFixture,fixture,chat,uuid}=require('./chatgpt-fixture.cjs');
const id=M.normalizeURL(chat(1)).id,uid=n=>`work-${uuid(n)}-user`,mid=n=>`work-${uuid(n)}-assistant`;
const finalId=uuid(1001),exchange=uuid(90);
const message=(n,role,parent,extra={})=>({id:typeof n==='number'?uuid(n):n,author:{role},status:'finished_successfully',end_turn:role==='assistant',
  metadata:{parent_id:parent?uuid(parent):null,turn_exchange_id:exchange,working_turn_id:exchange},...extra});
function payload(){return {conversation_id:uuid(1),current_node:finalId,page_info:{end_cursor:finalId,has_next_page:false},messages:[message(1,'user'),message(2,'user',1),message(finalId,'assistant',2)]};}
const pair={author:'assistant',phase:'complete',turnId:uuid(1),messageId:mid(1),userMessageId:uid(1),realUserMessageId:uuid(1),realMessageId:finalId};
const tick=async(f,n=35)=>{for(let i=0;i<n;i++)await f.advance(100);};
function initial(){
  const state=M.addBookmark(M.emptyState(),{url:chat(1),title:'Supplemental message'});
  state.bookmarks[0].replyState={author:'user',phase:'complete',messageId:uid(2),userMessageId:uid(2),revision:86,observedAt:100,
    marker:{schema:1,generation:86,approval:0,documentId:'prior',routeEpoch:1,sequence:2},retiredMessageIds:[mid(1),uid(1)]};
  return state;
}
function appendSupplementalUser(f,turn,n=2){
  const answer=turn.content.children.at(-1),group=f.node('section',{},'',turn.content);
  f.node('h4',{'data-conversation-role':'user'},'You said:',group);
  const key=uuid(1)+':4:user';
  const body=f.node('div',{class:'group/user-message','data-chatgpt-search-message-ids':uuid(n),
    'data-chatgpt-search-unit-key':key},'',group);
  f.node('div',{class:'w-full','data-content-search-unit-key':key},'Supplemental question',body);
  turn.content.append(answer);
}
async function setup(mode='complete'){
  const state=initial();let turn,composer,view=W.snapshot(payload(),uuid(1)),mainReads=0;
  if(mode==='missing-metadata')view=null;
  if(mode==='other-execution')view.messages[1].exchange=uuid(91);
  const f=await contentFixture({initial:{sessionBookmarks:state},beforeStart(g){
    turn=g.work(1,{controls:false,indexed:true});composer=g.composer();
    if(mode==='supplemental-dom'||mode==='different-supplemental-dom')appendSupplementalUser(g,turn,mode==='supplemental-dom'?2:3);
    g.document.hidden=true;g.document.visibilityState='hidden';
    if(mode==='unindexed')turn.content.children.at(-1).removeAttribute('data-chatgpt-search-message-ids');
    if(mode==='stop')g.node('button',{'data-testid':'stop-button'},'Stop',composer.form);
    if(mode==='draft')composer.input.textContent='Unsent';
    const c=g.context.chrome;
    c.scripting.executeScript=async args=>{
      if(args.world==='MAIN'){mainReads++;return [{frameId:0,documentId:'browser-document',result:view}];}
      return [{frameId:0,documentId:'browser-document',result:chat(1)}];
    };
    const set=c.storage.local.set;
    c.storage.local.set=async values=>{
      await set(values);
      if(values.sessionBookmarks?.bookmarks[0].replyState?.revision===87){
        if(mode==='stop-during-write')g.node('button',{'data-testid':'stop-button'},'Stop',composer.form);
        if(mode==='metadata-during-write')view={...view,current:uuid(99)};
      }
    };
  }});
  await tick(f);return {f,state,turn,composer,mainReads:()=>mainReads,setView:value=>{view=value;}};
}
test('latest Work execution ties its final reply to the supplemental user',()=>{
  const proof=W.completion(W.snapshot(payload(),uuid(1)),pair,uid(2));
  assert.deepEqual(proof,{adapter:'work-execution-v1',route:id,turnId:uuid(1),messageId:finalId,userMessageId:uid(2),exchangeId:exchange});
});
for(const [name,change] of Object.entries({
  'different execution':p=>p.messages[1].metadata.turn_exchange_id=uuid(91),
  'different working turn':p=>p.messages[1].metadata.working_turn_id=uuid(91),
  'not ended':p=>p.messages[2].end_turn=false,
  'still running':p=>p.messages[2].status='in_progress',
  'failed':p=>p.messages[2].status='failed',
  'later user':p=>{p.messages.push(message(3,'user',2));p.messages[2].metadata.parent_id=uuid(3);},
  'not latest page':p=>p.page_info.has_next_page=true,
  'missing page proof':p=>delete p.page_info,
  'page cursor mismatch':p=>p.page_info.end_cursor=uuid(99),
  'cycle':p=>p.messages[1].metadata.parent_id=uuid(2),
  'unrelated branch':p=>p.current_node=uuid(99),
  'reversed users':p=>{p.messages[2].metadata.parent_id=uuid(1);p.messages[0].metadata.parent_id=uuid(2);},
  'duplicate identity':p=>p.messages.push(p.messages[1]),
  'foreign conversation':p=>p.conversation_id=uuid(9)
}))test('execution proof rejects '+name,()=>{const p=payload();change(p);assert.equal(W.completion(W.snapshot(p,uuid(1)),pair,uid(2)),null);});
test('latest execution remains provable when the server omits intermediate tool parents',()=>{
  const p=payload();p.messages[1].metadata.parent_id=uuid(99);p.messages[2].metadata.parent_id=uuid(98);
  assert.ok(W.completion(W.snapshot(p,uuid(1)),pair,uid(2)));
});
test('unknown parents never permit a mixed execution in the latest response',()=>{
  const p=payload();p.messages.splice(1,0,message(3,'tool',99));p.messages[1].metadata.turn_exchange_id=uuid(91);
  assert.equal(W.completion(W.snapshot(p,uuid(1)),pair,uid(2)),null);
});
test('same execution alone cannot prove a different rendered final message',()=>{
  assert.equal(W.completion(W.snapshot(payload(),uuid(1)),{...pair,realMessageId:uuid(333)},uid(2)),null);
});
test('DOM reads repeated IDs only on the indexed final group',()=>{
  const f=fixture(),turn=f.work(1,{indexed:true,controls:false});f.composer();
  assert.deepEqual(JSON.parse(JSON.stringify(f.D.executionPair(f.document))),pair);
  turn.content.children.at(-1).setAttribute('data-chatgpt-search-message-ids',`${finalId} ${uuid(99)}`);
  assert.equal(f.D.executionPair(f.document),null);
});

test('collapsed Work turn pairs its final answer with the last indexed supplemental user',()=>{
  const f=fixture(),turn=f.work(1,{indexed:true,controls:false});f.composer();
  appendSupplementalUser(f,turn);
  const actual=JSON.parse(JSON.stringify(f.D.executionPair(f.document)));
  assert.deepEqual(actual,{...pair,realUserMessageId:uuid(2)});
  assert.ok(W.completion(W.snapshot(payload(),uuid(1)),actual,uid(2)));
  assert.equal(W.completion(W.snapshot(payload(),uuid(1)),{...actual,realUserMessageId:uuid(3)},uid(2)),null);
});

test('completed collapsed turn restores the supplemental user red marker while hidden',async()=>{
  const {f}=await setup('supplemental-dom'),b=f.bookmark(1);
  assert.equal(b.replyState.messageId,finalId);assert.equal(b.replyState.userMessageId,uid(2));
  assert.equal(M.markerState(b).marker,'red');
  const health=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'health'});
  assert.equal(health.currentValid,true);assert.equal(f.document.hidden,true);
});
test('metadata projection omits message contents and unrelated fields',()=>{
  const p=payload();p.messages[0].content={parts:['PRIVATE']};p.messages[2].metadata.token='SECRET';
  const text=JSON.stringify(W.snapshot(p,uuid(1)));assert.ok(!text.includes('PRIVATE'));assert.ok(!text.includes('SECRET'));
});
test('r86 supplemental user recovers in the background without unretiring the old render IDs',async()=>{
  const {f,mainReads}=await setup(),b=f.bookmark(1);
  assert.equal(b.replyState.messageId,finalId);assert.equal(b.replyState.userMessageId,uid(2));assert.equal(b.replyState.revision,87);
  assert.equal(M.markerState(b).marker,'red');assert.ok(mainReads()>=3);
  assert.deepEqual(b.replyState.retiredMessageIds,[mid(1),uid(1)]);
  const health=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'health'});
  assert.equal(health.currentValid,true);assert.equal(health.storedRevision,87);
  const panel=await f.mountPanel();await tick(f);assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');
});
for(const mode of ['missing-metadata','other-execution','unindexed','stop','draft','stop-during-write','metadata-during-write','different-supplemental-dom'])
  test('invalid or changed execution evidence preserves saved user state: '+mode,async()=>{
    const {f,state}=await setup(mode);assert.deepEqual(f.bookmark(1).replyState,state.bookmarks[0].replyState);
    assert.notEqual(M.markerState(f.bookmark(1)).marker,'red');
  });
test('accepted association survives reload without requiring another API response',async()=>{
  const first=await setup(),state=structuredClone(first.f.values.sessionBookmarks);
  const f=await contentFixture({initial:{sessionBookmarks:state},beforeStart(g){g.work(1,{indexed:true,controls:false});g.composer();}});
  await tick(f);assert.deepEqual(f.bookmark(1).replyState,state.bookmarks[0].replyState);
  const health=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'health'});
  assert.equal(health.currentValid,true);
});
test('late page snapshot wakes a hidden conflict collector',async()=>{
  const {f,setView}=await setup('missing-metadata');setView(W.snapshot(payload(),uuid(1)));
  await f.emitWindow('message',{source:f.window,origin:f.location.origin,data:{channel:'session-bookmarks-work-execution',route:id}});
  await tick(f);assert.equal(f.bookmark(1).replyState.messageId,finalId);
});
test('new confirmed question after recovery clears red normally',async()=>{
  const {f,composer}=await setup();composer.input.textContent='New question';await f.dispatch('click',composer.send);
  f.work(3,{text:'New question',assistant:false,controls:false});composer.input.textContent='';await f.mutate();await tick(f);
  assert.equal(f.bookmark(1).replyState.messageId,uid(3));assert.notEqual(M.markerState(f.bookmark(1)).marker,'red');
});

function boundPayload(at) {
  return {...payload(),messages:[message(1,'user'),message(finalId,'assistant',1,{
    recipient:'all',channel:'final',create_time:at/1000,content:{content_type:'text',parts:['private answer']}})]};
}
function boundView(p,at) {
  const view=W.snapshot(projectJSON(JSON.stringify(p),W.SHAPE),uuid(1));
  return view && {...view,sequence:1,requestedAt:at};
}
const generating={author:'assistant',phase:'generating',messageId:mid(1),userMessageId:uid(1),observedAt:10000};
const missing={phase:'unresolved',messageId:mid(1)};
const confirms=(view,history=generating,activity=missing)=>W.boundAnswer(view,id,history,activity,11000,15000);
test('a recent public final belongs to the bound Work turn after its DOM disappears',()=>{
  const view=boundView(boundPayload(13000),14000);
  assert.equal(confirms(view),finalId);assert.ok(!JSON.stringify(view).includes('private answer'));
  const preallocated=boundView(boundPayload(5000),14000);
  assert.equal(confirms(preallocated),null);
  assert.equal(confirms({...preallocated,inProgressRequestedAt:12000}),finalId);
  assert.equal(confirms({...preallocated,inProgressRequestedAt:10500}),null);
});
test('multipart answers project only text presence while preserving the existing message-count budget',()=>{
  const p=boundPayload(13000);
  p.messages[1].content.parts=[...Array(5000).fill(''),'private answer'];
  const projected=projectJSON(JSON.stringify(p),W.SHAPE,{maxItems:2,maxTokens:10000});
  assert.equal(projected.messages[1].content.parts,true);assert.ok(!JSON.stringify(projected).includes('private answer'));
  assert.equal(confirms({...W.snapshot(projected,uuid(1)),sequence:1,requestedAt:14000}),finalId);
});
for(const [name,change] of Object.entries({
  'unfinished generation':p=>p.messages[1].end_turn=false,
  'tool recipient':p=>p.messages[1].recipient='browser',
  'analysis channel':p=>p.messages[1].channel='analysis',
  'nonpublic message':p=>p.messages[1].metadata.is_visually_hidden_from_conversation=true,
  'reasoning content':p=>p.messages[1].content.content_type='reasoning_recap',
  'empty text':p=>p.messages[1].content.parts=['', ' \n\t\u2002',{},true],
  'different user':p=>p.messages[0].id=uuid(7),
  'interleaved exchange':p=>p.messages.splice(1,0,message(78,'tool',1,{metadata:{turn_exchange_id:uuid(19)}})),
  'another submit in same exchange':p=>p.messages.splice(1,0,message(7,'user',1)),
  'known backwards parent':p=>p.messages[1].metadata.parent_id=finalId
}))test('unmounted history cannot complete from '+name,()=>{
  const p=boundPayload(13000);change(p);assert.equal(confirms(boundView(p,14000)),null);
});
test('request time, retained IDs, execution phase and route independently gate unmounted completion',()=>{
  const v=boundView(boundPayload(13000),14000);
  for (const view of [{...v,requestedAt:10500},{...v,requestedAt:16000},{...v,route:'chatgpt:'+uuid(2)}]) assert.equal(confirms(view),null);
  for (const phase of ['running','awaiting_permission','complete']) assert.equal(confirms(v,generating,{...missing,phase}),null);
  for (const messageId of [mid(99),null]) assert.equal(confirms(v,generating,{...missing,messageId}),null);
  for (const retired of [uid(1),mid(1),finalId]) assert.equal(confirms(v,{...generating,retiredMessageIds:[retired]}),null);
});

async function hiddenRun(mode) {
  let turn,composer,stop,view=null,onSave=null,foreign=false;
  const state=M.addBookmark(M.emptyState(),{url:chat(1),title:'Hidden execution'});
  const archived=mode==='opened-archive', {archive,...active}=M.removeBookmark(state,id);
  const initial=archived?{sessionBookmarks:active,sessionBookmarksRemoved:{version:1,archive},sessionBookmarksSelectedCategory:M.REMOVED}:{sessionBookmarks:state};
  const f=await contentFixture({initial,beforeStart(g){
    turn=g.work(1,{phase:'in_progress',controls:false});composer=g.composer();stop=g.node('button',{'aria-label':'停止'},'',composer.form);
    const c=g.context.chrome;
    c.tabs.get=async()=>({id:1,windowId:1,active:!g.document.hidden,url:chat(1)});
    c.windows={get:async()=>({focused:true})};
    c.scripting.executeScript=async args=>[{frameId:0,documentId:foreign?'other-document':'browser-document',result:args.world==='MAIN'?view:chat(1)}];
    const set=c.storage.local.set;
    c.storage.local.set=async values=>{await set(values);if(values.sessionBookmarks?.bookmarks[0].activity?.phase==='complete')onSave?.();};
  }});
  const read=async()=>archived?(await f.chrome.storage.session.get('sessionBookmarksOpenedArchive')).sessionBookmarksOpenedArchive?.bookmarks[0]:f.bookmark(1);
  await f.elapse(1400);
  assert.equal((await read()).activity?.phase,'running');assert.equal((await read()).replyState.phase,'generating');
  f.document.hidden=true;f.document.visibilityState='hidden';stop.remove();
  if(mode==='lost-permission'){
    turn.turn.setAttribute('data-talvt-turn-state','pending');
    const card=f.node('section',{},'',turn.content.children.at(-1));
    f.node('button',{},'Allow once',card);f.node('button',{},'Deny',card);
    await f.mutate();await f.elapse(1200);assert.equal(f.bookmark(1).activity.phase,'awaiting_permission');
  }
  if(mode==='renderer'){
    turn.turn.setAttribute('data-talvt-turn-state','complete');
    const body=turn.turn.querySelector('[data-conversation-role="assistant"]').nextElementSibling;
    const failed=f.node('div',{'data-dil-response':''},'',body);
    f.node('span',{'data-dil-render-failed':''},'Failed to render',failed);
  } else turn.outer.remove();
  await f.mutate();await f.elapse(1300);
  assert.equal((await read()).activity?.phase,'unresolved');assert.equal(M.markerState(await read()).marker,null);
  const wake=async()=>{await f.emitWindow('message',{source:f.window,origin:f.location.origin,data:{channel:'session-bookmarks-work-execution',route:id}});await f.elapse(1100);};
  const next=()=>boundView(boundPayload(f.now()),f.now());
  view=mode==='absent'?null:next();
  if(mode==='foreign-document')foreign=true;
  if(mode==='during-write')onSave=()=>{view=null;onSave=null;};
  if(mode==='stop-during-write')onSave=()=>{f.node('button',{'aria-label':'停止'},'',composer.form);onSave=null;};
  if(mode==='new-stop')f.node('button',{'aria-label':'停止'},'',composer.form);
  if(mode==='permission'){
    const pending=f.work(1,{phase:'pending'}),card=f.node('div',{},'',pending.content.children.at(-1));
    f.node('button',{},'Allow once',card);f.node('button',{},'Deny',card);
  }
  await wake();
  return {f,turn,composer,wake,read,retry:async()=>{view=next();await wake();}};
}
for(const mode of ['empty','renderer'])test('hidden original document completes a bound '+mode+' tail from history',async()=>{
  const {f}=await hiddenRun(mode),b=f.bookmark(1);
  assert.equal(b.activity.phase,'complete');assert.equal(M.markerState(b).marker,'red');
  assert.equal(f.document.hidden,true);
  const diagnostic=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-diagnostics',action:'read'});
  assert.equal(diagnostic.collection.boundWorkCheck.status,'confirmed');
  assert.ok(diagnostic.collection.history.some(e=>e.gap?.reason===(mode==='renderer'?'reply-render-failed':'no-messages')&&e.gap.visibility==='hidden'));
});
for(const mode of ['absent','foreign-document','during-write','stop-during-write','new-stop','permission','lost-permission'])test('hidden source preserves current execution for '+mode,async()=>{
  const {f,retry}=await hiddenRun(mode);
  assert.notEqual(M.markerState(f.bookmark(1)).marker,'red');
  if(mode==='during-write'||mode==='absent'){await retry();assert.equal(M.markerState(f.bookmark(1)).marker,'red');}
});
test('a new submit clears a history-confirmed red marker before the old turn remounts',async()=>{
  const {f,composer}=await hiddenRun('empty');
  composer.input.textContent='Next question';await f.dispatch('click',composer.send);composer.input.textContent='';
  const next=f.work(2,{text:'Next question',phase:'in_progress',controls:false});
  const stop=f.node('button',{'aria-label':'停止'},'',composer.form);await f.mutate();await f.elapse(1300);
  assert.equal(f.bookmark(1).activity.messageId,mid(2));assert.equal(M.markerState(f.bookmark(1)).marker,null);
  stop.remove();next.turn.setAttribute('data-talvt-turn-state','complete');await f.mutate();await f.elapse(1400);
  assert.equal(f.bookmark(1).activity.messageId,mid(2));assert.equal(M.markerState(f.bookmark(1)).marker,'red');
});
test('open removed chats can confirm a missing tail and closing the last tab ends collection',async()=>{
  const {f,read}=await hiddenRun('opened-archive');
  assert.equal(M.markerState(await read()).marker,'red');assert.equal(f.bookmark(1),undefined);
  f.chrome.tabs.query=async()=>[];f.chrome.tabs.get=async()=>{throw Error('tab closed');};
  await require('node:vm').runInContext('openedArchive.sync()',f.context);
  assert.equal(await read(),undefined);assert.equal(f.values.sessionBookmarksRemoved.archive[0].replyState,undefined);
});
