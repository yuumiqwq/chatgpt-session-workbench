'use strict';
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { dom, event, flush } = require('./dom-fixture.cjs');
const M = require('../model.js');
const S = require('../statistics.js');
const source = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const uuid = n => `${String(n).padStart(8, '0')}-abcd-4000-8000-123456789abc`;
const chat = n => `https://chatgpt.com/c/${uuid(n)}`;
function fixture() {
  const { document } = dom();
  const context = vm.createContext({ document, getComputedStyle: node => ({ visibility: 'visible', display: 'block', ...node.style }) });
  vm.runInContext(source('chatgpt-dom.js'), context);
  function node(tag, attrs = {}, text = '', parent = document.body) {
    const element = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
    if (text) element.textContent = text;
    parent?.append(element); return element;
  }
  function work(n, { text = '从启用后统计就可以了', assistant = true, agent = false, phase = 'complete', controls = true, indexed = false } = {}) {
    const outer = node('div', { 'data-turn-key': uuid(n) });
    const search = node('div', { 'data-content-search-turn-key': `fallback-turn-${n}` }, '', outer);
    const layout = node('div', { class: 'flex flex-col gap-1.5' }, '', search);
    const turn = node('div', { class: 'group flex flex-col', 'data-talvt-turn-state': phase }, '', layout);
    const content = node('div', { class: 'flex flex-col gap-3' }, '', turn);
    const user = node('div', {}, '', content);
    const heading = node('h4', {}, '你说：', user);
    const wrapper = node('div', { class: 'group/user-message', 'data-chatgpt-search-message-ids': uuid(n), 'data-chatgpt-search-unit-key': `fallback-turn-${n}:0:user` }, '', user);
    if (controls) {
      node('img', { alt: '图片文件名不计数' }, '', wrapper);
      node('button', {}, '1 个已选文本片段', wrapper);
    }
    const body = node('div', { class: 'w-full', 'data-content-search-unit-key': `fallback-turn-${n}:0:user` }, '', wrapper);
    node('p', {}, text, body);
    if (agent) {
      // Observed Work agent output starts before any assistant h4 exists.
      const block = node('div', { class: 'block-BQZwFn' }, '', content);
      block.style.display = 'contents'; block.getClientRects = () => [];
      node('span', { hidden: '', 'data-chatgpt-agent-turn-start': '' }, '', block);
      const progress = node('div', {}, indexed ? '' : '合成工具进度', block);
      if (indexed) node('button', {}, '思考过程', progress);
    }
    if (assistant) {
      const block = node('div', {}, '', content);
      if (indexed) {
        block.setAttribute('data-content-search-unit-key', `fallback-turn-${n}:2:assistant`);
        block.setAttribute('data-chatgpt-search-unit-key', `fallback-turn-${n}:2:assistant`);
        block.setAttribute('data-chatgpt-search-message-ids', `${uuid(n + 1000)} ${uuid(n + 1000)}`);
      }
      node('h4', { 'data-conversation-role': 'assistant', class: 'sr-only' }, 'ChatGPT 说：', block);
      node('div', {}, '助手正文不计数', block);
      if (controls) node('button', { 'aria-label': '复制' }, '复制', block);
    }
    return { outer, turn, heading, body, content, wrapper };
  }
  function standard(n, { text = '标准消息', author = 'user', phase } = {}) {
    const article = node('article', { 'data-testid': `conversation-turn-${n}` });
    const attrs = { 'data-message-author-role': author, 'data-message-id': `message-${n}` };
    if (phase) attrs['data-message-status'] = phase;
    const message = node('div', attrs, '', article);
    const body = node('div', { class: 'whitespace-pre-wrap' }, text, message);
    return { article, message, body };
  }
  function composer(text = '') {
    const form = node('form');
    const input = node('div', { contenteditable: 'true', 'data-composer-markdown': '', role: 'textbox', 'aria-label': '询问 ChatGPT', class: 'ProseMirror' }, '', form);
    node('p', {}, text, input);
    const send = node('button', { 'aria-label': '发送消息', type: 'submit' }, '', form);
    return { input, send, form };
  }
  return { document, context, D: context.BookmarkChatDOM, node, work, standard, composer };
}

async function contentFixture({ route = chat(1), beforeStart, initial = {}, incognito = false, connectNative, contentTimerDelay, startedAt = Date.parse('2026-10-17T04:59:59+08:00') } = {}) {
  const f = fixture(), { document, context } = f;
  let now = startedAt, nextTimer = 0, receiver;
  const contentReceivers = [];
  const timers = new Map(), observers = [], observerOptions = [], events = {}, calls = [], writes = [], values = structuredClone(initial);
  values.sessionBookmarksRefreshCadence ||= { schema: 2, entries: [], notBefore: 0 };
  const window = { addEventListener(type, handler) { (events[type] ??= []).push(handler); }, navigation: { addEventListener(type, handler) { (events[type] ??= []).push(handler); } } };
  window.top = window;
  const location = { href: route }, changes = event();
  const panelMessages = event();
  const sessionValues = {};
  const chrome = {
    scripting: { async executeScript() { return [{ frameId: 0, documentId: 'browser-document', result: location.href }]; } },
    runtime: { id: 'test', getURL: file => `chrome-extension://test/${file}`,
      onInstalled: event(), onStartup: event(), onConnect: event(), onMessage: { addListener(handler) { if (!receiver) receiver = handler; else contentReceivers.push(handler); } },
      async sendMessage(message) {
        calls.push(structuredClone(message));
        if (['session-bookmarks-codex','session-bookmarks-marker'].includes(message.channel)) { await panelMessages.emit(message); return; }
        return new Promise(resolve => {
          const sender = { id: 'test', frameId: 0, documentId: 'browser-document', documentLifecycle: 'active', url: location.href, tab: { id: 1, url: location.href, windowId: 1, incognito } };
          if (!receiver(message, sender, result => resolve(structuredClone(result)))) resolve(undefined);
        });
      } },
    tabs: { async get() { return { id: 1, url: location.href, incognito }; },
      async query() { return [{ id: 1, windowId: 1, active: true, url: location.href, incognito }]; },
      async sendMessage(tabId, message) {
        return new Promise(resolve => {
          let responded = false, pending = false;
          for (const listener of contentReceivers) pending = listener(message, { id: 'test', url: chrome.runtime.getURL('background.js') }, value => { responded = true; resolve(value); }) || pending;
          if (!responded && !pending) resolve(undefined);
        });
      } },
    sidePanel: { async setPanelBehavior() {} },
    storage: { onChanged: changes, session: {
      async get() { return structuredClone(sessionValues); },
      async set(data) { Object.assign(sessionValues, structuredClone(data)); await changes.emit(Object.fromEntries(Object.keys(data).map(key => [key, {}])), 'session'); }
    }, local: {
      async get() { return structuredClone(values); },
      async set(data) { writes.push(structuredClone(data)); Object.assign(values, structuredClone(data)); await changes.emit(Object.fromEntries(Object.keys(data).map(key => [key, {}])), 'local'); }
    } }
  };
  if (connectNative) chrome.runtime.connectNative = connectNative;
  class ClockDate extends Date { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return now; } }
  Object.assign(context, { window, location, chrome, URL, crypto, queueMicrotask, Date: ClockDate, console,
    setTimeout(fn, delay = 0) { const id = ++nextTimer; timers.set(id, { fn, at: now + delay }); return id; },
    clearTimeout(id) { timers.delete(id); }, MutationObserver: class { constructor(handler) { this.handler = handler; observers.push(handler); } observe(target, options) { observerOptions.push({ handler: this.handler, options }); } } });
  context.importScripts = (...files) => files.forEach(file => vm.runInContext(source(file), context));
  vm.runInContext(source('background.js'), context);
  await beforeStart?.(f);
  // Separate globals let regressions throttle page timers without throttling the
  // extension worker, matching the browser's different scheduling domains.
  const contentContext = contentTimerDelay ? vm.createContext({ ...context,
    setTimeout(fn, delay = 0) { return context.setTimeout(fn, Math.max(delay, contentTimerDelay())); }
  }) : context;
  vm.runInContext(source('quick-button.js'), contentContext);
  vm.runInContext(source('quick-guide.js'), contentContext);
  vm.runInContext(source('content.js'), contentContext);
  await flush();
  async function advance(ms = 100) {
    now += ms;
    for (let i = 0; i < 30; i++) {
      const due = [...timers].filter(([, value]) => value.at <= now);
      if (!due.length) break;
      for (const [id, value] of due) { timers.delete(id); value.fn(); }
      await flush();
    }
    await flush();
  }
  async function elapse(ms) {
    const end = now + ms;
    while (timers.size) {
      const next = Math.min(...[...timers.values()].map(timer => timer.at));
      if (next > end) break;
      await advance(Math.max(0, next - now));
    }
    await advance(end - now);
  }
  async function mutate(ms = 100, records = []) { observers.forEach(handler => handler(records)); await advance(ms); }
  async function attribute(name, ms = 100) {
    for (const { handler, options } of observerOptions) if (options.attributes && (!options.attributeFilter || options.attributeFilter.includes(name))) handler([{ type: 'attributes', attributeName: name }]);
    await advance(ms);
  }
  const dispatch = (type, target, extra = {}) => document.documentElement.emit(type, { target, ...extra });
  const navigate = async url => { location.href = url; for (const handler of events.currententrychange || []) handler({}); await advance(); };
  const emitWindow = async (type, event = {}) => { for (const handler of events[type] || []) handler(event); await flush(); };
  async function mountPanel({ clipboard, nativeAPI = true } = {}) {
    await vm.runInContext('receivers.scan()', context);
    const panel = dom(); panel.panelHTML(source('panel.html'));
    const panelChrome = { ...chrome,
      tabs: { ...chrome.tabs, async query() { return [{ id: 1, windowId: 1, active: true, incognito, url: location.href }]; } },
      windows: { async getCurrent() { return { id: 1, incognito }; }, async getLastFocused() { return { id: 1, incognito }; } },
      runtime: { ...chrome.runtime, onMessage: panelMessages,
        sendMessage(message) {
          return new Promise(resolve => {
            if (!receiver(message, { id: 'test', url: chrome.runtime.getURL('panel.html') }, result => resolve(structuredClone(result)))) resolve(undefined);
          });
        }
      }
    };
    if (!nativeAPI) delete panelChrome.runtime.connectNative;
    const scope = vm.createContext({ chrome: panelChrome, document: panel.document, window: { addEventListener() {} },
      getComputedStyle: node => ({ display: node.hidden ? 'none' : 'block', visibility: 'visible', getPropertyValue: () => '', ...node.style }),
      crypto, URL, console, navigator: { clipboard }, queueMicrotask, Date: ClockDate, setTimeout: context.setTimeout, clearTimeout: context.clearTimeout });
    for (const [, file] of source('panel.html').matchAll(/<script src="([^"]+)"/g)) vm.runInContext(source(file), scope);
    await flush();
    return panel.document;
  }
  return { ...f, contentContext, window, location, chrome, contentReceivers, calls, writes, values, advance, elapse, mutate, dispatch, navigate, now: () => now,
    emitWindow, attribute, mountPanel, stats: () => values[S.KEY], bookmark: n => values.sessionBookmarks?.bookmarks.find(item => item.id === M.normalizeURL(chat(n)).id) };
}
module.exports = { fixture, contentFixture, uuid, chat };
