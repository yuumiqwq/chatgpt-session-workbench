'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { KEY, createSelectionStore } = require('../preferences.js');
const { createRepository } = require('../repository.js');
function fixture(initial = {}) {
  const values = structuredClone(initial);
  const writes = [];
  const storage = { async get() { return structuredClone(values); }, async set(value) { writes.push(structuredClone(value)); Object.assign(values, structuredClone(value)); } };
  return { values, writes, storage, store: createSelectionStore(storage) };
}
test('恢复类别、全部及未分类，仅写独立键并跨实例保留', async () => {
  const raw = { version:1, projects:[], bookmarks:[] };
  const f = fixture({ sessionBookmarks:raw, sessionBookmarksLegacyBackup:raw });
  for (const selected of ['category-1','all','unfiled']) {
    await f.store.save(selected);
    assert.equal(await createSelectionStore(f.storage).load(), selected);
    assert.deepEqual(f.writes.at(-1), { [KEY]:selected });
    assert.deepEqual(f.values.sessionBookmarks, raw);
    assert.deepEqual(f.values.sessionBookmarksLegacyBackup, raw);
  }
});
test('无效或缺失选择按全部读取，加载零写入', async () => {
  for (const selected of [undefined,null,{},'', 'a'.repeat(81),'https://chatgpt.com/']) {
    const f=fixture({[KEY]:selected});
    assert.equal(await f.store.load(), 'all');
    assert.equal(f.writes.length,0);
  }
});
test('快速连续选择串行写入，延迟的较旧写入不会覆盖最新选择', async () => {
  const f=fixture(); const original=f.storage.set; let release, entered;
  const started = new Promise(resolve => { entered = resolve; });
  f.storage.set=async value=>{if(value[KEY]==='old')await new Promise(r=>{release=r;entered();});await original(value);};
  const a=f.store.save('old'); const b=f.store.save('new');
  await started; assert.equal(f.writes.length,0);
  release(); await Promise.all([a,b]);
  assert.deepEqual(f.writes,[{[KEY]:'old'},{[KEY]:'new'}]);
  assert.equal(await f.store.load(),'new');
});
test('选择写入错误返回给界面，后续保存可恢复', async () => {
  const f=fixture(); const original=f.storage.set;
  f.storage.set=async()=>{throw Error('QUOTA');};
  await assert.rejects(f.store.save('unfiled'),/QUOTA/);
  f.storage.set=original; await f.store.save('all');
  assert.equal(await f.store.load(),'all');
});
test('旧数据首次迁移及恢复只更新主数据，独立筛选键和旧备份保持', async () => {
  const raw={version:1,projects:[{id:'work',name:'工作'}],bookmarks:[]};
  const f=fixture({sessionBookmarks:raw,[KEY]:'work'}); const repo=createRepository(f.storage);
  await repo.dispatch('category-create',{name:'新类别'});
  await repo.dispatch('restore',{version:2,categories:[],projects:[],bookmarks:[]});
  assert.equal(f.values[KEY],'work'); assert.deepEqual(f.values.sessionBookmarksLegacyBackup,raw);
  assert.ok(f.writes.every(w=>!Object.hasOwn(w,KEY)));
});
