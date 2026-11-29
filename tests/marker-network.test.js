'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {install}=require('../passive-network.js');
const {projectJSON,RESPONSE_SHAPE}=require('../network-metadata.js');

const origin = 'https://synthetic.invalid';
const endpoint = '/backend-api/conversation';
const encode = text => new TextEncoder().encode(text);
const payload = (extra = {}) => JSON.stringify({ conversation_id: 'conversation-1', message: {
  id: 'message-1', author: { role: 'assistant' }, status: 'in_progress', ...extra } });
const sse = text => new Response(text, { headers: { 'content-type': 'text/event-stream' } });
const json = data => new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } });
const tick = () => new Promise(resolve => setImmediate(resolve));
async function until(predicate) {
  const deadline = performance.now() + 1500;
  while (!predicate()) {
    if (performance.now() > deadline) assert.fail('bounded wait expired');
    await new Promise(resolve => setTimeout(resolve, 2));
  }
}
const terminal = events => events.some(event => ['transport-ended', 'observer-unavailable'].includes(event.type));
function instrument(response) {
  let clones = 0, cancels = 0;
  const nativeClone = response.clone.bind(response);
  response.clone = () => {
    clones++;
    const copy = nativeClone(), getReader = copy.body.getReader.bind(copy.body);
    copy.body.getReader = () => {
      const reader = getReader(), cancel = reader.cancel.bind(reader);
      reader.cancel = (...args) => { cancels++; return cancel(...args); };
      return reader;
    };
    return copy;
  };
  return { get clones() { return clones; }, get cancels() { return cancels; } };
}
function harness(t, response, options = {}, callback) {
  const events = [], calls = [], promise = Promise.resolve(response);
  const target = { fetch: function (...args) { calls.push({ self: this, args }); return promise; } };
  const original = target.fetch;
  const dispose = install(event => { events.push(event); return callback?.(event); }, { target, origin, ...options });
  t.after(dispose);
  return { events, calls, target, original, dispose, promise,
    run: (input = endpoint, init = { method: 'POST' }) => target.fetch(input, init) };
}
function noComplete(events) {
  assert.ok(events.every(event => !('complete' in event) && event.type !== 'complete'));
}

test('synchronous native call preserves receiver, args, Promise and Response identities', async t => {
  const response = sse('data: [DONE]\n\n'), h = harness(t, response);
  const receiver = {}, init = { method: 'POST' }, extra = { opaque: true };
  const returned = h.target.fetch.call(receiver, endpoint, init, extra);
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].self, receiver);
  assert.deepEqual(h.calls[0].args, [endpoint, init, extra]);
  assert.equal(returned, h.promise);
  assert.equal(await returned, response);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), 'data: [DONE]\n\n');
  await until(() => terminal(h.events));
  assert.equal(h.calls.length, 1);
});

test('synchronous throw identity is unchanged', () => {
  const failure = new Error('synthetic'), events = [];
  const target = { fetch() { throw failure; } };
  const dispose = install(e => events.push(e), { target, origin });
  assert.throws(() => target.fetch(endpoint, { method: 'POST' }), e => e === failure);
  assert.deepEqual(events, []);
  dispose();
});

test('rejection identity and original Promise are unchanged, no accepted event', async () => {
  const failure = new Error('secret failure must not leave adapter'), events = [];
  const promise = Promise.reject(failure);
  const target = { fetch() { return promise; } };
  const dispose = install(e => events.push(e), { target, origin });
  assert.equal(target.fetch(endpoint, { method: 'POST' }), promise);
  await assert.rejects(promise, e => e === failure);
  await tick();
  assert.deepEqual(events.map(e => e.type), ['request-observed', 'transport-ended']);
  assert.ok(!JSON.stringify(events).includes('secret failure'));
  dispose();
});

test('strict endpoint and origin matching skips unrelated requests without cloning', async t => {
  for (const [url, method] of [
    ['/backend-api/conversations', 'POST'], ['/backend-api/conversation/abc', 'POST'],
    ['/backend-api/conversation', 'GET'], ['/backend-api/conversation/abc/stream', 'GET'],
    ['/backend-api/f/conversation/abc', 'GET'], ['/backend-api/other/conversation', 'POST'],
    ['/backend-api/conversation/', 'POST'], ['/backend-api/conversation', 'PUT'],
    ['https://different.invalid/backend-api/conversation', 'POST'],
    ['/backend-api/%63onversation', 'POST'], ['/x/../backend-api/conversation', 'POST']
  ]) {
    const response = sse('data: [DONE]\n\n'), metrics = instrument(response), h = harness(t, response);
    await h.run(url, { method }); await tick();
    assert.deepEqual(h.events, [], url);
    assert.equal(metrics.clones, 0);
    h.dispose();
  }
});

test('known f/conversation path is explicit, query parameters never escape', async t => {
  const h = harness(t, sse('data: [DONE]\n\n'));
  await h.run('/backend-api/f/conversation?secret=QUERY_SECRET');
  await until(() => terminal(h.events));
  assert.equal(h.events[0].endpoint, '/backend-api/f/conversation');
  assert.ok(!JSON.stringify(h.events).includes('QUERY_SECRET'));
});

test('request metadata projection excludes content, credentials, headers, and arbitrary keys', async t => {
  const response = sse('data: [DONE]\n\n'), h = harness(t, response);
  let reads = 0;
  const init = { method: 'POST', body: JSON.stringify({ conversation_id: 'c1', parent_message_id: 'p1',
    action: 'next', messages: [{ id: 'u1', content: { parts: ['PROMPT_SECRET'] } }],
    token: 'TOKEN_SECRET', cookie: 'COOKIE_SECRET', arbitrary: 'OTHER_SECRET' }) };
  Object.defineProperty(init, 'headers', { get() { reads++; throw Error('forbidden'); } });
  await h.run(endpoint, init); await until(() => terminal(h.events));
  assert.deepEqual(h.events[0].metadata, { conversationId: 'c1', parentMessageId: 'p1', action: 'next', messageIds: ['u1'] });
  assert.equal(reads, 0);
  assert.ok(!JSON.stringify(h.events).includes('SECRET'));
});

test('Request body is never cloned/read; stream init remains untouched', async t => {
  for (const asRequest of [true, false]) {
    let pulls = 0;
    const body = new ReadableStream({ pull() { pulls++; } }, { highWaterMark: 0 });
    const request = new Request(origin + endpoint, { method: 'POST', body, duplex: 'half' });
    request.clone = () => assert.fail('request cloned');
    const h = harness(t, sse('data: [DONE]\n\n'));
    await h.run(asRequest ? request : endpoint, asRequest ? undefined : { method: 'POST', body });
    await until(() => terminal(h.events));
    assert.equal(pulls, 0);
    assert.equal(body.locked, false);
    assert.equal(request.bodyUsed, false);
    assert.deepEqual(h.events[0].metadata, {});
    h.dispose(); await body.cancel();
  }
});

test('accessor method/body is not invoked by the observer; body oversize skips projection', async t => {
  const h = harness(t, sse('data: [DONE]\n\n'), { maxRequestBytes: 16 });
  let reads = 0;
  await h.run(endpoint, { get method() { reads++; return 'POST'; } });
  assert.equal(reads, 0); assert.deepEqual(h.events, []);
  await h.run(endpoint, { method: 'POST', get body() { reads++; return '{}'; } });
  assert.equal(reads, 0);
  assert.deepEqual(h.events[0].metadata, {});
  h.dispose();
  const next = harness(t, sse('data: [DONE]\n\n'), { maxRequestBytes: 16 });
  await next.run(endpoint, { method: 'POST', body: '{"conversation_id":"long-id"}' });
  assert.deepEqual(next.events[0].metadata, {});
});

test('401, 400, 500 and redirect status never accepted or cloned', async t => {
  for (const status of [401, 400, 500, 302]) {
    const response = new Response('FAILURE_SECRET', { status }), metrics = instrument(response), h = harness(t, response);
    await h.run(); await until(() => terminal(h.events));
    assert.deepEqual(h.events.map(e => e.type), ['request-observed', 'transport-ended']);
    assert.equal(h.events.at(-1).reason, 'http-error');
    assert.equal(metrics.clones, 0);
    assert.equal(await response.text(), 'FAILURE_SECRET');
    h.dispose();
  }
});

test('unsupported MIME and GET SSE emit no response metadata and are never cloned', async t => {
  for (const [input, method, mime] of [[endpoint, 'POST', 'application/octet-stream'],
    ['/backend-api/conversation/c1', 'GET', 'text/event-stream'], [endpoint, 'POST', 'text/html']]) {
    const response = new Response('SECRET', { headers: { 'content-type': mime } });
    const metrics = instrument(response), h = harness(t, response);
    await h.run(input, { method }); await until(() => terminal(h.events));
    assert.equal(metrics.clones, 0);
    assert.equal(h.events.at(-1).reason, 'unsupported-response');
    assert.ok(!h.events.some(e => e.type === 'progress-metadata'));
    h.dispose();
  }
});

test('SSE supports bytewise UTF-8, CRLF across chunks, multiline data and comments', async t => {
  const text = ': heartbeat\r\nevent: message\r\ndata: {"conversation_id":"c1",\r\n' +
    'data: "message":{"id":"m1","author":{"role":"assistant"},"content":{"parts":["秘密"]},"status":"in_progress"}}\r\n\r\ndata: [DONE]\r\n\r\n';
  const bytes = encode(text); let position = 0;
  const response = new Response(new ReadableStream({ pull(controller) {
    if (position === bytes.length) controller.close(); else controller.enqueue(bytes.slice(position, ++position));
  } }), { headers: { 'content-type': 'text/event-stream' } });
  const h = harness(t, response);
  await h.run(); const original = response.text();
  await until(() => terminal(h.events));
  assert.equal(await original, text);
  assert.deepEqual(h.events.find(e => e.type === 'progress-metadata').metadata,
    { conversationId: 'c1', messageId: 'm1', role: 'assistant', status: 'in_progress' });
  assert.equal(h.events.at(-1).reason, 'sse-done'); noComplete(h.events);
});

test('finished status is scoped to message and turn, sensitive fields are filtered', async t => {
  const text = 'data: ' + payload({ status: 'finished_successfully', end_turn: true,
    metadata: { turn_exchange_id: 'turn-1', token: 'TOKEN_SECRET', secret: 'METADATA_SECRET' },
    content: { parts: ['RESPONSE_SECRET'] }, recipient: 'RECIPIENT_SECRET' }) + '\n\n';
  const h = harness(t, sse(text));
  await h.run(); await until(() => terminal(h.events));
  const status = h.events.find(e => e.type === 'explicit-message-status');
  assert.deepEqual(status.metadata, { conversationId: 'conversation-1', messageId: 'message-1', role: 'assistant',
    status: 'finished_successfully', endTurn: true, turnExchangeId: 'turn-1' });
  assert.equal(status.trust, 'untrusted-page-signal');
  assert.ok(!JSON.stringify(h.events).includes('SECRET')); noComplete(h.events);
});

test('EOF and DONE never produce a business completion; incomplete tail is discarded', async t => {
  for (const text of ['', 'data: [DONE]\n\n', 'data: ' + payload(),
    'data: ' + payload() + '\n', 'data: [DONE]\n']) {
    const h = harness(t, sse(text));
    await h.run(); await until(() => terminal(h.events));
    assert.ok(!h.events.some(e => e.type === 'progress-metadata'));
    noComplete(h.events); h.dispose();
  }
});

test('unknown diff/event/malformed JSON cancel observation without exposing content', async t => {
  for (const data of ['data: {"v":"DIFF_SECRET","p":"/message/content","o":"append"}\n\n',
    'event: delta\ndata: ' + payload() + '\n\n', 'data: {bad-json}\n\n',
    'id: SSE_SECRET\ndata: ' + payload() + '\n\n']) {
    const text = data + 'data: ' + payload() + '\n\n';
    const response = sse(text), metrics = instrument(response), h = harness(t, response);
    await h.run(); await until(() => terminal(h.events));
    assert.equal(metrics.cancels, 1);
    assert.ok(!h.events.some(e => e.type === 'progress-metadata'));
    assert.ok(!JSON.stringify(h.events).includes('SECRET'));
    assert.equal(await response.text(), text); h.dispose();
  }
});

test('byte/frame/event limits cancel own reader while original remains fully readable', async t => {
  const text = ('data: ' + payload() + '\n\n').repeat(4);
  for (const [options, reason] of [[{ maxBytes: 16 }, 'byte-budget'],
    [{ maxFrameBytes: 16 }, 'frame-budget'], [{ maxEvents: 1 }, 'event-budget']]) {
    const response = sse(text), metrics = instrument(response), h = harness(t, response, options);
    await h.run(); await until(() => terminal(h.events));
    assert.equal(h.events.at(-1).reason, reason);
    assert.equal(metrics.cancels, 1);
    assert.equal(await response.text(), text); noComplete(h.events); h.dispose();
  }
});

test('time budget cancels a pending clone read; original stream stays usable', async t => {
  let controller;
  const response = new Response(new ReadableStream({ start(c) { controller = c; } }),
    { headers: { 'content-type': 'text/event-stream' } });
  const metrics = instrument(response), h = harness(t, response, { maxDurationMs: 30 });
  await h.run(); await until(() => terminal(h.events));
  assert.equal(h.events.at(-1).reason, 'time-budget'); assert.equal(metrics.cancels, 1);
  controller.enqueue(encode('ORIGINAL_AFTER_CANCEL')); controller.close();
  assert.equal(await response.text(), 'ORIGINAL_AFTER_CANCEL');
});

test('large JSON stops at byte budget; content-length can prevent cloning altogether', async t => {
  for (const declared of [false, true]) {
    const text = JSON.stringify({ message: { id: 'm1', content: { parts: ['x'.repeat(4096)] } } });
    const response = new Response(text, { headers: { 'content-type': 'application/json',
      ...(declared ? { 'content-length': String(text.length) } : {}) } });
    const metrics = instrument(response), h = harness(t, response, { maxBytes: 128 });
    await h.run(); await until(() => terminal(h.events));
    assert.equal(h.events.at(-1).reason, 'byte-budget');
    assert.equal(metrics.clones, declared ? 0 : 1); assert.equal(metrics.cancels, declared ? 0 : 1);
    assert.equal(await response.text(), text); h.dispose();
  }
});

test('snapshot retains current node and bounded ancestor metadata, excludes other branches/content', async t => {
  const response = json({ current_node: 'n3', title: 'TITLE_SECRET', mapping: {
    n3: { parent: 'n2', message: { id: 'm3', author: { role: 'assistant' }, status: 'finished_successfully', content: 'SECRET' } },
    n2: { parent: 'n1', message: { id: 'm2', author: { role: 'user' } } },
    n1: { parent: null, message: { id: 'm1' } }, unrelated: { parent: null, message: { id: 'unused' } }
  } });
  const h = harness(t, response, { maxParents: 1 });
  await h.run('/backend-api/conversation/c1?token=SECRET', { method: 'GET' });
  await until(() => terminal(h.events));
  assert.ok(!h.events.some(e => ['http-accepted', 'explicit-message-status'].includes(e.type)));
  const snapshot = h.events.find(e => e.type === 'progress-metadata').metadata;
  assert.equal(snapshot.kind, 'structure-snapshot'); assert.equal(snapshot.currentNode, 'n3');
  assert.deepEqual(snapshot.nodes.map(n => n.nodeId), ['n3', 'n2']);
  assert.ok(!JSON.stringify(h.events).includes('SECRET')); assert.ok(!JSON.stringify(h.events).includes('unused'));
  noComplete(h.events);
});

test('oversize or unknown snapshot is unavailable and leaves original consumable', async t => {
  for (const data of [{ current_node: 'n1', mapping: { n1: {}, n2: {}, n3: {} } }, { nodes: 'UNKNOWN_SECRET' }]) {
    const response = json(data), h = harness(t, response, { maxSnapshotNodes: 2 });
    await h.run('/backend-api/conversation/c1', { method: 'GET' });
    await until(() => terminal(h.events));
    assert.equal(h.events.at(-1).type, 'observer-unavailable');
    assert.ok(!h.events.some(e => e.type === 'progress-metadata'));
    assert.deepEqual(await response.json(), data); h.dispose();
  }
});

test('successful bounded POST JSON emits only recognized metadata', async t => {
  const response = new Response(payload({ status: 'UNRECOGNIZED_SECRET', end_turn: 'SECRET',
    author: { role: 'UNKNOWN_SECRET' }, metadata: { turn_exchange_id: 'has spaces SECRET' } }),
  { headers: { 'content-type': 'application/json' } });
  const h = harness(t, response); await h.run(); await until(() => terminal(h.events));
  assert.deepEqual(h.events.find(e => e.type === 'progress-metadata').metadata,
    { conversationId: 'conversation-1', messageId: 'message-1' });
  assert.ok(!h.events.some(e => e.type === 'explicit-message-status'));
  assert.ok(!JSON.stringify(h.events).includes('SECRET'));
});

test('duplicate installation reuses disposal and emits once; own wrapper is restored', async t => {
  const h = harness(t, sse('data: [DONE]\n\n')); const wrapper = h.target.fetch;
  const dispose2 = install(() => assert.fail('second callback must not register'), { target: h.target, origin });
  assert.equal(dispose2, h.dispose); assert.equal(h.target.fetch, wrapper);
  await h.run(); await until(() => terminal(h.events));
  assert.equal(h.events.filter(e => e.type === 'request-observed').length, 1);
  h.dispose(); h.dispose(); assert.equal(h.target.fetch, h.original);
});

test('dispose leaves later extension wrapper in place, reinstallation has one active observer', async t => {
  const h = harness(t, sse('data: [DONE]\n\n')), ours = h.target.fetch;
  const extension = function (...args) { return Reflect.apply(ours, this, args); };
  h.target.fetch = extension; h.dispose(); assert.equal(h.target.fetch, extension);
  const events = [], nextDispose = install(e => events.push(e), { target: h.target, origin });
  await h.run(); await until(() => terminal(events));
  assert.deepEqual(h.events, []); assert.equal(events.filter(e => e.type === 'request-observed').length, 1);
  nextDispose(); assert.equal(h.target.fetch, extension);
});

test('dispose cancels pending reader and suppresses later events', async t => {
  let controller;
  const response = new Response(new ReadableStream({ start(c) { controller = c; } }),
    { headers: { 'content-type': 'text/event-stream' } });
  const metrics = instrument(response), h = harness(t, response);
  await h.run(); await until(() => metrics.clones === 1);
  h.dispose(); const count = h.events.length;
  assert.equal(metrics.cancels, 1);
  controller.enqueue(encode('data: [DONE]\n\n')); controller.close();
  await response.text(); await tick(); assert.equal(h.events.length, count);
});

test('dispose before fetch resolves suppresses cloning and subsequent observation', async () => {
  let resolve; const promise = new Promise(r => { resolve = r; }), events = [];
  const target = { fetch() { return promise; } };
  const dispose = install(e => events.push(e), { target, origin });
  target.fetch(endpoint, { method: 'POST' }); dispose();
  const response = sse('data: [DONE]\n\n'), metrics = instrument(response); resolve(response);
  await promise; await tick(); assert.equal(events.length, 1); assert.equal(metrics.clones, 0);
});

test('concurrency limit skips extra clone; disposal cancels only active observed branch', async () => {
  let controller;
  const first = new Response(new ReadableStream({ start(c) { controller = c; } }),
    { headers: { 'content-type': 'text/event-stream' } });
  const second = sse('data: [DONE]\n\n'), firstMetrics = instrument(first), secondMetrics = instrument(second);
  const responses = [first, second], events = [];
  const target = { fetch() { return Promise.resolve(responses.shift()); } };
  const dispose = install(e => events.push(e), { target, origin, maxConcurrent: 1 });
  await target.fetch(endpoint, { method: 'POST' }); await target.fetch(endpoint, { method: 'POST' });
  await until(() => events.some(e => e.reason === 'concurrency-budget'));
  assert.equal(firstMetrics.clones, 1); assert.equal(secondMetrics.clones, 0);
  dispose(); assert.equal(firstMetrics.cancels, 1);
  controller.close(); await first.text(); await second.text();
});

test('consumer throws/rejections cannot change fetch or leak unhandled failures', async t => {
  for (const callback of [() => { throw new Error('consumer'); }, () => Promise.reject(new Error('consumer'))]) {
    const h = harness(t, sse('data: [DONE]\n\n'), {}, callback);
    assert.equal(h.run(), h.promise); await until(() => terminal(h.events)); await tick(); h.dispose();
  }
});

test('clone errors and invalid UTF-8 stop observation without changing original', async t => {
  const response = sse('data: [DONE]\n\n');
  response.clone = () => { throw Error('SECRET'); };
  const h = harness(t, response); await h.run(); await until(() => terminal(h.events));
  assert.equal(h.events.at(-1).reason, 'clone-unavailable'); assert.equal(await response.text(), 'data: [DONE]\n\n');
  const bad = new Response(new Uint8Array([255, 255]), { headers: { 'content-type': 'text/event-stream' } });
  const metrics = instrument(bad), next = harness(t, bad);
  await next.run(); await until(() => terminal(next.events)); assert.equal(next.events.at(-1).reason, 'stream-error');
  assert.equal(metrics.cancels, 1); assert.deepEqual(new Uint8Array(await bad.arrayBuffer()), new Uint8Array([255, 255]));
});

test('JSON projector skips content values, rejects malformed/deep structures and prototype keys stay inert', () => {
  const projected = projectJSON('{"message":{"id":"m1","content":{"parts":["SECRET"]}},"__proto__":{"polluted":true}}', RESPONSE_SHAPE);
  assert.equal(projected.message.id, 'm1'); assert.equal(projected.message.content, undefined);
  assert.equal({}.polluted, undefined);
  for (const source of ['{"message":{},}', '{"message":{"id":"bad\\x"}}',
    '{"ignored":' + '['.repeat(60) + '0' + ']'.repeat(60) + '}', '{"message":{"id":01}}']) {
    assert.throws(() => projectJSON(source, RESPONSE_SHAPE));
  }
});

test('observer cannot mutate metadata reused by explicit status events', async t => {
  let mutationBlocked = false;
  const h = harness(t, sse('data: ' + payload() + '\n\n'), {}, event => {
    if (event.type === 'progress-metadata') {
      try { event.metadata.status = 'INJECTED_SECRET'; }
      catch { mutationBlocked = true; }
    }
  });
  await h.run(); await until(() => terminal(h.events));
  assert.equal(mutationBlocked, true);
  assert.equal(h.events.find(e => e.type === 'explicit-message-status').metadata.status, 'in_progress');
  assert.ok(!JSON.stringify(h.events).includes('INJECTED_SECRET'));
});

test('bounded snapshot collection still retains all fixed message metadata fields', async t => {
  const response = json({ current_node: 'n1', mapping: { n1: { parent: null,
    message: { id: 'm1', author: { role: 'assistant' }, status: 'in_progress', end_turn: false,
      metadata: { turn_exchange_id: 'turn1' } } } } });
  const h = harness(t, response, { maxSnapshotNodes: 1 });
  await h.run('/backend-api/conversation/c1', { method: 'GET' });
  await until(() => terminal(h.events));
  assert.deepEqual(h.events.find(e => e.type === 'progress-metadata').metadata.nodes,
    [{ nodeId: 'n1', messageId: 'm1', role: 'assistant', status: 'in_progress', endTurn: false, turnExchangeId: 'turn1' }]);
});

test('many small chunks hit cumulative byte budget and retain original bytes', async t => {
  const text = ': heartbeat\n\n'.repeat(100); let position = 0;
  const response = new Response(new ReadableStream({ pull(controller) {
    if (position === text.length) controller.close();
    else { controller.enqueue(encode(text.slice(position, position + 10))); position += 10; }
  } }), { headers: { 'content-type': 'text/event-stream' } });
  const metrics = instrument(response), h = harness(t, response, { maxBytes: 64 });
  await h.run(); const original = response.text(); await until(() => terminal(h.events));
  assert.equal(h.events.at(-1).reason, 'byte-budget'); assert.equal(metrics.cancels, 1);
  assert.equal(await original, text);
});

test('source errors keep original rejection identity and only signal observation unavailable', async t => {
  let controller;
  const response = new Response(new ReadableStream({ start(c) { controller = c; } }),
    { headers: { 'content-type': 'text/event-stream' } });
  const failure = new Error('SOURCE_SECRET'), h = harness(t, response);
  await h.run(); controller.error(failure);
  await assert.rejects(response.text(), error => error === failure);
  await until(() => terminal(h.events));
  assert.equal(h.events.at(-1).reason, 'stream-error');
  assert.ok(!JSON.stringify(h.events).includes('SOURCE_SECRET'));
});

test('request IDs stay distinct across reinstallations of the same module instance', async t => {
  const h = harness(t, sse('data: [DONE]\n\n'));
  await h.run(); await until(() => terminal(h.events));
  const firstId = h.events[0].requestId; h.dispose();
  const next = [];
  const dispose = install(e => next.push(e), { target: h.target, origin });
  await h.run(); await until(() => terminal(next));
  assert.notEqual(next[0].requestId, firstId); dispose();
});

test('200 error JSON gives only HTTP acceptance, never user-message submission confirmation', async t => {
  const response = json({ error: { message: 'ERROR_SECRET', code: 'denied' } });
  const h = harness(t, response);
  await h.run(); await until(() => terminal(h.events));
  assert.deepEqual(h.events.map(e => e.type), ['request-observed', 'http-accepted', 'observer-unavailable']);
  assert.equal(h.events[1].scope, 'transport-only'); assert.equal(h.events[1].httpStatus, 200);
  assert.equal(h.events.at(-1).reason, 'unknown-message');
  assert.ok(!JSON.stringify(h.events).includes('ERROR_SECRET')); noComplete(h.events);
  assert.deepEqual(await response.json(), { error: { message: 'ERROR_SECRET', code: 'denied' } });
});

test('200 HTML gives only HTTP acceptance, never user-message submission confirmation', async t => {
  const response = new Response('<html>LOGIN_SECRET</html>', { headers: { 'content-type': 'text/html' } });
  const metrics = instrument(response), h = harness(t, response);
  await h.run(); await until(() => terminal(h.events));
  assert.deepEqual(h.events.map(e => e.type), ['request-observed', 'http-accepted', 'observer-unavailable']);
  assert.equal(h.events[1].scope, 'transport-only'); assert.equal(h.events[1].httpStatus, 200);
  assert.equal(h.events.at(-1).reason, 'unsupported-response'); assert.equal(metrics.clones, 0);
  assert.equal(await response.text(), '<html>LOGIN_SECRET</html>'); noComplete(h.events);
});

test('204 empty response gives only HTTP acceptance, never user-message submission confirmation', async t => {
  const response = new Response(null, { status: 204, headers: { 'content-type': 'application/json' } });
  const metrics = instrument(response), h = harness(t, response);
  await h.run(); await until(() => terminal(h.events));
  assert.deepEqual(h.events.map(e => e.type), ['request-observed', 'http-accepted', 'observer-unavailable']);
  assert.equal(h.events[1].scope, 'transport-only'); assert.equal(h.events[1].httpStatus, 204);
  assert.equal(h.events.at(-1).reason, 'unsupported-response'); assert.equal(metrics.clones, 0);
  assert.equal(await response.text(), ''); noComplete(h.events);
});
