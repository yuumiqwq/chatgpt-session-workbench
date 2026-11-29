'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {fixture,contentFixture,chat,uuid}=require('./chatgpt-fixture.cjs');
const M=require('../model.js'),S=require('../statistics.js');
const mid=n=>`work-${uuid(n)}-assistant`,uid=n=>`work-${uuid(n)}-user`;
const tick=async(f,n=14)=>{for(let i=0;i<n;i++)await f.advance(100);};
function foreground(g){g.context.chrome.tabs.get=async()=>({id:1,url:chat(1),active:true,windowId:1});g.context.chrome.windows={get:async()=>({focused:true})};}
function state(){return M.addBookmark(M.emptyState(),{url:chat(1),title:'Indexed Work regression'});}
function output(g,t){return t.content.querySelector('h4[data-conversation-role="assistant"]').nextElementSibling;}

test('live indexed Work final heading replaces the button-only agent sentinel and fingerprints final output',()=>{
 const g=fixture(),t=g.work(2,{agent:true,indexed:true,controls:false});g.context.BookmarkStatistics=S;
 const entries=g.D.messages(g.document),last=entries.at(-1);
 assert.equal(entries.length,2);assert.equal(last.node.tagName.toLowerCase(),'h4');assert.equal(last.id,mid(2));assert.equal(last.realId,undefined);
 assert.equal(g.D.executionHead(g.document).output,true);
 const fingerprint=g.D.replyFingerprint(g.document);output(g,t).textContent='Changed final output';
 assert.notEqual(g.D.replyFingerprint(g.document),fingerprint);
});

test('indexed Work completion advances the original execution and renders red in the same document',async()=>{
 let t,c,stop;const f=await contentFixture({initial:{sessionBookmarks:state()},beforeStart(g){t=g.work(2,{agent:true,indexed:true,phase:'in_progress',controls:false});c=g.composer();stop=g.node('button',{'aria-label':'停止'},'',c.form);foreground(g);}});
 await tick(f);const instance=f.bookmark(1).activity.instance,panel=await f.mountPanel();
 stop.remove();t.turn.setAttribute('data-talvt-turn-state','complete');await f.mutate();await tick(f);
 assert.equal(f.bookmark(1).activity.instance,instance);assert.equal(f.bookmark(1).activity.phase,'complete');assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');
});

test('indexed Work restores red after reload when saved history already completed but activity is unresolved',async()=>{
 const s=state();s.bookmarks[0].replyState={author:'assistant',phase:'complete',messageId:mid(2),userMessageId:uid(2),revision:22,observedAt:100};
 s.bookmarks[0].activity={schema:1,phase:'unresolved',revision:2,instance:'prior-execution',generation:1,approval:0,baseReplyRevision:21,messageId:mid(2),source:{tabId:1,browserDocumentId:'old-browser',documentId:'old-document',routeEpoch:1,sequence:2}};
 const f=await contentFixture({initial:{sessionBookmarks:s},beforeStart(g){g.work(2,{agent:true,indexed:true,controls:false});g.composer();foreground(g);}});const panel=await f.mountPanel();await tick(f);
 assert.equal(f.bookmark(1).activity.phase,'complete');assert.equal(f.bookmark(1).activity.instance,'prior-execution');assert.equal(f.bookmark(1).replyState.revision,22);assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');
});

for(const mode of ['empty','hidden','controls-only','foreign-message','wrong-role','nested-body'])test('indexed output does not manufacture activity completion: '+mode,async()=>{
 const s=state();s.bookmarks[0].activity={schema:1,phase:'unresolved',revision:2,instance:'prior-execution',generation:1,approval:0,baseReplyRevision:0,messageId:mid(2),source:{tabId:1,browserDocumentId:'old-browser',documentId:'old-document',routeEpoch:1,sequence:2}};
 const f=await contentFixture({initial:{sessionBookmarks:s},beforeStart(g){
  const t=g.work(mode==='foreign-message'?3:2,{agent:true,indexed:true,controls:false}),body=output(g,t),group=body.parentElement;
  if(mode==='empty'||mode==='controls-only')body.textContent='';
  if(mode==='hidden')body.setAttribute('hidden','');
  if(mode==='controls-only')g.node('button',{},'Copy',body);
  if(mode==='wrong-role')group.setAttribute('data-content-search-unit-key','fallback-turn-2:2:user');
  if(mode==='nested-body'){t.wrapper.append(group);}
  g.composer();foreground(g);
 }});await tick(f);assert.equal(f.bookmark(1).activity.phase,'unresolved');
});

for(const kind of ['markdown','prose','pre','blockquote','indexed-user'])test('indexed role wrappers inside '+kind+' remain content',()=>{
 const g=fixture(),t=g.work(2,{agent:true,indexed:true,controls:false});const real=t.content.querySelector('[data-conversation-role="assistant"]');
 const container=kind==='indexed-user'?t.body:g.node(['pre','blockquote'].includes(kind)?kind:'div',{class:kind},'',real.nextElementSibling);
 const fake=g.node('div',{'data-content-search-unit-key':'fallback-turn-2:9:assistant'},'',container);
 g.node('h4',{'data-conversation-role':'assistant'},'ChatGPT said:',fake);g.node('div',{},'Quoted output',fake);
 assert.equal(g.D.messages(g.document).at(-1).node,real);
});

for(const kind of ['markdown','prose','pre','blockquote'])test('a content element itself cannot become an indexed role group: '+kind,()=>{
 const g=fixture(),t=g.work(2,{agent:true,assistant:false,controls:false});const sentinel=g.D.messages(g.document).at(-1).node;
 const fake=g.node(['pre','blockquote'].includes(kind)?kind:'div',{class:kind,'data-content-search-unit-key':'fallback-turn-2:9:assistant'},'',t.content);
 g.node('h4',{'data-conversation-role':'assistant'},'ChatGPT said:',fake);g.node('div',{},'Quoted output',fake);
 assert.equal(g.D.messages(g.document).at(-1).node,sentinel);
});

test('indexed final-output edits restart the activity completion quiet window',async()=>{
 let t,stop;const f=await contentFixture({initial:{sessionBookmarks:state()},beforeStart(g){t=g.work(2,{agent:true,indexed:true,phase:'in_progress',controls:false});const c=g.composer();stop=g.node('button',{'aria-label':'停止'},'',c.form);foreground(g);}});await tick(f);
 stop.remove();t.turn.setAttribute('data-talvt-turn-state','complete');await f.mutate(100);await f.advance(150);
 output(f,t).textContent='Final output still arriving';await f.mutate(50);await f.advance(100);assert.notEqual(f.bookmark(1).activity.phase,'complete');
 await tick(f,5);assert.equal(f.bookmark(1).activity.phase,'complete');
});
