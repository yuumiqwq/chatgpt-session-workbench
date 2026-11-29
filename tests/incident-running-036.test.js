'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),M=require('../model.js');
const {contentFixture}=require('./chatgpt-fixture.cjs');
const id='chatgpt:08880000-c0de-4000-8000-000000000003',url='https://chatgpt.com/c/'+id.slice(8);
const old='a0377168-5498-4a68-8a31-fb0b91f67961',next='31e97467-3313-4cb2-9ee7-f9f8dd880436';
const saved={author:'assistant',phase:'complete',revision:36,observedAt:100,messageId:'work-'+old+'-assistant',userMessageId:'work-'+old+'-user'};
for(const mode of ['owned','global-stop','historical-composer','inactive-peer'])test('incident r36 initial Work running without submit: '+mode,async()=>{
 const state=M.addBookmark(M.createCategory(M.emptyState(),{id:'family',name:'Family'}),{url,title:'Incident',categoryId:'family'});state.bookmarks[0].replyState=structuredClone(saved);let turn,stop;
 const f=await contentFixture({route:url,initial:{sessionBookmarks:state},beforeStart(g){
  turn=g.work(1,{phase:'in_progress'});turn.outer.setAttribute('data-turn-key',next);
  const c=g.composer('');if(mode==='historical-composer')turn.content.append(c.form);
  stop=g.node('button',{'data-testid':'stop-button'},'Stop',mode==='global-stop'?g.document.body:c.form);
  g.context.chrome.tabs.get=async()=>({id:1,url,active:mode!=='inactive-peer',windowId:1});g.context.chrome.windows={get:async()=>({focused:true})};
 }});const panel=await f.mountPanel(),read=()=>f.values.sessionBookmarks.bookmarks[0];for(let i=0;i<12;i++)await f.advance(100);
 assert.deepEqual(read().replyState,saved);assert.equal(panel.querySelector('.reply-marker')?.textContent,mode==='owned'?undefined:'!');
 assert.equal(read().activity?.phase,mode==='owned'?'running':undefined);assert.equal(panel.querySelectorAll('.reply-count').length,mode==='owned'?0:1);
 assert.equal(f.calls.some(c=>c.observation?.author==='user'),false);
 const diag=require('../diagnostics.js').readPage(f.document,f.D,id,'0.4.30.1',{documentStartedAt:1000.125});
 assert.equal(diag.evidence.composer.running,mode!=='global-stop'&&mode!=='historical-composer');
 assert.equal(diag.evidence.composer.recognized,mode!=='historical-composer');
 assert.equal(diag.collection.documentStartedAt,1000.125);
 if(mode==='owned'){
  stop.remove();turn.turn.setAttribute('data-talvt-turn-state','pending');await f.mutate();for(let i=0;i<8;i++)await f.advance(100);
  assert.equal(read().activity.phase,'unresolved');assert.equal(panel.querySelector('.reply-marker'),null);
  turn.turn.setAttribute('data-talvt-turn-state','complete');await f.mutate();for(let i=0;i<10;i++)await f.advance(100);
  assert.equal(read().activity.phase,'complete');assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');assert.equal(panel.querySelectorAll('.reply-count').length,1);assert.deepEqual(read().replyState,saved);
 }
});
