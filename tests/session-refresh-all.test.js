'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../session-refresh.js');
const M = require('../model.js');
const { event } = require('./dom-fixture.cjs');
const version = require('../manifest.json').version;
const chat = n => `https://chatgpt.com/c/${String(n).padStart(8, '0')}-abcd-4000-8000-123456789abc`;
const codex = 'codex://threads/11111111-2222-3333-4444-555555555555';
const { fixture, counts } = require('./session-refresh-fixture.cjs');

test('all saved refresh includes closed bookmarks and rescans existing pages without reloading', async () => {
  const f = fixture();
  const result = await f.service.run();
  assert.deepEqual(counts(result), [2, 0, 0]);
  assert.equal(f.created.length, 1); assert.equal(R.pageId(f.created[0].url), R.pageId(chat(2)));
  assert.deepEqual(f.removed, [100]); assert.deepEqual(f.reloads, []);
  assert.ok(f.tabs.has(1));
  assert.deepEqual(result.details.find(d => d.id === M.normalizeURL(chat(1)).id).originalTabId, 1);
  assert.deepEqual(result.details.find(d => d.id === M.normalizeURL(chat(2)).id).createdTabId, 100);
});
test('all windows and categories retain ordinary targets, with one honest no-data Dots target and Codex reread', async () => {
  const f = fixture([chat(1), chat(2), 'https://chatgpt.com/dots/home', 'https://chatgpt.com/dots/home', codex], [chat(1), chat(2), chat(99)]);
  const result=await f.service.run({ scope: 'all', windowId: 1 });
  assert.deepEqual(counts(result), [3, 1, 0]);assert.equal(result.total,4);assert.equal(result.details.find(d=>d.kind==='dots').aliases.length,2);
  assert.equal(f.nativeReads(), 1); assert.equal(f.created.length, 1);assert.equal(f.removed.length,1);
  assert.ok(f.created.every(t => t.url.startsWith('https://')));
  assert.ok(f.probes.some(p => p.id === 2)); assert.ok(!f.probes.some(p => p.id === 3));
  await assert.rejects(f.service.run({ scope: 'current', windowId: 1 }));
});
test('temporary concurrency is bounded and failed initialization still closes all owned pages', async () => {
  const f = fixture(Array.from({ length: 9 }, (_, i) => chat(i + 1)), []);
  f.browser.tabs.sendMessage = async id => { if (id % 2) throw Error('receiver unavailable'); return { version, url: f.tabs.get(id).url, initialized: false }; };
  assert.deepEqual(counts(await f.service.run()), [0, 9, 0]);
  assert.ok(f.maximum() <= 4); assert.ok(f.maximum() >= 2);
  assert.equal(f.removed.length, 9); assert.equal(f.tabs.size, 0);
});
test('generating and approval stay on rescan; unavailable existing document reloads once and reports failure without acknowledgement', async () => {
  const f = fixture([chat(1), chat(2), chat(3)], [chat(1), chat(2), chat(3)]);
  const send = f.browser.tabs.sendMessage;
  f.browser.tabs.sendMessage = async (id, message) => {
    if (id === 3 || id >= 100) throw Error('receiver unavailable');
    const phase = id === 1 ? 'generating' : 'awaiting_permission';
    f.state.bookmarks.find(b => b.url === f.tabs.get(id).url).replyState.phase = phase;
    return { ...await send(id, message), replyState: { ...f.state.bookmarks.find(b=>b.id===R.pageId(f.tabs.get(id).url)).replyState } };
  };
  assert.deepEqual(counts(await f.service.run()), [2, 1, 0]);
  assert.deepEqual(f.reloads, []); assert.deepEqual(f.removed, [100]);
});

test('051 missing receiver preserves original and waits for an isolated current-version receipt', async () => {
  const f = fixture([chat(1)], [chat(1)]), send = f.browser.tabs.sendMessage;
  let afterReload = 0;
  f.browser.tabs.sendMessage = async (id, message) => {
    if (id === 1) throw Error('Could not establish connection. Receiving end does not exist.');
    const receipt = await send(id, message);
    afterReload++;
    if (afterReload === 1) return { ...receipt, version: '0.4.9' };
    if (afterReload === 2) return { ...receipt, initialized: false };
    return receipt;
  };
  const result = await f.service.run();
  assert.deepEqual(counts(result), [1, 0, 0]);
  assert.ok(afterReload >= 3); assert.deepEqual(f.reloads, []);
  assert.equal(result.details[0].method, 'isolated-rescan');
  assert.equal(f.created.length, 1); assert.deepEqual(f.removed, [100]); assert.ok(f.tabs.has(1));
});

test('051 receiver recovery rechecks original route, pending navigation and window before reload', async () => {
  for (const change of [tab => { tab.url = chat(2); }, tab => { tab.pendingUrl = chat(2); }, tab => { tab.windowId++; }]) {
    const f = fixture([chat(1)], [chat(1)]);
    f.browser.tabs.sendMessage = async (id, message) => {
      if (message.action === 'rescan') change(f.tabs.get(id));
      throw Error('receiver unavailable');
    };
    assert.deepEqual(counts(await f.service.run()), [0, 0, 1]);
    assert.deepEqual(f.reloads, []); assert.deepEqual(f.removed, []);
  }
});

test('059 unsafe preflight preserves the original and obtains a verified receipt in an owned page', async () => {
  const f = fixture([chat(1)], [chat(1)]), send = f.browser.tabs.sendMessage;
  f.browser.tabs.sendMessage = (id, message) => {
    if (id === 1 && message.action === 'rescan') throw Error('receiver unavailable');
    return send(id, message); // safeToReload:false includes a draft or otherwise unsafe document.
  };
  assert.deepEqual(counts(await f.service.run()), [1, 0, 0]);
  assert.deepEqual(f.reloads, []); assert.deepEqual(f.removed, [100]); assert.ok(f.tabs.has(1));
});

test('051 navigation after missing-receiver reload preserves existing tab without retry or old-URL update', async () => {
  const f = fixture([chat(1)], [chat(1)]), reload = f.browser.tabs.reload, send=f.browser.tabs.sendMessage;
  f.tabs.get(1).active=false;
  f.browser.tabs.sendMessage = async (...a) => ({...await send(...a),safeToReload:true});
  f.browser.tabs.reload = async id => { await reload(id); f.tabs.get(id).url = chat(2); };
  assert.deepEqual(counts(await f.service.run()), [0, 0, 1]);
  assert.deepEqual(f.reloads, [1]); assert.deepEqual(f.removed, []);
  assert.equal(f.tabs.get(1).url, chat(2));
});
test('concurrent clicks share a guard and later requests can run again', async () => {
  const f = fixture([chat(1)], []);
  let release; const gate = new Promise(resolve => { release = resolve; });
  const send = f.browser.tabs.sendMessage;
  f.browser.tabs.sendMessage = async (...args) => { await gate; return send(...args); };
  const first = f.service.run();
  assert.deepEqual(await f.service.run(), { busy: true }); release();
  assert.deepEqual(counts(await first), [1, 0, 0]);
  assert.deepEqual(counts(await f.service.run()), [1, 0, 0]);
});
test('navigation, version mismatch and adopted temporary tabs never close original user pages', async () => {
  const f = fixture([chat(1), chat(2)], [chat(1)]);
  f.tabs.get(1).pendingUrl = chat(3);
  f.browser.tabs.sendMessage = async id => { await f.service.adopt(id); f.tabs.get(id).active = true; return { version: '0.0.0', url: f.tabs.get(id).url }; };
  assert.deepEqual(counts(await f.service.run()), [0, 0, 2]);
  assert.deepEqual(f.removed, []); assert.deepEqual(f.reloads, []); assert.ok(f.tabs.has(1));
});
test('unavailable Codex and unreadable thread report failure or skip with no protocol navigation', async () => {
  const f = fixture([codex], []);
  f.codexStatus.refresh = async () => ({ connected: false, threads: [] });
  assert.deepEqual(counts(await f.service.run()), [0, 1, 0]);
  f.codexStatus.refresh = async () => ({ connected: true, threads: [{ threadId: codex.split('/').at(-1), author: null, phase: 'unknown' }] });
  assert.deepEqual(counts(await f.service.run()), [0, 0, 1]);
  assert.deepEqual(f.created, []);
});
test('an outdated document reloads only after an explicit safe receipt; route changes abort it', async () => {
  for (const changed of [false, true]) {
    const f = fixture([chat(1)], [chat(1)]);
    f.tabs.get(1).active=false;
    const send = f.browser.tabs.sendMessage;
    f.browser.tabs.sendMessage = async (id, message) => {
      if (f.reloads.length) return send(id, message);
      if (message.action === 'version' && changed) f.tabs.get(id).url = chat(2);
      return { version: '0.0.0', url: chat(1), safeToReload: message.action === 'version' };
    };
    assert.deepEqual(counts(await f.service.run()), changed ? [0, 0, 1] : [1, 0, 0]);
    assert.deepEqual(f.reloads, changed ? [] : [1]); assert.deepEqual(f.removed, []);
  }
});
test('temporary close failure retries only the created tab, and permanent failure is counted', async () => {
  for (const permanent of [false, true]) {
    const f = fixture([chat(1)], []), remove = f.browser.tabs.remove;
    let calls = 0;
    f.browser.tabs.remove = async id => { calls++; if (permanent || calls === 1) throw Error('remove failed'); return remove(id); };
    const result = await f.service.run();
    assert.deepEqual(counts(result), permanent ? [0, 1, 0] : [1, 0, 0]);
    assert.equal(calls, permanent ? 3 : 2);
    if (permanent) assert.equal(result.details[0].reason, 'temporary-close-failed');
  }
});
test('a legacy bound Dots bookmark retains its binding and fails without a real unread receipt', async () => {
  const f = fixture(['https://chatgpt.com/dots/home'], []);
  f.state.bookmarks[0].binding = { contextId: 'sha256:' + 'a'.repeat(64) };
  const before = structuredClone(f.state);
  assert.deepEqual(counts(await f.service.run({windowId:1})), [0, 1, 0]);
  assert.deepEqual(f.state, before);assert.equal(f.removed.length,1);
});
module.exports = { fixture, chat, counts };

test('049 regression: transient tabs.get errors must not leave an inactive temporary tab behind', async () => {
  const f = fixture([chat(1)], []), get = f.browser.tabs.get;
  let reads = 0;
  f.browser.tabs.get = async id => {
    if (++reads >= 3) throw Error('temporary browser API failure');
    return get(id);
  };
  const result = await f.service.run();
  assert.equal(f.tabs.size, 0, 'a rejected get is not evidence that the created tab was closed');
  assert.deepEqual(f.removed, [100]);
  assert.deepEqual(result.cleanup, { created: 1, closed: 1, retained: 0, failed: 0, leakedTabIds: [] });
});

test('049 regression: close failure plus get failure reports the leaked ID instead of success', async () => {
  const f = fixture([chat(1)], []), get = f.browser.tabs.get;
  let reads = 0, closes = 0;
  f.browser.tabs.get = async id => { if (++reads >= 3) throw Error('get unavailable'); return get(id); };
  f.browser.tabs.remove = async () => { closes++; throw Error('remove unavailable'); };
  const result = await f.service.run();
  assert.deepEqual(counts(result), [0, 1, 0]);
  assert.equal(closes, 3);
  assert.deepEqual(result.cleanup, { created: 1, closed: 0, retained: 0, failed: 1, leakedTabIds: [100] });
});

test('058 regression: trusted document interaction retains ownership after leaving the tab', async () => {
  const f = fixture([chat(1)], []), send = f.browser.tabs.sendMessage;
  f.browser.tabs.sendMessage = async (...args) => {
    await f.service.adopt(args[0]);
    f.tabs.get(args[0]).active = false;
    return send(...args);
  };
  const result = await f.service.run();
  assert.deepEqual(counts(result), [0, 0, 1]);
  assert.deepEqual(f.removed, []);
  assert.equal(result.cleanup.retained, 1);
});

test('049 existing idle pages reload once; temporary pages load once without reload', async () => {
  const f = fixture(), send = f.browser.tabs.sendMessage;
  f.tabs.get(1).active=false;
  f.browser.tabs.sendMessage = async (...args) => ({ ...await send(...args), safeToReload: true });
  const result = await f.service.run();
  assert.deepEqual(counts(result), [2, 0, 0]);
  assert.deepEqual(f.reloads, [1]);
  assert.deepEqual(f.removed, [100]);
});

test('049 temporary loading document without DOM readiness proof cannot succeed or close early', async () => {
  const f = fixture([chat(1)], []), create = f.browser.tabs.create, send = f.browser.tabs.sendMessage, remove=f.browser.tabs.remove;
  let loadingProbes = 0;
  f.browser.tabs.create = async options => {
    const tab = await create(options); f.tabs.get(tab.id).status = 'loading';
    setTimeout(() => { if (f.tabs.has(tab.id)) f.tabs.get(tab.id).status = 'complete'; }, 15);
    return tab;
  };
  f.browser.tabs.sendMessage = async (...args) => {
    if (f.tabs.get(args[0]).status !== 'complete') loadingProbes++;
    return send(...args);
  };
  f.browser.tabs.remove=async id=>{assert.equal(f.tabs.get(id).status,'complete','unproven loading document was not accepted');return remove(id);};
  assert.deepEqual(counts(await f.service.run()), [1, 0, 0]);
  assert.ok(loadingProbes > 0,'probe the committed collector instead of waiting for every resource');
  assert.deepEqual(f.removed, [100]);
});

test('049 success, receiver rejection, hanging receiver, navigation and background errors always clean owned tabs', async () => {
  for (const mode of ['success', 'no-receiver', 'timeout', 'navigation', 'background-error']) {
    const f = fixture([chat(1)], []), send = f.browser.tabs.sendMessage, get = f.browser.tabs.get;
    if (mode === 'no-receiver') f.browser.tabs.sendMessage = async () => { throw Error('no receiver'); };
    if (mode === 'timeout') f.browser.tabs.sendMessage = () => new Promise(() => {});
    if (mode === 'navigation') f.browser.tabs.sendMessage = async (...args) => { const reply = await send(...args); f.tabs.get(args[0]).url = 'https://chatgpt.com/auth/login'; return reply; };
    if (mode === 'background-error') { let reads = 0; f.browser.tabs.get = id => { if (++reads === 1) throw Error('background error'); return get(id); }; }
    const result = await f.service.run();
    assert.deepEqual(counts(result), mode === 'success' ? [1, 0, 0] : [0, 1, 0], mode);
    assert.deepEqual(result.cleanup, { created: 1, closed: 1, retained: 0, failed: 0, leakedTabIds: [] }, mode);
    assert.deepEqual(f.reloads, []); assert.equal(f.tabs.size, 0);
  }
});

test('049 no data and unknown state skip without clearing saved bookmarks', async () => {
  for (const initialized of [false, true]) {
    const f = fixture([chat(1)], []), before = structuredClone(f.state);
    f.browser.tabs.sendMessage = async id => ({ version, url: f.tabs.get(id).url, id: R.pageId(chat(1)),
      initialized, noData: true, replyState: { author: 'assistant', phase: 'unknown' } });
    const result = await f.service.run();
    assert.deepEqual(counts(result), [0, 0, 1]); assert.equal(result.details[0].reason, 'no-data');
    assert.equal(result.cleanup.closed, 1); assert.deepEqual(f.state, before);
  }
});

test('049 active generation or approval overrides a conflicting reload receipt', async () => {
  for (const phase of ['generating', 'awaiting_permission']) {
    const f = fixture([chat(1)], [chat(1)]), send = f.browser.tabs.sendMessage;
    f.state.bookmarks[0].replyState.phase = phase;
    f.browser.tabs.sendMessage = async (...args) => ({ ...await send(...args), safeToReload: true, replyState: { ...f.state.bookmarks[0].replyState } });
    assert.deepEqual(counts(await f.service.run()), [1, 0, 0]);
    assert.deepEqual(f.reloads, []); assert.deepEqual(f.removed, []);
  }
});

test('049 legacy reliable rescans are accepted when the existing document cannot safely reload', async () => {
  for (const version of ['0.4.24', '0.4.25', '0.4.26']) {
  const f = fixture([chat(1)], [chat(1)]), send = f.browser.tabs.sendMessage;
  f.browser.tabs.sendMessage = async (...args) => ({ ...await send(...args), version });
  assert.deepEqual(counts(await f.service.run()), [1, 0, 0]); assert.deepEqual(f.reloads, []);
  }
});

test('Dots aliases share one failed target and one cleanup when no count receiver exists', async () => {
    const f = fixture(['https://chatgpt.com/dots/home', 'https://chatgpt.com/dots/home'], []);
    const result = await f.service.run({windowId:1});
    assert.deepEqual(counts(result), [0, 1, 0]);
    assert.equal(result.details.length, 1);assert.equal(result.details[0].aliases.length,2);
    assert.equal(result.cleanup.closed, 1);assert.equal(f.created.length,1);
});

test('049 permanent cleanup failures limit total temporary tabs to four and expose all leaked IDs', async () => {
  const f = fixture(Array.from({ length: 12 }, (_, i) => chat(i + 1)), []);
  f.browser.tabs.remove = async () => { throw Error('remove failed'); };
  const result = await f.service.run();
  assert.deepEqual(counts(result), [0, 4, 8]); assert.equal(f.maximum(), 4);
  assert.deepEqual(result.cleanup, { created: 4, closed: 0, retained: 0, failed: 4, leakedTabIds: [100, 101, 102, 103] });
});

test('049 user-closed temporary pages count cleanup separately and leave original pages untouched', async () => {
  const f = fixture([chat(1), chat(2)], [chat(1)]), send = f.browser.tabs.sendMessage;
  f.browser.tabs.sendMessage = async (...args) => {
    if (args[0] === 100) { f.tabs.delete(100); await f.browser.tabs.onRemoved.emit(100); throw Error('user closed'); }
    return send(...args);
  };
  const result = await f.service.run();
  assert.deepEqual(counts(result), [1, 1, 0]); assert.equal(result.cleanup.closed, 1);
  assert.deepEqual(f.removed, []); assert.ok(f.tabs.has(1));
});

test('049 creation failure and native exceptions release the busy guard for later requests', async () => {
  const f = fixture([chat(1), codex], []), create = f.browser.tabs.create;
  f.browser.tabs.create = async () => { throw Error('create failed'); };
  f.codexStatus.refresh = async () => { throw Error('native failed'); };
  assert.deepEqual(counts(await f.service.run()), [0, 2, 0]);
  f.browser.tabs.create = create;
  assert.deepEqual(counts(await f.service.run()), [1, 1, 0]);
  assert.equal(f.removed.length, 1);
});

test('049 duplicate open pages refresh once each but count only one bookmark', async () => {
  const f = fixture([chat(1)], [chat(1), chat(1)]), send = f.browser.tabs.sendMessage;
  for(const t of f.tabs.values())t.active=false;
  f.browser.tabs.sendMessage = async (...args) => ({ ...await send(...args), safeToReload: true });
  const result = await f.service.run();
  assert.deepEqual(counts(result), [1, 0, 0]);
  assert.deepEqual(f.reloads, [1, 2]); assert.deepEqual(f.created, []); assert.deepEqual(f.removed, []);
  assert.deepEqual(result.details[0].originalTabIds, [1, 2]);
});

test('058 same conversation canonicalization between reads is accepted', async () => {
  const f = fixture([chat(1)], []), send = f.browser.tabs.sendMessage;
  f.browser.tabs.sendMessage = async (...args) => {
    const receipt = await send(...args);
    f.tabs.get(args[0]).url = chat(1) + '?model=test#tail';
    return receipt;
  };
  assert.deepEqual(counts(await f.service.run()), [1, 0, 0]);
  assert.equal(f.tabs.size, 0);
});
test('058 automatic active flag and activation event do not prove user takeover', async () => {
  const f = fixture([chat(1)], []), create = f.browser.tabs.create;
  f.browser.tabs.create = async options => {
    const tab = await create(options); f.tabs.get(tab.id).active = true;
    f.browser.tabs.onActivated.emit({tabId:tab.id,windowId:1}); return tab;
  };
  assert.deepEqual(counts(await f.service.run()), [1, 0, 0]);
  assert.equal(f.tabs.size, 0);
});
test('058 final result persists per-item identity, source type and cleanup', async () => {
  const f = fixture([chat(1)], []);
  const result = await f.service.run();
  const saved = f.saved.sessionBookmarksRefresh;
  assert.equal(saved.status, 'complete');
  assert.equal(saved.details[0].kind, 'chatgpt');
  assert.equal(saved.details[0].createdTabId, result.details[0].createdTabId);
  assert.equal(saved.details[0].cleanup, 'closed');
});
test('058 restart recovers journal-owned pages without running original pages again', async () => {
  const f = fixture([chat(1)], [chat(1)]);
  f.browser.storage.local.get = async () => structuredClone(f.saved);
  f.saved.sessionBookmarksRefresh = { schema:1,runId:'test058',status:'running',details:[],leases:[{tabId:100,marker:'#workbench-refresh-test058-0',windowId:1}],intents:[] };
  f.tabs.set(100,{id:100,windowId:1,url:chat(2)+'#workbench-refresh-test058-0',active:false});
  f.created.push({id:100});
  const service = R.createService({browser:f.browser,repository:{},codexStatus:{},timeoutMs:70,pollMs:2});
  await service.recover();
  assert.equal(f.tabs.has(100),false); assert.equal(f.tabs.has(1),true);
  assert.equal(f.saved.sessionBookmarksRefresh.status,'interrupted');
  assert.deepEqual(f.reloads,[]);
});
test('058 initial empty URL with a pending marked conversation waits for navigation', async () => {
  const f = fixture([chat(1)], []), create = f.browser.tabs.create;
  f.browser.tabs.create = async options => {
    const tab = await create(options), live = f.tabs.get(tab.id);
    live.pendingUrl = options.url; live.url = 'about:blank';
    setTimeout(() => { live.url = live.pendingUrl; delete live.pendingUrl; }, 10);
    return tab;
  };
  assert.deepEqual(counts(await f.service.run()), [1,0,0]);
});

test('058 interrupted creation intent closes its marker and accounts for its bookmark', async () => {
  const f = fixture([chat(1)], []);
  f.saved.sessionBookmarksRefresh = { schema:1,runId:'test058',status:'running',details:[{id:f.state.bookmarks[0].id,kind:'chatgpt',result:'pending'}],leases:[],intents:[{marker:'#workbench-refresh-test058-0',ids:[f.state.bookmarks[0].id]}] };
  f.tabs.set(100,{id:100,windowId:1,url:chat(1)+'#workbench-refresh-test058-0',active:true}); f.created.push({id:100});
  await f.service.recover();
  assert.equal(f.tabs.size,0); assert.equal(f.saved.sessionBookmarksRefresh.details[0].createdTabId,100);
  assert.equal(f.saved.sessionBookmarksRefresh.details[0].cleanup,'closed');
  assert.equal(f.saved.sessionBookmarksRefresh.failed,1);
});
test('058 durable takeover and unverified browser restart ownership remain separate', async () => {
  for (const adopted of [false,true]) {
    const f=fixture([chat(1)],[]);
    f.saved.sessionBookmarksRefresh={schema:1,runId:'test058',status:'running',details:[],leases:[{tabId:100,windowId:1,marker:'#workbench-refresh-test058-0',adopted}],intents:[]};
    f.tabs.set(100,{id:100,windowId:1,url:chat(99),active:false});
    await f.service.recover();
    assert.equal(f.tabs.has(100),true);
    assert.equal(f.saved.sessionBookmarksRefresh.recovery[0].cleanup,adopted?'retained':'ownership-unverified');
  }
});
test('058 worker restart uses session ownership even when account redirect stripped the marker', async () => {
  const f=fixture([chat(1)],[]);
  f.browser.storage.session={get:async()=>({sessionBookmarksRefresh:{runId:'test058'}})};
  f.saved.sessionBookmarksRefresh={schema:1,runId:'test058',status:'running',details:[],leases:[{tabId:100,windowId:1,marker:'#workbench-refresh-test058-0'}],intents:[]};
  f.tabs.set(100,{id:100,windowId:1,url:'https://chatgpt.com/auth/login',active:true});f.created.push({id:100});
  await f.service.recover(); assert.equal(f.tabs.size,0);
});

test('058 known storage revision conflict is distinguishable from a missing receiver', async () => {
  const f=fixture([chat(1)],[]),send=f.browser.tabs.sendMessage;
  f.browser.tabs.sendMessage=async(...args)=>({...await send(...args),initialized:false,stateConflict:true,storedRevision:8});
  const result=await f.service.run();
  assert.deepEqual(counts(result),[0,0,1]);assert.equal(result.details[0].reason,'state-conflict');
  assert.equal(result.details[0].observation.storedRevision,8);assert.equal(result.cleanup.closed,1);
});
