'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const M = require('../model.js');
const {uuid, chat} = require('./chatgpt-fixture.cjs');
const url = chat(59), route = '/c/' + uuid(59), id = 'chatgpt:' + uuid(59);
const reply = n => ({author:'assistant', phase:'complete', messageId:'work-'+uuid(n)+'-assistant', userMessageId:'work-'+uuid(n)+'-user'});
const turn = (n, phase = 'complete', assistant = true) => `<div data-turn-key="${uuid(n)}"><div data-talvt-turn-state="${phase}"><section><h4>You said:</h4><div class="w-full" data-content-search-unit-key="fixture:user">Question ${n}</div></section>${assistant?`<section><h4 data-conversation-role="assistant">ChatGPT said:</h4><div>Answer ${n}</div></section>`:''}</div></div>`;
const stop = '<button type="button" aria-label="停止" data-testid="stop-button">Stop</button>';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let documents = 0;
let historyReads = 0;
const historyPath = '/backend-api/conversations/'+uuid(59)+'?num_turns=10';
const closed = process.env.WORKBENCH_CLOSED_SUCCESSOR === '1';
const departed = closed || process.env.WORKBENCH_DEPARTED_SUCCESSOR === '1';
const userCompletion = process.env.WORKBENCH_USER_COMPLETION === '1';
const activityGap = process.env.WORKBENCH_ACTIVITY_GAP === '1';
function serve(req,res) {
  if (req.url === historyPath) {
    const complete = ++historyReads > 1, successor = departed || process.env.WORKBENCH_REPLACED_SUCCESSOR === '1' ||
      process.env.WORKBENCH_SAME_DOCUMENT_SUCCESSOR === '1';
    const turnId = uuid(successor&&!userCompletion?11:10), answer = uuid(successor&&!userCompletion?1011:1010), exchange = uuid(20);
    res.writeHead(200,{'content-type':'application/json','cache-control':'no-store'});
    res.end(JSON.stringify({conversation_id:uuid(59),current_node:answer,page_info:{end_cursor:answer,has_next_page:false},messages:[
      ...(successor?[{id:uuid(departed?9:10),author:{role:'user'},metadata:{turn_exchange_id:uuid(12)}}]:[]),
      ...(activityGap?[{id:uuid(12),author:{role:'user'},metadata:{turn_exchange_id:uuid(22)}}]:[]),
      {id:turnId,author:{role:'user'},create_time:Date.now()/1000-3,metadata:{turn_exchange_id:exchange}},
      {id:answer,author:{role:'assistant'},status:complete?'finished_successfully':'in_progress',end_turn:complete,recipient:'all',channel:'final',
        content:{content_type:'text',parts:['Synthetic answer']},metadata:{parent_id:turnId,turn_exchange_id:exchange}}
    ]}));
    return true;
  }
  if (req.url !== route) return false;
  documents++;
  const initialTurn = process.env.WORKBENCH_SAME_DOCUMENT_SUCCESSOR === '1' ? 11 : 10;
  res.writeHead(200, {'content-type':'text/html;charset=utf-8','cache-control':'no-store'});
  res.end(`<!doctype html><div data-app-shell-active-page="true"><main data-app-shell-main-surface="browser">
    <div data-thread-frame-scrollbar style="max-height:240px;overflow:auto"><div data-chatgpt-conversation-selection-target="${uuid(59)}">${documents===1?turn(initialTurn,'complete',!userCompletion):departed?turn(9,'in_progress')+turn(userCompletion?10:11):userCompletion?turn(10):''}</div><div data-thread-scroll-footer></div></div>
    <div data-map-composer-conversation="${uuid(59)}"><form><textarea id="prompt-textarea"></textarea></form></div></main></div>`);
  return true;
}
async function run({send,runtime,until,worker,target,origin,output,version,extensionRoot}) {
  const baseline = process.env.WORKBENCH_REPLACED_BASELINE === '1';
  const successor = process.env.WORKBENCH_REPLACED_SUCCESSOR === '1';
  const withHistory = successor || process.env.WORKBENCH_REPLACED_HISTORY === '1';
  const upgradeTo = process.env.WORKBENCH_REPLACED_UPGRADE_TO;
  const startingVersion = await worker('chrome.runtime.getManifest().version');
  if (baseline || upgradeTo) assert.equal(startingVersion,'0.4.58');
  const state = M.addBookmark(M.emptyState(), {url,title:'Document replacement'});
  state.bookmarks[0].replyState = {...reply(10), revision:59, observedAt:Date.now()-30000};
  if(userCompletion)Object.assign(state.bookmarks[0].replyState,{author:'user',messageId:reply(10).userMessageId,revision:49});
  await worker('chrome.storage.local.set({sessionBookmarks:'+JSON.stringify(state)+',sessionBookmarksOnboarding:{version:1,status:"existing",step:0,hint:"off"}})');
  async function attach(address) {
    const target = await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url===address),Boolean,address);
    return runtime((await send('Target.attachToTarget',{targetId:target.targetId,flatten:true})).sessionId);
  }
  const panelTab = await worker('chrome.tabs.create({active:true,url:'+JSON.stringify(origin+'/panel.html')+'})');
  let panel = await attach(origin+'/panel.html');
  const tab = await worker('chrome.tabs.create({active:true,url:'+JSON.stringify(url)+'})'), page = await attach(url);
  const read = () => worker("repository.dispatch('load').then(s=>s.state.bookmarks[0])");
  const health = () => worker('chrome.tabs.sendMessage('+tab.id+', {channel:"session-bookmarks-refresh",action:"health"}).catch(()=>null)');
  const marker = () => panel(`(()=>{const m=document.querySelector('[data-bookmark-id="${id}"] .reply-marker');return m?{text:m.textContent,color:getComputedStyle(m).color}:null})()`);
  const red = m => m?.text==='!' && m.color==='rgb(201, 44, 44)';
  if(userCompletion) {
    const old=await until(health,h=>h?.currentValid && h.storedRevision===49 && h.replyState.author==='user','saved user mounted');
    assert.equal(await marker(),null);
    await page('document.querySelector("form").insertAdjacentHTML("beforeend",'+JSON.stringify(stop)+')');
    const running=await until(read,b=>b.activity?.phase==='running','unbound generation after the saved user');
    assert.equal(running.activity.messageId,undefined);
    assert.equal(running.activity.source.documentId,old.documentId);
    await worker('chrome.tabs.update('+panelTab.id+',{active:true})');
    let currentTab=tab, current=page;
    if(departed) {
      await worker(`chrome.tabs.remove(${tab.id}).then(()=>closedWatch.tabRemoved(${tab.id}))`);
      if(closed) {
        await worker(`(async()=>{const key=BookmarkClosedWatch.KEY,state=(await chrome.storage.local.get(key))[key];
          state.jobs=[];state.conflicts=[{id:${JSON.stringify(id)},revision:49,activityRevision:${running.activity.revision},
            activityInstance:${JSON.stringify(running.activity.instance)},at:Date.now()-10000,successorRecovery:true}];
          await chrome.storage.local.set({[key]:state});
          globalThis.reloadMonitor=async()=>{Object.assign(closedWatch,BookmarkClosedWatch.createService({browser:chrome,repository:activeRepository}));await closedWatch.recover();};
          await reloadMonitor();})()`);
        const resumed=await worker('chrome.storage.local.get(BookmarkClosedWatch.KEY).then(s=>s[BookmarkClosedWatch.KEY])');
        assert.equal(resumed.conflicts.length,0);assert.equal(resumed.jobs.length,1);
        assert.ok(resumed.jobs[0].dueAt>Date.now());
        await worker(`(async()=>{const key=BookmarkClosedWatch.KEY,state=(await chrome.storage.local.get(key))[key];
          state.jobs[0].dueAt=Date.now()-1;await chrome.storage.local.set({[key]:state});await reloadMonitor();void closedWatch.tick();})()`);
        currentTab=await until(()=>worker(`chrome.tabs.query({}).then(t=>t.find(t=>t.url?.startsWith(${JSON.stringify(url+'#workbench-refresh-closed-')})))`),Boolean,'hidden collector navigates');
      }else currentTab=await worker('chrome.tabs.create({active:false,url:'+JSON.stringify(url)+'})');
      current=await attach(currentTab.url || url);
      assert.notEqual(currentTab.id,tab.id);assert.equal(currentTab.active,false);
    }else await worker('chrome.tabs.reload('+tab.id+')');
    const diagnostics=()=>worker('chrome.tabs.sendMessage('+currentTab.id+',{channel:"session-bookmarks-diagnostics",action:"read"}).catch(()=>null)');
    await until(diagnostics,d=>d?.collection.replacementCheck?.status==='no-fresh-history','automatic completion waits for fresh history');
    assert.deepEqual((await read()).activity,running.activity);
    const fetchHistory=()=>current('fetch('+JSON.stringify(historyPath)+').then(r=>r.json()).then(()=>true)');
    await fetchHistory();
    await until(diagnostics,d=>d?.collection.replacementCheck?.status==='history-mismatch','nonterminal history blocks completion');
    assert.equal(await marker(),null);assert.equal((await read()).replyState.author,'user');
    const started=Date.now();await fetchHistory();
    await until(marker,red,'red without a bookmark click',10000);
    const elapsedMs=Date.now()-started, restored=await read();
    assert.equal(restored.activity,undefined);assert.equal(restored.replyState.revision,50);
    assert.equal(restored.replyState.messageId,reply(10).messageId);
    assert.equal(documents,2);assert.equal(historyReads,2);
    const chatTabs=()=>worker('chrome.tabs.query({url:"https://chatgpt.com/*"}).then(t=>t.map(v=>v.id))');
    if(closed) {
      await until(chatTabs,t=>t.length===0,'completed collector closes');
      const monitor=await until(()=>worker('chrome.storage.local.get(BookmarkClosedWatch.KEY).then(s=>s[BookmarkClosedWatch.KEY])'),
        s=>!s.leases.length&&!s.jobs.length,'monitor settles');
      assert.equal(monitor.history.at(-1).reason,'assistant-complete');assert.equal(monitor.history.at(-1).verified,true);
      assert.ok(red(await marker()));
    }else {
      assert.deepEqual(await chatTabs(),[currentTab.id]);
      await until(()=>worker('chrome.tabs.sendMessage('+currentTab.id+',{channel:"session-bookmarks-refresh",action:"health"})'),
        h=>h.currentValid&&h.confirmationBasis==='history','completed reply is acknowledged');
      assert.equal(await current('document.hidden'),true);
    }
    assert.equal(await worker('chrome.tabs.get('+panelTab.id+').then(t=>t.active)'),true);
    const report={passed:true,installed:startingVersion,browser:version.product,userCompletion:true,departed,closed,documents,historyReads,elapsedMs};
    await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));return report;
  }
  if (process.env.WORKBENCH_SAME_DOCUMENT_SUCCESSOR === '1') {
    const transcript = 'document.querySelector("[data-chatgpt-conversation-selection-target]")';
    const fetchHistory = () => page('fetch('+JSON.stringify(historyPath)+').then(response=>response.json()).then(()=>true)');
    const diagnostics = () => worker('chrome.tabs.sendMessage('+tab.id+', {channel:"session-bookmarks-diagnostics",action:"read"})');
    await until(health,h=>h?.lastFailureReason==='unproven-history-tail','virtualized tail seen without ancestry');
    await page(transcript+'.innerHTML='+JSON.stringify(turn(10)));
    const old = await until(health,h=>h?.currentValid && h.replyState?.messageId===reply(10).messageId,'older saved reply mounts');
    await until(marker,red,'initial red marker');
    const browserId = await worker('chrome.scripting.executeScript({target:{tabId:'+tab.id+'},func:()=>location.href}).then(frames=>frames[0].documentId)');
    const activity = {schema:1,phase:'unresolved',instance:'same-document-execution',messageId:reply(activityGap?12:10).messageId,
      revision:2,generation:1,approval:0,baseReplyRevision:59,
      source:{tabId:tab.id,documentId:old.documentId,browserDocumentId:browserId,routeEpoch:old.routeEpoch,sequence:5}};
    await worker(`(async()=>{const {sessionBookmarks}=await chrome.storage.local.get('sessionBookmarks');
      sessionBookmarks.bookmarks[0].activity=${JSON.stringify(activity)};await chrome.storage.local.set({sessionBookmarks});})()`);
    await until(marker,v=>v===null,'previous activity masks red');
    await fetchHistory();
    await until(()=>page(`globalThis.__workbenchExecutionSnapshot?.readLatest("${id}")?.messages.at(-1)?.inProgress`),Boolean,'nonterminal history observed');
    await page(transcript+'.innerHTML='+JSON.stringify(turn(11)));
    await until(diagnostics,d=>d?.collection.snapshotReason==='known-user-replay' &&
      d.collection.replacementCheck?.status==='history-mismatch','replay is withheld before terminal history');
    assert.equal(await marker(),null);
    await fetchHistory();
    await until(marker,red,'red from a passive, ordered successor',10000);
    const saved=await read();
    assert.equal(saved.replyState.messageId,reply(11).messageId);
    assert.equal(saved.replyState.revision,60);
    assert.equal(saved.activity,undefined);
    if(activityGap)assert.ok(saved.replyState.retiredMessageIds.includes(reply(12).messageId));
    await until(health,h=>h?.currentValid && h.documentId===old.documentId,'confirmation remains in the original document');
    assert.equal(documents,1);
    assert.equal(historyReads,2);
    const report={passed:true,installed:startingVersion,browser:version.product,documents,historyReads,sameDocument:true,activityGap};
    await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));
    console.log(JSON.stringify(report));
    return report;
  }
  const old = await until(health,h=>h?.currentValid && h.storedRevision===59,'original collector');
  await until(marker,red,'initial red marker');
  if (departed) {
    const browserDocumentId = await worker('chrome.scripting.executeScript({target:{tabId:'+tab.id+'},func:()=>location.href}).then(frames=>frames[0].documentId)');
    await worker(`chrome.tabs.remove(${tab.id}).then(()=>closedWatch.tabRemoved(${tab.id}))`);
    const activity = {schema:1,phase:'unresolved',instance:'departed-execution',messageId:reply(activityGap?12:10).messageId,
      revision:2,generation:1,approval:0,baseReplyRevision:59,
      source:{tabId:tab.id,documentId:old.documentId,browserDocumentId,routeEpoch:old.routeEpoch,sequence:5}};
    await worker(`(async()=>{const {sessionBookmarks}=await chrome.storage.local.get('sessionBookmarks');
      sessionBookmarks.bookmarks[0].activity=${JSON.stringify(activity)};await chrome.storage.local.set({sessionBookmarks});})()`);
    await until(marker,m=>m===null,'old activity masks the red marker');
    let reopened;
    if (closed) {
      const monitor = () => worker('(async()=>{const key=BookmarkClosedWatch.KEY;return (await chrome.storage.local.get(key))[key]})()');
      await worker(`(async()=>{const key=BookmarkClosedWatch.KEY, state=(await chrome.storage.local.get(key))[key];
        state.jobs=[];state.conflicts=[{id:${JSON.stringify(id)},revision:59,activityRevision:2,activityInstance:'departed-execution',at:Date.now()-10000,
          ...( ${activityGap} ? {successorRecovery:true,userCompletionRecovery:true} : {})}];
        await chrome.storage.local.set({[key]:state});
        globalThis.reloadMonitor=async()=>{Object.assign(closedWatch,BookmarkClosedWatch.createService({browser:chrome,repository:activeRepository}));await closedWatch.recover();};
        await reloadMonitor();})()`);
      const resumed=await monitor();
      assert.equal(resumed.conflicts.length,0);
      assert.equal(resumed.jobs.length,1);
      assert.ok(resumed.jobs[0].dueAt>Date.now());
      assert.equal(await marker(),null);
      await worker(`(async()=>{const key=BookmarkClosedWatch.KEY,state=(await chrome.storage.local.get(key))[key];
        state.jobs[0].dueAt=Date.now()-1;await chrome.storage.local.set({[key]:state});await reloadMonitor();void closedWatch.tick();})()`);
      reopened=await until(()=>worker(`chrome.tabs.query({}).then(t=>t.find(t=>t.url?.startsWith(${JSON.stringify(url+'#workbench-refresh-closed-')})))`),Boolean,'hidden collector navigates');
      assert.equal(reopened.active,false);
    } else reopened=await worker('chrome.tabs.create({active:true,url:'+JSON.stringify(url)+'})');
    const current = await attach(reopened.url || url);
    assert.notEqual(reopened.id,tab.id);
    const diag = () => worker('chrome.tabs.sendMessage('+reopened.id+', {channel:"session-bookmarks-diagnostics",action:"read"}).catch(()=>null)');
    const fetchHistory = () => current('fetch('+JSON.stringify(historyPath)+').then(r=>r.json()).then(()=>true)');
    await until(diag,d=>d?.collection.replacementCheck?.status==='no-fresh-history','completed DOM waits for a fresh history read');
    await fetchHistory();
    await until(diag,d=>d?.collection.replacementCheck?.status==='history-mismatch','unfinished history holds the red marker');
    assert.equal(await marker(),null);
    assert.equal(await current('document.querySelectorAll(\'[data-talvt-turn-state="in_progress"]\').length'),1);
    const started=Date.now();
    await fetchHistory();
    await until(marker,red,'reopened chat recovers the red marker');
    const elapsedMs=Date.now()-started, saved=await read();
    assert.equal(saved.replyState.messageId,reply(11).messageId);
    assert.equal(saved.replyState.revision,60);
    assert.equal(saved.activity,undefined);
    if(activityGap)assert.ok(saved.replyState.retiredMessageIds.includes(reply(12).messageId));
    assert.equal(documents,2);
    assert.equal(historyReads,2);
    const chatTabs=()=>worker('chrome.tabs.query({url:"https://chatgpt.com/*"}).then(t=>t.map(v=>v.id))');
    if (closed) {
      await until(chatTabs,t=>t.length===0,'verified collector closes');
      const monitor=await until(()=>worker(`chrome.storage.local.get(BookmarkClosedWatch.KEY).then(s=>s[BookmarkClosedWatch.KEY])`),
        s=>!s.leases.length&&!s.jobs.length,'closed check settles');
      assert.equal(monitor.history.at(-1).reason,'assistant-complete');
      assert.equal(monitor.history.at(-1).verified,true);
      assert.equal(await worker(`chrome.tabs.get(${panelTab.id}).then(t=>t.active)`),true);
      assert.ok(red(await marker()));
    } else assert.deepEqual(await chatTabs(),[reopened.id]);
    const report={passed:true,installed:startingVersion,browser:version.product,departed,closed,documents,historyReads,elapsedMs,activityGap};
    await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));
    console.log(JSON.stringify(report));
    return report;
  }
  await page('document.querySelector("form").insertAdjacentHTML("beforeend",'+JSON.stringify(stop)+')');
  const running = await until(read,b=>b.activity?.phase==='running','unbound run on original page');
  assert.equal(running.activity.messageId,undefined);
  assert.equal(running.activity.source.documentId,old.documentId);
  assert.equal(running.replyState.revision,59);
  await until(marker,v=>v===null,'original marker clears');
  await worker('chrome.tabs.update('+panelTab.id+',{active:true})');
  await until(()=>page('document.hidden'),Boolean,'original hidden');
  await worker('chrome.tabs.reload('+tab.id+')');
  let current = await until(health,h=>h?.documentId && h.documentId!==old.documentId && h.storedRevision===59,'replacement collector');
  const pending = successor ? {...running.activity,phase:'unresolved',revision:running.activity.revision+1,messageId:reply(activityGap?12:10).messageId} : running.activity;
  if(successor)await worker(`(async()=>{const {sessionBookmarks}=await chrome.storage.local.get('sessionBookmarks');
    sessionBookmarks.bookmarks[0].activity=${JSON.stringify(pending)};await chrome.storage.local.set({sessionBookmarks});})()`);
  const browserId = await worker('chrome.scripting.executeScript({target:{tabId:'+tab.id+'},func:()=>location.href}).then(r=>r[0].documentId)');
  assert.notEqual(browserId,running.activity.source.browserDocumentId);
  assert.deepEqual((await read()).activity,pending);
  await worker('chrome.scripting.executeScript({target:{tabId:'+tab.id+'},func:()=>{const original=setTimeout;globalThis.setTimeout=(f,ms,...args)=>original(f,document.hidden?Math.max(60000,ms||0):ms,...args);}})');
  const transcript = 'document.querySelector("[data-chatgpt-conversation-selection-target]")';
  const fetchHistory = () => page('fetch('+JSON.stringify(historyPath)+').then(r=>r.json()).then(()=>true)');
  if (withHistory) {
    await fetchHistory();
    await until(()=>page(`globalThis.__workbenchExecutionSnapshot?.readLatest("${id}")?.messages.at(-1)?.inProgress`),Boolean,'in-progress response captured');
  }
  let started = Date.now();
  const completedTurn = successor?11:10;
  await page(transcript+'.innerHTML='+JSON.stringify(turn(completedTurn)));
  if (withHistory) {
    const diagnostics=()=>worker('chrome.tabs.sendMessage('+tab.id+', {channel:"session-bookmarks-diagnostics",action:"read"})');
    await until(diagnostics,d=>d.collection.replacementCheck?.status==='history-mismatch','completed DOM held while latest execution is running');
    assert.equal(await marker(),null);
    assert.deepEqual((await read()).activity,pending);
    started=Date.now();await fetchHistory();
  }
  let elapsed;
  if (baseline || upgradeTo) {
    await until(health,h=>h?.replyState?.messageId===reply(10).messageId,'completed history acknowledged');
    await sleep(1800);
    assert.deepEqual((await read()).activity,running.activity);
    assert.equal((await read()).replyState.phase,'complete');
    assert.equal(await marker(),null);
  }
  if (upgradeTo) {
    assert.equal(extensionRoot,path.join(output,'upgrade-extension'));
    await worker('chrome.tabs.create({url:"about:blank",active:true})');
    await worker('chrome.tabs.remove('+panelTab.id+')');
    await fs.cp(upgradeTo,extensionRoot,{recursive:true});
    started=Date.now();
    await worker('setTimeout(()=>chrome.runtime.reload(),100);true');
    const replacement=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.type==='service_worker'&&
      t.url===target.url&&t.targetId!==target.targetId),Boolean,'upgraded service worker');
    worker=runtime((await send('Target.attachToTarget',{targetId:replacement.targetId,flatten:true})).sessionId);
    await until(()=>worker('typeof receivers!=="undefined"'),Boolean,'upgraded services');
    await worker('chrome.tabs.create({active:true,url:'+JSON.stringify(origin+'/panel.html')+'})');
    panel=await attach(origin+'/panel.html');
    const previous=current.documentId;
    current=await until(health,h=>h?.version==='0.4.59' && h.documentId!==previous,'collector upgrade in the existing document');
    assert.equal(await worker('chrome.scripting.executeScript({target:{tabId:'+tab.id+'},func:()=>location.href}).then(r=>r[0].documentId)'),browserId);
  }
  if (!baseline) {
    await until(marker,red,'background red marker',10000);
    elapsed=Date.now()-started;
    const restored=await until(read,b=>!b.activity && b.replyState.revision===60,'durable recovery');
    assert.equal(restored.replyState.messageId,reply(completedTurn).messageId);
    await until(health,h=>h?.currentValid && h.confirmationBasis==='history' && h.documentId===current.documentId,'replacement confirmation');
    const nextTurn=completedTurn+(activityGap?2:1);
    await page(transcript+'.insertAdjacentHTML("beforeend",'+JSON.stringify(turn(nextTurn,'in_progress'))+');document.querySelector("form").insertAdjacentHTML("beforeend",'+JSON.stringify(stop)+')');
    await until(marker,m=>m===null,'next background run clears the marker');
    await until(read,b=>b.activity?.phase==='running'&&b.activity.messageId===reply(nextTurn).messageId,'next activity bound');
    await page('document.querySelector("[data-testid=stop-button]").remove();'+transcript+'.lastElementChild.firstElementChild.setAttribute("data-talvt-turn-state","complete")');
    await until(marker,red,'next background completion');
  }
  assert.equal(await page('document.hidden'),true);
  assert.equal(documents,2);
  assert.deepEqual(await worker('chrome.tabs.query({url:"https://chatgpt.com/*"}).then(t=>t.map(v=>v.id))'),[tab.id]);
  assert.equal(historyReads,withHistory?2:0);
  const installed=await worker('chrome.runtime.getManifest().version');
  const report={passed:true,baseline,successor,startingVersion,installed,browser:version.product,hidden:true,documents,historyReads,elapsedMs:elapsed,activityGap};
  await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify(report));
  return report;
}
module.exports={serve,run};
