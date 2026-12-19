'use strict';
// The browser uses the real compiled host through an isolated CDP test binding.
// Only the desktop approval publisher is a fixture; no installed host or registry is used.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const id = '11111111-2222-3333-4444-555555555555', runId = '22222222-2222-3333-4444-555555555555';
let readNative;
function frame(value) { const data = Buffer.from(JSON.stringify(value)), header = Buffer.alloc(4); header.writeUInt32LE(data.length); return Buffer.concat([header, data]); }
function frames(stream, callback) {
  let buffer = Buffer.alloc(0);
  stream.on('data', bytes => {
    buffer = Buffer.concat([buffer, bytes]);
    while (buffer.length >= 4 && buffer.length >= buffer.readUInt32LE(0) + 4) {
      const size = buffer.readUInt32LE(0), message = JSON.parse(buffer.subarray(4, size + 4)); buffer = buffer.subarray(size + 4); callback(message);
    }
  });
}
async function run({ send, runtime, until, worker, workerSession, socket, origin, output, version }) {
  assert.ok(process.env.WORKBENCH_NATIVE_HOST, 'compiled host required');
  const home = path.join(output, 'native-home'), sessions = path.join(home, 'sessions');
  await fs.mkdir(sessions, { recursive: true });
  const config = path.join(home, 'host-config.json'), old = path.join(sessions, `rollout-2026-11-23T23-20-58-${id}.jsonl`);
  const resumed = path.join(sessions, `rollout-2026-11-26T14-31-56-${id}_${runId}.jsonl`);
  const record = (type, payload) => JSON.stringify({ timestamp: new Date().toISOString(), type, payload }) + '\n';
  const start = turn => record('event_msg', { type: 'task_started', turn_id: turn });
  const final = turn => record('response_item', { type: 'message', role: 'assistant', phase: 'final_answer', content: ['PRIVATE'] }) + record('event_msg', { type: 'task_complete', turn_id: turn });
  await fs.writeFile(config, JSON.stringify({ codexHome: home, desktopApproval: true }));
  await fs.writeFile(old, record('session_meta', { id }) + start('old') + record('response_item', { type: 'message', role: 'user' }));
  await fs.utimes(old, new Date(0), new Date(0));
  await fs.writeFile(resumed, record('session_meta', { id }) + start('first') + final('first'));
  const pipeName = 'workbench-approval-test-' + randomUUID(), owner = randomUUID(), sockets = new Set();
  let approvalIds = [], revision = 1, turn = 'first', available = true;
  const server = net.createServer(socket => {
    sockets.add(socket); socket.on('close', () => sockets.delete(socket)); socket.on('error', () => {});
    frames(socket, message => {
      if (!available) return socket.destroy();
      if (message.method === 'initialize') return socket.write(frame({ type: 'response', method: 'initialize', requestId: message.requestId, resultType: 'success', result: { clientId: randomUUID() } }));
      assert.equal(message.method, 'thread-stream-following-changed');
      if (!message.params.following) return;
      socket.write(frame({ type: 'broadcast', method: 'thread-stream-state-changed', version: 11, sourceClientId: owner,
        params: { hostId: 'local', conversationId: id, change: { type: 'snapshot', revision,
          conversationState: { id, hostId: 'local', resumeState: 'resumed', turns: [],
            requests: approvalIds.map(requestId => ({ id: requestId, method: 'item/commandExecution/requestApproval', params: { threadId: id, turnId: turn, itemId: 'request-' + requestId } })),
            threadRuntimeStatus: { type: 'active', activeFlags: approvalIds.length ? ['waitingOnApproval'] : [] },
            turnHistory: { kind: 'canonical', history: { entitiesByKey: { ['turn:' + turn]: { turnId: turn, status: 'inProgress', items: [] } },
              islands: [{ entries: [{ value: 'turn:' + turn }], newerBoundary: { status: 'exhausted' } }] } } } } } }));
    });
  });
  await new Promise(resolve => server.listen('\\\\.\\pipe\\' + pipeName, resolve));
  const child = spawn(process.env.WORKBENCH_NATIVE_HOST, ['--config', config], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, WORKBENCH_APPROVAL_TEST_MODE: '1', WORKBENCH_APPROVAL_TEST_PIPE: pipeName } });
  let stderr = '', lastSnapshot, transport = true;
  const pending = new Map(), checks = [], timings = [];
  child.stderr.on('data', data => { stderr += data; });
  frames(child.stdout, message => {
    assert.doesNotMatch(JSON.stringify(message), /PRIVATE/); lastSnapshot = message;
    const item = pending.get(message.requestId); if (item) { clearTimeout(item.timer); pending.delete(message.requestId); item.resolve(message); }
  });
  readNative = request => new Promise((resolve, reject) => {
    if (!transport) return reject(Error('disconnected fixture'));
    const timer = setTimeout(() => { pending.delete(request.requestId); reject(Error('host timeout')); }, 5000);
    pending.set(request.requestId, { resolve, reject, timer }); child.stdin.write(frame(request));
  });
  const binding = event => {
    const message = JSON.parse(event.data);
    if (message.method !== 'Runtime.bindingCalled' || message.sessionId !== workerSession || message.params.name !== 'workbenchNativeFixture') return;
    readNative(JSON.parse(message.params.payload)).then(snapshot => worker(`nativeBridgeDeliver(${JSON.stringify(snapshot)})`))
      .catch(() => worker('nativeBridgeDisconnect()').catch(() => {}));
  };
  socket.addEventListener('message', binding);
  try {
    await send('Runtime.addBinding', { name: 'workbenchNativeFixture' }, workerSession);
    await worker(`(async()=>{globalThis.nativeBridgeStats={requests:0,replies:0,errors:[]};const pending=new Map(),ports=[];
      globalThis.nativeBridgeDeliver=snapshot=>{nativeBridgeStats.replies++;const port=pending.get(snapshot.requestId);pending.delete(snapshot.requestId);if(port&&!port.closed)port.deliver(snapshot)};
      globalThis.nativeBridgeDisconnect=()=>{nativeBridgeStats.errors.push('fixture-disconnected');ports.forEach(port=>port.disconnect())};
      chrome.runtime.connectNative=()=>{const messages=[],disconnects=[];const port={closed:false,onMessage:{addListener:fn=>messages.push(fn)},onDisconnect:{addListener:fn=>disconnects.push(fn)},
      deliver(snapshot){messages.forEach(fn=>fn(snapshot))},disconnect(){if(!this.closed){this.closed=true;disconnects.forEach(fn=>fn())}},postMessage(request){nativeBridgeStats.requests++;pending.set(request.requestId,this);workbenchNativeFixture(JSON.stringify(request))}};ports.push(port);return port};
      let state=BookmarkModel.createCategory(BookmarkModel.emptyState(),{name:'Codex test',id:'codex-test'});const categoryId=state.categories[0].id;
      state=BookmarkModel.addBookmark(state,{url:'codex://threads/${id}',title:'Codex fixture',categoryId});
      state=BookmarkModel.addBookmark(state,{url:'https://chatgpt.com/c/${runId}',title:'ChatGPT fixture',categoryId});
      state=BookmarkModel.createProject(state,{id:'test-project',name:'项目内会话',sourceId:'codex:${id}',targetId:'chatgpt:${runId}'});
      state=BookmarkModel.addBookmark(state,{url:'https://chatgpt.com/c/33333333-3333-3333-3333-333333333333',title:'Closed ChatGPT',categoryId});
      state.bookmarks.find(b=>b.title==='Closed ChatGPT').lastConversationAt=Date.now();
      await chrome.storage.local.set({sessionBookmarks:state,sessionBookmarksOnboarding:{version:1,status:'existing',step:0,hint:'off'}});})()`);
    await worker(`chrome.tabs.create({url:'${origin}/panel.html',active:true})`);
    const target = await until(async () => (await send('Target.getTargets')).targetInfos.find(t => t.url === origin + '/panel.html'), Boolean, 'Codex panel');
    const session = (await send('Target.attachToTarget', { targetId: target.targetId, flatten: true })).sessionId;
    await send('Runtime.enable', {}, session); const panel = runtime(session);
    const order = () => panel(`({projectFirst:document.querySelector('#bookmark-list').firstElementChild.dataset.projectId==='test-project',
      firstMember:document.querySelector('.session-project .bookmark').dataset.bookmarkId})`);
    const view = () => panel(`(() => {
      const row=document.querySelector('[data-bookmark-id="codex:${id}"]');
      const other=document.querySelector('[data-bookmark-id="chatgpt:${runId}"] .reply-marker')?.textContent==='!';
      return {marker:row?.querySelector('.reply-marker')?.textContent||'',
        count:Number(document.querySelector('.reply-count')?.textContent)-Number(other)||0,
        outlined:row?.classList.contains('tab-open'),active:row?.classList.contains('tab-active'),
        closeEnabled:row?.querySelector('.close-tab')?.disabled===false};
    })()`);
    const openCodex = () => panel(`(() => {
      const link=document.querySelector('[data-bookmark-id="codex:${id}"] .bookmark-link');
      link.addEventListener('click',event=>event.preventDefault(),{once:true});
      link.click();
      return link.href;
    })()`);
    const closeCodex = () => panel(`document.querySelector('[data-bookmark-id="codex:${id}"] .close-tab').click()`);
    const expect = async (marker, label, outlined = false) => {
      const at = Date.now();
      await until(view, value => value.marker === marker && value.outlined === outlined &&
        value.closeEnabled === outlined && value.count === Number(marker==='!'), label);
      timings.push({ label, elapsedMs: Date.now() - at });
    };
    await expect('!', 'resumed completed rollout renders red');
    assert.equal((await order()).projectFirst,false);
    assert.equal(lastSnapshot.threads[0].phase, 'complete'); checks.push('new suffixed rollout overrides the old incomplete file and renders red/count 1 through the real host');
    turn = 'second'; revision++;
    await fs.appendFile(resumed, start(turn) + record('response_item', { type: 'message', role: 'user', content: ['PRIVATE'] }));
    await expect('', 'generation clears red and leaves the closed card without an outline');
    assert.equal((await order()).projectFirst,false);
    assert.equal(await openCodex(),`codex://threads/${id}`);
    await expect('', 'manual open shows the gray outline and makes close available', true);
    assert.equal((await view()).active, false);
    assert.deepEqual(await order(),{projectFirst:true,firstMember:`codex:${id}`});
    await worker(`chrome.tabs.create({url:'https://chatgpt.com/c/${runId}',active:false})`);
    await until(() => panel(`document.querySelector('[data-bookmark-id="chatgpt:${runId}"]')?.classList.contains('tab-open')`), Boolean, 'opened ChatGPT outline');
    assert.equal((await order()).firstMember,`codex:${id}`);
    for (const width of [260,320,380,520]) {
      await send('Emulation.setDeviceMetricsOverride',{width,height:800,deviceScaleFactor:1,mobile:false},session);
      const insets=await panel(`Array.from(document.querySelectorAll('.session-project > .bookmark.tab-open'), row => {
        const project=row.closest('.session-project').getBoundingClientRect();
        const bounds=row.getBoundingClientRect();
        return [bounds.left-project.left,project.right-bounds.right];
      })`);
      assert.equal(insets.length,2);
      for (const [left,right] of insets) assert.ok(left>0 && Math.abs(left-right)<0.25, `${width}px project insets: ${left}, ${right}`);
    }
    checks.push('opened ChatGPT and manually opened Codex outlines have symmetric project insets from 260 to 520 px');
    await fs.appendFile(resumed, record('response_item', { type: 'function_call', name: 'shell', arguments: 'PRIVATE' }));
    approvalIds = [1, 2]; revision++;
    await expect('?', 'pending approval shows green while keeping the open outline', true);
    assert.equal((await order()).firstMember,`codex:${id}`);
    await closeCodex();
    await expect('?', 'close removes the outline but keeps the current approval');
    assert.equal((await order()).firstMember,`chatgpt:${runId}`);
    approvalIds = [2]; revision++;
    const partialSequence = lastSnapshot.sequence;
    await until(() => lastSnapshot?.sequence, sequence => sequence > partialSequence + 1, 'subsequent poll');
    assert.equal((await view()).marker, '?');
    approvalIds = []; revision++;
    await expect('', 'all approvals resolve without reopening Codex');
    await openCodex();
    await expect('', 'manual reopen joins behind the already open ChatGPT', true);
    assert.equal((await order()).firstMember,`chatgpt:${runId}`);
    checks.push('manual Codex open and close share ChatGPT ordering independently of generation and approval');
    approvalIds = [1]; revision++;
    const before = lastSnapshot.sequence; await until(() => lastSnapshot?.sequence, sequence => sequence > before, 'stale request poll');
    assert.equal((await view()).marker, ''); checks.push('a resolved approval ID does not revive green');
    await fs.appendFile(resumed, final(turn));
    await expect('!', 'current task completion renders red while keeping the outline', true);
    transport = false;
    await expect('', 'disconnect removes stale marker and keeps the manual outline', true);
    await closeCodex();
    await expect('', 'close still works while the host is disconnected');
    checks.push('completion and disconnect leave the manually opened card until it is closed');
    assert.equal((await worker(`repository.dispatch('load').then(r=>r.state.bookmarks.find(b=>b.id==='codex:${id}').replyState)`)) || null, null);
    assert.equal(stderr, '');
    const report = { passed: true, browser: version.product, checks, timings, nativeHost: process.env.WORKBENCH_NATIVE_HOST,
      approvalSource: 'synthetic read-only IPC publisher; current installed desktop approval endpoint is unavailable', realThrottle: process.env.WORKBENCH_REAL_THROTTLE === '1' };
    await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report)); return report;
  } catch (error) {
    await fs.writeFile(path.join(output, 'native-failure.json'), JSON.stringify({ error: String(error), lastSnapshot, stderr,
      transport: await worker('nativeBridgeStats').catch(() => null) }, null, 2));
    throw error;
  } finally {
    socket.removeEventListener('message', binding);
    transport = false; readNative = null;
    for (const item of pending.values()) { clearTimeout(item.timer); item.reject(Error('fixture closed')); }
    child.stdin.end(); if (child.exitCode === null) await Promise.race([new Promise(resolve => child.once('exit', resolve)), new Promise(resolve => setTimeout(resolve, 2000))]);
    if (child.exitCode === null) child.kill();
    for (const socket of sockets) socket.destroy(); await new Promise(resolve => server.close(resolve));
  }
}
module.exports = { run };
