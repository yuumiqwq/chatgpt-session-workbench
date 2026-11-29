'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const D=require('../diagnostics.js'),M=require('../model.js');
const {contentFixture,chat}=require('./chatgpt-fixture.cjs');
const {flush}=require('./dom-fixture.cjs');
const id=M.normalizeURL(chat(1)).id;
async function tick(f,n=6){for(let i=0;i<n;i++)await f.advance(100);}
async function setup(){
 let turn;const f=await contentFixture({initial:{sessionBookmarks:M.addBookmark(M.emptyState(),{url:chat(1),title:'PRIVATE'})},
 beforeStart(g){turn=g.work(1,{phase:'in_progress'});}});
 f.chrome.runtime.getManifest=()=>({version:require('../manifest.json').version});
 f.chrome.tabs.query=async()=>[{id:1,active:true,windowId:1,url:chat(1)}];
 f.chrome.tabs.sendMessage=async(tab,message)=>{
  let reply;for(const receiver of f.contentReceivers)receiver(message,{id:'test',url:f.chrome.runtime.getURL('background.js')},value=>{reply=value;});
  return reply;
 };
 await tick(f);let copied;
 const panel=await f.mountPanel({clipboard:{async writeText(text){copied=text;}}});
 const copy=async()=>{await panel.getElementById('copy-diagnostics').click();await flush();return JSON.parse(copied);};
 return {...f,turn,panel,copy};
}
test('one copied report follows green permission, resolved generation and red completion without polling writes',async()=>{
 const f=await setup(),card=f.node('section',{},'',f.turn.content);
 f.node('button',{},'允许一次 Enter',card);f.node('button',{},'拒绝 Esc',card);
 await f.mutate();await tick(f,3);
 let report=await f.copy();
 assert.equal(report.type,'marker-state');assert.equal(report.targetId,id);
 assert.equal(report.tabs[0].evidence.permission.state,'present');
 assert.equal(report.tabs[0].collection.decision.status,'accepted');
 assert.equal(report.tabs[0].collection.decision.reason,'accepted');
 assert.equal(report.bookmarks[0].expected,'green');assert.equal(report.panel.rows[0].actual,'green');
 assert.equal(report.tabs[0].domVsSaved,'matched');assert.ok(report.tabs[0].collection.history.length<=16);
 const writes=f.writes.length;await f.copy();await f.copy();assert.equal(f.writes.length,writes);
 card.remove();await f.mutate();report=await f.copy();
 assert.equal(report.tabs[0].tail.phase,'generating');assert.equal(report.panel.rows[0].actual,'none');
 f.turn.turn.setAttribute('data-talvt-turn-state','complete');await f.mutate();await tick(f);
 report=await f.copy();assert.equal(report.panel.rows[0].actual,'red');
 assert.ok(report.tabs[0].collection.history.some(e=>e.stage==='awaiting_permission'));
 assert.doesNotMatch(JSON.stringify(report),/PRIVATE|ChatGPT 说|助手正文/);
});

test('copy from an old worker is an explicitly partial marker report with separate panel/background versions and no fabricated live evidence',async()=>{
 const f=await setup();const collector=f.context.BookmarkDiagnostics;
 // Use the actual copy entry with the old worker's response shape.
 const old=structuredClone({schema:1,type:'refresh-incident',version:'0.4.14',collectedAt:1792602010220,startedAt:1792589051061,
 completedAt:1792589108786,eventAt:1792589108786,ageMs:12901434,stale:true,summary:{total:13,success:11,failed:0,skipped:2},details:[]});
 f.context.BookmarkDiagnostics={...collector,collect:async()=>structuredClone(old)};
 const report=await f.copy();
 assert.equal(report.type,'marker-state');assert.equal(report.evidenceStatus,'partial-legacy-background');
 assert.equal(report.versions.background,'0.4.14');assert.equal(report.versions.panel,require('../manifest.json').version);
 assert.equal(report.versions.consistency,'legacy-incomplete');assert.equal(report.refreshIncident.stale,true);
 assert.deepEqual(report.tabs,[]);assert.equal(report.storageStatus,'unavailable');
 f.context.BookmarkDiagnostics=collector;
 const current=await f.copy();assert.equal(current.versions.panel,require('../manifest.json').version);assert.equal(current.versions.background,require('../manifest.json').version);
});

test('actual rendering distinguishes hidden, absent and a missing marker, without treating filtered rows as false',async()=>{
 const f=await setup();f.turn.turn.setAttribute('data-talvt-turn-state','complete');await f.mutate();await tick(f);
 const row=f.panel.querySelector('.bookmark');row.hidden=true;
 let r=(await f.copy()).panel.rows[0];assert.equal(r.row,'hidden');assert.equal(r.matches,null);
 row.hidden=false;row.querySelector('.reply-marker').hidden=true;
 r=(await f.copy()).panel.rows[0];assert.equal(r.actual,'hidden');assert.equal(r.matches,false);
 row.querySelector('.reply-marker').remove();
 r=(await f.copy()).panel.rows[0];assert.equal(r.row,'rendered');assert.equal(r.actual,'none');assert.equal(r.matches,false);
 row.remove();r=(await f.copy()).panel.rows[0];assert.equal(r.row,'not-rendered');assert.equal(r.actual,'unknown');assert.equal(r.matches,null);
});

test('diagnostic export retains the display before settings and before asynchronous collection',async()=>{
 const f=await setup();
 await f.panel.getElementById('settings-toggle').click();
 const collector=f.context.BookmarkDiagnostics;
 let finish;
 f.context.BookmarkDiagnostics={...collector,collect:options=>new Promise(resolve=>{finish=()=>collector.collect(options).then(resolve);})};
 const pending=f.copy();await flush();
 f.turn.turn.setAttribute('data-talvt-turn-state','complete');await f.mutate();await tick(f);
 await finish();const report=await pending;
 assert.equal(report.panel.beforeOpeningSettings.rows[0].domMarker,'none');
 assert.equal(report.panel.beforeOpeningSettings.surface.settingsOpen,false);
 assert.equal(report.panel.beforeCollection.rows[0].domMarker,'none');
 assert.equal(report.panel.beforeCollection.surface.settingsOpen,true);
 assert.equal(report.panel.rows[0].domMarker,'red');
 assert.equal(report.panel.rows[0].displayed.phase,'complete');
 assert.ok(report.panel.beforeCollection.sampledAt<=report.panel.sampledAt);
 assert.ok(report.panel.history.some(e=>e.id===id&&e.marker==='red'));
 assert.doesNotMatch(JSON.stringify(report),/PRIVATE|ChatGPT 说|助手正文/);
});

test('visual marker sampling checks CSS on the marker and ancestors while aria-hidden stays visible',async()=>{
 const f=await setup();const card=f.node('section',{},'',f.turn.content);
 f.node('button',{},'允许一次',card);f.node('button',{},'拒绝',card);await f.mutate();await tick(f);
 const mark=f.panel.querySelector('.permission-marker'),icon=mark.parentElement;
 mark.setAttribute('aria-hidden','true');icon.setAttribute('aria-hidden','true');
 let row=(await f.copy()).panel.rows[0];assert.equal(row.markerPresent,true);assert.equal(row.markerVisible,null);assert.equal(row.markerExposure.reason,'geometry-unavailable');assert.equal(row.matches,true);
 for(const node of [mark,icon])for(const property of ['display','visibility']){
  node.style[property]=property==='display'?'none':'hidden';row=(await f.copy()).panel.rows[0];
  assert.equal(row.markerPresent,true);assert.equal(row.markerVisible,false);assert.equal(row.actual,'hidden');assert.equal(row.matches,false);
  delete node.style[property];
 }
 assert.equal((await f.copy()).panel.rows[0].actual,'green');
});

test('Codex diagnostics calculate expected markers from the displayed native snapshot, never a saved stale reply',async()=>{
 const thread='00000001-abcd-4000-8000-123456789abc',now=Date.now();
 const state={bookmarks:[{id:'codex:'+thread,kind:'codex',replyState:{author:'assistant',phase:'complete'}}]};
 const browser={runtime:{getManifest:()=>({version:'0.4.15'})},storage:{local:{get:async()=>({})}},tabs:{query:async()=>[]}};
 for(const [phase,expected] of [['generating','none'],['awaiting_permission','green'],['unknown','unknown']]){
  const snapshot={connected:true,observedAt:now,capabilities:{approval:true,completion:true},threads:[{threadId:thread,author:'assistant',phase}]};
  const r=await D.collect({browser,repository:{dispatch:async()=>({state})},codexStatus:{read:async()=>snapshot},model:M,now:()=>now});
  assert.equal(r.bookmarks[0].saved.phase,'complete');assert.equal(r.bookmarks[0].expected,expected);
 }
 const r=await D.collect({browser,repository:{dispatch:async()=>({state})},codexStatus:{read:async()=>null},model:M,now:()=>now});
 assert.equal(r.bookmarks[0].expected,'unknown');assert.equal(r.codex.status,'timeout-or-unavailable');
 const stale=await D.collect({browser,repository:{dispatch:async()=>({state})},codexStatus:{read:async()=>({
  connected:true,observedAt:now-16001,capabilities:{completion:true},threads:[{threadId:thread,author:'assistant',phase:'complete'}]})},model:M,now:()=>now});
 assert.equal(stale.bookmarks[0].expected,'unknown');assert.equal(stale.codex.connected,true);assert.equal(stale.codex.stale,true);
 assert.equal(stale.codex.observedAt,now-16001);assert.equal(stale.codex.sampledAt,now);assert.equal(stale.codex.ageMs,16001);
});

test('size trimming preserves current target state and recent history before other tabs and counts omitted panel rows',()=>{
 const history=Array.from({length:16},(_,i)=>({at:i,stage:'awaiting_permission',reason:'0.4.15:permission-controls',phase:'awaiting_permission',revision:i}));
 const report={schema:2,type:'marker-state',targetId:id,tabs:Array.from({length:32},(_,i)=>({id:M.normalizeURL(chat(i+1)).id,collection:{history:structuredClone(history)}})),
  bookmarks:[],panel:{rows:Array.from({length:200},(_,i)=>({id:M.normalizeURL(chat(i+1)).id,expected:'green',displayed:{author:'assistant',phase:'awaiting_permission'},
   row:'not-rendered',markerPresent:null,markerVisible:null,actual:'unknown',matches:null})),omittedRows:0},omittedTabs:0};
 for(const stage of ['beforeOpeningSettings','beforeCollection'])report.panel[stage]={sampledAt:1,rows:structuredClone(report.panel.rows.slice(0,8)),omittedRows:192};
 report.panel.history=Array.from({length:80},(_,i)=>({id:M.normalizeURL(chat(i%8+1)).id,at:i,marker:'green',phase:'awaiting_permission',instance:'synthetic-execution',activityRevision:i}));
 report.refreshIncident={details:[{id,result:'failed',reason:'no-data'}],omittedDetails:0,
  expectedSkips:Array.from({length:20},(_,i)=>({id:'dots:'+i,reason:'manual-only'})),omittedExpectedSkips:0};
 const health={documentId:'fixture-document',routeEpoch:3,currentValid:false,lastValidReadAt:100,failureSince:200,lastFailureReason:'no-data'};
 report.tabs[0].collection.health=health;report.tabs[0].health=health;
 const navigation={id,tabId:1,at:123,action:'reload-requested',reason:'receiver-reload-requested',guard:{active:false,windowFocused:false,decision:'background'}};
 report.automaticRefresh={opened:{lastNavigation:navigation,items:Array.from({length:16},(_,i)=>({...navigation,id:M.normalizeURL(chat(i+1)).id})),omittedItems:0}};
 D.fit(report);assert.ok(JSON.stringify(report,null,2).length<=D.MARKER_MAX_LENGTH);
 assert.equal(report.refreshIncident.omittedExpectedSkips,20);
 assert.equal(report.refreshIncident.details[0].reason,'no-data');
 assert.equal(report.tabs[0].id,id);assert.deepEqual(report.tabs[0].collection.history,history);
 const copied=JSON.parse(JSON.stringify(D.fromBackground(report,{panelVersion:'0.4.19',manifestVersion:'0.4.19'})));
 assert.deepEqual(copied.tabs[0].collection.health,health);assert.deepEqual(copied.tabs[0].health,health);
 assert.deepEqual(copied.automaticRefresh.opened.lastNavigation,navigation);
 assert.equal(copied.automaticRefresh.opened.items[0].id,id);
 assert.ok(report.panel.omittedRows>0);assert.equal(report.panel.rows.length+report.panel.omittedRows,200);
 for(const stage of ['beforeOpeningSettings','beforeCollection'])assert.equal(report.panel[stage].rows[0].id,id);
});
test('transport failure is distinct from absent permission and recorded without arbitrary error text',async()=>{
 const f=await setup(),send=f.chrome.runtime.sendMessage;
 f.chrome.runtime.sendMessage=message=>message.action==='reply-observe'?new Promise(()=>{}):send(message);
 const card=f.node('section',{},'',f.turn.content);f.node('button',{},'允许一次',card);f.node('button',{},'拒绝',card);
 await f.mutate();await f.advance(1001);
 const r=await f.copy();assert.equal(r.tabs[0].collection.decision.status,'timeout');
 assert.equal(r.tabs[0].evidence.permission.state,'present');assert.equal(r.tabs[0].domVsSaved,'different');
});
test('model decision receipts distinguish ancestry and revision rejection without changing saved state',async()=>{
 const f=await setup(),old=structuredClone(f.bookmark(1).replyState);
 const envelope=f.calls.findLast(call=>call.action==='reply-observe');
 for(const [change,reason] of [[{baseRevision:0,phase:'awaiting_permission'},'stale-revision'],
 [{userMessageId:'other-user',userMessageIds:['other-user'],messageId:'other-answer'},'missing-user-ancestry']]){
  const result=await f.chrome.runtime.sendMessage({channel:'session-bookmarks-reply',action:'reply-observe',id,documentId:envelope.documentId,routeEpoch:envelope.routeEpoch,
   observation:{...old,baseRevision:old.revision,userMessageIds:[old.userMessageId],observedAt:f.now(),
    evidence:{...envelope.observation.evidence,sequence:old.marker.sequence+1,basis:old.marker},...change}});
  assert.equal(result.accepted,false);assert.equal(result.reason,reason);assert.deepEqual(f.bookmark(1).replyState,old);
 }
});
test('current conversation is kept before both caps; legacy, Dots and Codex remain explicit and bounded',async()=>{
 const target=M.normalizeURL(chat(240)).id;
 const state={bookmarks:Array.from({length:240},(_,i)=>({id:M.normalizeURL(chat(i+1)).id,kind:'chatgpt'}))};
 const browser={runtime:{getManifest:()=>({version:'0.4.15'})},storage:{local:{get:async()=>({})}},tabs:{
  query:async()=>Array.from({length:40},(_,i)=>({id:i+1,url:chat(201+i),active:i===39,windowId:1})),
  get:async n=>({url:chat(200+n)}),sendMessage:async n=>({schema:1,status:'ok',id:M.normalizeURL(chat(200+n)).id,version:'0.4.14',
   tail:{author:'assistant',phase:'complete',messageId:'a',userMessageId:'u',text:'PRIVATE'}})
 }};
 const r=await D.collect({browser,repository:{dispatch:async()=>({state})},codexStatus:{},model:M,targetId:target});
 assert.equal(r.bookmarks[0].id,target);assert.equal(r.tabs[0].id,target);
 assert.equal(r.tabs[0].protocol,'legacy');assert.equal(r.tabs[0].evidence,null);
 assert.ok(r.omittedTabs>=8);assert.equal(r.tabs.length+r.omittedTabs,40);
 assert.ok(JSON.stringify(r,null,2).length<=D.MARKER_MAX_LENGTH);assert.doesNotMatch(JSON.stringify(r),/PRIVATE/);
 assert.equal(D.marker({author:'assistant',phase:'awaiting_permission'},'dots'),'not-applicable');
});
test('runtime marker version consistency includes the disk manifest version',()=>{
 for(const [manifestVersion,expected] of [['0.4.17','matched'],['0.4.18','mixed']]){
  const report=D.fromBackground({schema:2,type:'marker-state',versions:{background:'0.4.17'},tabs:[]},
   {panelVersion:'0.4.17',manifestVersion});
  assert.equal(report.versions.consistency,expected);
 }
});

test('white-list sanitization caps history and report size, excluding body and arbitrary reason strings',()=>{
 const f={documentElement:{getAttribute:()=>null},hidden:false};
 const r=D.readPage(f,{messages:()=>[],reply:()=>null},id,'0.4.15',{route:id,history:Array.from({length:100},()=>({at:1,stage:'PRIVATE',reason:'PRIVATE',text:'PRIVATE'})),decision:{status:'rejected',reason:'PRIVATE',stack:'PRIVATE'}});
 assert.equal(r.collection.history.length,16);assert.equal(r.collection.decision.reason,null);assert.doesNotMatch(JSON.stringify(r),/PRIVATE/);
 const huge={tabs:Array.from({length:32},()=>({collection:{history:Array.from({length:16},()=>r.collection)}})),bookmarks:[],omittedTabs:0};
 D.fit(huge);assert.ok(JSON.stringify(huge,null,2).length<=D.MARKER_MAX_LENGTH);assert.ok(huge.omittedForSize>0);
});
