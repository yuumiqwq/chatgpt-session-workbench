'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { test } = require('node:test');
const { zstdCompressSync } = require('node:zlib');

const executable = process.argv[2] || process.env.WORKBENCH_NATIVE_HOST;
if (!executable) {
  test('native messaging companion', { skip: 'Pass the compiled native host executable or set WORKBENCH_NATIVE_HOST.' }, () => {});
} else {
const fixtureParent = process.argv[3] || process.env.WORKBENCH_TEST_OUTPUT || path.resolve(__dirname, '../codex-generated/task-044/native-fixtures');
fs.mkdirSync(fixtureParent, { recursive: true });
const fixture = fs.mkdtempSync(path.join(fixtureParent, 'native-host-fixture-'));
const home = path.join(fixture, 'codex-home');
const directory = path.join(home, 'sessions', '2026', '10', '18');
fs.mkdirSync(directory, { recursive: true });
const config = path.join(fixture, 'host-config.json');
fs.writeFileSync(config, JSON.stringify({ version: 1, codexHome: home }));
const id = '11111111-2222-3333-4444-555555555555';
const missingId = '22222222-2222-3333-4444-555555555555';
const otherId = '33333333-2222-3333-4444-555555555555';
const filename = path.join(directory, `rollout-2026-10-18T00-00-00-${id}.jsonl`);
let stamp = 0;
function record(type, payload) {
  return { timestamp: new Date(Date.UTC(2026, 9, 18, 0, 0, stamp++)).toISOString(), type, payload };
}
const meta = () => record('session_meta', { id, cwd: 'PRIVATE-FIXTURE-CONTENT' });
const started = turn => record('event_msg', { type: 'task_started', turn_id: turn });
const final = () => record('response_item', { type: 'message', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: 'PRIVATE-FIXTURE-CONTENT' }] });
const complete = turn => record('event_msg', { type: 'task_complete', turn_id: turn, last_agent_message: 'PRIVATE-FIXTURE-CONTENT' });
const user = () => record('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'PRIVATE-FIXTURE-CONTENT' }] });
function write(...records) { fs.writeFileSync(filename, records.map(JSON.stringify).join('\n') + '\n'); }
function append(...records) { fs.appendFileSync(filename, records.map(JSON.stringify).join('\n') + '\n'); }
function frame(value) {
  const payload = Buffer.from(typeof value === 'string' ? value : JSON.stringify(value), 'utf8');
  const header = Buffer.alloc(4);
  header.writeUInt32LE(payload.length);
  return Buffer.concat([header, payload]);
}
function client(configPath = config) {
  const child = spawn(executable, ['--config', configPath], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  let buffered = Buffer.alloc(0), serial = 0, stderr = '';
  const waiting = [];
  const exited = new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', (code, signal) => resolve({ code, signal })); });
  child.stderr.on('data', value => { stderr += value.toString(); });
  child.stdout.on('data', value => {
    buffered = Buffer.concat([buffered, value]);
    while (buffered.length >= 4 && buffered.length >= buffered.readUInt32LE(0) + 4) {
      const length = buffered.readUInt32LE(0);
      const payload = JSON.parse(buffered.subarray(4, length + 4).toString('utf8'));
      buffered = buffered.subarray(length + 4);
      const next = waiting.shift();
      if (!next) throw new Error('Unsolicited native response.');
      clearTimeout(next.timer);
      next.resolve(payload);
    }
  });
  async function send(value, fragmented = false) {
    const response = new Promise((resolve, reject) => {
      const timer = setTimeout(() => { child.kill(); reject(new Error('Native response timed out: ' + stderr)); }, 8000);
      waiting.push({ resolve, reject, timer });
    });
    const data = frame(value);
    if (fragmented) {
      child.stdin.write(data.subarray(0, 2));
      child.stdin.write(data.subarray(2, 7));
      child.stdin.write(data.subarray(7));
    } else child.stdin.write(data);
    return response;
  }
  return {
    child, exited, send,
    read: (ids = [id]) => send({ version: 1, type: 'read', requestId: String(++serial), threadIds: ids }),
    close: async () => {
      child.stdin.end();
      const timeout = setTimeout(() => child.kill(), 4000);
      const result = await exited;
      clearTimeout(timeout);
      assert.equal(result.code, 0, stderr);
      assert.equal(buffered.length, 0);
      assert.equal(stderr, '');
    }
  };
}

test('native catalog returns latest titles only on demand with bounded search and pagination', async t => {
  const index = path.join(home, 'session_index.jsonl');
  const lines = Array.from({ length: 205 }, (_, i) => ({ id: '00000000-0000-4000-8000-' + i.toString(16).padStart(12, '0'), thread_name: `会话 ${i}`, updated_at: new Date(1790000000000 + i * 1000).toISOString(), content: 'PRIVATE-FIXTURE-CONTENT' }));
  lines.push({ ...lines[0], thread_name: '改名后的乐理', updated_at: '2026-11-16T00:00:00Z' });
  fs.writeFileSync(index, lines.map(JSON.stringify).join('\n') + '\ninvalid JSON\n' + JSON.stringify({ id: 'bad', thread_name: 'invalid' }) + '\n{"id":"partial');
  const host = client(); t.after(() => { if (host.child.exitCode === null) host.child.kill(); fs.unlinkSync(index); });
  const read = (query = '', offset = 0) => host.send({ version: 1, type: 'read', requestId: 'catalog-' + offset, threadIds: [], catalog: { query, offset } });
  const first = await read();
  assert.equal(first.catalog.threads.length, 100); assert.equal(first.catalog.threads[0].title, '改名后的乐理');
  assert.equal(first.catalog.nextOffset, 100); assert.equal(first.threads.length, 0);
  assert.equal(JSON.stringify(first).includes('PRIVATE-FIXTURE-CONTENT'), false);
  const second = await read('', 100), third = await read('', 200);
  assert.equal(second.catalog.threads.length, 100); assert.equal(third.catalog.threads.length, 5); assert.equal(third.catalog.nextOffset, null);
  assert.equal(new Set([...first.catalog.threads, ...second.catalog.threads, ...third.catalog.threads].map(item => item.threadId)).size, 205);
  assert.deepEqual((await read('乐理')).catalog.threads, [{ threadId: lines[0].id, title: '改名后的乐理' }]);
  assert.deepEqual((await read(lines[0].id)).catalog.threads, [{ threadId: lines[0].id, title: '改名后的乐理' }]);
  assert.equal((await host.read([])).catalog, undefined, 'background polling never enumerates names');
  assert.equal((await read('', -1)).type, 'error');
  await host.close();
});

test('native messaging companion', async t => {
  write(meta(), started('turn-a'), user());
  const host = client();
  t.after(async () => { if (host.child.exitCode === null) host.child.kill(); });
  await t.test('framing accepts fragmented UTF-8 requests', async () => {
    const response = await host.send({ version: 1, type: 'read', requestId: '请求一', threadIds: [id] }, true);
    assert.equal(response.type, 'snapshot');
    assert.equal(response.requestId, '请求一');
    assert.equal(response.hostVersion, require('../package.json').version + '.0');
    assert.equal(response.approvalSource, 'disabled');
    assert.equal(response.threads[0].phase, 'generating');
    assert.equal(response.threads[0].author, 'user');
    assert.ok(Math.abs(Date.now() - response.observedAt) < 10000);
    assert.deepEqual(response.capabilities, { completion: true, approval: false, activeThread: false });
    assert.equal(response.activeThreadId, null);
    assert.equal(JSON.stringify(response).includes('PRIVATE-FIXTURE-CONTENT'), false);
    assert.equal(JSON.stringify(response).includes(home), false);
  });
  await t.test('a final answer alone leaves the task in progress', async () => {
    append(final());
    const response = await host.read();
    assert.equal(response.threads[0].phase, 'generating');
    assert.equal(response.threads[0].author, 'assistant');
  });
  await t.test('completion must match the running turn', async () => {
    append(complete('different-turn'));
    assert.equal((await host.read()).threads[0].phase, 'unknown');
    append(complete('turn-a'));
    const first = (await host.read()).threads[0];
    assert.equal(first.phase, 'complete');
    assert.equal(first.author, 'assistant');
    assert.ok(first.updatedAt > 0);
    assert.match(first.messageId, /^[0-9a-f]{32}$/);
    assert.deepEqual((await host.read()).threads[0], first);
  });
  await t.test('a later user message clears completion immediately', async () => {
    append(user());
    const response = (await host.read()).threads[0];
    assert.equal(response.phase, 'generating');
    assert.equal(response.author, 'user');
  });
  await t.test('native user_message events clear completion too', async () => {
    append(started('event-user'), final(), complete('event-user'));
    assert.equal((await host.read()).threads[0].phase, 'complete');
    append(record('event_msg', { type: 'user_message', message: 'PRIVATE-FIXTURE-CONTENT' }));
    const response = (await host.read()).threads[0];
    assert.equal(response.phase, 'generating');
    assert.equal(response.author, 'user');
  });
  const completedItem = (turn, item, threadId = id) => record('event_msg', { type: 'item_completed', thread_id: threadId, turn_id: turn, item });
  await t.test('current desktop canonical AgentMessage plus matching task_complete produces red metadata', async () => {
    append(started('canonical'), completedItem('canonical', { type: 'AgentMessage', id: 'a1', phase: 'final_answer', content: ['PRIVATE-FIXTURE-CONTENT'] }));
    assert.equal((await host.read()).threads[0].phase, 'generating');
    append(complete('canonical'));
    assert.equal((await host.read()).threads[0].phase, 'complete');
  });
  await t.test('canonical UserMessage clears completed state without relying on modified time', async () => {
    append(completedItem('canonical', { type: 'UserMessage', id: 'u2', content: ['PRIVATE-FIXTURE-CONTENT'] }));
    const response = (await host.read()).threads[0];
    assert.equal(response.author, 'user'); assert.equal(response.phase, 'generating');
  });
  await t.test('subagent activity preserves the parent turn through compaction without completing it', async () => {
    append(started('parent'));
    for (const kind of ['started', 'completed']) {
      append(completedItem('parent', { type: 'SubAgentActivity', kind, agent_thread_id: otherId }));
      const activity = (await host.read()).threads[0];
      assert.equal(activity.phase, 'generating');
      assert.equal(activity.author, 'tool');
    }
    append(completedItem('parent', { type: 'ContextCompaction' }),
      completedItem('parent', { type: 'AgentMessage', phase: 'final_answer' }));
    assert.equal((await host.read()).threads[0].phase, 'generating');
    append(complete('parent'));
    assert.equal((await host.read()).threads[0].phase, 'complete');
  });
  await t.test('subagent completion supersedes an early final and cannot supply a missing parent turn', async () => {
    const activity = { type: 'SubAgentActivity', kind: 'completed', agent_thread_id: otherId };
    append(started('parent'), final(), completedItem('parent', activity), complete('parent'));
    assert.equal((await host.read()).threads[0].phase, 'unknown');
    append(final(), complete('parent'));
    assert.equal((await host.read()).threads[0].phase, 'complete');
    write(meta(), completedItem('parent', activity), final(), complete('parent'));
    assert.equal((await host.read()).threads[0].phase, 'unknown');
  });
  await t.test('context compaction preserves a running turn for its later final and completion', async () => {
    append(started('compacted'), completedItem('compacted', { type: 'ContextCompaction', id: 'compact' }), final(), complete('compacted'));
    const result = (await host.read()).threads[0];
    assert.equal(result.author, 'assistant'); assert.equal(result.phase, 'complete');
    append(record('event_msg', { type: 'thread_settings_applied', thread_id: id }),
      record('event_msg', { type: 'thread_settings_applied', thread_id: id }));
    assert.deepEqual((await host.read()).threads[0], result, 'settings preserve completion and message identity');
  });
  await t.test('compaction activity requires a subsequent final and does not adopt an unstarted turn', async () => {
    append(started('early-final'), final(), completedItem('early-final', { type: 'ContextCompaction' }), complete('early-final'));
    assert.equal((await host.read()).threads[0].phase, 'unknown');
    append(final(), complete('early-final'));
    assert.equal((await host.read()).threads[0].phase, 'complete');
    append(completedItem('early-final', { type: 'ContextCompaction' }));
    assert.equal((await host.read()).threads[0].phase, 'generating');
    append(final(), complete('early-final'));
    assert.equal((await host.read()).threads[0].phase, 'unknown');
    write(meta(), completedItem('unstarted', { type: 'ContextCompaction' }), final(), complete('unstarted'));
    assert.equal((await host.read()).threads[0].phase, 'unknown');
  });
  await t.test('canonical activity still validates thread and turn identity', async () => {
    for (const type of ['ContextCompaction', 'SubAgentActivity', 'FunctionCallOutput', 'FutureItem']) {
      for (const [turn, thread] of [['other-turn', id], ['matching', otherId]]) {
        append(started('matching'), completedItem(turn, { type }, thread), final(), complete('matching'));
        assert.equal((await host.read()).threads[0].phase, 'unknown');
      }
    }
  });
  await t.test('automation output in both rollout formats preserves the task and requires a later final', async () => {
    const output = { type: 'FunctionCallOutput', kind: 'automation', output: 'PRIVATE-FIXTURE-CONTENT' };
    append(started('automation'), record('response_item', { type: 'function_call_output', output: output.output }),
      completedItem('automation', output));
    const activity = (await host.read()).threads[0];
    assert.equal(activity.phase, 'generating');
    assert.equal(activity.author, 'tool');
    assert.equal(JSON.stringify(activity).includes(output.output), false);
    append(final(), completedItem('automation', output), complete('automation'));
    assert.equal((await host.read()).threads[0].phase, 'unknown');
    append(completedItem('automation', { type: 'AgentMessage', phase: 'final_answer' }), complete('automation'));
    assert.equal((await host.read()).threads[0].phase, 'complete');
  });
  await t.test('new turn tool activity immediately clears completion after settings', async () => {
    for (const start of [true, false]) {
      append(started('finished'), final(), complete('finished'));
      assert.equal((await host.read()).threads[0].phase, 'complete');
      append(record('event_msg', { type: 'thread_settings_applied', thread_id: id }));
      if (start) append(started('next-tool-turn'));
      append(completedItem('next-tool-turn', { type: 'CommandExecution', status: 'completed' }));
      assert.notEqual((await host.read()).threads[0].phase, 'complete');
      append(complete('next-tool-turn'));
      assert.notEqual((await host.read()).threads[0].phase, 'complete');
    }
  });
  await t.test('canonical tool completion or approval configuration does not invent permission or final state', async () => {
    append(started('tool-only'), completedItem('tool-only', { type: 'CommandExecution', id: 'tool', status: 'completed' }),
      record('event_msg', { type: 'thread_settings_applied', thread_settings: { approval_mode: 'on-request' } }), complete('tool-only'));
    const response = await host.read();
    assert.equal(response.threads[0].phase, 'unknown');
    assert.equal(response.capabilities.approval, false); assert.equal(response.capabilities.activeThread, false);
    assert.equal(response.activeThreadId, null);
  });
  await t.test('aborted turns and mismatched canonical thread IDs invalidate completion', async () => {
    append(started('aborted'), final(), complete('aborted'), record('event_msg', { type: 'turn_aborted', turn_id: 'aborted' }));
    assert.equal((await host.read()).threads[0].phase, 'unknown');
    append(started('mismatched'), completedItem('mismatched', { type: 'AgentMessage', phase: 'final_answer' }, otherId), complete('mismatched'));
    assert.equal((await host.read()).threads[0].phase, 'unknown');
  });
  await t.test('native snapshots carry a stable instance and strictly increasing sequence', async () => {
    const one = await host.read(), two = await host.read();
    assert.match(one.hostInstanceId, /^[0-9a-f-]{36}$/);
    assert.equal(two.hostInstanceId, one.hostInstanceId); assert.ok(two.sequence > one.sequence);
  });
  await t.test('unrecognized canonical activity invalidates an earlier completed turn', async () => {
    append(started('future'), final(), complete('future'), completedItem('future', { type: 'FutureItem' }));
    assert.equal((await host.read()).threads[0].phase, 'unknown');
    append(final(), complete('future'));
    assert.equal((await host.read()).threads[0].phase, 'unknown');
  });
  await t.test('unknown same-turn items clear earlier answers but allow a subsequent final and completion', async () => {
    append(started('future'), final(), completedItem('future', { type: 'FutureItem', phase: 'final_answer' }));
    const item = (await host.read()).threads[0];
    assert.equal(item.phase, 'unknown');
    assert.equal(item.author, null);
    append(complete('future'));
    assert.equal((await host.read()).threads[0].phase, 'unknown');
    append(final(), complete('future'));
    assert.equal((await host.read()).threads[0].phase, 'complete');
  });
  await t.test('unidentified items and missing starts cannot supply a turn for a later answer', async () => {
    for (const item of [completedItem(undefined, { type: 'FutureItem' }), completedItem('future', {})]) {
      append(started('future'), item, final(), complete('future'));
      assert.equal((await host.read()).threads[0].phase, 'unknown');
    }
    write(meta(), completedItem('future', { type: 'FutureItem' }), final(), complete('future'));
    assert.equal((await host.read()).threads[0].phase, 'unknown');
  });
  await t.test('activity after an early final requires a new final answer', async () => {
    for (const activity of [
      record('response_item', { type: 'message', role: 'assistant', phase: 'commentary', content: [] }),
      record('response_item', { type: 'reasoning', summary: [] }),
      record('response_item', { type: 'function_call', name: 'fixture', arguments: '{}' }),
      record('response_item', { type: 'function_call_output', call_id: 'fixture', output: 'PRIVATE-FIXTURE-CONTENT' })
    ]) {
      append(started('continued-task'), final(), activity, complete('continued-task'));
      assert.equal((await host.read()).threads[0].phase, 'unknown');
      append(final(), complete('continued-task'));
      assert.equal((await host.read()).threads[0].phase, 'complete');
    }
  });
  await t.test('a final answer with another turn ID does not qualify', async () => {
    append(started('one-turn'), record('response_item', { type: 'message', role: 'assistant', phase: 'final_answer', turn_id: 'another-turn', content: [] }), complete('one-turn'));
    assert.equal((await host.read()).threads[0].phase, 'unknown');
  });
  await t.test('a started task without a final answer never completes', async () => {
    append(started('turn-b'), complete('turn-b'));
    assert.equal((await host.read()).threads[0].phase, 'unknown');
    append(final(), complete('turn-b'));
    assert.equal((await host.read()).threads[0].phase, 'complete');
  });
  await t.test('an incomplete final JSON line waits for its newline', async () => {
    const line = JSON.stringify(user());
    fs.appendFileSync(filename, line.slice(0, 22));
    assert.equal((await host.read()).threads[0].phase, 'complete');
    fs.appendFileSync(filename, line.slice(22) + '\n');
    assert.equal((await host.read()).threads[0].phase, 'generating');
  });
  await t.test('rewritten files reset earlier completed state', async () => {
    write(meta(), started('rewritten'), user());
    assert.equal((await host.read()).threads[0].phase, 'generating');
  });
  await t.test('invalid records remove certainty until a new full turn', async () => {
    append(final(), complete('rewritten'));
    assert.equal((await host.read()).threads[0].phase, 'complete');
    fs.appendFileSync(filename, '{broken-json}\n');
    assert.equal((await host.read()).threads[0].phase, 'unknown');
    append(started('restored'), final(), complete('restored'));
    assert.equal((await host.read()).threads[0].phase, 'complete');
  });
  await t.test('missing UUIDs remain unknown, and duplicate IDs are deduplicated', async () => {
    const response = await host.read([id, id, missingId]);
    assert.equal(response.threads.length, 2);
    assert.deepEqual(response.threads[1], { threadId: missingId, author: null, phase: 'unknown', messageId: null, updatedAt: null });
  });
  await t.test('file metadata must identify the requested UUID', async () => {
    write(record('session_meta', { id: otherId }), started('wrong-meta'), final(), complete('wrong-meta'));
    assert.equal((await host.read()).threads[0].phase, 'unknown');
  });
  await t.test('long static tasks finish backfill across alternating batches over 200 IDs', async () => {
    const metadata = record('session_meta', { id, instructions: 'X'.repeat(100000) });
    const padding = JSON.stringify(record('event_msg', { type: 'token_count', fixture: 'x'.repeat(4096) })) + '\n';
    fs.writeFileSync(filename, JSON.stringify(metadata) + '\n' + JSON.stringify(started('long-task')) + '\n');
    append(completedItem('long-task', { type: 'FunctionCallOutput', kind: 'automation' }));
    fs.appendFileSync(filename, padding.repeat(1700));
    append(completedItem('long-task', { type: 'ContextCompaction' }));
    append(final(), complete('long-task'));
    assert.ok(fs.statSync(filename).size > 6 * 1024 * 1024);
    const batch = [id, ...Array.from({ length: 199 }, (_, index) => `${(100 + index).toString(16).padStart(8, '0')}-2222-3333-4444-555555555555`)];
    let response = await host.read(batch);
    assert.equal(response.threads[0].phase, 'unknown');
    for (let attempt = 0; attempt < 16 && response.threads[0].phase !== 'complete'; attempt++) {
      await host.read([missingId]);
      response = await host.read(batch);
    }
    assert.equal(response.threads[0].phase, 'complete');
    assert.equal(response.threads[0].author, 'assistant');
    assert.deepEqual((await host.read([id])).threads[0], response.threads[0]);
  });
  await t.test('large compaction and tool text preserve execution metadata across bounded read chunks', async () => {
    const compact=record('compacted',{message:'摘要'.repeat(900000)});
    write(meta(),started('large-compaction'),compact,final(),complete('large-compaction'));
    let result;
    for(let i=0;i<20;i++){result=(await host.read()).threads[0];if(result.phase==='complete')break;}
    assert.equal(result.phase,'complete');
    append(started('large-tool'),record('response_item',{type:'function_call_output',output:'x'.repeat(5000000)}),complete('large-tool'));
    for(let i=0;i<4;i++) result=(await host.read()).threads[0];
    assert.equal(result.phase,'unknown','large output without a final cannot finish a task');
    append(final(),complete('large-tool'));assert.equal((await host.read()).threads[0].phase,'complete');
    fs.appendFileSync(filename,'{"type":"compacted","payload":{"message":"bad\\q'+ 'x'.repeat(1100000)+'"}}\n');
    for(let i=0;i<3;i++)result=(await host.read()).threads[0];
    assert.equal(result.phase,'unknown','invalid escapes in discarded text still invalidate state');
  });
  await t.test('compressed rollouts are indexed, validated and replaced by a resumed plain rollout',async()=>{
    const file=path.join(directory,`rollout-2026-10-18T00-00-05-${missingId}.jsonl.zst`);
    const records=[record('session_meta',{id:missingId}),started('compressed'),final(),complete('compressed')];
    const compressed=()=>zstdCompressSync(Buffer.from(records.map(JSON.stringify).join('\n')+'\n'));
    fs.writeFileSync(file,compressed());
    let result;
    for(let i=0;i<30;i++){result=(await host.read([missingId])).threads[0];if(result.phase==='complete')break;await new Promise(r=>setTimeout(r,25));}
    assert.equal(result.phase,'complete');
    fs.writeFileSync(file,Buffer.from('corrupt'));assert.equal((await host.read([missingId])).threads[0].phase,'unknown');
    fs.writeFileSync(file,compressed());assert.equal((await host.read([missingId])).threads[0].phase,'complete');
    const plain=file.slice(0,-4);fs.writeFileSync(plain,[record('session_meta',{id:missingId}),started('resumed'),user()].map(JSON.stringify).join('\n')+'\n');
    for(let i=0;i<30;i++){result=(await host.read([missingId])).threads[0];if(result.author==='user')break;await new Promise(r=>setTimeout(r,25));}
    assert.equal(result.author,'user');assert.equal(result.phase,'generating');
    fs.utimesSync(file,new Date(Date.now()+5000),new Date(Date.now()+5000));await new Promise(r=>setTimeout(r,40));
    assert.equal((await host.read([missingId])).threads[0].phase,'generating','a touched compressed copy cannot supersede resumed plain history');
    fs.unlinkSync(plain);fs.unlinkSync(file);
  });
  await t.test('same-size rewrite, truncation and rollout replacement clear completed state', async () => {
    write(meta(), started('reset-turn'), final(), complete('reset-turn'));
    assert.equal((await host.read()).threads[0].phase, 'complete');
    const old = fs.readFileSync(filename, 'utf8');
    fs.writeFileSync(filename, old.replace('"type":"task_complete"', '"type":"turn_aborted" '));
    const future = new Date(Date.now() + 1000); fs.utimesSync(filename, future, future);
    assert.equal((await host.read()).threads[0].phase, 'unknown');
    write(meta(), started('truncated'), user());
    assert.equal((await host.read()).threads[0].author, 'user');
    append(final(), complete('truncated'));
    assert.equal((await host.read()).threads[0].phase, 'complete');
    const rotated = filename.replace('00-00-00', '00-00-02');
    fs.renameSync(filename, rotated);
    write(meta(), started('replacement'), user());
    let result;
    for (let attempt = 0; attempt < 40; attempt++) {
      result = (await host.read()).threads[0];
      if (result.author === 'user') break;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.equal(result.author, 'user'); assert.equal(result.phase, 'generating');
    fs.unlinkSync(rotated);
  });
  await t.test('a growing in-place rewrite checks both prior EOF and session metadata', async () => {
    write(meta(), started('growing-rewrite'), final(), complete('growing-rewrite'));
    assert.equal((await host.read()).threads[0].phase, 'complete');
    const old = fs.readFileSync(filename, 'utf8');
    const rewritten = old.replace('"type":"task_complete"', '"type":"turn_aborted" ');
    assert.equal(Buffer.byteLength(rewritten), Buffer.byteLength(old));
    fs.writeFileSync(filename, rewritten + JSON.stringify(record('event_msg', { type: 'token_count' })) + '\n');
    assert.equal((await host.read()).threads[0].phase, 'unknown');

    write(meta(), record('event_msg', { type: 'token_count', padding: 'x'.repeat(12000) }), started('metadata-rewrite'), final(), complete('metadata-rewrite'));
    assert.equal((await host.read()).threads[0].phase, 'complete');
    const before = fs.readFileSync(filename, 'utf8');
    fs.writeFileSync(filename, before.replace(id, otherId) + JSON.stringify(record('event_msg', { type: 'token_count' })) + '\n');
    assert.equal((await host.read()).threads[0].phase, 'unknown');
  });
  await t.test('rewrite guards keep unchanged reads at zero and append overhead at 8 KiB', budgetTest => {
    write(meta(), record('event_msg', { type: 'token_count', padding: 'x'.repeat(12000) }), started('budget'), final(), complete('budget'));
    const appendPath = path.join(fixture, 'append.jsonl');
    fs.writeFileSync(appendPath, JSON.stringify(record('event_msg', { type: 'token_count' })) + '\n');
    const probe = path.join(fixture, 'read-budget.ps1');
    fs.writeFileSync(probe, `param([string]$HostExecutable,[string]$RolloutPath,[string]$ThreadId,[string]$AppendPath)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Web.Extensions
$assembly = [Reflection.Assembly]::LoadFrom($HostExecutable)
$type = $assembly.GetType('ChatGPTSessionWorkbench.FileState', $true)
$flags = [Reflection.BindingFlags]'Instance,NonPublic'
$json = New-Object Web.Script.Serialization.JavaScriptSerializer
$json.MaxJsonLength = 16777216
$state = $type.GetConstructors($flags)[0].Invoke(@($RolloutPath, $ThreadId, $json.PSObject.BaseObject))
$read = $type.GetMethod('Read', $flags)
function Measure-Read {
  $call = [object[]]@([long]8388608)
  $read.Invoke($state, $call) | Out-Null
  return 8388608 - [long]$call[0]
}
$beforeLength = (Get-Item -LiteralPath $RolloutPath).Length
$initializedBytes = Measure-Read
$unchangedBytes = Measure-Read
[IO.File]::AppendAllText($RolloutPath, (Get-Content -LiteralPath $AppendPath -Raw -Encoding UTF8), (New-Object Text.UTF8Encoding($false)))
$appendedBytes = Measure-Read
[pscustomobject]@{ initializedBytes=$initializedBytes; unchangedBytes=$unchangedBytes; appendedBytes=$appendedBytes; beforeLength=$beforeLength; afterLength=(Get-Item -LiteralPath $RolloutPath).Length } | ConvertTo-Json
`);
    const measured = spawnSync(path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', probe, '-HostExecutable', executable, '-RolloutPath', filename, '-ThreadId', id, '-AppendPath', appendPath],
      { windowsHide: true, encoding: 'utf8', timeout: 10000 });
    assert.equal(measured.status, 0, measured.stderr);
    const result = JSON.parse(measured.stdout);
    assert.equal(result.initializedBytes, result.beforeLength + 4096);
    assert.equal(result.unchangedBytes, 0);
    assert.equal(result.appendedBytes - (result.afterLength - result.beforeLength), 8192);
    budgetTest.diagnostic(JSON.stringify(result));
  });
  await t.test('a newly created rollout is indexed without waiting for a full rescan', async () => {
    const createdFile = path.join(directory, `rollout-2026-10-18T00-00-01-${missingId}.jsonl`);
    fs.writeFileSync(createdFile, [record('session_meta', { id: missingId }), started('new-file'), final(), complete('new-file')].map(JSON.stringify).join('\n') + '\n');
    let result;
    for (let attempt = 0; attempt < 40; attempt++) {
      result = (await host.read([missingId])).threads[0];
      if (result.phase === 'complete') break;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.equal(result.phase, 'complete');
  });
  await t.test('unsupported commands and invalid UUIDs return no data', async () => {
    assert.equal((await host.send({ version: 1, type: 'run', requestId: 'x', command: 'anything', threadIds: [id] })).type, 'error');
    assert.equal((await host.read(['../../anything'])).code, 'invalid_thread_ids');
    assert.equal((await host.read(Array(201).fill(id))).code, 'invalid_thread_ids');
    assert.equal((await host.send('{bad-json}')).type, 'error');
    assert.equal((await host.read([])).type, 'snapshot');
  });
  await t.test('closing stdin ends the host without a resident process', async () => { await host.close(); });
  await t.test('resumed rollout filenames track the thread UUID before the session suffix', async () => {
    const rotatedHome = path.join(fixture, 'resumed-home'), sessions = path.join(rotatedHome, 'sessions');
    fs.mkdirSync(sessions, { recursive: true });
    const rotatedConfig = path.join(rotatedHome, 'host-config.json');
    fs.writeFileSync(rotatedConfig, JSON.stringify({ codexHome: rotatedHome }));
    const oldFile = path.join(sessions, `rollout-2026-11-23T23-20-58-${id}.jsonl`);
    const resumed = path.join(sessions, `rollout-2026-11-26T14-31-56-${id}_${otherId}.jsonl`);
    const save = (file, records) => fs.writeFileSync(file, records.map(JSON.stringify).join('\n') + '\n');
    save(oldFile, [meta(), started('old'), user()]);
    fs.utimesSync(oldFile, new Date(0), new Date(0));
    save(resumed, [meta(), started('resumed'), user(), final(), complete('resumed')]);
    const reader = client(rotatedConfig);
    try {
      const first = await reader.read([id, otherId]);
      assert.equal(first.threads.find(item => item.threadId === id).phase, 'complete', 'new session file must supersede the old incomplete rollout');
      assert.equal(first.threads.find(item => item.threadId === otherId).phase, 'unknown', 'the filename suffix is not a thread identity');
      fs.appendFileSync(resumed, [started('next'), user()].map(JSON.stringify).join('\n') + '\n');
      assert.equal((await reader.read()).threads[0].author, 'user', 'a new user message clears the previous completion immediately');
      fs.appendFileSync(resumed, [final(), complete('next')].map(JSON.stringify).join('\n') + '\n');
      assert.equal((await reader.read()).threads[0].phase, 'complete');
      assert.equal(JSON.stringify(first).includes('PRIVATE-FIXTURE-CONTENT'), false);
    } finally { await reader.close(); }
  });
  await t.test('a newly created suffixed rollout is watched and mismatched metadata is rejected', async () => {
    const rotatedHome = path.join(fixture, 'watched-resumed-home'), sessions = path.join(rotatedHome, 'sessions');
    fs.mkdirSync(sessions, { recursive: true });
    const rotatedConfig = path.join(rotatedHome, 'host-config.json');
    fs.writeFileSync(rotatedConfig, JSON.stringify({ codexHome: rotatedHome }));
    const reader = client(rotatedConfig);
    try {
      assert.equal((await reader.read()).threads[0].phase, 'unknown');
      const resumed = path.join(sessions, `rollout-2026-11-26T14-31-56-${id}_${otherId}.jsonl`);
      fs.writeFileSync(resumed, [meta(), started('created'), final(), complete('created')].map(JSON.stringify).join('\n') + '\n');
      let result;
      for (let attempt = 0; attempt < 40; attempt++) {
        result = (await reader.read()).threads[0];
        if (result.phase === 'complete') break;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      assert.equal(result.phase, 'complete', 'file watcher must recognize the resumed filename without the 60-second rescan');
      fs.writeFileSync(resumed, [record('session_meta', { id: otherId }), started('wrong'), final(), complete('wrong')].map(JSON.stringify).join('\n') + '\n');
      assert.equal((await reader.read()).threads[0].phase, 'unknown', 'metadata must still match the requested thread');
    } finally { await reader.close(); }
  });
  await t.test('compressed resumed rollouts preserve the thread identity', async () => {
    const rotatedHome = path.join(fixture, 'compressed-resumed-home'), sessions = path.join(rotatedHome, 'sessions');
    fs.mkdirSync(sessions, { recursive: true });
    const rotatedConfig = path.join(rotatedHome, 'host-config.json');
    fs.writeFileSync(rotatedConfig, JSON.stringify({ codexHome: rotatedHome }));
    const records = [meta(), started('compressed-resumed'), final(), complete('compressed-resumed')].map(JSON.stringify).join('\n') + '\n';
    fs.writeFileSync(path.join(sessions, `rollout-2026-11-26T14-31-56-${id}_${otherId}.jsonl.zst`), zstdCompressSync(Buffer.from(records)));
    const reader = client(rotatedConfig);
    try { assert.equal((await reader.read()).threads[0].phase, 'complete'); }
    finally { await reader.close(); }
  });
  await t.test('a missing Codex home reports unavailable completion', async () => {
    const missingConfig = path.join(fixture, 'missing-config.json');
    fs.writeFileSync(missingConfig, JSON.stringify({ codexHome: path.join(fixture, 'no-such-home') }));
    const unavailable = client(missingConfig);
    try {
      const response = await unavailable.read();
      assert.equal(response.capabilities.completion, false);
      assert.equal(response.threads[0].phase, 'unknown');
    } finally { await unavailable.close(); }
  });
  await t.test('oversized and partial frames terminate without execution', async () => {
    for (const data of [Buffer.from([1, 0]), Buffer.from([1, 0, 1, 0]), Buffer.from([5, 0, 0, 0, 123])]) {
      const invalid = client();
      invalid.child.stdin.end(data);
      const timeout = setTimeout(() => invalid.child.kill(), 4000);
      const result = await invalid.exited;
      clearTimeout(timeout);
      assert.equal(result.code, 2);
    }
  });
  fs.rmSync(fixture, { recursive: true, force: true });
});
}
