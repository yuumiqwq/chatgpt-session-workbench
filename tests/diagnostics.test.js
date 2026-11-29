'use strict';
const CURRENT_VERSION = require('../manifest.json').version;
const test = require('node:test');
const assert = require('node:assert/strict');
const Diagnostics = require('../diagnostics.js');
const M = require('../model.js');
const { contentFixture, chat } = require('./chatgpt-fixture.cjs');
const { flush } = require('./dom-fixture.cjs');
const id = M.normalizeURL(chat(1)).id;
const nativeId = '11111111-2222-3333-4444-555555555555';
const state = () => M.addBookmark(M.emptyState(), { url: chat(1), title: 'PRIVATE-TITLE' });

test('automatic diagnostics preserve why an owned collector was retained',async()=>{
 const reasons=['tab-activated','tab-active','trusted-user-takeover','tab-moved','window-takeover','host-changed'];
 const browser={runtime:{getManifest:()=>({version:CURRENT_VERSION})},tabs:{query:async()=>[]},storage:{local:{get:async()=>({
  sessionBookmarksClosedWatch:{history:reasons.map((reason,i)=>({id,tabId:100,at:i+1,reason,private:'PRIVATE'}))}
 })}}};
 const report=await Diagnostics.collect({browser,repository:{dispatch:async()=>({state:state()})},model:M,targetId:id});
 assert.deepEqual(report.automaticRefresh.closed.history.map(e=>e.reason),reasons);
 assert.doesNotMatch(JSON.stringify(report),/PRIVATE/);
});

test('diagnostic button copies current marker evidence and actual rendering with the old incident as timed auxiliary data', async () => {
  const f = await contentFixture({ initial: { sessionBookmarks: state(), sessionBookmarksOpenRefresh:{schema:2,startedAt:10,finishedAt:12,
    items:[{id,tabId:1,at:12,action:'rescan',reason:'rescanned',result:'refreshed'}],
    lastNavigation:{id,tabId:1,at:3,action:'reload-requested',reason:'unverified-reload-requested',private:'PRIVATE',
      guard:{at:3,active:false,windowFocused:false,windowId:1,decision:'background',private:'PRIVATE'}}},sessionBookmarksRefresh: {
    schema:1,status:'complete',startedAt:1,completedAt:2,details:[{id,kind:'chatgpt',result:'skipped',reason:'no-data'}]
  } }, beforeStart(g) {
    g.standard(1, { text: 'PRIVATE-USER' }); g.standard(2, { author: 'assistant', phase: 'complete', text: 'PRIVATE-ANSWER' });
    g.composer('PRIVATE-DRAFT');
  } });
  for(let i=0;i<6;i++)await f.advance(100);
  let reads = 0, copied;
  f.chrome.runtime.getManifest = () => ({ version: CURRENT_VERSION });
  f.chrome.tabs.query = async () => [{ id: 1, url: chat(1), title: 'PRIVATE-TITLE' }];
  const send = f.chrome.tabs.sendMessage;
  f.chrome.tabs.sendMessage = async (tabId, message, options) => {
    if (message.channel !== Diagnostics.CHANNEL) return send(tabId, message, options);
    reads++; assert.equal(tabId, 1); assert.equal(options.frameId, 0);
    let response;
    for (const listener of f.contentReceivers) listener(message, { id: 'test', url: f.chrome.runtime.getURL('background.js') }, v => { response = v; });
    return response;
  };
  const panel = await f.mountPanel({ clipboard: { async writeText(text) { copied = text; } } });
  await panel.getElementById('settings-toggle').click(); await flush();
  assert.equal(reads, 0); assert.equal(copied, undefined);
  await panel.getElementById('copy-diagnostics').click(); await flush();
  assert.equal(reads, 1); const report = JSON.parse(copied);
  assert.equal(report.version, CURRENT_VERSION); assert.equal(report.type, 'marker-state');
  assert.equal(report.refreshIncident.stale,true);assert.equal(report.refreshIncident.eventAt,2);
  assert.equal(report.tabs[0].tail.phase,'complete');assert.equal(report.tabs[0].domVsSaved,'matched');
  assert.equal(report.tabs[0].evidence.permission.state,'absent');
  assert.equal(report.tabs[0].collection.decision.reason,'accepted');
  assert.equal(report.panel.rows[0].actual,'red');assert.equal(report.panel.rows[0].matches,true);
  assert.ok(report.panel.sampledAt);assert.ok(report.tabs[0].sampledAt);
  assert.equal(report.tabs[0].collection.health.currentValid,true);
  assert.ok(report.tabs[0].collection.health.lastValidReadAt>0);
  assert.equal(report.automaticRefresh.opened.items[0].action,'rescan');
  assert.equal(report.automaticRefresh.opened.lastNavigation.at,3);
  assert.equal(report.automaticRefresh.opened.lastNavigation.guard.active,false);
  assert.doesNotMatch(copied, /PRIVATE|cookie|token|stack/i);
  const count = reads; await f.advance(1000); assert.equal(reads, count);
  f.chrome.tabs.sendMessage = async () => { throw Error('Could not establish connection. Receiving end does not exist. PRIVATE'); };
  await panel.getElementById('copy-diagnostics').click(); await flush();
  assert.equal(JSON.parse(copied).tabs[0].status, 'receiver-unavailable'); assert.doesNotMatch(copied, /PRIVATE/);
  assert.equal(JSON.parse(copied).automaticRefresh.opened.lastNavigation.action,'reload-requested');
});

test('content diagnostic accepts only its own background and sanitizes page-controlled metadata', async () => {
  const f = await contentFixture({ initial: { sessionBookmarks: state() }, beforeStart(g) { g.standard(1); } });
  const message = { channel: Diagnostics.CHANNEL, action: 'read' };
  for (const sender of [
    { id: 'other', url: f.chrome.runtime.getURL('background.js') },
    { id: 'test', url: f.chrome.runtime.getURL('panel.html') },
    { id: 'test', url: chat(1), tab: { id: 1 } },
    { id: 'test', url: f.chrome.runtime.getURL('background.js'), tab: { id: 1 } }
  ]) for (const listener of f.contentReceivers) listener(message, sender, () => assert.fail('unauthorized response'));
  f.document.documentElement.setAttribute('data-workbench-reason', 'PRIVATE-BODY');
  f.document.documentElement.setAttribute('data-workbench-result', `${CURRENT_VERSION}:PRIVATE-BODY`);
  let response;
  for (const listener of f.contentReceivers) listener(message, { id: 'test', url: f.chrome.runtime.getURL('background.js') }, r => { response = r; });
  assert.equal(response.reason, null); assert.equal(response.result, null);
  assert.doesNotMatch(JSON.stringify(response), /PRIVATE/);
  assert.equal(await f.chrome.runtime.sendMessage({ channel: 'session-bookmarks', action: 'collect-diagnostics' }), undefined);
});

test('on-demand diagnostics distinguishes matched Stop controls from hidden or offscreen layout without exporting text',async()=>{
  const f=await contentFixture({initial:{sessionBookmarks:state()},beforeStart(g){
    g.context.innerWidth=800;g.context.innerHeight=600;
    g.work(1,{controls:false});const hidden=g.work(2,{phase:'in_progress',controls:false});hidden.outer.hidden=true;
    const c=g.composer('PRIVATE-DRAFT'),wrapper=g.node('div',{},'',c.form);wrapper.style.opacity='0';
    const stop=g.node('button',{'aria-label':'停止','data-private':'PRIVATE'},'PRIVATE',wrapper);
    stop.rect={left:900,top:700,right:936,bottom:736,width:36,height:36};
  }});
  const raw=await f.chrome.tabs.sendMessage(1,{channel:Diagnostics.CHANNEL,action:'read'});
  assert.equal(raw.structure.stops[0].composerOwned,true);assert.equal(raw.structure.stops[0].cssHidden,true);
  assert.equal(raw.structure.stops[0].inViewport,false);assert.equal(raw.structure.stops[0].rendered,false);
  assert.equal(raw.structure.turns.at(-1).recognized,0);assert.equal(raw.structure.turns.at(-1).phase,'in_progress');
  assert.equal(raw.structure.turns.at(-1).cssHidden,true);assert.doesNotMatch(JSON.stringify(raw.structure),/PRIVATE|opacity|class/);
  const report=await Diagnostics.collect({browser:f.chrome,repository:{dispatch:async()=>({state:state()})},model:M,backgroundVersion:CURRENT_VERSION,targetId:id});
  assert.equal(report.tabs[0].structure.stops[0].cssHidden,true);assert.doesNotMatch(JSON.stringify(report),/PRIVATE/);
});

test('bounded collection reports missing handlers, timeouts, route changes and filters native metadata', async () => {
  let reads = 0, nativeReads = 0;
  const saved = M.addBookmark(state(), { url: `codex://threads/${nativeId}`, title: 'PRIVATE-CODEX' });
  const browser = { runtime: { getManifest: () => ({ version: CURRENT_VERSION }) }, tabs: {
    query: async () => [1, 2, 3, 4, 5].map(n => ({ id: n, url: n === 5 ? 'https://example.com/' : chat(n) })),
    get: async n => ({ url: chat(n) }),
    sendMessage: async n => {
      reads++;
      if (n === 1) return undefined;
      if (n === 2) return new Promise(() => {});
      if (n === 3) return { schema: 1, status: 'ok', id: M.normalizeURL(chat(99)).id };
      return { schema: 1, status: 'ok', id: M.normalizeURL(chat(n)).id, version: CURRENT_VERSION,
        tail: { author: 'assistant', phase: 'complete', messageId: 'a1', text: 'PRIVATE-BODY' }, cookies: 'PRIVATE-COOKIE' };
    }
  } };
  const codexStatus = { read: async () => { nativeReads++; return { connected: true, capabilities: { completion: true, approval: false, activeThread: false },
    threads: [{ threadId: nativeId, author: 'assistant', phase: 'complete', content: 'PRIVATE-NATIVE' }, { threadId: 'unrequested', phase: 'complete' }] }; } };
  const report = await Diagnostics.collect({ browser, repository: { dispatch: async () => ({ state: saved }) }, codexStatus, model: M, timeoutMs: 15 });
  assert.equal(reads, 4); assert.equal(nativeReads, 1);
  assert.deepEqual(report.tabs.map(t => t.status), ['receiver-unavailable', 'timeout', 'route-changed', 'ok']);
  assert.equal(report.codex.connected, true); assert.equal(report.codex.capabilities.approval, false);
  assert.equal(report.codex.threads.length, 1); assert.equal(report.codex.threads[0].phase, 'complete');
  assert.doesNotMatch(JSON.stringify(report), /PRIVATE|cookies|content/);
});

test('diagnostics limits tab count to 32 and concurrent requests to four', async () => {
  let active = 0, maximum = 0, total = 0;
  const browser = { runtime: {}, tabs: {
    query: async () => Array.from({ length: 40 }, (_, i) => ({ id: i + 1, url: chat(i + 1) })),
    get: async n => ({ url: chat(n) }), sendMessage: async () => {
      active++; total++; maximum = Math.max(maximum, active);
      await new Promise(resolve => setTimeout(resolve, 2)); active--; return undefined;
    }
  } };
  const report = await Diagnostics.collect({ browser, repository: { dispatch: async () => ({ state: state() }) }, codexStatus: { read() { assert.fail(); } }, model: M });
  assert.equal(total, 32); assert.equal(maximum, 4); assert.equal(report.omittedTabs, 8);
});

test('Dots diagnostics includes non-conversation pages with bounded structural evidence',async()=>{
  const tab={id:9,windowId:8,active:true,url:'https://chatgpt.com/dots/17caa7b5-2d6b-440e-a052-416d37f5fdc3~6abcdfbdaca8819ab40644fe733d8112'};
  const browser={runtime:{getManifest:()=>({version:CURRENT_VERSION})},storage:{local:{get:async()=>({})}},tabs:{query:async()=>[tab],sendMessage:async(id,message)=>{
    assert.equal(id,9);assert.equal(message.action,'read-dots');return {schema:1,version:CURRENT_VERSION,dots:{unread:null,nativeButtonCount:1,privateText:'PRIVATE',
      candidates:[{orbit:true,cycle:true,homeNav:false,textCount:null,ariaCounts:[1],numericLeaves:[1],name:'PRIVATE'}]}};
  }}};
  const report=await Diagnostics.collect({browser,repository:{dispatch:async()=>({state:{bookmarks:[]}})},model:M,windowId:8});
  assert.equal(report.dots[0].reading.candidates[0].ariaCounts[0],1);assert.equal(JSON.stringify(report).includes('PRIVATE'),false);
  const huge={schema:2,tabs:[],bookmarks:[],dots:Array.from({length:8},()=>({reading:{candidates:Array.from({length:16},()=>({padding:'x'.repeat(2000)}))}}))};
  assert.ok(JSON.stringify(Diagnostics.fit(huge),null,2).length<=Diagnostics.MARKER_MAX_LENGTH);
});

test('047 refresh version receipt accepts only the production background on Chat and Dots', async () => {
  for (const route of [chat(1), 'https://chatgpt.com/dots/home']) {
    const f = await contentFixture({ route }); const message = { channel: 'session-bookmarks-refresh', action: 'version' };
    for (const sender of [{ id: 'other', url: f.chrome.runtime.getURL('background.js') }, { id: 'test', url: f.chrome.runtime.getURL('panel.html') }]) {
      for (const listener of f.contentReceivers) listener(message, sender, () => assert.fail());
    }
    let receipt;
    for (const listener of f.contentReceivers) listener(message, { id: 'test', url: f.chrome.runtime.getURL('background.js') }, value => { receipt = value; });
    assert.deepEqual({version:receipt.version,url:receipt.url,safeToReload:receipt.safeToReload}, { version: CURRENT_VERSION, url: route, safeToReload: false });
    assert.equal(typeof receipt.documentId,'string');assert.ok(receipt.documentStartedAt>0);
  }
});

test('058 refresh diagnostics exposes sanitized per-item records without page content or raw errors', () => {
  const value = Diagnostics.refresh({schema:1,status:'complete',startedAt:10,details:[{
    id,kind:'chatgpt',result:'skipped',reason:'state-conflict',createdTabId:100,cleanup:'closed',title:'PRIVATE',url:'PRIVATE',
    observation:{stage:'completed',reason:CURRENT_VERSION+':storage-accepted',result:CURRENT_VERSION+':stale-observation-rejected',text:'PRIVATE'},
    pages:[{reason:'PRIVATE',stack:'PRIVATE'}]
  }]});
  assert.equal(value.details[0].reason,'state-conflict');assert.equal(value.details[0].createdTabId,100);
  assert.equal(value.details[0].observation.result,CURRENT_VERSION+':stale-observation-rejected');
  assert.doesNotMatch(JSON.stringify(value),/PRIVATE|title|stack|url/);
});

for(const mode of ['missing-output','pending','active','foreign-head'])test('diagnostics identifies exact bound completion conflict: '+mode,async()=>{
 const saved=state();saved.bookmarks[0].activity={schema:1,phase:'unresolved',instance:'execution',revision:2,generation:1,approval:0,baseReplyRevision:0,messageId:'a2',source:{tabId:1,browserDocumentId:'b',documentId:'d',routeEpoch:1,sequence:2}};
 const browser={runtime:{},tabs:{query:async()=>[{id:1,url:chat(1)}],get:async()=>({url:chat(1)}),sendMessage:async()=>({schema:1,status:'ok',id,
  collection:{health:{activityProof:{adapter:'composer-form-v1',head:mode==='foreign-head'?'other':'a2',complete:true,currentControl:mode==='active',output:mode!=='missing-output',
   outputEvidence:{anchor:'work-agent',body:true,rendered:true,text:false,bodyText:'PRIVATE'}}}}})}};
 const report=await Diagnostics.collect({browser,repository:{dispatch:async()=>({state:saved})},codexStatus:{},model:M});
 assert.equal(report.tabs[0].completionConflict,mode==='missing-output'?'bound-completion-without-output':mode==='pending'?'bound-completion-pending':null);
 assert.equal(report.tabs[0].collection.health.activityProof.outputEvidence.anchor,'work-agent');assert.doesNotMatch(JSON.stringify(report),/PRIVATE|bodyText/);
});
