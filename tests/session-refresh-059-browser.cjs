'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const chat = n => `https://chatgpt.com/c/${String(n).padStart(8,'0')}-abcd-4000-8000-123456789abc`;
const transcript = '<article><div data-message-author-role="user" data-message-id="saved-user">user</div></article><article><div data-message-author-role="assistant" data-message-id="saved-answer" data-message-status="complete">answer</div></article>';
function serve(req, res) {
  const url = new URL(req.url, 'https://chatgpt.com');
  const number = Number(url.pathname.match(/(?:c|conversations)\/(\d{8})-/)?.[1]);
  if (url.pathname.startsWith('/backend-api/conversations/') && number === 60) {
    const timer = setTimeout(() => { res.writeHead(200, {'content-type':'application/json'}); res.end('{}'); }, url.searchParams.has('second') ? 14000 : 8000);
    res.on('close', () => clearTimeout(timer)); return true;
  }
  if (![60,61,62].includes(number) && url.pathname !== '/dots/home') return false;
  res.writeHead(200, {'content-type':'text/html; charset=utf-8','cache-control':'no-store'});
  if (url.pathname === '/dots/home') res.end('<!doctype html><button aria-label="你的 dot 操作"></button><button data-orbit-profile-trigger="true" aria-haspopup="dialog" aria-label="打开 fixture 的个人资料"></button>');
  else if (number === 60) res.end(`<!doctype html><main></main><script>(async()=>{const u='/backend-api/conversations/'+location.pathname.split('/').pop();await fetch(u);await fetch(u+'?second=1');document.querySelector('main').innerHTML=${JSON.stringify(transcript)};})();</script>`);
  else if (number === 61) res.end('<!doctype html><main></main>');
  else res.end(`<!doctype html><main>${transcript}</main>`);
  return true;
}
async function run({ send, runtime, until, worker, origin, version, output }) {
  await worker(`chrome.storage.local.set({sessionBookmarksOnboarding:{version:1,status:'existing',step:0,hint:'off'},sessionBookmarks:(()=>{
    let s=BookmarkModel.emptyState();for(const n of [60,61,62])s=BookmarkModel.addBookmark(s,{url:'https://chatgpt.com/c/'+String(n).padStart(8,'0')+'-abcd-4000-8000-123456789abc',title:'Fixture '+n});
    for(let n=1;n<=2;n++)s=BookmarkModel.addBookmark(s,{kind:'dots',id:'dots:'+String(n).padStart(8,'0')+'-abcd-4000-8000-123456789abc',url:'https://chatgpt.com/dots/home',title:'Alias '+n});
    for(const b of s.bookmarks.filter(b=>b.kind==='chatgpt'))b.replyState={author:'assistant',phase:'complete',messageId:'saved-answer',userMessageId:'saved-user',revision:4,observedAt:100};return s;
  })()})`);
  const original = await worker(`chrome.tabs.create({url:${JSON.stringify(chat(62))},active:false})`);
  const target = await until(async () => (await send('Target.getTargets')).targetInfos.find(t => t.url === chat(62)), Boolean, 'original target');
  const session = (await send('Target.attachToTarget',{targetId:target.targetId,flatten:true})).sessionId;
  await send('Runtime.enable', {}, session);
  try { await until(() => worker(`chrome.tabs.sendMessage(${original.id},{channel:'session-bookmarks-refresh',action:'rescan',id:${JSON.stringify('chatgpt:'+chat(62).split('/').pop())}},{frameId:0}).catch(()=>null)`), r=>r?.initialized,'original hydrated',10000); }
  catch(error) { throw Error(error.message+' '+JSON.stringify(await runtime(session)('({url:location.href,html:document.body.innerHTML.slice(0,2000),attrs:[...document.documentElement.attributes].map(a=>[a.name,a.value])})'))); }
  const before = await worker('chrome.tabs.query({}).then(t=>t.map(t=>t.id))');
  // Suspend only this isolated test renderer. Chrome messaging really remains unanswered.
  await send('Debugger.enable', {}, session); await send('Debugger.pause', {}, session);
  await worker(`globalThis.receipts059=[];const send059=chrome.tabs.sendMessage.bind(chrome.tabs);chrome.tabs.sendMessage=async(...a)=>{const r=await send059(...a);if(a[1].channel==='session-bookmarks-refresh')receipts059.push({id:a[0],action:a[1].action,receipt:r});return r;};
    globalThis.run059=null;void sessionRefresh.run().then(r=>run059=r);`);
  const result = await until(() => worker('run059'), Boolean, 'real 22-second hydration', 55000);
  await send('Debugger.resume', {}, session); await send('Debugger.disable', {}, session);
  const saved = await worker("chrome.storage.local.get(['sessionBookmarks','sessionBookmarksRefreshDots'])");
  const tabs = await worker('chrome.tabs.query({}).then(t=>t.map(t=>t.id))');
  const diagnostics = await worker('BookmarkDiagnostics.collect({browser:chrome,repository,codexStatus,model:BookmarkModel})');
  const slow = result.details.find(d=>d.id.endsWith('00000060-abcd-4000-8000-123456789abc'));
  const missing = result.details.find(d=>d.id.endsWith('00000061-abcd-4000-8000-123456789abc'));
  const recovered = result.details.find(d=>d.id.endsWith('00000062-abcd-4000-8000-123456789abc'));
  const report = { mode:'isolated real MV3 / local HTTPS / 8s + 14s actual network / paused original renderer',browser:version.product,result,saved,diagnostics,tabs,before };
  await fs.writeFile(path.join(output,'report-059.json'),JSON.stringify(report,null,2));
  assert.deepEqual([result.success,result.failed,result.skipped],[2,0,3]);
  assert.ok(slow.elapsedMs >= 21000 && slow.elapsedMs < 40000); assert.ok(slow.budgetMs > 20000 && slow.budgetMs <= 40000);
  assert.equal(slow.verification,'verified-dom'); assert.equal(slow.storageVerified,true);
  assert.equal(missing.reason,'no-data'); assert.equal(missing.verification,'saved-unverified');
  assert.equal(recovered.method,'isolated-rescan'); assert.equal(recovered.originalTabId,original.id);
  assert.ok(recovered.source.transport.timeouts >= 1);
  assert.deepEqual(tabs,before); assert.deepEqual(result.cleanup,{created:3,closed:3,retained:0,failed:0,leakedTabIds:[]});
  assert.ok(saved.sessionBookmarks.bookmarks.filter(b=>b.kind==='chatgpt').every(b=>b.replyState.revision===4));
  assert.equal(saved.sessionBookmarksRefreshDots,undefined);
  assert.ok(result.details.filter(d=>d.kind==='dots').every(d=>d.reason==='manual-only'&&d.cleanup==='not-created'));
  report.passed=true;await fs.writeFile(path.join(output,'report-059.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify({passed:true,slowMs:slow.elapsedMs,counts:[result.success,result.failed,result.skipped],cleanup:result.cleanup}));
  return report;
}
module.exports={serve,run};
if(require.main===module){process.env.WORKBENCH_REFRESH_059='1';require('./session-refresh-mv3.cjs');}
