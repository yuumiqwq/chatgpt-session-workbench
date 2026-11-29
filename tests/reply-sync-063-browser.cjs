'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const uuid = n => `${String(n).padStart(8, '0')}-abcd-4000-8000-123456789abc`;
const chat = n => `https://chatgpt.com/c/${uuid(n)}`;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const loads = {};
function serve(req, res) {
  if (![81, 82].some(n => req.url === `/c/${uuid(n)}`)) return false;
  loads[req.url] = (loads[req.url] || 0) + 1;
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(`<!doctype html><meta charset="utf-8"><title>063 local reply fixture</title><main></main>
    <form onsubmit="event.preventDefault()"><textarea id="prompt-textarea"></textarea><button type="button" data-testid="send-button">Send</button></form>
    <script>window.loads=1;window.kind=${req.url.includes(uuid(81)) ? "'work'" : "'standard'"};
    window.turn=(n,phase='in_progress',text='local user',assistant=true)=>{
      const id=String(n).padStart(8,'0')+'-abcd-4000-8000-123456789abc';
      const html=kind==='work'?'<div data-turn-key="'+id+'"><div data-talvt-turn-state="'+phase+'"><h4>You said:</h4><div class="w-full" data-content-search-unit-key="user"><div data-user-message-bubble="true">'+text+'</div></div>'+(assistant?'<div style="display:contents"><span hidden data-chatgpt-agent-turn-start></span><div>local answer</div></div>':'')+'</div></div>':'<article><div data-message-author-role="user" data-message-id="user-'+n+'"><div class="whitespace-pre-wrap">'+text+'</div></div></article>'+(assistant?'<article><div data-message-author-role="assistant" data-message-id="answer-'+n+'" data-message-status="'+phase+'">local answer</div></article>':'');
      if(kind==='work'||!assistant)document.querySelector('main').innerHTML=html;else document.querySelector('main').insertAdjacentHTML('beforeend',html);
    };
    window.finish=()=>Array.from(document.querySelectorAll(kind==='work'?'[data-talvt-turn-state]':'[data-message-author-role=assistant]')).at(-1).setAttribute(kind==='work'?'data-talvt-turn-state':'data-message-status','complete');turn(1);</script>`);
  return true;
}
// Test-only fault injection precedes the unchanged production content script in
// an isolated copy. It never touches the installed extension or user profile.
const prelude = `globalThis.__reply063={mute:false,fail:0,scans:0,fingerprints:0,signalReads:0,scanMs:0,signalMs:0};
{const Native=MutationObserver;globalThis.MutationObserver=class extends Native{constructor(fn){super((r,o)=>{if(!__reply063.mute)fn(r,o);});}};
for(const key of ['messages','replyFingerprint','replySignal']){const original=BookmarkChatDOM[key];BookmarkChatDOM[key]=(...args)=>{const at=performance.now();try{return original(...args);}finally{__reply063[key==='messages'?'scans':key==='replySignal'?'signalReads':'fingerprints']++;__reply063[key==='replySignal'?'signalMs':'scanMs']+=performance.now()-at;}};}
const send=chrome.runtime.sendMessage.bind(chrome.runtime);chrome.runtime.sendMessage=(m,...rest)=>{if(m.action==='reply-observe'&&__reply063.fail>0){__reply063.fail--;return Promise.reject(Error('Receiving end does not exist'));}return send(m,...rest);};}
`;
async function run({ send, runtime, until, worker, origin, version, output, socket }) {
  const started = performance.now(), steps = [], costs = [];
  const before = await worker('chrome.tabs.query({}).then(t=>t.map(t=>t.id))');
  await worker(`chrome.storage.local.set({sessionBookmarksOnboarding:{version:1,status:'existing',step:0,hint:'off'},sessionBookmarks:(()=>{let s=BookmarkModel.emptyState();for(const n of [81,82])s=BookmarkModel.addBookmark(s,{url:'https://chatgpt.com/c/'+String(n).padStart(8,'0')+'-abcd-4000-8000-123456789abc',title:'063 '+n});return s;})()})`);
  const panelTarget = await send('Target.createTarget', { url: `${origin}/panel.html`, background: true });
  const panelSession = (await send('Target.attachToTarget', { targetId: panelTarget.targetId, flatten: true })).sessionId;
  const panel = runtime(panelSession);
  await until(() => panel('document.querySelectorAll(".bookmark").length'), n => n === 2, 'panel mounted');
  for (const n of [81, 82]) {
    const tab = await worker(`chrome.tabs.create({url:${JSON.stringify(chat(n))},active:false})`);
    const target = await until(async () => (await send('Target.getTargets')).targetInfos.find(t => t.url === chat(n)), Boolean, 'owned page');
    const session = (await send('Target.attachToTarget', { targetId: target.targetId, flatten: true })).sessionId;
    const contexts = [];
    const listener = event => { const m = JSON.parse(event.data); if (m.sessionId === session && m.method === 'Runtime.executionContextCreated') contexts.push(m.params.context); };
    socket.addEventListener('message', listener);
    await send('Runtime.enable', {}, session);
    const page = runtime(session);
    await until(() => page('typeof turn'), v => v === 'function', 'fixture ready');
    let contextId;
    await until(async () => {
      for (const c of contexts.filter(c => !c.auxData?.isDefault)) {
        const r = await send('Runtime.evaluate', { expression: 'typeof __reply063', returnByValue: true, contextId: c.id }, session);
        if (r.result?.value === 'object') return contextId = c.id;
      }
      return null;
    }, Boolean, 'extension isolated world');
    socket.removeEventListener('message', listener);
    const isolated = async expression => {
      const r = await send('Runtime.evaluate', { expression, contextId, awaitPromise: true, returnByValue: true }, session);
      if (r.exceptionDetails) throw Error(JSON.stringify(r.exceptionDetails)); return r.result.value;
    };
    const id = `chatgpt:${uuid(n)}`, row = `[data-bookmark-id="${id}"]`;
    const read = () => worker(`chrome.storage.local.get('sessionBookmarks').then(s=>s.sessionBookmarks.bookmarks.find(b=>b.id===${JSON.stringify(id)})?.replyState)`);
    const marker = () => panel(`document.querySelector(${JSON.stringify(row)})?.querySelector('.reply-marker')?.textContent||null`);
    async function state(phase, red) {
      const value = await until(read, s => s?.phase === phase, `${n} persisted ${phase}`);
      await until(marker, m => m === red, `${n} marker ${phase}`); return value;
    }
    await state('generating', null);
    await sleep(process.env.WORKBENCH_REAL_THROTTLE === '1' ? 2300 : 500); // Drain the acknowledgement-triggered storage read before measuring idle cost.
    await isolated('__reply063.mute=true;__reply063.scans=0;__reply063.fingerprints=0;__reply063.signalReads=0;__reply063.scanMs=0;__reply063.signalMs=0');
    await sleep(11000);
    const idle = await isolated('({...__reply063})');
    assert.equal(idle.scans, 0); assert.equal(idle.fingerprints, 0);
    assert.equal(idle.signalReads, 1);
    assert.equal(await marker(), null);
    const at = performance.now(); await page('finish()');
    await state('complete', '!');
    costs.push({ kind: n === 81 ? 'work' : 'standard', visibility: await page('document.visibilityState'), idleMs: 11000, idle, missedMutationLatencyMs: Math.round(performance.now() - at), recovered: await isolated('({...__reply063})') });
    steps.push(`${n}: generation quiet without scans; missed completion persisted and panel painted without F5`);
    await isolated('__reply063.mute=false');
    await page('turn(2)'); await state('generating', null);
    const eventAt = performance.now(); await page('finish()'); await state('complete', '!');
    costs.at(-1).eventCompletionLatencyMs = Math.round(performance.now() - eventAt);
    assert.ok(costs.at(-1).eventCompletionLatencyMs < (process.env.WORKBENCH_REAL_THROTTLE === '1' ? 3500 : 1500));
    steps.push(`${n}: real completion mutation bypasses the sparse fallback`);
    await page('turn(3)'); await state('generating', null);
    // A real repository storage failure occurs once, and no subsequent mutation is delivered.
    await worker(`globalThis.__failSave063=true;if(!globalThis.__set063){globalThis.__set063=chrome.storage.local.set.bind(chrome.storage.local);chrome.storage.local.set=async data=>{if(globalThis.__failSave063&&data.sessionBookmarks){globalThis.__failSave063=false;throw Error('063 storage offline');}return __set063(data);};}`);
    await isolated('__reply063.mute=true'); await page('finish()'); await state('complete', '!');
    steps.push(`${n}: one real storage rejection retried without a later DOM event`);
    // Simulated content transport loss reconnects with the same observation revision.
    await isolated('__reply063.mute=false'); await page('turn(4)'); await state('generating', null);
    await isolated('__reply063.fail=1;__reply063.mute=true'); await page('finish()'); await state('complete', '!');
    steps.push(`${n}: disconnected content transport reconnects without page reload`);
    // Simulate a suspended renderer, finish while frozen, then restore it.
    await isolated('__reply063.mute=false'); await page('turn(5)'); await state('generating', null);
    await page('finish()'); await send('Page.setWebLifecycleState', { state: 'frozen' }, session);
    await sleep(700); await send('Page.setWebLifecycleState', { state: 'active' }, session);
    await page('window.dispatchEvent(new PageTransitionEvent("pageshow",{persisted:true}))');
    await state('complete', '!');
    steps.push(`${n}: renderer freeze/restore completion reaches storage and panel`);
    // Send only inside the synthetic fixture; no request or real conversation exists.
    const sendAt = performance.now();
    await page(`document.querySelector('textarea').value='next';document.querySelector('[data-testid=send-button]').click();turn(6,'in_progress','',false)`);
    await sleep(350); assert.equal(await marker(), '!');
    await page(`document.querySelector(kind==='work'?'[data-user-message-bubble]':'.whitespace-pre-wrap').textContent='next'`);
    await until(read, s => s?.author === 'user', 'hydrated user persisted'); await until(marker, m => m === null, 'hydrated user clear');
    costs.at(-1).userClearIncludingPlaceholderMs = Math.round(performance.now() - sendAt);
    steps.push(`${n}: empty placeholder retains marker; matched hydrated user clears without F5`);
    assert.equal(loads[`/c/${uuid(n)}`], 1, 'exactly one HTTPS document load; no F5/reload');
    await worker(`chrome.tabs.remove(${tab.id})`);
  }
  const screenshot = await send('Page.captureScreenshot', { format: 'png' }, panelSession);
  fs.writeFileSync(path.join(output, 'panel-final.png'), Buffer.from(screenshot.data, 'base64'));
  await send('Target.closeTarget', { targetId: panelTarget.targetId });
  const after = await worker('chrome.tabs.query({}).then(t=>t.map(t=>t.id))'); assert.deepEqual(after, before);
  const report = { passed: true, browser: version.product, mode: 'isolated headless Edge MV3; local synthetic HTTPS; test-only observer/transport faults; no F5',
    timerThrottling: process.env.WORKBENCH_REAL_THROTTLE === '1' ? 'browser defaults' : 'disabled by test harness', steps, costs, loads, before, after, elapsedMs: Math.round(performance.now() - started) };
  fs.writeFileSync(path.join(output, 'report-063.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2)); return report;
}
module.exports = { serve, run };
if (require.main === module) {
  const root = path.resolve(__dirname, '..');
  const output = path.resolve(process.env.WORKBENCH_BROWSER_OUTPUT || path.join(root, 'codex-generated/validation/reply-mv3'));
  const extension = path.join(output, 'fault-injected-extension'); fs.mkdirSync(extension, { recursive: true });
  for (const file of fs.readdirSync(root)) if (/\.(?:js|json|html|css)$/.test(file)) fs.copyFileSync(path.join(root, file), path.join(extension, file));
  fs.cpSync(path.join(root, 'icons'), path.join(extension, 'icons'), { recursive: true });
  fs.writeFileSync(path.join(extension, 'content.js'), prelude + fs.readFileSync(path.join(root, 'content.js'), 'utf8'));
  process.env.WORKBENCH_EXTENSION_ROOT = extension; process.env.WORKBENCH_BROWSER_OUTPUT = output; process.env.WORKBENCH_REPLY_063 = '1';
  require('./session-refresh-mv3.cjs');
}
