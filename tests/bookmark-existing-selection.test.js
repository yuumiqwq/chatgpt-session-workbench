'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const M=require('../model.js'),{contentFixture}=require('./chatgpt-fixture.cjs'),{event}=require('./dom-fixture.cjs');
const id='chatgpt:08880000-c0de-4000-8000-000000000001',url='https://chatgpt.com/g/g-final-exam/c/'+id.slice(8);
const head='338a54ac-1337-4a90-bc7a-d4b7266df8dc';
const saved={author:'assistant',phase:'generating',messageId:null,userMessageId:null,revision:1,observedAt:1793755050121,
 marker:{schema:1,generation:1,approval:0,documentId:'b8593319-a95b-40ce-b625-94273efbeb41',routeEpoch:1,sequence:1}};
const settle=async(f,n=40)=>{for(let i=0;i<n;i++)await f.advance(100);};
async function setup(mode){
 const state=M.addBookmark(M.createCategory(M.emptyState(),{id:'case',name:'Case'}),{url,title:'Incident fixture',categoryId:'case'});state.bookmarks[0].replyState={...saved};
 let tail;const f=await contentFixture({route:url,startedAt:1793873098822,initial:{sessionBookmarks:state},beforeStart(g){
  for(let n=1;n<=4;n++){const w=g.work(n,{controls:false});if(n===1)w.turn.append(w.heading.parentElement);if(n===4){tail=w;w.outer.setAttribute('data-turn-key',head);}}g.composer('');
 }});f.document.hidden=false;f.document.visibilityState='visible';f.document.readyState='complete';
 let active=true,focused=true;const calls=[];
 const tab=()=>({id:1,windowId:1,active,status:'complete',url:f.location.href});
 f.chrome.tabs.query=async()=>[tab()];
 f.chrome.tabs.get=async()=>tab();f.chrome.tabs.update=async(_,p)=>{calls.push(p);return tab();};f.chrome.tabs.create=async()=>{throw Error('existing page must be reused');};
 f.chrome.windows={get:async()=>({id:1,type:'normal',focused,incognito:false}),update:async()=>{},onFocusChanged:event()};
 f.chrome.tabs.onActivated=event();f.chrome.tabs.onUpdated=event();
 const panel=await f.mountPanel();await settle(f);if(mode==='duplicate')f.chrome.tabs.query=async opts=>opts?.active?[tab()]:[tab(),{...tab(),id:2,active:false}];
 return {f,panel,tail,calls,deactivate:()=>{active=false;},unfocus:()=>{focused=false;}};
}
for(const mode of ['complete','prior-interaction','running','permission','draft','new-user','duplicate','retired','document-race','route-race','interaction-race','revision-race','write-failure','write-race'])test('explicit existing bookmark selects current document once: '+mode,async()=>{
 const {f,panel,tail,calls,deactivate}=await setup(mode),send=f.chrome.tabs.sendMessage,set=f.chrome.storage.local.set;
 assert.equal(f.D.messages(f.document).length,8);assert.equal(f.D.replyEvidence(f.document).completion.actions,false);
 assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.revision,1);assert.equal(panel.querySelector('.reply-marker'),null);
 if(mode==='prior-interaction')for(const handler of f.document.documentElement.events.wheel||[])await handler({isTrusted:true});
 if(mode==='running')f.node('button',{'data-testid':'stop-button'},'Stop',f.D.composer(f.document).parentElement);
 if(mode==='permission'){tail.turn.setAttribute('data-talvt-turn-state','in_progress');const card=f.node('div',{},'',tail.turn.querySelector('[data-conversation-role="assistant"]').parentElement);f.node('button',{},'Allow once',card);f.node('button',{},'Deny',card);assert.equal(f.D.replyEvidence(f.document).permission.detected,true);}
 if(mode==='draft')f.D.composer(f.document).textContent='Draft';
 if(mode==='new-user')f.work(5,{assistant:false,controls:false});
 if(mode==='retired')f.values.sessionBookmarks.bookmarks[0].replyState.retiredMessageIds=['work-'+head+'-assistant'];
 let reached=false;
 f.chrome.tabs.sendMessage=async(tab,message)=>{const r=await send(tab,message);
  if(message.action==='selection-prepare'&&!reached){reached=true;
   if(mode==='document-race')f.chrome.scripting.executeScript=async()=>[{frameId:0,documentId:'replaced',result:url}];
   if(mode==='route-race')f.location.href='https://chatgpt.com/c/00000005-abcd-4000-8000-123456789abc';
   if(mode==='interaction-race'){deactivate();await f.chrome.tabs.onActivated.emit({tabId:2,windowId:1});}
   if(mode==='revision-race'){const s=structuredClone(f.values.sessionBookmarks);s.bookmarks[0].replyState={...saved,revision:2};await set({sessionBookmarks:s});}
  }return r;};
 f.chrome.storage.local.set=async value=>{if(value.sessionBookmarksSelections&&value.sessionBookmarks?.bookmarks[0]?.replyState.phase==='complete'){
  if(mode==='write-failure')throw Error('synthetic write error');await set(value);if(mode==='write-race')f.work(5,{assistant:false,controls:false});return;
 }return set(value);};
 const click=panel.querySelector('.bookmark-link').click();await settle(f,340);await click;
 if(['complete','prior-interaction'].includes(mode)){
  assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.revision,2,JSON.stringify(f.values.sessionBookmarksOpenTrace));assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.messageId,'work-'+head+'-assistant');
  assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');assert.equal(panel.querySelector('.reply-count')?.textContent,'1');
  assert.deepEqual(f.values.sessionBookmarksSelections.at(-1).previousReply,saved);
  f.work(5,{assistant:false,controls:false});await f.mutate();await settle(f);assert.equal(panel.querySelector('.reply-marker'),null);assert.equal(panel.querySelector('.reply-count'),null);
 }else {assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.phase,'generating');assert.equal(f.values.sessionBookmarksSelections?.length||0,0);}
 if(mode.endsWith('-race'))assert.equal(reached,true,'negative must reach verification');
 assert.equal(calls.some(c=>c.url),false,'never navigate the existing page');
});
