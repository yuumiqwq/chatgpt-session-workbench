'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {contentFixture,chat,uuid}=require('./chatgpt-fixture.cjs'),M=require('../model.js');
const initial=()=>({sessionBookmarks:M.addBookmark(M.emptyState(),{url:chat(1),title:'Work fixture'})});
async function ticks(f,n=12){for(let i=0;i<n;i++)await f.advance(500);}
test('028 assistant-only Work completion recovers its witnessed user after rejected initial checks',async()=>{
 let turn,deny=true;const f=await contentFixture({initial:initial(),beforeStart(g){turn=g.work(1,{phase:'in_progress'});turn.heading.remove();const send=g.context.chrome.runtime.sendMessage;g.context.chrome.runtime.sendMessage=m=>m.action==='reply-check'&&deny?Promise.resolve({ok:false}):send(m);}});
 await f.advance(100);assert.equal(f.bookmark(1).replyState,undefined);
 turn.turn.setAttribute('data-talvt-turn-state','complete');await f.mutate();deny=false;await ticks(f);const panel=await f.mountPanel();
 assert.equal(f.bookmark(1).replyState?.phase,'complete');assert.equal(f.bookmark(1).replyState?.userMessageId,'work-'+uuid(1)+'-user');assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');
});
test('028 a new assistant-only completed Work bookmark initializes without inventing user ancestry',async()=>{
 const f=await contentFixture({initial:initial(),beforeStart(g){g.work(1).heading.remove();}});await ticks(f);const panel=await f.mountPanel();assert.equal(f.bookmark(1).replyState?.phase,'complete');assert.equal(f.bookmark(1).replyState.userMessageId,null);assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');
});
