'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const M=require('../model.js');
const {uuid}=require('./chatgpt-fixture.cjs');
const turnId=uuid(10), answerId=uuid(1010), exchangeId=uuid(90);
const messageId='work-'+turnId+'-assistant', userId='work-'+turnId+'-user';
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let mode='running', historyReads=0;

function turn(key,phase,assistant=true) {
  const answer=assistant?'<section><h4 data-conversation-role="assistant">ChatGPT said:</h4><div>Test answer</div></section>':'';
  return '<div data-turn-key="'+key+'"><div data-talvt-turn-state="'+phase+'"><section><h4>You said:</h4><div class="group/user-message"><div class="w-full" data-content-search-unit-key="turn:0:user">Test question</div></div></section>'+answer+'</div></div>';
}
function serve(req,res) {
  const n=[80,81].find(n=>req.url.includes(uuid(n)));
  if (!n) return false;
  if (req.url.startsWith('/backend-api/conversations/')) {
    historyReads++;
    const metadata={turn_exchange_id:exchangeId,working_turn_id:exchangeId};
    const data={conversation_id:uuid(n),current_node:answerId,page_info:{end_cursor:answerId,has_next_page:false},messages:[
      {id:turnId,author:{role:'user'},metadata},
      {id:answerId,author:{role:'assistant'},channel:'final',recipient:'all',status:mode==='running'?'in_progress':'finished_successfully',
        end_turn:mode!=='running',create_time:mode==='stale'?1:Date.now()/1000,content:{content_type:'text',parts:['Synthetic final answer']},
        metadata:{...metadata,parent_id:turnId}}]};
    res.writeHead(200,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(data));return true;
  }
  if (!req.url.startsWith('/c/')) return false;
  res.writeHead(200,{'content-type':'text/html;charset=utf-8','cache-control':'no-store'});
  res.end('<!doctype html><div id="viewport" data-thread-frame-scrollbar style="height:200px;overflow:auto;overflow-anchor:none;position:relative"><div style="height:1200px"></div>'+
    '<main data-chatgpt-conversation-selection-target="'+uuid(n)+'" style="position:absolute;top:0">'+turn(turnId,'complete',false)+'</main>'+
    '<div data-thread-scroll-footer></div></div><div data-map-composer-conversation="'+uuid(n)+'"><form><textarea id="prompt-textarea"></textarea>'+
    '<button aria-label="Send message" type="submit">Send</button></form></div>'+
    '<script>const v=document.getElementById("viewport");v.scrollTop='+(n===80?'100':'1000')+';window.notifications=[];'+
    'v.addEventListener("scroll",e=>{if(e.isTrusted)return;notifications.push(v.scrollTop);if(v.scrollTop===1000&&!document.querySelector("main").firstChild)document.querySelector("main").innerHTML='+JSON.stringify(turn(turnId,'complete'))+';});'+
    'window.readHistory=()=>fetch("/backend-api/conversations/'+uuid(n)+'?num_turns=10").then(r=>r.json()).then(()=>true);</script>');
  return true;
}
async function run({send,runtime,until,worker,origin,output,version}) {
  const installed=await worker('chrome.runtime.getManifest().version');
  const baseline=process.env.WORKBENCH_UNMOUNTED_BASELINE==='1', cases=[];
  if (baseline) assert.equal(installed,'0.4.56');
  const attach=async url=>{
    const target=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url===url),Boolean,url);
    return runtime((await send('Target.attachToTarget',{targetId:target.targetId,flatten:true})).sessionId);
  };
  await worker("chrome.storage.local.set({sessionBookmarksOnboarding:{version:1,status:'existing',step:0,hint:'off'},sessionBookmarks:BookmarkModel.emptyState()})");
  const panelTab=await worker('chrome.tabs.create({url:'+JSON.stringify(origin+'/panel.html')+',active:true})');
  const panel=await attach(origin+'/panel.html');
  for (const n of [80,81]) {
    const id='chatgpt:'+uuid(n), url='https://chatgpt.com/c/'+uuid(n);
    const state=M.addBookmark(M.emptyState(),{url,title:'Synthetic Work session'});
    state.bookmarks[0].replyState={author:'user',phase:'complete',messageId:userId,userMessageId:userId,revision:75,observedAt:100};
    await worker('chrome.storage.local.set({sessionBookmarks:'+JSON.stringify(state)+'})');
    const source=await worker('chrome.tabs.create({url:'+JSON.stringify(url)+',active:true})'), page=await attach(url);
    const read=()=>worker("repository.dispatch('load').then(s=>s.state.bookmarks[0])");
    const diag=()=>worker('chrome.tabs.sendMessage('+source.id+', {channel:"session-bookmarks-diagnostics",action:"read"})');
    const marker=()=>panel('(()=>{const el=document.querySelector(\'[data-bookmark-id="'+id+'"] .reply-marker\');return el?{text:el.textContent,color:getComputedStyle(el).color}:null})()');
    await until(()=>diag().catch(()=>null),d=>d?.collection.health.currentValid&&d.collection.storedRevision===75,'acknowledged user');
    await page('document.querySelector("main").innerHTML='+JSON.stringify(turn(turnId,'in_progress'))+';document.querySelector("form").insertAdjacentHTML("beforeend",\'<button type="button" aria-label="停止">Stop</button>\')');
    await until(read,b=>b.activity?.phase==='running'&&b.activity.messageId===messageId&&b.replyState.revision===76,'bound generation',8000);
    await worker('chrome.tabs.update('+panelTab.id+',{active:true})');
    await until(()=>page('document.hidden'),Boolean,'hidden original');
    const witness=()=>page('({hidden:document.hidden,origin:performance.timeOrigin,top:document.getElementById("viewport").scrollTop})');
    const before=await witness(), startingTabs=await worker('chrome.tabs.query({}).then(t=>t.map(i=>i.id))'), beforeReads=historyReads;
    await worker('chrome.scripting.executeScript({target:{tabId:'+source.id+'},func:()=>{const timer=setTimeout;globalThis.setTimeout=(f,ms,...args)=>timer(f,document.hidden?Math.max(60000,ms||0):ms,...args);}})');
    let start=Date.now();
    await page('document.querySelector("main").replaceChildren();document.querySelector(\'button[aria-label="停止"]\').remove()');
    const hasRed=m=>m?.text==='!'&&m.color==='rgb(201, 44, 44)';
    if (n===80) {
      await until(read,b=>b.activity?.phase==='unresolved','empty original');
      if (!baseline) await until(diag,d=>d.collection.boundWorkCheck?.status==='no-fresh-history','no current response');
      assert.equal(historyReads,beforeReads);
      for (const negative of ['stale','running']) {
        mode=negative;await page('readHistory()');await sleep(500);assert.equal(await marker(),null);
      }
      mode='complete';start=Date.now();await page('readHistory()');
    }
    if (baseline) {
      await sleep(1600);
      assert.equal((await read()).activity.phase,'unresolved');assert.equal(await marker(),null);
      await page('document.querySelector("main").innerHTML='+JSON.stringify(turn(turnId,'complete')));
      await until(marker,hasRed,'legacy completion once DOM remounts');
      cases.push({case:n===80?'fresh response ignored with absent DOM':'missed bottom notification',remountRequired:true});
    } else {
      try {await until(marker,hasRed,'hidden original panel marker',8000);}
      catch(error){await fs.writeFile(path.join(output,'gap-failure.json'),JSON.stringify({diagnostic:await diag(),stored:await read(),before,after:await witness()},null,2));throw error;}
      const ms=Date.now()-start,b=await read();
      assert.equal(b.activity.phase,'complete');assert.equal(b.activity.messageId,messageId);assert.equal(b.activity.source.tabId,source.id);
      assert.deepEqual(await page('notifications'),n===80?[]:[1000]);
      assert.equal(historyReads,beforeReads+(n===80?3:0));
      if(n===80){
        assert.equal(await page('document.querySelector("main").childElementCount'),0);
        await until(diag,d=>d.collection.boundWorkCheck?.status==='confirmed','isolated collector accepted receipt');
      }
      cases.push({case:n===80?'fresh final while transcript remains empty':'bottom notification remounts answer without a history request',ms});
      await page('document.querySelector("main").innerHTML='+JSON.stringify(turn(turnId,'complete')));
      await until(read,b=>b.replyState.phase==='complete','DOM history catches up');
      await page('document.querySelector("main").insertAdjacentHTML("beforeend",'+JSON.stringify(turn(uuid(11),'in_progress'))+');document.querySelector("form").insertAdjacentHTML("beforeend",\'<button type="button" aria-label="停止">Stop</button>\')');
      await until(read,b=>b?.activity?.phase==='running'&&b.activity.messageId==='work-'+uuid(11)+'-assistant','next execution');
      await until(marker,m=>m===null,'red clears for next question');
      await page('document.querySelector(\'button[aria-label="停止"]\').remove();document.querySelector("main").lastElementChild.firstElementChild.setAttribute("data-talvt-turn-state","complete")');
      await until(read,b=>b?.activity?.phase==='complete'&&b.activity.messageId==='work-'+uuid(11)+'-assistant','next execution completed');
    }
    assert.deepEqual(await witness(),before);assert.deepEqual(await worker('chrome.tabs.query({}).then(t=>t.map(i=>i.id))'),startingTabs);
    await worker('chrome.tabs.remove('+source.id+')');
  }
  const report={passed:true,installed,browser:version.product,baseline,cases};
  await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));return report;
}
module.exports={serve,run};
