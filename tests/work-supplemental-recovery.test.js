'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const M=require('../model.js'),W=require('../work-execution.js');
const {contentFixture,chat,uuid}=require('./chatgpt-fixture.cjs');
const url=chat(1),id=M.normalizeURL(url).id,startedAt=100000;
const uid=n=>'work-'+uuid(n)+'-user',mid=n=>'work-'+uuid(n)+'-assistant';
const saved={author:'user',phase:'complete',messageId:uid(2),userMessageId:uid(2),revision:3,observedAt:90000,
  retiredMessageIds:[mid(1),uid(1)],marker:{schema:1,generation:3,approval:0,documentId:'old',routeEpoch:1,sequence:2}};
const running={schema:1,phase:'running',revision:1,instance:'supplemental-execution',generation:1,approval:0,baseReplyRevision:3,
  source:{tabId:1,browserDocumentId:'old-browser',documentId:'old',routeEpoch:1,sequence:3}};
const proof={adapter:'work-execution-v1',route:id,turnId:uuid(1),messageId:uuid(1001),userMessageId:uid(2),exchangeId:uuid(90)};
function metadata(){return {route:id,latestPage:true,current:uuid(1001),sequence:1,requestedAt:startedAt,messages:[
  {id:uuid(1),role:'user',exchange:uuid(90)},
  {id:uuid(2),role:'user',exchange:uuid(90),parent:uuid(1)},
  {id:uuid(1001),role:'assistant',exchange:uuid(90),parent:uuid(2),complete:true,publicAnswer:true}]};}
async function setup(mode='reloaded',options={}){
  const state=M.addBookmark(M.emptyState(),{url,title:'Supplemental completion'}),original=state.bookmarks[0];
  Object.assign(original,{replyState:structuredClone(saved),activity:structuredClone(running)});
  const departed=mode.startsWith('departed');if(departed)original.activity.source.tabId=2;
  if(mode==='unresolved')original.activity.phase='unresolved';
  if(mode==='bound')original.activity.messageId=mid(2);
  if(mode==='different-activity')original.activity.messageId=mid(3);
  if(mode==='permission')Object.assign(original.activity,{phase:'awaiting_permission',permissionToken:'request'});
  if(mode==='retired-final')original.replyState.retiredMessageIds.push(uuid(1001));
  if(options.phase)original.activity.phase=options.phase;
  if(options.bound)original.activity.messageId=mid(2);
  if(options.savedPhase)Object.assign(original.replyState,{author:'assistant',phase:options.savedPhase,messageId:mid(2)});
  if(options.withoutActivity)delete original.activity;
  let view=metadata(),requested=true,peer=mode==='departed-source-present',attempts=0,composer,turn;
  if(mode==='no-history'||mode==='pending-history'){view=null;requested=mode==='pending-history';}
  if(mode==='running-history')view.messages.at(-1).complete=false;
  if(mode==='stale-history')view.requestedAt=startedAt-1;
  if(mode==='other-execution')view.messages[1].exchange=uuid(91);
  if(view&&(mode==='working-group'||options.grouped)){
    view.messages.forEach(m=>m.working=uuid(80));view.messages[0].exchange=uuid(80);
    view.messages.splice(1,0,{id:uuid(100),role:'tool',exchange:uuid(90),working:uuid(80),parent:uuid(1)});
  }
  if(mode==='later-user')view.messages.splice(2,0,{id:uuid(3),role:'user',exchange:uuid(90)});
  const f=await contentFixture({route:url,startedAt,initial:{sessionBookmarks:state},contentTimerDelay:options.visible?undefined:()=>60000,async beforeStart(g){
    g.document.readyState='complete';g.document.hidden=true;g.document.visibilityState='hidden';
    if(options.visible){g.document.hidden=false;g.document.visibilityState='visible';}
    const shell=g.node('div',{'data-app-shell-active-page':'true'}),main=g.node('main',{'data-app-shell-main-surface':'browser'},'',shell);
    const viewport=g.node('div',{'data-thread-frame-scrollbar':''},'',main);
    Object.assign(viewport,{clientHeight:400,scrollHeight:1000,scrollTop:600});
    const transcript=g.node('div',{'data-chatgpt-conversation-selection-target':uuid(1)},'',viewport);
    g.node('div',{'data-thread-scroll-footer':''},'',viewport);
    turn=g.work(1,{controls:false,indexed:true});transcript.append(turn.outer);
    if(mode==='collapsed'||options.collapsed){
      const answer=turn.content.children.at(-1),group=g.node('section',{},'',turn.content);
      g.node('h4',{'data-conversation-role':'user'},'You said:',group);
      const body=g.node('div',{class:'group/user-message','data-chatgpt-search-message-ids':uuid(2),'data-chatgpt-search-unit-key':uuid(1)+':4:user'},'',group);
      g.node('div',{class:'w-full','data-content-search-unit-key':uuid(1)+':4:user'},'Supplement',body);turn.content.append(answer);
    }
    if(mode==='unindexed')turn.content.children.at(-1).removeAttribute('data-chatgpt-search-message-ids');
    const owner=g.node('div',{'data-map-composer-conversation':uuid(1)},'',main);composer=g.composer('');owner.append(composer.form);
    if(mode==='stop')g.node('button',{'aria-label':'停止'},'',composer.form);
    if(mode==='draft')composer.input.textContent='Unsent';
    const c=g.context.chrome;c.tabs.get=async()=>({id:1,windowId:1,url,active:false});
    c.tabs.query=async()=>[{id:1,windowId:1,url,active:false},...(peer?[{id:2,url,active:true}]:[])];
    c.scripting.executeScript=async args=>[{frameId:0,documentId:'browser-document',result:args.world==='MAIN'?(args.args?.[2]?{view,requested}:view):url}];
    const set=c.storage.local.set.bind(c.storage.local);
    c.storage.local.set=async values=>{
      const b=values.sessionBookmarks?.bookmarks[0],completing=b?.replyState.revision===4&&!b.activity;
      if(completing)attempts++;await set(values);if(!completing)return;
      if(mode==='history-during-write'){view=null;requested=true;}
      if(mode==='sequence-during-write')view={...view,sequence:2};
      if(mode==='peer-during-write')peer=true;
      if(mode==='stop-during-write')g.node('button',{'aria-label':'停止'},'',composer.form);
      if(mode==='pair-during-write')turn.content.children.at(-1).setAttribute('data-chatgpt-search-message-ids',uuid(1002));
    };
  }});
  await f.elapse(2500);
  return {f,read:()=>f.bookmark(1),original,attempts:()=>attempts,async completeHistory(){
    view={...metadata(),sequence:2,requestedAt:f.now()};requested=true;
    await f.emitWindow('message',{source:f.window,origin:f.location.origin,data:{channel:'session-bookmarks-work-execution',route:id}});await f.elapse(1600);
  }};
}
for(const mode of ['reloaded','unresolved','bound','collapsed','departed','working-group'])test('supplemental final retires stale activity: '+mode,async()=>{
  const {f,read,attempts}=await setup(mode),b=read();
  assert.equal(attempts(),1);assert.equal(b.activity,undefined);assert.equal(b.replyState.revision,4);
  assert.equal(b.replyState.messageId,proof.messageId);assert.equal(b.replyState.userMessageId,uid(2));
  assert.deepEqual(b.replyState.workExecution,{...proof,...(mode==='working-group'?{workingId:uuid(80)}:{})});
  assert.deepEqual(b.replyState.retiredMessageIds,saved.retiredMessageIds);assert.equal(M.markerState(b).marker,'red');
  const health=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'health'});
  assert.equal(health.currentValid,true);assert.equal(health.confirmationBasis,'history');
  assert.ok(f.calls.some(c=>c.action==='work-recover-head'));assert.ok(!f.calls.some(c=>c.channel==='session-bookmarks-selection'));
});
for(const savedPhase of [null,'generating','complete'])for(const lifecycle of ['reloaded','departed'])for(const phase of ['running','unresolved'])
 for(const bound of [false,true])for(const collapsed of [false,true])for(const grouped of [false,true])
  for(const visible of [false,true])test(`completion matrix ${savedPhase||'user'}/${lifecycle}/${phase}/${bound?'bound':'unbound'}/${collapsed?'collapsed':'original'}/${grouped?'working':'exchange'}/${visible?'visible':'hidden'}`,async()=>{
   const {f,read}=await setup(lifecycle,{savedPhase,phase,bound,collapsed,grouped,visible}),b=read();
   assert.equal(M.markerState(b).marker,'red',M.markerState(b).marker==='red'?undefined:JSON.stringify(await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-diagnostics',action:'read'})));
   assert.equal(b.activity,undefined);assert.equal(b.replyState.messageId,proof.messageId);
   assert.equal(b.replyState.userMessageId,uid(2));assert.deepEqual(b.replyState.retiredMessageIds,[...saved.retiredMessageIds,...(savedPhase?[mid(2)]:[])]);
   const h=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'health'});assert.equal(h.currentValid,true);
  });
for(const savedPhase of [null,'generating','complete'])for(const grouped of [false,true])for(const collapsed of [false,true])for(const visible of [false,true])
 test('supplemental completion also recovers when activity was never saved: '+savedPhase+'/'+grouped+'/'+collapsed+'/'+visible,async()=>{
  const {f,read}=await setup('reloaded',{withoutActivity:true,savedPhase,collapsed,grouped,visible});
  assert.equal(read().replyState.messageId,proof.messageId);assert.equal(read().replyState.userMessageId,uid(2));assert.equal(M.markerState(read()).marker,'red');
  assert.equal((await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'health'})).currentValid,true);
});
for(const savedPhase of ['generating','complete'])for(const mode of ['no-history','pending-history','running-history','stale-history','other-execution','later-user','unindexed','retired-final','stop','draft'])
 test('missing activity does not authorize conflicting completion: '+savedPhase+'/'+mode,async()=>{
  const {read,original}=await setup(mode,{withoutActivity:true,savedPhase});assert.deepEqual(read().replyState,original.replyState);assert.equal(read().activity,undefined);
 });
for(const mode of ['history-during-write','stop-during-write','pair-during-write'])test('missing activity recovery rolls back changed evidence: '+mode,async()=>{
  const {read,original,attempts}=await setup(mode,{withoutActivity:true,savedPhase:'generating'});assert.equal(attempts(),1);assert.deepEqual(read().replyState,original.replyState);
});
for(const visible of [false,true])for(const partial of [false,true])for(const blocked of [null,'stop','draft','permission','pending-history','new-user'])
 test('a locally submitted follow-up completes in its original document: '+visible+'/'+partial+'/'+blocked,async()=>{
  const state=M.addBookmark(M.emptyState(),{url,title:'Live follow-up'});let turn,composer,transcript,view=null;
  const f=await contentFixture({route:url,startedAt,initial:{sessionBookmarks:state},contentTimerDelay:visible?undefined:()=>60000,beforeStart(g){
    g.document.readyState='complete';g.document.hidden=!visible;g.document.visibilityState=visible?'visible':'hidden';
    const shell=g.node('div',{'data-app-shell-active-page':'true'}),main=g.node('main',{'data-app-shell-main-surface':'browser'},'',shell);
    const viewport=g.node('div',{'data-thread-frame-scrollbar':''},'',main);Object.assign(viewport,{clientHeight:400,scrollHeight:1000,scrollTop:600,dispatchEvent:()=>true});g.context.Event=Event;
    transcript=g.node('div',{'data-chatgpt-conversation-selection-target':uuid(1)},'',viewport);g.node('div',{'data-thread-scroll-footer':''},'',viewport);
    turn=g.work(1,{controls:false,indexed:true});transcript.append(turn.outer);
    const owner=g.node('div',{'data-map-composer-conversation':uuid(1)},'',main);composer=g.composer('');owner.append(composer.form);
    const c=g.context.chrome;c.tabs.get=async()=>({id:1,windowId:1,url,active:true});c.tabs.query=async()=>[{id:1,windowId:1,url,active:true}];
    c.windows={get:async()=>({focused:true})};
    c.scripting.executeScript=async args=>[{frameId:0,documentId:'browser-document',result:args.world==='MAIN'?{view,requested:true}:url}];
  }});
  await f.elapse(1600);assert.equal(M.markerState(f.bookmark(1)).marker,'red');
  composer.input.textContent='Supplement';await f.dispatch('click',composer.send);composer.input.textContent='';
  let next=f.work(2,{text:'Supplement',assistant:false,controls:false});transcript.append(next.outer);
  const stop=f.node('button',{'aria-label':'停止'},'',composer.form);await f.mutate();await f.elapse(1500);
  assert.equal(f.bookmark(1).replyState.author,'user');assert.equal(f.bookmark(1).replyState.userMessageId,uid(2));
  assert.equal(f.bookmark(1).activity?.phase,'running');assert.equal(f.bookmark(1).activity.messageId,undefined);
  if(partial){next.outer.remove();next=f.work(2,{text:'Supplement',phase:'in_progress',controls:false});transcript.append(next.outer);
    await f.mutate();await f.elapse(1200);assert.equal(f.bookmark(1).replyState.phase,'generating');}
  const answer=turn.content.children.at(-1),group=f.node('section',{},'',turn.content);
  f.node('h4',{'data-conversation-role':'user'},'You said:',group);
  const body=f.node('div',{class:'group/user-message','data-chatgpt-search-message-ids':uuid(2),'data-chatgpt-search-unit-key':uuid(1)+':4:user'},'',group);
  f.node('div',{class:'w-full','data-content-search-unit-key':uuid(1)+':4:user'},'Supplement',body);turn.content.append(answer);
  next.outer.remove();if(blocked!=='stop')stop.remove();view={...metadata(),requestedAt:f.now()};view.messages.forEach(m=>m.working=uuid(80));view.messages[0].exchange=uuid(80);
  if(blocked==='draft')composer.input.textContent='Unsent draft';
  if(blocked==='permission'){turn.turn.setAttribute('data-talvt-turn-state','pending');const card=f.node('section',{},'',answer);
    f.node('button',{},'Allow once',card);f.node('button',{},'Deny',card);}
  if(blocked==='pending-history')view.messages.at(-1).complete=false;
  if(blocked==='new-user'){view.messages.push({id:uuid(3),role:'user',exchange:uuid(91),working:uuid(91)});view.current=uuid(3);}
  await f.mutate();await f.emitWindow('message',{source:f.window,origin:f.location.origin,data:{channel:'session-bookmarks-work-execution',route:id}});await f.elapse(2300);
  if(blocked){assert.notEqual(M.markerState(f.bookmark(1)).marker,'red');assert.ok(f.bookmark(1).activity);return;}
  assert.equal(M.markerState(f.bookmark(1)).marker,'red',JSON.stringify(await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-diagnostics',action:'read'})));
  assert.equal(f.bookmark(1).activity,undefined);assert.equal(f.bookmark(1).replyState.messageId,proof.messageId);
  assert.equal(f.bookmark(1).replyState.userMessageId,uid(2));
  const h=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'health'});assert.equal(h.currentValid,true);
  composer.input.textContent='Next';await f.dispatch('click',composer.send);composer.input.textContent='';
  const latest=f.work(3,{text:'Next',assistant:false,controls:false});transcript.append(latest.outer);await f.mutate();await f.elapse(1300);
  assert.equal(f.bookmark(1).replyState.userMessageId,uid(3));assert.notEqual(M.markerState(f.bookmark(1)).marker,'red');
});
test('follow-up exchange completes within its explicit original working turn',()=>{
  const view=metadata();view.messages.forEach(m=>m.working=uuid(80));view.messages[0].exchange=uuid(80);
  const pair={author:'assistant',phase:'complete',turnId:uuid(1),messageId:mid(1),userMessageId:uid(1),realUserMessageId:uuid(2),realMessageId:uuid(1001)};
  assert.deepEqual(W.completion(view,pair,uid(2)),{...proof,workingId:uuid(80)});
  for(const alter of [v=>delete v.messages[0].working,v=>v.messages[1].working=uuid(81),
    v=>v.messages[2].working=uuid(81),v=>v.messages[1].exchange=uuid(91),
    v=>v.messages.splice(2,0,{id:uuid(101),role:'tool',working:uuid(80),exchange:uuid(81)}),
    v=>v.messages.push({id:uuid(3),role:'user',exchange:uuid(92),working:uuid(92)})]){
    const changed=structuredClone(view);alter(changed);assert.equal(W.completion(changed,pair,uid(2)),null);
  }
});
for(const savedPhase of [null,'generating','complete'])for(const grouped of [false,true])for(const mode of ['no-history','pending-history','running-history','stale-history','other-execution','later-user','unindexed',
  'different-activity','permission','retired-final','stop','draft','departed-source-present'])test('supplemental recovery retains state: '+mode+'/'+savedPhase+'/'+grouped,async()=>{
  const {read,attempts,original}=await setup(mode,{savedPhase,grouped});assert.equal(attempts(),0);
  assert.deepEqual(read().replyState,original.replyState);assert.deepEqual(read().activity,original.activity);assert.notEqual(M.markerState(read()).marker,'red');
});
for(const mode of ['history-during-write','sequence-during-write','peer-during-write','stop-during-write','pair-during-write'])test('supplemental recovery rolls back changed evidence: '+mode,async()=>{
  const {read,attempts,original}=await setup(mode);assert.equal(attempts(),1);
  assert.deepEqual(read().replyState,original.replyState);assert.deepEqual(read().activity,original.activity);
});
test('a fresh terminal snapshot wakes a supplemental recovery with delayed page timers',async()=>{
  const {read,completeHistory}=await setup('running-history');assert.notEqual(M.markerState(read()).marker,'red');
  await completeHistory();assert.equal(M.markerState(read()).marker,'red');assert.equal(read().activity,undefined);
});
test('supplemental recovery reducer requires verified proof, unchanged basis and a new document',()=>{
  const bookmark={id,replyState:saved,activity:running},input={author:'assistant',phase:'complete',messageId:proof.messageId,userMessageId:proof.userMessageId,
    workExecution:proof,observedAt:startedAt,sourceTabId:1,baseRevision:3,activityBasis:running,
    evidence:{schema:1,documentId:'new',routeEpoch:1,sequence:1},replacementSource:{successor:true,documentId:'new',browserDocumentId:'new-browser',workExecution:proof}};
  assert.equal(M.reduceSession(bookmark,input).accepted,true);
  for(const change of [{workExecution:null},{userMessageId:uid(3)},{messageId:uuid(1002)},
    {replacementSource:{...input.replacementSource,workExecution:{...proof,exchangeId:uuid(91)}}},
    {replacementSource:{...input.replacementSource,documentId:'old',browserDocumentId:'old-browser'}}])
    assert.equal(M.reduceSession(bookmark,{...input,...change}).accepted,false);
  for(const change of [{activity:{...running,revision:2}},{replyState:{...saved,revision:4}},{activity:{...running,messageId:mid(3)}}])
    assert.equal(M.reduceSession({...bookmark,...change},input).accepted,false);
});
for(const savedPhase of [null,'generating','complete','without-activity'])test('closed supplemental completion resumes a 0.4.72 conflict only once: '+savedPhase,async()=>{
  const C=require('../closed-watch.js'),{fixture}=require('./closed-watch-fixture.cjs'),f=fixture({open:false}),b=f.values.sessionBookmarks.bookmarks[0];
  Object.assign(b,{replyState:structuredClone(saved),activity:structuredClone(running)});
  if(savedPhase)Object.assign(b.replyState,{author:'assistant',phase:savedPhase==='without-activity'?'generating':savedPhase,messageId:mid(2)});
  if(savedPhase==='without-activity')delete b.activity;
  f.values[C.KEY]={schema:2,conflicts:[{id,revision:3,activityRevision:b.activity?.revision||0,activityInstance:b.activity?.instance||null,at:f.now(),
    successorRecovery:true,userCompletionRecovery:true,activityGapRecovery:true}]};
  await f.service.recover();assert.equal(f.jobs().length,1);assert.equal(f.jobs()[0].dueAt,f.now()+C.INTERVAL);
  f.browser.tabs.sendMessage=async(tabId,message)=>({id,url:f.tabs.get(tabId).url,version:f.browser.runtime.getManifest().version,
    requestId:message.requestId,sampledAt:f.now(),initialized:true,storedRevision:3,replyState:structuredClone(b.replyState),activity:structuredClone(b.activity),stateConflict:true});
  f.advance();await f.service.tick();f.advance();await f.service.tick();assert.equal(f.jobs().length,0);assert.equal(f.created.length,2);
  assert.equal(f.values[C.KEY].conflicts[0].supplementalCompletionRecovery,true);
  f.restart();await f.service.recover();f.advance();await f.service.tick();assert.equal(f.created.length,2);assert.equal(f.jobs().length,0);
});
