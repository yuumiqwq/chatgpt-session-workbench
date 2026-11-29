'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),M=require('../model.js');
const {contentFixture,chat,uuid}=require('./chatgpt-fixture.cjs');
const tick=async(f,n=12)=>{for(let i=0;i<n;i++)await f.advance(100);};
const mid=n=>'work-'+uuid(n)+'-assistant';
function initial(){const state=M.addBookmark(M.emptyState(),{url:chat(1),title:'Sequence'});state.bookmarks[0].replyState={author:'assistant',phase:'complete',messageId:mid(90),userMessageId:'work-'+uuid(90)+'-user',revision:53,observedAt:100};return {sessionBookmarks:state};}
function foreground(g){g.context.chrome.tabs.get=async()=>({id:1,url:chat(1),active:true,windowId:1});g.context.chrome.windows={get:async()=>({focused:true})};}
async function setup(){let c,stop;const f=await contentFixture({initial:initial(),beforeStart(g){g.work(1);c=g.composer();foreground(g);}});await tick(f);const panel=await f.mountPanel();return{f,c,panel,read:()=>f.bookmark(1),start:async()=>{stop=f.node('button',{'aria-label':'停止'},'',c.form);await f.mutate();await tick(f);return stop;}};}

test('incident replay: native Stop with completed historical tail clears old red without changing history',async()=>{
 const s=await setup(),saved=structuredClone(s.read().replyState);await s.start();
 assert.equal(s.read().activity?.phase,'running');assert.equal(s.read().activity.messageId,undefined);assert.deepEqual(s.read().replyState,saved);assert.equal(s.panel.querySelector('.reply-marker'),null);
});
for(const kind of ['work','standard'])test('late '+kind+' head binds to existing execution and restores completion marker',async()=>{
 const s=await setup(),stop=await s.start(),instance=s.read().activity?.instance;
 const t=kind==='work'?s.f.work(2,{phase:'in_progress'}):s.f.standard(2,{author:'assistant',phase:'in_progress'});await s.f.mutate();await tick(s.f);
 assert.equal(s.read().activity?.instance,instance);assert.equal(s.read().activity?.messageId,kind==='work'?mid(2):'message-2');
 stop.remove();(t.turn||t.message).setAttribute(kind==='work'?'data-talvt-turn-state':'data-message-status','complete');await s.f.mutate();await tick(s.f);
 assert.equal(s.read().activity.phase,'complete');assert.equal(s.panel.querySelector('.reply-marker')?.textContent,'!');
});
test('an unbound Stop disappearing over newly mounted completed history never completes an execution',async()=>{
 const s=await setup(),stop=await s.start();s.f.work(3);stop.remove();await s.f.mutate();await tick(s.f);
 assert.equal(s.read().activity?.phase,'unresolved');assert.equal(s.read().activity.messageId,undefined);assert.equal(s.panel.querySelector('.reply-marker'),null);
});
test('completion quiet window restarts when generation resumes between candidate samples',async()=>{
 let t,c,stop;const f=await contentFixture({initial:initial(),beforeStart(g){t=g.work(2,{phase:'in_progress'});c=g.composer();stop=g.node('button',{'data-testid':'stop-button'},'',c.form);foreground(g);}});await tick(f);
 stop.remove();t.turn.setAttribute('data-talvt-turn-state','complete');await f.mutate();
 stop=f.node('button',{'data-testid':'stop-button'},'',c.form);t.turn.setAttribute('data-talvt-turn-state','in_progress');await f.mutate();await tick(f,4);
 stop.remove();t.turn.setAttribute('data-talvt-turn-state','complete');await f.mutate();assert.notEqual(f.bookmark(1).activity.phase,'complete');await tick(f,5);assert.equal(f.bookmark(1).activity.phase,'complete');
});
for(const mode of ['matching','foreign','duplicate','no-output'])test('reload completion without aria-controls validates saved message identity: '+mode,async()=>{
 // A saved running state may come from the preceding release.
 const state=initial();state.sessionBookmarks.bookmarks[0].activity={schema:1,phase:'running',revision:2,instance:'old-execution',generation:1,approval:0,baseReplyRevision:53,messageId:mid(2),source:{tabId:1,browserDocumentId:'old-browser',documentId:'old-collector',routeEpoch:1,sequence:2}};
 const f=await contentFixture({initial:state,beforeStart(g){const t=g.work(mode==='foreign'?3:2,{controls:false});if(mode==='duplicate')g.work(2);if(mode==='no-output')t.content.children.at(-1).children.at(-1).textContent='';g.composer();foreground(g);}});await tick(f);
 assert.equal(f.bookmark(1).activity.phase,mode==='matching'?'complete':'running');
});
test('multiple visible native composer forms cannot establish activity ownership',async()=>{
 const f=await contentFixture({initial:initial(),beforeStart(g){g.work(2,{phase:'in_progress'});for(let i=0;i<2;i++){const c=g.composer();g.node('button',{'data-testid':'stop-button'},'',c.form);}foreground(g);}});await tick(f);assert.equal(f.bookmark(1).activity,undefined);
});
test('activity recheck remains alive after historical snapshot hydration budget is exhausted',async()=>{
 const s=await setup(),stop=await s.start();await s.f.elapse(180000);s.f.work(2,{phase:'in_progress'});await s.f.elapse(61000);
 assert.equal(s.read().activity?.messageId,mid(2));
 stop.remove();s.f.document.querySelectorAll('[data-talvt-turn-state]').at(-1).setAttribute('data-talvt-turn-state','complete');await s.f.elapse(61000);await tick(s.f);
 assert.equal(s.read().activity.phase,'complete');
});
test('newer activity on the same history revision is adopted from coalesced storage',async()=>{
 const s=await setup();await s.start();const peer={schema:1,phase:'complete',revision:8,instance:'peer-execution',generation:2,approval:0,baseReplyRevision:53,messageId:mid(8),source:{tabId:2,browserDocumentId:'peer-browser',documentId:'peer-collector',routeEpoch:1,sequence:3}};
 s.f.values.sessionBookmarks.bookmarks[0].activity=peer;await s.f.chrome.storage.onChanged.emit({sessionBookmarks:{}},'local');await tick(s.f);
 const receipt=await s.f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'health',requestId:'read'});assert.equal(receipt.activity.instance,'peer-execution');
});
test('activity reducer cannot replace a bound message inside the same execution',()=>{
 const b=initial().sessionBookmarks.bookmarks[0],base={kind:'activity',phase:'running',instance:'execution',baseReplyRevision:53,source:{tabId:1,browserDocumentId:'b',documentId:'c',routeEpoch:1,sequence:1,current:true},proof:{adapter:'composer-form-v1',route:b.id,currentControl:true}};
 const first=M.reduceSession(b,{...base,baseRevision:0,messageId:mid(2)}).current;
 const r=M.reduceSession(first,{...base,baseRevision:1,basis:first.activity,messageId:mid(3),source:{...base.source,sequence:2}});assert.equal(r.accepted,false);
});
for(const lifecycle of ['pagehide','freeze'])test(lifecycle+' recovery retains the execution and confirms its completion',async()=>{
 const s=await setup(),stop=await s.start(),t=s.f.work(2,{phase:'in_progress'});await s.f.mutate();await tick(s.f);const instance=s.read().activity.instance;
 if(lifecycle==='freeze')await s.f.dispatch('freeze',s.f.document);else await s.f.emitWindow('pagehide');
 stop.remove();t.turn.setAttribute('data-talvt-turn-state','complete');await s.f.advance(60000);
 assert.equal(s.read().activity.phase,'running');
 if(lifecycle==='freeze')await s.f.dispatch('resume',s.f.document);else await s.f.emitWindow('pageshow');await tick(s.f);
 assert.equal(s.read().activity.phase,'complete');assert.equal(s.read().activity.instance,instance);
});
test('source proof is rechecked when a Stop disappears during authorization',async()=>{
 const s=await setup();const send=s.f.chrome.tabs.sendMessage;let removed=false,stop;
 s.f.chrome.tabs.sendMessage=async(tab,msg)=>{if(msg.action==='health' && stop && !removed){stop.remove();removed=true;}return send(tab,msg);};
 stop=s.f.node('button',{'aria-label':'停止'},'',s.c.form);await s.f.mutate();await tick(s.f);
 assert.equal(removed,true);assert.equal(s.read().activity,undefined);assert.equal(s.panel.querySelector('.reply-marker')?.textContent,'!');
});
test('a 48-hour clock gap never completes unresolved activity and later evidence still restores red',async()=>{
 const s=await setup(),stop=await s.start();stop.remove();await s.f.mutate();await tick(s.f);const instance=s.read().activity.instance;
 await s.f.advance(48*60*60*1000);await tick(s.f);assert.equal(s.read().activity.phase,'unresolved');assert.equal(s.read().activity.instance,instance);
 s.f.node('button',{'aria-label':'停止'},'',s.c.form);const t=s.f.work(2,{phase:'in_progress'});await s.f.mutate();await tick(s.f);
 s.c.form.querySelector('[aria-label="停止"]').remove();t.turn.setAttribute('data-talvt-turn-state','complete');await s.f.mutate();await tick(s.f);assert.equal(s.read().activity.phase,'complete');assert.equal(s.read().activity.instance,instance);
});
test('new live proof replaces a rejected same-phase attempt after unbound historical tail changes',async()=>{
 const s=await setup();const send=s.f.chrome.runtime.sendMessage;let rejected=false;
 s.f.chrome.runtime.sendMessage=async m=>{if(m.action==='activity-observe'&&!rejected){rejected=true;return {ok:false,reason:'reply-route-changed'};}return send(m);};
 await s.start();s.f.work(3);await s.f.mutate();await s.f.advance(6000);await tick(s.f);
 assert.equal(s.read().activity?.phase,'running');assert.equal(s.read().activity.messageId,undefined);
});
for(const drop of [false,true])test('coalesced own writes do not retire a second unbound execution before late binding, lost ack='+drop,async()=>{
 const s=await setup();let previous;
 for(let n=2;n<=3;n++){
  if(n===3 && drop){const send=s.f.chrome.runtime.sendMessage;let dropped=false;s.f.chrome.runtime.sendMessage=async m=>{const r=await send(m);if(m.action==='activity-observe'&&!dropped){dropped=true;return undefined;}return r;};}
  const stop=await s.start(),t=s.f.work(n,{phase:'in_progress'});await s.f.mutate();await tick(s.f);
  if(n===3 && drop){await s.f.advance(6000);await tick(s.f);}
  assert.equal(s.read().activity.messageId,mid(n));assert.notEqual(s.read().activity.instance,previous);previous=s.read().activity.instance;
  stop.remove();t.turn.setAttribute('data-talvt-turn-state','complete');await s.f.mutate();await tick(s.f);assert.equal(s.read().activity.phase,'complete');
 }
});
test('history catching up to the already bound assistant preserves that execution',()=>{
 const b=initial().sessionBookmarks.bookmarks[0];b.activity={schema:1,phase:'running',revision:1,instance:'bound-execution',generation:1,approval:0,baseReplyRevision:53,messageId:mid(2),source:{tabId:1,browserDocumentId:'b',documentId:'c',routeEpoch:1,sequence:1}};
 const result=M.reduceSession(b,{author:'assistant',phase:'generating',messageId:mid(2),userMessageId:'work-'+uuid(2)+'-user',userMessageIds:[b.replyState.userMessageId,'work-'+uuid(2)+'-user'],precedingMessageIds:[],baseRevision:53,observedAt:200,activityBasis:b.activity});
 assert.equal(result.accepted,true);assert.deepEqual(result.current.activity,b.activity);
});
