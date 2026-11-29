'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');
const { fixture, uuid } = require('./chatgpt-fixture.cjs');

// Optional immutable before-run: load the old adapter in memory, without touching the checkout.
const baseline = process.env.MARKER_DOM_BASELINE_REF;
const oldSource = baseline && execFileSync('git', ['show', `${baseline}:chatgpt-dom.js`], {
  cwd: require('node:path').join(__dirname, '..'), encoding: 'utf8'
});
function setup() {
  const f = fixture();
  if (oldSource) { vm.runInContext(oldSource, f.context); f.D = f.context.BookmarkChatDOM; }
  return f;
}
const list = entries => Array.from(entries, item => [item.author, item.id]);

for (const place of ['plain-body', 'markdown', 'prose', 'quote', 'code', 'user-body']) {
  test(`DOM role headings exclude ${place} impersonation while retaining real headings and sentinel`, () => {
    const f = setup(), w = f.work(1, { agent: true, phase: 'in_progress', controls: false });
    const before = f.D.messages(f.document), realAssistant = before.at(-1).node;
    assert.deepEqual(list(before), [['user', `work-${uuid(1)}-user`], ['assistant', `work-${uuid(1)}-assistant`]]);
    const layout = f.node('div', {}, '', w.content);
    layout.style.display = 'contents'; layout.getClientRects = () => [];
    layout.append(realAssistant.parentElement);
    assert.ok(f.D.messages(f.document).at(-1).node === realAssistant, 'transparent layout wrapper preserves the real role');
    let body = place === 'user-body' ? w.body : realAssistant.nextElementSibling;
    if (place === 'markdown' || place === 'prose') body = f.node('div', { class: place }, '', body);
    if (place === 'quote' || place === 'code') body = f.node(place === 'quote' ? 'blockquote' : 'pre', {}, '', body);
    f.node('h4', {}, 'You said:', body);
    f.node('h4', { 'data-conversation-role': 'assistant' }, 'ChatGPT said:', body);
    f.node('span', { 'data-chatgpt-agent-turn-start': '', hidden: '' }, '', body);
    assert.ok(f.D.messages(f.document)[0].node === w.heading, 'body heading cannot replace the actual user entry');
    assert.ok(f.D.messages(f.document).at(-1).node === realAssistant, 'body heading/sentinel cannot replace the actual assistant');
    assert.deepEqual(list(f.D.messages(f.document)), list(before));
    realAssistant.remove();
    assert.equal(f.D.messages(f.document).at(-1).node.matches('[data-chatgpt-agent-turn-start]'), true);
  });
}

test('DOM unstructured Work labels require a heading position and structured roles take precedence', () => {
  const f = setup(), w = f.work(1, { controls: false });
  w.heading.textContent = 'You said:';
  const real = f.D.messages(f.document).at(-1).node;
  real.removeAttribute('data-conversation-role'); real.textContent = 'ChatGPT said:';
  assert.equal(f.D.messages(f.document).at(-1).node, real, 'real first heading with a body is supported');
  const unrelated = f.node('div', {}, '', w.content);
  f.node('p', {}, 'ordinary content before a heading', unrelated);
  f.node('h4', {}, 'You said:', unrelated);
  assert.ok(f.D.messages(f.document).at(-1).node === real);
  w.heading.setAttribute('data-conversation-role', 'user'); w.heading.textContent = 'localized role label';
  assert.equal(f.D.messages(f.document)[0].node, w.heading);
});

for (const depth of [2, 3, 4, 5]) test(`DOM explicit roles and agent sentinel survive ${depth} ordinary layout wrappers without accepting body headings`, () => {
  const f = setup(), w = f.work(1, { assistant: false, agent: true, phase: 'in_progress', controls: false });
  w.heading.setAttribute('data-conversation-role', 'user');
  const agent = w.content.querySelector('[data-chatgpt-agent-turn-start]');
  function wrap(group) {
    let parent = w.content;
    for (let i = 0; i < depth; i++) parent = f.node('div', {}, '', parent);
    parent.append(group);
  }
  wrap(w.heading.parentElement); wrap(agent.parentElement);
  let entries = f.D.messages(f.document);
  assert.ok(entries[0].node === w.heading, 'structured user heading survives added layout boxes');
  assert.ok(entries.at(-1).node === agent, 'hidden sentinel is the actual heading-less assistant');
  assert.equal(f.D.reply(f.document, entries).phase, 'generating');
  const group = f.node('div', {}, '', w.content);
  const heading = f.node('h4', { 'data-conversation-role': 'assistant' }, 'ChatGPT said:', group);
  const body = f.node('div', {}, '', group); wrap(group);
  entries = f.D.messages(f.document);
  assert.equal(entries.length, 2, 'final header deduplicates the same agent turn');
  assert.ok(entries.at(-1).node === heading, 'explicit final header survives added layout boxes');
  f.node('h4', {}, 'You said:', body);
  f.node('h4', { 'data-conversation-role': 'assistant' }, 'ChatGPT said:', body);
  const quoted = f.node('blockquote', {}, '', body);
  f.node('span', { 'data-chatgpt-agent-turn-start': '', hidden: '' }, '', quoted);
  entries = f.D.messages(f.document);
  assert.ok(entries[0].node === w.heading, 'plain body label cannot replace the structured user header');
  assert.ok(entries.at(-1).node === heading, 'body role attributes cannot replace the real final header');
  assert.equal(entries.length, 2);
});

function value(messageId = 'A1', userMessageId = 'U1', phase = 'unknown', generationId) {
  return { author: 'assistant', messageId, userMessageId, phase, ...(generationId === undefined ? {} : { generationId }) };
}
function generatedThenStopped(machine, v = value()) {
  assert.equal(machine.observe({ ...v, phase: 'generating' }, '', 0, true).state, 'generating');
  assert.equal(machine.observe(v, '', 100, false).state, 'candidate', 'preparation reaches the quiet window after generation ends');
  assert.equal(machine.observe(v, '', 400, false).state, 'completed', 'same-message stop still completes after 300 ms');
}
test('DOM generation experience belongs to the assistant ID even when the user is unchanged', () => {
  const m = setup().D.createReplyMachine(); generatedThenStopped(m);
  const shell = value('A2');
  assert.equal(m.observe(shell, '', 500).state, 'idle');
  assert.equal(m.observe(shell, '', 1500).value.phase, 'unknown');
  assert.equal(m.observe({ ...shell, phase: 'complete' }, '', 1600).state, 'completed', 'explicit completion remains valid');
});
test('DOM caller generation identity resets experience on a reused assistant ID', () => {
  const m = setup().D.createReplyMachine(); generatedThenStopped(m, value('A1', 'U1', 'unknown', 'run-1'));
  const next = value('A1', 'U1', 'unknown', 'run-2');
  assert.equal(m.observe(next, '', 500).state, 'idle');
  assert.equal(m.observe(next, '', 1500).state, 'idle');
  assert.equal(m.observe({ ...next, phase: 'generating' }, '', 1600, true).state, 'generating');
  assert.equal(m.observe(next, '', 1700).state, 'candidate');
  assert.equal(m.observe(next, '', 1999).state, 'candidate');
  assert.equal(m.observe(next, '', 2000).state, 'completed');
  assert.equal(m.observe(value('A1', 'U2', 'unknown', 'run-2'), '', 3000).state, 'idle');
  m.reset(); assert.equal(m.observe(next, '', 4000).state, 'idle');
});
test('DOM missing-user hydration preserves only the same assistant generation', () => {
  const m = setup().D.createReplyMachine();
  assert.equal(m.observe(value('A1', null, 'generating'), '', 0, true).state, 'generating');
  assert.equal(m.observe(value(), '', 100).state, 'candidate');
  assert.equal(m.observe(value(), '', 400).state, 'completed');
  assert.equal(m.observe(value('A2'), '', 500).state, 'idle');
  assert.equal(m.observe(value('A2'), '', 900).state, 'idle');
  assert.equal(m.observe(value('A2', 'U1', 'awaiting_permission'), '', 1000).state, 'awaiting_permission');
  assert.equal(m.observe(value('A2'), '', 2000).state, 'idle', 'permission disappearance is not completed generation');
});

test('DOM important user ancestors survive a 256-ID window without inventing absent IDs', () => {
  const f = setup();
  for (let n = 1; n <= 300; n++) f.standard(n);
  f.standard(301, { author: 'assistant' });
  const nodes = f.D.messages(f.document), plain = f.D.reply(f.document, nodes, false);
  assert.equal(plain.userMessageIds.length, 256); assert.equal(plain.userMessageIds.includes('message-1'), false);
  const options = { importantAncestorIds: ['missing', 'message-1'] };
  const result = f.D.reply(f.document, nodes, false, options);
  assert.equal(result.userMessageIds.includes('message-1'), true);
  assert.equal(result.userMessageIds.length, 256); assert.equal(result.userMessageIds.at(-1), 'message-300');
  assert.equal(result.userMessageIds.includes('missing'), false);
  assert.equal(f.D.reply(f.document, nodes, false, { importantAncestorIds: new Set(['message-1']) }).userMessageIds.includes('message-1'), true);
  const all = Array.from({ length: 300 }, (_, i) => `message-${i + 1}`);
  const bounded = f.D.reply(f.document, nodes, false, { importantAncestorIds: all });
  assert.equal(bounded.userMessageIds.length, 256); assert.equal(bounded.userMessageIds.at(-1), 'message-300');
  assert.deepEqual(options, { importantAncestorIds: ['missing', 'message-1'] });
});
test('DOM important assistant predecessors survive truncation only within the current user turn', () => {
  const f = setup(); f.standard(1); f.standard(2, { author: 'assistant' }); f.standard(3);
  for (let n = 4; n <= 305; n++) f.standard(n, { author: n % 2 ? 'assistant' : 'tool' });
  const nodes = f.D.messages(f.document);
  assert.equal(f.D.reply(f.document, nodes, false).precedingMessageIds.includes('message-4'), false);
  const result = f.D.reply(f.document, nodes, false, { importantAncestorIds: ['message-2', 'message-4', 'message-305', 'absent'] });
  assert.equal(result.precedingMessageIds.includes('message-4'), true);
  assert.equal(result.precedingMessageIds.length, 256); assert.equal(result.precedingMessageIds.at(-1), 'message-304');
  for (const id of ['message-2', 'message-305', 'absent']) assert.equal(result.precedingMessageIds.includes(id), false);
});

for (const mode of ['map', 'record', 'knownUser']) test(`DOM ${mode} preserves A2 ownership when U2 is virtualized`, () => {
  const f = setup(); f.standard(1); f.standard(2, { author: 'assistant' });
  const u2 = f.standard(3); f.standard(4, { author: 'assistant', phase: 'in_progress' });
  const original = f.D.reply(f.document);
  assert.equal(original.messageId, 'message-4'); assert.equal(original.userMessageId, 'message-3');
  const pair = { messageId: original.messageId, userMessageId: original.userMessageId };
  const associations = { 'message-2': 'message-1', [pair.messageId]: pair.userMessageId };
  const options = mode === 'knownUser' ? { knownUser: pair } : { rememberedAssociations: mode === 'map' ? new Map(Object.entries(associations)) : associations };
  u2.article.remove();
  assert.deepEqual(list(f.D.messages(f.document)), [['user', 'message-1'], ['assistant', 'message-2'], ['assistant', 'message-4']]);
  const result = f.D.reply(f.document, undefined, false, options);
  assert.equal(result.userMessageId, 'message-3', 'A2 must not acquire U1 after U2 disappears');
  assert.deepEqual(Array.from(result.precedingMessageIds), [], 'A1 is not a predecessor in U2');
  assert.deepEqual(Array.from(result.userMessageIds), ['message-1'], 'remembered ownership does not fabricate mounted ancestry');
  f.standard(5, { author: 'assistant' });
  if (mode === 'knownUser') assert.equal(f.D.reply(f.document, undefined, false, options).userMessageId, 'message-1', 'knownUser is exact-message scoped');
});
test('DOM remembered ownership filters predecessor evidence and never crosses a Work turn UUID', () => {
  const f = setup(); f.standard(1); f.standard(2, { author: 'assistant' }); f.standard(3, { author: 'assistant' });
  const options = { rememberedAssociations: new Map([['message-2', 'virtual-user'], ['message-3', 'message-1']]) };
  assert.deepEqual(Array.from(f.D.reply(f.document, undefined, false, options).precedingMessageIds), []);
  const w = f.work(1); w.heading.remove();
  options.rememberedAssociations.set(`work-${uuid(1)}-assistant`, 'message-1');
  assert.equal(f.D.reply(f.document, undefined, false, options).userMessageId, null);
  options.rememberedAssociations.set(`work-${uuid(1)}-assistant`, `work-${uuid(1)}-user`);
  assert.equal(f.D.reply(f.document, undefined, false, options).userMessageId, `work-${uuid(1)}-user`);
});
test('DOM conflicting remembered pairs yield unknown ownership without mutating caller evidence', () => {
  const f = setup(); f.standard(1); f.standard(2, { author: 'assistant' });
  const rememberedAssociations = new Map([['message-2', 'message-1']]);
  const knownUser = Object.freeze({ messageId: 'message-2', userMessageId: 'other-user' });
  const result = f.D.reply(f.document, undefined, false, { rememberedAssociations, knownUser });
  assert.equal(result.userMessageId, null);
  assert.deepEqual(Array.from(result.precedingMessageIds), []);
  assert.deepEqual([...rememberedAssociations], [['message-2', 'message-1']]);
  assert.equal(f.D.reply(f.document, undefined, false, { knownUser: { messageId: 'message-2', userMessageId: 'invalid:id' } }).userMessageId, 'message-1');
});

function pair(f, parent) {
  const card = f.node('div', {}, '', parent);
  f.node('button', {}, 'Allow once', card); f.node('button', {}, 'Deny', card);
  return card;
}
for (const foreign of ['work-owner', 'turn-owner', 'message-owner']) test(`DOM permission pair excludes foreign ${foreign} within the current outer owner`, () => {
  const f = setup(), w = f.work(1, { phase: 'in_progress' });
  const own = pair(f, w.content);
  assert.equal(f.D.reply(f.document).phase, 'awaiting_permission', 'positive current-owner request'); own.remove();
  const attrs = foreign === 'work-owner' ? { 'data-turn-key': uuid(2) } :
    foreign === 'turn-owner' ? { 'data-talvt-turn-state': 'in_progress' } : { 'data-message-author-role': 'tool', 'data-message-id': 'other-tool' };
  const nested = f.node('div', attrs, '', w.outer); pair(f, nested);
  const last = f.D.messages(f.document).find(m => m.id === `work-${uuid(1)}-assistant`);
  assert.equal(f.D.permissionEvidence(last).detected, false, 'same outer subtree is insufficient when the request has another owner');
  nested.remove(); pair(f, f.document.body);
  assert.equal(f.D.permissionEvidence(last).detected, false, 'unassociated external portal remains unsupported');
});
test('DOM permission actions must belong to the same local form/dialog request', () => {
  const f = setup(), w = f.work(1, { phase: 'in_progress' });
  const request = f.node('form', {}, '', w.content), own = pair(f, request);
  assert.equal(f.D.reply(f.document).phase, 'awaiting_permission'); own.remove();
  const group = f.node('div', {}, '', w.content);
  const a = f.node('form', {}, '', group), b = f.node('form', {}, '', group);
  f.node('button', {}, 'Allow', a); f.node('button', {}, 'Deny', b);
  assert.equal(f.D.reply(f.document).phase, 'generating', 'different request forms cannot supply each other\'s missing action');
  group.remove();
  const dialog = f.node('div', { role: 'dialog' }, '', w.content); pair(f, dialog);
  assert.equal(f.D.reply(f.document).phase, 'awaiting_permission');
});
