'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, uuid } = require('./chatgpt-fixture.cjs');
const S = require('../statistics.js');

test('observed Chat user bubble includes nested div text while sibling controls are excluded', () => {
  const f = fixture(), turn = f.work(1, { assistant: false, controls: false });
  turn.body.textContent = '';
  const wrapper = f.node('div', { class: 'group/user-message' }, '', turn.body);
  const bubble = f.node('div', { 'data-user-message-bubble': 'true' }, '', wrapper);
  const inner = f.node('div', {}, '', bubble);
  f.node('div', {}, '中文', inner); f.node('p', {}, '第二行', inner);
  f.node('button', {}, '编辑复制', wrapper); f.node('span', {}, '附件元数据', turn.body);
  assert.equal(f.D.userText(f.D.messages(f.document)[0]), '中文第二行');
  bubble.hidden = true;
  assert.equal(f.D.userText(f.D.messages(f.document)[0]).includes('中文'), false);
});

test('send digest normalizes multiple paragraphs, br and NBSP without counting attachment metadata', () => {
  const f = fixture(), composer = f.composer('');
  composer.input.textContent = '';
  f.node('p', {}, '第二条\u00a0同步测试。', composer.input);
  f.node('br', {}, '', composer.input);
  f.node('p', {}, '请仍然仅回复 OK。', composer.input);
  const turn = f.work(1, { text: '第二条 同步测试。\n请仍然仅回复 OK。', assistant: false });
  const expected = S.summarize('第二条同步测试。请仍然仅回复OK。');
  assert.deepEqual(S.summarize(f.D.composerText(composer.input)), expected);
  assert.deepEqual(S.summarize(f.D.userText(f.D.messages(f.document)[0])), expected);
  assert.equal(f.D.userHasAttachment(f.D.messages(f.document)[0]), true);
  assert.ok(turn.wrapper.querySelector('button'), 'selected text control excluded along with image');
});

test('observed hidden Work agent sentinel covers heading-less output and deduplicates a later final heading', () => {
  const f = fixture(), turn = f.work(1, { assistant: false, agent: true, phase: 'in_progress' });
  assert.equal(f.D.messages(f.document).length, 2);
  assert.equal(f.D.reply(f.document).author, 'assistant');
  assert.equal(f.D.reply(f.document).phase, 'generating');
  const card = f.node('div', {}, '', turn.content);
  f.node('button', {}, '允许一次', card); f.node('button', {}, '拒绝', card);
  assert.equal(f.D.reply(f.document).phase, 'awaiting_permission');
  card.remove(); turn.turn.setAttribute('data-talvt-turn-state', 'complete');
  assert.equal(f.D.reply(f.document).phase, 'complete');
  f.node('h4', { 'data-conversation-role': 'assistant' }, 'ChatGPT 说：', turn.content);
  assert.equal(f.D.messages(f.document).length, 2);
  assert.equal(f.D.reply(f.document).messageId, `work-${uuid(1)}-assistant`);
  turn.outer.setAttribute('inert', '');
  assert.equal(f.D.messages(f.document).length, 0);
});

test('Work 的 h4 和稳定 turn key 识别末条，正文排除选中文本按钮和附件', () => {
  const f = fixture(); const turn = f.work(1);
  assert.equal(f.document.querySelectorAll('[data-message-author-role]').length, 0);
  const entries = f.D.messages(f.document);
  assert.deepEqual(Array.from(entries, item => item.author), ['user', 'assistant']);
  assert.equal(entries[0].id, `work-${uuid(1)}-user`); assert.equal(entries[1].id, `work-${uuid(1)}-assistant`);
  assert.equal(f.D.userText(entries[0]), '从启用后统计就可以了');
  assert.equal(S.summarize(f.D.userText(entries[0])).characters, 10);
  // display:contents has no own rectangle, but its rendered text still belongs to the message.
  for (const node of [turn.body, turn.body.firstElementChild]) {
    node.style.display = 'contents'; node.getClientRects = () => [];
  }
  f.node('button', {}, '操作不计数', turn.body);
  const hidden = f.node('span', {}, '隐藏不计数', turn.body); hidden.style.display = 'none';
  const contents = f.node('span', {}, '隐藏祖先内不计数', hidden);
  contents.style.display = 'contents'; contents.getClientRects = () => [];
  assert.equal(f.D.userText(entries[0]), '从启用后统计就可以了');
  assert.equal(f.D.userText(entries[1]), '');
  assert.equal(f.D.reply(f.document).phase, 'complete');
  assert.equal(f.D.reply(f.document).userMessageId, `work-${uuid(1)}-user`);
  turn.outer.setAttribute('data-content-search-turn-key', 'fallback-turn-999');
  assert.equal(f.D.messages(f.document)[0].id, entries[0].id);
});

test('hidden/inert/aria-hidden 搜索副本不影响角色、完成状态和用户正文', () => {
  const f = fixture(); f.work(1);
  for (const hidden of ['hidden', 'inert', 'aria-hidden']) {
    const copy = f.work(2, { text: '搜索副本', assistant: false, phase: 'in_progress' });
    copy.outer.setAttribute(hidden, hidden === 'aria-hidden' ? 'true' : '');
    f.node('button', { 'aria-label': '停止' }, '', copy.turn);
  }
  const copy = f.work(3, { text: '备用搜索副本', phase: 'in_progress' });
  copy.outer.setAttribute('data-chatgpt-search-message-ids', 'fallback-turn-3');
  assert.equal(f.D.messages(f.document).length, 2);
  const reply = f.D.reply(f.document); assert.equal(reply.author, 'assistant'); assert.equal(reply.phase, 'complete');
});

test('Work in_progress 保持生成状态，完成历史不受页面其他停止按钮影响', () => {
  const f = fixture(); const turn = f.work(1, { phase: 'in_progress' });
  f.node('h4', {}, '工具进度', turn.content);
  f.node('div', {}, '搜索运行中', turn.content);
  assert.equal(f.D.messages(f.document).length, 2); assert.equal(f.D.reply(f.document).phase, 'generating');
  turn.turn.setAttribute('data-talvt-turn-state', 'complete');
  const stop = f.node('button', { 'aria-label': '停止' });
  assert.equal(f.D.reply(f.document).phase, 'complete');
  stop.remove(); assert.equal(f.D.reply(f.document).phase, 'complete');
  turn.turn.removeAttribute('data-talvt-turn-state');
  assert.equal(f.D.messages(f.document).length, 0);
});

test('标准 ChatGPT 角色属性继续支持，忙碌标记优先于反馈按钮', () => {
  const f = fixture(); const user = f.standard(1); const assistant = f.standard(2, { author: 'assistant' });
  f.node('h4', {}, 'ChatGPT 说：', assistant.message);
  assert.equal(f.D.messages(f.document).length, 2); assert.equal(f.D.reply(f.document).phase, 'unknown');
  assert.equal(f.D.userText(f.D.messages(f.document)[0]), '标准消息');
  f.node('button', { 'data-testid': 'copy-turn-action-button' }, '', assistant.article);
  assert.equal(f.D.reply(f.document).phase, 'complete');
  assistant.message.setAttribute('data-is-streaming', 'true');
  assert.equal(f.D.reply(f.document).phase, 'generating');
  user.article.hidden = true; assert.equal(f.D.reply(f.document).userMessageId, null);
});

test('真实 ProseMirror 输入框可读取字数；停止、禁用按钮与隐藏编辑器不触发发送识别', () => {
  const f = fixture(); const composer = f.composer('中文 A 😀');
  assert.equal(f.D.composer(f.document), composer.input);
  assert.equal(S.summarize(f.D.composerText(composer.input)).characters, 4);
  assert.equal(f.D.sendButton(composer.send), true);
  composer.send.setAttribute('aria-label', '停止'); assert.equal(f.D.sendButton(composer.send), false);
  composer.send.setAttribute('aria-label', '发送消息'); composer.send.disabled = true; assert.equal(f.D.sendButton(composer.send), false);
  composer.form.setAttribute('inert', ''); assert.equal(f.D.composer(f.document), null);
});

function permissionCard(f, parent, labels = ['允许一次', '拒绝']) {
  const card = f.node('div', {}, '', parent);
  const allow = f.node('button', {}, labels[0], card), deny = f.node('button', {}, labels[1], card);
  return { card, allow, deny };
}

test('当前 Work 权限按钮对优先于生成，按钮失效且无其他信号时为 unknown', () => {
  const f = fixture(), turn = f.work(1, { phase: 'in_progress' });
  const { allow, deny } = permissionCard(f, turn.content);
  assert.equal(f.D.reply(f.document).phase, 'awaiting_permission');
  allow.disabled = true; assert.equal(f.D.reply(f.document).phase, 'generating');
  turn.turn.setAttribute('data-talvt-turn-state', 'pending');
  assert.equal(f.D.reply(f.document).phase, 'unknown');
  allow.disabled = false; deny.setAttribute('aria-disabled', 'true');
  assert.equal(f.D.reply(f.document).phase, 'unknown');
  deny.removeAttribute('aria-disabled'); assert.equal(f.D.reply(f.document).phase, 'awaiting_permission');
  turn.turn.setAttribute('data-talvt-turn-state', 'complete'); assert.equal(f.D.reply(f.document).phase, 'complete');
  turn.turn.setAttribute('data-talvt-turn-state', 'in_progress'); // Same ID can start generating again.
  assert.equal(f.D.reply(f.document).phase, 'awaiting_permission');
});

test('权限卡排除隐藏、禁用、完成子块与代码块中的控件', () => {
  const invalid = [
    ({ allow }) => { allow.disabled = true; },
    ({ deny }) => deny.setAttribute('disabled', ''),
    ({ allow }) => allow.setAttribute('aria-disabled', 'true'),
    ({ card }) => card.setAttribute('aria-disabled', 'true'),
    ({ card }) => { card.tagName = 'fieldset'; card.setAttribute('disabled', ''); },
    ...['hidden', 'inert', 'aria-hidden'].map(attr => ({ card }) => card.setAttribute(attr, attr === 'aria-hidden' ? 'true' : '')),
    ({ card }) => { card.style.display = 'none'; },
    ({ allow }) => { allow.style.visibility = 'hidden'; },
    ({ card }) => card.setAttribute('data-message-status', 'complete'),
    ({ card }) => card.setAttribute('data-is-streaming', 'false'),
    ({ card }) => { card.tagName = 'pre'; }
  ];
  for (const invalidate of invalid) {
    const f = fixture(), turn = f.work(1, { phase: 'in_progress' });
    invalidate(permissionCard(f, turn.content));
    assert.equal(f.D.reply(f.document).phase, 'generating', invalidate.toString());
  }
});

test('权限只看当前回合的局部按钮对，正文、泛化确认和历史卡片不触发', () => {
  const f = fixture(), old = f.work(1, { phase: 'in_progress' }); permissionCard(f, old.content);
  const current = f.work(2, { phase: 'in_progress' });
  f.node('div', {}, '请允许访问，点击允许或拒绝；等待权限确认。', current.content);
  permissionCard(f, current.content, ['确认', '取消']); permissionCard(f, current.content, ['继续', '拒绝']);
  assert.equal(f.D.reply(f.document).phase, 'generating');
  const a = f.node('div', {}, '', current.content), b = f.node('div', {}, '', current.content);
  f.node('button', {}, '允许', a); f.node('button', {}, '拒绝', b);
  assert.equal(f.D.reply(f.document).phase, 'generating');
  permissionCard(f, current.wrapper); // User controls are not an assistant permission card.
  assert.equal(f.D.reply(f.document).phase, 'generating');
  current.turn.setAttribute('data-talvt-turn-state', 'complete');
  assert.equal(f.D.reply(f.document).phase, 'complete');
});

test('标准 assistant/tool 当前回合支持英文按钮；后续助手消息隔离旧工具卡', () => {
  for (const author of ['assistant', 'tool']) {
    const f = fixture(); f.standard(1); const turn = f.standard(2, { author });
    const { card } = permissionCard(f, turn.article, ['Allow once', "Don't allow"]);
    assert.equal(f.D.reply(f.document).author, author); assert.equal(f.D.reply(f.document).phase, 'awaiting_permission');
    card.hidden = true; assert.equal(f.D.reply(f.document).phase, 'unknown');
    card.hidden = false; turn.message.setAttribute('data-is-streaming', 'true');
    assert.equal(f.D.reply(f.document).phase, 'awaiting_permission');
    turn.message.removeAttribute('data-is-streaming');
    f.standard(3, { author: 'assistant', phase: 'complete' });
    assert.equal(f.D.reply(f.document).phase, 'complete');
  }
});

test('回复前驱证据仅含当前用户回合中当前尾消息之前的非用户消息', () => {
  const f = fixture(); f.standard(1); f.standard(2, { author: 'assistant', phase: 'complete' });
  f.standard(3); f.standard(4, { author: 'assistant', phase: 'complete' });
  assert.deepEqual(Array.from(f.D.reply(f.document).precedingMessageIds), []);
  f.standard(5, { author: 'tool' }); f.standard(6, { author: 'assistant', phase: 'complete' });
  assert.deepEqual(Array.from(f.D.reply(f.document).precedingMessageIds), ['message-4', 'message-5']);
  assert.equal(f.D.reply(f.document).userMessageId, 'message-3');
});
