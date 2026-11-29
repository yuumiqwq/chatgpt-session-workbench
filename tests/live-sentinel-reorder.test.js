'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),M=require('../model.js');
const {contentFixture}=require('./chatgpt-fixture.cjs');
const key='a6fe80b9-d421-441c-aeb3-ead0344880f3',id='chatgpt:08880000-c0de-4000-8000-000000000004',url='https://chatgpt.com/c/'+id.slice(8);
const saved={author:'assistant',phase:'generating',messageId:'work-'+key+'-assistant',userMessageId:'work-'+key+'-user',revision:10,observedAt:1793676634500};
const tick=async f=>{for(let i=0;i<16;i++)await f.advance(100);};
async function setup(mode){let tail;const state=M.addBookmark(M.createCategory(M.emptyState(),{id:'case',name:'Case'}),{url,title:'live hidden sentinel',categoryId:'case'});state.bookmarks[0].replyState=structuredClone(saved);
 const f=await contentFixture({route:url,startedAt:1793676980000,initial:{sessionBookmarks:state},beforeStart(g){for(let n=1;n<=3;n++)g.work(n,{controls:false});tail=g.work(4,{agent:true,assistant:false,controls:false});tail.outer.setAttribute('data-turn-key',key);const sentinel=tail.turn.querySelector('[data-chatgpt-agent-turn-start]'),block=sentinel.parentElement;tail.content.insertBefore(block,tail.heading.parentElement);g.composer('');
  if(mode==='hidden-parent')block.setAttribute('hidden','');
  if(mode==='hidden-body')sentinel.nextElementSibling.setAttribute('hidden','');
  if(mode==='empty-body')sentinel.nextElementSibling.textContent='';
  if(mode==='tool-output'){sentinel.nextElementSibling.setAttribute('data-message-author-role','tool');sentinel.nextElementSibling.setAttribute('data-message-id','tool-progress');}
  if(mode==='not-agent')sentinel.removeAttribute('data-chatgpt-agent-turn-start');
  if(mode==='generating')tail.turn.setAttribute('data-talvt-turn-state','in_progress');
  if(mode==='stop')g.node('button',{'data-testid':'stop-button'},'Stop',g.D.composer(g.document).closest('form'));
  if(mode==='new-user')g.work(5,{assistant:false,controls:false});
 }});return {f,tail};}
for(const mode of ['complete','hidden-parent','hidden-body','empty-body','tool-output','not-agent','generating','stop','new-user'])test('live Work hidden role sentinel, visible output: '+mode,async()=>{
 const {f}=await setup(mode),panel=await f.mountPanel();await tick(f);const positive=mode==='complete',b=f.values.sessionBookmarks.bookmarks[0];
 assert.equal(b.replyState.author==='assistant'&&b.replyState.phase==='complete',positive);assert.equal(panel.querySelector('.reply-marker')?.textContent,positive?'!':undefined);assert.equal(panel.querySelector('.reply-count')?.textContent,positive?'1':undefined);
 if(positive){assert.equal(b.replyState.revision,11);const rows=f.D.messages(f.document);assert.equal(rows.length,8);assert.equal(rows[6].node.tagName.toUpperCase(),'SPAN');assert.equal(f.D.visible(rows[6].node),false);assert.equal(rows[7].author,'user');assert.equal(f.D.reply(f.document).messageId,saved.messageId);const r=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'rescan',id,requestId:'sentinel'});assert.equal(r.initialized,true);assert.equal(r.health.currentValid,true);assert.equal(r.storedRevision,11);}
});
