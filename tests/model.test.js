'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const M = require('../model.js');
const { KEY, BACKUP, createRepository } = require('../repository.js');
const A = '12345678-abcd-4000-8000-123456789abc';
const B = '87654321-abcd-4000-8000-123456789abc';
const chat = `https://chatgpt.com/c/${A}`;
const codex = `codex://threads/${B}`;
const add = (state, url = chat, categoryId = null, now = 10) => M.addBookmark(state, { url, title: '测试收藏', categoryId }, now);

test('ChatGPT 普通和 GPT 内会话链接规范化，删除跟踪参数', () => {
  assert.equal(M.normalizeURL(` ${chat.toUpperCase().replace('/C/', '/c/')}?utm_source=x#y `).id, `chatgpt:${A}`);
  assert.equal(M.normalizeURL(`${chat}/?q=1`).url, chat);
  const g = `https://chatgpt.com/g/g-abc-test/c/${A}`;
  assert.equal(M.normalizeURL(g).url, g);
  assert.equal(M.normalizeURL(g).id, M.normalizeURL(chat).id);
});

test('拒绝伪造域名、非会话页、危险协议、路径绕过和畸形链接', () => {
  for (const url of [
    'javascript:alert(1)', 'data:text/html,test', `http://chatgpt.com/c/${A}`,
    `https://chatgpt.com.evil.test/c/${A}`, `https://evil.test@chatgpt.com/c/${A}`,
    `https://chatgpt.com:443/c/${A}`, 'https://chatgpt.com/', `https://chatgpt.com/share/${A}`,
    `https://chatgpt.com/x/../c/${A}`, `https://chatgpt.com/c/%31${A.slice(1)}`,
    `https://chatgpt.com\\c\\${A}`, `https://chatgpt.com/c/${A}\n?q=1`,
    `https://chatgpt.com/c/${A}/more`, 'https://chatgpt.com/c/not-a-uuid',
    `https://chatgpt.com/g/a/b/c/${A}`, `https://chatgpt.com/C/${A}`, null, {}, 'x'.repeat(2049)
  ]) assert.throws(() => M.normalizeURL(url), undefined, String(url));
});

test('Codex URI 校验与 UUID 大小写归一化', () => {
  assert.equal(M.normalizeURL(codex.toUpperCase()).url, codex);
  for (const uri of [`${codex}/`, `${codex}?x=1`, `${codex}#a`, 'codex://threads/no', `codex://other/${B}`, `codex://user@threads/${B}`, `codex://threads:80/${B}`, 'file:///test']) {
    assert.throws(() => M.normalizeURL(uri));
  }
});

test('按会话 ID 去重，重复收藏更新名称和类别但保留首次收藏时间', () => {
  let state = M.createCategory(M.emptyState(), { id: 'p', name: '类别' });
  state = add(state);
  state = M.addBookmark(state, { url: `https://chatgpt.com/g/g-test/c/${A}`, title: '新名称', categoryId: 'p' }, 20);
  assert.equal(state.bookmarks.length, 1);
  assert.equal(state.bookmarks[0].createdAt, 10);
  assert.equal(state.bookmarks[0].title, '新名称');
  assert.equal(state.bookmarks[0].categoryId, 'p');
  assert.equal(state.bookmarks[0].updatedAt, 20);
});

test('删除类别时收藏完整迁移到未分类', () => {
  let state = M.createCategory(M.emptyState(), { id: 'p', name: '类别' });
  state = add(state, chat, 'p');
  const before = state;
  state = M.deleteCategory(state, 'p');
  assert.equal(state.categories.length, 0);
  assert.deepEqual(state.bookmarks[0], { ...before.bookmarks[0], categoryId: null });
  assert.equal(before.bookmarks[0].categoryId, 'p');
});

test('拒绝保留类别 ID，过期表单引用已删除类别时不丢失收藏', () => {
  for (const id of ['all', 'unfiled']) assert.throws(() => M.createCategory(M.emptyState(), { id, name: '类别' }));
  const state = add(M.emptyState());
  assert.throws(() => M.updateBookmark(state, { id: state.bookmarks[0].id, title: '新名称', categoryId: 'deleted' }));
  assert.equal(state.bookmarks[0].title, '测试收藏');
});

test('旧状态迁移、丢失类别归入未分类、重复记录选取较新版本', () => {
  const raw = { projects: [], bookmarks: [
    { url: chat, title: '旧', projectId: 'missing' },
    { url: chat, title: '新', createdAt: 2, updatedAt: 3 }
  ] };
  const result = M.normalizeState(raw, { strict: true });
  assert.equal(result.migrated, true);
  assert.equal(result.state.version, 2);
  assert.equal(result.state.bookmarks.length, 1);
  assert.equal(result.state.bookmarks[0].title, '新');
  assert.equal(result.state.bookmarks[0].categoryId, null);
});

test('导入严格校验，拒绝未知版本、错误结构、非法标题和时间', () => {
  const valid = add(M.emptyState());
  for (const raw of [null, [], {}, { ...valid, version: 99 }, { ...valid, categories: {} },
    { ...valid, bookmarks: [{ ...valid.bookmarks[0], title: '' }] },
    { ...valid, bookmarks: [{ ...valid.bookmarks[0], title: 'a\u0000b' }] },
    { ...valid, bookmarks: [{ ...valid.bookmarks[0], createdAt: -1 }] },
    { ...valid, bookmarks: [{ ...valid.bookmarks[0], kind: 'codex' }] },
    { ...valid, categories: [{ id: 'x', name: '甲' }, { id: 'x', name: '乙' }] }
  ]) assert.throws(() => M.normalizeState(raw, { strict: true }));
  assert.equal(M.normalizeState({ ...valid, bookmarks: [...valid.bookmarks, { url: 'javascript:x' }] }).rejected, 1);
});

test('导入类别 ID 冲突安全改名，同名类别合并，重复导入幂等', () => {
  const existing = add(M.createCategory(M.emptyState(), { id: 'p', name: '原类别' }), chat, 'p');
  let incoming = add(M.createCategory(M.emptyState(), { id: 'p', name: '另一个类别' }), codex, 'p');
  incoming = add(incoming, chat, 'p', 100);
  const result = M.mergeImport(existing, incoming);
  assert.equal(result.categories.length, 2);
  assert.equal(result.bookmarks.length, 2);
  assert.equal(result.bookmarks.find(b => b.kind === 'chatgpt').categoryId, 'p');
  assert.notEqual(result.bookmarks.find(b => b.kind === 'codex').categoryId, 'p');
  assert.deepEqual(M.mergeImport(result, incoming), result);
});

test('收藏按最近收藏排序，类别保留数组顺序，搜索仅匹配标题', () => {
  let state = M.createCategory(M.emptyState(), { id: 'p', name: 'A' });
  state = M.createCategory(state, { id: 'q', name: 'B' });
  state = add(state, chat, 'p', 10); state = add(state, codex, 'q', 20);
  assert.equal(M.sortedBookmarks(state)[0].kind, 'codex');
  assert.equal(M.sortedCategories(state)[0].id, 'p');
  assert.equal(M.sortedBookmarks(state, 'p', '测试').length, 1);
  assert.equal(M.sortedBookmarks(state, 'all', 'chatgpt.com').length, 0);
});

test('类别重排支持首尾和键盘方向，新版 roundtrip 与旧数据迁移保留顺序', () => {
  let state = M.emptyState();
  for (const id of ['z', 'a', 'm']) state = M.createCategory(state, { id, name: id });
  state = add(state, chat, 'z');
  const original = structuredClone(state);
  state = M.reorderCategory(state, { id: 'm', targetId: 'z', position: 'before' });
  assert.deepEqual(state.categories.map(p => p.id), ['m', 'z', 'a']);
  state = M.reorderCategory(state, { id: 'm', targetId: 'a', position: 'after' });
  assert.deepEqual(state.categories.map(p => p.id), ['z', 'a', 'm']);
  state = M.reorderCategory(state, { id: 'a', direction: 'up' });
  assert.deepEqual(state.categories.map(p => p.id), ['a', 'z', 'm']);
  assert.deepEqual(M.reorderCategory(state, { id: 'a', direction: 'up' }), state);
  assert.deepEqual(M.reorderCategory(state, { id: 'm', direction: 'down' }), state);
  assert.deepEqual(M.reorderCategory(state, { id: 'a', targetId: 'a', position: 'before' }), state);
  for (const input of [{ id: 'gone', direction: 'up' }, { id: 'a', targetId: 'gone', position: 'after' }, { id: 'a', targetId: 'z', position: 'bad' }]) assert.throws(() => M.reorderCategory(state, input));
  assert.deepEqual(M.normalizeState(JSON.parse(JSON.stringify(state)), { strict: true }).state, state);
  for (const version of [undefined, 0, 1]) {
    const legacy = { version, projects: state.categories, bookmarks: state.bookmarks.map(b => ({ ...b, projectId: b.categoryId })) };
    assert.deepEqual(M.normalizeState(legacy, { strict: true }).state, state);
  }
  assert.deepEqual(original.categories.map(p => p.id), ['z', 'a', 'm']);
  assert.deepEqual(state.bookmarks, original.bookmarks);
});

test('类别重排与收藏移动串行持久化，移动保留并发更新后的名称和链接', async () => {
  let original = M.emptyState();
  for (const id of ['a', 'b', 'c']) original = M.createCategory(original, { id, name: id });
  original = add(original, chat, 'a');
  const storage = fakeStorage(original); const repo = createRepository(storage);
  const id = original.bookmarks[0].id;
  await Promise.all([
    repo.dispatch('edit', { id, title: '并发更新的标题', categoryId: 'a' }),
    repo.dispatch('move', { id, categoryId: 'b' }),
    repo.dispatch('category-reorder', { id: 'c', targetId: 'a', position: 'before' }),
    repo.dispatch('category-reorder', { id: 'a', direction: 'down' })
  ]);
  const reloaded = (await createRepository(storage).dispatch('load')).state;
  assert.deepEqual(reloaded.categories.map(p => p.id), ['c', 'b', 'a']);
  assert.equal(reloaded.bookmarks[0].title, '并发更新的标题');
  assert.equal(reloaded.bookmarks[0].url, chat);
  assert.equal(reloaded.bookmarks[0].createdAt, 10);
  assert.equal(reloaded.bookmarks[0].categoryId, 'b');
  await repo.dispatch('move', { id, categoryId: null });
  assert.equal(storage.read().bookmarks[0].categoryId, null);
  const before = structuredClone(storage.read());
  await assert.rejects(repo.dispatch('move', { id, categoryId: 'gone' }));
  await assert.rejects(repo.dispatch('move', { id: 'gone', categoryId: 'b' }));
  assert.deepEqual(storage.read(), before);
  assert.deepEqual((await repo.dispatch('export')).backup, before);
  assert.deepEqual((await repo.dispatch('restore', before)).state, before);
  const created = await repo.dispatch('category-create', { name: '新类别' });
  assert.equal(created.state.categories.at(-1).id, created.categoryId);
});

test('仅保留定义的元数据字段；HTML 标题保持为文本', () => {
  const state = add(M.emptyState());
  state.bookmarks[0].title = '<img src=x onerror=alert(1)>';
  state.bookmarks[0].body = '不应保留的正文';
  state.secret = '不应保留';
  const result = M.normalizeState(state, { strict: true }).state;
  assert.equal(result.bookmarks[0].title, '<img src=x onerror=alert(1)>');
  assert.equal(result.bookmarks[0].body, undefined);
  assert.equal(result.secret, undefined);
});

function fakeStorage(raw) {
  const saved = raw === undefined ? {} : { [KEY]: structuredClone(raw) };
  return {
    async get() { await new Promise(resolve => setTimeout(resolve, 1)); return structuredClone(saved); },
    async set(value) { Object.assign(saved, structuredClone(value)); },
    read: () => saved[KEY],
    backup: () => saved[BACKUP]
  };
}

test('后台串行队列保留并发写入，失败操作不阻塞后续操作', async () => {
  const storage = fakeStorage(); const repo = createRepository(storage);
  await Promise.all([
    repo.dispatch('add', { url: chat, title: 'A' }),
    repo.dispatch('add', { url: codex, title: 'B' })
  ]);
  assert.equal(storage.read().bookmarks.length, 2);
  await assert.rejects(repo.dispatch('add', { url: 'javascript:x', title: 'C' }));
  await repo.dispatch('category-create', { name: '类别' });
  assert.equal(storage.read().categories.length, 1);
});

test('导入含非法记录时不发生部分写入', async () => {
  const original = add(M.emptyState()); const storage = fakeStorage(original); const repo = createRepository(storage);
  const incoming = add(M.emptyState(), codex); incoming.bookmarks.push({ url: 'javascript:x' });
  await assert.rejects(repo.dispatch('import', incoming));
  assert.deepEqual(storage.read(), original);
});

test('旧数据损坏时保留原始导出、阻止覆盖；合法备份可显式恢复', async () => {
  const original = { version: 1, projects: [], bookmarks: [{ url: 'bad' }] };
  const storage = fakeStorage(original); const repo = createRepository(storage);
  assert.equal((await repo.dispatch('load')).rejected, 1);
  await assert.rejects(repo.dispatch('category-create', { name: '类别' }));
  assert.deepEqual((await repo.dispatch('export')).backup, original);
  await repo.dispatch('restore', add(M.emptyState()));
  assert.equal(storage.read().bookmarks.length, 1);
  assert.equal((await repo.dispatch('load')).rejected, 0);
});

test('存储失败向界面返回错误，后续重试成功', async () => {
  const storage = fakeStorage(); const save = storage.set; let fail = true;
  storage.set = async value => { if (fail) throw new Error('QUOTA'); await save(value); };
  const repo = createRepository(storage);
  await assert.rejects(repo.dispatch('add', { url: chat, title: 'A' }), /QUOTA/);
  assert.equal(storage.read(), undefined);
  fail = false;
  await repo.dispatch('add', { url: chat, title: 'A' });
  assert.equal(storage.read().bookmarks.length, 1);
});


test('旧版只读加载与导出；首次保存一次写入新版和原始备份，备份不覆盖', async () => {
  const legacy = { version: 1, projects: [{ id: 'work', name: '工作流优化' }], bookmarks: [{ ...add(M.emptyState()).bookmarks[0], projectId: 'work' }] };
  delete legacy.bookmarks[0].categoryId;
  const storage = fakeStorage(legacy); let writes = 0; const set = storage.set;
  storage.set = async value => { writes++; await set(value); };
  const repo = createRepository(storage);
  const result = await repo.dispatch('load');
  assert.equal(result.migrated, true); assert.equal(writes, 0);
  assert.deepEqual(storage.read(), legacy);
  assert.deepEqual(result.state.categories, legacy.projects);
  assert.deepEqual(result.state.projects, []);
  assert.deepEqual(result.state.bookmarks, [{ ...legacy.bookmarks[0], categoryId: 'work', projectId: null }]);
  await repo.dispatch('load'); assert.equal(writes, 0);
  assert.deepEqual((await repo.dispatch('export')).backup, legacy);
  const batches = []; storage.set = async value => { batches.push(structuredClone(value)); await set(value); };
  await repo.dispatch('category-create', { name: '新类别' });
  assert.equal(batches.length, 1);
  assert.deepEqual(Object.keys(batches[0]).sort(), [KEY, BACKUP].sort());
  assert.deepEqual(storage.backup(), legacy);
  await repo.dispatch('add', { url: codex, title: '新收藏' });
  assert.deepEqual(Object.keys(batches[1]), [KEY]);
  await storage.set({ [KEY]: { ...legacy, projects: [] } });
  await repo.dispatch('restore', result.state);
  assert.deepEqual(storage.backup(), legacy);
  const failed = fakeStorage(legacy); failed.set = async () => { throw Error('QUOTA'); };
  assert.equal((await createRepository(failed).dispatch('load')).state.bookmarks.length, 1);
  await assert.rejects(createRepository(failed).dispatch('add', { url: codex, title: '新收藏' }), /QUOTA/);
  assert.equal(failed.backup(), undefined);
  assert.deepEqual((await createRepository(failed).dispatch('export')).backup, legacy);
});

test('合成旧版快照：10 条收藏、5 个类别，读取零写入，首次保存保留原文备份', async () => {
  const raw = { version: 1, projects: Array.from({ length: 5 }, (_, i) => ({ id: `p${i}`, name: `类别${i}` })),
    bookmarks: Array.from({ length: 10 }, (_, i) => ({ url: `https://chatgpt.com/c/${String(i).padStart(8, '0')}-abcd-4000-8000-123456789abc`, title: `会话${i}`, projectId: `p${i % 5}`, createdAt: i, updatedAt: i })) };
  const source = structuredClone(raw);
  const parsed = M.normalizeState(raw, { strict: true });
  assert.equal(parsed.state.bookmarks.length, 10); assert.equal(parsed.state.categories.length, 5);
  assert.equal(parsed.state.projects.length, 0); assert.equal(parsed.rejected, 0);
  assert.equal(M.sortedBookmarks(parsed.state, 'unfiled').length, 0);
  assert.throws(() => M.sortedCategories(raw), TypeError);
  const storage = fakeStorage(raw); const batches = []; const set = storage.set;
  storage.set = async values => { batches.push(structuredClone(values)); await set(values); };
  const repo = createRepository(storage);
  assert.deepEqual((await repo.dispatch('load')).state, parsed.state);
  assert.deepEqual((await repo.dispatch('export')).backup, raw);
  assert.equal(batches.length, 0);
  await Promise.all([repo.dispatch('category-create', { name: '测试新增甲' }), repo.dispatch('category-create', { name: '测试新增乙' })]);
  assert.equal(batches.length, 2); assert.deepEqual(batches[0][BACKUP], raw);
  assert.equal(Object.hasOwn(batches[1], BACKUP), false);
  assert.deepEqual(storage.read().bookmarks, parsed.state.bookmarks);
  assert.deepEqual(raw, source);
});

function projectFixture() {
  let state = M.emptyState();
  for (const id of ['a', 'b']) state = M.createCategory(state, { id, name: id });
  state = add(state, chat, 'a'); state = add(state, codex, 'a');
  state = add(state, 'codex://threads/aaaaaaaa-abcd-4000-8000-123456789abc', 'b');
  return state;
}

test('侧栏 capture 与快捷新增串行去重，过时表单不覆盖已有分组和标题', async () => {
  const original = projectFixture(); const [third, second, first] = original.bookmarks;
  const state = M.createProject(original, { id: 'p', name: '保留项目', sourceId: first.id, targetId: second.id });
  const storage = fakeStorage(state); let writes = 0; const set = storage.set;
  storage.set = async value => { writes++; await set(value); };
  const repo = createRepository(storage);
  await repo.dispatch('capture', { url: first.url, title: '覆盖名称', categoryId: 'deleted' });
  assert.equal(writes, 0); assert.deepEqual(storage.read(), state);
  const url = 'https://chatgpt.com/c/cccccccc-abcd-4000-8000-123456789abc';
  await Promise.all([repo.dispatch('capture', { url, title: '先保存', categoryId: 'b' }), repo.dispatch('quick-add', { url, title: '后保存', categoryId: 'a' })]);
  assert.equal(writes, 1); assert.equal(storage.read().bookmarks[0].title, '先保存');
  assert.equal(storage.read().bookmarks[0].categoryId, 'b'); assert.equal(storage.read().bookmarks[0].projectId, null);
});

for (const action of ['detach', 'remove', 'move-same', 'move-other', 'edit-category', 'edit-detach', 'add-category', 'create', 'join']) {
  test(`两成员项目经 ${action} 后解散，保留成员的其他字段不变且输入不变`, () => {
    let state = projectFixture();
    state = add(state, 'codex://threads/bbbbbbbb-abcd-4000-8000-123456789abc', 'b');
    const [fourth, third, second, first] = state.bookmarks;
    state = M.createProject(state, { id: 'p', name: '原项目', sourceId: first.id, targetId: second.id }, 30);
    if (action === 'join') state = M.createProject(state, { id: 'q', name: '目标', sourceId: third.id, targetId: fourth.id }, 30);
    const before = structuredClone(state);
    const run = {
      detach: () => M.detachBookmark(state, first.id),
      remove: () => M.removeBookmark(state, first.id),
      'move-same': () => M.moveBookmark(state, { id: first.id, categoryId: 'a' }),
      'move-other': () => M.moveBookmark(state, { id: first.id, categoryId: 'b' }),
      'edit-category': () => M.updateBookmark(state, { id: first.id, title: first.title, categoryId: 'b' }),
      'edit-detach': () => M.updateBookmark(state, { id: first.id, title: first.title, categoryId: 'a', projectId: null }),
      'add-category': () => M.addBookmark(state, { url: first.url, title: first.title, categoryId: 'b' }),
      create: () => M.createProject(state, { id: 'q', name: '新项目', sourceId: first.id, targetId: third.id }),
      join: () => M.joinProject(state, { id: first.id, projectId: 'q' })
    };
    const result = run[action]();
    assert.equal(result.projects.some(p => p.id === 'p'), false);
    assert.deepEqual(result.bookmarks.find(b => b.id === second.id), { ...before.bookmarks.find(b => b.id === second.id), projectId: null });
    assert.equal(result.bookmarks.length, action === 'remove' ? 3 : 4);
    assert.deepEqual(state, before);
    assert.deepEqual(M.normalizeState(result, { strict: true }).state, result);
  });
}

test('三成员项目移出或删除一个后保留边框及其余两个成员', () => {
  let state = projectFixture(); const [third, second, first] = state.bookmarks;
  state = M.moveBookmark(state, { id: third.id, categoryId: 'a' });
  state = M.createProject(state, { id: 'p', name: '项目', sourceId: first.id, targetId: second.id });
  state = M.joinProject(state, { id: third.id, projectId: 'p' });
  for (const result of [M.detachBookmark(state, first.id), M.removeBookmark(state, first.id)]) {
    assert.deepEqual(result.projects, state.projects);
    assert.deepEqual(result.bookmarks.filter(b => b.projectId), state.bookmarks.filter(b => b.id !== first.id));
  }
});

test('规范化旧 v2 单成员及空项目仅清除关联，不丢失收藏或修改输入', () => {
  const raw = projectFixture();
  raw.projects = [{ id: 'p', name: '单成员', categoryId: 'a' }, { id: 'q', name: '空项目', categoryId: 'b' }];
  raw.bookmarks[1].projectId = 'p'; const original = structuredClone(raw);
  const result = M.normalizeState(raw, { strict: true });
  assert.equal(result.rejected, 0); assert.deepEqual(result.state.projects, []);
  assert.deepEqual(result.state.bookmarks, original.bookmarks.map(b => ({ ...b, projectId: null })));
  assert.deepEqual(raw, original);
});

test('合并导入去重后仅剩一名新成员时解散导入项目，已有收藏逐字段保留', () => {
  const initial = projectFixture(); const [third, second, first] = initial.bookmarks;
  const incoming = M.createProject(initial, { id: 'p', name: '导入项目', sourceId: first.id, targetId: second.id });
  const existing = { ...initial, bookmarks: [first, third] };
  const result = M.mergeImport(existing, incoming);
  assert.deepEqual(result.projects, []);
  assert.equal(result.bookmarks.length, 3);
  assert.deepEqual(result.bookmarks.find(b => b.id === first.id), first);
  assert.deepEqual(result.bookmarks.find(b => b.id === second.id), { ...incoming.bookmarks.find(b => b.id === second.id), projectId: null });
  assert.deepEqual(M.mergeImport(result, incoming), result);
});

test('模拟 v1 十条收藏五个类别迁移及项目保存保留原始备份', async () => {
  const raw = { version: 1, projects: Array.from({ length: 5 }, (_, i) => ({ id: `p${i}`, name: `类别${i}` })),
    bookmarks: Array.from({ length: 10 }, (_, i) => ({ url: `https://chatgpt.com/c/${String(i).padStart(8, '0')}-abcd-4000-8000-123456789abc`, title: `会话${i}`, projectId: `p${i % 5}`, createdAt: i, updatedAt: i })) };
  const storage = fakeStorage(raw); const repo = createRepository(storage);
  const loaded = (await repo.dispatch('load')).state;
  assert.equal(loaded.bookmarks.length, 10); assert.equal(loaded.categories.length, 5);
  assert.deepEqual(storage.read(), raw); assert.equal(storage.backup(), undefined);
  await repo.dispatch('project-create', { name: '测试', sourceId: loaded.bookmarks[0].id, targetId: loaded.bookmarks[5].id });
  await repo.dispatch('project-detach', { id: loaded.bookmarks[0].id });
  assert.deepEqual(storage.backup(), raw);
  assert.equal(storage.read().bookmarks.length, 10); assert.equal(storage.read().categories.length, 5);
  assert.deepEqual(storage.read().projects, []);
  assert.ok(storage.read().bookmarks.every(b => b.projectId === null));
});

test('同类项目创建、显式跨类别迁移、移出和解散保持全部会话元数据', () => {
  let state = projectFixture(); const original = structuredClone(state);
  const [third, second, first] = state.bookmarks;
  state = M.createProject(state, { id: 'p', name: '项目一', sourceId: first.id, targetId: second.id });
  assert.equal(state.projects.length, 1);
  assert.equal(state.bookmarks.filter(b => b.projectId === 'p').length, 2);
  state = M.renameProject(state, { id: 'p', name: '新名称' });
  assert.equal(state.projects[0].name, '新名称');
  state = M.createProject(state, { id: 'q', name: '跨类别', sourceId: first.id, targetId: third.id });
  assert.equal(state.bookmarks.find(b => b.id === first.id).categoryId, 'a');
  assert.equal(state.projects.length, 0);
  state = M.moveBookmark(state, { id: first.id, categoryId: 'b' });
  state = M.createProject(state, { id: 'q', name: '同类项目', sourceId: first.id, targetId: third.id });
  assert.equal(state.bookmarks.find(b => b.id === first.id).categoryId, 'b');
  assert.equal(state.projects.length, 1);
  assert.equal(state.bookmarks.find(b => b.id === second.id).projectId, null);
  state = M.moveBookmark(state, { id: second.id, categoryId: 'b' });
  state = M.joinProject(state, { id: second.id, projectId: 'q' });
  assert.equal(state.projects.length, 1); assert.equal(state.projects[0].id, 'q');
  state = M.detachBookmark(state, first.id);
  assert.equal(state.bookmarks.find(b => b.id === first.id).categoryId, 'b');
  assert.equal(state.bookmarks.find(b => b.id === first.id).projectId, null);
  state = M.dissolveProject(state, 'q');
  assert.equal(state.projects.length, 0);
  assert.ok(state.bookmarks.every(b => b.projectId === null && b.categoryId === 'b'));
  for (const b of original.bookmarks) {
    const changed = state.bookmarks.find(q => q.id === b.id);
    for (const key of ['id', 'kind', 'title', 'url', 'createdAt']) assert.equal(changed[key], b[key]);
  }
  assert.throws(() => M.createProject(state, { id: 'x', name: '空项目' }));
  assert.throws(() => M.createProject(state, { id: 'x', name: '自身', sourceId: first.id, targetId: first.id }));
});

test('重复收藏保留同类别项目，移至类别或未分类、删除成员自动清理空项目', () => {
  let state = projectFixture(); const [third, second, first] = state.bookmarks;
  state = M.createProject(state, { id: 'p', name: '项目', sourceId: first.id, targetId: second.id });
  state = M.addBookmark(state, { url: first.url, title: '更新名称', categoryId: 'a' });
  assert.equal(state.bookmarks.find(b => b.id === first.id).projectId, 'p');
  state = M.moveBookmark(state, { id: first.id, categoryId: 'a' });
  assert.equal(state.bookmarks.find(b => b.id === first.id).projectId, null);
  state = M.moveBookmark(state, { id: second.id, categoryId: null });
  assert.equal(state.projects.length, 0);
  state = M.createProject(state, { id: 'q', name: '项目', sourceId: first.id, targetId: third.id });
  state = M.removeBookmark(state, first.id); assert.equal(state.projects.length, 0);
  assert.equal(state.bookmarks.find(b => b.id === third.id).projectId, null);
  state = M.removeBookmark(state, third.id); assert.equal(state.projects.length, 0);
});

test('项目备份 roundtrip、合并冲突映射、重复导入及旧版备份兼容', () => {
  let state = projectFixture(); const [third, second, first] = state.bookmarks;
  state = M.createProject(state, { id: 'p', name: '项目', sourceId: first.id, targetId: second.id });
  const backup = JSON.parse(JSON.stringify(state));
  assert.deepEqual(M.normalizeState(backup, { strict: true }).state, state);
  assert.deepEqual(M.mergeImport(M.emptyState(), backup), state);
  assert.deepEqual(M.mergeImport(state, backup), state);
  let other = M.emptyState(); other = M.createCategory(other, { id: 'a', name: '冲突类别' });
  other = add(other, 'codex://threads/bbbbbbbb-abcd-4000-8000-123456789abc', 'a');
  other = add(other, 'codex://threads/cccccccc-abcd-4000-8000-123456789abc', 'a');
  other = M.createProject(other, { id: 'p', name: '冲突项目', sourceId: other.bookmarks[0].id, targetId: other.bookmarks[1].id });
  const merged = M.mergeImport(other, backup);
  assert.equal(merged.projects.length, 2);
  assert.deepEqual(M.normalizeState(merged, { strict: true }).state, merged);
  assert.deepEqual(M.mergeImport(merged, backup), merged);
  const legacy = { version: 1, projects: [{ id: 'old', name: '旧类别' }], bookmarks: [{ ...first, projectId: 'old' }] };
  const imported = M.mergeImport(M.emptyState(), legacy);
  assert.equal(imported.bookmarks[0].categoryId, 'old'); assert.equal(imported.bookmarks[0].projectId, null);
  assert.deepEqual(imported.projects, []);
  const invalid = structuredClone(backup); invalid.bookmarks.find(b => b.projectId).categoryId = third.categoryId;
  assert.throws(() => M.normalizeState(invalid, { strict: true }));
});

test('项目创建与加入以最新存储为准，失效目标拒绝且不发生部分写入', async () => {
  const state = projectFixture(); const [third, second, first] = state.bookmarks;
  const storage = fakeStorage(state); const repo = createRepository(storage);
  await repo.dispatch('project-create', { name: '项目', sourceId: first.id, targetId: second.id });
  const projectId = storage.read().projects[0].id;
  const before = structuredClone(storage.read());
  await repo.dispatch('project-create', { name: '重复融合', sourceId: third.id, targetId: second.id });
  assert.deepEqual(storage.read(), before);
  await repo.dispatch('move', { id: third.id, categoryId: 'a' });
  await Promise.all([repo.dispatch('project-join', { id: third.id, projectId }), repo.dispatch('project-detach', { id: first.id })]);
  await repo.dispatch('project-rename', { id: projectId, name: '新名称' });
  assert.equal(storage.read().projects[0].name, '新名称');
  await repo.dispatch('project-dissolve', { id: projectId });
  await assert.rejects(repo.dispatch('project-join', { id: first.id, projectId }));
  assert.equal(storage.read().projects.length, 0);
  assert.equal(storage.read().bookmarks.length, 3);
});

test('编辑收藏不再通过旧 newProject 字段建立项目，名称与原归属正常保存', async () => {
  const state = projectFixture(); const [third, second, first] = state.bookmarks;
  const storage = fakeStorage(state); const repo = createRepository(storage);
  await repo.dispatch('edit', { id: first.id, title: '明确保存的名称', categoryId: 'a', newProject: { name: '新项目', targetId: third.id } });
  const saved = storage.read();
  assert.equal(saved.bookmarks.find(b => b.id === first.id).title, '明确保存的名称');
  assert.equal(saved.bookmarks.find(b => b.id === first.id).categoryId, 'a');
  assert.equal(saved.bookmarks.find(b => b.id === first.id).url, first.url);
  assert.equal(saved.bookmarks.find(b => b.id === second.id).projectId, null);
  assert.equal(saved.bookmarks.find(b => b.id === first.id).projectId, null);
  assert.deepEqual(saved.projects, state.projects);
  assert.deepEqual(M.normalizeState(saved, { strict: true }).state, saved);
});
