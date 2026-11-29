'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),M=require('../model.js');
const {contentFixture}=require('./chatgpt-fixture.cjs');
const id='chatgpt:08880000-c0de-4000-8000-000000000007',url='https://chatgpt.com/c/'+id.slice(8);
const turns=['74b58e6e-8676-409c-95f1-f8a1cc34bf49','786bea7e-9fad-4795-bff0-0c1e6e4c1770','f10b2a2a-1fc1-4065-897e-c2ef24cb3ee0','be8dd22b-1a3e-4884-a55d-0268e1165669'];
const saved={author:'assistant',phase:'complete',messageId:'work-9f08494d-f1ea-4270-ba88-0ae6ff677e0a-assistant',userMessageId:null,revision:4,observedAt:1793173353455};
async function settle(f){for(let i=0;i<10;i++)await f.advance(100);}
for(const mode of ['停止','停止生成','Stop generating','outside','transcript','quoted-control','disabled','aria-disabled','hidden','voice','completed-history','user-only','inactive'])test('r4 Work composer label-only Stop: '+mode,async()=>{
 const state=M.addBookmark(M.createCategory(M.emptyState(),{id:'family',name:'Family'}),{url,title:'Incident',categoryId:'family'});state.bookmarks[0].replyState=structuredClone(saved);
 let stop,tail;
 const f=await contentFixture({route:url,startedAt:1794062360000,initial:{sessionBookmarks:state},beforeStart(g){
  turns.forEach((turn,n)=>{tail=g.work(n+1,{phase:n===3&&mode!=='completed-history'?'in_progress':'complete',assistant:!(mode==='user-only'&&n===3),controls:false});tail.outer.setAttribute('data-turn-key',turn);});
  const c=g.composer('');if(mode==='transcript')tail.content.append(c.form);
  stop=g.node('button',{'aria-label':mode==='voice'?'停止语音': ['停止','停止生成','Stop generating'].includes(mode)?mode:'停止'},'',mode==='outside'?g.document.body:c.form);
  if(mode==='disabled')stop.disabled=true;if(mode==='aria-disabled')stop.setAttribute('aria-disabled','true');if(mode==='hidden')stop.hidden=true;
  if(mode==='quoted-control')g.node('blockquote',{},'',c.form).append(stop);
  g.context.chrome.tabs.get=async()=>({id:1,url,active:mode!=='inactive',windowId:1});g.context.chrome.windows={get:async()=>({focused:true})};
 }});
 const panel=await f.mountPanel();await settle(f);const positive=['停止','停止生成','Stop generating','completed-history','user-only'].includes(mode),read=()=>f.values.sessionBookmarks.bookmarks[0];
 assert.equal(f.D.messages(f.document).length,mode==='user-only'?7:8);assert.deepEqual(read().replyState,saved);
 assert.equal(read().activity?.phase,positive?'running':undefined);
 assert.equal(panel.querySelector('.reply-marker')?.textContent,positive?undefined:'!');assert.equal(panel.querySelectorAll('.reply-count').length,positive?0:1);
 if(!positive)return;
 stop.remove();tail.turn.setAttribute('data-talvt-turn-state','pending');await f.mutate();await settle(f);
 assert.equal(read().activity.phase,'unresolved');assert.equal(panel.querySelector('.reply-marker'),null);
 if(['completed-history','user-only'].includes(mode)){
  assert.equal(read().activity.messageId,undefined);tail.turn.setAttribute('data-talvt-turn-state','complete');await f.mutate();await settle(f);
  assert.equal(read().activity.phase,'unresolved');assert.equal(panel.querySelector('.reply-marker'),null);return;
 }
 tail.turn.setAttribute('data-talvt-turn-state','complete');await f.mutate();await settle(f);
 assert.equal(read().activity.phase,'complete');assert.deepEqual(read().replyState,saved);assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');assert.equal(panel.querySelector('.reply-count').textContent,'1');
});
