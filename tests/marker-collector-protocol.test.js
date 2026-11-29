'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),M=require('../model.js');
const {contentFixture,chat}=require('./chatgpt-fixture.cjs');
const tick=async(f,n=8)=>{for(let i=0;i<n;i++)await f.advance(100);};
test('collector retries a static accepted candidate after two transport failures with a bounded backoff',async()=>{
 let turn;const f=await contentFixture({initial:{sessionBookmarks:M.addBookmark(M.emptyState(),{url:chat(1),title:'retry'})},beforeStart(g){turn=g.work(1,{phase:'in_progress'});}});
 await tick(f);assert.equal(f.bookmark(1).replyState.phase,'generating');
 const send=f.chrome.runtime.sendMessage;const attempts=[];
 f.chrome.runtime.sendMessage=async m=>{if(m.action==='reply-observe'&&m.observation.phase==='awaiting_permission'){attempts.push(structuredClone(m.observation));if(attempts.length<=2)return{ok:false};}return send(m);};
 const card=f.node('section',{},'',turn.content);f.node('button',{},'Allow',card);f.node('button',{},'Deny',card);await f.mutate();await tick(f);
 assert.equal(attempts.length,2);await f.advance(29000);assert.equal(attempts.length,2);
 await f.advance(2000);await tick(f);assert.equal(attempts.length,3);assert.equal(f.bookmark(1).replyState.phase,'awaiting_permission');
 assert.equal(attempts[2].baseRevision,attempts[0].baseRevision);assert.equal(attempts[2].observedAt,attempts[0].observedAt);assert.equal(attempts[2].evidence.sequence,attempts[0].evidence.sequence);
 await f.advance(180000);await tick(f);assert.equal(attempts.length,3);
});
test('actual collector new user then generation and repeated permission exits share persisted instance state and panel counts',async()=>{
 let turn;const f=await contentFixture({initial:{sessionBookmarks:M.addBookmark(M.createCategory(M.emptyState(),{id:'group',name:'Group'}),{url:chat(1),title:'lifecycle',categoryId:'group'})},beforeStart(g){turn=g.work(1);}});await tick(f);const panel=await f.mountPanel();
 assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');const first=f.bookmark(1).replyState;
 const user=f.work(2,{assistant:false});await f.mutate();await tick(f);assert.equal(f.bookmark(1).replyState.author,'user');assert.equal(panel.querySelector('.reply-marker'),null);assert.equal(panel.querySelectorAll('.reply-count').length,0);
 user.outer.remove();turn=f.work(2,{phase:'in_progress'});await f.mutate();await tick(f);assert.equal(f.bookmark(1).replyState.phase,'generating');
 let approval=0;for(let i=0;i<2;i++){const card=f.node('section',{},'',turn.content);f.node('button',{},'Allow',card);f.node('button',{},'Deny',card);await f.mutate();await tick(f);const saved=f.bookmark(1).replyState;assert.equal(saved.phase,'awaiting_permission');assert.ok(saved.marker.approval>approval);approval=saved.marker.approval;assert.equal(panel.querySelector('.reply-marker')?.textContent,'?');card.remove();await f.mutate();await tick(f);assert.equal(f.bookmark(1).replyState.phase,'generating');assert.equal(panel.querySelector('.reply-marker'),null);}
 turn.turn.setAttribute('data-talvt-turn-state','complete');await f.mutate();await tick(f);assert.equal(f.bookmark(1).replyState.phase,'complete');assert.ok(f.bookmark(1).replyState.revision>first.revision);assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');assert.equal(panel.querySelectorAll('.reply-count').length,1);
});
test('manual aggregate rejects a once-valid receipt if accepted state changed before the final summary',async()=>{
 const f=require('./session-refresh-fixture.cjs').fixture();let loaded=0;
 const repository={dispatch:async()=>{loaded++;if(loaded===4){const b=f.state.bookmarks[0];b.replyState={...b.replyState,author:'user',phase:'complete',messageId:'new-user',userMessageId:'new-user',revision:2};}return{state:structuredClone(f.state)};}};
 const service=require('../session-refresh.js').createService({browser:f.browser,repository,timeoutMs:100,pollMs:2,settleMs:0,stableMs:0});
 const result=await service.run();assert.ok(loaded>=4);const d=result.details.find(d=>d.id===f.state.bookmarks[0].id);assert.equal(d.result,'skipped');assert.equal(d.reason,'receipt-invalidated');assert.equal(result.success,1);assert.equal(f.created.length,f.removed.length);
});

for(const phase of ['awaiting_permission','generating','complete'])test('stamped actual collector rejects legacy '+phase+' without losing the accepted instance',async()=>{
 const f=await contentFixture({initial:{sessionBookmarks:M.addBookmark(M.emptyState(),{url:chat(1),title:'no downgrade'})},beforeStart(g){g.work(1,{phase:'in_progress'});}});await tick(f);
 const previous=structuredClone(f.bookmark(1).replyState);assert.equal(previous.phase,'generating');assert.equal(previous.marker.generation,1);
 const result=await f.chrome.runtime.sendMessage({channel:'session-bookmarks-reply',action:'reply-observe',id:f.bookmark(1).id,observation:{...previous,phase,observedAt:f.now()+1,baseRevision:previous.revision,userMessageIds:[previous.userMessageId],prior:previous}});
 assert.equal(result.accepted,false);assert.equal(result.synchronized,false);assert.equal(result.reason,'missing-instance-evidence');assert.deepEqual(f.bookmark(1).replyState,previous);
});
test('stamped reducer rejects missing and malformed evidence while valid witnessed permission remains accepted',()=>{
 const e={schema:1,documentId:'doc',routeEpoch:1,sequence:1};const input={author:'assistant',phase:'generating',messageId:'a',userMessageId:'u',userMessageIds:['u'],observedAt:1,baseRevision:0,evidence:e};
 const previous=M.reduceReply(null,input).current;assert.equal(previous.marker.generation,1);
 for(const evidence of [undefined,{schema:0},{schema:1}, {...e,sequence:0}]){
  const r=M.reduceReply(previous,{...input,phase:'awaiting_permission',observedAt:2,baseRevision:1,prior:previous,evidence});assert.equal(r.accepted,false);assert.deepEqual(r.current,previous);
 }
 const r=M.reduceReply(previous,{...input,phase:'awaiting_permission',observedAt:2,baseRevision:1,prior:previous,evidence:{...e,sequence:2,basis:previous.marker,permissionToken:'P'}});assert.equal(r.accepted,true);assert.equal(r.current.marker.permissionToken,'P');
});

test('generation permission clear generation cannot reuse the old pre-permission instance basis',()=>{
 const source={schema:1,documentId:'doc',routeEpoch:1};const base={author:'assistant',messageId:'a',userMessageId:'u',userMessageIds:['u']};
 const update=(previous,phase,sequence)=>M.reduceReply(previous,{...base,phase,observedAt:sequence,baseRevision:previous?.revision||0,prior:previous,permissionCleared:phase==='unknown',evidence:{...source,sequence,basis:previous?.marker,permissionToken:'A'}});
 const r1=update(null,'generating',1);assert.equal(r1.accepted,true);
 const r2=update(r1.current,'awaiting_permission',2);assert.equal(r2.accepted,true);
 const r3=update(r2.current,'unknown',3);assert.equal(r3.accepted,true);
 const r4=update(r3.current,'generating',4);assert.equal(r4.accepted,true);
 const late=M.reduceReply(r4.current,{...base,phase:'complete',observedAt:99,baseRevision:4,prior:{...r1.current,revision:4},evidence:{...source,sequence:99,basis:r1.current.marker}});
 assert.equal(late.accepted,false);assert.deepEqual(late.current,r4.current);assert.equal(r4.current.marker.approval,r2.current.marker.approval);
 const current=update(r4.current,'complete',5);assert.equal(current.accepted,true);assert.equal(current.current.phase,'complete');
});

test('actual old collector cannot adopt a same-fields generation after another document permission cycle',async()=>{
 let oldTurn,newTurn;const initial={sessionBookmarks:M.addBookmark(M.emptyState(),{url:chat(1),title:'ABA'})};
 const old=await contentFixture({initial,beforeStart(g){oldTurn=g.work(1,{phase:'in_progress'});}});await tick(old);const first=structuredClone(old.bookmark(1).replyState);assert.equal(first.revision,1);
 const peer=await contentFixture({initial:structuredClone(old.values),startedAt:old.now()+1,beforeStart(g){newTurn=g.work(1,{phase:'in_progress'});}});await tick(peer);
 const card=peer.node('section',{},'',newTurn.content);peer.node('button',{},'Allow',card);peer.node('button',{},'Deny',card);await peer.mutate();await tick(peer);assert.equal(peer.bookmark(1).replyState.phase,'awaiting_permission');const approval=peer.bookmark(1).replyState.marker.approval;
 card.remove();newTurn.turn.setAttribute('data-talvt-turn-state','pending');await peer.mutate();await tick(peer);assert.equal(peer.bookmark(1).replyState.phase,'unknown');
 newTurn.turn.setAttribute('data-talvt-turn-state','in_progress');await peer.mutate();await tick(peer);const resumed=structuredClone(peer.bookmark(1).replyState);assert.equal(resumed.revision,4);assert.equal(resumed.marker.approval,approval);
 // A worker can deliver only the final coalesced storage change to the old page.
 old.values.sessionBookmarks=structuredClone(peer.values.sessionBookmarks);await old.chrome.storage.onChanged.emit({sessionBookmarks:{}},'local');await tick(old);
 oldTurn.turn.setAttribute('data-talvt-turn-state','complete');await old.mutate();await tick(old);assert.deepEqual(old.bookmark(1).replyState,resumed);
 const completion=old.calls.filter(c=>c.action==='reply-observe'&&c.observation.phase==='complete').at(-1);assert.ok(completion);assert.equal(completion.observation.evidence.basis.approval,first.marker.approval);assert.equal(completion.observation.prior.revision,1);
 newTurn.turn.setAttribute('data-talvt-turn-state','complete');await peer.mutate();await tick(peer);assert.equal(peer.bookmark(1).replyState.phase,'complete');
});
