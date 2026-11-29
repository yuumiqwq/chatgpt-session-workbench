'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const O = require('../onboarding.js');
const M = require('../model.js');
const { createPrompt } = require('../quick-guide.js');
const { dom, event, flush } = require('./dom-fixture.cjs');
const url = 'https://chatgpt.com/c/12345678-abcd-4000-8000-123456789abc';
const id = M.normalizeURL(url).id;
function fixture() {
  const values = { sessionBookmarks: { untouched: true }, sessionBookmarksDailyStats: { untouched: true } };
  const writes = [], changed = event(), tabs = new Map([[1, { id: 1, windowId: 7, active: true, url }], [2, { id: 2, windowId: 7, active: false, url }]]);
  const visible = new Set([7]); let counter = 0;
  const storage = { async get() { return structuredClone(values); }, async set(data) {
    if (storage.fail) { storage.fail = false; throw Error('storage unavailable'); }
    writes.push(structuredClone(data)); Object.assign(values, structuredClone(data)); void changed.emit(data, 'local');
  } };
  const options = { hasPanel: win => visible.has(win), getTab: async tabId => tabs.get(tabId), newId: () => 'run-' + ++counter };
  const store = O.createStore(storage, options);
  const context = tabId => ({ tabId, windowId: tabs.get(tabId)?.windowId ?? 7, id });
  const move = async (view, step) => {
    if ((step === view.step + 1 || step === 4 && view.step === 2) && view.part < O.lastPart(view.step)) view = await store.dispatch('tutorial-step', { windowId: 7, runId: view.runId, expectedStep: view.step, expectedPart: view.part, step: view.step, part: view.part + 1 });
    if (step === view.step - 1 && view.part > 0) view = await store.dispatch('tutorial-step', { windowId: 7, runId: view.runId, expectedStep: view.step, expectedPart: view.part, step: view.step, part: view.part - 1 });
    return store.dispatch('tutorial-step', { windowId: 7, runId: view.runId, expectedStep: view.step, expectedPart: view.part, step, part: step < view.step ? O.lastPart(step) : 0 });
  };
  async function arm() { await store.initialize('install'); const v = await store.dispatch('tutorial-open', { windowId: 7 }); return move(v, 1); }
  return { values, writes, changed, tabs, visible, storage, options, store, context, move, arm };
}
test('初装初始化可晚于第一次打开；升级和既有用户不强制启动，独立键不改收藏统计', async () => {
  const f = fixture(), before = structuredClone(f.values);
  assert.deepEqual(await f.store.dispatch('tutorial-open', { windowId: 7 }), { show: false }); assert.equal(f.writes.length, 0);
  await f.store.initialize('install');
  const views = await Promise.all([7, 8].map(async windowId => { f.visible.add(windowId); return f.store.dispatch('tutorial-open', { windowId }); }));
  assert.equal(views[0].show, true); assert.equal(views[1].show, false);
  await f.store.initialize('update'); assert.equal(f.values[O.KEY].status, 'active');
  for (const [key, value] of Object.entries(before)) assert.deepEqual(f.values[key], value);
  assert.ok(f.writes.every(data => Object.keys(data).join() === O.KEY));
  const upgrade = fixture(); await upgrade.store.initialize('update'); await upgrade.store.initialize('install');
  assert.deepEqual(await upgrade.store.dispatch('tutorial-open', { windowId: 7 }), { show: false });
  assert.equal((await upgrade.store.dispatch('tutorial-restart', { windowId: 7 })).show, true);
});

test('060 十步与 Codex 子气泡边界，旧七步按语义迁移且保留认领与书签', async () => {
  const titles = require('../tutorial.js').steps.map(step => step.title);
  assert.deepEqual(titles, ['收藏当前对话', '悬浮球快速收藏', '添加 Codex', '添加 Dots', '分类结构：类别—项目（可选）—会话', '已打开的会话、当前会话', '关闭已打开的会话', '新建会话', '会话的状态标识', '结束处理并移除']);
  const mapped = [0, 1, 4, 5, 6, 8, 9];
  for (let step = 0; step < mapped.length; step++) {
    const f = fixture(), claim = { tabId: 1, id, token: 'unique-legacy-' + step };
    f.values[O.KEY] = { version: 1, status: 'active', runId: 'legacy-' + step, windowId: 7, step, hint: 'claimed', claim };
    const before = structuredClone(f.values.sessionBookmarks);
    const view = await f.store.dispatch('tutorial-open', { windowId: 7 });
    assert.equal(view.step, mapped[step]); assert.equal(view.runId, 'legacy-' + step);
    assert.equal(f.values[O.KEY].version, 3); assert.deepEqual(f.values[O.KEY].claim, claim);
    assert.deepEqual(f.values.sessionBookmarks, before);
    const writes = f.writes.length; await f.store.dispatch('tutorial-open', { windowId: 7 }); assert.equal(f.writes.length, writes);
  }
  const f = fixture(); await f.store.initialize('install'); let v = await f.store.dispatch('tutorial-open', { windowId: 7 });
  await assert.rejects(f.move(v, -1), /步骤/); assert.equal(f.values[O.KEY].hint, 'off');
  for (const step of [1, 2, 4, 5, 6, 7, 8, 9]) { v = await f.move(v, step); assert.equal(v.step, step); assert.equal(f.values[O.KEY].hint, 'pending'); }
  await assert.rejects(f.move(v, titles.length), /步骤/);
  for (const step of [8, 7, 6, 5, 4, 2, 1, 0]) v = await f.move(v, step);
  assert.equal(v.step, 0);
});

test('069 active legacy Dots step resumes at category and cannot be entered from the main walkthrough', async () => {
  const f=fixture();
  f.values[O.KEY]={version:3,status:'active',runId:'legacy-dots',windowId:7,step:3,part:0,hint:'pending',claim:null};
  const view=await f.store.dispatch('tutorial-open',{windowId:7});
  assert.equal(view.step,4); assert.equal(f.values[O.KEY].step,4);
  const back=await f.move(view,2); assert.equal(back.step,2); assert.equal(back.part,1);
  await assert.rejects(f.store.dispatch('tutorial-step',{windowId:7,runId:back.runId,expectedStep:2,expectedPart:1,step:3,part:0}),/步骤无效/);
  const forward=await f.move(back,4); assert.equal(forward.step,4);
});

test('manual replay snapshots actual Pro into its run, preserves Dots forward/back and restoration while initial install still skips it',async()=>{
 const P=require('../preferences.js');
 for(const enabled of [true,false]){
  const f=fixture();f.values[P.MANUAL_PRO_KEY]=enabled;
  let v=await f.store.dispatch('tutorial-restart',{windowId:7,includeDots:!enabled});
  assert.equal(v.includeDots===true,enabled,'ignore caller-supplied eligibility');
  v=await f.move(v,1);
  await f.store.dispatch('tutorial-handoff',{windowId:7,runId:v.runId,expectedStep:1,tabId:1});
  const hint=await f.store.dispatch('hint-claim',{},f.context(1));assert.equal(hint.includeDots===true,enabled);
  await f.store.dispatch('hint-return',{runId:v.runId,token:hint.token,step:2},f.context(1));
  v=await f.store.dispatch('tutorial-open',{windowId:7});assert.equal(v.includeDots===true,enabled);
  f.values[P.MANUAL_PRO_KEY]=!enabled;
  v=await f.move(v,enabled?3:4);assert.equal(v.step,enabled?3:4);
  const restored=O.createStore(f.storage,f.options);const again=await restored.dispatch('tutorial-open',{windowId:7});
  assert.equal(again.step,enabled?3:4);assert.equal(again.includeDots===true,enabled);
  if(enabled){assert.equal(await restored.dotsPresented(7,v.runId),true);v=await f.move(v,4);v=await f.move(v,3);}
  v=await f.move(v,2);assert.equal(v.part,1);assert.equal(await restored.dotsPresented(7,v.runId),false);
  await f.store.dispatch('tutorial-skip',{windowId:7,runId:v.runId});assert.equal((await restored.dispatch('tutorial-open',{windowId:7})).show,false);
 }
 const fresh=fixture();fresh.values[P.MANUAL_PRO_KEY]=true;await fresh.store.initialize('install');
 assert.equal((await fresh.store.dispatch('tutorial-open',{windowId:7})).includeDots,undefined);
});
test('056 completed/skipped/existing 升级不弹出，迁移读取/保存失败后可恢复', async () => {
  for (const status of ['completed', 'skipped', 'existing']) {
    const f = fixture(); f.values[O.KEY] = { version: 1, status, step: 6, hint: 'off', runId: 'old', windowId: 7, claim: null };
    await f.store.initialize('update');
    assert.deepEqual(await f.store.dispatch('tutorial-open', { windowId: 7 }), { show: false });
    assert.equal(f.values[O.KEY].status, status); assert.equal(f.values[O.KEY].step, 9);
  }
  const f = fixture(); f.values[O.KEY] = { version: 1, status: 'active', step: 4, hint: 'pending', runId: 'old', windowId: 7, claim: null };
  const get = f.storage.get; f.storage.get = async () => { throw Error('read failed'); };
  await assert.rejects(f.store.dispatch('tutorial-open', { windowId: 7 }), /read failed/); f.storage.get = get;
  f.storage.fail = true; await assert.rejects(f.store.dispatch('tutorial-open', { windowId: 7 }), /storage/);
  assert.equal(f.values[O.KEY].version, 1);
  assert.equal((await f.store.dispatch('tutorial-open', { windowId: 7 })).step, 6);
});

test('060 v2 九步语义迁移及 Codex 子气泡持久化，重复与过期写入不越过子气泡', async () => {
  for (const [step, mapped] of [0, 1, 2, 4, 4, 5, 6, 8, 9].entries()) {
    const f = fixture();
    f.values[O.KEY] = { version: 2, status: 'active', runId: 'v2', windowId: 7, step, hint: 'pending', claim: null };
    const view = await f.store.dispatch('tutorial-open', { windowId: 7 });
    assert.equal(view.step, mapped); assert.equal(view.part, 0); assert.equal(view.runId, 'v2');
  }
  const f = fixture(); let view = await f.arm(); view = await f.move(view, 2);
  await assert.rejects(f.store.dispatch('tutorial-step', { windowId: 7, runId: view.runId, expectedStep: 2, step: 3 }), /步骤/);
  const payload = { windowId: 7, runId: view.runId, expectedStep: 2, expectedPart: 0, step: 2, part: 1 };
  const results = await Promise.all([f.store.dispatch('tutorial-step', payload), f.store.dispatch('tutorial-step', payload)]);
  assert.equal(results[1].part, 1);
  assert.equal((await O.createStore(f.storage, f.options).dispatch('tutorial-open', { windowId: 7 })).part, 1);
  const stale = await f.store.dispatch('tutorial-step', { ...payload, step: 3, part: 0 });
  assert.equal(stale.step, 2); assert.equal(stale.part, 1);
  f.storage.fail = true;
  await assert.rejects(f.store.dispatch('tutorial-step', { ...payload, expectedPart: 1, part: 0 }), /storage/);
  assert.equal(f.values[O.KEY].part, 1);
  const restarted = await f.store.dispatch('tutorial-restart', { windowId: 7 });
  assert.equal(restarted.part, 0); assert.equal(restarted.step, 0);
});
test('相邻步骤串行合并重复提交，旧步骤和旧轮次不覆盖；完成/跳过持久化且重看重置', async () => {
  const f = fixture(); let view = await f.arm();
  assert.equal(view.step, 1); assert.equal(f.values[O.KEY].hint, 'pending');
  const results = await Promise.all([f.move(view, 2), f.move(view, 2)]); view = results[1];
  assert.equal(view.step, 2); assert.equal(f.values[O.KEY].step, 2);
  await assert.rejects(f.move(view, 5), /步骤/);
  await assert.rejects(f.store.dispatch('tutorial-finish', { windowId: 7, runId: view.runId, expectedStep: 2 }), /尚未完成/);
  for (const step of [4, 5, 6, 7, 8, 9]) view = await f.move(view, step);
  await f.store.dispatch('tutorial-finish', { windowId: 7, runId: view.runId, expectedStep: O.LAST_STEP });
  assert.equal(f.values[O.KEY].hint, 'pending');
  const reopened = O.createStore(f.storage, f.options);
  assert.deepEqual(await reopened.dispatch('tutorial-open', { windowId: 7 }), { show: false });
  const replay = await reopened.dispatch('tutorial-restart', { windowId: 7 });
  assert.notEqual(replay.runId, view.runId); assert.equal(replay.step, 0); assert.equal(f.values[O.KEY].hint, 'off');
  await reopened.dispatch('tutorial-skip', { windowId: 7, runId: view.runId }); assert.equal(f.values[O.KEY].status, 'active');
  await reopened.dispatch('tutorial-skip', { windowId: 7, runId: replay.runId });
  assert.equal(f.values[O.KEY].hint, 'cancelled');
  assert.deepEqual(await O.createStore(f.storage, f.options).dispatch('tutorial-open', { windowId: 7 }), { show: false });
});
test('网页资格要求到过第二步、所属窗口无可见面板、活跃合法会话；实时 URL 与窗口再校验', async () => {
  const f = fixture(); await f.store.initialize('install');
  let view = await f.store.dispatch('tutorial-open', { windowId: 7 });
  f.visible.clear(); assert.equal((await f.store.dispatch('hint-claim', {}, f.context(1))).show, false);
  f.visible.add(7); view = await f.move(view, 1);
  assert.equal((await f.store.dispatch('hint-claim', {}, f.context(1))).show, false);
  f.visible.delete(7); f.visible.add(8); // Other windows do not block the owner.
  assert.equal((await f.store.dispatch('hint-claim', {}, f.context(2))).show, false);
  for (const replacement of [{ windowId: 8 }, { pendingUrl: 'https://evil.test/' }, { url: 'https://chatgpt.com/' }]) {
    f.tabs.set(1, { id: 1, windowId: 7, active: true, url, ...replacement });
    assert.equal((await f.store.dispatch('hint-claim', {}, { tabId: 1, windowId: 7, id })).show, false);
  }
  f.tabs.set(1, { id: 1, windowId: 7, active: true, url });
  const claim = await f.store.dispatch('hint-claim', {}, f.context(1)); assert.equal(claim.show, true);
  f.visible.add(7); assert.equal((await f.store.dispatch('hint-status', claim, f.context(1))).show, false);
});
test('认领响应丢失与显示前刷新可找回同令牌，确认后刷新不重复；确认失败可重试', async () => {
  const f = fixture(); await f.arm(); f.visible.clear();
  const lost = await f.store.dispatch('hint-claim', {}, f.context(1)); assert.equal(lost.confirmed, false);
  const refreshed = O.createStore(f.storage, f.options);
  const recovered = await refreshed.dispatch('hint-claim', {}, f.context(1)); assert.deepEqual(recovered, lost);
  assert.equal(f.values[O.KEY].hint, 'claimed');
  f.storage.fail = true; await assert.rejects(refreshed.dispatch('hint-shown', recovered, f.context(1)), /storage/);
  assert.equal((await refreshed.dispatch('hint-claim', {}, f.context(1))).token, lost.token);
  assert.equal((await refreshed.dispatch('hint-shown', recovered, f.context(1))).confirmed, true);
  assert.equal((await refreshed.dispatch('hint-shown', recovered, f.context(1))).confirmed, true);
  assert.equal((await O.createStore(f.storage, f.options).dispatch('hint-claim', {}, f.context(1))).show, false);
  await refreshed.dispatch('hint-dismiss', recovered, f.context(1)); assert.equal(f.values[O.KEY].hint, 'done');
});
test('同窗口并发仅一个认领；旧标签失活可转交，旧令牌及重看前轮次不能确认或取消新提示', async () => {
  const f = fixture(); await f.arm(); f.visible.clear(); f.tabs.get(2).active = true;
  const [first, second] = await Promise.all([1, 2].map(tab => f.store.dispatch('hint-claim', {}, f.context(tab))));
  assert.equal(first.show, true); assert.equal(second.show, false);
  f.tabs.get(1).active = false;
  const replacement = await f.store.dispatch('hint-claim', {}, f.context(2)); assert.equal(replacement.show, true); assert.notEqual(replacement.token, first.token);
  assert.equal((await f.store.dispatch('hint-shown', first, f.context(1))).show, false);
  await f.store.dispatch('hint-dismiss', first, f.context(1)); assert.equal(f.values[O.KEY].hint, 'claimed');
  f.visible.add(7); const replay = await f.store.dispatch('tutorial-restart', { windowId: 7 }); await f.move(replay, 1); f.visible.clear();
  const fresh = await f.store.dispatch('hint-claim', {}, f.context(2));
  assert.equal((await f.store.dispatch('hint-shown', replacement, f.context(2))).show, false);
  assert.equal((await f.store.dispatch('hint-shown', fresh, f.context(2))).show, true);
  for (const invalid of ['closed', 'navigated', 'moved']) {
    const other = fixture(); await other.arm(); other.visible.clear();
    await other.store.dispatch('hint-claim', {}, other.context(1));
    if (invalid === 'closed') other.tabs.delete(1);
    if (invalid === 'navigated') other.tabs.get(1).pendingUrl = 'https://example.org/';
    if (invalid === 'moved') other.tabs.get(1).windowId = 8;
    other.tabs.get(2).active = true;
    assert.equal((await other.store.dispatch('hint-claim', {}, other.context(2))).show, true, invalid);
  }
});
test('认领途中侧栏重现阻止确认；跳过取消待显示或已显示提示，完成保留未显示一次', async () => {
  const f = fixture(); let v = await f.arm(); f.visible.clear();
  const claim = await f.store.dispatch('hint-claim', {}, f.context(1)); f.visible.add(7);
  assert.equal((await f.store.dispatch('hint-shown', claim, f.context(1))).show, false);
  await f.store.dispatch('tutorial-skip', { windowId: 7, runId: v.runId }); f.visible.clear();
  assert.equal((await f.store.dispatch('hint-claim', {}, f.context(1))).show, false);
  f.visible.add(7); v = await f.store.dispatch('tutorial-restart', { windowId: 7 });
  for (const step of [1, 2, 4, 5, 6, 7, 8, 9]) v = await f.move(v, step);
  await f.store.dispatch('tutorial-finish', { windowId: 7, runId: v.runId, expectedStep: O.LAST_STEP }); f.visible.clear();
  assert.equal((await f.store.dispatch('hint-claim', {}, f.context(1))).show, true);
});
function page(f, tabId = 1) {
  const { document } = dom(), events = {}, messages = [], listener = event();
  const window = { innerWidth: 260, innerHeight: 568, addEventListener(name, fn) { (events[name] ??= []).push(fn); } };
  const host = document.createElement('div'); document.body.append(host); const shadow = host.attachShadow({ mode: 'open' });
  const button = document.createElement('button'); button.rect = { top: 104, bottom: 148, left: 200, right: 244, width: 44, height: 44 }; shadow.append(button);
  let clicked = 0; button.addEventListener('click', () => clicked++);
  const location = { href: url };
  const chrome = { storage: { onChanged: f.changed }, runtime: { id: 'test', onMessage: listener, async sendMessage(message) {
    messages.push(message);
    if (chrome.failShown && message.action === 'hint-shown') {
      chrome.failShown = false; chrome.firstHint = shadow.querySelector('.quick-guide'); throw Error('show transport failed');
    }
    const result = await f.store.dispatch(message.action, message, { ...f.context(tabId), id: M.normalizeURL(message.url).id });
    if (chrome.loseClaim && message.action === 'hint-claim') { chrome.loseClaim = false; throw Error('lost transport'); }
    return { ok: true, ...result };
  } } };
  const prompt = createPrompt({ document, window, shadow, button, location, chrome });
  return { document, shadow, button, chrome, prompt, messages, location, clicked: () => clicked, listener };
}

test('058 quick step transfers to real page and returns with the same run, stale claims stay inert', async () => {
  const f = fixture(), v = await f.arm();
  const handoff = await f.store.dispatch('tutorial-handoff', { windowId: 7, runId: v.runId, expectedStep: 1, tabId: 1 });
  assert.equal(handoff.show, false); assert.equal(handoff.handoff, true);
  const claim = await f.store.dispatch('hint-claim', {}, f.context(1));
  assert.equal(claim.show, true); assert.equal(claim.tutorial, true); assert.equal(claim.runId, v.runId);
  await f.store.dispatch('hint-shown', claim, f.context(1));
  assert.equal((await f.store.dispatch('hint-claim', {}, f.context(1))).show, true);
  assert.equal((await f.store.dispatch('hint-return', { ...claim, runId: 'old', step: 2 }, f.context(1))).show, false);
  f.visible.clear();
  const returned = await f.store.dispatch('hint-return', { ...claim, step: 2 }, f.context(1));
  assert.equal(returned.returned, true); assert.equal(f.values[O.KEY].runId, v.runId);
  f.visible.add(7);
  assert.equal((await f.store.dispatch('tutorial-open', { windowId: 7 })).step, 2);
  assert.equal(f.values[O.KEY].hint, 'done');
  const second = fixture(), active = await second.arm();
  await second.store.dispatch('tutorial-handoff', {windowId:7,runId:active.runId,expectedStep:1,tabId:1});
  second.tabs.delete(1);
  const recovered = await second.store.dispatch('tutorial-open',{windowId:7});
  assert.equal(recovered.show,true);assert.equal(recovered.step,1);assert.equal(recovered.runId,active.runId);
});

test('058 page next and previous keep real ball clickable and failed returns keep navigation available', async () => {
  for (const [label, step] of [['上一步',0],['返回侧栏',1],['下一步',2]]) {
    const f=fixture(),v=await f.arm();f.visible.clear();const p=page(f);
    await p.prompt.check();await flush();
    const hint=p.shadow.querySelector('.quick-guide');
    assert.equal(hint.querySelector('p').textContent,'侧栏关闭状态下，可以点击页面右侧的悬浮球将当前页面快速收藏到“未分类”。');
    const send=p.chrome.runtime.sendMessage;p.chrome.runtime.sendMessage=async m=>m.action==='hint-return'?{ok:false,error:'fixture return failed'}:send(m);
    await hint.querySelector(`[aria-label="${label}"]`).click();await flush();
    assert.equal(hint.querySelector('[role="alert"]').textContent,'fixture return failed');
    assert.equal(f.values[O.KEY].step,1);assert.equal(p.clicked(),0);
    p.chrome.runtime.sendMessage=send;
    await hint.querySelector(`[aria-label="${label}"]`).click();await flush();
    assert.equal(f.values[O.KEY].step,step);assert.equal(f.values[O.KEY].runId,v.runId);
    assert.equal(p.shadow.querySelector('.quick-guide'),null);
  }
});
test('真实提示模块先挂载再确认，隐藏球不认领，传输失败后事件可恢复，关闭不触发收藏', async () => {
  const f = fixture(); await f.arm(); f.visible.clear(); const p = page(f);
  p.button.hidden = true; await p.prompt.check(); assert.equal(p.messages.length, 0);
  p.button.hidden = false; p.button.rect.top = 600; await p.prompt.check(); assert.equal(p.messages.length, 0); p.button.rect.top = 104;
  // content.refresh restores disabled=false after quick-check; saved pages remain aria-disabled.
  p.button.disabled = false; p.button.setAttribute('aria-disabled', 'true'); await p.prompt.check();
  assert.equal(p.messages.length, 0); assert.equal(f.values[O.KEY].hint, 'pending');
  p.location.href = url.replace('12345678', '87654321'); f.tabs.get(1).url = p.location.href;
  p.button.setAttribute('aria-disabled', 'false');
  p.button.hidden = false; p.chrome.loseClaim = true; await p.prompt.check(); await flush();
  await p.listener.emit({ channel: O.CHANNEL, action: 'hint-probe' }, { id: 'test' }); await flush();
  const hint = p.shadow.querySelector('.quick-guide'); assert.ok(hint); assert.equal(f.values[O.KEY].hint, 'shown');
  assert.equal(hint.dataset.pointer, 'up');
  assert.equal(p.messages.filter(m => m.action === 'hint-shown').length, 1);
  assert.ok(parseFloat(hint.style.top) >= 8);
  await hint.querySelector('[aria-label="关闭教程"]').click(); await flush();
  assert.equal(p.shadow.querySelector('.quick-guide'), null); assert.equal(p.clicked(), 0); assert.equal(f.values[O.KEY].hint, 'done');
  const reloaded = page(f); reloaded.location.href = p.location.href; await reloaded.prompt.check(); assert.equal(reloaded.shadow.querySelector('.quick-guide'), null);
  const failure = fixture(); await failure.arm(); failure.visible.clear(); const retry = page(failure); retry.chrome.failShown = true;
  await retry.prompt.check(); await flush(); await retry.prompt.check(); await flush();
  assert.equal(retry.shadow.querySelector('.quick-guide'), retry.chrome.firstHint);
  assert.equal(failure.values[O.KEY].hint, 'shown'); assert.equal(retry.messages.filter(m => m.action === 'hint-shown').length, 2);
});
test('后台唤醒校验来源，侧栏重现或网页隐藏收起提示，提示 DOM 不携带业务行为', async () => {
  const f = fixture(); await f.arm(); f.visible.clear(); const p = page(f);
  await p.listener.emit({ channel: O.CHANNEL, action: 'hint-probe' }, { id: 'other' }); assert.equal(p.messages.length, 0);
  await p.prompt.check(); await flush(); assert.ok(p.shadow.querySelector('.quick-guide'));
  f.visible.add(7); await p.listener.emit({ channel: O.CHANNEL, action: 'hint-probe' }, { id: 'test' }); await flush();
  assert.equal(p.shadow.querySelector('.quick-guide'), null); assert.equal(p.clicked(), 0);
  const v = await f.store.dispatch('tutorial-restart', { windowId: 7 }); await f.move(v, 1); f.visible.clear();
  await p.prompt.check(); await flush(); assert.ok(p.shadow.querySelector('.quick-guide'));
  p.document.hidden = true; await p.document.documentElement.emit('visibilitychange'); await flush();
  assert.equal(p.shadow.querySelector('.quick-guide'), null);
});
