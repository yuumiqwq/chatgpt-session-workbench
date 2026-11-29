'use strict';
const assert=require('node:assert/strict');
exports.run=async({worker,chat,version,loads})=>{
  const urls=[chat(91),chat(92)];
  await worker("(async()=>{for(const url of "+JSON.stringify(urls)+")await repository.dispatch('add',{url,title:'Hydration 067'});})()");
  const started=Date.now();
  const outcome=await worker("closedWatch.withManualRun(()=>sessionRefresh.run({scope:'all'})).then(async result=>({result,tracking:await closedWatch.continueAfterManual(result)}))");
  const {result,tracking}=outcome;
  const storage=await worker("chrome.storage.local.get(['sessionBookmarks','sessionBookmarksClosedWatch'])");
  const loaded=storage.sessionBookmarks.bookmarks;
  const first=loaded.find(b=>b.url===urls[0]),second=loaded.find(b=>b.url===urls[1]);
  const a=result.details.find(x=>x.id===first.id),b=result.details.find(x=>x.id===second.id);
  assert.equal(result.success,1,JSON.stringify(result.details));
  assert.equal(result.failed,0);
  assert.equal(result.skipped,1);
  assert.equal(a.verification,'verified-dom');
  assert.equal(a.observation.phase,'complete');
  assert.equal(a.observation.storedRevision,first.replyState.revision);
  assert.equal(first.replyState.author,'assistant');
  assert.equal(first.replyState.messageId,'delayed-assistant');
  assert.ok(a.transport.attempts>=3,'must not finalize on the first user-only hydration');
  assert.ok(a.timeline.some(t=>t.stage==='awaiting-assistant-hydration'));
  assert.ok(Date.now()-started>=2500);
  assert.equal(b.result,'skipped');
  assert.equal(b.reason,'assistant-not-hydrated');
  assert.equal(second.replyState.author,'user');
  assert.equal(tracking.scheduled,0);
  assert.equal(storage.sessionBookmarksClosedWatch.jobs.length,0);
  assert.equal(result.cleanup.created,2);
  assert.equal(result.cleanup.closed,2);
  return {passed:true,browser:version.product,success:result.success,skipped:result.skipped,
    loaded:urls.map(url=>loads[url]),delayed:a,userOnly:b,
    current:{first:first.replyState,second:second.replyState},elapsedMs:Date.now()-started,
    note:'Isolated Edge MV3 real content script; delayed client-side assistant hydration plus never-replied user-only page; no live account'};
};
