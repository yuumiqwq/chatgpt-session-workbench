'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),M=require('../model.js');
const {contentFixture}=require('./chatgpt-fixture.cjs');
const id='chatgpt:08880000-c0de-4000-8000-000000000002',url='https://chatgpt.com/c/'+id.slice(8),old='9a14a81a-33ed-4d32-8c69-c5541cdeae5a',current='8cef4ddb-ad25-44eb-8a6c-df1fcff6ffd4';
const saved={author:'assistant',phase:'generating',messageId:'work-'+old+'-assistant',userMessageId:'work-'+old+'-user',revision:7,observedAt:1793621809012};
const tick=async f=>{for(let i=0;i<16;i++)await f.advance(100);};
function turn(g,n,key,opts={}){const t=g.work(n,{controls:false,...opts});t.outer.setAttribute('data-turn-key',key);return t;}
function initial(){const s=M.addBookmark(M.createCategory(M.emptyState(),{id:'case',name:'Case'}),{url,title:'r7 incident',categoryId:'case'});s.bookmarks[0].replyState=structuredClone(saved);return {sessionBookmarks:s};}
async function setup(mode){let anchor,tail;const f=await contentFixture({route:url,initial:initial(),startedAt:1793622804590,beforeStart(g){g.context.performance={timeOrigin:1793622804590.8};
 if(mode!=='missing'&&mode!=='hydrate'){anchor=turn(g,90,old);anchor.heading.parentElement.remove();}
 for(let n=1;n<=3;n++)g.work(n,{controls:false});tail=turn(g,91,current);
 if(mode==='replay'){anchor.turn.setAttribute('data-talvt-turn-state','in_progress');g.document.body.append(anchor.outer);}
 if(mode==='no-user')tail.heading.parentElement.remove();
 if(mode==='no-assistant')tail.turn.querySelector('[data-conversation-role="assistant"]').parentElement.remove();
 if(mode==='pending')tail.turn.setAttribute('data-talvt-turn-state','pending');
 if(mode==='permission'){const h=tail.turn.querySelector('[data-conversation-role="assistant"]');const card=g.node('div',{},'',h.parentElement);g.node('button',{},'Allow once',card);g.node('button',{},'Deny',card);tail.turn.setAttribute('data-talvt-turn-state','in_progress');}
 if(mode==='old-document')g.context.performance={timeOrigin:saved.observedAt-1};
 if(mode==='new-user')g.work(999,{assistant:false,controls:false});
 if(mode==='generating')tail.turn.setAttribute('data-talvt-turn-state','in_progress');
 if(mode!=='no-composer')g.composer('');
 }});return {f,anchor,tail};}

test('r7 supplied facts alone reproduce rejected ancestry; eight nodes and no actions do not prove chronology',async()=>{
 const {f}=await setup('missing'),panel=await f.mountPanel();await tick(f);
 assert.equal(f.D.messages(f.document).length,8);assert.equal(f.D.replyEvidence(f.document).completion.actions,false);
 assert.deepEqual(f.values.sessionBookmarks.bookmarks[0].replyState,saved);assert.equal(panel.querySelector('.reply-marker'),null);
 const request=f.calls.find(c=>c.action==='reply-observe');assert.equal(request.observation.messageId,'work-'+current+'-assistant');assert.equal(request.observation.userMessageIds.includes(saved.userMessageId),false);
 const result=await f.chrome.runtime.sendMessage(request);assert.equal(result.reason,'missing-user-ancestry');
});
for(const mode of ['ordered','hydrate','replay','no-user','no-assistant','pending','generating','permission','old-document','new-user','no-composer'])test('r7 no-actions completion with explicit saved assistant predecessor: '+mode,async()=>{
 const {f,tail}=await setup(mode),panel=await f.mountPanel();await tick(f);
 if(mode==='hydrate'){assert.deepEqual(f.values.sessionBookmarks.bookmarks[0].replyState,saved);const a=turn(f,90,old);a.heading.parentElement.remove();f.document.body.insertBefore(a.outer,tail.outer);await f.mutate();await tick(f);}
 const positive=['ordered','hydrate'].includes(mode),b=f.values.sessionBookmarks.bookmarks[0];
 assert.equal(b.replyState.revision,positive?8:7);assert.equal(panel.querySelector('.reply-marker')?.textContent,positive?'!':undefined);assert.equal(panel.querySelector('.reply-count')?.textContent,positive?'1':undefined);
 if(positive){assert.equal(b.replyState.messageId,'work-'+current+'-assistant');assert.equal(f.D.replyEvidence(f.document).completion.actions,false);}
});


test('r7 diagnostics report bounded roles and order without message body or fabricated branch proof',async()=>{
 const {f}=await setup('missing');await tick(f);const d=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-diagnostics',action:'read'});
 assert.equal(d.collection.decision.reason,'missing-user-ancestry');assert.equal(d.evidence.lineage.storedAssistantIndex,null);assert.equal(d.evidence.lineage.storedUserIndex,null);assert.equal(d.evidence.lineage.pairedTail,true);assert.equal(d.evidence.lineage.branchProof,'unavailable');assert.equal(d.evidence.lineage.entries.length,8);
 assert.equal(JSON.stringify(d).includes('助手正文'),false);assert.equal(JSON.stringify(d).includes('从启用'),false);
});

test('r7 accepted successor rejects old receipt, changed document and later user revision',async()=>{
 const {f}=await setup('ordered');await tick(f);const accepted=structuredClone(f.calls.filter(c=>c.action==='reply-observe'&&c.observation.completedTurn?.composer).at(-1));assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.revision,8);
 const stale=await f.chrome.runtime.sendMessage(accepted);assert.equal(stale.accepted,false);
 const foreign=await f.chrome.runtime.sendMessage({...accepted,documentId:'obsolete-document'});assert.equal(foreign.ok,false);
 const s=structuredClone(f.values.sessionBookmarks);s.bookmarks[0].replyState={author:'user',phase:'complete',messageId:'new-user',userMessageId:'new-user',revision:9,observedAt:f.now()};await f.chrome.storage.local.set({sessionBookmarks:s});
 const late=await f.chrome.runtime.sendMessage(accepted);assert.equal(late.accepted,false);assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.revision,9);
});

test('r7 failed persistence leaves generating history and panel count unchanged',async()=>{
 const {f}=await setup('ordered');const set=f.chrome.storage.local.set;f.chrome.storage.local.set=async data=>{if(data.sessionBookmarks?.bookmarks[0]?.replyState?.revision===8)throw Error('injected storage failure');return set(data);};
 const panel=await f.mountPanel();await tick(f);assert.deepEqual(f.values.sessionBookmarks.bookmarks[0].replyState,saved);assert.equal(panel.querySelector('.reply-marker'),null);assert.equal(panel.querySelector('.reply-count'),null);
 f.chrome.storage.local.set=set;await f.advance(31000);await tick(f);assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.revision,8);assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');
});
