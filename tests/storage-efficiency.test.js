'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const M = require('../model.js');
const { KEY, BACKUP, createRepository } = require('../repository.js');
const P = require('../preferences.js');
const { chat } = require('./chatgpt-fixture.cjs');
function fixture(raw, backup) {
  const values = { [KEY]: structuredClone(raw), ...(backup === undefined ? {} : { [BACKUP]: backup }) };
  const reads = [], writes = [];
  const storage = {
    async get(keys) { reads.push(keys); return structuredClone(Object.fromEntries([keys].flat().filter(k => Object.hasOwn(values, k)).map(k => [k, values[k]]))); },
    async set(data) { writes.push(structuredClone(data)); Object.assign(values, structuredClone(data)); }
  };
  return { values, reads, writes, storage, repo: createRepository(storage) };
}
const state = () => M.createCategory(M.addBookmark(M.emptyState(), { url: chat(1), title: 'Saved' }), { id: 'a', name: 'A' });
const legacy = () => ({ version: 1, projects: state().categories, bookmarks: state().bookmarks });

test('051 repository read-only operations never fetch legacy backup', async t => {
  for (const raw of [state(), legacy()]) {
    const f = fixture(raw, { preserved: true });
    for (const [action, payload] of [['load'], ['export'], ['quick-check', { url: chat(1) }], ['reply-check', { id: raw.bookmarks[0].id }]]) await f.repo.dispatch(action, payload);
    const backupReads = f.reads.filter(keys => [keys].flat().includes(BACKUP)).length;
    t.diagnostic(JSON.stringify({ version: raw.version, backupReads, writes: f.writes.length }));
    assert.equal(backupReads, 0); assert.equal(f.writes.length, 0);
  }
});

test('058 identity no-op skips writing in current and legacy libraries; first change backs up original', async t => {
  const f = fixture(state());
  await f.repo.dispatch('category-reorder', { id: 'a', targetId: 'a', position: 'before' });
  t.diagnostic(JSON.stringify({ currentNoopWrites: f.writes.length }));
  assert.equal(f.writes.length, 0);
  const old = legacy(), g = fixture(old);
  await g.repo.dispatch('category-reorder', { id: 'a', targetId: 'a', position: 'before' });
  assert.equal(g.writes.length, 0); assert.equal(g.values[BACKUP], undefined); assert.equal(g.values[KEY].version, 1);
  assert.equal(g.reads.filter(keys => [keys].flat().includes(BACKUP)).length, 0);
  await g.repo.dispatch('category-create', { name: 'B' });
  assert.deepEqual(g.values[BACKUP], old);
  assert.equal(g.reads.filter(keys => [keys].flat().includes(BACKUP)).length, 1);
});

test('051 backup lookup remains before final reply and Dots authorization', async () => {
  for (const action of ['reply-observe', 'dots-add']) {
    const f = fixture(legacy()); let valid = true;
    const get = f.storage.get;
    f.storage.get = async keys => { const result = await get(keys); if ([keys].flat().includes(BACKUP)) valid = false; return result; };
    const authorize = async () => { if (!valid) throw Error('route changed'); return { url: 'https://chatgpt.com/dots/home', binding: null }; };
    const payload = action === 'reply-observe' ? { id: f.values[KEY].bookmarks[0].id, author: 'assistant', phase: 'complete', messageId: 'a1', userMessageId: 'u1', userMessageIds: ['u1'], observedAt: Date.now(), baseRevision: 0 } : { title: 'Dots' };
    await assert.rejects(f.repo.dispatch(action, payload, authorize, authorize), /route changed/);
    assert.equal(f.writes.length, 0);
  }
});

test('051 migration preserves existing backup and damaged storage remains read-only', async () => {
  const backup = { original: true }, f = fixture(legacy(), backup);
  await f.repo.dispatch('category-create', { name: 'B' });
  assert.deepEqual(f.values[BACKUP], backup); assert.deepEqual(Object.keys(f.writes[0]), [KEY]);
  const raw = legacy(); raw.bookmarks.push({ url: 'invalid' });
  const g = fixture(raw);
  await assert.rejects(g.repo.dispatch('category-reorder', { id: 'a', targetId: 'a', position: 'before' }));
  assert.equal(g.writes.length, 0); assert.deepEqual((await g.repo.dispatch('export')).backup, raw);
});

test('051 preference equal saves deduplicate within queue and see external changes', async t => {
  for (const [key, create, value, other] of [[P.KEY, P.createSelectionStore, 'all', 'unfiled'], [P.AUTO_GROUP_KEY, P.createAutoGroupStore, true, false]]) {
    const f = fixture(state()), store = create(f.storage);
    await Promise.all([store.save(value), store.save(value)]);
    t.diagnostic(JSON.stringify({ key, identicalSaves: 2, writes: f.writes.length }));
    assert.equal(f.writes.length, 1);
    f.values[key] = other; await store.save(value);
    assert.equal(f.writes.length, 2); assert.equal(f.values[key], value);
    const get = f.storage.get; f.storage.get = async () => { throw Error('read failed'); };
    await assert.rejects(store.save(other), /read failed/); assert.equal(f.writes.length, 2);
    f.storage.get = get; await store.save(other); assert.equal(await store.load(), other);
  }
});
