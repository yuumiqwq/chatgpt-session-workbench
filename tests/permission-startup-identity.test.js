'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),M=require('../model.js');
const {contentFixture,chat}=require('./chatgpt-fixture.cjs');
const tick=async f=>{for(let i=0;i<10;i++)await f.advance(100);};
function controls(g,parent){const card=g.node('div',{},'',parent);g.node('button',{},'Allow once',card);g.node('button',{},'Deny',card);return card;}
function build(g){g.standard(1);const answer=g.standard(2,{author:'assistant'});g.testAnswer=answer.message;g.testCard=controls(g,answer.message);}
const initial=()=>({sessionBookmarks:M.addBookmark(M.emptyState(),{url:chat(1),title:'Permission'})});

test('startup disappearance of old A controls cannot clear real accepted same-message request B',async()=>{
 const live=await contentFixture({initial:initial(),beforeStart:build});await tick(live);
 const a=structuredClone(live.bookmark(1).replyState);assert.equal(a.phase,'awaiting_permission');
 live.document.querySelectorAll('button').forEach(n=>n.remove());await live.mutate();await tick(live);
 assert.equal(live.bookmark(1).replyState.phase,'unknown');
 const answer=live.document.querySelector('[data-message-id="message-2"]');assert.ok(answer);
 controls(live,answer);await live.mutate();await tick(live);
 const b=structuredClone(live.bookmark(1).replyState);assert.equal(b.phase,'awaiting_permission');
 assert.ok(b.marker.approval>a.marker.approval);assert.notEqual(b.marker.permissionToken,a.marker.permissionToken);
 const stale=await contentFixture({initial:live.values,startedAt:live.now()+1,beforeStart:build});
 let release;const send=stale.chrome.runtime.sendMessage;
 stale.chrome.runtime.sendMessage=async message=>{const result=await send(message);if(message.action==='reply-check'&&!release)await new Promise(r=>release=r);return result;};
 await stale.advance(100);assert.equal(typeof release,'function');
 stale.document.querySelectorAll('button').filter(n=>['Allow once','Deny'].includes(n.textContent)).forEach(n=>n.remove());
 await stale.mutate();release();await tick(stale);
 assert.deepEqual(stale.bookmark(1).replyState,b);
 const panel=await stale.mountPanel();assert.equal(panel.querySelector('.permission-marker'),null);
 controls(stale,stale.document.querySelector('[data-message-id="message-2"]'));await stale.mutate();await tick(stale);
 assert.deepEqual(stale.bookmark(1).replyState,b);assert.equal(panel.querySelector('.permission-marker')?.textContent,'?');
});

test('fresh document temporary hiding of permission controls preserves the persisted request',async()=>{
 const live=await contentFixture({initial:initial(),beforeStart:build});await tick(live);const saved=structuredClone(live.bookmark(1).replyState);let card;
 const f=await contentFixture({initial:live.values,startedAt:live.now()+1,beforeStart(g){build(g);card=g.testCard;}});
 let release;const send=f.chrome.runtime.sendMessage;f.chrome.runtime.sendMessage=async m=>{const result=await send(m);if(m.action==='reply-check'&&!release)await new Promise(r=>release=r);return result;};
 await f.advance(100);assert.equal(typeof release,'function');card.hidden=true;await f.mutate();release();await tick(f);
 const panel=await f.mountPanel();assert.equal(panel.querySelector('.permission-marker'),null);
 assert.deepEqual(f.bookmark(1).replyState,saved);card.hidden=false;await f.mutate();await tick(f);assert.deepEqual(f.bookmark(1).replyState,saved);assert.equal(panel.querySelector('.permission-marker')?.textContent,'?');
});

test('a delayed absent view cannot supersede the newer card snapshot or mutate the request',async()=>{
 const live=await contentFixture({initial:initial(),beforeStart:build});await tick(live);const saved=structuredClone(live.bookmark(1).replyState);let card;
 const f=await contentFixture({initial:live.values,startedAt:live.now()+1,beforeStart(g){build(g);card=g.testCard;}});await tick(f);const panel=await f.mountPanel();assert.equal(panel.querySelector('.permission-marker')?.textContent,'?');
 const send=f.chrome.runtime.sendMessage;let release,late;
 f.chrome.runtime.sendMessage=async m=>{if(m.action==='permission-view'&&m.observation.status==='absent'&&!release){await new Promise(r=>release=r);late=await send(m);return late;}return send(m);};
 card.hidden=true;await f.mutate();await tick(f);assert.equal(typeof release,'function');card.hidden=false;await f.mutate();release();await tick(f);
 assert.equal(late?.ok,false);assert.deepEqual(f.bookmark(1).replyState,saved);assert.equal(panel.querySelector('.permission-marker')?.textContent,'?');
});

test('permission selector separates confirmed views from persisted request identity and never erases red',()=>{
 const b=M.addBookmark(M.emptyState(),{url:chat(1),title:'B'}).bookmarks[0];b.replyState={author:'assistant',phase:'awaiting_permission',messageId:'a',userMessageId:'u',revision:3,observedAt:100};
 const a={...b,replyState:{...b.replyState,revision:1}},key=M.permissionViewKey(b),present={id:b.id,key,status:'present'};
 assert.equal(M.markerState(b,[],[]).reply.phase,'unknown');assert.equal(M.markerState(b,[],[]).history.phase,'awaiting_permission');
 assert.equal(M.markerState(b,[],[{...present,key:M.permissionViewKey(a)}]).marker,null);
 assert.equal(M.markerState(b,[],[{...present,status:'absent'},present]).marker,'green');
 assert.equal(M.markerState({...b,replyState:{...b.replyState,phase:'complete'}},[],[]).marker,'red');
});

test('worker view-cache reconstruction requests a fresh confirmation without changing permission storage',async()=>{
 const f=await contentFixture({initial:initial(),beforeStart:build});await tick(f);const saved=structuredClone(f.bookmark(1).replyState),panel=await f.mountPanel();assert.equal(panel.querySelector('.permission-marker')?.textContent,'?');
 require('node:vm').runInContext('permissionViews.clear();notifyMarkers();',f.context);await tick(f);assert.equal(panel.querySelector('.permission-marker'),null);
 await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'health',requestId:'worker-rebuild',viewEpoch:'new-worker-test'});await tick(f);
 assert.equal(panel.querySelector('.permission-marker')?.textContent,'?');assert.deepEqual(f.bookmark(1).replyState,saved);
});
