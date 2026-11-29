'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const M = require('../model.js');
const { createRepository } = require('../repository.js');
const chat = n => `https://chatgpt.com/c/${String(n).padStart(8, '0')}-abcd-4000-8000-123456789abc`;
const id = n => M.normalizeURL(chat(n)).id;
const obs = (overrides = {}) => ({ id: id(1), author: 'assistant', phase: 'complete', messageId: 'a1', userMessageId: 'u1', userMessageIds: ['u1'], observedAt: 100, baseRevision: 0, ...overrides });
function fixture() {
  let s = M.createCategory(M.emptyState(), { id: 'a', name: '工作流优化' });
  s = M.createCategory(s, { id: 'b', name: '学习与研究' });
  for (let n = 1; n <= 3; n++) s = M.addBookmark(s, { url: chat(n), title: `会话 ${n}`, categoryId: 'a' }, n);
  return s;
}
function repository(raw) {
  const values = { sessionBookmarks: structuredClone(raw) }, writes = [];
  const repo = createRepository({ async get() { return structuredClone(values); }, async set(data) { writes.push(structuredClone(data)); Object.assign(values, structuredClone(data)); } });
  return { ...repo, values, writes };
}
test('first completed historical assistant is pending; unknown/unvisited/Codex stay unknown', () => {
  const before = fixture(), s = M.observeReply(before, obs());
  assert.equal(M.awaitingReply(s.bookmarks.find(b => b.id === id(1))), true);
  assert.equal(M.awaitingReply(s.bookmarks.find(b => b.id === id(2))), false);
  assert.equal(before.bookmarks.some(b => b.replyState), false);
  assert.deepEqual(s.bookmarks.map(({ replyState, ...b }) => b), before.bookmarks);
  const codex = M.addBookmark(s, { url: chat(5).replace('https://chatgpt.com/c/', 'codex://threads/'), title: 'Codex' });
  assert.equal(M.observeReply(codex, obs({ id: codex.bookmarks[0].id })), codex);
  assert.deepEqual(M.normalizeState(s).state, s);
});
test('generation/tool work is not pending; completion then a real user turn clears it', () => {
  let s = M.observeReply(fixture(), obs({ phase: 'generating' }));
  assert.equal(M.replyCounts(s).size, 0);
  s = M.observeReply(s, obs({ baseRevision: 1, observedAt: 101 }));
  assert.equal(M.replyCounts(s).get('a'), 1);
  assert.equal(M.observeReply(s, obs({ author: 'user', messageId: 'u1', baseRevision: 2, observedAt: 102 })), s);
  assert.equal(M.observeReply(s, obs({ author: 'user', messageId: null, userMessageId: null, userMessageIds: [], baseRevision: 2, observedAt: 102 })), s);
  assert.equal(M.observeReply(s, obs({ phase: 'unknown', baseRevision: 2, observedAt: 102 })), s);
  s = M.observeReply(s, obs({ author: 'user', messageId: 'u2', userMessageId: 'u2', userMessageIds: ['u1', 'u2'], baseRevision: 2, observedAt: 103 }));
  assert.equal(M.replyCounts(s).size, 0);
});
test('capture ordering and user ancestry reject delayed and freshly observed stale tabs', () => {
  let s = M.observeReply(fixture(), obs());
  s = M.observeReply(s, obs({ author: 'user', messageId: 'u2', userMessageId: 'u2', userMessageIds: ['u1', 'u2'], baseRevision: 1, observedAt: 200 }));
  for (const old of [obs({ observedAt: 150, baseRevision: 1 }), obs({ observedAt: 300, baseRevision: 2 }), obs({ userMessageId: null, observedAt: 300, baseRevision: 2 })]) assert.equal(M.observeReply(s, old), s);
  // A tab that missed the user notification can still prove it observed that user and the answer.
  const stale=obs({ messageId: 'a2', userMessageId: 'u2', userMessageIds: ['u1', 'u2'], observedAt: 201, baseRevision: 1 });
  assert.equal(M.observeReply(s,stale),s,'a stale capture must be reread before it can commit');
  const answer = M.observeReply(s,{...stale,baseRevision:2,prior:s.bookmarks.find(b=>b.id===id(1)).replyState});
  assert.equal(M.replyCounts(answer).get('a'), 1);
  assert.equal(M.observeReply(answer, obs({ messageId: 'a2', userMessageId: 'u2', userMessageIds: ['u1', 'u2'], observedAt: 300, baseRevision: 2, phase: 'generating' })), answer);
});
test('counts include individual project members, and follow moves/removal/category deletion', () => {
  let s = fixture();
  for (let n = 1; n <= 3; n++) s = M.observeReply(s, obs({ id: id(n) }));
  s = M.createProject(s, { id: 'p', name: '项目', sourceId: id(1), targetId: id(2) });
  assert.equal(M.replyCounts(s).get('a'), 3);
  s = M.moveBookmark(s, { id: id(1), categoryId: 'b' });
  assert.deepEqual([...M.replyCounts(s)].sort(), [['a', 2], ['b', 1]]);
  s = M.removeBookmark(s, id(2)); assert.equal(M.replyCounts(s).get('a'), 1);
  s = M.deleteCategory(s, 'b'); assert.equal(M.replyCounts(s).get(null), 1);
});
test('a tab missing another tabs generation revision can still finish the exact known message', () => {
  const generating = M.observeReply(fixture(), obs({ phase: 'generating' }));
  assert.equal(M.observeReply(generating,obs({ baseRevision: 0, observedAt: 101 })),generating);
  const completed = M.observeReply(generating, obs({ baseRevision: 1, observedAt: 101,prior:generating.bookmarks.find(b=>b.id===id(1)).replyState }));
  assert.equal(M.replyCounts(completed).get('a'), 1);
  assert.equal(M.observeReply(generating, obs({ baseRevision: 0, observedAt: 99 })), generating);
  assert.equal(M.observeReply(generating, obs({ baseRevision: 0, observedAt: 101, messageId: 'obsolete' })), generating);
});

test('permission exits require the current revision, including a late completion of the same message', () => {
  const generating = M.observeReply(fixture(), obs({ phase: 'generating' }));
  const waiting = M.observeReply(generating, obs({ phase: 'awaiting_permission', baseRevision: 1, observedAt: 101 }));
  const bookmark = waiting.bookmarks.find(b => b.id === id(1));
  assert.equal(M.awaitingPermission(bookmark), true);
  assert.equal(M.awaitingReply(bookmark), false);
  assert.equal(M.replyCounts(waiting).size, 0);
  for (const phase of ['complete', 'generating', 'unknown']) {
    assert.equal(M.observeReply(waiting, obs({ phase, baseRevision: 1, observedAt: 200 })), waiting);
  }
  assert.equal(M.observeReply(waiting, obs({ phase: 'unknown', baseRevision: 2, observedAt: 200 })), waiting);
  assert.equal(M.observeReply(waiting, obs({ messageId: 'old', userMessageId: 'old-user', userMessageIds: ['old-user'], baseRevision: 2, observedAt: 201 })), waiting);
  const resumed = M.observeReply(waiting, obs({ phase: 'generating', baseRevision: 2, observedAt: 202,prior:bookmark.replyState }));
  assert.equal(resumed.bookmarks.find(b => b.id === id(1)).replyState.phase, 'generating');
  const completed = M.observeReply(resumed, obs({ baseRevision: 3, observedAt: 203 }));
  assert.equal(M.awaitingReply(completed.bookmarks.find(b => b.id === id(1))), true);
  // Existing same-ID regeneration remains valid at the current revision.
  const continued = M.observeReply(completed, obs({ phase: 'generating', baseRevision: 4, observedAt: 204, prior: completed.bookmarks.find(b=>b.id===id(1)).replyState }));
  assert.equal(continued.bookmarks.find(b => b.id === id(1)).replyState.phase, 'generating');
  const direct = M.observeReply(waiting, obs({ baseRevision: 2, observedAt: 205,prior:bookmark.replyState }));
  assert.equal(M.awaitingReply(direct.bookmarks.find(b => b.id === id(1))), true);
});

test('tool awaiting permission rejects the same old user DOM but a proven new user clears it', () => {
  const waiting = M.observeReply(fixture(), obs({ author: 'tool', phase: 'awaiting_permission', messageId: 'tool1' }));
  const oldUser = obs({ author: 'user', messageId: 'u1', baseRevision: 1, observedAt: 101 });
  assert.equal(M.observeReply(waiting, oldUser), waiting);
  const newUser = { ...oldUser, messageId: 'u2', userMessageId: 'u2', userMessageIds: ['u2'], observedAt: 102 };
  assert.equal(M.observeReply(waiting, newUser), waiting); // A partial history still cannot prove a later user turn.
  const resumed = M.observeReply(waiting, { ...newUser, userMessageIds: ['u1', 'u2'] });
  const bookmark = resumed.bookmarks.find(b => b.id === id(1));
  assert.equal(bookmark.replyState.author, 'user'); assert.equal(bookmark.replyState.userMessageId, 'u2');
  assert.equal(bookmark.replyState.revision, 2); assert.equal(M.awaitingPermission(bookmark), false);
});

test('permission disappearance needs an exact witnessed revision; cleared state rejects replay until locally witnessed', () => {
  const waiting = M.observeReply(fixture(), obs({ phase: 'awaiting_permission' }));
  const previous = waiting.bookmarks.find(b => b.id === id(1)).replyState;
  const clear = obs({ phase: 'unknown', baseRevision: 1, observedAt: 101, permissionCleared: true, prior: previous });
  for (const bad of [{ ...clear, prior: undefined }, { ...clear, baseRevision: 0 }, { ...clear, messageId: 'different' }]) {
    assert.equal(M.observeReply(waiting, bad), waiting);
  }
  const cleared = M.observeReply(waiting, clear), current = cleared.bookmarks.find(b => b.id === id(1)).replyState;
  assert.equal(current.phase, 'unknown'); assert.equal(M.awaitingPermission({ replyState: current }), false);
  for (const phase of ['awaiting_permission', 'complete', 'generating']) {
    assert.equal(M.observeReply(cleared, obs({ phase, baseRevision: 2, observedAt: 102 })), cleared);
  }
  const resumed = M.observeReply(cleared, obs({ phase: 'generating', baseRevision: 2, observedAt: 103, prior: current }));
  assert.equal(resumed.bookmarks.find(b => b.id === id(1)).replyState.phase, 'generating');
  assert.equal(JSON.stringify(cleared).includes('permissionCleared'), false);
  assert.equal(JSON.stringify(cleared).includes('prior'), false);
});
test('optional corrupt reply metadata keeps all bookmarks and protects the raw store from writes', async () => {
  const raw = fixture(); raw.bookmarks[0].replyState = { author: 'assistant', phase: 'complete', revision: -1 };
  const f = repository(raw), result = await f.dispatch('load');
  assert.equal(result.state.bookmarks.length, 3); assert.equal(result.state.categories.length, 2);
  assert.equal(result.rejected, 1); assert.equal(result.state.bookmarks[0].replyState, undefined);
  await assert.rejects(f.dispatch('reply-observe', obs()));
  assert.deepEqual((await f.dispatch('export')).backup, raw); assert.equal(f.writes.length, 0);
});
test('repository observation queue deduplicates metadata and preserves original legacy backup/order/times', async () => {
  const base = fixture();
  const raw = { version: 1, projects: base.categories, bookmarks: base.bookmarks.map(b => ({ ...b, projectId: b.categoryId })) };
  const f = repository(raw);
  await f.dispatch('load'); await f.dispatch('reply-check', { id: id(1) }); assert.equal(f.writes.length, 0);
  await Promise.all([f.dispatch('reply-observe', obs()), f.dispatch('reply-observe', obs())]);
  assert.equal(f.writes.length, 1); assert.deepEqual(f.values.sessionBookmarksLegacyBackup, raw);
  await f.dispatch('reply-observe', obs({ observedAt: 1000, baseRevision: 1 })); assert.equal(f.writes.length, 1);
  const saved = f.values.sessionBookmarks;
  assert.deepEqual(saved.bookmarks.map(({ replyState, ...b }) => b), base.bookmarks);
  assert.deepEqual(M.sortedBookmarks(saved).map(b => b.id), M.sortedBookmarks(base).map(b => b.id));
  assert.equal(saved.bookmarks.some(b => b.activityAt || b.lastConversationAt), false);
  await f.dispatch('reply-observe', obs({ id: id(99) })); assert.equal(f.writes.length, 1);
});
test('reply normalization retains only metadata and imported/edited states retain observations', () => {
  const s = M.observeReply(fixture(), obs({ text: 'NEVER STORE', url: 'private' }));
  assert.doesNotMatch(JSON.stringify(s), /NEVER STORE|private/);
  const b = s.bookmarks.find(b => b.id === id(1));
  const edited = M.updateBookmark(s, { id: b.id, title: '修改', categoryId: 'a' });
  assert.deepEqual(edited.bookmarks.find(x => x.id === b.id).replyState, b.replyState);
  assert.deepEqual(M.mergeImport(M.emptyState(), s).bookmarks.find(x => x.id === b.id).replyState, b.replyState);
});

test('permission metadata survives export, import and restore; acknowledgments distinguish rejection from synchronization', async () => {
  for (const author of ['assistant', 'tool']) {
    const f = repository(fixture());
    const first = await f.dispatch('reply-observe', obs({ author, phase: 'awaiting_permission', text: 'never retained' }));
    assert.equal(first.accepted, true); assert.equal(first.synchronized, true);
    const duplicate = await f.dispatch('reply-observe', obs({ author, phase: 'awaiting_permission', observedAt: 101,baseRevision:first.revision,prior:first.current }));
    assert.equal(duplicate.accepted, false); assert.equal(duplicate.synchronized, true);
    const stale = await f.dispatch('reply-observe', obs({ author, observedAt: 102 }));
    assert.equal(stale.accepted, false); assert.equal(stale.synchronized, false); assert.equal(stale.current.phase, 'awaiting_permission');
    assert.equal(f.writes.length, 1);
    const exported = (await f.dispatch('export')).backup;
    assert.doesNotMatch(JSON.stringify(exported), /never retained|userMessageIds/);
    const imported = M.mergeImport(M.emptyState(), exported);
    assert.deepEqual(imported.bookmarks.find(b => b.id === id(1)).replyState, first.current);
    const restored = repository(M.emptyState()); await restored.dispatch('restore', exported);
    assert.deepEqual((await restored.dispatch('reply-check', { id: id(1) })).current, first.current);
  }
  assert.throws(() => M.observeReply(fixture(), obs({ author: 'user', phase: 'awaiting_permission' })));
});
