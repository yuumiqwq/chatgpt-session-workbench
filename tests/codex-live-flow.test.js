'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { contentFixture, chat } = require('./chatgpt-fixture.cjs');
const { event, flush } = require('./dom-fixture.cjs');
const M = require('../model.js');
const id = '11111111-2222-3333-4444-555555555555';
const other = '22222222-2222-3333-4444-555555555555';
const row = (panel, thread = id) => panel.querySelector(`[data-bookmark-id="codex:${thread}"]`);
const marker = (panel, thread = id) => row(panel, thread)?.querySelector('.reply-marker')?.textContent || '';
function initial() {
  let state = M.emptyState();
  for (const thread of [id, other]) state = M.addBookmark(state, { url: `codex://threads/${thread}`, title: thread === id ? '合成 Codex' : '其他 Codex' });
  state = M.addBookmark(state, { url: chat(1), title: '普通 Chat' });
  return { sessionBookmarks: state };
}
async function waitFor(predicate) {
  for (let i = 0; i < 200; i++) {
    await flush();
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.ok(predicate(), 'native background panel flow timed out');
}

// These capabilities are an explicit transport contract fixture. The shipped
// rollout host does not claim to observe desktop selection or pending approval.
async function contractFixture(panelOptions) {
  let f, port, sequence = 0, phase = 'complete', author = 'assistant', active = id, enabled = true, hold = false, held;
  const requestLog = [];
  function connectNative() {
    port = { onMessage: event(), onDisconnect: event(),
      disconnect() { this.onDisconnect.emit(); },
      postMessage(request) {
        requestLog.push(request);
        const snapshot = { version: 1, type: 'snapshot', requestId: request.requestId,
          observedAt: f?.now() || Date.now(), hostInstanceId: id, sequence: ++sequence,
          capabilities: { completion: true, activeThread: enabled, approval: enabled }, activeThreadId: active,
          threads: request.threadIds.map(threadId => ({ threadId,
            author: threadId === id ? author : null,
            phase: threadId === id ? phase : 'unknown' })) };
        if (hold) held = () => port.onMessage.emit(snapshot);
        else queueMicrotask(() => port.onMessage.emit(snapshot));
      } };
    return port;
  }
  f = await contentFixture({ initial: initial(), connectNative, startedAt: Date.now() });
  const panels = [await f.mountPanel(panelOptions), await f.mountPanel(panelOptions)];
  return { f, panels, requestLog, port: () => port,
    set(next) { ({ phase = phase, author = author, active = active, enabled = enabled, hold = hold } = next); },
    release: () => held?.(), tick: async () => { await f.advance(2000); await flush(); } };
}

test('approval and completion render in both panels without native selection setting the outline', async () => {
  const c = await contractFixture();
  for (const panel of c.panels) {
    assert.equal(row(panel).classList.contains('tab-active'), false);
    assert.equal(row(panel).classList.contains('tab-open'), false);
    assert.equal(marker(panel), '!'); assert.equal(marker(panel, other), '');
    assert.equal(row(panel, other).classList.contains('tab-active'), false);
  }
  c.set({ phase: 'awaiting_permission', active: other }); await c.tick();
  for (const panel of c.panels) {
    assert.equal(marker(panel), '?'); assert.equal(row(panel).classList.contains('tab-active'), false);
    assert.equal(row(panel, other).classList.contains('tab-active'), false);
    assert.equal(marker(panel, other), '');
  }
  for (const resolution of ['approved', 'denied']) {
    c.set({ author: 'tool', phase: resolution === 'approved' ? 'generating' : 'unknown' }); await c.tick();
    assert.equal(marker(c.panels[0]), '', resolution + ' clears permission when the source reports resolution');
    c.set({ phase: 'awaiting_permission' }); await c.tick();
    assert.equal(marker(c.panels[0]), '?');
  }
  c.set({ phase: 'complete', author: 'assistant' }); await c.tick(); assert.equal(marker(c.panels[0]), '!');
  c.set({ phase: 'generating', author: 'user', active: id }); await c.tick();
  for (const panel of c.panels) {
    assert.equal(marker(panel), '');
    assert.equal(row(panel).classList.contains('tab-open'),false);
    assert.equal(row(panel).classList.contains('tab-active'),false);
  }
  assert.ok(c.f.values.sessionBookmarks.bookmarks.every(b => b.kind !== 'codex' || !b.replyState), 'native state is transient');
  c.port().onDisconnect.emit();
});

test('panel requests completed Codex state through background without owning a native API', async () => {
  const c = await contractFixture({ nativeAPI: false });
  assert.ok(c.requestLog.length > 0);
  assert.equal(marker(c.panels[0]), '!'); assert.equal(marker(c.panels[1]), '!');
  c.port().onDisconnect.emit();
});

test('unsupported capabilities do not display invented active or permission states', async () => {
  const c = await contractFixture();
  c.set({ enabled: false, phase: 'awaiting_permission' }); await c.tick();
  for (const panel of c.panels) {
    assert.equal(marker(panel), ''); assert.equal(row(panel).classList.contains('tab-active'), false);
  }
  c.port().onDisconnect.emit();
});

test('opening and closing Codex is shared across panels and independent of reply state', async () => {
  const c = await contractFixture();
  const before=structuredClone(c.f.values.sessionBookmarks);
  const isOpen = panel => row(panel).classList.contains('tab-open');
  const close = panel => row(panel).querySelector('.close-tab');
  c.set({phase:'generating',author:'user'}); await c.tick();
  assert.ok(c.panels.every(panel => !isOpen(panel) && close(panel).disabled));
  const link = row(c.panels[0]).querySelector('.bookmark-link');
  assert.equal(link.href,`codex://threads/${id}`);
  await link.click(); await flush();
  assert.ok((await c.f.chrome.storage.session.get('sessionBookmarksOpenedCodex')).sessionBookmarksOpenedCodex?.length,
    c.panels[0].getElementById('status').textContent);
  await waitFor(() => c.panels.every(isOpen));
  const restored=await c.f.mountPanel();
  await waitFor(() => isOpen(restored));
  for (const [phase, author] of [['complete','assistant'],['awaiting_permission','tool'],['generating','user']]) {
    c.set({phase,author}); await c.tick();
    for (const panel of [...c.panels,restored]) {
      assert.equal(isOpen(panel),true);
      assert.equal(row(panel).classList.contains('tab-active'),false);
      assert.equal(row(panel).querySelector('.bookmark-link').getAttribute('aria-current'),null);
      assert.equal(close(panel).disabled,false);
      assert.equal(row(panel,other).classList.contains('tab-open'),false);
    }
  }
  await close(c.panels[1]).click();
  await waitFor(() => [...c.panels,restored].every(panel => !isOpen(panel) && close(panel).disabled));
  assert.deepEqual(c.f.values.sessionBookmarks,before);
  c.port().onDisconnect.emit(); await flush();
});

test('unchanged native observations renew freshness without replacing focused panel rows', async () => {
  const c = await contractFixture();
  const original = row(c.panels[0]); original.querySelector('.bookmark-link').focus();
  const focused = c.panels[0].activeElement;
  for (let i = 0; i < 8; i++) await c.tick();
  assert.equal(row(c.panels[0]), original); assert.equal(c.panels[0].activeElement, focused);
  assert.equal(marker(c.panels[0]), '!');
  c.port().onDisconnect.emit();
});

test('native disconnect immediately clears both panels and a delayed completed snapshot cannot restore them', async () => {
  const c = await contractFixture();
  c.set({ hold: true }); await c.tick();
  c.port().onDisconnect.emit(); await flush();
  for (const panel of c.panels) {
    assert.equal(marker(panel), ''); assert.equal(row(panel).classList.contains('tab-active'), false);
  }
  await c.release(); await flush();
  assert.equal(marker(c.panels[0]), ''); assert.equal(marker(c.panels[1]), '');
});

test('a hidden panel expires its cached Codex state even while requests are suspended', async () => {
  const c = await contractFixture();
  c.panels.forEach(panel => { panel.hidden = true; });
  await c.f.advance(15000);
  for (const panel of c.panels) {
    assert.equal(marker(panel), ''); assert.equal(row(panel).classList.contains('tab-active'), false);
  }
  c.port().onDisconnect.emit();
});

test('compiled rollout host -> production background/model -> live panels: completed turn, new user, disconnect, Chat regression',
  { skip: !process.env.WORKBENCH_NATIVE_HOST && 'Set WORKBENCH_NATIVE_HOST to test the compiled companion.' }, async t => {
  const executable = process.env.WORKBENCH_NATIVE_HOST;
  const parent = process.env.WORKBENCH_TEST_OUTPUT || path.resolve(__dirname, '../codex-generated/task-043/integration');
  fs.mkdirSync(parent, { recursive: true });
  const directory = fs.mkdtempSync(path.join(parent, 'flow-'));
  const sessions = path.join(directory, 'sessions'); fs.mkdirSync(sessions);
  const filename = path.join(sessions, `rollout-2026-10-18T00-00-00-${id}.jsonl`), config = path.join(directory, 'host-config.json');
  fs.writeFileSync(config, JSON.stringify({ version: 1, codexHome: directory }));
  const record = (type, payload) => JSON.stringify({ timestamp: new Date().toISOString(), type, payload }) + '\n';
  const item = (kind, turn, phase) => record('event_msg', { type: 'item_completed', thread_id: id, turn_id: turn,
    item: { type: kind, id: kind + turn, phase, content: ['PRIVATE-FIXTURE-CONTENT'] } });
  fs.writeFileSync(filename, record('session_meta', { id }) + record('event_msg', { type: 'task_started', turn_id: 't1' }));
  let child, port, replies = 0, requested = 0;
  function connectNative() {
    child = spawn(executable, ['--config', config], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let buffer = Buffer.alloc(0);
    port = { onMessage: event(), onDisconnect: event(), disconnect() { child.stdin.end(); },
      postMessage(request) {
        requested++;
        const bytes = Buffer.from(JSON.stringify(request)), header = Buffer.alloc(4); header.writeUInt32LE(bytes.length);
        child.stdin.write(Buffer.concat([header, bytes]));
      } };
    child.stdout.on('data', data => {
      buffer = Buffer.concat([buffer, data]);
      while (buffer.length >= 4 && buffer.length >= buffer.readUInt32LE(0) + 4) {
        const size = buffer.readUInt32LE(0), snapshot = JSON.parse(buffer.subarray(4, size + 4)); buffer = buffer.subarray(size + 4);
        assert.equal(snapshot.capabilities.activeThread, false); assert.equal(snapshot.capabilities.approval, false);
        assert.equal(snapshot.activeThreadId, null); assert.equal(JSON.stringify(snapshot).includes('PRIVATE-FIXTURE-CONTENT'), false);
        replies++; port.onMessage.emit(snapshot);
      }
    });
    child.once('exit', () => port.onDisconnect.emit());
    return port;
  }
  t.after(() => { if (child?.exitCode === null) child.kill(); });
  let chatAssistant;
  const f = await contentFixture({ initial: initial(), connectNative, startedAt: Date.now(), beforeStart(g) {
    g.standard(1, { author: 'user' }); chatAssistant = g.standard(2, { author: 'assistant', phase: 'in_progress' }); g.composer('下一条');
  } });
  const panels = [await f.mountPanel({ nativeAPI: false }), await f.mountPanel()];
  await waitFor(() => replies > 0); await f.advance(100); await f.advance(300);
  chatAssistant.message.setAttribute('data-message-status', 'complete'); await f.mutate(); await f.advance(300);
  const chatMarker = () => panels[0].querySelector(`[data-bookmark-id="${M.normalizeURL(chat(1)).id}"]`).querySelector('.reply-marker');
  assert.equal(chatMarker()?.textContent, '!'); assert.equal(marker(panels[0]), '');
  await waitFor(() => requested === replies);
  fs.appendFileSync(filename, record('event_msg', { type: 'item_completed', thread_id: id, turn_id: 't1',
    item: { type: 'SubAgentActivity', kind: 'completed', agent_thread_id: other } }));
  const beforeActivity = replies;
  await f.advance(2000); await waitFor(() => replies > beforeActivity && requested === replies);
  assert.equal(marker(panels[0]), ''); assert.equal(marker(panels[1]), '');
  fs.appendFileSync(filename, item('ContextCompaction', 't1') + item('AgentMessage', 't1', 'final_answer')
    + record('response_item', { type: 'message', role: 'assistant', phase: 'final_answer' })
    + record('event_msg', { type: 'task_complete', turn_id: 't1' })
    + record('event_msg', { type: 'thread_settings_applied', thread_id: id }));
  await f.advance(2000); await waitFor(() => marker(panels[0]) === '!' && marker(panels[1]) === '!');
  assert.equal(row(panels[0]).classList.contains('tab-active'), false); assert.equal(marker(panels[0], other), '');
  fs.appendFileSync(filename, record('event_msg', { type: 'task_started', turn_id: 't2' }) + item('UserMessage', 't2'));
  await f.advance(2000); await waitFor(() => marker(panels[0]) === '' && marker(panels[1]) === '');
  assert.equal(chatMarker()?.textContent, '!');
  f.standard(3, { author: 'user', text: '下一条' }); await f.mutate();
  assert.equal(chatMarker(), null, 'ordinary Chat new user clears without panel reload');
  await waitFor(() => requested === replies);
  fs.appendFileSync(filename, item('AgentMessage', 't2', 'final_answer') + record('event_msg', { type: 'task_complete', turn_id: 't2' }));
  await f.advance(2000); await waitFor(() => marker(panels[0]) === '!');
  fs.appendFileSync(filename, record('event_msg', { type: 'thread_settings_applied', thread_id: id }));
  await f.advance(2000); await waitFor(() => requested === replies);
  assert.equal(marker(panels[0]), '!'); assert.equal(marker(panels[1]), '!');
  fs.appendFileSync(filename, record('event_msg', { type: 'task_started', turn_id: 't3' })
    + record('response_item', { type: 'function_call_output', output: 'PRIVATE-FIXTURE-CONTENT' })
    + item('FunctionCallOutput', 't3') + item('CommandExecution', 't3'));
  await f.advance(2000); await waitFor(() => marker(panels[0]) === '' && marker(panels[1]) === '');
  fs.appendFileSync(filename, item('AgentMessage', 't3', 'final_answer') + record('event_msg', { type: 'task_complete', turn_id: 't3' }));
  await f.advance(2000); await waitFor(() => marker(panels[0]) === '!');
  child.kill(); await waitFor(() => marker(panels[0]) === '' && marker(panels[1]) === '');
});
