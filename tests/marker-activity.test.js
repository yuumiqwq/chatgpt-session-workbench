'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),M=require('../model.js');
const id='chatgpt:08880000-c0de-4000-8000-000000000005';
const saved={author:'assistant',phase:'complete',revision:12,observedAt:1793171131642,messageId:'work-957e5d6e-3f78-4206-b146-a10ee5d8ec74-assistant',userMessageId:'work-957e5d6e-3f78-4206-b146-a10ee5d8ec74-user'};
const tail='work-16d7279c-b807-4a3e-a284-6677936e31de-assistant';
function bookmark(){return{...M.addBookmark(M.emptyState(),{url:'https://chatgpt.com/c/'+id.slice(8),title:'r12'}).bookmarks[0],replyState:structuredClone(saved)};}
function event(phase,seq=1,extra={}){return{kind:'activity',phase,instance:'execution:1',baseRevision:0,baseReplyRevision:12,source:{tabId:1,browserDocumentId:'browser-doc',documentId:'content-doc',routeEpoch:1,sequence:seq,current:true},proof:{adapter:'composer-form-v1',route:id,currentControl:true},...extra};}
test('a sole background source checks the saved identities and existing activity at reduction time',()=>{
 const b=bookmark(), input=event('running');
 input.source.current=false; input.messageId=tail;
 Object.assign(input.proof,{soleOpenChat:true,head:tail,primaryTurnId:tail.slice(5,-10),primaryUserMessageId:'actual-user',active:true,complete:false});
 assert.equal(M.reduceSession(b,input).accepted,true);
 const replaced={...b,replyState:{...b.replyState,retiredMessageIds:['actual-user']}};
 assert.equal(M.reduceSession(replaced,input).accepted,false);
 const occupied=M.reduceSession(b,event('running')).current;
 assert.equal(M.reduceSession(occupied,{...input,instance:'another-execution',baseRevision:occupied.activity.revision}).accepted,false);
});
test('activity running recovers incident r12 without ancestry or an artificial send',()=>{
 const b=bookmark(),r=M.reduceSession(b,event('running'));assert.equal(r.accepted,true);assert.deepEqual(r.current.replyState,b.replyState);assert.equal(r.current.activity.phase,'running');assert.equal(M.markerState(r.current).marker,null);assert.deepEqual(M.replyCounts({bookmarks:[r.current]}),new Map());
 const unresolved=M.reduceSession(r.current,event('unresolved',2,{baseRevision:1,basis:r.current.activity}));assert.equal(unresolved.accepted,true);assert.equal(M.markerState(unresolved.current).marker,null);assert.deepEqual(unresolved.current.replyState,b.replyState);
 const complete=M.reduceSession(unresolved.current,event('complete',3,{baseRevision:2,basis:unresolved.current.activity,messageId:tail,completion:{instance:'execution:1',messageId:tail,output:true}}));assert.equal(complete.accepted,true);assert.equal(M.markerState(complete.current).marker,'red');assert.deepEqual(complete.current.replyState,b.replyState);
 assert.deepEqual(M.normalizeState({...M.emptyState(),bookmarks:[complete.current]}).state.bookmarks[0].activity,complete.current.activity);
});
test('raw global STOP and obsolete sources cannot start current activity',()=>{
 const b=bookmark();for(const e of [event('running',1,{proof:{adapter:'global-stop'}}),event('running',1,{source:{...event('running').source,current:false}}),event('running',1,{proof:{...event('running').proof,route:'chatgpt:other'}})])assert.equal(M.reduceSession(b,e).accepted,false);
});
test('a permission on a bound reply needs its current card and original source even in a focused tab',()=>{
 const original=bookmark(),running=M.reduceSession(original,event('running',1,{messageId:tail})).current;
 const ended=M.reduceSession(running,event('complete',2,{baseRevision:1,basis:running.activity,messageId:tail,
  completion:{instance:running.activity.instance,messageId:tail,output:true}})).current;
 const approval=event('awaiting_permission',3,{instance:'second-request',messageId:tail,baseRevision:ended.activity.revision,
  proof:{adapter:'bound-reply-v1',route:id,head:tail,replyId:tail,currentControl:true,permission:true},permissionToken:'B'});
 assert.equal(M.reduceSession(ended,approval).accepted,true);
 for(const change of [{source:{...approval.source,tabId:2}},{source:{...approval.source,browserDocumentId:'older'}},
  {messageId:'other'},{phase:'running'},{proof:{...approval.proof,permission:false}}])
  assert.equal(M.reduceSession(ended,{...approval,...change}).accepted,false);
 assert.equal(M.reduceSession(original,{...approval,baseRevision:0}).accepted,false);
});
test('activity permission outranks running and old basis cannot end a new cycle',()=>{
 let b=M.reduceSession(bookmark(),event('running')).current;
 const p=M.reduceSession(b,event('awaiting_permission',2,{baseRevision:1,basis:b.activity,permissionToken:'request-A'}));assert.equal(p.accepted,true);b=p.current;assert.equal(M.markerState(b).marker,'green');
 assert.equal(M.reduceSession(b,event('running',3,{baseRevision:2,basis:b.activity})).accepted,false);
 const resumed=M.reduceSession(b,event('running',3,{baseRevision:2,basis:b.activity,permissionResolved:'request-A'}));assert.equal(resumed.accepted,true);assert.equal(M.markerState(resumed.current).marker,null);
 const late=event('complete',99,{baseRevision:3,basis:p.current.activity,completion:{instance:'execution:1',messageId:'a',output:true}});assert.equal(M.reduceSession(resumed.current,late).accepted,false);
});

test('actual initial collector clears r12 with owned current composer, retains history through unresolved, then completes',async()=>{
 const {contentFixture}=require('./chatgpt-fixture.cjs');let turn,stop;
 const state=M.createCategory(M.emptyState(),{id:'family',name:'Family'});state.bookmarks=[{...bookmark(),categoryId:'family'}];
 const url='https://chatgpt.com/c/'+id.slice(8);
 const f=await contentFixture({route:url,initial:{sessionBookmarks:state},beforeStart(g){
  turn=g.work(1,{phase:'in_progress'});turn.outer.setAttribute('data-turn-key','16d7279c-b807-4a3e-a284-6677936e31de');turn.heading.remove();
  const composer=g.composer('');stop=g.node('button',{'data-testid':'stop-button'},'Stop',composer.form);
  g.context.chrome.tabs.get=async()=>({id:1,url,active:true,windowId:1});g.context.chrome.windows={get:async()=>({id:1,focused:true})};
 }});const panel=await f.mountPanel(),read=()=>f.values.sessionBookmarks.bookmarks[0];
 for(let i=0;i<10;i++)await f.advance(100);
 assert.equal(read().activity?.phase,'running');assert.deepEqual(read().replyState,saved);assert.equal(panel.querySelector('.reply-marker'),null);assert.equal(panel.querySelectorAll('.reply-count').length,0);
 assert.equal(f.calls.some(c=>c.action==='activity-observe'),true);assert.equal(f.calls.some(c=>c.observation?.author==='user'),false);
 stop.remove();turn.turn.setAttribute('data-talvt-turn-state','pending');await f.mutate();for(let i=0;i<5;i++)await f.advance(100);
 assert.equal(read().activity.phase,'unresolved');assert.equal(panel.querySelector('.reply-marker'),null);assert.deepEqual(read().replyState,saved);
 turn.turn.setAttribute('data-talvt-turn-state','complete');await f.mutate();for(let i=0;i<8;i++)await f.advance(100);
 assert.equal(read().activity.phase,'complete');assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');assert.equal(panel.querySelectorAll('.reply-count').length,1);assert.deepEqual(read().replyState,saved);
});

for(const place of ['global','history','voice'])test('actual initial collector rejects '+place+' stop ownership',async()=>{
 const {contentFixture}=require('./chatgpt-fixture.cjs');const b=bookmark(),url=b.url;
 const f=await contentFixture({route:url,initial:{sessionBookmarks:{...M.emptyState(),bookmarks:[b]}},beforeStart(g){
  const t=g.work(1,{phase:'in_progress'});t.heading.remove();const c=g.composer('');if(place==='history')t.content.append(c.form);
  g.node('button',place==='voice'?{'aria-label':'Stop voice'}:{'data-testid':'stop-button'},'Stop',place==='global'?g.document.body:c.form);
  g.context.chrome.tabs.get=async()=>({id:1,url,active:true,windowId:1});g.context.chrome.windows={get:async()=>({focused:true})};
 }});for(let i=0;i<8;i++)await f.advance(100);const panel=await f.mountPanel();assert.equal(f.values.sessionBookmarks.bookmarks[0].activity,undefined);assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');
});

for(const fault of ['held','failed','focus-race','document'])test('activity transaction '+fault+' keeps storage and projected marker consistent',async()=>{
 const {contentFixture}=require('./chatgpt-fixture.cjs');let release,focused=true,failed=false,form;
 const b=bookmark(),url=b.url;
 const f=await contentFixture({route:url,initial:{sessionBookmarks:{...M.emptyState(),bookmarks:[b]}},beforeStart(g){
  const t=g.work(1,{phase:'in_progress'});t.heading.remove();form=g.composer('').form;
  const chrome=g.context.chrome;chrome.tabs.get=async()=>({id:1,url,active:true,windowId:1});chrome.windows={get:async()=>({focused})};
  if(fault==='document')chrome.scripting.executeScript=async()=>[{frameId:0,documentId:'replaced-browser-document',result:url}];
  const set=chrome.storage.local.set;chrome.storage.local.set=async value=>{
   if(value.sessionBookmarks?.bookmarks[0].activity&&!failed){failed=true;if(fault==='failed')throw Error('one storage failure');if(['held','focus-race'].includes(fault))await new Promise(r=>release=r);}
   return set(value);
  };
 }});const panel=await f.mountPanel();f.node('button',{'data-testid':'stop-button'},'Stop',form);await f.mutate();for(let i=0;i<8;i++)await f.advance(100);
 if(fault==='held'||fault==='focus-race'){
  assert.equal(typeof release,'function');assert.equal(f.values.sessionBookmarks.bookmarks[0].activity,undefined);assert.equal(panel.querySelector('.reply-marker'),null);
  if(fault==='focus-race')focused=false;release();for(let i=0;i<8;i++)await f.advance(100);
  if(fault==='held')assert.equal(f.values.sessionBookmarks.bookmarks[0].activity.phase,'running');
  else{assert.equal(f.values.sessionBookmarks.bookmarks[0].activity,undefined);assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');}
 }else if(fault==='failed'){
  assert.equal(f.values.sessionBookmarks.bookmarks[0].activity,undefined);assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');await f.advance(6000);for(let i=0;i<8;i++)await f.advance(100);
  assert.equal(f.values.sessionBookmarks.bookmarks[0].activity.phase,'running');assert.equal(panel.querySelector('.reply-marker'),null);
 }else{assert.equal(f.values.sessionBookmarks.bookmarks[0].activity,undefined);assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');}
});

test('accepted next submit reaching assistant before sampling supersedes completed activity',async()=>{
 const {contentFixture}=require('./chatgpt-fixture.cjs');let turn,stop,composer;
 const b=bookmark(),url=b.url;
 const f=await contentFixture({route:url,startedAt:saved.observedAt+10000,initial:{sessionBookmarks:{...M.emptyState(),bookmarks:[b]}},beforeStart(g){
  turn=g.work(1,{phase:'in_progress'});turn.outer.setAttribute('data-turn-key','957e5d6e-3f78-4206-b146-a10ee5d8ec74');composer=g.composer('');stop=g.node('button',{'data-testid':'stop-button'},'Stop',composer.form);
  g.context.chrome.tabs.get=async()=>({id:1,url,active:true,windowId:1});g.context.chrome.windows={get:async()=>({focused:true})};
 }});const panel=await f.mountPanel();for(let i=0;i<8;i++)await f.advance(100);
 stop.remove();turn.turn.setAttribute('data-talvt-turn-state','complete');await f.mutate();for(let i=0;i<8;i++)await f.advance(100);
 const read=()=>f.values.sessionBookmarks.bookmarks[0];assert.equal(read().activity.phase,'complete');assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');
 // Mount the saved ancestor before the successful next submit, so the reply reducer
 // accepts a real ancestry edge rather than granting an arbitrary UUID authority.
 composer.input.textContent='next accepted message';await f.dispatch('click',composer.send);
 f.work(2,{text:'next accepted message',phase:'in_progress'});composer.input.textContent='';await f.mutate();for(let i=0;i<8;i++)await f.advance(100);
 assert.equal(read().replyState.phase,'generating');assert.equal(read().replyState.revision,13);assert.equal(read().activity,undefined);
 assert.equal(panel.querySelector('.reply-marker'),null);assert.equal(panel.querySelectorAll('.reply-count').length,0);
});

for(const mode of ['linked','unlinked','foreign'])test('reload unresolved activity completion requires exact saved head: '+mode,async()=>{
 const {contentFixture}=require('./chatgpt-fixture.cjs');let b=bookmark();
 b=M.reduceSession(b,event('running',1,{messageId:tail,source:{...event('running').source,tabId:1}})).current;
 b=M.reduceSession(b,event('unresolved',2,{baseRevision:1,basis:b.activity,messageId:tail})).current;
 const f=await contentFixture({route:b.url,startedAt:saved.observedAt+10000,initial:{sessionBookmarks:{...M.emptyState(),bookmarks:[b]}},beforeStart(g){
  const turn=g.work(1,{phase:'complete'});turn.outer.setAttribute('data-turn-key',mode==='foreign'?'11111111-1111-4111-8111-111111111111':'16d7279c-b807-4a3e-a284-6677936e31de');turn.heading.remove();turn.turn.id='current-execution';
  const c=g.composer('');if(mode!=='unlinked')c.form.setAttribute('aria-controls','current-execution');
  g.context.chrome.tabs.get=async()=>({id:1,url:b.url,active:true,windowId:1});g.context.chrome.windows={get:async()=>({focused:true})};
 }});const panel=await f.mountPanel();for(let i=0;i<12;i++)await f.advance(100);
 const current=f.values.sessionBookmarks.bookmarks[0];assert.equal(current.activity.phase,mode!=='foreign'?'complete':'unresolved');
 assert.equal(panel.querySelector('.reply-marker')?.textContent||null,mode!=='foreign'?'!':null);assert.deepEqual(current.replyState,saved);
});

for(const linked of [true,false])test('first permission without STOP requires composer ownership '+linked,async()=>{
 const {contentFixture}=require('./chatgpt-fixture.cjs');const b=bookmark();
 const f=await contentFixture({route:b.url,initial:{sessionBookmarks:{...M.emptyState(),bookmarks:[b]}},beforeStart(g){
  const t=g.work(1,{phase:'pending'});t.heading.remove();t.turn.id='request-owner';const c=g.composer('');if(linked)c.form.setAttribute('aria-controls','request-owner');
  const card=g.node('div',{},'',t.content);g.node('button',{},'Allow',card);g.node('button',{},'Deny',card);
  g.context.chrome.tabs.get=async()=>({id:1,url:b.url,active:true,windowId:1});g.context.chrome.windows={get:async()=>({focused:true})};
 }});const panel=await f.mountPanel();for(let i=0;i<10;i++)await f.advance(100);
 assert.equal(f.values.sessionBookmarks.bookmarks[0].activity?.phase,linked?'awaiting_permission':undefined);
 assert.equal(panel.querySelector('.reply-marker')?.textContent,linked?'?':'!');
});

test('accepted activity event replay is idempotent and shuffled old episodes cannot end the current one',()=>{
 let b=bookmark(),events=[];
 for(let n=1;n<=12;n++){
  const begin=event('running',n*4,{instance:'execution:'+n,baseRevision:b.activity?.revision||0});
  const started=M.reduceSession(b,begin);assert.equal(started.accepted,true);b=started.current;events.push(begin);
  assert.equal(M.reduceSession(b,begin).reason,'activity-replay');
  const permission=event('awaiting_permission',n*4+1,{instance:'execution:'+n,baseRevision:b.activity.revision,basis:b.activity,permissionToken:'approval:'+n});
  const entered=M.reduceSession(b,permission);assert.equal(entered.accepted,true);b=entered.current;events.push(permission);
  // A deterministic pseudo-random order covers every prior generation/token.
  for(const old of [...events].sort((a,c)=>(a.source.sequence*17%31)-(c.source.sequence*17%31))){
   const forged={...old,phase:'complete',baseRevision:b.activity.revision,source:{...old.source,sequence:9999},completion:{instance:old.instance,messageId:'a',output:true},messageId:'a'};
   assert.equal(M.reduceSession(b,forged).accepted,false);assert.equal(M.markerState(b).marker,'green');
  }
  const resumed=M.reduceSession(b,event('running',n*4+2,{instance:'execution:'+n,baseRevision:b.activity.revision,basis:b.activity,permissionResolved:'approval:'+n}));assert.equal(resumed.accepted,true);b=resumed.current;
  const complete=M.reduceSession(b,event('complete',n*4+3,{instance:'execution:'+n,baseRevision:b.activity.revision,basis:b.activity,messageId:'a',completion:{instance:'execution:'+n,messageId:'a',output:true}}));assert.equal(complete.accepted,true);b=complete.current;
 }
 assert.equal(b.activity.approval,12);assert.equal(b.activity.generation,12);assert.deepEqual(b.replyState,saved);
});

test('lost activity acknowledgement uses the exact storage receipt without duplicating execution or writes',async()=>{
 const {contentFixture}=require('./chatgpt-fixture.cjs');const b=bookmark();let form;
 const f=await contentFixture({route:b.url,initial:{sessionBookmarks:{...M.emptyState(),bookmarks:[b]}},beforeStart(g){
  const t=g.work(1,{phase:'in_progress'});t.heading.remove();form=g.composer('').form;
  g.context.chrome.tabs.get=async()=>({id:1,url:b.url,active:true,windowId:1});g.context.chrome.windows={get:async()=>({focused:true})};
 }});await f.mountPanel();const send=f.chrome.runtime.sendMessage;let dropped=false;
 f.chrome.runtime.sendMessage=async message=>{const r=await send(message);if(message.action==='activity-observe'&&!dropped){assert.equal(r.accepted,true);dropped=true;return undefined;}return r;};
 f.node('button',{'data-testid':'stop-button'},'Stop',form);await f.mutate();for(let i=0;i<6;i++)await f.advance(100);
 assert.equal(dropped,true);assert.equal(f.values.sessionBookmarks.bookmarks[0].activity.revision,1);
 await f.advance(6000);for(let i=0;i<6;i++)await f.advance(100);
 const attempts=f.calls.filter(c=>c.action==='activity-observe');assert.equal(attempts.length,1);
 assert.equal(f.values.sessionBookmarks.bookmarks[0].activity.revision,1);assert.equal(f.writes.filter(w=>w.sessionBookmarks?.bookmarks[0].activity).length,1);
});

for(const phase of ['complete','awaiting_permission'])for(const fail of [false,true])test('accepted new-user projection supersedes activity '+phase+' before commit, failure='+fail,async()=>{
 const {contentFixture}=require('./chatgpt-fixture.cjs');let b=M.reduceSession(bookmark(),event('running')).current;
 b=M.reduceSession(b,event(phase,2,{baseRevision:1,basis:b.activity,messageId:phase==='awaiting_permission'?saved.messageId:tail,permissionToken:phase==='awaiting_permission'?'P':undefined,completion:{instance:'execution:1',messageId:tail,output:true}})).current;
 let permissionTurn;
 const f=await contentFixture({route:b.url,startedAt:saved.observedAt+10000,initial:{sessionBookmarks:{...M.emptyState(),bookmarks:[b]}},beforeStart(g){const t=g.work(1);t.outer.setAttribute('data-turn-key','957e5d6e-3f78-4206-b146-a10ee5d8ec74');
  if(phase==='awaiting_permission'){permissionTurn=t;permissionTurn.turn.setAttribute('data-talvt-turn-state','in_progress');const card=g.node('section',{},'',permissionTurn.content);g.node('button',{},'Allow',card);g.node('button',{},'Deny',card);}
 }});
 const panel=await f.mountPanel();for(let i=0;i<6;i++)await f.advance(100);assert.equal(panel.querySelector('.reply-marker')?.textContent,phase==='complete'?'!':'?');
 let release;const set=f.chrome.storage.local.set;
 f.chrome.storage.local.set=async data=>{if(data.sessionBookmarks?.bookmarks[0].replyState.author==='user'){if(!release)await new Promise(r=>release=r);if(fail)throw Error('save unavailable');}return set(data);};
 f.work(2,{assistant:false});await f.mutate();for(let i=0;i<6;i++)await f.advance(100);
 assert.equal(typeof release,'function');assert.equal(f.values.sessionBookmarks.bookmarks[0].activity.phase,phase);
 assert.equal(panel.querySelector('.reply-marker'),null);assert.equal(panel.querySelectorAll('.reply-count').length,0);
 release();for(let i=0;i<6;i++)await f.advance(100);
 if(fail){assert.equal(f.values.sessionBookmarks.bookmarks[0].activity.phase,phase);assert.equal(panel.querySelector('.reply-marker')?.textContent,phase==='complete'?'!':undefined);
  if(permissionTurn){f.document.body.append(permissionTurn.outer);await f.mutate();for(let i=0;i<6;i++)await f.advance(100);assert.equal(panel.querySelector('.permission-marker')?.textContent,'?');}}
 else{assert.equal(f.values.sessionBookmarks.bookmarks[0].activity,undefined);assert.equal(panel.querySelector('.reply-marker'),null);}
});
