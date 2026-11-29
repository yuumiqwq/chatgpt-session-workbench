'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const M = require('../model.js');
const S = require('../statistics.js');
const { contentFixture, uuid, chat } = require('./chatgpt-fixture.cjs');
const records = f => f.calls.filter(call => call.action === 'stats-record');

test('051 statistics queued inspection resumes after BFCache, matching uninterrupted control', async () => {
  for (const restored of [false, true]) {
    const f = await contentFixture({ beforeStart(f) { f.work(1); f.composer(); } });
    await f.mutate(0); // Leave the 50 ms statistics inspection queued.
    if (restored) {
      await f.emitWindow('pagehide', { persisted: true });
      await f.advance(100);
      await f.emitWindow('pageshow', { persisted: true });
    }
    const input = f.D.composer(f.document); input.textContent = '恢复后发送';
    await f.dispatch('keydown', input, { key: 'Enter' });
    f.work(2, { text: '恢复后发送' });
    await f.mutate(); await f.mutate();
    assert.equal(records(f).length, 1, `restored=${restored}`);
    assert.deepEqual(Object.values(f.stats().days), [{ messages: 1, characters: 5 }]);
  }
});

test('051 statistics committed transaction with lost receipt resumes retry without double counting', async () => {
  const f = await contentFixture({ beforeStart(f) { f.work(1); f.composer(); } });
  const send = f.chrome.runtime.sendMessage; let lost = true;
  f.chrome.runtime.sendMessage = async message => {
    const result = await send(message);
    if (message.action === 'stats-record' && lost) { lost = false; throw Error('lost receipt'); }
    return result;
  };
  const input = f.D.composer(f.document); input.textContent = '待重试';
  await f.dispatch('keydown', input, { key: 'Enter' });
  f.work(2, { text: '待重试' }); await f.mutate();
  assert.equal(records(f).length, 1);
  await f.emitWindow('pagehide', { persisted: true }); await f.advance(6000);
  assert.equal(records(f).length, 1);
  await f.emitWindow('pageshow', { persisted: true }); await f.advance(6000);
  assert.equal(records(f).length, 2);
  assert.deepEqual(records(f)[0].event, records(f)[1].event);
  assert.deepEqual(Object.values(f.stats().days), [{ messages: 1, characters: 3 }]);
  await f.emitWindow('pageshow', { persisted: true }); await f.mutate(); await f.advance(6000);
  assert.equal(records(f).length, 2);
});

test('051 statistics failure arriving after pagehide waits for pageshow before retry', async () => {
  const f = await contentFixture({ beforeStart(f) { f.composer(); } });
  const send = f.chrome.runtime.sendMessage; let rejectPending, attempts = 0;
  f.chrome.runtime.sendMessage = message => {
    if (message.action === 'stats-record' && ++attempts === 1) return new Promise((resolve, reject) => { rejectPending = reject; });
    return send(message);
  };
  const input = f.D.composer(f.document); input.textContent = '恢复';
  await f.dispatch('keydown', input, { key: 'Enter' }); f.work(1, { text: '恢复' }); await f.mutate();
  await f.emitWindow('pagehide', { persisted: true }); rejectPending(Error('offline'));
  await f.advance(0); await f.advance(6000);
  assert.equal(attempts, 1);
  await f.emitWindow('pageshow', { persisted: true }); await f.advance(6000);
  assert.equal(attempts, 2);
  assert.deepEqual(Object.values(f.stats().days), [{ messages: 1, characters: 2 }]);
});

test('实际内容脚本与后台：历史基线、草稿、换行、失败/空发送及停止均不计数', async () => {
  const f = await contentFixture({ beforeStart(f) { f.work(1); f.composer(); } });
  const composer = f.D.composer(f.document); composer.textContent = '草稿消息';
  await f.dispatch('input', composer); await f.mutate();
  await f.dispatch('keydown', composer, { key: 'Enter', shiftKey: true }); await f.mutate();
  f.work(2, { text: '草稿消息' }); await f.mutate(); // history loading after a newline
  assert.equal(records(f).length, 0);
  composer.textContent = '失败消息';
  await f.dispatch('keydown', composer, { key: 'Enter' }); await f.mutate();
  assert.equal(records(f).length, 0);
  await f.advance(120001); await f.mutate();
  composer.textContent = '';
  const button = f.document.querySelector('button[aria-label="发送消息"]');
  await f.dispatch('click', button); await f.mutate(); assert.equal(records(f).length, 0);
  await f.advance(120001); await f.mutate();
  button.setAttribute('aria-label', '停止'); composer.textContent = '停止不发言';
  await f.dispatch('click', button); f.work(3, { text: '停止不发言' }); await f.mutate();
  assert.equal(records(f).length, 0); assert.deepEqual(f.stats().days, {});
  assert.equal(f.values.sessionBookmarks, undefined);
});

test('实际内容脚本与后台：未收藏页首次发送经新路由确认，重复文字独立计数且无正文传输', async () => {
  const f = await contentFixture({ route: 'https://chatgpt.com/', beforeStart(f) { f.composer('重复文字 😀'); } });
  const input = f.D.composer(f.document), send = f.document.querySelector('button[aria-label="发送消息"]');
  const sentAt = f.now();
  await f.dispatch('keydown', input, { key: 'Enter' }); input.textContent = '';
  await f.advance(1500); // The send was before 05:00; DOM confirmation arrives after it.
  f.work(20, { text: '重复文字 😀', assistant: false });
  await f.navigate(chat(20)); await f.mutate();
  assert.equal(records(f).length, 1); assert.equal(records(f)[0].event.sentAt, sentAt);
  assert.deepEqual(f.stats().days['2026-10-16'], { messages: 1, characters: 5 });
  input.textContent = '重复文字 😀';
  await f.dispatch('click', send); input.textContent = '';
  await f.dispatch('submit', input.closest('form'), { submitter: send });
  f.work(21, { text: '重复文字 😀', assistant: false }); await f.mutate(); await f.mutate();
  assert.equal(records(f).length, 2);
  assert.deepEqual(f.stats().days['2026-10-17'], { messages: 1, characters: 5 });
  assert.notEqual(records(f)[0].event.transactionId, records(f)[1].event.transactionId);
  for (const record of records(f)) assert.deepEqual(Object.keys(record.event).sort(), ['characters', 'messageId', 'sentAt', 'transactionId']);
  assert.doesNotMatch(JSON.stringify(f.calls), /重复文字|正文|digest/);
  assert.doesNotMatch(JSON.stringify(f.values), /重复文字|正文|digest/);
  assert.equal(f.values.sessionBookmarks, undefined);
});

test('实际内容脚本：刷新/重开及 SPA 现有会话历史不计，切换后的新发送可计', async () => {
  const initial = await contentFixture({ beforeStart(f) { f.work(1); f.composer(); } });
  for (let reopen = 0; reopen < 2; reopen++) {
    const reloaded = await contentFixture({ initial: initial.values, beforeStart(f) { f.work(1); f.composer(); } });
    await reloaded.mutate(); assert.equal(records(reloaded).length, 0);
  }
  const input = initial.D.composer(initial.document);
  input.textContent = '其他会话历史'; await initial.dispatch('keydown', input, { key: 'Enter' });
  await initial.navigate(chat(2)); initial.work(2, { text: '其他会话历史' }); await initial.mutate();
  assert.equal(records(initial).length, 0);
  input.textContent = '新发送'; await initial.dispatch('keydown', input, { key: 'Enter' });
  initial.work(3, { text: '新发送' }); await initial.mutate();
  assert.equal(records(initial).length, 1); assert.equal(records(initial)[0].event.characters, 3);
});

test('实际回复观察与后台：Work 历史完成可标记，后续用户、生成和完成依次更新', async () => {
  const state = M.addBookmark(M.emptyState(), { url: chat(1), title: '合成收藏' });
  const f = await contentFixture({ initial: { sessionBookmarks: state }, beforeStart(f) {
    const turn = f.work(1), heading = turn.content.querySelectorAll('h4')[1], block = heading.parentElement;
    heading.setAttribute('class', 'sr-only'); heading.setAttribute('data-conversation-role', 'assistant');
    block.setAttribute('data-chatgpt-search-message-ids', `${uuid(10)} ${uuid(10)}`);
    const contents = f.node('div', {}, '', turn.content);
    contents.style.display = 'contents'; contents.getClientRects = () => []; contents.append(block);
    f.composer();
  } });
  for (let i = 0; i < 7; i++) await f.advance(100);
  assert.equal(f.bookmark(1).replyState.author, 'assistant'); assert.equal(M.awaitingReply(f.bookmark(1)), true);
  assert.equal(f.bookmark(1).replyState.messageId, `work-${uuid(1)}-assistant`);
  const next = f.work(2, { assistant: false, phase: 'in_progress' }); await f.mutate();
  assert.equal(f.bookmark(1).replyState.author, 'user'); assert.equal(M.awaitingReply(f.bookmark(1)), false);
  const block = f.node('div', {}, '', next.content);
  f.node('h4', {}, 'ChatGPT 说：', block); f.node('div', {}, '生成中', block); f.node('button', { 'aria-label': '复制' }, '', block);
  await f.mutate(); assert.equal(f.bookmark(1).replyState.phase, 'generating');
  next.turn.setAttribute('data-talvt-turn-state', 'complete'); await f.mutate();
  for (let i = 0; i < 5; i++) await f.advance(100);
  assert.equal(M.awaitingReply(f.bookmark(1)), true);
  assert.equal(f.bookmark(1).replyState.userMessageId, `work-${uuid(2)}-user`);
  assert.equal(records(f).length, 0); // Reply history detection never implies a statistics send.
  assert.equal(f.stats().enabledAt, Date.parse('2026-10-17T04:59:59+08:00'));
});
