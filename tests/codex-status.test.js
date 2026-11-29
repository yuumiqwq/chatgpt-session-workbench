const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../codex-status.js');
const a = '01a14671-fb79-7af2-95e8-68f634729e30';
const b = '01a14671-fb79-7af2-95e8-68f634729e31';
const now = 1792250000000;
function snapshot(request, changes = {}) {
  return { version: 1, type: 'snapshot', requestId: request.requestId, observedAt: now,
    activeThreadId: a, capabilities: { completion: true, approval: false, activeThread: false },
    threads: request.threadIds.map(threadId => ({ threadId, author: 'assistant', phase: 'complete' })), ...changes };
}
function event() {
  const listeners = new Set();
  return { addListener: fn => listeners.add(fn), emit: value => { for (const fn of listeners) fn(value); } };
}
function fixture(ids = [a], response) {
  const messages = [], ports = [];
  const browser = { runtime: { connectNative(name) {
    assert.equal(name, S.HOST);
    const port = { onMessage: event(), onDisconnect: event(), disconnected: false,
      disconnect() { this.disconnected = true; this.onDisconnect.emit(); },
      postMessage(request) { messages.push(request); queueMicrotask(() => response ? response(request, port) : port.onMessage.emit(snapshot(request))); }
    };
    ports.push(port); return port;
  } } };
  const state = { bookmarks: ids.map(id => ({ kind: 'codex', id: 'codex:' + id })) };
  const repository = { dispatch: async () => ({ state }) };
  return { messages, ports, state, service: S.createService({ browser, repository, now: () => now, timeoutMs: 30, idleMs: 1000 }) };
}
test('only correlated, recent, requested native observations qualify', () => {
  const request = { requestId: '1', threadIds: [a] };
  assert.throws(() => S.normalizeSnapshot(snapshot(request, { requestId: '2' }), request, now));
  assert.throws(() => S.normalizeSnapshot(snapshot(request, { observedAt: now - 16000 }), request, now));
  const result = S.normalizeSnapshot(snapshot(request, { threads: [
    { threadId: b, author: 'assistant', phase: 'complete' },
    { threadId: a, author: 'tool', phase: 'awaiting_permission' }
  ] }), request, now);
  assert.equal(result.activeThreadId, null);
  assert.deepEqual(result.threads, [{ threadId: a, author: 'tool', phase: 'unknown' }]);
});

test('native pending metadata survives only for unresolved reads',()=>{
  const request={requestId:'1',threadIds:[a]};
  const value=S.normalizeSnapshot(snapshot(request,{threads:[{threadId:a,author:null,phase:'unknown',pending:true}]}),request,now);
  assert.equal(value.threads[0].pending,true);
  const complete=S.normalizeSnapshot(snapshot(request,{threads:[{threadId:a,author:'assistant',phase:'complete',pending:true}]}),request,now);
  assert.equal(complete.threads[0].pending,undefined);
});

test('native source age and approval availability remain diagnostic metadata, not marker expiry', async () => {
  const request = { requestId: '1', threadIds: [a] }, updatedAt = now - 3 * 86400000;
  const result = S.normalizeSnapshot(snapshot(request, {
    hostVersion: '0.4.62.0', approvalSource: 'unavailable', privatePath: 'PRIVATE',
    threads: [{ threadId: a, author: 'assistant', phase: 'complete', updatedAt, text: 'PRIVATE' }]
  }), request, now);
  assert.equal(result.hostVersion, '0.4.62.0'); assert.equal(result.approvalSource, 'unavailable');
  assert.equal(result.threads[0].updatedAt, updatedAt);
  const state = { bookmarks: [{ kind: 'codex', id: 'codex:' + a }] };
  assert.equal(S.applyToState(state, result, now).bookmarks[0].replyState.phase, 'complete', 'old completion remains valid when the current read confirms it');
  const Diagnostics = require('../diagnostics.js'), M = require('../model.js');
  const report = await Diagnostics.collect({ browser: { runtime: {}, tabs: { query: async () => [] } },
    repository: { dispatch: async () => ({ state }) }, codexStatus: { read: async () => result }, model: M, now: () => now });
  assert.equal(report.codex.hostVersion, '0.4.62.0'); assert.equal(report.codex.approvalSource, 'unavailable');
  assert.equal(report.codex.threads[0].updatedAt, updatedAt);
  assert.doesNotMatch(JSON.stringify(report), /PRIVATE|privatePath|text/);
  const invalid = S.normalizeSnapshot(snapshot(request, { hostVersion: 'PRIVATE', approvalSource: 'PRIVATE',
    threads: [{ threadId: a, author: 'assistant', phase: 'complete', updatedAt: now + 10000 }] }), request, now);
  assert.equal(invalid.hostVersion, undefined); assert.equal(invalid.approvalSource, undefined);
  assert.equal(invalid.threads[0].updatedAt, undefined);
});
test('unsupported completion, approval and active-thread signals remain unknown', () => {
  const request = { requestId: '1', threadIds: [a] };
  const result = S.normalizeSnapshot(snapshot(request, { capabilities: {}, activeThreadId: a }), request, now);
  assert.equal(result.threads[0].phase, 'unknown'); assert.equal(result.activeThreadId, null);
  const supported = S.normalizeSnapshot(snapshot(request, {
    capabilities: { completion: true, approval: true, activeThread: true },
    threads: [{ threadId: a, author: 'tool', phase: 'awaiting_permission' }]
  }), request, now);
  assert.equal(supported.threads[0].phase, 'awaiting_permission'); assert.equal(supported.activeThreadId, a);
});
test('native observations affect Codex only and disconnect clears old markers without changing saved data', () => {
  const state = { bookmarks: [
    { id: 'codex:' + a, kind: 'codex', replyState: { author: 'assistant', phase: 'complete' } },
    { id: 'chatgpt:' + b, kind: 'chatgpt', replyState: { author: 'assistant', phase: 'complete' } },
    { id: 'dots:' + b, kind: 'dots' }
  ] };
  const result = S.applyToState(state, { connected: true, observedAt: now, threads: [{ threadId: a, author: 'user', phase: 'generating' }] }, now);
  assert.equal(result.bookmarks[0].replyState.author, 'user');
  assert.equal(result.bookmarks[1], state.bookmarks[1]); assert.equal(result.bookmarks[2], state.bookmarks[2]);
  assert.equal(S.applyToState(state).bookmarks[0].replyState, undefined);
  assert.equal(state.bookmarks[0].replyState.author, 'assistant');
});
test('simultaneous panel reads share one native request and absence of Codex avoids launching the host', async () => {
  const f = fixture();
  try {
    const [one, two] = await Promise.all([f.service.read(), f.service.read()]);
    assert.equal(one, two); assert.equal(one.threads[0].phase, 'complete');
    assert.equal(f.messages.length, 1); assert.equal(f.ports.length, 1);
    f.state.bookmarks = []; assert.equal((await f.service.read()).connected, false);
    assert.equal(f.messages.length, 1);
  } finally { f.service.destroy(); }
});

test('manual refresh waits for a pending poll then actively rereads every saved native thread', async () => {
  let release;
  const f = fixture([a, b], (request, port) => {
    const respond = () => port.onMessage.emit(snapshot(request));
    if (f.messages.length === 1) release = respond; else respond();
  });
  try {
    const first = f.service.read(), refreshed = f.service.refresh();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.messages.length, 1); release();
    assert.equal((await first).connected, true);
    assert.equal((await refreshed).threads.length, 2);
    assert.equal(f.messages.length, 2);
    assert.deepEqual(f.messages[1].threadIds, [a, b]);
    assert.equal(f.ports.length, 1);
  } finally { f.service.destroy(); }
});
test('native disconnection or missing response resolves to unknown and closes the port', async () => {
  for (const response of [(request, port) => port.onDisconnect.emit(), () => {}]) {
    const f = fixture([a], response);
    try {
      assert.deepEqual(await f.service.read(), S.emptySnapshot());
      assert.equal(f.ports[0].disconnected, true);
    } finally { f.service.destroy(); }
  }
});
test('large bookmark sets use bounded native messages without dropping later IDs', async () => {
  const ids = Array.from({ length: 401 }, (_, i) => '00000000-0000-0000-0000-' + i.toString(16).padStart(12, '0'));
  const f = fixture(ids);
  try {
    const result = await f.service.read();
    assert.deepEqual(f.messages.map(message => message.threadIds.length), [200, 200, 1]);
    assert.equal(result.threads.length, 401); assert.equal(result.threads.at(-1).threadId, ids.at(-1));
    assert.equal(f.ports.length, 1);
  } finally { f.service.destroy(); }
});
test('batch capability summaries preserve earlier verified signals without promoting unsupported later threads', async () => {
  const ids = [a, ...Array.from({ length: 200 }, (_, i) => '00000000-0000-0000-0000-' + i.toString(16).padStart(12, '0'))];
  const f = fixture(ids, (request, port) => port.onMessage.emit(snapshot(request, request.threadIds.includes(a) ? {
    capabilities: { completion: true, approval: true, activeThread: true }, activeThreadId: a,
    threads: request.threadIds.map(threadId => ({ threadId, author:'assistant', phase:threadId===a?'awaiting_permission':'complete' }))
  } : { capabilities: {}, activeThreadId: null })));
  try {
    const result = await f.service.read();
    assert.equal(f.messages.length, 2);
    assert.deepEqual(result.capabilities, {completion:true,approval:true,activeThread:true});
    assert.equal(S.isActive(result, 'codex:'+a, now), true);
    assert.equal(result.threads[0].phase, 'awaiting_permission');
    assert.equal(result.threads.at(-1).phase, 'unknown');
  } finally { f.service.destroy(); }
});

test('timeout and immediate transport failures respect reconnect cooldown', async () => {
  for (const failure of ['timeout', 'post', 'connect']) {
    let clock = now, connections = 0;
    const browser = { runtime: { connectNative() {
      connections++;
      if (failure === 'connect') throw Error('Unavailable');
      return { onMessage: event(), onDisconnect: event(), disconnect() { this.onDisconnect.emit(); },
        postMessage() { if (failure === 'post') throw Error('Broken transport'); } };
    } } };
    const service = S.createService({ browser, now: () => clock, timeoutMs: 5,
      repository: { dispatch: async () => ({ state: { bookmarks: [{ kind: 'codex', id: 'codex:' + a }] } }) } });
    try {
      assert.equal((await service.read()).connected, false);
      assert.equal(connections, 1);
      clock += 4999;
      assert.equal((await service.read()).connected, false);
      assert.equal(connections, 1, failure + ' should not launch another process during cooldown');
      clock += 1;
      await service.read();
      assert.equal(connections, 2);
    } finally { service.destroy(); }
  }
});

test('expired native snapshots clear both markers and active highlight', () => {
  const state = { bookmarks: [{ kind: 'codex', id: 'codex:' + a }] };
  const value = S.normalizeSnapshot(snapshot({ requestId: '1', threadIds: [a] }, {
    capabilities: { completion: true, approval: true, activeThread: true }
  }), { requestId: '1', threadIds: [a] }, now);
  assert.equal(S.isActive(value, 'codex:' + a, now), true);
  assert.equal(S.isActive(value, 'codex:' + a, now + S.MAX_AGE), false);
  assert.equal(S.applyToState(state, value, now + S.MAX_AGE).bookmarks[0].replyState, undefined);
  assert.equal(S.normalizeSnapshot(snapshot({ requestId: '1', threadIds: [a] }, {
    activeThreadId: b, capabilities: { activeThread: true }
  }), { requestId: '1', threadIds: [a] }, now).activeThreadId, null);
});

test('native sequence rollback, instance change and protocol downgrade invalidate the connection', async () => {
  for (const bad of [{ sequence: 1 }, { hostInstanceId: b, sequence: 2 }, { hostInstanceId: undefined, sequence: undefined }]) {
    let count = 0;
    const f = fixture([a], (request, port) => port.onMessage.emit(snapshot(request, {
      hostInstanceId: a, sequence: ++count, ...(count > 1 ? bad : {})
    })));
    try {
      assert.equal((await f.service.read()).connected, true);
      assert.equal((await f.service.read()).connected, false);
      assert.equal(f.ports[0].disconnected, true);
    } finally { f.service.destroy(); }
  }
});

test('a disconnect after response but before read completion cannot deliver a stale marker', async () => {
  const f = fixture([a], (request, port) => {
    port.onMessage.emit(snapshot(request)); port.onDisconnect.emit();
  });
  try { assert.equal((await f.service.read()).connected, false); }
  finally { f.service.destroy(); }
});

test('explicit setup probes connect with zero saved threads and share simultaneous requests', async () => {
  const f = fixture([], (request, port) => port.onMessage.emit(snapshot(request, {
    catalog: { threads: [{ threadId: a, title: '会话 A' }], nextOffset: null }
  })));
  try {
    assert.equal((await f.service.read()).connected, false);
    assert.equal(f.ports.length, 0);
    const [first, second] = await Promise.all([f.service.probe(), f.service.probe()]);
    assert.equal(first, second); assert.equal(first.connected, true);
    assert.deepEqual(first.catalog.threads, [{ threadId: a, title: '会话 A' }]);
    assert.deepEqual(f.messages[0].threadIds, []); assert.equal(f.messages.length, 1);
    assert.deepEqual(f.state.bookmarks, []);
  } finally { f.service.destroy(); }
});

test('retry after installation bypasses poll cooldown and still rejects a disconnected response', async () => {
  let installed = false, stale = false;
  const f = fixture([], (request, port) => {
    if (!installed) return port.onDisconnect.emit();
    port.onMessage.emit(snapshot(request));
    if (stale) port.onDisconnect.emit();
  });
  try {
    assert.equal((await f.service.probe()).connected, false);
    installed = true;
    assert.equal((await f.service.probe()).connected, true);
    assert.equal(f.ports.length, 2);
    stale = true;
    assert.equal((await f.service.probe()).connected, false);
    f.service.destroy();
    assert.equal((await f.service.probe()).connected, false);
  } finally { f.service.destroy(); }
});

test('catalog queries are correlated and validated without accepting unsolicited titles', async () => {
  const request = { requestId: '1', threadIds: [], catalog: { query: '', offset: 100 } };
  const catalog = { threads: [{ threadId: a, title: '会话' }], nextOffset: null };
  assert.equal(S.normalizeSnapshot(snapshot(request, { catalog }), { ...request, catalog: undefined }, now).catalog, undefined);
  for (const bad of [{ ...catalog, nextOffset: 100 }, { ...catalog, threads: [catalog.threads[0], catalog.threads[0]] },
    { ...catalog, threads: [{ threadId: '../private', title: 'bad' }] }, { ...catalog, threads: [{ threadId: a, title: '' }] }]) {
    assert.throws(() => S.normalizeSnapshot(snapshot(request, { catalog: bad }), request, now));
  }
  const f = fixture([]);
  try { await assert.rejects(f.service.probe({ offset: -1 })); await assert.rejects(f.service.probe({ query: 'a'.repeat(201) })); assert.equal(f.ports.length, 0); }
  finally { f.service.destroy(); }
});

test('post-install retry replaces a live old connection; ordinary probes reuse it', async () => {
  const f = fixture([]);
  try {
    await f.service.probe(); await f.service.probe(); assert.equal(f.ports.length, 1);
    await f.service.probe({ reconnect: true });
    assert.equal(f.ports.length, 2); assert.equal(f.ports[0].disconnected, true);
    assert.equal(f.ports[1].disconnected, false);
  } finally { f.service.destroy(); }
});
