'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const M=require('../model.js');
const {createRepository}=require('../repository.js');
const {fixture}=require('./chatgpt-fixture.cjs');
const id='chatgpt:08880000-c0de-4000-8000-000000000005';
function saved(){const s=M.addBookmark(M.emptyState(),{url:'https://chatgpt.com/c/'+id.slice(8),title:'incident'});s.bookmarks[0].replyState={author:'assistant',phase:'complete',revision:12,observedAt:1793171131642,messageId:'work-957e5d6e-3f78-4206-b146-a10ee5d8ec74-assistant',userMessageId:'work-957e5d6e-3f78-4206-b146-a10ee5d8ec74-user'};return s;}
test('unified selector ignores rejected raw activity and receiver failure',()=>{
 const b=saved().bookmarks[0];
 assert.equal(M.markerState(b,{observed:{author:'assistant',phase:'generating'},invalidation:{revision:12},status:'unavailable'}).marker,'red');
});
test('only repository-accepted pending storage changes project a marker',async()=>{
 let data=saved(),release;const repo=createRepository({async get(){return {sessionBookmarks:data}},async set(v){await new Promise(r=>release=r);data=v.sessionBookmarks}});
 const old=data.bookmarks[0].replyState;
 const pending=repo.dispatch('reply-observe',{id,...old,phase:'generating',observedAt:old.observedAt+100,baseRevision:12,userMessageIds:[old.userMessageId],prior:old});
 for(let i=0;i<8;i++)await Promise.resolve();
 assert.equal(typeof release,'function');
 assert.equal(data.bookmarks[0].replyState.phase,'complete');
 assert.equal(M.markerState(data.bookmarks[0],repo.projections()).marker,null);
 release();assert.equal((await pending).accepted,true);assert.equal(repo.projections().length,0);
});
test('rejected foreign Work never creates a projected transition',async()=>{
 const data=saved(),repo=createRepository({async get(){return{sessionBookmarks:data}},async set(){throw Error('unexpected write')}});
 const r=await repo.dispatch('reply-observe',{id,author:'assistant',phase:'generating',messageId:'work-5fe98a75-3222-4b3e-9929-292bf1917d9b-assistant',userMessageId:null,userMessageIds:[],baseRevision:12,observedAt:1793293684066});
 assert.equal(r.accepted,false);assert.equal(repo.projections().length,0);assert.equal(M.markerState(data.bookmarks[0],repo.projections()).marker,'red');
});
test('reply quiet-time generation cannot leak across assistant IDs',()=>{
 const f=fixture(),m=f.D.createReplyMachine();
 m.observe({author:'assistant',phase:'generating',messageId:'A2',userMessageId:'U2'},'',0,true);
 m.observe({author:'assistant',phase:'unknown',messageId:'A3',userMessageId:'U2'},'',100,false);
 assert.equal(m.observe({author:'assistant',phase:'unknown',messageId:'A3',userMessageId:'U2'},'',1000,false).value.phase,'unknown');
});
test('Work markdown h4 cannot impersonate a user role',()=>{
 const f=fixture(),w=f.work(1);const body=w.content.children.at(-1).children.at(-1);
 f.node('h4',{},'You said:',body);f.node('p',{},'quoted instructions',body);
 assert.equal(f.D.messages(f.document).at(-1).author,'assistant');
});

for(const fault of ['save-failed','source-changed'])test('accepted projection rolls back on '+fault,async()=>{
 let data=saved(),release,valid=true;
 const repo=createRepository({async get(){return {sessionBookmarks:data}},async set(v){if(v.sessionBookmarks.bookmarks[0].replyState.revision===13){await new Promise(r=>release=r);if(fault==='save-failed')throw Error('storage unavailable');}data=v.sessionBookmarks;}});
 const old=data.bookmarks[0].replyState;
 const pending=repo.dispatch('reply-observe',{id,sourceTabId:1,...old,phase:'generating',observedAt:old.observedAt+100,baseRevision:12,userMessageIds:[old.userMessageId],prior:old},undefined,async()=>{if(!valid)throw Error('source-changed')});
 for(let i=0;i<10;i++)await Promise.resolve();
 assert.equal(repo.projections().length,1);
 if(fault==='source-changed'){valid=false;repo.invalidateSource(1);assert.equal(repo.projections().length,0);}
 release();await assert.rejects(pending);assert.equal(repo.projections().length,0);assert.equal(data.bookmarks[0].replyState.revision,12);
 assert.equal(M.markerState(data.bookmarks[0],repo.projections()).marker,'red');
});

for(const proof of ['activeTurn','completedTurn'])test('newer capture of old Work '+proof+' cannot replace a permission/new-user head',()=>{
 const s=saved(),old=s.bookmarks[0].replyState;s.bookmarks[0].replyState={...old,author:proof==='activeTurn'?'assistant':'user',phase:proof==='activeTurn'?'awaiting_permission':'complete'};
 const turnId='5fe98a75-3222-4b3e-9929-292bf1917d9b';
 const input={id,author:'assistant',phase:proof==='activeTurn'?'generating':'complete',messageId:'work-'+turnId+'-assistant',userMessageId:'work-'+turnId+'-user',userMessageIds:['work-'+turnId+'-user'],baseRevision:12,observedAt:1793293684066,[proof]:{route:id,turnId}};
 assert.equal(M.observeReply(s,input),s);
});
test('late completion cannot cross a generation or approval revision even with same IDs',()=>{
 const s=saved();s.bookmarks[0].replyState.phase='generating';const old=s.bookmarks[0].replyState;
 assert.equal(M.observeReply(s,{id,...old,phase:'complete',baseRevision:10,observedAt:old.observedAt+500,userMessageIds:[old.userMessageId]}),s);
});

test('permission instance without message IDs has an authenticated exit',()=>{
 const input={id,author:'assistant',phase:'awaiting_permission',messageId:null,userMessageId:null,userMessageIds:[],observedAt:100,baseRevision:0,evidence:{schema:1,documentId:'doc',routeEpoch:1,sequence:1,permissionToken:'request-A'}};
 const entered=M.reduceReply(null,input);assert.equal(entered.accepted,true);assert.equal(entered.current.marker.approval,1);
 const exited=M.reduceReply(entered.current,{...input,phase:'unknown',observedAt:200,baseRevision:1,prior:entered.current,permissionCleared:true,evidence:{...input.evidence,sequence:2,basis:entered.current.marker}});
 assert.equal(exited.accepted,true);assert.equal(exited.current.phase,'unknown');
});
test('same-message approval replacement does not collapse distinct request instances',()=>{
 const input={id,author:'assistant',phase:'awaiting_permission',messageId:'a',userMessageId:'u',userMessageIds:['u'],observedAt:100,baseRevision:0,evidence:{schema:1,documentId:'doc',routeEpoch:1,sequence:1,permissionToken:'request-A'}};
 const a=M.reduceReply(null,input).current;
 const b=M.reduceReply(a,{...input,baseRevision:1,observedAt:200,prior:a,evidence:{...input.evidence,sequence:2,basis:a.marker,permissionToken:'request-B',permissionTransition:'new-request'}});
 assert.equal(b.accepted,true);assert.equal(b.current.marker.approval,2);
 const stale=M.reduceReply(b.current,{...input,phase:'generating',baseRevision:2,observedAt:300,prior:{...a,revision:2},evidence:{...input.evidence,sequence:3,basis:a.marker}});
 assert.equal(stale.accepted,false);assert.equal(stale.current.marker.permissionToken,'request-B');
});

test('old same-message permission card cannot adopt another document approval stamp on first check',async()=>{
 const {contentFixture,chat,uuid}=require('./chatgpt-fixture.cjs');let turn,card;
 const state=M.addBookmark(M.emptyState(),{url:chat(1),title:'approval B'});
 state.bookmarks[0].replyState={author:'assistant',phase:'awaiting_permission',revision:12,observedAt:100,messageId:'work-'+uuid(1)+'-assistant',userMessageId:'work-'+uuid(1)+'-user',marker:{schema:1,generation:10,approval:12,documentId:'other-document',routeEpoch:1,sequence:4,permissionToken:'approval-B'}};
 const f=await contentFixture({initial:{sessionBookmarks:state},beforeStart(g){turn=g.work(1,{phase:'in_progress'});card=g.node('section',{},'',turn.content);g.node('button',{},'Allow',card);g.node('button',{},'Deny',card);}});
 for(let i=0;i<8;i++)await f.advance(100);assert.equal(f.bookmark(1).replyState.revision,12);
 card.remove();turn.turn.setAttribute('data-talvt-turn-state','pending');await f.mutate();for(let i=0;i<8;i++)await f.advance(100);
 assert.equal(f.bookmark(1).replyState.revision,12);assert.equal(f.bookmark(1).replyState.marker.permissionToken,'approval-B');
});
