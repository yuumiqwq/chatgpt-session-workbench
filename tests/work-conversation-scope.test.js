'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {fixture,contentFixture,uuid,chat}=require('./chatgpt-fixture.cjs');
const M=require('../model.js');
const mid=n=>'work-'+uuid(n)+'-assistant';
const settle=async f=>{for(let i=0;i<30;i++)await f.advance(100);};
function scope(f,turn,id){const pane=f.node('div',{'data-chatgpt-conversation-selection-target':uuid(id)});pane.append(turn.outer);return pane;}
function composerScope(f,composer,id){const pane=f.node('div',{'data-map-composer-conversation':uuid(id)});pane.append(composer.form);return pane;}
for(const project of [false,true])test('only current conversation messages and composer contribute, project='+project,()=>{
 const f=fixture();f.context.location={pathname:project?'/g/g-p-course/c/'+uuid(1):'/c/'+uuid(1)};
 const own=f.work(3,{controls:false}),foreign=f.work(7,{phase:'in_progress',controls:false});
 scope(f,own,1);scope(f,foreign,2);
 const other=f.composer();composerScope(f,other,2);f.node('button',{'aria-label':'停止'},'Stop',other.form);
 const current=f.composer();composerScope(f,current,1);
 const entries=f.D.messages(f.document);assert.equal(entries.length,2);assert.equal(entries.at(-1).id,mid(3));
 assert.equal(f.D.composer(f.document),current.input);assert.equal(f.D.composerActivity(f.document,entries).running,false);
 assert.equal(f.D.currentSelection(f.document).messageId,mid(3));
});
for(const hidden of ['inert','display','opacity','foreign'])test('retained '+hidden+' turn does not invalidate the rendered completed pair',()=>{
 const f=fixture();f.context.location={pathname:'/c/'+uuid(1)};
 const own=f.work(3,{controls:false}),copy=f.work(3,{controls:false});f.composer();scope(f,own,1);
 const p=scope(f,copy,hidden==='foreign'?2:1);
 if(hidden==='inert')p.setAttribute('inert','');if(hidden==='display')copy.outer.style.display='none';if(hidden==='opacity')p.style.opacity='0';
 assert.equal(f.D.currentSelection(f.document)?.messageId,mid(3));
});
test('two rendered copies of the same conversation remain ambiguous',()=>{
 const f=fixture();f.context.location={pathname:'/c/'+uuid(1)};scope(f,f.work(3,{controls:false}),1);scope(f,f.work(3,{controls:false}),1);f.composer();
 assert.equal(f.D.currentSelection(f.document),null);
});
test('a running floating chat cannot suppress the current saved red marker',async()=>{
 const state=M.addBookmark(M.emptyState(),{url:chat(1),title:'Current conversation'});
 const f=await contentFixture({initial:{sessionBookmarks:state},beforeStart(g){
  scope(g,g.work(3,{controls:false}),1);scope(g,g.work(7,{phase:'in_progress',controls:false}),2);
  const foreign=g.composer();composerScope(g,foreign,2);g.node('button',{'aria-label':'停止'},'Stop',foreign.form);
  composerScope(g,g.composer(),1);
 }});await settle(f);
 assert.equal(f.bookmark(1).replyState.messageId,mid(3));assert.equal(f.bookmark(1).replyState.phase,'complete');assert.equal(f.bookmark(1).activity,undefined);
 const panel=await f.mountPanel();await settle(f);assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');
});

test('an explicitly scoped composer can be reused after a conversation route changes',async()=>{
 let state=M.emptyState();for(const n of [1,2])state=M.addBookmark(state,{url:chat(n),title:'Conversation '+n});
 let pane,current;
 const f=await contentFixture({initial:{sessionBookmarks:state},beforeStart(g){
  scope(g,g.work(3,{controls:false}),1);current=g.composer();pane=composerScope(g,current,1);
 }});await settle(f);
 await f.navigate(chat(2));scope(f,f.work(4,{phase:'in_progress',controls:false}),2);
 pane.setAttribute('data-map-composer-conversation',uuid(2));f.node('button',{'aria-label':'停止'},'Stop',current.form);
 await f.mutate();await settle(f);
 assert.equal(f.bookmark(2).activity?.phase,'running');assert.equal(f.bookmark(2).activity?.messageId,mid(4));
 assert.equal(f.bookmark(1).activity,undefined);
});

test('scope-only mutations invalidate a prepared reply receipt',async()=>{
 const state=M.addBookmark(M.emptyState(),{url:chat(1),title:'Scope mutation'});let pane;
 const f=await contentFixture({initial:{sessionBookmarks:state},beforeStart(g){pane=scope(g,g.work(3,{controls:false}),1);composerScope(g,g.composer(),1);}});await settle(f);
 const call=action=>f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action,id:'chatgpt:'+uuid(1),requestId:'scope-change'});
 assert.ok(await call('reconcile-source-prepare'));
 pane.setAttribute('data-chatgpt-conversation-selection-target',uuid(2));
 pane.setAttribute('data-chatgpt-conversation-selection-target',uuid(1));
 await f.mutate(0,[{type:'attributes',attributeName:'data-chatgpt-conversation-selection-target',target:pane}]);
 assert.equal((await call('reconcile-source-verify'))?.selectionError,'selection-dom-changed');
});
