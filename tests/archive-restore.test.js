'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../model.js');
const R = require('../repository.js');
const url = 'https://chatgpt.com/c/11111111-abcd-4000-8000-123456789abc';
function fixture() {
  let state = M.createCategory(M.emptyState(), { id: 'a', name: 'Original' });
  state = M.createCategory(state, { id: 'b', name: 'Destination' });
  state = M.addBookmark(state, { url, title: 'Original', categoryId: 'a' });
  state = M.removeBookmark(state, state.bookmarks[0].id);
  const { archive, ...active } = state;
  const values = { [R.KEY]: active, [R.REMOVED_KEY]: { version: 1, archive } }, snapshots = [];
  let failAt = 0, writes = 0;
  const storage = { async get() { return structuredClone(values); }, async set(data) {
    if (++writes === failAt) throw Error('QUOTA');
    Object.assign(values, structuredClone(data)); snapshots.push(structuredClone(values));
  } };
  return { values, snapshots, storage, repo: R.createRepository(storage), entry: archive[0],
    failAt(n) { failAt = n; writes = 0; } };
}
test('archive restore uses submitted title/category and consumes only the selected history record', async () => {
  const f = fixture();
  const other = { ...f.entry, id: 'archive:22222222-abcd-4000-8000-123456789abc' };
  f.values[R.REMOVED_KEY].archive.push(other);
  const result = await f.repo.dispatch('archive-restore', { id: f.entry.id, title: 'Edited', categoryId: 'b' });
  assert.equal(result.state.bookmarks[0].title, 'Edited');
  assert.equal(result.state.bookmarks[0].categoryId, 'b');
  assert.equal(result.categoryId, 'b');
  assert.deepEqual(f.values[R.REMOVED_KEY].archive, [other]);
  assert.equal(f.values[R.PENDING_KEY], null);
});
test('archive duplicate conflict preserves existing bookmark and archive; deleted category falls back to unfiled', async () => {
  const f = fixture();
  await f.repo.dispatch('add', { url, title: 'Existing', categoryId: 'b' });
  const before = structuredClone(f.values);
  await assert.rejects(f.repo.dispatch('archive-restore', { id: f.entry.id, title: 'Overwrite', categoryId: 'a' }), /已收藏/);
  assert.deepEqual(f.values, before);
  const g = fixture(); await g.repo.dispatch('category-delete', { id: 'a' });
  const result = await g.repo.dispatch('archive-restore', { id: g.entry.id, title: 'Restored', categoryId: 'a' });
  assert.equal(result.state.bookmarks[0].categoryId, null);
});
test('archive edit preserves removal time and journal rollback preserves history at each failed write', async () => {
  const f = fixture();
  await f.repo.dispatch('archive-edit', { id: f.entry.id, title: 'Edited', categoryId: 'b' });
  assert.equal(f.values[R.REMOVED_KEY].archive[0].removedAt, f.entry.removedAt);
  assert.equal(f.values[R.REMOVED_KEY].archive[0].categoryId, 'b');
  for (const operation of ['archive-restore', 'archive-edit']) for (const fail of [1, 2, 3]) {
    const g = fixture(), before = structuredClone(g.values); g.failAt(fail);
    await assert.rejects(g.repo.dispatch(operation, { id: g.entry.id, title: 'Changed', categoryId: 'b' }), /QUOTA/);
    await R.createRepository(g.storage).dispatch('load');
    assert.deepEqual(g.values[R.KEY], before[R.KEY]);
    assert.deepEqual(g.values[R.REMOVED_KEY], before[R.REMOVED_KEY]);
    await g.repo.dispatch(operation, { id: g.entry.id, title: 'Retry', categoryId: 'b' });
  }
});

test('Dots aliases with the same URL restore independently while ChatGPT and Codex identities conflict', () => {
  const f = fixture(), dotsURL = 'https://chatgpt.com/dots/home';
  let state = M.addBookmark(M.emptyState(), { kind: 'dots', id: 'dots:11111111-abcd-4000-8000-123456789abc', url: dotsURL, title: 'Existing Dots' });
  state = { ...state, archive: [1, 2].map(n => ({ ...f.entry, id: `archive:${String(n).padStart(8, '0')}-abcd-4000-8000-123456789abc`, url: dotsURL })) };
  for (const entry of [...state.archive]) state = M.restoreArchive(state, { id: entry.id, title: 'Restored alias', categoryId: null });
  assert.equal(state.bookmarks.length, 3); assert.equal(new Set(state.bookmarks.map(b => b.id)).size, 3);
  assert.equal(state.bookmarks.at(-1).title, 'Existing Dots'); assert.equal(state.archive.length, 0);
  for (const [savedURL, archiveURL] of [[url, url.replace('/c/', '/g/g-fixture/c/')],
    ['codex://threads/11111111-abcd-4000-8000-123456789abc', 'codex://threads/11111111-abcd-4000-8000-123456789abc']]) {
    const original = { ...M.addBookmark(M.emptyState(), { url: savedURL, title: 'Winner' }), archive: [{ ...f.entry, url: archiveURL }] };
    assert.throws(() => M.restoreArchive(original, { id: f.entry.id, title: 'Other' }), /已收藏/);
    assert.equal(original.bookmarks[0].title, 'Winner'); assert.equal(original.archive.length, 1);
  }
});

test('category IDs survive rename, deleted IDs do not bind to recreated names, and legacy snapshots remain compatible', () => {
  const f = fixture(); let state = f.values[R.KEY];
  state = M.renameCategory(state, { id: 'a', name: 'Renamed' });
  assert.equal(M.archiveCategory(state, f.entry), 'a');
  state = M.deleteCategory(state, 'a'); state = M.createCategory(state, { id: 'new', name: 'Original' });
  assert.equal(M.archiveCategory(state, f.entry), null);
  const { categoryId, ...legacy } = f.entry;
  assert.equal(M.archiveCategory(state, legacy), 'new');
  assert.deepEqual(M.normalizeArchive([legacy]).archive, [legacy]);
});

test('interrupted restore rolls back either partial key write; concurrent restore consumes history once', async () => {
  const f = fixture(), before = structuredClone(f.values);
  await f.repo.dispatch('archive-restore', { id: f.entry.id, title: 'Restored', categoryId: 'b' });
  const [prepared, committed] = f.snapshots;
  for (const values of [prepared, committed, { ...prepared, [R.KEY]: committed[R.KEY] }, { ...prepared, [R.REMOVED_KEY]: committed[R.REMOVED_KEY] }]) {
    const g = fixture(); Object.assign(g.values, structuredClone(values));
    await R.createRepository(g.storage).dispatch('load');
    assert.deepEqual(g.values[R.KEY], before[R.KEY]); assert.deepEqual(g.values[R.REMOVED_KEY], before[R.REMOVED_KEY]);
  }
  const g = fixture(), results = await Promise.allSettled([1, 2].map(() => g.repo.dispatch('archive-restore', { id: g.entry.id, title: 'Once' })));
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1); assert.equal(g.values[R.KEY].bookmarks.length, 1);
});
