'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {contentFixture,chat,uuid}=require('./chatgpt-fixture.cjs');
const M=require('../model.js'),id='chatgpt:'+uuid(1);
const settle=async f=>{for(let i=0;i<18;i++)await f.advance(100);};
async function fixture(mode='owned'){
 const state=M.addBookmark(M.emptyState(),{url:chat(1),title:'Reading position'});let target,scrolls=0;
 const f=await contentFixture({route:chat(1)+(mode==='unmarked'?'':'#workbench-refresh-viewport-test'),initial:{sessionBookmarks:state},beforeStart(g){
  g.document.hidden=mode!=='foreground';g.document.visibilityState=g.document.hidden?'hidden':'visible';
  g.context.Event=class{constructor(type){this.type=type;}};
  target=g.node('div',{'data-thread-frame-scrollbar':'true'});
  const transcript=g.node('main',{'data-chatgpt-conversation-selection-target':uuid(mode==='foreign'?2:1)},'',target);
  transcript.append(g.work(2,{controls:false}).outer);g.node('div',{'data-thread-scroll-footer':'true'},'',target);g.composer();
  Object.assign(target,{scrollTop:0,scrollLeft:7,clientHeight:400,scrollHeight:1400,scrollTo(options){scrolls++;assert.equal(options.left,7);this.scrollTop=options.top-this.clientHeight;},dispatchEvent(event){assert.equal(event.type,'scroll');}});
  if(mode==='already-latest')target.scrollTop=1000;
  if(mode==='scroll-error')target.scrollTo=()=>{throw Error('position unavailable');};
  if(mode==='hidden-pane')target.style.display='none';
  if(mode==='ambiguous'){
   const other=g.node('div',{'data-thread-frame-scrollbar':'true'});g.node('main',{'data-chatgpt-conversation-selection-target':uuid(1)},'',other);
   g.node('div',{'data-thread-scroll-footer':'true'},'',other);
  }
 }});await settle(f);
 if(mode==='claimed'){
  const send=f.chrome.runtime.sendMessage;f.chrome.runtime.sendMessage=message=>message.action==='claim'?Promise.resolve({adopted:true}):send(message);
  await f.dispatch('wheel',target,{isTrusted:true});
 }
 const probe=()=>f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'rescan',id,temporary:mode!=='ordinary',requestId:'viewport'});
 return{f,probe,target,scrolls:()=>scrolls};
}
test('only an untouched owned hidden collector scrolls its current Work transcript to the latest position',async()=>{
 const {probe,target,scrolls}=await fixture();await probe();assert.equal(scrolls(),1);assert.equal(target.scrollTop,1000);
 await probe();assert.equal(scrolls(),1,'already positioned reads do not cause another scroll');
});
for(const mode of ['ordinary','unmarked','foreground','claimed','foreign','hidden-pane','ambiguous','already-latest'])test('recovery preserves reading position: '+mode,async()=>{
 const {probe,scrolls}=await fixture(mode);await probe();assert.equal(scrolls(),0);
});

test('a positioning failure still returns the normal collector receipt',async()=>{
 const {probe}=await fixture('scroll-error'),result=await probe();
 assert.equal(result.requestId,'viewport');assert.ok(result.documentId);assert.ok(result.progress);
});
