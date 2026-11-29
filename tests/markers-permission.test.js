'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {contentFixture,fixture,chat,uuid}=require('./chatgpt-fixture.cjs');
const M=require('../model.js');
const initial=()=>({sessionBookmarks:M.addBookmark(M.emptyState(),{url:chat(1),title:'PRIVATE-TITLE'})});
async function tick(f,n=6){for(let i=0;i<n;i++)await f.advance(100);}
function currentComposer(f){const c=f.composer('');f.node('button',{'data-testid':'stop-button'},'',c.form);f.context.chrome.tabs.get=async()=>({id:1,url:chat(1),active:true,windowId:1});f.context.chrome.windows={get:async()=>({focused:true})};}
function permission(f,parent,{depth=5,shortcuts=true}={}){
  const card=f.node('section',{},'',parent);
  f.node('p',{},'允许 ChatGPT 使用 ROG Workbench 吗？',card);
  const controls=[];
  for(const label of ['始终允许',shortcuts?'拒绝 Esc':'拒绝',shortcuts?'允许一次 ↵':'允许一次']){
    let p=card;for(let i=0;i<depth;i++)p=f.node('div',{},'',p);
    controls.push(f.node('button',{},label,p));
  }
  f.node('button',{'aria-label':'更多权限选项','aria-haspopup':'menu'},'',card);
  return {card,controls};
}
for(const options of [{depth:1,shortcuts:true},{depth:5,shortcuts:false},{depth:5,shortcuts:true}]){
 test('marker permission card: '+JSON.stringify(options),()=>{
  const f=fixture(),turn=f.work(1,{phase:'in_progress'});permission(f,turn.content,options);
  assert.equal(f.D.reply(f.document).phase,'awaiting_permission');
 });
}
test('permission appears during generation, disabled controls clear it, stable completion turns red, user clears',async()=>{
 let turn;const f=await contentFixture({initial:initial(),beforeStart(g){turn=g.work(1,{phase:'in_progress'});}});
 await tick(f);const panel=await f.mountPanel();
 const p=permission(f,turn.content);await f.mutate();await tick(f,2);
 assert.equal(f.bookmark(1).replyState.phase,'awaiting_permission');
 assert.equal(panel.querySelector('.permission-marker')?.textContent,'?');
 const writes=f.writes.length;await tick(f,8);assert.equal(f.writes.length,writes);
 for(const b of p.controls)b.disabled=true;await f.mutate();
 assert.equal(f.bookmark(1).replyState.phase,'generating');assert.equal(panel.querySelector('.reply-marker'),null);
 turn.turn.setAttribute('data-talvt-turn-state','complete');await f.mutate();await tick(f,4);
 assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');
 f.work(2,{assistant:false,text:'new user'});await f.mutate();assert.equal(panel.querySelector('.reply-marker'),null);
});
test('virtualized current Work permission replaces a historical complete without the previous user node',async()=>{
 const data=initial();data.sessionBookmarks.bookmarks[0].replyState={author:'assistant',phase:'complete',revision:4,observedAt:100,
 messageId:'work-'+uuid(1)+'-assistant',userMessageId:'work-'+uuid(1)+'-user'};
 let old;const f=await contentFixture({initial:data,beforeStart(g){old=g.work(1);}});await tick(f);old.outer.remove();const turn=f.work(2,{phase:'in_progress',agent:true,assistant:false});turn.heading.remove();permission(f,turn.content);currentComposer(f);await f.mutate();
 await tick(f);assert.equal(M.markerState(f.bookmark(1)).reply.phase,'awaiting_permission');assert.deepEqual(f.bookmark(1).replyState,data.sessionBookmarks.bookmarks[0].replyState);
});

test('a fresh exact unknown baseline recovers only the same proven in-progress Work permission turn',async()=>{
 const data=initial(),saved={author:'assistant',phase:'unknown',revision:4,observedAt:100,
  messageId:'work-'+uuid(2)+'-assistant',userMessageId:'work-'+uuid(2)+'-user'};
 data.sessionBookmarks.bookmarks[0].replyState=saved;
 const f=await contentFixture({initial:data,beforeStart(g){const turn=g.work(2,{phase:'in_progress',agent:true,assistant:false});turn.heading.remove();permission(g,turn.content);currentComposer(g);}});
 await tick(f);assert.equal(M.markerState(f.bookmark(1)).reply.phase,'awaiting_permission');assert.deepEqual(f.bookmark(1).replyState,saved);
 const observation=f.calls.find(c=>c.action==='reply-observe').observation;
 assert.equal(observation.initialBaseline.revision,4);assert.equal(observation.activeTurn.turnId,uuid(2));
 for(const change of [{activeTurn:undefined},{baseRevision:3},{initialBaseline:{...saved,revision:3}},
  {activeTurn:{...observation.activeTurn,turnId:uuid(1)}},{observedAt:100}]){
  assert.equal(M.observeReply(data.sessionBookmarks,{...observation,...change,id:M.normalizeURL(chat(1)).id}),data.sessionBookmarks);
 }
});
for(const placement of ['history','user','code','quote','hidden','disabled','separate']){
 test('permission ignores '+placement,()=>{
  const f=fixture(),turn=f.work(1,{phase:placement==='history'?'complete':'in_progress'});
  let parent=placement==='separate'?f.document.body:placement==='user'?turn.wrapper:turn.content;
  if(placement==='code'||placement==='quote')parent=f.node(placement==='code'?'pre':'blockquote',{},'',parent);
  const p=permission(f,parent);
  if(placement==='hidden')p.card.hidden=true;
  if(placement==='disabled')for(const b of p.controls)b.disabled=true;
  assert.notEqual(f.D.reply(f.document).phase,'awaiting_permission');
 });
}
test('nested kbd and dropdown controls inside the current Work owner are recognized, complete controls and old siblings are ignored',()=>{
 const f=fixture(),turn=f.work(1,{phase:'in_progress'});
 const p=permission(f,turn.outer,{depth:6,shortcuts:false});
 f.node('kbd',{},'Esc',p.controls[1]);f.node('kbd',{},'Enter',p.controls[2]);
 f.node('button',{'aria-label':'other option'},'',p.card);
 f.node('button',{'data-testid':'copy-turn-action-button'},'',turn.content);
 assert.equal(f.D.reply(f.document).phase,'awaiting_permission');
 turn.turn.setAttribute('data-talvt-turn-state','complete');
 assert.equal(f.D.reply(f.document).phase,'complete');
});
test('a missing mutation while suspended is recovered on pageshow and does not resurrect handled permission',async()=>{
 let turn;const f=await contentFixture({initial:initial(),beforeStart(g){turn=g.work(1,{phase:'in_progress'});}});
 await tick(f);await f.emitWindow('pagehide');const p=permission(f,turn.content);
 await f.emitWindow('pageshow');await tick(f,3);assert.equal(f.bookmark(1).replyState.phase,'awaiting_permission');
 p.card.remove();turn.turn.setAttribute('data-talvt-turn-state','pending');await f.mutate();
 assert.equal(f.bookmark(1).replyState.phase,'unknown');
});

test('permission confirmed from reply history uses the Work reply ID even when the page exposes its real assistant ID',async()=>{
 let card;
 const f=await contentFixture({initial:initial(),beforeStart(g){
  const turn=g.work(1,{phase:'pending'});
  g.D.messages(g.document).at(-1).body.setAttribute('data-chatgpt-search-message-ids',uuid(77));
  card=permission(g,turn.content);
 }});
 await tick(f);const panel=await f.mountPanel();
 assert.equal(f.bookmark(1).activity,undefined);
 assert.equal(f.bookmark(1).replyState.messageId,'work-'+uuid(1)+'-assistant');
 assert.equal(panel.querySelector('.permission-marker')?.textContent,'?');
 card.card.remove();await f.mutate();await tick(f);
 assert.equal(panel.querySelector('.reply-marker'),null);
});
