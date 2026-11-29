'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const {execFileSync}=require('node:child_process');
const {fixture,contentFixture,uuid,chat}=require('./chatgpt-fixture.cjs');
const M=require('../model.js');
const mid=n=>'work-'+uuid(n)+'-assistant',local=n=>'local-chatgpt:'+uuid(n);
const baseline=process.env.MARKER_DOM_BASELINE_REF;
function setup(){const f=fixture();if(baseline){vm.runInContext(execFileSync('git',['show',baseline+':chatgpt-dom.js'],{encoding:'utf8'}),f.context);f.D=f.context.BookmarkChatDOM;}return f;}
function primary(f,alias=local(9)){
 const page=f.node('div',{'data-app-shell-active-page':'true'});
 const surface=f.node('main',{'data-app-shell-main-surface':'browser'},'',page);
 const transcript=f.node('div',{'data-chatgpt-conversation-selection-target':alias},'',surface);
 const composer=f.node('div',{'data-map-composer-conversation':alias},'',surface);
 const control=f.composer();composer.append(control.form);
 return {page,surface,transcript,composer,control};
}
for(const project of [false,true])test('new local Work scope recognizes the canonical route, project='+project,()=>{
 const f=setup();f.context.location={pathname:project?'/g/g-p-course/c/'+uuid(1):'/c/'+uuid(1)};
 const p=primary(f);p.transcript.append(f.work(3,{indexed:true}).outer);
 assert.equal(f.D.messages(f.document).length,2);
 assert.equal(f.D.reply(f.document).phase,'complete');
 assert.equal(f.D.currentSelection(f.document)?.messageId,mid(3));
 assert.equal(f.D.composerActivity(f.document).conversationId,uuid(1));
 f.document.hidden=true;f.document.visibilityState='hidden';
 assert.equal(f.D.reply(f.document).phase,'complete');
});
test('the first server route binds a local chat and later routes cannot borrow it',()=>{
 const f=setup();f.context.location={pathname:'/'};const p=primary(f);p.transcript.append(f.work(3).outer);
 assert.equal(f.D.messages(f.document).length,2);
 f.context.location.pathname='/c/'+uuid(1);assert.equal(f.D.messages(f.document).length,2);
 f.context.location.pathname='/c/'+uuid(2);assert.equal(f.D.messages(f.document).length,0);assert.equal(f.D.composer(f.document),null);
 f.context.location.pathname='/c/'+uuid(1);assert.equal(f.D.messages(f.document).length,2);
});
for(const mode of ['floating','inactive','hidden','unpaired','conflicting','ambiguous','replaced-scope'])test('local scope isolation: '+mode,()=>{
 const f=setup();f.context.location={pathname:'/c/'+uuid(1)};const p=primary(f);p.transcript.append(f.work(3).outer);
 if(mode==='floating'){const dialog=f.node('section',{role:'dialog'});dialog.append(p.page);}
 if(mode==='inactive')p.page.setAttribute('data-app-shell-active-page','false');
 if(mode==='hidden')p.page.style.opacity='0';
 if(mode==='unpaired')p.composer.remove();
 if(mode==='conflicting')p.composer.setAttribute('data-map-composer-conversation',local(8));
 if(mode==='ambiguous')primary(f,local(8));
 if(mode==='replaced-scope'){
  assert.equal(f.D.messages(f.document).length,2);p.page.remove();
  f.context.location.pathname='/c/'+uuid(2);primary(f).transcript.append(f.work(3).outer);
 }
 assert.equal(f.D.messages(f.document).length,0);assert.equal(f.D.composer(f.document),null);
});
for(const canonical of ['transcript','composer'])test('local and server scopes can hydrate separately: '+canonical,()=>{
 const f=setup();f.context.location={pathname:'/c/'+uuid(1)};const p=primary(f);p.transcript.append(f.work(3).outer);
 p[canonical].setAttribute(canonical==='transcript'?'data-chatgpt-conversation-selection-target':'data-map-composer-conversation',uuid(1));
 assert.equal(f.D.messages(f.document).length,2);assert.equal(f.D.composerActivity(f.document).conversationId,uuid(1));
});
test('a floating local chat cannot supply messages or Stop to the canonical main chat',()=>{
 const f=setup();f.context.location={pathname:'/c/'+uuid(1)};const p=primary(f,uuid(1));p.transcript.append(f.work(3).outer);
 const other=primary(f);other.transcript.append(f.work(7,{phase:'in_progress'}).outer);f.node('button',{'aria-label':'停止'},'Stop',other.control.form);
 const dialog=f.node('section',{role:'dialog'});dialog.append(other.page);
 assert.equal(f.D.reply(f.document).messageId,mid(3));assert.equal(f.D.composerActivity(f.document).running,false);
});
test('background local chat clears a stale completed marker during execution, then shows permission and completion',async()=>{
 const state=M.addBookmark(M.emptyState(),{url:chat(1),title:'Local identity'});
 state.bookmarks[0].replyState={author:'assistant',phase:'complete',messageId:mid(3),userMessageId:'work-'+uuid(3)+'-user',revision:2,observedAt:100};
 let p,current,stop;
 const f=await contentFixture({initial:{sessionBookmarks:state},contentTimerDelay:()=>60000,beforeStart(g){
  g.document.hidden=true;g.document.visibilityState='hidden';p=primary(g);p.transcript.append(g.work(3,{controls:false}).outer);
  current=g.work(4,{phase:'in_progress',controls:false});p.transcript.append(current.outer);
  stop=g.node('button',{'aria-label':'停止'},'Stop',p.control.form);
 }});
 const settle=async()=>{for(let i=0;i<30;i++)await f.advance(100);};await settle();
 const panel=await f.mountPanel();await settle();
 assert.equal(f.bookmark(1).activity?.phase,'running');assert.equal(panel.querySelector('.reply-marker'),null);
 const permission=f.node('section',{},'',current.content);f.node('button',{},'Allow once',permission);f.node('button',{},'Deny',permission);stop.remove();
 await f.mutate();await settle();assert.equal(f.bookmark(1).activity?.phase,'awaiting_permission');assert.equal(panel.querySelector('.reply-marker')?.textContent,'?');
 permission.remove();current.turn.setAttribute('data-talvt-turn-state','complete');await f.mutate();await settle();
 assert.equal(f.bookmark(1).activity?.phase,'complete');assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');
 const d=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-diagnostics',action:'read'});
 assert.equal(d.structure.conversation.reason,'local-primary');assert.equal(d.structure.conversation.localId,uuid(9));assert.equal(d.evidence.messages,4);
 assert.equal(f.document.hidden,true);
});
test('an active-page scope change invalidates an already prepared selection receipt',async()=>{
 const state=M.addBookmark(M.emptyState(),{url:chat(1),title:'Local selection'});let p;
 const f=await contentFixture({initial:{sessionBookmarks:state},beforeStart(g){p=primary(g);p.transcript.append(g.work(3).outer);}});
 for(let i=0;i<30;i++)await f.advance(100);
 const request=action=>f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action,id:'chatgpt:'+uuid(1),requestId:'local-selection'});
 assert.ok(await request('reconcile-source-prepare'));
 p.page.setAttribute('data-app-shell-active-page','false');p.page.setAttribute('data-app-shell-active-page','true');
 await f.mutate(0,[{type:'attributes',attributeName:'data-app-shell-active-page',target:p.page}]);
 assert.equal((await request('reconcile-source-verify'))?.selectionError,'selection-dom-changed');
});

async function settleCollector(f) {
 for (let i = 0; i < 30; i++) await f.advance(100);
}

// The persisted turn has already left the viewport before this document starts
// observing, so neither a send event nor visible ancestry can establish the run.
async function coldBackgroundRun({ history = {}, peers = [], configure } = {}) {
 const state = M.addBookmark(M.emptyState(), { url: chat(1), title: 'Background chat' });
 state.bookmarks[0].replyState = { author: 'assistant', phase: 'complete', messageId: mid(2),
  userMessageId: 'work-' + uuid(2) + '-user', revision: 2, observedAt: 100, ...history };
 let page, turn, stop;
 const f = await contentFixture({initial:{sessionBookmarks:state}, contentTimerDelay:()=>60000, beforeStart(g) {
  const chrome = g.context.chrome;
  const tab = {id:1, url:chat(1), windowId:1, active:false};
  g.document.hidden = true; g.document.visibilityState = 'hidden';
  chrome.tabs.get = async () => ({...tab});
  chrome.tabs.query = async () => [{...tab}, ...peers];
  chrome.windows = {get:async()=>({id:1, focused:true})};
  page = primary(g);
  page.transcript.append(g.work(3).outer);
  turn = g.work(4, {phase:'in_progress', controls:false});
  page.transcript.append(turn.outer);
  stop = g.node('button', {'aria-label':'停止'}, 'Stop', page.control.form);
  configure?.({g, chrome, tab, page, turn, stop});
 }});
 await settleCollector(f);
 return {f, page, turn, stop};
}

test('a sole background Work document takes over a new run with unmounted history and finishes it', async () => {
 const {f, turn, stop} = await coldBackgroundRun();
 const panel = await f.mountPanel();
 await settleCollector(f);
 assert.equal(f.bookmark(1).activity?.phase, 'running');
 assert.equal(f.bookmark(1).activity.messageId, mid(4));
 assert.equal(f.bookmark(1).activity.source.tabId, 1);
 assert.equal(f.bookmark(1).replyState.messageId, mid(2));
 assert.equal(panel.querySelector('.reply-marker'), null);
 const d = await f.chrome.tabs.sendMessage(1, {channel:'session-bookmarks-diagnostics',action:'read'});
 assert.equal(d.collection.health.activityProof.primaryTurnId, uuid(4));
 assert.equal(d.collection.health.activityProof.primaryUserMessageId, uuid(4));
 assert.equal(d.collection.localSend, null);
 stop.remove(); turn.turn.setAttribute('data-talvt-turn-state', 'complete');
 await f.mutate(); await settleCollector(f);
 assert.equal(f.bookmark(1).activity?.phase, 'complete');
 assert.equal(f.bookmark(1).activity.messageId, mid(4));
 assert.equal(panel.querySelector('.reply-marker')?.textContent, '!');
});

for (const [name, options] of [
 ['another open copy', {peers:[{id:2,url:chat(1)+'#settings/Profile'}]}],
 ['a copy navigating into the chat', {peers:[{id:2,url:chat(8),pendingUrl:chat(1)}]}],
 ['a source navigating away', {configure:({tab})=>{tab.pendingUrl=chat(8);}}],
 ['the same completed assistant', {history:{messageId:mid(4)}}],
 ['the same actual user', {history:{userMessageId:uuid(4)}}],
 ['a retired Work user', {history:{retiredMessageIds:['work-'+uuid(4)+'-user']}}],
 ['a retired actual user', {history:{retiredMessageIds:[uuid(4)]}}],
 ['a retired assistant', {history:{retiredMessageIds:[mid(4)]}}]
]) test('a background first observation preserves the completed marker for '+name, async () => {
 const {f} = await coldBackgroundRun(options);
 assert.equal(f.bookmark(1).activity, undefined);
 assert.equal(f.bookmark(1).replyState.phase, 'complete');
 const panel = await f.mountPanel(); await settleCollector(f);
 assert.equal(panel.querySelector('.reply-marker')?.textContent, '!');
});

for (const change of ['peer opened', 'work turn replaced', 'actual user changed']) {
 test('a background first observation rolls back if '+change+' while saving', async () => {
  const peers = []; let interrupted = false;
  const history = change === 'actual user changed' ? {retiredMessageIds:[uuid(10)]} : {};
  const {f} = await coldBackgroundRun({peers, history, configure({chrome,g,page,turn}) {
   const save = chrome.storage.local.set;
   chrome.storage.local.set = async data => {
    if (!interrupted && data.sessionBookmarks?.bookmarks[0]?.activity?.phase === 'running') {
     interrupted = true;
     if (change === 'peer opened') peers.push({id:2,url:chat(1)});
     if (change === 'work turn replaced') {
      turn.outer.remove(); page.transcript.append(g.work(5, {phase:'in_progress'}).outer);
     }
     if (change === 'actual user changed') turn.wrapper.setAttribute('data-chatgpt-search-message-ids', uuid(10));
    }
    return save(data);
   };
  }});
  assert.equal(interrupted, true);
  const writes = f.writes.filter(w => w.sessionBookmarks).map(w => w.sessionBookmarks.bookmarks[0]);
  const first = writes.findIndex(b => b.activity?.messageId === mid(4));
  assert.ok(first >= 0);
  assert.equal(writes[first+1].activity, undefined);
  assert.equal(writes[first+1].replyState.messageId, mid(2));
  const replacement = change === 'work turn replaced';
  assert.equal(f.bookmark(1).activity?.messageId, replacement ? mid(5) : undefined);
  assert.equal(f.bookmark(1).replyState.messageId, mid(2));
  const panel = await f.mountPanel(); await settleCollector(f);
  assert.equal(panel.querySelector('.reply-marker')?.textContent, replacement ? undefined : '!');
 });
}

test('a rejected background attempt can observe a replacement turn after its peer closes', async () => {
 const peers = [{id:2,url:chat(1)}];
 const {f,page,turn} = await coldBackgroundRun({peers});
 assert.equal(f.bookmark(1).activity, undefined);
 assert.ok(f.calls.some(call => call.action === 'activity-observe' && call.observation.messageId === mid(4)));
 peers.length = 0;
 turn.outer.remove(); page.transcript.append(f.work(5, {phase:'in_progress'}).outer);
 await f.mutate(); await settleCollector(f);
 assert.equal(f.bookmark(1).activity?.messageId, mid(5));
 assert.equal(f.bookmark(1).activity.phase, 'running');
});

for (const scenario of ['local', 'canonical', 'two running turns', 'newer empty turn', 'old completed turn', 'unpaired user',
 'nested dialog Stop', 'disabled Stop', 'floating turn', 'unrelated aria-controls']) {
 test('primary Work run identity: '+scenario, () => {
  const f=setup(); f.context.location={pathname:'/c/'+uuid(1)};
  const p=primary(f, scenario==='canonical'?uuid(1):local(9));
  if (scenario==='two running turns') p.transcript.append(f.work(7,{phase:'in_progress'}).outer);
  const current=f.work(4,{phase:scenario==='old completed turn'?'complete':'in_progress'});
  p.transcript.append(current.outer);
  const stop=f.node('button', {'aria-label':'停止'}, 'Stop', p.control.form);
  if (scenario==='newer empty turn') f.node('div', {'data-talvt-turn-state':'complete'}, '', p.transcript);
  if (scenario==='unpaired user') current.heading.remove();
  if (scenario==='nested dialog Stop') f.node('section', {role:'dialog'}, '', p.control.form).append(stop);
  if (scenario==='disabled Stop') f.node('fieldset', {disabled:''}, '', p.control.form).append(stop);
  if (scenario==='floating turn') f.node('section', {role:'dialog'}, '', p.transcript).append(current.outer);
  if (scenario==='unrelated aria-controls') p.control.input.setAttribute('aria-controls','elsewhere');
  const proof=f.D.composerActivity(f.document,f.D.messages(f.document))?.primaryTurn;
  assert.equal(proof?.key, ['local','canonical'].includes(scenario)?uuid(4):undefined);
 });
}
