// Provisional schema adapter. Not installed by the manifest: no live endpoint sample yet.
(function(root){
'use strict';
const {projectJSON,REQUEST_SHAPE,RESPONSE_SHAPE,SNAPSHOT_SHAPE}=typeof module!=="undefined"&&module.exports?require("./network-metadata.js"):root.BookmarkNetworkMetadata;

const installs = new WeakMap();
let sequence = 0;
const roles = new Set(['assistant', 'user', 'system', 'tool']);
const statuses = new Set(['in_progress', 'finished_successfully', 'finished_partial', 'failed', 'cancelled']);
const actions = new Set(['next', 'continue', 'variant', 'regenerate']);
const id = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value) ? value : undefined;
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const ownValue = (object, key) => object && Object.getOwnPropertyDescriptor(object, key)?.value;
const compact = value => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined));
const freeze = value => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
};
const limit = (value, fallback, ceiling) => Number.isFinite(value) && value > 0
  ? Math.min(Math.floor(value), ceiling) || 1 : fallback;
const DEFAULT_LIMITS = Object.freeze({ maxBytes: 262144, maxFrameBytes: 65536,
  maxRequestBytes: 32768, maxDurationMs: 5000, maxEvents: 128,
  maxConcurrent: 4, maxSnapshotNodes: 32, maxParents: 8 });

function messageMeta(message) {
  if (!record(message)) return null;
  const messageId = id(message.id);
  if (!messageId) return null;
  return compact({ messageId, role: roles.has(message.author?.role) ? message.author.role : undefined,
    status: statuses.has(message.status) ? message.status : undefined,
    endTurn: typeof message.end_turn === 'boolean' ? message.end_turn : undefined,
    turnExchangeId: id(message.metadata?.turn_exchange_id) });
}

function requestInfo(args, base, requestBudget) {
  const [input, init] = args;
  let raw, method = 'GET';
  if (typeof input === 'string') raw = input;
  else if (input instanceof URL) raw = Object.getOwnPropertyDescriptor(URL.prototype, 'href').get.call(input);
  else if (typeof Request !== 'undefined' && input instanceof Request) {
    raw = Object.getOwnPropertyDescriptor(Request.prototype, 'url').get.call(input);
    method = Object.getOwnPropertyDescriptor(Request.prototype, 'method').get.call(input);
  } else return null;
  // Accessor-based init is left entirely to fetch. Never invoke its getters twice.
  if (init != null) {
    if (!record(init) || Object.getPrototypeOf(init) !== Object.prototype && Object.getPrototypeOf(init) !== null) return null;
    const descriptor = Object.getOwnPropertyDescriptor(init, 'method');
    if (descriptor && !Object.hasOwn(descriptor, 'value')) return null;
    if (descriptor?.value !== undefined) {
      if (typeof descriptor.value !== 'string') return null;
      method = descriptor.value;
    }
  }
  method = method.toUpperCase();
  const rawPath = raw.split(/[?#]/, 1)[0];
  if (/[\\%\s]/.test(rawPath) || /(?:^|\/)\.{1,2}(?:\/|$)/.test(rawPath)) return null;
  const url = new URL(raw, base);
  if (url.origin !== new URL(base).origin) return null;
  let endpoint, conversationId;
  if (method === 'POST' && ['/backend-api/conversation', '/backend-api/f/conversation'].includes(url.pathname)) {
    endpoint = url.pathname;
  } else if (method === 'GET') {
    const match = /^\/backend-api\/conversation\/([A-Za-z0-9_-]{1,128})$/.exec(url.pathname);
    if (match) { endpoint = '/backend-api/conversation/:id'; conversationId = match[1]; }
  }
  if (!endpoint) return null;
  const meta = compact({ conversationId });
  const body = ownValue(init, 'body');
  if (method === 'POST' && typeof body === 'string' && body.length <= requestBudget &&
      new TextEncoder().encode(body).byteLength <= requestBudget) {
    try {
      const data = projectJSON(body, REQUEST_SHAPE, { maxItems: 16 });
      Object.assign(meta, compact({ conversationId: id(data.conversation_id),
        parentMessageId: id(data.parent_message_id), action: actions.has(data.action) ? data.action : undefined }));
      const messageIds = Array.isArray(data.messages) ? data.messages.map(m => id(m?.id)).filter(Boolean) : [];
      if (messageIds.length) meta.messageIds = messageIds;
    } catch { /* Metadata absence is a recheck signal, never a send failure. */ }
  }
  return { method, endpoint, metadata: meta };
}

/** Installs one callback per target. Repeated installs return the first dispose.
 * Events are untrusted page hints; consumers must corroborate with current DOM.
 */
function install(observer, options = {}) {
  if (typeof observer !== 'function') throw new TypeError('observer must be a function');
  const target = options.target ?? globalThis;
  const installed = installs.get(target);
  if (installed) return installed.dispose;
  const original = target.fetch;
  if (typeof original !== 'function') throw new TypeError('target.fetch must be a function');
  const base = options.origin ?? target.location?.origin;
  const origin = new URL(base).origin;
  if (!/^https?:/.test(origin)) throw new TypeError('HTTP(S) origin required');
  const limits = Object.fromEntries(Object.entries(DEFAULT_LIMITS).map(([key, value]) =>
    [key, limit(options[key], value, value)]));
  let active = true;
  const tasks = new Set();
  function emit(event) {
    if (!active) return;
    try {
      const returned = observer(freeze({ schemaVersion: 1, source: 'passive-fetch',
        trust: 'untrusted-page-signal', ...event }));
      // A consumer rejection cannot become an unhandled observation rejection.
      if (returned instanceof Promise) returned.catch(() => {});
    } catch { /* Consumer exceptions do not escape into fetch. */ }
  }
  function start(info) {
    const requestId = `network-${++sequence}`;
    const common = { requestId, method: info.method, endpoint: info.endpoint };
    const send = (type, extra = {}) => emit({ ...common, type, ...extra });
    send('request-observed', { metadata: info.metadata });
    return send;
  }
  async function observe(response, info, send) {
    if (!active) return;
    const status = response.status;
    if (!(status >= 200 && status < 300)) {
      send('transport-ended', { reason: 'http-error', httpStatus: status }); return;
    }
    if (info.method === 'POST') send('http-accepted', { httpStatus: status, scope: 'transport-only' });
    if (!active) return;
    const mime = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    const mode = mime === 'text/event-stream' && info.method === 'POST' ? 'sse'
      : mime === 'application/json' ? 'json' : null;
    if (!mode || !response.body) { send('observer-unavailable', { reason: 'unsupported-response' }); return; }
    if (tasks.size >= limits.maxConcurrent) { send('observer-unavailable', { reason: 'concurrency-budget' }); return; }
    const length = response.headers.get('content-length');
    if (length && /^\d+$/.test(length) && Number(length) > limits.maxBytes) {
      send('observer-unavailable', { reason: 'byte-budget' }); return;
    }
    let reader;
    try { reader = response.clone().body.getReader(); }
    catch { send('observer-unavailable', { reason: 'clone-unavailable' }); return; }
    let stopped = false, timer, resolveStop, eventCount = 0;
    const stopSignal = new Promise(resolve => { resolveStop = resolve; });
    const cancelled = Symbol('cancelled');
    const started = performance.now();
    const cancel = () => {
      // tee cancellation may await the original branch; never await it here.
      try { Promise.resolve(reader.cancel()).catch(() => {}); } catch { /* Already closed. */ }
    };
    const stop = (type, reason, cancelReader = true) => {
      if (stopped) return;
      stopped = true;
      clearTimeout(timer);
      tasks.delete(task);
      if (cancelReader) cancel();
      resolveStop(cancelled);
      if (type) send(type, { reason });
    };
    const task = { dispose: () => stop(null, 'disposed') };
    tasks.add(task);
    timer = setTimeout(() => stop('observer-unavailable', 'time-budget'), limits.maxDurationMs);
    const withinTime = () => {
      if (performance.now() - started >= limits.maxDurationMs) stop('observer-unavailable', 'time-budget');
      return !stopped;
    };
    const metadata = (type, data) => {
      if (!withinTime()) return;
      if (++eventCount > limits.maxEvents) { stop('observer-unavailable', 'event-budget'); return; }
      send(type, { metadata: data });
    };
    function consumeJSON(text) {
      let data;
      try { data = projectJSON(text, info.method === 'GET' ? SNAPSHOT_SHAPE : RESPONSE_SHAPE,
        { maxItems: info.method === 'GET' ? limits.maxSnapshotNodes : 16 }); }
      catch { stop('observer-unavailable', 'unknown-json'); return; }
      if (!withinTime()) return;
      if (info.method === 'GET') {
        const currentNode = id(data.current_node);
        if (!currentNode || !record(data.mapping) || !Object.hasOwn(data.mapping, currentNode)) {
          stop('observer-unavailable', 'unknown-snapshot'); return;
        }
        const nodes = [], visited = new Set();
        let nodeId = currentNode;
        while (nodeId && nodes.length <= limits.maxParents && !visited.has(nodeId)) {
          visited.add(nodeId);
          const node = data.mapping[nodeId];
          if (!record(node)) break;
          nodes.push(compact({ nodeId, parentId: id(node.parent), ...messageMeta(node.message) }));
          nodeId = id(node.parent);
        }
        metadata('progress-metadata', { kind: 'structure-snapshot',
          conversationId: info.metadata.conversationId, currentNode, nodes });
        return;
      }
      const message = messageMeta(data.message);
      if (!message) { stop('observer-unavailable', 'unknown-message'); return; }
      const extracted = compact({ conversationId: id(data.conversation_id), ...message });
      metadata('progress-metadata', extracted);
      if (!stopped && (message.status !== undefined || message.endTurn !== undefined)) {
        metadata('explicit-message-status', extracted);
      }
    }
    function frame(text) {
      if (!text || stopped) return;
      const data = [];
      for (const line of text.split('\n')) {
        if (!line || line.startsWith(':')) continue;
        const colon = line.indexOf(':');
        const name = colon < 0 ? line : line.slice(0, colon);
        let value = colon < 0 ? '' : line.slice(colon + 1);
        if (value.startsWith(' ')) value = value.slice(1);
        if (name === 'data') data.push(value);
        else if (name === 'event' && (value === '' || value === 'message')) continue;
        else { stop('observer-unavailable', 'unknown-sse-field'); return; }
      }
      if (!data.length) return;
      const payload = data.join('\n');
      if (payload === '[DONE]') { stop('transport-ended', 'sse-done'); return; }
      consumeJSON(payload);
    }
    let bytes = 0, buffer = '', pendingCR = false;
    const decoder = new TextDecoder('utf-8', { fatal: true });
    function append(text, final = false) {
      if (mode === 'json') { buffer += text; return; }
      if (pendingCR) { text = '\r' + text; pendingCR = false; }
      if (!final && text.endsWith('\r')) { pendingCR = true; text = text.slice(0, -1); }
      buffer += text.replace(/\r\n?/g, '\n');
      let boundary;
      while (!stopped && (boundary = buffer.indexOf('\n\n')) >= 0) {
        const next = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        if (new TextEncoder().encode(next).byteLength > limits.maxFrameBytes) {
          stop('observer-unavailable', 'frame-budget'); return;
        }
        frame(next);
      }
      if (!stopped && new TextEncoder().encode(buffer).byteLength > limits.maxFrameBytes) {
        stop('observer-unavailable', 'frame-budget');
      }
    }
    try {
      while (!stopped) {
        if (!withinTime()) break;
        const read = await Promise.race([reader.read(), stopSignal]);
        if (read === cancelled || stopped || !withinTime()) break;
        if (read.done) {
          append(decoder.decode(), true);
          if (stopped) break;
          if (mode === 'json') consumeJSON(buffer);
          // SSE requires a blank line. An incomplete final frame is discarded.
          if (!stopped) stop('transport-ended', mode === 'sse' && buffer.trim() ? 'eof-incomplete-frame' : 'eof', false);
          break;
        }
        if (!(read.value instanceof Uint8Array)) { stop('observer-unavailable', 'unsupported-chunk'); break; }
        bytes += read.value.byteLength;
        if (bytes > limits.maxBytes) { stop('observer-unavailable', 'byte-budget'); break; }
        append(decoder.decode(read.value, { stream: true }));
      }
    } catch { stop('observer-unavailable', 'stream-error'); }
    finally {
      buffer = '';
      clearTimeout(timer);
      tasks.delete(task);
      try { reader.releaseLock(); } catch { /* Cancellation already requested. */ }
    }
  }
  function wrapper(...args) {
    // Call immediately with the original receiver/arguments; synchronous errors
    // pass straight through. Return the exact original promise/return value.
    const result = Reflect.apply(original, this, args);
    if (!active) return result;
    try {
      const info = requestInfo(args, origin, limits.maxRequestBytes);
      if (!info) return result;
      const send = start(info);
      Promise.prototype.then.call(result,
        response => observe(response, info, send).catch(() => send('observer-unavailable', { reason: 'observation-error' })),
        () => send('transport-ended', { reason: 'fetch-rejected' })
      ).catch(() => {});
    } catch { /* Instrumentation cannot alter the caller's result. */ }
    return result;
  }
  function dispose() {
    if (!active) return;
    active = false;
    for (const task of tasks) task.dispose();
    // Another extension may now own fetch. Leave its wrapper intact.
    if (target.fetch === wrapper) target.fetch = original;
    installs.delete(target);
  }
  target.fetch = wrapper;
  installs.set(target, { dispose });
  return dispose;
}

const api={install,DEFAULT_LIMITS};if(typeof module!=="undefined"&&module.exports)module.exports=api;else root.BookmarkPassiveNetwork=api;
})(globalThis);
