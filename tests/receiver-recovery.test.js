'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const M = require('../model.js');
const { createService } = require('../receiver-recovery.js');
const CURRENT_VERSION = require('../manifest.json').version;
const url = 'https://chatgpt.com/c/11111111-abcd-4000-8000-123456789abc';
const id = M.normalizeURL(url).id;
function fixture() {
  let time = 100000, missing = true, failInjection = false;
  const tab = { id: 1, windowId: 1, active: true, url, status: 'complete' }, calls = [], values = {};
  const state = M.addBookmark(M.emptyState(), { url, title: 'Saved' });
  state.bookmarks[0].replyState = { author: 'assistant', phase: 'generating', revision: 1, messageId: 'answer', userMessageId: 'user' };
  const browser = { storage: { session: { async get() { return structuredClone(values); }, async set(v) { Object.assign(values, structuredClone(v)); } } },
    tabs: { async query() { return [{ ...tab }]; }, async get() { return { ...tab }; },
      async reload() { assert.fail('recovery must never reload'); }, async update() { assert.fail('recovery must never navigate'); },
      async sendMessage(tabId, message, target) {
        calls.push({ message, target });
        if (missing) throw Error('Could not establish connection. Receiving end does not exist.');
        return { version: CURRENT_VERSION, url: tab.url, id, documentId: 'content-document', routeEpoch: 1, storedRevision: state.bookmarks[0].replyState.revision, requestId: message.requestId,
          currentValid: true, lastValidReadAt: time, initialized: true, replyState: { ...state.bookmarks[0].replyState } };
      } }, scripting: { async executeScript(options) {
        calls.push({ injection: options });
        if (failInjection) throw Error('permission denied');
        if (options.files) missing = false;
        return [{ frameId: 0, documentId: 'browser-document', result: { url: tab.url } }];
      } } };
  const service = createService({ browser, repository: { async dispatch() { return { state }; } }, version: CURRENT_VERSION, now: () => time });
  return { service, browser, tab, calls, state, values, advance(n) { time += n; }, failInjection() { failInjection = true; }, disconnect() { missing = true; } };
}

test('same-history receipts must match the accepted execution including source and sequence',async()=>{
 for(const change of ['instance','revision','source','missing']) {
  const f=fixture();await f.service.scan();
  const activity={schema:1,phase:'complete',revision:2,instance:'old-execution',generation:1,approval:0,baseReplyRevision:1,messageId:'answer',
   source:{tabId:1,browserDocumentId:'browser-document',documentId:'content-document',routeEpoch:1,sequence:2}};
  f.state.bookmarks[0].activity=structuredClone(activity);
  const send=f.browser.tabs.sendMessage;
  f.browser.tabs.sendMessage=async(...args)=>({...await send(...args),confirmationBasis:'activity',activity:change==='missing'?undefined:activity});
  await f.service.changed(1);
  if(change==='missing'){assert.equal((await f.service.snapshot())[0].reason,'state-conflict');continue;}
  assert.equal((await f.service.snapshot())[0].status,'available');
  const next=f.state.bookmarks[0].activity;
  if(change==='instance')next.instance='next-execution';
  if(change==='revision')next.revision++;
  if(change==='source')next.source.sequence++;
  await f.service.changed(1);const r=(await f.service.snapshot())[0];
  assert.equal(r.status,'unavailable',change);assert.equal(r.reason,'state-conflict',change);assert.equal(r.confirmed,null);
 }
});

test('unchanged business conflicts back off, while real content changes can recover immediately',async()=>{
 const f=fixture();await f.service.scan();const send=f.browser.tabs.sendMessage;let conflict=true,reads=0;
 f.browser.tabs.sendMessage=async(...args)=>{const receipt=await send(...args);reads++;return conflict?{...receipt,currentValid:false,initialized:false,stateConflict:true}:receipt;};
 const delays=[];
 for(let i=0;i<3;i++){f.advance(61000);await f.service.scan();const r=(await f.service.snapshot())[0];delays.push(r.nextAttemptAt-r.checkedAt);}
 assert.deepEqual(delays,[4000,8000,16000]);
 const count=reads;f.advance(4001);await f.service.scan();assert.equal(reads,count,'panel polling must respect backoff');
 conflict=false;await f.service.changed(1);assert.equal((await f.service.snapshot())[0].status,'available');
});
test('active complete-history page recovers its missing receiver through document-targeted injection without navigation', async () => {
  const f = fixture(); await f.service.scan();
  const record = (await f.service.snapshot())[0];
  assert.equal(record.status, 'available');
  assert.equal(record.phase, 'generating');
  assert.ok(record.history.some(e => e.reason === 'receiver-unavailable'));
  const injected = f.calls.find(c => c.injection?.files).injection;
  assert.deepEqual(injected.target, { tabId: 1, documentIds: ['browser-document'] });
  assert.ok(!injected.files.includes('dots-unread.js'));
  assert.equal(f.calls.filter(c => c.injection?.files).length, 1);
  await Promise.all([f.service.scan(), f.service.scan()]);
  assert.equal(f.calls.filter(c => c.injection?.files).length, 1);
});
test('injection failure remains observable and retryable without changing saved history', async () => {
  const f = fixture(), before = structuredClone(f.state); f.failInjection();
  await f.service.scan(); const record = (await f.service.snapshot())[0];
  assert.equal(record.status, 'unavailable'); assert.equal(record.reason, 'injection-failed');
  assert.deepEqual(f.state, before);
  await f.service.scan(); assert.equal(f.calls.filter(c => c.injection).length, 1);
});
test('navigation during identity probe cannot inject into the replacement route or validate an old document', async () => {
  const f = fixture(), execute = f.browser.scripting.executeScript;
  f.browser.scripting.executeScript = async options => { const result = await execute(options); f.tab.url = 'https://chatgpt.com/settings/account'; return result; };
  await f.service.scan(); assert.equal(f.calls.filter(c => c.injection?.files).length, 0);
  assert.deepEqual(await f.service.snapshot(), []);
});

test('timeouts and malformed replies remain unavailable without duplicate injection or navigation', async () => {
  for (const reply of [{}, { requestId: 'another-request' }]) {
    const f = fixture(); f.browser.tabs.sendMessage = async () => reply;
    await f.service.scan(); assert.equal((await f.service.snapshot())[0].status, 'unavailable');
    assert.equal(f.calls.filter(c => c.injection).length, 0);
  }
  const f = fixture(); f.browser.tabs.sendMessage = () => new Promise(() => {});
  const s = createService({ browser: f.browser, repository: { async dispatch() { return { state: f.state }; } }, version: CURRENT_VERSION, timeoutMs: 5 });
  await s.scan(); assert.equal((await s.snapshot())[0].reason, 'receiver-timeout');
  assert.equal(f.calls.filter(c => c.injection).length, 0);
});

test('another protocol listener can return an empty response while the missing collector is repaired once', async () => {
  for (const empty of [undefined, null]) {
    const f = fixture(), send = f.browser.tabs.sendMessage;
    f.browser.tabs.sendMessage = async (...args) => {
      try { return await send(...args); }
      catch (error) { if (/Receiving end does not exist/.test(error.message)) return empty; throw error; }
    };
    const before = structuredClone(f.state);
    await f.service.scan();
    assert.equal((await f.service.snapshot())[0].status, 'available');
    assert.equal(f.calls.filter(c => c.injection?.files).length, 1);
    assert.deepEqual(f.state, before);
    await f.service.changed(1);
    assert.equal(f.calls.filter(c => c.injection?.files).length, 1);
  }
});

test('an empty response after reinjection backs off without repeated injection within a scan', async () => {
  const f=fixture();f.browser.tabs.sendMessage=async()=>undefined;
  await f.service.scan();
  assert.equal((await f.service.snapshot())[0].status,'unavailable');
  assert.equal(f.calls.filter(c=>c.injection?.files).length,1);
  await f.service.scan();
  assert.equal(f.calls.filter(c=>c.injection?.files).length,1);
});

test('reinjection repairs listeners without a second collector or quick control', async () => {
  const { contentFixture, chat } = require('./chatgpt-fixture.cjs'), vm = require('node:vm'), fs = require('node:fs');
  const f = await contentFixture({ initial: { sessionBookmarks: M.addBookmark(M.emptyState(), { url: chat(1), title: 'Fixture' }) }, beforeStart(g) { g.work(1); } });
  for (let i = 0; i < 8; i++) await f.advance(100);
  const count = f.contentReceivers.length;
  const oldHealth = await f.chrome.tabs.sendMessage(1, { channel: 'session-bookmarks-refresh', action: 'health' });
  f.chrome.runtime.onMessage.removeListener = fn => { const i = f.contentReceivers.indexOf(fn); if (i >= 0) f.contentReceivers.splice(i, 1); };
  f.contentReceivers.shift(); // Lose the refresh receiver; the optional guide owns its separate listener.
  vm.runInContext(fs.readFileSync(require.resolve('../content.js'), 'utf8'), f.context);
  vm.runInContext(fs.readFileSync(require.resolve('../content.js'), 'utf8'), f.context);
  assert.equal(f.contentReceivers.length, count);
  assert.equal(f.document.querySelectorAll('#session-bookmarks-quick').length, 1);
  assert.equal((await f.chrome.tabs.sendMessage(1, { channel: 'session-bookmarks-refresh', action: 'health' })).documentId, oldHealth.documentId);
});


test('routine same-document recheck retains verified status while the fresh receipt is pending', async () => {
  const f = fixture(); await f.service.scan(); f.advance(181000);
  const send = f.browser.tabs.sendMessage;
  let release, ready;
  const waiting = new Promise(resolve => { ready = resolve; });
  f.browser.tabs.sendMessage = async (...args) => {
    const result = await send(...args);
    if (args[1].action === 'health') return { ...result, lastValidReadAt: 100000 };
    return new Promise(resolve => { release = () => resolve(result); ready(); });
  };
  const scan = f.service.scan(); await waiting;
  const during = (await f.service.snapshot())[0];
  assert.equal(during.status, 'available');
  assert.equal(during.reason, 'rescan');
  release(); await scan;
  assert.equal((await f.service.snapshot())[0].status, 'available');
});

test('loading and first checks are pending, not failed receivers', async () => {
  const f = fixture();
  assert.equal((await f.service.snapshot())[0].status, 'checking');
  f.tab.status = 'loading'; await f.service.scan();
  assert.equal((await f.service.snapshot())[0].status, 'suspended');
  assert.equal((await f.service.snapshot())[0].reason, 'document-not-ready');
  assert.equal(f.calls.length, 0);
  f.tab.status = 'complete'; f.advance(16001); await f.service.scan();
  assert.equal((await f.service.snapshot())[0].status, 'available');
});

test('storage acknowledgement in flight is checking; actual conflicting receipt remains a failure', async () => {
  const f = fixture(); await f.service.scan(); f.advance(16001);
  const send = f.browser.tabs.sendMessage;
  let conflict = false;
  f.browser.tabs.sendMessage = async (...args) => {
    const receipt = await send(...args);
    return args[1].action === 'health' ? { ...receipt, currentValid: false, pending: true } :
      { ...receipt, initialized: false, pending: !conflict, stateConflict: conflict };
  };
  await f.service.scan();
  assert.equal((await f.service.snapshot())[0].status, 'checking');
  assert.equal((await f.service.snapshot())[0].reason, 'read-pending');
  conflict = true; f.advance(16001); await f.service.scan();
  assert.equal((await f.service.snapshot())[0].status, 'unavailable');
  assert.equal((await f.service.snapshot())[0].reason, 'state-conflict');
});

test('worker restart revalidates saved healthy records without declaring an outage', async () => {
  const f = fixture(); await f.service.scan();
  const restarted = createService({ browser: f.browser, repository: { async dispatch() { return { state: f.state }; } },
    version: CURRENT_VERSION, now: () => 100001 });
  const pending = (await restarted.snapshot())[0];
  assert.equal(pending.status, 'checking');
  assert.equal(pending.reason, 'worker-restarted');
  await restarted.scan();
  assert.equal((await restarted.snapshot())[0].status, 'available');
});

test('known receiver timeout stays recovering through pending retry until a valid receipt', async () => {
  const f = fixture(); await f.service.scan(); f.advance(16000);
  const send = f.browser.tabs.sendMessage;
  f.browser.tabs.sendMessage = async () => { throw Error('receiver-timeout'); };
  await f.service.scan(); assert.equal((await f.service.snapshot())[0].status, 'unavailable');
  f.browser.tabs.sendMessage = async (...args) => ({ ...await send(...args), currentValid: false, initialized: false, pending: true });
  f.advance(5000); await f.service.scan();
  assert.equal((await f.service.snapshot())[0].status, 'recovering');
  f.browser.tabs.sendMessage = send; f.advance(3000); await f.service.scan();
  assert.equal((await f.service.snapshot())[0].status, 'available');
});

test('same-document pending keeps confirmation but new user evidence and new document revoke it', async () => {
  for (const change of ['ordinary', 'user', 'document', 'route']) {
    const f = fixture(); await f.service.scan(); f.advance(16000);
    const send = f.browser.tabs.sendMessage;
    f.browser.tabs.sendMessage = async (...args) => ({ ...await send(...args), currentValid: false, initialized: false, pending: true,
      ...(change === 'document' ? {documentId:'replacement'} : {}), ...(change === 'route' ? {routeEpoch:2} : {}),
      health: {observed: change === 'user' ? {author:'user',phase:'complete',messageId:'new-user',userMessageId:'new-user'} : {...f.state.bookmarks[0].replyState}} });
    await f.service.scan(); const r = (await f.service.snapshot())[0];
    assert.equal(r.status, 'checking'); assert.equal(Boolean(r.confirmed), change === 'ordinary', change);
  }
});

test('legacy compatible health reconciles a changed storage revision with one rescan without reinjection', async () => {
  const f = fixture(); await f.service.scan(); f.calls.length = 0; f.advance(16000);
  const send = f.browser.tabs.sendMessage;
  f.state.bookmarks[0].replyState = {...f.state.bookmarks[0].replyState, revision:2,phase:'awaiting_permission'};
  f.browser.tabs.sendMessage = async (...args) => {
    const r = {...await send(...args),version:'0.4.24'};
    if (args[1].action === 'health') {delete r.replyState; delete r.storedRevision;}
    return r;
  };
  await f.service.scan(); const r = (await f.service.snapshot())[0];
  assert.equal(r.status,'available'); assert.equal(r.confirmed.revision,2); assert.equal(r.contentVersion,'0.4.24');
  assert.equal(f.calls.filter(c=>c.message?.action==='rescan').length,1); assert.equal(f.calls.filter(c=>c.injection).length,0);
});

test('no-data and prolonged pending become a real failure, not permanent checking', async () => {
  for (const noData of [true,false]) {
    const f=fixture();await f.service.scan();f.advance(16000);const send=f.browser.tabs.sendMessage;
    f.browser.tabs.sendMessage=async(...args)=>({...await send(...args),currentValid:false,initialized:false,pending:true,noData});
    await f.service.scan();if(!noData){assert.equal((await f.service.snapshot())[0].status,'checking');f.advance(31000);await f.service.scan();}
    assert.equal((await f.service.snapshot())[0].status,'unavailable');
    assert.equal((await f.service.snapshot())[0].confirmed,null);
  }
});

test('delayed older receipts cannot validate a newer stored revision',async()=>{
  const f=fixture();await f.service.scan();f.advance(16000);const send=f.browser.tabs.sendMessage;
  f.browser.tabs.sendMessage=async(...args)=>{const r={...await send(...args),replyState:{author:'assistant',phase:'generating',revision:1,messageId:'answer',userMessageId:'user'}};f.state.bookmarks[0].replyState={...f.state.bookmarks[0].replyState,revision:2,author:'user',phase:'complete',messageId:'new-user'};return r;};
  await f.service.scan();assert.notEqual((await f.service.snapshot())[0].status,'available');assert.equal((await f.service.snapshot())[0].confirmed,null);
});

test('frozen and discarded pages expose suspended state without sampling or navigation',async()=>{
  for(const flag of ['frozen','discarded']){const f=fixture();await f.service.scan();f.advance(16000);f.calls.length=0;f.tab[flag]=true;await f.service.scan();
    assert.equal((await f.service.snapshot())[0].status,'suspended');assert.equal((await f.service.snapshot())[0].confirmed,null);assert.equal(f.calls.length,0);
    f.tab[flag]=false;f.advance(3000);await f.service.scan();assert.equal((await f.service.snapshot())[0].status,'available');}
});

test('a burst of content notices retains one trailing targeted read and latest state',async()=>{
  const f=fixture();await f.service.scan();f.calls.length=0;const send=f.browser.tabs.sendMessage;let release,entered;
  const started=new Promise(r=>entered=r);let hold=true;
  f.browser.tabs.sendMessage=async(...args)=>{const r=await send(...args);if(hold){hold=false;entered();await new Promise(resolve=>release=resolve);}return r;};
  const first=f.service.changed(1);await started;
  f.state.bookmarks[0].replyState={...f.state.bookmarks[0].replyState,revision:2,phase:'complete'};
  const updates=Array.from({length:20},()=>f.service.changed(1));release();await Promise.all([first,...updates]);
  const r=(await f.service.snapshot())[0];assert.equal(r.status,'available');assert.equal(r.confirmed.revision,2);
  assert.ok(f.calls.filter(c=>c.message?.action==='health').length<=2);
});

test('worker restart retains timeout then pending recovery until confirmed success',async()=>{
  const f=fixture();await f.service.scan();f.advance(16000);const send=f.browser.tabs.sendMessage;
  f.browser.tabs.sendMessage=async()=>{throw Error('receiver-timeout');};await f.service.scan();f.advance(5000);
  f.browser.tabs.sendMessage=async(...args)=>({...await send(...args),currentValid:false,initialized:false,pending:true});await f.service.scan();
  assert.equal((await f.service.snapshot())[0].status,'recovering');
  const restarted=createService({browser:f.browser,repository:{async dispatch(){return {state:f.state};}},version:CURRENT_VERSION,now:()=>200000});
  const r=(await restarted.snapshot())[0];assert.ok(['unavailable','recovering'].includes(r.status));assert.equal(r.recoveryPending,true);
  f.browser.tabs.sendMessage=send;await restarted.scan();assert.equal((await restarted.snapshot())[0].status,'available');
});

test('new user evidence is persisted while its storage acknowledgement remains pending',async()=>{
  const f=fixture();f.state.bookmarks[0].replyState.phase='complete';await f.service.scan();f.advance(16000);const send=f.browser.tabs.sendMessage;
  const observed={author:'user',phase:'complete',messageId:'new-user',userMessageId:'new-user'};
  f.browser.tabs.sendMessage=async(...args)=>({...await send(...args),currentValid:false,initialized:false,pending:true,observed,health:{observed,storedRevision:1}});
  await f.service.scan();const r=(await f.service.snapshot())[0];assert.equal(r.confirmed,null);assert.equal(r.invalidation.revision,1);assert.deepEqual(r.invalidation.observed,observed);
});

test('real hidden raw evidence retains duplicate red until reducer accepts the user transition', async () => {
  const {contentFixture,chat}=require('./chatgpt-fixture.cjs'),vm=require('node:vm');let composer;
  const f=await contentFixture({initial:{sessionBookmarks:M.addBookmark(M.emptyState(),{url:chat(1),title:'Shared'})},beforeStart(g){g.standard(1);g.standard(2,{author:'assistant',phase:'complete'});composer=g.composer('new request');}});
  for(let i=0;i<8;i++)await f.advance(100);
  const realSend=f.chrome.tabs.sendMessage;
  const old=await realSend(1,{channel:'session-bookmarks-refresh',action:'health'});
  f.chrome.tabs.query=async()=>[{id:1,url:chat(1),windowId:1,active:false},{id:2,url:chat(1),windowId:2,active:true}];
  f.chrome.tabs.get=async tabId=>({id:tabId,url:chat(1),windowId:tabId,active:tabId===2,status:'complete'});
  f.chrome.tabs.sendMessage=async(tabId,message,...rest)=>tabId===2?{...old,documentId:'duplicate-document',requestId:message.requestId,initialized:true}:realSend(tabId,message,...rest);
  const panel=await f.mountPanel();assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');f.document.hidden=true;
  const runtimeSend=f.chrome.runtime.sendMessage;let release;
  f.chrome.runtime.sendMessage=async message=>{
    if(message.action==='reply-observe'&&message.observation.author==='user')await new Promise(resolve=>release=resolve);
    return runtimeSend(message);
  };
  await f.dispatch('click',composer.send);f.standard(3,{text:'new request'});await f.mutate();
  assert.equal(typeof release,'function');
  assert.equal(f.bookmark(1).replyState.author,'assistant','storage is still the old completed reply');
  const record=await vm.runInContext('receivers.health(1)',f.context);
  assert.equal(record.invalidation.observed.author,'user');assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');
  assert.equal(panel.querySelector('.receiver-unavailable'),null);
  release();await f.advance(100);assert.equal(f.bookmark(1).replyState.author,'user');assert.equal(panel.querySelector('.reply-marker'),null);
});

test('0.4.26 accepts intact 0.4.25 collector receipts without a second injection',async()=>{
 const f=fixture();await f.service.scan();const before=f.calls.filter(c=>c.injection).length,send=f.browser.tabs.sendMessage;
 f.browser.tabs.sendMessage=async(...args)=>({...await send(...args),version:'0.4.25'});
 await f.service.changed(1);const r=(await f.service.snapshot())[0];assert.equal(r.status,'available');assert.equal(r.contentVersion,'0.4.25');
 assert.equal(f.calls.filter(c=>c.injection).length,before);
});
