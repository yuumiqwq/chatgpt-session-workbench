'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const M = require('../model.js');
const { contentFixture, chat } = require('./chatgpt-fixture.cjs');
const {workPeer}=require('./marker-peer-fixture.cjs');

async function running() {
  let turn;
  const f = await contentFixture({ initial: { sessionBookmarks: M.addBookmark(M.emptyState(), { url: chat(1), title: '合成收藏' }) },
    beforeStart(f) { turn = f.work(1, { phase: 'in_progress' }); } });
  for (let i = 0; i < 3; i++) await f.advance();
  assert.equal(f.bookmark(1).replyState.phase, 'generating');
  return { ...f, turn };
}
function card(f) {
  const parent = f.node('div', {}, '', f.turn.content);
  const allow = f.node('button', {}, '允许一次', parent);
  f.node('button', {}, '拒绝', parent);
  return { parent, allow };
}
const observations = f => f.calls.filter(call => call.action === 'reply-observe');
const saves = f => f.writes.filter(write => write.sessionBookmarks);

test('已确认权限控件消失且同一消息仍可见时立即清除，重开 unknown 页面不恢复绿标', async () => {
  const f = await running(), { parent } = card(f);
  await f.mutate(); assert.equal(f.bookmark(1).replyState.phase, 'awaiting_permission');
  parent.remove(); f.turn.turn.setAttribute('data-talvt-turn-state', 'pending');
  await f.mutate(); assert.equal(f.bookmark(1).replyState.phase, 'unknown');
  assert.equal(M.awaitingPermission(f.bookmark(1)), false);
  const reopened = await contentFixture({ initial: structuredClone(f.values), beforeStart(g) { g.work(1, { phase: 'pending' }); } });
  await reopened.advance(500); assert.equal(M.awaitingPermission(reopened.bookmark(1)), false);
});

test('新用户观测遇旧回合较新 revision/time 后可有限重读重试，不永久 blocked', async () => {
  const f = await running(); f.turn.turn.setAttribute('data-talvt-turn-state', 'complete');
  await f.mutate(); await f.advance(300); assert.equal(M.awaitingReply(f.bookmark(1)), true);
  const peer=await workPeer(f);
  // Align independent fixture clocks before the request; the real peer race then stays within the transport deadline.
  await f.advance(peer.now() - f.now());
  const send = f.chrome.runtime.sendMessage; let raced = false, race;
  f.chrome.runtime.sendMessage = async message => {
    if (message.action === 'reply-observe' && message.observation.author === 'user' && !raced) {
      raced = true;
      race = (async () => { await peer.phase('generating'); await peer.phase('complete'); await peer.copyTo(f, false); await f.advance(peer.now() - f.now()); })();
      await race;
    }
    return send(message);
  };
  f.work(2, { assistant: false }); await f.mutate(); assert.ok(race); await race; await f.advance(0); await f.advance(peer.now() - f.now() + 200);
  await f.advance(100); await f.advance(100);
  assert.equal(f.bookmark(1).replyState.author, 'user'); assert.equal(M.awaitingReply(f.bookmark(1)), false);
  assert.equal(observations(f).filter(call => call.observation.author === 'user').length, 2);
});

test('新用户后 React 旧 Work 助手节点移到末尾不能冒充新用户的完成回复', async () => {
  const f = await running(); f.turn.turn.setAttribute('data-talvt-turn-state', 'complete');
  await f.mutate(); await f.advance(300);
  f.work(2, { assistant: false }); await f.mutate(); assert.equal(f.bookmark(1).replyState.author, 'user');
  f.document.body.append(f.turn.outer);
  await f.mutate(); await f.advance(500);
  assert.equal(M.awaitingReply(f.bookmark(1)), false);
});

test('发送键、换行、输入法、禁用/停止按钮与空发送均不猜测清标；新用户 DOM 才清除且旧页不能复活', async () => {
  const f = await running(); f.turn.turn.setAttribute('data-talvt-turn-state', 'complete');
  await f.mutate(); await f.advance(300);
  const old = structuredClone(observations(f).find(call => call.observation.phase === 'complete')), composer = f.composer('草稿');
  assert.ok(old.observation.evidence, 'replay a genuine old collector event');
  const written = saves(f).length;
  for (const extra of [{}, { shiftKey: true }, { isComposing: true }, { keyCode: 229 }, { ctrlKey: true }, { repeat: true }]) {
    await f.dispatch('keydown', composer.input, { key: 'Enter', ...extra }); await f.advance();
    assert.equal(M.awaitingReply(f.bookmark(1)), true);
  }
  composer.send.disabled = true; await f.dispatch('click', composer.send); await f.advance();
  composer.send.disabled = false; composer.send.setAttribute('aria-label', '停止');
  await f.dispatch('click', composer.send); await f.advance();
  composer.send.setAttribute('aria-label', '发送消息'); composer.input.textContent = '';
  await f.dispatch('click', composer.send); await f.advance();
  assert.equal(saves(f).length, written);
  f.work(2, { assistant: false }); await f.mutate(); assert.equal(M.awaitingReply(f.bookmark(1)), false);
  const replay = await f.chrome.runtime.sendMessage(old); assert.equal(replay.accepted, false);
  assert.equal(f.bookmark(1).replyState.author, 'user');
  const reopened = await contentFixture({ initial: structuredClone(f.values), beforeStart(g) { g.work(1); } });
  await reopened.advance(100); await reopened.advance(400); await reopened.advance(100);
  assert.equal(M.awaitingReply(reopened.bookmark(1)), false);
});

test('SPA 导航保留旧节点不写另一收藏；实际新会话 DOM 挂载后才观测', async () => {
  const initial = M.addBookmark(M.addBookmark(M.emptyState(), { url: chat(1), title: '一' }), { url: chat(2), title: '二' });
  const f = await contentFixture({ initial: { sessionBookmarks: initial }, beforeStart(g) { g.work(1); } });
  await f.advance(100); await f.advance(100); await f.advance(400);
  await f.navigate(chat(2)); await f.advance(400);
  assert.equal(f.bookmark(2).replyState, undefined);
  f.work(2, { assistant: false }); await f.mutate(); await f.advance();
  assert.equal(f.bookmark(2).replyState.author, 'user');
});

test('实际 content/repository 同 ID 权限、unknown、继续生成、完成与重新生成，不逐次 mutation 写盘', async () => {
  const f = await running(), initial = f.bookmark(1).replyState, { allow } = card(f);
  await f.mutate(); assert.equal(f.bookmark(1).replyState.phase, 'awaiting_permission');
  allow.setAttribute('disabled', ''); f.turn.turn.setAttribute('data-talvt-turn-state', 'pending');
  await f.mutate(); assert.equal(f.bookmark(1).replyState.phase, 'unknown');
  const count = observations(f).length;
  for (let i = 0; i < 6; i++) await f.mutate();
  assert.equal(observations(f).length, count); // A witnessed dismissal is saved once; repeated mutations do not rewrite it.
  f.turn.turn.setAttribute('data-talvt-turn-state', 'in_progress');
  await f.mutate(); assert.equal(f.bookmark(1).replyState.phase, 'generating');
  f.turn.turn.setAttribute('data-talvt-turn-state', 'complete'); await f.mutate(); await f.advance(300);
  assert.equal(f.bookmark(1).replyState.phase, 'complete');
  f.turn.turn.setAttribute('data-talvt-turn-state', 'in_progress'); await f.mutate();
  assert.equal(f.bookmark(1).replyState.phase, 'generating');
  assert.equal(f.bookmark(1).replyState.messageId, initial.messageId); assert.equal(f.bookmark(1).replyState.revision, 6);
  assert.equal(saves(f).length, 6);
  assert.deepEqual(Object.keys(f.bookmark(1).replyState).sort(), ['author', 'marker', 'messageId', 'observedAt', 'phase', 'revision', 'userMessageId']);
  assert.equal(f.bookmark(1).replyState.marker.schema, 1);
  assert.ok(f.bookmark(1).replyState.marker.generation > initial.marker.generation);
});

test('reply-check 同步已见过的同回合状态版本，后续权限切换使用当前 revision', async () => {
  const f = await running();
  const p=card(f);await f.mutate();assert.equal(f.bookmark(1).replyState.phase,'awaiting_permission');
  p.parent.remove();await f.mutate();assert.equal(f.bookmark(1).replyState.phase,'generating');
  await f.chrome.storage.onChanged.emit({sessionBookmarks:{}},'local');
  await f.advance();
  assert.equal(f.bookmark(1).replyState.revision, 3);
  card(f); await f.mutate();
  assert.equal(observations(f).at(-1).observation.baseRevision, 3);
  assert.equal(f.bookmark(1).replyState.phase, 'awaiting_permission'); assert.equal(f.bookmark(1).replyState.revision, 4);
});

test('同 ID generating 中遗漏审批周期的旧页不能靠重读进入新权限；见证页可继续', async () => {
  const f = await running(), send = f.chrome.runtime.sendMessage; let attempts = 0, racing = false, release, race;
  const peer=await workPeer(f);
  const readGate = new Promise(resolve => { release = resolve; });
  f.chrome.runtime.sendMessage = async message => {
    if (message.action === 'reply-check' && racing) await readGate;
    if (message.action === 'reply-observe' && message.observation.phase === 'awaiting_permission' && ++attempts === 1) {
      racing = true; // This tab's read misses both intermediate revisions until the same generation returns.
      race = (async () => { await peer.phase('awaiting_permission'); await peer.phase('generating'); await peer.copyTo(f, false); })();
      await race;
      racing = false; release();
    }
    return send(message);
  };
  card(f); await f.mutate(); assert.ok(race); await race; await f.advance(0); await f.advance();
  // An unseen approval changes authority even when generating fields match.
  assert.equal(attempts, 1); assert.equal(f.bookmark(1).replyState.phase, 'generating');
  assert.equal(f.bookmark(1).replyState.revision, 3);
  for (let i = 0; i < 6; i++) await f.mutate();
  assert.equal(attempts, 1);assert.equal(saves(f).length,1);
  await peer.phase('awaiting_permission');await peer.copyTo(f);assert.equal(f.bookmark(1).replyState.phase,'awaiting_permission');assert.equal(f.bookmark(1).replyState.revision,4);
  await peer.phase('generating'); await peer.phase('complete'); await peer.copyTo(f);
  assert.equal(f.bookmark(1).replyState.phase, 'complete', 'the actual witness can finish the approval cycle');
});

test('另一个标签进入权限后，迟到 complete 不重定版本覆盖绿问号，实际见证页仍可继续并完成', async () => {
  const f = await running();
  const peer=await workPeer(f);await peer.phase('awaiting_permission');await peer.copyTo(f);
  f.turn.turn.setAttribute('data-talvt-turn-state', 'complete'); await f.mutate(); await f.advance(300);
  const complete = observations(f).filter(call => call.observation.phase === 'complete');
  assert.equal(complete.length, 1); assert.equal(complete[0].observation.baseRevision, 1);
  assert.equal(f.bookmark(1).replyState.phase, 'awaiting_permission'); assert.equal(saves(f).length, 1);
  for (let i = 0; i < 8; i++) await f.mutate();
  assert.equal(observations(f).filter(call => call.observation.phase === 'complete').length, 1);
  f.turn.turn.setAttribute('data-talvt-turn-state', 'in_progress');
  const { allow } = card(f); await f.mutate(); // Similar controls in another document do not identify the same approval request.
  assert.equal(saves(f).length, 1);
  allow.setAttribute('aria-disabled', 'true'); await f.mutate();
  assert.equal(f.bookmark(1).replyState.phase,'awaiting_permission','same-looking card cannot acquire another document request token');
  await peer.phase('generating');await peer.copyTo(f);
  assert.equal(f.bookmark(1).replyState.phase, 'generating'); assert.equal(f.bookmark(1).replyState.revision, 3);
  await peer.phase('complete'); await peer.copyTo(f);
  assert.equal(f.bookmark(1).replyState.phase, 'complete');
});

test('存储失败、抛出异常、ok:false 和空响应均允许同一状态有限重试', async () => {
  for (const failure of ['storage', 'throw', 'false', 'empty']) {
    const f = await running(), send = f.chrome.runtime.sendMessage, set = f.chrome.storage.local.set;
    let attempts = 0, failed = false;
    if (failure === 'storage') f.chrome.storage.local.set = async data => {
      if (data.sessionBookmarks && !failed) { failed = true; throw Error('测试存储失败'); }
      return set(data);
    };
    f.chrome.runtime.sendMessage = async message => {
      if (message.action === 'reply-observe' && message.observation.phase === 'awaiting_permission' && ++attempts === 1) {
        if (failure === 'throw') throw Error('transport');
        if (failure === 'false') return { ok: false };
        if (failure === 'empty') return undefined;
      }
      return send(message);
    };
    card(f); await f.mutate();
    assert.equal(attempts, 1, failure); assert.equal(f.bookmark(1).replyState.phase, 'generating', failure);
    await f.mutate();
    assert.equal(attempts, 2, failure); assert.equal(f.bookmark(1).replyState.phase, 'awaiting_permission', failure);
    for (let i = 0; i < 5; i++) await f.mutate();
    assert.equal(attempts, 2, failure); assert.equal(saves(f).length, 2, failure);
  }
});

test('持续失败的同一观测最多发送两次，普通 DOM 变化不会形成回写循环', async () => {
  const f = await contentFixture({ initial: { sessionBookmarks: M.addBookmark(M.emptyState(), { url: chat(1), title: '合成收藏' }) },
    beforeStart(f) { f.turn = f.work(1, { phase: 'in_progress' }); card(f); } });
  const send = f.chrome.runtime.sendMessage; let attempts = 0;
  f.chrome.runtime.sendMessage = async message => {
    if (message.action === 'reply-observe' && message.observation.phase === 'awaiting_permission') { attempts++; return { ok: false }; }
    return send(message);
  };
  for (let i = 0; i < 12; i++) {
    await f.mutate();
    await f.chrome.storage.onChanged.emit({ sessionBookmarks: {} }, 'local');
  }
  assert.equal(attempts, 2); assert.equal(saves(f).length, 0);
});

test('完成观测通信失败后重试仍带原 revision，不借并发刷新覆盖新的权限等待', async () => {
  const f = await running(), peer = await workPeer(f);
  // Start from the shared generating revision: independent permission cards would create conflicting revision-2 histories.
  assert.equal(f.bookmark(1).replyState.revision, 1);
  const send = f.chrome.runtime.sendMessage, attempts = []; let race;
  f.chrome.runtime.sendMessage = async message => {
    if (message.action === 'reply-observe' && message.observation.phase === 'complete') {
      attempts.push(structuredClone(message.observation));
      if (attempts.length === 1) {
        race = (async () => { await peer.phase('awaiting_permission'); await peer.phase('generating'); await peer.phase('awaiting_permission'); await peer.copyTo(f, false); })();
        await race;
        return { ok: false };
      }
    }
    return send(message);
  };
  f.turn.turn.setAttribute('data-talvt-turn-state', 'complete'); await f.mutate(); await f.advance(300);
  assert.ok(race); await race; await f.advance(0); await f.mutate();
  assert.equal(attempts.length, 2); assert.deepEqual(attempts.map(item => item.baseRevision), [1, 1]);
  assert.equal(attempts[0].observedAt, attempts[1].observedAt);
  assert.equal(f.bookmark(1).replyState.revision, 4); assert.equal(f.bookmark(1).replyState.phase, 'awaiting_permission');
  for (let i = 0; i < 4; i++) await f.mutate();
  assert.equal(attempts.length, 2);
});

test('旧页遗漏 permission unknown generating 周期后同态重读无权完成，实际 peer 可完成', async () => {
  const f = await running(), first = structuredClone(f.bookmark(1).replyState), peer = await workPeer(f);
  // The old page receives only the final storage event, not the intermediate approval witnesses.
  await peer.phase('awaiting_permission'); await peer.phase('unknown'); await peer.phase('generating');
  const resumed = structuredClone(peer.bookmark(1).replyState);
  await peer.copyTo(f); await f.advance(100);
  f.turn.turn.setAttribute('data-talvt-turn-state', 'complete'); await f.mutate(); await f.advance(400);
  assert.deepEqual(f.bookmark(1).replyState, resumed);
  const completion = observations(f).filter(call => call.observation.phase === 'complete').at(-1);
  assert.ok(completion);
  assert.equal(completion.observation.evidence.basis.approval, first.marker.approval);
  assert.equal(completion.observation.prior.revision, first.revision);
  await peer.phase('complete'); await peer.copyTo(f);
  assert.equal(f.bookmark(1).replyState.phase, 'complete');
});
