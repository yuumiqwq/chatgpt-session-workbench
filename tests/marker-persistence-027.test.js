'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),M=require('../model.js');
const {contentFixture,chat,uuid}=require('./chatgpt-fixture.cjs');
function initial(){const state=M.addBookmark(M.emptyState(),{url:chat(1),title:'Saved'});state.bookmarks[0].replyState={author:'assistant',phase:'complete',revision:4,observedAt:100,messageId:'work-'+uuid(1)+'-assistant',userMessageId:'work-'+uuid(1)+'-user'};return{sessionBookmarks:state};}
test('027 initial same-turn generating baseline cannot erase confirmed completion',()=>{
 const s=initial().sessionBookmarks,b=s.bookmarks[0],r=b.replyState;
 for(const initialBaseline of [undefined,r])assert.equal(M.observeReply(s,{id:b.id,...r,phase:'generating',observedAt:200,baseRevision:4,userMessageIds:[r.userMessageId],initialBaseline}),s);
 assert.equal(M.observeReply(s,{id:b.id,...r,phase:'generating',observedAt:200,baseRevision:4,userMessageIds:[r.userMessageId],prior:r}).bookmarks[0].replyState.phase,'generating');
});
test('027 real collector reopened history, draft and failed send retain red; successful new user clears',async()=>{
 let turn,composer;const f=await contentFixture({initial:initial(),beforeStart(g){turn=g.work(1,{phase:'in_progress'});composer=g.composer('next question');}});
 const panel=await f.mountPanel();
 for(let i=0;i<12;i++){await f.advance(100);assert.equal(f.bookmark(1).replyState.phase,'complete');assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');assert.equal(panel.querySelector('.receiver-unavailable'),null);}
 turn.turn.setAttribute('data-talvt-turn-state','complete');await f.mutate();for(let i=0;i<6;i++)await f.advance(100);
 await f.dispatch('click',composer.send);await f.advance(500);assert.equal(f.bookmark(1).replyState.phase,'complete');
 turn.outer.remove();f.work(2,{assistant:false,text:'next question',phase:'in_progress'});await f.mutate();assert.equal(f.bookmark(1).replyState.author,'user');assert.equal(panel.querySelector('.reply-marker'),null);
});

test('027 older different Work UUID mounted at document start cannot replace confirmed completion',async()=>{
 const state=initial();state.sessionBookmarks.bookmarks[0].replyState.messageId='work-'+uuid(2)+'-assistant';state.sessionBookmarks.bookmarks[0].replyState.userMessageId='work-'+uuid(2)+'-user';
 const f=await contentFixture({initial:state,beforeStart(g){g.work(1,{phase:'in_progress'});g.composer('');}});const panel=await f.mountPanel();
 for(let i=0;i<12;i++){await f.advance(100);assert.deepEqual(f.bookmark(1).replyState,state.sessionBookmarks.bookmarks[0].replyState);assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');}
});

test('027 incident: different completed Work UUID without user ancestry keeps saved red and rejects storage overwrite',async()=>{
 const state=initial();let turn;const f=await contentFixture({initial:state,beforeStart(g){turn=g.work(2);turn.heading.remove();}});const panel=await f.mountPanel();
 for(let i=0;i<12;i++){await f.advance(100);assert.deepEqual(f.bookmark(1).replyState,state.sessionBookmarks.bookmarks[0].replyState);assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');assert.equal(panel.querySelector('.receiver-unavailable'),null);}
 assert.ok(f.calls.some(c=>c.action==='reply-observe'&&c.observation.messageId==='work-'+uuid(2)+'-assistant'&&!c.observation.userMessageId));
});

test('unified witnessed regenerate projects after repository acceptance while storage is pending',async()=>{
 let turn;const f=await contentFixture({initial:initial(),beforeStart(g){turn=g.work(1);}});for(let i=0;i<8;i++)await f.advance(100);const panel=await f.mountPanel();
 const save=f.chrome.storage.local.set;let release;f.chrome.storage.local.set=async v=>{if(v.sessionBookmarks?.bookmarks[0]?.replyState.phase==='generating')await new Promise(r=>release=r);return save(v);};
 await f.dispatch('click',f.node('button',{'aria-label':'Regenerate'},'Regenerate',turn.content));turn.turn.setAttribute('data-talvt-turn-state','in_progress');await f.mutate();await f.advance(100);
 await f.advance(2000);assert.equal(typeof release,'function');assert.equal(f.bookmark(1).replyState.phase,'complete');assert.equal(panel.querySelector('.reply-marker'),null);
 release();await f.advance(100);assert.equal(f.bookmark(1).replyState.phase,'generating');
});
for(const phase of ['generating','awaiting_permission'])test('027 first mount with visible committed new-user ancestry can enter '+phase,async()=>{
 const f=await contentFixture({initial:initial(),beforeStart(g){g.work(1);const t=g.work(2,{phase:'in_progress'});if(phase==='awaiting_permission'){const p=g.node('section',{},'',t.content);g.node('p',{},'允许 ChatGPT 使用 ROG Workbench 吗？',p);g.node('button',{},'允许一次',p);g.node('button',{},'拒绝',p);}}});for(let i=0;i<8;i++)await f.advance(100);
 assert.equal(f.bookmark(1).replyState.phase,phase);assert.equal(f.bookmark(1).replyState.userMessageId,'work-'+uuid(2)+'-user');
});
