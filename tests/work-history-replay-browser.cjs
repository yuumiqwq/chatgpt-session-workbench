'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const M = require('../model.js');
const {uuid} = require('./chatgpt-fixture.cjs');
const oldTurns = [uuid(1),uuid(2)], bound = uuid(3), final = uuid(103), exchange = uuid(203);
const user = 'work-'+bound+'-user', assistant = 'work-'+bound+'-assistant';
const sleep = ms => new Promise(resolve => setTimeout(resolve,ms));
let terminal = false, reads = 0, reloadCompleted = false;

function markup(key, state, indexed = false) {
  return '<div data-turn-key="'+key+'"><div data-talvt-turn-state="'+state+'"><section><h4>You said:</h4>'+
    '<div class="group/user-message" '+(indexed?'data-chatgpt-search-message-ids="'+key+'"':'')+'><div class="w-full" data-content-search-unit-key="turn:0:user">Question '+key+'</div></div></section>'+
    '<section><h4 data-conversation-role="assistant">ChatGPT said:</h4><div>Answer</div></section></div></div>';
}
const historyHTML = oldTurns.map(id=>markup(id,'complete')).join('');
function serve(req,res) {
  const number = [60,61,62,63,64].find(n=>req.url.includes(uuid(n)));
  if (!number) return false;
  const route = uuid(number);
  if (req.url.startsWith('/backend-api/conversations/')) {
    reads++;
    const visibleHistory=number===63?oldTurns.slice(1):oldTurns;
    const messages=visibleHistory.map((id,i)=>({id,author:{role:'user'},metadata:{turn_exchange_id:uuid(210+i)}}));
    messages.push({id:bound,author:{role:'user'},metadata:{turn_exchange_id:exchange}},
      {id:final,author:{role:'assistant'},status:terminal?'finished_successfully':'in_progress',end_turn:terminal,recipient:'all',channel:'final',
        create_time:Date.now()/1000,content:{content_type:'text',parts:['Final answer']},metadata:{turn_exchange_id:exchange,parent_id:bound}});
    res.writeHead(200,{'content-type':'application/json','cache-control':'no-store'});
    res.end(JSON.stringify({conversation_id:route,current_node:final,page_info:{end_cursor:final,has_next_page:false},messages}));
    return true;
  }
  if (!req.url.startsWith('/c/')) return false;
  res.writeHead(200,{'content-type':'text/html;charset=utf-8','cache-control':'no-store'});
  res.end('<!doctype html><div data-app-shell-active-page="true"><main data-app-shell-main-surface="browser">'+
    '<div id="viewport" data-thread-frame-scrollbar style="height:240px;overflow:auto;overflow-anchor:none"><div style="height:1400px"></div>'+
    '<div data-chatgpt-conversation-selection-target="'+route+'">'+historyHTML+(reloadCompleted?markup(bound,'complete',true):'')+'</div><div data-thread-scroll-footer></div></div>'+
    '<div data-map-composer-conversation="'+route+'"><form><textarea id="prompt-textarea"></textarea><button type="submit" aria-label="Send message">Send</button></form></div></main></div>'+
    '<script>window.rail=document.querySelector("[data-chatgpt-conversation-selection-target]");document.querySelector("form").onsubmit=e=>e.preventDefault();'+
    'document.getElementById("viewport").scrollTop=110;window.readHistory=()=>fetch("/backend-api/conversations/'+route+'?num_turns=10").then(r=>r.json()).then(()=>true);</script>');
  return true;
}
// A committed page render can update without changing the set of mounted rows.
function renderer(rail, preceding, bound, final, exchange, state) {
  const route=rail.getAttribute('data-chatgpt-conversation-selection-target');
  const entries=preceding.map(turnKey=>({turnKey,conversationId:route,isMostRecentTurn:false}));
  entries.push({turnKey:bound,conversationId:route,isMostRecentTurn:true,hasStreamingFinalText:false,turn:{
    status:state,workCompletedAtMs:Date.now(),messageIds:[bound,final],items:[{type:'user-message',messageId:bound},
      {type:'assistant-message',messageId:final,latestMessageId:final,turnExchangeId:exchange,phase:'final_answer',completed:state==='complete',content:'Private fixture answer'}]}});
  const props={conversationId:route,composerConversationId:route,isTurnActive:state!=='complete',entries};
  const root={stateNode:{}}, owner={return:root,memoizedProps:props}, host={stateNode:rail,return:owner};
  root.stateNode.current=root;root.child=owner;owner.child=host;rail.__reactFiber$fixture=host;
}
async function run({send,runtime,until,worker,target,origin,output,version,extensionRoot}) {
  const baseline=process.env.WORKBENCH_REPLAY_BASELINE==='1';
  const upgradeTo=process.env.WORKBENCH_REPLAY_UPGRADE_TO;
  const installed=await worker('chrome.runtime.getManifest().version');
  if(baseline) assert.equal(installed,'0.4.59');
  const attach=async url=>{
    const t=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url===url),Boolean,'target');
    return runtime((await send('Target.attachToTarget',{targetId:t.targetId,flatten:true})).sessionId);
  };
  await worker("chrome.storage.local.set({sessionBookmarksOnboarding:{version:1,status:'existing',step:0,hint:'off'},sessionBookmarks:BookmarkModel.emptyState()})");
  const panelTab=await worker('chrome.tabs.create({url:'+JSON.stringify(origin+'/panel.html')+',active:true})');
  let panel=await attach(origin+'/panel.html');
  const cases=[];
  for(const n of upgradeTo?[61]:baseline?[60,61,62]:[60,61,62,63]) {
    terminal=false;
    const hidden=n!==62, useHistory=n===60, quietCommit=n===61&&!baseline, url='https://chatgpt.com/c/'+uuid(n);
    const state=M.addBookmark(M.emptyState(),{url,title:'Historical viewport'});
    await worker('chrome.storage.local.set({sessionBookmarks:'+JSON.stringify(state)+'})');
    const tab=await worker('chrome.tabs.create({url:'+JSON.stringify(url)+',active:true})'),page=await attach(url);
    const book=()=>worker("repository.dispatch('load').then(s=>s.state.bookmarks[0])");
    const diag=()=>worker('chrome.tabs.sendMessage('+tab.id+',{channel:"session-bookmarks-diagnostics",action:"read"})');
    const marker=()=>panel('(()=>{const m=document.querySelector(".session-row .reply-marker")||document.querySelector("[data-bookmark-id] .reply-marker");return m?{text:m.textContent,color:getComputedStyle(m).color}:null;})()');
    const red=m=>m?.text==='!'&&m.color==='rgb(201, 44, 44)';
    const render=state=>'('+renderer.toString()+')(rail,'+[oldTurns,bound,final,exchange,state].map(v=>JSON.stringify(v)).join(',')+')';
    const witness=()=>page('({top:document.querySelector("#viewport").scrollTop,started:performance.timeOrigin,hidden:document.hidden})');
    await until(book,b=>b?.replyState?.messageId==='work-'+oldTurns[1]+'-assistant'&&b.replyState.phase==='complete','known history');
    await until(marker,red,'initial red');
    await page('const input=document.querySelector("textarea");input.value='+JSON.stringify('Question '+bound)+';document.querySelector("button").click();input.value="";rail.insertAdjacentHTML("beforeend",'+
      JSON.stringify(markup(bound,'in_progress',true))+');document.querySelector("form").insertAdjacentHTML("beforeend",\'<button type="button" aria-label="停止">Stop</button>\')');
    await until(book,b=>b?.activity?.phase==='running'&&b.activity.messageId===assistant&&b.replyState.userMessageId===user&&b.replyState.phase==='generating','local run');
    await until(marker,m=>m===null,'new question clears red');
    if(hidden) await worker('chrome.tabs.update('+panelTab.id+',{active:true})');
    await until(()=>page('document.hidden'),v=>v===hidden,'visibility');
    await worker('chrome.scripting.executeScript({target:{tabId:'+tab.id+'},func:()=>{const timer=setTimeout;globalThis.setTimeout=(f,ms,...args)=>timer(f,document.hidden?Math.max(60000,ms||0):ms,...args);}})');
    const before=await witness(), tabIds=()=>worker('chrome.tabs.query({}).then(t=>t.map(x=>x.id))'), tabs=await tabIds(), initialReads=reads;
    if(!useHistory && !quietCommit) await page(render('in_progress'));
    await page('rail.lastElementChild.remove();document.querySelector(\'button[aria-label="停止"]\').remove()');
    await until(diag,d=>d?.collection.snapshotReason==='known-user-replay'&&d.collection.localSend?.detached,'same-document historical replay');
    await until(book,b=>b?.activity?.phase==='unresolved','unresolved original');
    if(useHistory || n===62) await page('readHistory()');
    if(quietCommit) await until(diag,d=>d?.collection.boundWorkCheck?.status==='no-fresh-history','first check before quiet commit');
    await sleep(550);
    assert.equal(await marker(),null);
    const start=Date.now();
    if(useHistory){terminal=true;await page('readHistory()');}
    else if(n===63) {
      terminal=true;
      // The page initiates this request immediately after committing the bound
      // final, while its scrolled viewport still shows both older turns.
      await page(render('complete')+';readHistory()');
    } else await page(render('complete')+(n===62?';rail.classList.add("render-committed")':''));
    if(baseline){
      await sleep(1600);
      assert.equal((await book()).activity.phase,'unresolved');assert.equal(await marker(),null);
    }else{
      await until(marker,red,'red with current turn still absent',quietCommit?5000:8500);
      const d=await until(diag,d=>d?.collection.boundWorkCheck?.status==='confirmed','confirmed completion');
      assert.equal(d.collection.boundWorkCheck.source,useHistory?'history':'rendered-turn');
      assert.equal((await book()).activity.messageId,assistant);
    }
    assert.equal(await page('rail.querySelectorAll("[data-turn-key]").length'),2);
    assert.deepEqual(await witness(),before);assert.deepEqual(await tabIds(),tabs);
    assert.equal(reads-initialReads,useHistory?2:n===62||n===63?1:0);
    cases.push({hidden,source:useHistory?'history':'rendered-turn',shortHistory:n===63,reads:reads-initialReads,red:!baseline,elapsedMs:Date.now()-start});
    if(upgradeTo) {
      assert.ok(baseline);
      assert.equal(extensionRoot,path.join(output,'upgrade-extension'));
      await worker('chrome.tabs.create({url:"about:blank",active:true})');
      await worker('chrome.tabs.remove('+panelTab.id+')');
      await fs.cp(upgradeTo,extensionRoot,{recursive:true});
      await worker('setTimeout(()=>chrome.runtime.reload(),100);true');
      const replacement=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>
        t.type==='service_worker'&&t.url===target.url&&t.targetId!==target.targetId),Boolean,'upgraded worker');
      worker=runtime((await send('Target.attachToTarget',{targetId:replacement.targetId,flatten:true})).sessionId);
      await until(()=>worker('typeof receivers!=="undefined"'),Boolean,'upgraded services');
      const upgraded=await worker('chrome.runtime.getManifest().version');
      assert.equal(upgraded,JSON.parse(await fs.readFile(path.join(upgradeTo,'manifest.json'),'utf8')).version);
      await worker('chrome.tabs.create({active:true,url:'+JSON.stringify(origin+'/panel.html')+'})');
      panel=await attach(origin+'/panel.html');
      reloadCompleted=true;
      await worker('chrome.tabs.reload('+tab.id+')');
      await until(()=>diag().catch(()=>null),d=>d?.version===upgraded,'new collector on original tab');
      await until(marker,red,'already-missed bound reply restored on reload');
      const restored=await book();
      assert.equal(restored.activity?.messageId||restored.replyState.messageId,assistant);
      assert.equal(await page('document.hidden'),true);
      assert.deepEqual(await worker('chrome.tabs.query({url:"https://chatgpt.com/*"}).then(t=>t.map(x=>x.id))'),[tab.id]);
      cases.push({upgraded,red:true,hidden:true,chatReloaded:true});
    }
    if(!baseline && n===62) {
      const next=uuid(4);
      await page('input.value='+JSON.stringify('Question '+next)+';document.querySelector("button").click();input.value="";rail.insertAdjacentHTML("beforeend",'+
        JSON.stringify(markup(next,'in_progress',true))+');document.querySelector("form").insertAdjacentHTML("beforeend",\'<button type="button" aria-label="停止">Stop</button>\')');
      await until(book,b=>b?.activity?.phase==='running'&&b.replyState.userMessageId==='work-'+next+'-user','next submit with previous turn still unmounted');
      await until(marker,m=>m===null,'recovered red clears for next submit');
      await page('rail.lastElementChild.firstElementChild.setAttribute("data-talvt-turn-state","pending");rail.lastElementChild.querySelector("section:last-child").insertAdjacentHTML("beforeend",\'<div><button>Allow once</button><button>Deny</button></div>\')');
      await until(marker,m=>m?.text==='?'&&m.color==='rgb(39, 128, 69)','next permission is green');
    }
    await worker('chrome.tabs.remove('+tab.id+')');
  }
  if (!baseline && !upgradeTo) {
    const url='https://chatgpt.com/c/'+uuid(64), oldReply='work-'+oldTurns[1]+'-assistant', oldUser='work-'+oldTurns[1]+'-user';
    const tab=await worker('chrome.tabs.create({url:"about:blank",active:true})');
    const state=M.addBookmark(M.emptyState(),{url,title:'Reloaded Work conversation'});
    const saved={author:'assistant',phase:'generating',messageId:assistant,userMessageId:user,revision:24,
      observedAt:Date.now()-5000,retiredMessageIds:[oldReply,oldUser],
      marker:{schema:1,generation:24,approval:0,documentId:'previous-document',routeEpoch:1,sequence:7}};
    const activity={schema:1,phase:'unresolved',instance:'previous-run',messageId:assistant,revision:3,generation:1,
      approval:0,baseReplyRevision:saved.revision,source:{tabId:tab.id,browserDocumentId:'previous-browser',
        documentId:'previous-document',routeEpoch:1,sequence:7}};
    Object.assign(state.bookmarks[0],{replyState:saved,activity});
    await worker('chrome.storage.local.set({sessionBookmarks:'+JSON.stringify(state)+'})');
    await worker('chrome.tabs.update('+tab.id+',{url:'+JSON.stringify(url)+'})');
    const page=await attach(url);
    const diag=()=>worker('chrome.tabs.sendMessage('+tab.id+',{channel:"session-bookmarks-diagnostics",action:"read"})').catch(()=>null);
    const marker=()=>panel('(()=>{const m=document.querySelector("[data-bookmark-id] .reply-marker");return m&&{text:m.textContent,color:getComputedStyle(m).color};})()');
    await until(diag,d=>d?.collection.boundWorkCheck?.status==='no-fresh-history','reloaded viewport still lacks the original reply');
    assert.equal(await marker(),null);
    const before=await page('({started:performance.timeOrigin,top:document.querySelector("#viewport").scrollTop,turns:rail.children.length})');
    terminal=true;
    await page('readHistory()');
    await until(diag,d=>d?.collection.boundWorkCheck?.status==='confirmed','fresh history confirms the original execution');
    await until(marker,m=>m?.text==='!'&&m.color==='rgb(201, 44, 44)','reloaded Work reply shows a red marker');
    const stored=await worker("repository.dispatch('load').then(s=>s.state.bookmarks[0])");
    assert.equal(stored.activity.messageId,assistant);
    assert.equal(stored.activity.instance,activity.instance);
    assert.deepEqual(await page('({started:performance.timeOrigin,top:document.querySelector("#viewport").scrollTop,turns:rail.children.length})'),before);
    assert.equal(before.turns,oldTurns.length);
    await worker('chrome.tabs.remove('+tab.id+')');
    cases.push({reloaded:true,source:'history',originalReplyStillUnmounted:true,red:true});
  }
  const report={passed:true,browser:version.product,installed,baseline,cases};
  await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));return report;
}
module.exports={serve,run};
