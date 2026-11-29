'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const M = require('../model.js');
const R = require('../repository.js');
const chat = n => `https://chatgpt.com/c/${String(n).padStart(8, '0')}-abcd-4000-8000-123456789abc`;
function fixture() {
  let state = M.createCategory(M.createCategory(M.emptyState(), { id: 'a', name: 'A' }), { id: 'b', name: 'B' });
  for (let n = 1; n <= 6; n++) state = M.addBookmark(state, { url: chat(n), title: String(n), categoryId: n <= 4 ? 'a' : 'b' }, n);
  return state;
}
const id = n => M.normalizeURL(chat(n)).id;
function storage(raw) {
  const values = raw === undefined ? {} : { [R.KEY]: raw };
  const writes = [];
  return { values, writes, async get() { return structuredClone(values); }, async set(data) { writes.push(structuredClone(data)); Object.assign(values, structuredClone(data)); } };
}
test('058 cross-category creation and joining are silent identity noops without writes', async () => {
  const state = fixture();
  assert.equal(M.createProject(state, { id: 'p', name: 'P', sourceId: id(1), targetId: id(5) }), state);
  const grouped = M.createProject(state, { id: 'p', name: 'P', sourceId: id(1), targetId: id(2) });
  assert.equal(M.joinProject(grouped, { id: id(5), projectId: 'p' }), grouped);
  const s = storage(grouped), repo = R.createRepository(s);
  await repo.dispatch('project-create', { name: 'P', sourceId: id(5), targetId: id(3) });
  await repo.dispatch('project-join', { id: id(5), projectId: 'p' });
  await repo.dispatch('project-join', { id: id(1), projectId: 'p' });
  await repo.dispatch('project-detach', { id: id(5) });
  await repo.dispatch('move', { id: id(5), categoryId: 'b' });
  assert.equal(s.writes.length, 0);
});
test('058 project members leave without joining or creating another project', () => {
  let state = fixture();
  state = M.createProject(state, { id: 'p', name: 'P', sourceId: id(1), targetId: id(2) });
  state = M.createProject(state, { id: 'q', name: 'Q', sourceId: id(3), targetId: id(4) });
  const next = M.joinProject(state, { id: id(1), projectId: 'q' });
  assert.equal(next.bookmarks.find(b => b.id === id(1)).projectId, null);
  assert.equal(next.bookmarks.find(b => b.id === id(1)).categoryId, 'a');
  assert.deepEqual(next.projects.map(p => p.id), ['q']);
  assert.equal(next.bookmarks.filter(b => b.projectId === 'q').length, 2);
  const exit = M.createProject(state, { id: 'r', name: 'R', sourceId: id(1), targetId: id(5) });
  assert.equal(exit.bookmarks.find(b => b.id === id(1)).categoryId, 'a');
  assert.equal(exit.bookmarks.find(b => b.id === id(1)).projectId, null);
  assert.equal(exit.projects.some(p => p.id === 'r'), false);
});
test('058 two unfiled standalone conversations can form a project', () => {
  let state = M.emptyState();
  for (const n of [1, 2]) state = M.addBookmark(state, { url: chat(n), title: String(n) });
  assert.equal(M.createProject(state, { id: 'p', name: 'P', sourceId: id(1), targetId: id(2) }).projects[0].categoryId, null);
});
test('058 install seed is serialized, survives roundtrip, and never returns after deletion', async () => {
  const s = storage(), repo = R.createRepository(s);
  assert.equal((await repo.dispatch('load')).state.bookmarks.length, 0); // Install event may arrive later.
  await Promise.all([repo.initialize('install'), repo.initialize('install'), repo.dispatch('load')]);
  const seeded = (await repo.dispatch('load')).state;
  assert.deepEqual(seeded.bookmarks.map(b => b.title), ['示例1', '示例2']);
  assert.equal(new Set(seeded.bookmarks.map(b => b.id)).size, 2);
  assert.ok(seeded.bookmarks.every(b => b.kind === 'demo' && b.url === 'https://chatgpt.com/'));
  assert.deepEqual(M.normalizeState((await repo.dispatch('export')).backup, { strict: true }).state, seeded);
  assert.deepEqual(M.mergeImport(M.emptyState(), seeded), seeded);
  assert.deepEqual(M.mergeImport(seeded, seeded), seeded);
  for (const b of seeded.bookmarks) await repo.dispatch('remove', { id: b.id });
  await R.createRepository(s).initialize('install');
  assert.equal((await repo.dispatch('load')).state.bookmarks.length, 0);
});
test('058 existing, restored empty, and upgraded libraries receive no examples', async () => {
  for (const initial of [fixture(), M.emptyState()]) {
    const s = storage(initial); await R.createRepository(s).initialize('install');
    assert.deepEqual(s.values[R.KEY], initial);
  }
  const s = storage(), repo = R.createRepository(s);
  await repo.dispatch('restore', M.emptyState()); await repo.initialize('install');
  assert.deepEqual(s.values[R.KEY], M.emptyState());
  for (const incoming of [M.emptyState(), fixture()]) {
    const imported = storage(), importer = R.createRepository(imported);
    await importer.dispatch('import', incoming); await importer.initialize('install');
    assert.deepEqual(imported.values[R.KEY], incoming);
  }
  const upgraded = storage(), old = R.createRepository(upgraded);
  await old.initialize('update'); await old.initialize('install');
  assert.equal((await old.dispatch('load')).state.bookmarks.length, 0);
});
test('058 demo identity allows only exact official URL and drops conversation observations', async () => {
  const s = storage(), repo = R.createRepository(s); await repo.initialize('install');
  const original = (await repo.dispatch('load')).state;
  const raw = structuredClone(original);
  raw.bookmarks[0].replyState = { author: 'assistant', phase: 'complete', messageId: 'a', userMessageId: 'u', revision: 1, observedAt: 1 };
  raw.bookmarks[0].lastConversationAt = 42;
  const normalized = M.normalizeState(raw, { strict: true }).state;
  assert.equal(normalized.bookmarks[0].replyState, undefined);
  assert.equal(normalized.bookmarks[0].lastConversationAt, undefined);
  assert.equal(M.replyCounts(raw).size, 0);
  assert.equal(M.awaitingPermission({ ...raw.bookmarks[0], replyState: { author: 'tool', phase: 'awaiting_permission' } }), false);
  assert.equal((await repo.dispatch('reply-check', { id: raw.bookmarks[0].id })).bookmarked, false);
  const writes = s.writes.length;
  assert.equal((await repo.dispatch('reply-observe', { id: raw.bookmarks[0].id })).accepted, false);
  assert.equal(s.writes.length, writes);
  for (const url of ['javascript:alert(1)', 'https://chatgpt.com/?demo=1', 'https://chatgpt.com', chat(1)]) {
    const invalid = structuredClone(original); invalid.bookmarks[0].url = url;
    assert.throws(() => M.normalizeState(invalid, { strict: true }));
  }
  const invalid = structuredClone(original); invalid.bookmarks[0].id = 'demo:arbitrary';
  assert.throws(() => M.normalizeState(invalid, { strict: true }));
  assert.throws(() => M.normalizeURL('https://chatgpt.com/'));
});
