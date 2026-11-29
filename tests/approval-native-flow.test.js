'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { contentFixture } = require('./chatgpt-fixture.cjs');
const { event, flush } = require('./dom-fixture.cjs');
const M = require('../model.js');
const executable = process.env.WORKBENCH_NATIVE_HOST;
const id = '11111111-2222-3333-4444-555555555555';
const other = '22222222-2222-3333-4444-555555555555';
const skip = !executable && 'Compile the candidate and set WORKBENCH_NATIVE_HOST.';
const record = (type, payload) => JSON.stringify({ timestamp: new Date().toISOString(), type, payload }) + '\n';
function frame(value) {
  const bytes = Buffer.from(JSON.stringify(value)), head = Buffer.alloc(4);
  head.writeUInt32LE(bytes.length); return Buffer.concat([head, bytes]);
}
function readFrames(stream, receive) {
  let buffer = Buffer.alloc(0);
  stream.on('data', data => {
    buffer = Buffer.concat([buffer, data]);
    while (buffer.length >= 4 && buffer.length >= buffer.readUInt32LE(0) + 4) {
      const length = buffer.readUInt32LE(0), message = JSON.parse(buffer.subarray(4, length + 4));
      buffer = buffer.subarray(length + 4); receive(message);
    }
  });
}
async function fixture(t) {
  const parent = process.env.WORKBENCH_TEST_OUTPUT || path.resolve(__dirname, '../codex-generated/approval-tests');
  fs.mkdirSync(parent, { recursive: true });
  const folder = fs.mkdtempSync(path.join(parent, 'approval-'));
  fs.mkdirSync(path.join(folder, 'sessions'));
  const rollout = path.join(folder, 'sessions', `rollout-2026-10-19T00-00-00-${id}.jsonl`);
  const config = path.join(folder, 'host-config.json');
  fs.writeFileSync(config, JSON.stringify({ codexHome: folder, desktopApproval: true }));
  const append = (...records) => fs.appendFileSync(rollout, records.join(''));
  append(record('session_meta', { id }), record('event_msg', { type: 'task_started', turn_id: 't1' }),
    record('response_item', { type: 'function_call', name: 'shell', arguments: 'PRIVATE-CONTENT' }));
  let revision = 1, owner = randomUUID(), connected = true, version = 11, runtime = 'active', turn = 't1', turnStatus = 'inProgress', requests = [], patchFirst = false, additionalThreads = false;
  const pipeName = `workbench-approval-test-${randomUUID()}`, sockets = new Set(), sent = [];
  const request = (requestId = 1, method = 'item/commandExecution/requestApproval', requestTurn = turn) => ({
    id: requestId, method, params: { threadId: id, turnId: requestTurn, itemId: `item-${requestId}`, command: 'PRIVATE-CONTENT' }
  });
  const server = net.createServer(socket => {
    sockets.add(socket); socket.on('close', () => sockets.delete(socket)); socket.on('error', () => {});
    readFrames(socket, message => {
      sent.push(message);
      if (!connected) { socket.destroy(); return; }
      if (message.method === 'initialize') {
        socket.write(frame({ type: 'response', method: 'initialize', requestId: message.requestId, resultType: 'success', result: { clientId: randomUUID() } })); return;
      }
      assert.equal(message.method, 'thread-stream-following-changed', 'observer never sends a decision or ownership request');
      if (!message.params.following || (!additionalThreads && message.params.conversationId !== id)) return;
      const snapshotId = message.params.conversationId;
      if (patchFirst) {
        patchFirst = false;
        socket.write(frame({ type: 'broadcast', method: 'thread-stream-state-changed', version, sourceClientId: owner,
          params: { hostId: 'local', conversationId: id, change: { type: 'patches', revision, baseRevision: revision - 1,
            patches: [{ op: 'replace', path: ['requests'], value: requests }] } } })); return;
      }
      socket.write(frame({ type: 'broadcast', method: 'thread-stream-state-changed', version, sourceClientId: owner,
        params: { hostId: 'local', conversationId: snapshotId, change: { type: 'snapshot', revision,
          conversationState: { id: snapshotId, hostId: 'local', resumeState: 'resumed', requests, turns: [],
            threadRuntimeStatus: { type: runtime, activeFlags: requests.length ? ['waitingOnApproval'] : [] },
            turnHistory: { kind: 'canonical', history: { entitiesByKey: { [`turn:${turn}`]: { turnId: turn, status: turnStatus, items: [{ text: 'PRIVATE-CONTENT' }] } },
              islands: [{ entries: [{ value: `turn:${turn}` }], newerBoundary: { status: 'exhausted' } }] } } } } } }));
    });
  });
  await new Promise(resolve => server.listen(`\\\\.\\pipe\\${pipeName}`, resolve));
  const children = [];
  t.after(async () => { for (const child of children) if (child.exitCode === null) child.kill(); for (const socket of sockets) socket.destroy(); await new Promise(resolve => server.close(resolve)); });
  function client() {
    const child = spawn(executable, ['--config', config], { windowsHide: true,
      env: { ...process.env, WORKBENCH_APPROVAL_TEST_MODE: '1', WORKBENCH_APPROVAL_TEST_PIPE: pipeName }, stdio: ['pipe', 'pipe', 'pipe'] });
    children.push(child);
    const port = { onMessage: event(), onDisconnect: event(), disconnect: () => child.stdin.end(), postMessage: request => child.stdin.write(frame(request)) };
    readFrames(child.stdout, message => { assert.equal(JSON.stringify(message).includes('PRIVATE-CONTENT'), false); port.onMessage.emit(message); });
    child.once('exit', () => port.onDisconnect.emit());
    return { child, port };
  }
  let serial = 0;
  function read(port, threadIds = [id]) {
    return new Promise((resolve, reject) => {
      const requestId = String(++serial), timer = setTimeout(() => reject(Error('host read timeout')), 3000);
      const receive = value => { if (value.requestId === requestId) { clearTimeout(timer); port.onMessage.removeListener(receive); resolve(value); } };
      port.onMessage.addListener(receive); port.postMessage({ version: 1, type: 'read', requestId, threadIds });
    });
  }
  return { client, read, append, request, sent, config, set(next = {}) {
    revision++; ({ revision = revision, owner = owner, connected = connected, version = version, runtime = runtime, turn = turn,
      turnStatus = turnStatus, requests = requests, patchFirst = patchFirst, additionalThreads = additionalThreads } = next);
  } };
}

test('candidate host observes desktop IPC approval lifecycle and rejects stale identities', { skip }, async t => {
  const c = await fixture(t), { port } = c.client();
  const phase = async expected => { const snapshot = await c.read(port); assert.equal(snapshot.threads[0].phase, expected); return snapshot; };
  await t.test('pending request fixture enables approval capability', async () => {
    c.set({ requests: [c.request()] }); const s = await phase('awaiting_permission'); assert.equal(s.capabilities.approval, true); assert.equal(s.capabilities.activeThread, false);
    assert.equal(s.approvalSource, 'available');
  });
  await t.test('approval clears before a long-running command finishes', async () => { c.set({ requests: [] }); await phase('generating'); });
  await t.test('resolved request cannot revive with a higher revision', async () => { c.set({ requests: [c.request()] }); await phase('generating'); });
  await t.test('alternating native batches preserve resolved IDs and revision watermarks', async () => {
    c.set({ revision: 100, requests: [c.request(60)] }); await phase('awaiting_permission');
    c.set({ revision: 101, requests: [] }); await phase('generating');
    await c.read(port, [other]);
    c.set({ revision: 102, requests: [c.request(60)] }); await phase('generating');
    c.set({ revision: 100, requests: [c.request(61)] });
    assert.equal((await phase('generating')).capabilities.approval, false);
    c.set({ revision: 103, requests: [] }); await phase('generating');
  });
  await t.test('denial and cancellation clear immediately at request removal', async () => {
    for (const n of [2, 3]) { c.set({ requests: [c.request(n)] }); await phase('awaiting_permission'); c.set({ requests: [] }); await phase('generating'); }
  });
  await t.test('patch notification triggers a full resnapshot before reporting pending', async () => {
    c.set({ requests: [c.request(20)], patchFirst: true }); await phase('awaiting_permission');
    c.set({ requests: [], patchFirst: true }); await phase('generating');
  });
  await t.test('multiple requests retain marker until all are resolved; typed IDs stay distinct', async () => {
    c.set({ requests: [c.request(4), c.request('4', 'item/fileChange/requestApproval')] }); await phase('awaiting_permission');
    c.set({ requests: [c.request('4', 'item/fileChange/requestApproval')] }); await phase('awaiting_permission');
    c.set({ requests: [] }); await phase('generating');
  });
  await t.test('permission requests are pending; ordinary tools and input questions are not approvals', async () => {
    c.set({ requests: [c.request(5, 'item/permissions/requestApproval')] }); await phase('awaiting_permission');
    c.set({ requests: [c.request(6, 'item/tool/requestUserInput'), c.request(7, 'item/tool/call')] }); await phase('generating');
  });
  await t.test('late previous-turn request cannot revive the question', async () => {
    c.append(record('event_msg', { type: 'task_started', turn_id: 't2' }), record('response_item', { type: 'function_call', name: 'shell' }));
    c.set({ requests: [c.request(8)] }); await phase('generating');
    c.set({ turn: 't2', requests: [c.request(9, 'item/commandExecution/requestApproval', 't1')] }); await phase('generating');
    c.set({ requests: [c.request(10, 'item/commandExecution/requestApproval', 't2')] }); await phase('awaiting_permission');
  });
  await t.test('new user message clears even before the desktop snapshot catches up', async () => {
    c.append(record('event_msg', { type: 'user_message', message: 'PRIVATE-CONTENT' })); await phase('generating');
    c.append(record('response_item', { type: 'function_call', name: 'shell' }));
  });
  await t.test('finished turn with a leftover request has no question', async () => { c.set({ runtime: 'idle', turnStatus: 'completed' }); await phase('generating'); });
  await t.test('matched final completion wins over a delayed active pending snapshot', async () => {
    c.append(record('response_item', { type: 'message', role: 'assistant', phase: 'final_answer' }),
      record('event_msg', { type: 'task_complete', turn_id: 't2' }));
    c.set({ runtime: 'active', turnStatus: 'inProgress', requests: [c.request(21, 'item/fileChange/requestApproval', 't2')] }); await phase('complete');
    c.append(record('event_msg', { type: 'task_started', turn_id: 't3' }), record('response_item', { type: 'function_call' }));
    c.set({ turn: 't3', requests: [] });
  });
  await t.test('no source, schema mismatch, and reconnect do not replay cached pending', async () => {
    c.set({ runtime: 'active', turnStatus: 'inProgress', requests: [c.request(22, 'item/commandExecution/requestApproval', 't3')] }); await phase('awaiting_permission');
    c.set({ connected: false }); const disconnected = await phase('generating'); assert.equal(disconnected.capabilities.approval, false); assert.equal(disconnected.approvalSource, 'unavailable');
    c.set({ connected: true, version: 12 }); const unsupported = await phase('generating'); assert.equal(unsupported.capabilities.approval, false); assert.equal(unsupported.approvalSource, 'unsupported-protocol');
    c.set({ version: 11, requests: [] }); await phase('generating');
    c.set({ revision: 1, runtime: 'active', turnStatus: 'inProgress', requests: [c.request(99)] });
    assert.equal((await phase('generating')).capabilities.approval, false);
    c.set({ owner: randomUUID(), revision: 1, requests: [] }); assert.equal((await phase('generating')).capabilities.approval, true);
  });
  await t.test('an unloaded second bookmark does not discard a loaded source', async () => {
    const s = await c.read(port, [id, other]); assert.equal(s.capabilities.approval, true); assert.equal(s.threads[1].phase, 'unknown');
  });
  await t.test('the companion-only opt-in is required; disabled source advertises false', async () => {
    const config = JSON.parse(fs.readFileSync(c.config));
    fs.writeFileSync(c.config, JSON.stringify({ ...config, desktopApproval: false }));
    const disabled = c.client(); const disabledSnapshot = await c.read(disabled.port); assert.equal(disabledSnapshot.capabilities.approval, false); assert.equal(disabledSnapshot.approvalSource, 'disabled');
    fs.writeFileSync(c.config, JSON.stringify(config));
  });
  assert.ok(c.sent.every(m => ['initialize', 'thread-stream-following-changed'].includes(m.method)));
});

test('approval cursor history retains 1024 recent threads and evicts the least recently requested', { skip }, async t => {
  const c = await fixture(t), { port } = c.client();
  c.set({ revision: 100, requests: [c.request(1)] });
  assert.equal((await c.read(port)).threads[0].phase, 'awaiting_permission');
  c.set({ revision: 101, requests: [], additionalThreads: true });
  assert.equal((await c.read(port)).threads[0].phase, 'generating');
  const ids = Array.from({ length: 1024 }, (_, i) => `${(i + 100).toString(16).padStart(8, '0')}-2222-3333-4444-555555555555`);
  for (let start = 0; start < 1023; start += 200) {
    assert.equal((await c.read(port, ids.slice(start, Math.min(start + 200, 1023)))).capabilities.approval, true);
  }
  c.set({ revision: 100, requests: [c.request(1)] });
  const retained = await c.read(port);
  assert.equal(retained.capabilities.approval, false);
  assert.equal(retained.threads[0].phase, 'generating');
  assert.equal((await c.read(port, [ids[1023]])).capabilities.approval, true);
  assert.equal((await c.read(port, [ids[1022]])).capabilities.approval, false, 'recent cursor retains its watermark');
  assert.equal((await c.read(port, [ids[0]])).capabilities.approval, true, 'oldest cursor was evicted at the capacity boundary');
});

test('candidate executable -> production background/model -> two panels: approval, resolution, red completion, disconnect', { skip }, async t => {
  const c = await fixture(t); let child, replies = 0;
  c.set({ requests: [c.request()] });
  let state = M.addBookmark(M.emptyState(), { url: `codex://threads/${id}`, title: '合成审批' });
  const f = await contentFixture({ initial: { sessionBookmarks: state }, startedAt: Date.now(), connectNative() {
    const connection = c.client(); child = connection.child; connection.port.onMessage.addListener(() => replies++); return connection.port;
  } });
  const panels = [await f.mountPanel({ nativeAPI: false }), await f.mountPanel({ nativeAPI: false })];
  const marker = panel => panel.querySelector(`[data-bookmark-id="codex:${id}"]`)?.querySelector('.reply-marker');
  async function expect(text) {
    for (let i = 0; i < 300; i++) { await flush(); if (panels.every(p => (marker(p)?.textContent || '') === text)) return; await new Promise(resolve => setTimeout(resolve, 10)); }
    assert.deepEqual(panels.map(p => marker(p)?.textContent || ''), [text, text]);
  }
  await expect('?'); assert.ok(replies > 0); assert.ok(panels.every(p => marker(p).classList.contains('permission-marker')));
  c.set({ requests: [] }); await f.advance(2000); await expect('');
  c.set({ requests: [c.request(2, 'item/fileChange/requestApproval')] }); await f.advance(2000); await expect('?');
  c.set({ requests: [], runtime: 'idle', turnStatus: 'completed' });
  c.append(record('event_msg', { type: 'item_completed', thread_id: id, turn_id: 't1', item: { type: 'ContextCompaction' } }),
    record('response_item', { type: 'message', role: 'assistant', phase: 'final_answer' }), record('event_msg', { type: 'task_complete', turn_id: 't1' }));
  await f.advance(2000); await expect('!');
  c.append(record('event_msg', { type: 'task_started', turn_id: 't2' }), record('response_item', { type: 'function_call' }));
  c.set({ turn: 't2', runtime: 'active', turnStatus: 'inProgress', requests: [c.request(3, 'item/commandExecution/requestApproval', 't2')] });
  await f.advance(2000); await expect('?');
  c.set({ connected: false }); await f.advance(2000); await expect('');
  c.set({ connected: true, requests: [c.request(4, 'item/commandExecution/requestApproval', 't2')] });
  await f.advance(2000); await expect('?'); child.kill(); await expect('');
  assert.ok(f.values.sessionBookmarks.bookmarks.every(b => !b.replyState), 'approval stays transient');
});
