'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {contentFixture,chat,uuid}=require('./chatgpt-fixture.cjs');
const M=require('../model.js');
async function setup({turn=1,phase='complete',savedPhase='generating'}={}){
 const state=M.addBookmark(M.emptyState(),{url:chat(1),title:'synthetic'});
 state.bookmarks[0].replyState={author:'assistant',phase:savedPhase,messageId:`work-${uuid(1)}-assistant`,userMessageId:`work-${uuid(1)}-user`,observedAt:100,revision:4};
 const f=await contentFixture({initial:{sessionBookmarks:state},beforeStart(g){const w=g.work(turn,{phase});w.heading.remove();}});
 for(let i=0;i<10;i++)await f.advance(100);
 return f;
}
test('first document read of a complete Work turn recovers its saved generating ancestry when the user is virtualized',async()=>{
 const f=await setup(),panel=await f.mountPanel();
 assert.equal(f.bookmark(1).replyState.phase,'complete');assert.equal(f.bookmark(1).replyState.revision,5);
 assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');
 const accepted=f.calls.find(c=>c.action==='reply-observe'&&c.observation.phase==='complete');
 assert.equal(accepted.observation.userMessageId,`work-${uuid(1)}-user`);
});
test('different or unfinished Work tails do not inherit saved generating completion evidence',async()=>{
 for(const options of [{turn:2},{phase:'pending'}]){
  const f=await setup(options);assert.equal(f.bookmark(1).replyState.phase,options.savedPhase||'generating');
  assert.equal(f.bookmark(1).replyState.revision,4);
 }
});
test('an older document cannot borrow a subsequently stored generating baseline to complete its retained tail',async()=>{
 for(const savedPhase of ['unknown','generating']){
  const f=await setup({savedPhase,phase:'pending'});
  const next={...f.bookmark(1).replyState,phase:'generating',revision:5,observedAt:f.now()+1};
  await f.advance(10);
  await f.chrome.storage.local.set({sessionBookmarks:{...f.values.sessionBookmarks,bookmarks:[{...f.bookmark(1),replyState:next}]}});
  f.document.querySelector('[data-talvt-turn-state]').setAttribute('data-talvt-turn-state','complete');
  await f.mutate(); for(let i=0;i<10;i++)await f.advance(100);
  assert.equal(f.bookmark(1).replyState.phase,'generating');assert.equal(f.bookmark(1).replyState.revision,5);
 }
});

test('fresh unknown baseline restores exact completed tail, without a new permission or generation episode',async()=>{const f=await setup({savedPhase:'unknown'});assert.equal(f.bookmark(1).replyState.phase,'complete');assert.equal(f.bookmark(1).replyState.revision,5);});
