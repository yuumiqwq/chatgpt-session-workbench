'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const M = require('../model.js');
const { KEY, BACKUP, REMOVED_KEY, PENDING_KEY, createRepository } = require('../repository.js');
const P = require('../preferences.js');
const S = require('../codex-status.js');
const { fixture: refreshFixture, chat } = require('./session-refresh-fixture.cjs');
const codex = 'codex://threads/11111111-2222-3333-4444-555555555555';
const dots = 'https://chatgpt.com/dots/home';
const uuid = number => `${String(number).padStart(8, '0')}-abcd-4000-8000-123456789abc`;
function fixture(raw = M.emptyState()) {
  const values = { [KEY]: structuredClone(raw) }, writes = [];
  let fail = false;
  const storage = { async get() { return structuredClone(values); }, async set(data) {
    if (fail) throw Error('QUOTA');
    writes.push(structuredClone(data)); Object.assign(values, structuredClone(data));
  } };
  return { values, writes, storage, repo: createRepository(storage), fail: value => { fail = value; } };
}
function saved() {
  let state = M.createCategory(M.emptyState(), { id: 'a', name: '移除时类别' });
  state = M.addBookmark(state, { title: 'Archived Chat', url: chat(1), categoryId: 'a' }, 10);
  return M.addBookmark(state, { title: 'Active', url: chat(2), categoryId: 'a' }, 20);
}
test('062 removal stores only allowed fields and freezes category name through rename/delete', () => {
  let state = saved();
  const bookmark = state.bookmarks.find(item => item.url === chat(1));
  Object.assign(bookmark, { replyState: { author: 'assistant', phase: 'complete', revision: 1, observedAt: 1,
    messageId: 'private-answer', userMessageId: 'private-user' }, activityAt: 10, lastConversationAt: 11,
  binding: { accountId: 'private' }, projectId: 'private-project', status: 'working', messageId: 'private' });
  state = M.removeBookmark(state, bookmark.id, 100);
  const entry = state.archive[0];
  assert.deepEqual(Object.keys(entry).sort(), ['id', 'title', 'url', 'categoryName', 'categoryId', 'removedAt'].sort());
  assert.equal(entry.categoryName, '移除时类别'); assert.equal(entry.removedAt, 100);
  state = M.renameCategory(state, { id: 'a', name: '已改名' }); state = M.deleteCategory(state, 'a');
  assert.deepEqual(state.archive, [entry]);
  assert.equal(M.sortedBookmarks(state).length, 1);
  assert.equal(M.sortedBookmarks(state, 'unfiled').length, 1);
  assert.equal(M.sortedBookmarks(state, 'a').length, 0);
  assert.equal(M.sortedBookmarks(state, M.REMOVED, ' archived CHAT ').length, 1);
  assert.equal(M.sortedBookmarks(state, M.REMOVED, '移除时类别').length, 1);
  assert.equal(M.sortedBookmarks(state, M.REMOVED, '00000001').length, 1);
  assert.equal(M.sortedBookmarks(state, 'all', 'Archived').length, 0);
  assert.equal(M.replyCounts(state).size, 0);
});
test('062 journal-protected two-key removal survives quota failure and concurrent duplicate remove', async () => {
  const original = saved(), f = fixture(original), id = M.normalizeURL(chat(1)).id;
  f.fail(true); await assert.rejects(f.repo.dispatch('remove', { id }), /QUOTA/);
  assert.deepEqual(f.values[KEY], original); assert.equal(f.writes.length, 0);
  f.fail(false); await Promise.all([f.repo.dispatch('remove', { id }), f.repo.dispatch('remove', { id })]);
  assert.equal(f.writes.length, 3); assert.deepEqual(Object.keys(f.writes[1]).sort(), [KEY, REMOVED_KEY].sort());
  assert.equal(f.writes[1][KEY].bookmarks.length, 1); assert.equal(f.writes[1][REMOVED_KEY].archive.length, 1);
  assert.equal(f.values[PENDING_KEY], null); assert.equal(f.values[KEY].archive, undefined);
  assert.equal((await createRepository(f.storage).dispatch('archive-load')).archive.length, 1);
  await f.repo.dispatch('quick-add', { url: chat(1), title: 'Readded' });
  assert.equal(f.values[REMOVED_KEY].archive.length, 1); assert.equal(f.values[KEY].bookmarks.length, 2);
  await f.repo.dispatch('remove', { id });
  assert.equal(f.values[REMOVED_KEY].archive.length, 2);
  assert.notEqual(f.values[REMOVED_KEY].archive[0].id, f.values[REMOVED_KEY].archive[1].id);
});
test('062 same-URL Dots aliases archive independently without retaining bindings', async () => {
  let state = M.emptyState();
  for (let index = 1; index <= 2; index++) state = M.addBookmark(state, {
    id: `dots:${uuid(index)}`, kind: 'dots', title: `Alias ${index}`, url: dots,
    binding: { accountId: 'private-account', workspaceId: 'private-space' }
  });
  const f = fixture(state), [first, second] = state.bookmarks;
  await f.repo.dispatch('remove', { id: first.id });
  assert.deepEqual(f.values[KEY].bookmarks, [second]);
  await f.repo.dispatch('remove', { id: second.id });
  assert.equal(f.values[REMOVED_KEY].archive.length, 2);
  assert.equal(new Set(f.values[REMOVED_KEY].archive.map(item => item.id)).size, 2);
  assert.ok(f.values[REMOVED_KEY].archive.every(item => item.url === dots && !Object.hasOwn(item, 'binding')));
});
test('062 archive roundtrip, repeated import, old restore and legacy migration preserve all history', async () => {
  const f = fixture(saved()); await f.repo.dispatch('remove', { id: M.normalizeURL(chat(1)).id });
  const backup = (await f.repo.dispatch('export')).backup;
  assert.deepEqual(M.normalizeState(backup, { strict: true }).state, backup);
  const restored = fixture(); await restored.repo.dispatch('restore', backup);
  await restored.repo.dispatch('import', backup); await restored.repo.dispatch('import', backup);
  assert.deepEqual(restored.values[REMOVED_KEY].archive, backup.archive);
  for (const version of [undefined, 0, 1, 2]) {
    const old = version === 2 ? { version, categories: [], projects: [], bookmarks: [] } : { version, projects: [], bookmarks: [] };
    await restored.repo.dispatch('import', old); await restored.repo.dispatch('restore', old);
    assert.deepEqual(restored.values[REMOVED_KEY].archive, backup.archive);
  }
  const other = M.removeBookmark(M.addBookmark(M.emptyState(), { url: chat(1), title: 'Independent' }), M.normalizeURL(chat(1)).id);
  await restored.repo.dispatch('restore', other); await restored.repo.dispatch('restore', other);
  assert.equal(restored.values[REMOVED_KEY].archive.length, 2);
  const legacy = { version: 1, projects: [], bookmarks: saved().bookmarks.map(item => ({ ...item, projectId: null })) };
  const migrating = fixture(legacy); await migrating.repo.dispatch('remove', { id: M.normalizeURL(chat(1)).id });
  assert.deepEqual(migrating.values[BACKUP], legacy);
  assert.deepEqual(Object.keys(migrating.writes[1]).sort(), [KEY, REMOVED_KEY, BACKUP].sort());
  assert.equal(migrating.values[REMOVED_KEY].archive.length, 1);
});
test('062 invalid or colliding archive imports fail without partial writes; extra fields are stripped', async () => {
  const state = M.removeBookmark(saved(), M.normalizeURL(chat(1)).id), f = fixture(state);
  const dirty = structuredClone(state);
  Object.assign(dirty.archive[0], { replyState: { messageId: 'private' }, binding: { accountId: 'private' }, projectId: 'private', activityAt: 10 });
  const imported = fixture(); await imported.repo.dispatch('import', dirty);
  assert.deepEqual(imported.values[REMOVED_KEY].archive, state.archive);
  for (const change of [entry => { entry.url = 'javascript:alert(1)'; }, entry => { entry.removedAt = -1; }, entry => { entry.title = 'conflict'; }]) {
    const bad = structuredClone(state); change(bad.archive[0]);
    await assert.rejects(f.repo.dispatch('import', bad)); assert.deepEqual(f.values[KEY], state);
  }
  assert.equal(f.writes.length, 0);
});
test('062 archived entries receive no reply updates, refresh work, Dots binding lookups or Codex requests', async () => {
  let state = saved(); state = M.addBookmark(state, { url: codex, title: 'Native' });
  for (const item of [...state.bookmarks]) state = M.removeBookmark(state, item.id);
  const f = fixture(state); await f.repo.dispatch('load');
  const before = structuredClone(f.values[KEY]); f.writes.length = 0;
  const result = await f.repo.dispatch('reply-observe', { id: M.normalizeURL(chat(1)).id });
  assert.equal(result.bookmarked, false); assert.equal(result.accepted, false);
  assert.deepEqual(f.values[KEY], before); assert.equal(f.writes.length, 0);
  const active = await f.repo.dispatch('load', { activeOnly: true }); assert.equal(active.state.archive, undefined);
  let nativeReads = 0;
  const service = S.createService({ browser: { runtime: { connectNative() { nativeReads++; throw Error('unexpected'); } } },
    repository: { dispatch: () => Promise.resolve(active) } });
  try { assert.equal((await service.read()).connected, false); assert.equal(nativeReads, 0); } finally { service.destroy(); }
  const refresh = refreshFixture([], []); Object.assign(refresh.state, state);
  const refreshed = await refresh.service.run();
  assert.deepEqual([refreshed.success, refreshed.failed, refreshed.skipped], [0, 0, 0]);
  assert.deepEqual(refresh.probes, []); assert.deepEqual(refresh.created, []); assert.equal(refresh.nativeReads(), 0);
  const dotsService = require('../dots.js').createService({ browser: { storage: { local: f.storage } }, repository: f.repo });
  await assert.rejects(dotsService.dispatch('dots-open', { id: `dots:${uuid(1)}`, windowId: 1 }), /移除/);
  assert.deepEqual(S.applyToState(state).archive, state.archive);
});
test('062 daily active-only load and reply paths never request the separate archive key', async () => {
  const f = fixture(saved()), reads = [];
  const get = f.storage.get;
  f.storage.get = async keys => { reads.push(keys); return get(keys); };
  await f.repo.dispatch('load', { activeOnly: true }); await f.repo.dispatch('quick-check', { url: chat(1) });
  await f.repo.dispatch('reply-check', { id: M.normalizeURL(chat(1)).id });
  assert.equal(reads.some(keys => [keys].flat().includes(REMOVED_KEY)), false);
  await f.repo.dispatch('archive-load');
  assert.equal(reads.some(keys => [keys].flat().includes(REMOVED_KEY)), true);
});

test('062 archive filter persists separately and does not collide with existing category IDs', async () => {
  const f = fixture(), selection = P.createSelectionStore(f.storage);
  await selection.save(M.REMOVED); assert.equal(await P.createSelectionStore(f.storage).load(), M.REMOVED);
  const state = M.createCategory(saved(), { id: 'removed', name: 'Existing removed ID' });
  assert.equal(M.sortedBookmarks(state, 'removed').length, 0);
  assert.deepEqual(f.values[KEY], M.emptyState());
});
test('062 10000 archive search covers every match and tail record without affecting active sorting', t => {
  const state = saved();
  state.archive = Array.from({ length: 10000 }, (_, index) => ({ id: `archive:${uuid(index)}`, title: `Needle ${index}`,
    url: chat(index), categoryName: 'Snapshot', removedAt: index }));
  const activeBefore = M.sortedBookmarks(state).map(item => item.id), samples = [];
  for (let index = 0; index < 12; index++) {
    const start = performance.now(), matches = M.sortedBookmarks(state, M.REMOVED, 'needle');
    samples.push(performance.now() - start); assert.equal(matches.length, 10000); assert.equal(matches[0].removedAt, 9999);
  }
  assert.equal(M.sortedBookmarks(state, M.REMOVED, 'Needle 9999').length, 1);
  assert.deepEqual(M.sortedBookmarks(state).map(item => item.id), activeBefore);
  samples.sort((first, second) => first - second);
  t.diagnostic(JSON.stringify({ records: 10000, medianMs: samples[6], maxMs: samples.at(-1) }));
  assert.ok(samples.at(-1) < 1000);
});
