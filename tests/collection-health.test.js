'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {contentFixture,chat}=require('./chatgpt-fixture.cjs'),M=require('../model.js');
function request(f,action='health',id=M.normalizeURL(f.location.href).id){
 return new Promise(resolve=>{for(const fn of f.contentReceivers)fn({channel:'session-bookmarks-refresh',action,id,requestId:'test-request'},
  {id:'test',url:f.chrome.runtime.getURL('background.js')},resolve);});
}
async function setup(){
 const state=M.addBookmark(M.emptyState(),{url:chat(1),title:'fixture'});
 const f=await contentFixture({initial:{sessionBookmarks:state},beforeStart(g){
  let scans=0;const messages=g.D.messages;g.context.BookmarkChatDOM={...g.D,messages:(...args)=>{scans++;return messages(...args);}};
  g.scanCount=()=>scans;g.work(2,{phase:'in_progress'});
 }});
 for(let i=0;i<15;i++)await f.advance(100);return f;
}
test('verified unchanged snapshots advance freshness without a bookmark write; light health and quiet-tail probes do not renew it',async()=>{
 const f=await setup(),first=await request(f);assert.equal(first.currentValid,true);
 const revision=f.bookmark(1).replyState.revision,writes=f.writes.filter(w=>w.sessionBookmarks).length;
 const scans=f.scanCount();assert.ok(scans>0);
 for(let i=0;i<3;i++)await request(f);assert.equal(f.scanCount(),scans);
 await f.advance(60000);assert.equal((await request(f)).lastValidReadAt,first.lastValidReadAt);
 f.mutate();await f.advance(100);const second=await request(f);
 assert.ok(f.scanCount()>scans,'normal inspect really invokes the measured adapter');
 assert.equal(second.currentValid,true);assert.ok(second.lastValidReadAt>first.lastValidReadAt);
 assert.equal(f.bookmark(1).replyState.revision,revision);assert.equal(f.writes.filter(w=>w.sessionBookmarks).length,writes);
});
test('new no-data invalidates reuse while retaining diagnostic history; SPA revisit and BFCache have new epochs, focus does not',async()=>{
 const f=await setup(),first=await request(f);
 f.document.body.replaceChildren();f.mutate();await f.advance(100);
 const empty=await request(f);assert.equal(empty.currentValid,false);assert.equal(empty.lastValidReadAt,first.lastValidReadAt);
 f.emitWindow('focus');await f.advance(100);assert.equal((await request(f)).routeEpoch,empty.routeEpoch);
 await f.navigate(chat(2));await f.navigate(chat(1));const revisit=await request(f);
 assert.ok(revisit.routeEpoch>empty.routeEpoch);assert.equal(revisit.lastValidReadAt,null);
 f.emitWindow('pagehide');f.emitWindow('pageshow');assert.ok((await request(f)).routeEpoch>revisit.routeEpoch);
});
test('one receipt budget and rejected old acknowledgement cannot validate a newer DOM state',async()=>{
 const f=await setup(),initial=await request(f),send=f.chrome.runtime.sendMessage;let release;
 f.chrome.runtime.sendMessage=m=>m.action==='reply-observe'?new Promise(r=>release=r):send(m);
 f.standard(7,{author:'user',text:'new request'});f.mutate();await f.advance(100);
 assert.equal((await request(f)).currentValid,false);
 f.document.body.replaceChildren();f.mutate();await f.advance(100);
 if(release)release({ok:true,bookmarked:true,accepted:false,revision:f.bookmark(1).replyState.revision,current:f.bookmark(1).replyState});
 await f.advance(100);assert.equal((await request(f)).currentValid,false);
 assert.equal((await request(f)).lastValidReadAt,initial.lastValidReadAt);
 let done=false;const pending=request(f,'rescan').then(r=>{done=true;return r;});
 for(let i=0;i<12&&!done;i++)await f.advance(100);
 assert.equal(done,true);assert.equal((await pending).initialized,false);
});
