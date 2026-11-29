'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const M = require('../model.js');
const { KEY, REMOVED_KEY, PENDING_KEY, createRepository } = require('../repository.js');
const RECOVERY_KEY = 'sessionBookmarksRecoveryBackup';
const chat = n => `https://chatgpt.com/c/${String(n).padStart(8, '0')}-abcd-4000-8000-123456789abc`;
const initial = () => M.addBookmark(M.createCategory(M.emptyState(), { id: 'a', name: 'Original category' }),
  { title: 'Original title', url: chat(1), categoryId: 'a' }, 123);
const history = n => Array.from({ length: n }, (_, i) => ({ id: `archive:${String(i).padStart(8, '0')}-abcd-4000-8000-123456789abc`,
  title: `Removed ${i}`, url: chat(i), categoryName: 'Snapshot', removedAt: i }));
function fixture(values = { [KEY]: initial() }) {
  values = structuredClone(values);
  const reads = [], writes = [], snapshots = [];
  const storage = {
    async get(keys) { reads.push(keys); return structuredClone(Object.fromEntries([keys].flat().filter(k => Object.hasOwn(values, k)).map(k => [k, values[k]]))); },
    async set(data) { writes.push(structuredClone(data)); Object.assign(values, structuredClone(data)); snapshots.push(structuredClone(values)); }
  };
  return { values, storage, reads, writes, snapshots, repo: createRepository(storage) };
}

test('damaged archive exports preserve both raw stores; repaired replacement retains valid history and a durable original', async () => {
  for (const bad of [{ damaged: 'recover me' }, 'recover me', null, [history(1)[0], { title: 'broken row' }]]) {
    for (const inline of [false, true]) {
      const raw = inline ? { ...initial(), archive: bad } : initial();
      const removed = { version: 1, archive: inline ? history(2) : bad };
      const f = fixture({ [KEY]: raw, [REMOVED_KEY]: removed });
      const exported = (await f.repo.dispatch('export')).backup;
      if (!Array.isArray(bad)) assert.deepEqual(exported.recovery, { [KEY]: raw, [REMOVED_KEY]: removed });
      else assert.ok(exported.archive.some(row => row.title === 'broken row'));
      assert.equal(f.writes.length, 0);
      const repaired = { ...initial(), archive: history(3) };
      await f.repo.dispatch('restore', repaired);
      assert.deepEqual((await f.repo.dispatch('archive-load')).archive, history(3));
      assert.deepEqual(f.values[RECOVERY_KEY], [{ [KEY]: raw, [REMOVED_KEY]: removed }]);
      assert.deepEqual(f.values[KEY].bookmarks, initial().bookmarks);
      await f.repo.dispatch('restore', { ...initial(), archive: [] });
      assert.deepEqual((await f.repo.dispatch('archive-load')).archive, history(3));
      assert.equal(f.values[RECOVERY_KEY].length, 1);
    }
  }
  const f = fixture({ [KEY]: { ...initial(), archive: history(1) }, [REMOVED_KEY]: { version: 1, archive: history(2) } });
  assert.deepEqual((await f.repo.dispatch('export')).backup, { ...initial(), archive: history(2) });
});

test('damaged archive replacement refuses failed backup and rolls back either partial store after interruption', async () => {
  const raw = initial(), removed = { version: 1, archive: [{ title: 'broken' }] };
  const source = { [KEY]: raw, [REMOVED_KEY]: removed }, repaired = { ...initial(), archive: history(1) };
  const f = fixture(source), set = f.storage.set;
  f.storage.set = async value => { if (value[RECOVERY_KEY]) throw Error('quota'); return set(value); };
  await assert.rejects(f.repo.dispatch('restore', repaired), /quota/);
  assert.deepEqual(f.values, source);
  const g = fixture(source);await g.repo.dispatch('restore', repaired);
  const prepared = g.snapshots.find(s => s[PENDING_KEY] && !s[KEY].archiveRevision);
  const committed = g.snapshots.find(s => s[PENDING_KEY] && s[KEY].archiveRevision);
  for (const value of [committed, { ...prepared, [KEY]: committed[KEY] }, { ...prepared, [REMOVED_KEY]: committed[REMOVED_KEY] }]) {
    const h = fixture(value);await h.repo.dispatch('load');
    assert.deepEqual(h.values[KEY], raw);assert.deepEqual(h.values[REMOVED_KEY], removed);
    assert.deepEqual(h.values[RECOVERY_KEY], [source]);assert.equal(h.values[PENDING_KEY], null);
  }
});

test('064 independent archive migration preserves exact active data and merges the developed 062 schema', async () => {
  for (const version of [undefined, 0, 1, 2]) {
    const original = initial();
    const raw = version === 2 ? original : { version, projects: original.categories, bookmarks: original.bookmarks };
    raw.archive = history(2); raw.archiveRevision = '062';
    const f = fixture({ [KEY]: raw, [REMOVED_KEY]: { version: 1, archiveRevision: 'separate', archive: history(3) } });
    const loaded = await f.repo.dispatch('load');
    assert.equal(loaded.state.archive, undefined);
    const { archive, archiveRevision, ...preserved } = f.values[KEY];
    const { archive: oldArchive, archiveRevision: oldRevision, ...before } = raw;
    assert.deepEqual(preserved, before);
    assert.deepEqual(f.values[REMOVED_KEY].archive, history(3));
    const archiveBytes = JSON.stringify(f.values[REMOVED_KEY]);
    f.reads.length = 0;
    await f.repo.dispatch('category-rename', { id: 'a', name: 'New category' });
    assert.equal(f.reads.flat().includes(REMOVED_KEY), false);
    assert.equal(JSON.stringify(f.values[REMOVED_KEY]), archiveBytes);
    assert.equal(f.values[REMOVED_KEY].archive[0].categoryName, 'Snapshot');
  }
});

test('064 recovery handles termination at every awaited write and either individual key being committed', async () => {
  const original = initial(), f = fixture();
  await f.repo.dispatch('remove', { id: original.bookmarks[0].id });
  assert.equal(f.snapshots.length, 3);
  const prepared = f.snapshots[0], committed = f.snapshots[1];
  const interrupted = [prepared, committed,
    { ...prepared, [KEY]: committed[KEY] }, { ...prepared, [REMOVED_KEY]: committed[REMOVED_KEY] }];
  for (const snapshot of interrupted) {
    const g = fixture(snapshot);
    await g.repo.dispatch('load');
    assert.deepEqual(g.values[KEY], original);
    assert.equal((await g.repo.dispatch('archive-load')).archive.length, 0);
    assert.equal(g.values[PENDING_KEY], null);
    await g.repo.dispatch('remove', { id: original.bookmarks[0].id });
    assert.equal((await g.repo.dispatch('archive-load')).archive.length, 1);
  }
  const done = fixture(f.snapshots[2]); await done.repo.dispatch('load');
  assert.equal(done.values[KEY].bookmarks.length, 0);
  assert.equal((await done.repo.dispatch('archive-load')).archive.length, 1);
});

test('064 failures before or after each write restore original active data; permanent failure retains recovery evidence', async () => {
  for (const stage of [1, 2, 3]) for (const after of [false, true]) {
    const f = fixture(), original = structuredClone(f.values[KEY]);
    const set = f.storage.set; let writes = 0;
    f.storage.set = async data => {
      writes++;
      if (writes === stage && !after) throw Error('disconnected');
      await set(data);
      if (writes === stage && after) throw Error('disconnected');
    };
    await assert.rejects(f.repo.dispatch('remove', { id: original.bookmarks[0].id }), /disconnected/);
    assert.deepEqual(f.values[KEY], original);
    assert.equal((await f.repo.dispatch('archive-load')).archive.length, 0);
  }
  const f = fixture(), set = f.storage.set; let writes = 0;
  f.storage.set = async data => {
    if (++writes >= 2) throw Error('storage offline');
    return set(data);
  };
  await assert.rejects(f.repo.dispatch('remove', { id: initial().bookmarks[0].id }));
  assert.deepEqual(f.values[KEY], initial());
  assert.deepEqual(f.values[PENDING_KEY].before, initial());
  f.storage.set = set;
  await createRepository(f.storage).dispatch('load');
  assert.deepEqual(f.values[KEY], initial()); assert.equal(f.values[PENDING_KEY], null);
});

test('064 partial rollback is repeatable and recovery preserves a newer rebookmark with the same active identity', async () => {
  const f = fixture(); await f.repo.dispatch('remove', { id: initial().bookmarks[0].id });
  const snapshot = f.snapshots[1], g = fixture(snapshot);
  const set = g.storage.set;
  g.storage.set = async data => {
    if (Object.hasOwn(data, KEY)) Object.assign(g.values, { [KEY]: structuredClone(data[KEY]) });
    throw Error('interrupted recovery');
  };
  await assert.rejects(g.repo.dispatch('load'));
  g.storage.set = set;
  await createRepository(g.storage).dispatch('load');
  assert.deepEqual(g.values[KEY], initial());
  assert.equal((await g.repo.dispatch('archive-load')).archive.length, 0);
  const newer = M.addBookmark(snapshot[KEY], { url: chat(1), title: 'Latest active', categoryId: 'a' }, 456);
  const h = fixture({ ...snapshot, [KEY]: newer });
  await h.repo.dispatch('load');
  assert.deepEqual(h.values[KEY], newer);
  assert.equal((await h.repo.dispatch('archive-load')).archive.length, 1);
});

test('064 migration failures and archive conflicts retain both original stores and an exportable original', async () => {
  const raw = { ...initial(), archive: history(2) };
  const f = fixture({ [KEY]: raw });
  const set = f.storage.set;
  f.storage.set = async data => { if (data[KEY]) throw Error('quota'); return set(data); };
  await assert.rejects(f.repo.dispatch('load'), /quota/);
  assert.deepEqual(f.values[KEY], raw);
  assert.deepEqual((await f.repo.dispatch('export')).backup, raw);
  const conflicting = history(2); conflicting[0].title = 'Conflicting';
  const g = fixture({ [KEY]: raw, [REMOVED_KEY]: { version: 1, archive: conflicting } });
  await assert.rejects(g.repo.dispatch('load'), /冲突/);
  assert.equal(g.writes.length, 0);
  assert.equal((await g.repo.dispatch('export')).backup.archive.length, 3);
});

test('064 sixty actual reply commits with 10000 removed records never read, serialize or write archive data', async t => {
  const f = fixture({ [KEY]: initial(), [REMOVED_KEY]: { version: 1, archiveRevision: 'large', archive: history(10000) } });
  const before = JSON.stringify(f.values[REMOVED_KEY]);
  const id = initial().bookmarks[0].id;
  for (let i = 0; i < 60; i++) {
    await f.repo.dispatch('load', { activeOnly: true });
    const check = await f.repo.dispatch('reply-check', { id });
    const result = await f.repo.dispatch('reply-observe', { id, author: 'assistant', phase: i % 2 ? 'complete' : 'generating',
      messageId: 'answer', userMessageId: 'user', userMessageIds: ['user'], baseRevision: check.revision, observedAt: i + 1, prior: check.current });
    assert.equal(result.accepted, true);
  }
  assert.equal(f.reads.flat().includes(REMOVED_KEY), false);
  assert.equal(f.writes.length, 60);
  assert.ok(f.writes.every(values => Object.keys(values).join() === KEY && !Object.hasOwn(values[KEY], 'archive')));
  assert.equal(JSON.stringify(f.values[REMOVED_KEY]), before);
  const bytes = Buffer.byteLength(JSON.stringify(f.writes));
  t.diagnostic(JSON.stringify({ commits: 60, archiveRecords: 10000, archiveReads: 0, archiveWrites: 0, writtenBytes: bytes }));
  assert.ok(bytes < 100000);
});
