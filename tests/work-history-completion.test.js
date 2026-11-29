'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),M=require('../model.js');const {contentFixture,chat}=require('./chatgpt-fixture.cjs');
const oldKey='9f08494d-f1ea-4270-ba88-0ae6ff677e0a',newKey='28ea76da-19cb-48c1-a07b-2d3980f1e03c',id='chatgpt:08880000-c0de-4000-8000-000000000007',url='https://chatgpt.com/c/'+id.slice(8);
const stored={author:'assistant',phase:'complete',messageId:'work-'+oldKey+'-assistant',userMessageId:null,revision:4,observedAt:100};
for(const delayed of [false,true])test('completed successor preserves fractional browser timeOrigin and hydration: '+delayed,async()=>{
 const state=M.addBookmark(M.emptyState(),{url,title:'History'});state.bookmarks[0].replyState=structuredClone(stored);
 const f=await contentFixture({route:url,initial:{sessionBookmarks:state},beforeStart(g){g.context.performance={timeOrigin:1000.125};work(g,1,oldKey);if(!delayed)work(g,2,newKey);g.composer('');}});
 if(delayed){await f.advance(100);work(f,2,newKey);await f.mutate();}
 for(let i=0;i<15;i++)await f.advance(100);
 assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.revision,5);
 assert.equal(f.calls.find(c=>c.action==='reply-observe'&&c.observation.messageId==='work-'+newKey+'-assistant')?.observation.initialBaseline.documentStartedAt,1000.125);
});
function work(g,n,key,action=true){const t=g.work(n,{phase:'complete'});t.outer.setAttribute('data-turn-key',key);if(action){const heading=t.turn.querySelector('[data-conversation-role="assistant"]');g.node('button',{'data-testid':'copy-turn-action-button'},'Copy',heading.parentElement);}return t;}
for(const mode of ['proven-successor','missing-predecessor','replayed-old-order','no-assistant','no-assistant-action','foreign-turn'])test('Work completed history with missing saved user: '+mode,async()=>{
 const state=M.addBookmark(M.emptyState(),{url,title:'History'});state.bookmarks[0].replyState=structuredClone(stored);
 const f=await contentFixture({route:url,initial:{sessionBookmarks:state},beforeStart(g){
  if(mode==='replayed-old-order'){work(g,2,newKey);work(g,1,oldKey);}else{
   if(mode!=='missing-predecessor')work(g,1,oldKey);
   const t=work(g,2,newKey,mode!=='no-assistant-action');if(mode==='no-assistant')t.turn.querySelector('[data-conversation-role="assistant"]').parentElement.remove();if(mode==='foreign-turn')t.turn.setAttribute('data-talvt-turn-state','pending');
  }g.composer('');
 }});const panel=await f.mountPanel();for(let i=0;i<15;i++)await f.advance(100);const b=f.values.sessionBookmarks.bookmarks[0];
 assert.equal(b.replyState.revision,mode==='proven-successor'?5:4,JSON.stringify(f.calls.filter(c=>c.action==='reply-observe').slice(-2)));assert.equal(b.replyState.messageId,mode==='proven-successor'?'work-'+newKey+'-assistant':stored.messageId);assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');
 if(mode==='proven-successor'){
  const request=structuredClone(f.calls.filter(c=>c.action==='reply-observe'&&c.observation.messageId==='work-'+newKey+'-assistant').at(-1));assert.ok(request);
  // An older source cannot acquire the accepted successor just by rereading revision.
  request.observation.baseRevision=5;request.observation.observedAt=f.now()+1;const late=await f.chrome.runtime.sendMessage(request);assert.equal(late.accepted,false);assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.revision,5);
 }
});

test('incident r89 user-only completed Work never becomes an assistant completion',async()=>{
 const key='8d6cdf1c-508a-48e1-8c3b-c3a5c10818b6',url='https://chatgpt.com/c/08880000-c0de-4000-8000-000000000010';const state=M.addBookmark(M.emptyState(),{url,title:'User-only'});state.bookmarks[0].replyState={author:'assistant',phase:'generating',messageId:'work-'+key+'-assistant',userMessageId:'work-'+key+'-user',revision:89,observedAt:100};const initial=structuredClone(state.bookmarks[0].replyState);
 const f=await contentFixture({route:url,initial:{sessionBookmarks:state},beforeStart(g){const t=g.work(1,{assistant:false,phase:'complete'});t.outer.setAttribute('data-turn-key',key);g.composer('');}});const panel=await f.mountPanel();for(let i=0;i<12;i++)await f.advance(100);assert.deepEqual(f.values.sessionBookmarks.bookmarks[0].replyState,initial);assert.equal(panel.querySelector('.reply-marker'),null);assert.equal(f.calls.some(c=>c.observation?.author==='assistant'&&c.observation?.phase==='complete'),false);
});
