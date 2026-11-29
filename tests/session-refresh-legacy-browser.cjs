'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
async function run({send,runtime,until,worker,chat,version,output}) {
  const legacyVersion=process.env.WORKBENCH_LEGACY_VERSION||'0.4.13';
  await worker(`chrome.storage.local.set({sessionBookmarksOnboarding:{version:1,status:'existing',step:0,hint:'off'},sessionBookmarks:BookmarkModel.addBookmark(BookmarkModel.emptyState(),{url:${JSON.stringify(chat(2))},title:'legacy'})})`);
  const original=await worker(`chrome.tabs.create({url:${JSON.stringify(chat(2))},active:false})`);
  const target=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url===chat(2)),Boolean,'legacy page');
  const session=(await send('Target.attachToTarget',{targetId:target.targetId,flatten:true})).sessionId;
  await until(()=>runtime(session)('document.documentElement?.getAttribute("data-workbench-version")'),v=>v===legacyVersion,'actual old content script');
  await until(()=>worker("chrome.storage.local.get('sessionBookmarks').then(s=>s.sessionBookmarks.bookmarks[0].replyState?.phase)"),v=>v==='generating','legacy active generation');
  const before=await worker('chrome.tabs.query({}).then(t=>t.map(t=>t.id))');
  const result=await worker('sessionRefresh.run()');
  assert.deepEqual([result.success,result.failed,result.skipped],[1,0,0]);
  assert.equal(result.details[0].reason,'rescanned');assert.equal(result.details[0].observation.version,legacyVersion);
  assert.equal(result.details[0].storageVerified,true);assert.equal(result.cleanup.created,0);
  assert.deepEqual(await worker('chrome.tabs.query({}).then(t=>t.map(t=>t.id))'),before);
  // Still the old document, with live generating state: a reload was not needed.
  assert.equal(await runtime(session)('document.documentElement.getAttribute("data-workbench-version")'),legacyVersion);
  const diagnostic=await worker('BookmarkDiagnostics.collect({browser:chrome,repository,codexStatus,model:BookmarkModel})');
  assert.equal(diagnostic.tabs[0].version,legacyVersion);assert.equal(diagnostic.tabs[0].protocol,Number(legacyVersion.split('.').at(-1))>=15?'markers':'legacy');
  await worker(`chrome.tabs.remove(${original.id})`);
  const report={passed:true,mode:'real MV3 current worker with actual '+legacyVersion+' content and active generation',browser:version.product,original,result,diagnostic,ownedTabClosed:true};
  await fs.writeFile(path.join(output,'legacy-report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));return report;
}
module.exports={run};
