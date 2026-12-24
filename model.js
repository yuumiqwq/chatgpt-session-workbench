/* Shared pure model: classic script also works under file://. */
(function (root) {
  'use strict';
  const VERSION = 2;
  const MAX_ITEMS = 10000;
  const MAX_CATEGORIES = 500;
  const REMOVED = 'archive:removed';
  const UUID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
  const ownObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const emptyState = () => ({ version: VERSION, categories: [], projects: [], bookmarks: [] });
  const DEMO_IDS = Object.freeze(['demo:example-1', 'demo:example-2']);
  function demoLink(input) {
    if (input.kind !== 'demo' || !DEMO_IDS.includes(input.id) || input.url !== 'https://chatgpt.com/') throw Error('示例链接无效。');
    return { kind: 'demo', id: input.id, url: input.url };
  }
  function demoState(now = Date.now()) {
    return { ...emptyState(), bookmarks: DEMO_IDS.map((id, index) => ({ ...demoLink({ kind: 'demo', id, url: 'https://chatgpt.com/' }),
      title: `示例${index + 1}`, categoryId: null, projectId: null, createdAt: now, updatedAt: now })) };
  }
  const isConversation = item => item.kind === 'chatgpt' || item.kind === 'codex';
  function label(value, name = '名称', max = 200) {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > max || /[\u0000-\u001f\u007f]/u.test(value)) {
      throw new Error(`${name}须为 1–${max} 个字符，且不含控制字符。`);
    }
    return value.trim();
  }
  function normalizeURL(input) {
    if (typeof input !== 'string' || input.length > 2048) throw new Error('请输入有效的会话链接。');
    const value = input.trim();
    if (/[\s\\\u0000-\u001f\u007f]/u.test(value)) throw new Error('链接中含有无效字符。');
    const codex = value.match(new RegExp(`^codex://threads/(${UUID})$`, 'i'));
    if (codex) {
      const id = codex[1].toLowerCase();
      return { kind: 'codex', id: `codex:${id}`, url: `codex://threads/${id}` };
    }
    // Validate the original path before URL() can resolve dot segments or escapes.
    const chat = value.replace(/^https:\/\/chatgpt\.com/i, 'https://chatgpt.com').match(new RegExp(`^https://chatgpt\\.com(/(?:g/[a-zA-Z0-9_-]+/)?c/(${UUID}))/?(?:[?#][^\\s]*)?$`));
    if (!chat) throw new Error('仅支持 chatgpt.com 对话链接或 codex://threads/UUID。');
    const url = new URL(value);
    if (url.origin !== 'https://chatgpt.com' || url.username || url.password) throw new Error('ChatGPT 链接无效。');
    const id = chat[2].toLowerCase();
    const path = chat[1].slice(0, -chat[2].length) + id;
    return { kind: 'chatgpt', id: `chatgpt:${id}`, url: `https://chatgpt.com${path}` };
  }
  // Fixed native builtin:orbit destination; UI eligibility uses the separate manual Pro preference.
  function normalizeDotsURL(value) {
    if (value !== 'https://chatgpt.com/dots/home') throw Error('Dots 链接无效。');
    return value;
  }
  function isDotsPage(value) {
    return typeof value === 'string' && value.length <= 2048 &&
      new RegExp(`^https://chatgpt\\.com/dots/(?:home|${UUID}(?:~[0-9a-f]{32})?)/?(?:[?#][^\\s\\\\]*)?$`, 'i').test(value);
  }
  function normalizeDotsBinding(value) {
    if (value == null) return null;
    if (!ownObject(value)) throw Error('Dots 账户标识无效。');
    if (typeof value.contextId === 'string' && /^sha256:[0-9a-f]{64}$/.test(value.contextId)) return { contextId: value.contextId };
    // Preserve earlier backup bindings; current eligibility does not read these fields.
    return { accountId: label(value.accountId, '账户标识', 200), workspaceId: label(value.workspaceId, '工作区标识', 200) };
  }
  function dotsLink(input) {
    if (!new RegExp(`^dots:${UUID}$`).test(input.id)) throw Error('Dots 跟进标识无效。');
    return { kind: 'dots', id: input.id.toLowerCase(), url: normalizeDotsURL(input.url), binding: normalizeDotsBinding(input.binding) };
  }
  function categoryId(value) {
    if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(value) || ['all', 'unfiled'].includes(value)) throw new Error('类别 ID 无效。');
    return value;
  }
  function timestamp(value, fallback) {
    const n = typeof value === 'string' ? Date.parse(value) : value;
    if (Number.isSafeInteger(n) && n >= 0 && n <= 8640000000000000) return n;
    if (fallback !== undefined && value == null) return fallback;
    throw new Error('收藏时间无效。');
  }
  function normalizeArchive(items, { strict = false } = {}) {
    if (!Array.isArray(items)) throw new Error('归档列表格式无效。');
    const entries = new Map();
    let rejected = 0;
    for (const item of items) {
      try {
        if (!ownObject(item) || !new RegExp(`^archive:${UUID}$`).test(item.id)) throw new Error('归档标识无效。');
        const url = ['https://chatgpt.com/dots/home', 'https://chatgpt.com/'].includes(item.url) ? item.url : normalizeURL(item.url).url;
        const entry = { id: item.id.toLowerCase(), title: label(item.title, '收藏名称'), url,
          categoryName: label(item.categoryName, '类别名称', 60), removedAt: timestamp(item.removedAt) };
        if (Object.hasOwn(item, 'categoryId')) entry.categoryId = item.categoryId == null ? null : categoryId(item.categoryId);
        if (item.project != null) {
          if (!ownObject(item.project) || !Object.hasOwn(entry, 'categoryId')) throw Error('归档项目格式无效。');
          const { id, name, survivorId } = item.project;
          entry.project = { id: categoryId(id), name: label(name, '项目名称', 60) };
          if (Object.hasOwn(item.project, 'survivorId')) entry.project.survivorId = survivorId == null ? null : label(survivorId, '收藏标识');
        }
        const previous = entries.get(entry.id);
        if (previous && JSON.stringify(previous) !== JSON.stringify(entry)) throw new Error('归档标识冲突。');
        entries.set(entry.id, entry);
      } catch (error) { if (strict) throw error; rejected++; }
    }
    return { archive: [...entries.values()], rejected };
  }
  function mergeArchive(existing = [], incoming = []) {
    return normalizeArchive([...existing, ...incoming], { strict: true }).archive;
  }
  function normalizeState(raw, { strict = false, includeArchive = true } = {}) {
    if (raw == null && !strict) return { state: emptyState(), rejected: 0, migrated: false };
    if (!ownObject(raw) || ![undefined, 0, 1, VERSION].includes(raw.version)) throw new Error('备份格式或版本不受支持。');
    const legacy = raw.version !== VERSION;
    const categories = legacy ? raw.projects : raw.categories;
    if (!Array.isArray(categories) || !Array.isArray(raw.bookmarks) || (!legacy && !Array.isArray(raw.projects))) throw new Error('缺少类别、项目或收藏列表。');
    if (categories.length > MAX_CATEGORIES || raw.bookmarks.length > MAX_ITEMS || (!legacy && raw.projects.length > MAX_ITEMS)) throw new Error('类别或收藏数量超过上限。');
    const state = emptyState();
    let rejected = 0;
    if (raw.archive !== undefined) {
      if (includeArchive) {
        const result = normalizeArchive(raw.archive, { strict });
        state.archive = result.archive; rejected += result.rejected;
      } else state.archive = raw.archive;
    }
    if (typeof raw.archiveRevision === 'string') state.archiveRevision = raw.archiveRevision;
    const attempt = fn => { try { fn(); } catch (error) { if (strict) throw error; rejected++; } };
    for (const item of categories) attempt(() => {
      if (!ownObject(item)) throw new Error('类别格式无效。');
      const id = categoryId(item.id);
      const name = label(item.name, '类别名称', 60);
      if (state.categories.some(p => p.id === id)) throw new Error('类别 ID 重复。');
      state.categories.push({ id, name });
    });
    if (!legacy) for (const item of raw.projects) attempt(() => {
      if (!ownObject(item)) throw new Error('项目格式无效。');
      const id = categoryId(item.id);
      if (state.projects.some(p => p.id === id)) throw new Error('项目 ID 重复。');
      const category = ensureCategory(state, item.categoryId);
      state.projects.push({ id, name: label(item.name, '项目名称', 60), categoryId: category,
        ...(item.keepSingle === true ? { keepSingle: true } : {}) });
    });
    const bookmarks = new Map();
    for (const item of raw.bookmarks) attempt(() => {
      if (!ownObject(item)) throw new Error('收藏格式无效。');
      const link = item.kind === 'demo' ? demoLink(item) : item.kind === 'dots' ? dotsLink(item) : normalizeURL(item.url);
      if (item.kind !== undefined && item.kind !== link.kind) throw new Error('收藏类型与链接不符。');
      const title = label(item.title, '收藏名称');
      const createdAt = timestamp(item.createdAt, raw.version === VERSION || raw.version === 1 ? undefined : 0);
      const updatedAt = timestamp(item.updatedAt, createdAt);
      const oldCategory = legacy ? item.projectId : item.categoryId;
      if (oldCategory != null) categoryId(oldCategory);
      const category = state.categories.some(p => p.id === oldCategory) ? oldCategory : null;
      const project = legacy ? null : item.projectId ?? null;
      if (project !== null && !state.projects.some(p => p.id === project && p.categoryId === category)) throw new Error('项目与收藏类别不一致。');
      const fields = isConversation(link) ? conversationFields({ ...item, replyState: undefined }) : {};
      // An invalid optional observation must never hide an otherwise valid bookmark.
      if (isConversation(link) && item.replyState != null) attempt(() => { fields.replyState = normalizeReplyState(item.replyState); });
      if (link.kind === 'chatgpt' && item.activity != null) attempt(() => { fields.activity = normalizeActivity(item.activity); });
      const entry = { ...link, title, categoryId: category, projectId: project, createdAt, updatedAt, ...fields };
      const previous = bookmarks.get(link.id);
      if (!previous || entry.updatedAt > previous.updatedAt) bookmarks.set(link.id, entry);
    });
    state.bookmarks = [...bookmarks.values()];
    return { state: pruneProjects(state), rejected, migrated: raw.version !== VERSION };
  }
  function ensureCategory(state, id) {
    if (id == null || id === '') return null;
    if (!state.categories.some(p => p.id === id)) throw new Error('类别已被删除，请重新选择。');
    return id;
  }
  function addBookmark(state, input, now = Date.now()) {
    const link = input.kind === 'dots' ? dotsLink(input) : normalizeURL(input.url);
    const title = label(input.title, '收藏名称');
    const category = ensureCategory(state, input.categoryId);
    const previous = state.bookmarks.find(b => b.id === link.id);
    if (!previous && state.bookmarks.length >= MAX_ITEMS) throw new Error('收藏数量已达上限。');
    const project = resolveProject(state, input, category, previous);
    if (link.kind === 'dots' && previous) throw Error('Dots 跟进标识已存在。');
    const fields = link.kind === 'dots' ? {} : { ...conversationFields(previous || {}), ...conversationFields(input) };
    const entry = { ...link, title, categoryId: category, projectId: project, createdAt: previous?.createdAt ?? now, updatedAt: now, ...fields };
    return pruneProjects({ ...state, bookmarks: [entry, ...state.bookmarks.filter(b => b.id !== link.id)] });
  }
  function updateBookmark(state, input, now = Date.now()) {
    const previous = state.bookmarks.find(b => b.id === input.id);
    if (!previous) throw new Error('收藏已被移除。');
    const title = label(input.title, '收藏名称');
    const category = ensureCategory(state, input.categoryId);
    const project = resolveProject(state, input, category, previous);
    const fields = { title, categoryId: category, projectId: project, updatedAt: now };
    let updated = { ...previous, ...fields };
    if (input.url !== undefined) {
      if (!isConversation(previous)) throw new Error('此收藏的链接不可修改。');
      if (input.previousURL !== undefined && input.previousURL !== previous.url) throw new Error('收藏链接已变更，请重新打开详情。');
      const link = normalizeURL(input.url);
      if (link.id !== previous.id && state.bookmarks.some(bookmark => bookmark.id === link.id)) throw new Error('此链接已收藏。');
      // A different conversation keeps the bookmark placement, but starts with its own state.
      updated = link.id === previous.id ? { ...updated, ...link } : { ...link, ...fields, createdAt: previous.createdAt };
    }
    return pruneProjects({ ...state, bookmarks: state.bookmarks.map(b => b === previous ? updated : b) });
  }
  function createCategory(state, input) {
    if (state.categories.length >= MAX_CATEGORIES) throw new Error('类别数量已达上限。');
    const name = label(input.name, '类别名称', 60);
    const id = categoryId(input.id);
    if (state.categories.some(p => p.id === id || p.name === name)) throw new Error('类别已存在。');
    return { ...state, categories: [...state.categories, { id, name }] };
  }
  function moveBookmark(state, input, now = Date.now()) {
    const previous = state.bookmarks.find(b => b.id === input.id);
    if (!previous) throw new Error('收藏已被移除。');
    const category = ensureCategory(state, input.categoryId);
    if (previous.categoryId === category && !previous.projectId) return state;
    return pruneProjects({ ...state, bookmarks: state.bookmarks.map(b => b.id === input.id ? { ...b, categoryId: category, projectId: null, updatedAt: now } : b) });
  }
  function reorderCategory(state, input) {
    const index = state.categories.findIndex(p => p.id === input.id);
    if (index < 0) throw new Error('类别已被删除。');
    const categories = [...state.categories];
    if (input.direction === 'up' || input.direction === 'down') {
      const next = index + (input.direction === 'up' ? -1 : 1);
      if (next < 0 || next >= categories.length) return state;
      [categories[index], categories[next]] = [categories[next], categories[index]];
    } else {
      if (!['before', 'after'].includes(input.position) || !categories.some(p => p.id === input.targetId)) throw new Error('类别排序位置无效。');
      if (input.id === input.targetId) return state;
      const [category] = categories.splice(index, 1);
      const target = categories.findIndex(p => p.id === input.targetId);
      categories.splice(target + (input.position === 'after' ? 1 : 0), 0, category);
    }
    return { ...state, categories };
  }
  function renameCategory(state, input) {
    ensureCategory(state, input.id);
    const name = label(input.name, '类别名称', 60);
    if (state.categories.some(p => p.id !== input.id && p.name === name)) throw new Error('类别名称已存在。');
    return { ...state, categories: state.categories.map(p => p.id === input.id ? { ...p, name } : p) };
  }
  function deleteCategory(state, id) {
    ensureCategory(state, id);
    return pruneProjects({ ...state, categories: state.categories.filter(p => p.id !== id), bookmarks: state.bookmarks.map(b => b.categoryId === id ? { ...b, categoryId: null, projectId: null } : b) });
  }
  function pruneProjects(state) {
    const counts = new Map();
    for (const b of state.bookmarks) if (b.projectId) counts.set(b.projectId, (counts.get(b.projectId) || 0) + 1);
    const projects = state.projects.filter(p => counts.get(p.id) >= (p.keepSingle ? 1 : 2)).map(p => {
      if (!p.keepSingle || counts.get(p.id) === 1) return p;
      const { keepSingle, ...project } = p;
      return project;
    });
    const retained = new Set(projects.map(p => p.id));
    return { ...state, projects, bookmarks: state.bookmarks.map(b => b.projectId && !retained.has(b.projectId) ? { ...b, projectId: null } : b) };
  }
  function resolveProject(state, input, category, previous) {
    const id = Object.hasOwn(input, 'projectId') ? input.projectId || null : previous?.categoryId === category ? previous.projectId : null;
    if (id && !state.projects.some(p => p.id === id && p.categoryId === category)) throw new Error('项目已变更，请重新选择。');
    return id ?? null;
  }
  function createProject(state, input, now = Date.now()) {
    const target = state.bookmarks.find(b => b.id === input.targetId);
    const source = state.bookmarks.find(b => b.id === input.sourceId);
    if (!target || !source || target.id === source.id) throw new Error('请选择两个不同的收藏。');
    if (target.projectId) return state;
    const id = categoryId(input.id);
    if (state.projects.some(p => p.id === id)) throw new Error('项目 ID 已存在。');
    const name = label(input.name, '项目名称', 60);
    const project = { id, name, categoryId: target.categoryId };
    return pruneProjects({ ...state, projects: [...state.projects, project], bookmarks: state.bookmarks.map(b => [source.id, target.id].includes(b.id) ? { ...b, categoryId: project.categoryId, projectId: id, updatedAt: now } : b) });
  }
  function joinProject(state, input, now = Date.now()) {
    const project = state.projects.find(p => p.id === input.projectId);
    if (!project) throw new Error('项目已被删除。');
    const source = state.bookmarks.find(b => b.id === input.id);
    if (!source) throw new Error('收藏已被移除。');
    if (source.projectId === project.id) return state;
    return pruneProjects({ ...state, bookmarks: state.bookmarks.map(b => b.id === input.id ? { ...b, categoryId: project.categoryId, projectId: project.id, updatedAt: now } : b) });
  }
  function renameProject(state, input) {
    if (!state.projects.some(p => p.id === input.id)) throw new Error('项目已被删除。');
    const name = label(input.name, '项目名称', 60);
    return { ...state, projects: state.projects.map(p => p.id === input.id ? { ...p, name } : p) };
  }
  function dissolveProject(state, id) {
    if (!state.projects.some(p => p.id === id)) throw new Error('项目已被删除。');
    return { ...state, projects: state.projects.filter(p => p.id !== id), bookmarks: state.bookmarks.map(b => b.projectId === id ? { ...b, projectId: null } : b) };
  }
  function detachBookmark(state, id) {
    const source = state.bookmarks.find(b => b.id === id);
    if (!source) throw new Error('收藏已被移除。');
    if (!source.projectId) return state;
    return pruneProjects({ ...state, bookmarks: state.bookmarks.map(b => b.id === id ? { ...b, projectId: null } : b) });
  }
  function removeBookmark(state, id, now = Date.now()) {
    const bookmark = state.bookmarks.find(item => item.id === id);
    if (!bookmark) return state;
    const entry = { id: `archive:${crypto.randomUUID()}`, title: bookmark.title, url: bookmark.url,
      categoryName: state.categories.find(item => item.id === bookmark.categoryId)?.name || '未分类', categoryId: bookmark.categoryId, removedAt: now };
    const project = state.projects.find(item => item.id === bookmark.projectId);
    if (project) {
      const peers = state.bookmarks.filter(item => item.projectId === project.id && item.id !== id);
      entry.project = { id: project.id, name: project.name };
      // Only this removal can leave the project without enough active members.
      if (peers.length <= 1) entry.project.survivorId = peers[0]?.id ?? null;
    }
    return pruneProjects({ ...state, bookmarks: state.bookmarks.filter(item => item.id !== id),
      archive: mergeArchive(state.archive, [entry]) });
  }
  function archiveCategory(state, entry) {
    if (Object.hasOwn(entry, 'categoryId')) return state.categories.some(c => c.id === entry.categoryId) ? entry.categoryId : null;
    const matches = state.categories.filter(c => c.name === entry.categoryName);
    return matches.length === 1 ? matches[0].id : null;
  }
  function editArchive(state, input) {
    const entry = state.archive?.find(item => item.id === input.id);
    if (!entry) throw Error('归档已被恢复或移除，请重新打开列表。');
    const selectedCategory = Object.hasOwn(input, 'categoryId') ? input.categoryId : archiveCategory(state, entry);
    const category = state.categories.find(c => c.id === selectedCategory);
    const categoryId = category?.id ?? null;
    const title = Object.hasOwn(input, 'title') ? label(input.title, '收藏名称') : entry.title;
    const edited = { ...entry, title, categoryId, categoryName: category?.name || '未分类' };
    if (categoryId !== entry.categoryId) delete edited.project;
    return { ...state, archive: state.archive.map(item => item.id === entry.id ? edited : item) };
  }
  function restoreArchive(state, input, now = Date.now()) {
    const edited = editArchive(state, input);
    const entry = edited.archive.find(item => item.id === input.id);
    const link = entry.url === 'https://chatgpt.com/dots/home' ?
      { kind: 'dots', id: `dots:${crypto.randomUUID()}`, url: entry.url, binding: null } :
      entry.url === 'https://chatgpt.com/' ? demoLink({ kind: 'demo', id: DEMO_IDS[0], url: entry.url }) : normalizeURL(entry.url);
    if (link.kind !== 'dots' && state.bookmarks.some(b => b.id === link.id || b.url === link.url)) throw Error('此链接已收藏，请先处理已有收藏；归档已保留。');
    if (state.bookmarks.length >= MAX_ITEMS) throw Error('收藏数量已达上限。');
    const bookmark = { ...link, title: entry.title, categoryId: entry.categoryId, projectId: null, createdAt: now, updatedAt: now };
    let projects = state.projects, bookmarks = state.bookmarks;
    if (entry.project) {
      const { id, name } = entry.project;
      const live = projects.find(project => project.id === id);
      if (live?.categoryId === entry.categoryId) bookmark.projectId = id;
      if (!live) {
        const dissolution = edited.archive.findLast(item => item.categoryId === entry.categoryId &&
          item.project?.id === id && Object.hasOwn(item.project, 'survivorId'));
        if (dissolution) {
          const survivor = bookmarks.find(item => item.id === dissolution.project.survivorId &&
            item.categoryId === entry.categoryId && item.projectId === null);
          projects = [...projects, { id, name: dissolution.project.name, categoryId: entry.categoryId,
            ...(!survivor ? { keepSingle: true } : {}) }];
          if (survivor) bookmarks = bookmarks.map(item => item === survivor ? { ...item, projectId: id } : item);
          bookmark.projectId = id;
        }
      }
    }
    return pruneProjects({ ...state, projects, bookmarks: [bookmark, ...bookmarks], archive: state.archive.filter(item => item.id !== entry.id) });
  }
  function mergeImport(state, raw) {
    const incoming = normalizeState(raw, { strict: true }).state;
    let result = { ...state, categories: [...state.categories], projects: [...state.projects], bookmarks: [...state.bookmarks] };
    const mapping = new Map();
    for (const p of incoming.categories) {
      const same = result.categories.find(q => q.name === p.name);
      if (same) { mapping.set(p.id, same.id); continue; }
      let id = p.id;
      let suffix = 1;
      while (result.categories.some(q => q.id === id)) id = `${p.id.slice(0, 65)}_import_${suffix++}`;
      result = createCategory(result, { id, name: p.name });
      mapping.set(p.id, id);
    }
    // Existing entries win; importing the same backup is idempotent.
    const ids = new Set(result.bookmarks.map(b => b.id));
    const importedMembers = new Set(incoming.bookmarks.filter(b => !ids.has(b.id)).map(b => b.projectId));
    const archivedProjects = (incoming.archive || []).filter(entry => entry.project &&
      (entry.categoryId === null || mapping.has(entry.categoryId)));
    const projects = new Map(archivedProjects.map(entry => [entry.project.id, { ...entry.project, categoryId: entry.categoryId }]));
    for (const project of incoming.projects) if (importedMembers.has(project.id) || projects.has(project.id)) projects.set(project.id, project);
    const knownProjects = new Map((state.archive || []).filter(entry => entry.project)
      .map(entry => [entry.project.id, { ...entry.project, categoryId: entry.categoryId }]));
    for (const project of result.projects) knownProjects.set(project.id, project);
    const previousArchive = new Map((state.archive || []).map(entry => [entry.id, entry]));
    const projectMapping = new Map();
    for (const entry of archivedProjects) {
      const previous = previousArchive.get(entry.id);
      if (previous?.project) projectMapping.set(entry.project.id, previous.project.id);
    }
    for (const p of projects.values()) {
      const category = mapping.get(p.categoryId) ?? null;
      const existing = knownProjects.get(p.id);
      const mapped = projectMapping.get(p.id) ?? (existing?.name === p.name && existing.categoryId === category ? p.id : null);
      let id = mapped ?? p.id;
      let suffix = 1;
      if (!mapped) while (knownProjects.has(id)) id = `${p.id.slice(0, 65)}_import_${suffix++}`;
      if (importedMembers.has(p.id) && !result.projects.some(project => project.id === id))
        result.projects.push({ ...p, id, categoryId: category });
      knownProjects.set(id, p);
      projectMapping.set(p.id, id);
    }
    for (const b of incoming.bookmarks) {
      if (!ids.has(b.id)) { result.bookmarks.push({ ...b, categoryId: mapping.get(b.categoryId) ?? null, projectId: projectMapping.get(b.projectId) ?? null }); ids.add(b.id); }
    }
    if (result.bookmarks.length > MAX_ITEMS) throw new Error('合并后收藏数量超过上限。');
    if (state.archive !== undefined || incoming.archive !== undefined) {
      // Archived category names are historical labels, but their live IDs must
      // follow the same import mapping as active bookmarks. A deleted source
      // category cannot attach to an unrelated destination with the same ID.
      const archive = (incoming.archive || []).map(entry => {
        if (!Object.hasOwn(entry, 'categoryId')) return entry;
        const mapped = { ...entry, categoryId: mapping.get(entry.categoryId) ?? null };
        if (entry.project && (entry.categoryId === null || mapping.has(entry.categoryId)))
          mapped.project = { ...entry.project, id: projectMapping.get(entry.project.id) };
        else delete mapped.project;
        return mapped;
      });
      result.archive = mergeArchive(state.archive, archive);
    }
    return pruneProjects(result);
  }
  function conversationFields(item) {
    const fields = {};
    if (item.replyState != null) fields.replyState = normalizeReplyState(item.replyState);
    for (const key of ['lastConversationAt', 'activityAt']) {
      if (item[key] != null) fields[key] = timestamp(item[key]);
    }
    return fields;
  }
  // Observation time orders captures only; it never becomes a conversation timestamp.
  function messageId(value) {
    if (value == null) return null;
    if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(value)) throw new Error('消息标识无效。');
    return value;
  }
  function normalizeReplyState(value) {
    if (!ownObject(value) || !['user', 'assistant', 'tool'].includes(value.author) ||
        !['complete', 'generating', 'unknown', 'awaiting_permission'].includes(value.phase) ||
        (value.phase === 'awaiting_permission' && value.author === 'user') ||
        !Number.isSafeInteger(value.revision) || value.revision < 1) throw new Error('回复状态无效。');
    if (value.retiredMessageIds != null && (!Array.isArray(value.retiredMessageIds) || value.retiredMessageIds.length > 256)) throw new Error('回复历史标识无效。');
    const execution=value.workExecution && (typeof module!=='undefined'&&module.exports?require('./work-execution.js'):root.BookmarkWorkExecution)?.normalize(value.workExecution);
    if(value.workExecution && (!execution||value.author!=='assistant'||value.phase!=='complete'||
        execution.messageId!==value.messageId||execution.userMessageId!==value.userMessageId))throw new Error('回复执行归属无效。');
    return { author: value.author, phase: value.phase, messageId: messageId(value.messageId),
      userMessageId: messageId(value.userMessageId), observedAt: timestamp(value.observedAt), revision: value.revision,
      ...(execution?{workExecution:execution}:{}),
      ...(value.marker?.schema === 1 && Number.isSafeInteger(value.marker.generation) && Number.isSafeInteger(value.marker.approval) &&
        typeof value.marker.documentId === 'string' && Number.isSafeInteger(value.marker.routeEpoch) && Number.isSafeInteger(value.marker.sequence) ?
        { marker: { schema: 1, generation: value.marker.generation, approval: value.marker.approval, documentId: value.marker.documentId,
          routeEpoch: value.marker.routeEpoch, sequence: value.marker.sequence,
          ...(typeof value.marker.permissionToken === 'string' ? { permissionToken: value.marker.permissionToken.slice(0, 160) } : {}) } } : {}),
      ...(value.retiredMessageIds?.length ? { retiredMessageIds: value.retiredMessageIds.map(messageId) } : {}) };
  }
  // Only accepted repository transitions are projections. Receiver observations,
  // health and recovery tickets deliberately have no authority in this selector.
  function permissionViewKey(bookmark) {
    const a=bookmark.activity,r=bookmark.replyState;
    if(a?.phase==='awaiting_permission')return JSON.stringify(['activity',a.instance,a.revision,a.permissionToken||null]);
    if(!a&&r?.phase==='awaiting_permission')return JSON.stringify(['reply',r.revision,r.messageId,r.userMessageId,r.marker?.generation??null,r.marker?.approval??null,r.marker?.permissionToken??null]);
    return null;
  }
  function markerState(bookmark, projections = [], permissionViews) {
    const activityProjection = Array.isArray(projections) && projections.find(p => p.id === bookmark.id && p.kind === 'activity' &&
      p.accepted === true && p.baseRevision === (bookmark.activity?.revision || 0) && p.current?.revision === p.baseRevision + 1 &&
      p.baseReplyRevision === (bookmark.replyState?.revision || 0));
    const projection = Array.isArray(projections) && projections.find(p => p.id === bookmark.id &&
      p.kind !== 'activity' && p.accepted === true && p.baseRevision === (bookmark.replyState?.revision || 0) &&
      (!Object.hasOwn(p,'activity') || p.baseActivityRevision===(bookmark.activity?.revision||0)) &&
      p.current?.revision === p.baseRevision + 1);
    const activity = projection && Object.hasOwn(projection,'activity') ? projection.activity : activityProjection?.current || bookmark.activity;
    const history = projection ? projection.current : bookmark.replyState;
    let reply = activity ? { author: 'assistant', phase: activity.phase === 'running' ? 'generating' :
      activity.phase === 'unresolved' ? 'unknown' : activity.phase, messageId: activity.messageId || null,
      userMessageId: null, revision: history?.revision || 0 } : history;
    // A live permission display is confirmation of a card, never a historical
    // request-resolution write. Native Codex retains its own live adapter.
    const permissionKey=permissionViewKey({...bookmark,replyState:history,activity});
    const permissionUnconfirmed=bookmark.kind==='chatgpt' && reply?.phase==='awaiting_permission' &&
      Array.isArray(permissionViews) && !(projection||activityProjection) &&
      !permissionViews.some(v=>v.id===bookmark.id && v.key===permissionKey && v.status==='present');
    if(permissionUnconfirmed)reply={...reply,phase:'unknown'};
    const marker = !isConversation(bookmark) ? null :
      ['assistant', 'tool'].includes(reply?.author) && reply.phase === 'awaiting_permission' ? 'green' :
      reply?.author === 'assistant' && reply.phase === 'complete' ? 'red' : null;
    return { reply: reply || null, history: history || null, activity: activity || null, marker,
      permissionConfirmation:permissionUnconfirmed?'unconfirmed':permissionKey?'confirmed':null,
      persistence: projection || activityProjection ? 'pending' : 'committed' };
  }
  function sameActivity(a,b) {
    if(!a||!b)return !a&&!b;
    try{return JSON.stringify(normalizeActivity(a))===JSON.stringify(normalizeActivity(b));}catch{return false;}
  }
  function departedUnboundActivity(bookmark, tabs) {
    const activity=bookmark?.activity;
    if(!activity || activity.messageId || !['running','unresolved'].includes(activity.phase) ||
        activity.baseReplyRevision!==(bookmark.replyState?.revision||0) || !Array.isArray(tabs))return null;
    const source=tabs.find(tab=>tab.id===activity.source.tabId);
    if(source){
      const url=source.pendingUrl||source.url;
      if(typeof url!=='string'||!url)return null;
      try{new URL(url);}catch{return null;}
      try{if(normalizeURL(url).id===bookmark.id)return null;}catch{}
    }
    return activity;
  }
  function canSelectReply(bookmark, tabId, departedActivity) {
    if (!bookmark || bookmark.replyState?.phase==='awaiting_permission') return false;
    const activity=bookmark.activity;
    // Explicit selection verifies a stable completed pair and no live controls.
    // The selected tab can also retain a binding to a virtualized older reply.
    // A different source still requires an exact unbound departure proof.
    return !activity || activity.baseReplyRevision===(bookmark.replyState?.revision||0) &&
      ['running','unresolved'].includes(activity.phase) &&
      (activity.source.tabId===tabId || !activity.messageId && sameActivity(activity,departedActivity));
  }
  function recoverableWorkActivity(activity, history) {
    return Boolean(activity && !activity.permissionToken && ['running','unresolved'].includes(activity.phase) &&
      history?.author === 'assistant' && history.phase === 'complete' && activity.baseReplyRevision === history.revision &&
      new RegExp('^work-' + UUID + '-assistant$', 'i').test(history.messageId) &&
      history.userMessageId === history.messageId.replace(/-assistant$/, '-user') &&
      !history.retiredMessageIds?.some(id => id === history.messageId || id === history.userMessageId));
  }
  function replacedUnboundActivity(activity, history, tabId, documentId) {
    return recoverableWorkActivity(activity, history) && activity.source.tabId === tabId && !activity.messageId &&
      Boolean(documentId && activity.source.documentId !== documentId);
  }
  function recoverableBoundActivity(activity, history) {
    return recoverableWorkActivity(activity, history) && activity.phase === 'unresolved' &&
      activity.messageId === history.messageId;
  }
  function recoverableWorkActivityGap(activity, history) {
    return recoverableWorkActivity(activity, history) && activity.phase === 'unresolved' &&
      activity.messageId !== history.messageId && new RegExp('^work-' + UUID + '-assistant$', 'i').test(activity.messageId || '') &&
      !history.retiredMessageIds?.some(id => id === activity.messageId || id === activity.messageId.replace(/-assistant$/, '-user'));
  }
  function recoverableWorkUserActivity(activity, history) {
    const answer = history?.messageId?.replace(/-user$/, '-assistant');
    return Boolean(activity && !activity.permissionToken && ['running','unresolved'].includes(activity.phase) &&
      history?.author === 'user' && history.phase === 'complete' && activity.baseReplyRevision === history.revision &&
      new RegExp('^work-' + UUID + '-user$', 'i').test(history.messageId) && history.userMessageId === history.messageId &&
      (!activity.messageId || activity.messageId === answer) &&
      !history.retiredMessageIds?.some(id => id === history.messageId || id === answer));
  }
  function recoverableWorkSupplementalActivity(activity, history) {
    if (recoverableWorkUserActivity(activity,history)) return true;
    return history?.author==='assistant' && ['generating','complete'].includes(history.phase) &&
      history.userMessageId && history.messageId===history.userMessageId.replace(/-user$/, '-assistant') &&
      recoverableWorkUserActivity(activity,{...history,author:'user',phase:'complete',messageId:history.userMessageId});
  }
  // A new document can verify a later Work turn against fresh server history
  // when the previous run ended without ever binding an assistant ID.
  function reloadedUnboundWork(activity, history, documentId) {
    return Boolean(documentId && activity?.phase==='unresolved' && !activity.messageId &&
      history?.phase==='generating' && recoverableWorkSupplementalActivity(activity,history) &&
      activity.source.documentId!==documentId);
  }
  function workSupplementalReply(history) {
    return Boolean(history && new RegExp('^work-' + UUID + '-user$', 'i').test(history.userMessageId||'') &&
      (history.author==='user' && history.phase==='complete' && history.messageId===history.userMessageId ||
        history.author==='assistant' && ['generating','complete'].includes(history.phase) && history.messageId===history.userMessageId.replace(/-user$/, '-assistant')) &&
      !history.retiredMessageIds?.some(id=>id===history.userMessageId||id===history.messageId));
  }
  function sessionReceiptMatches(bookmark, receipt) {
    const history=bookmark?.replyState;
    return Boolean(bookmark && receipt?.initialized===true && receipt.storedRevision===(history?.revision||0) &&
      ['author','phase','revision','messageId','userMessageId'].every(k=>(receipt.replyState?.[k]??null)===(history?.[k]??null)) &&
      sameActivity(receipt.activity,bookmark.activity));
  }
  function normalizeActivity(value) {
    const source = value?.source;
    if (value?.schema !== 1 || !['running','awaiting_permission','unresolved','complete'].includes(value.phase) ||
        !Number.isSafeInteger(value.revision) || value.revision < 1 || !Number.isSafeInteger(value.generation) ||
        !Number.isSafeInteger(value.approval) || typeof value.instance !== 'string' || !value.instance || value.instance.length > 160 ||
        !Number.isSafeInteger(value.baseReplyRevision) || !source || !Number.isInteger(source.tabId) ||
        typeof source.documentId !== 'string' || !source.documentId || typeof source.browserDocumentId !== 'string' || !source.browserDocumentId ||
        !Number.isSafeInteger(source.routeEpoch) || !Number.isSafeInteger(source.sequence) || source.sequence < 1)
      throw Error('活动状态无效。');
    return {schema:1,phase:value.phase,revision:value.revision,instance:value.instance,generation:value.generation,approval:value.approval,
      baseReplyRevision:value.baseReplyRevision,source:{tabId:source.tabId,browserDocumentId:source.browserDocumentId,
        documentId:source.documentId,routeEpoch:source.routeEpoch,sequence:source.sequence},
      ...(value.messageId ? {messageId:messageId(value.messageId)} : {}),
      ...(value.phase==='awaiting_permission' && value.permissionMessageId ? {permissionMessageId:messageId(value.permissionMessageId)} : {}),
      ...(typeof value.permissionToken === 'string' ? {permissionToken:value.permissionToken.slice(0,160)} : {}),
      ...(typeof value.branch === 'string' ? {branch:value.branch.slice(0,160)} : {})};
  }
  function newBackgroundRun(bookmark, input) {
    const history = bookmark.replyState, proof = input.proof;
    if (proof.soleOpenChat !== true || bookmark.activity || history?.author !== 'assistant' || history.phase !== 'complete' ||
        !history.messageId || input.phase !== 'running' || !proof.primaryTurnId || !proof.primaryUserMessageId ||
        !input.messageId || proof.head !== input.messageId || proof.active !== true || proof.complete !== false) return false;
    const ids = [input.messageId, proof.primaryUserMessageId, `work-${proof.primaryTurnId}-assistant`, `work-${proof.primaryTurnId}-user`];
    return !ids.some(id => id === history.messageId || id === history.userMessageId || history.retiredMessageIds?.includes(id));
  }
  function boundReplySource(activity, history, source, head, replyId) {
    if (!head || activity?.messageId!==head || activity.source.tabId!==source.tabId) return false;
    const owner=activity.source;
    if (owner.documentId===source.documentId && owner.routeEpoch===source.routeEpoch)
      return !source.browserDocumentId || owner.browserDocumentId===source.browserDocumentId;
    // An upgraded collector on the original tab may confirm a request that
    // its predecessor saved after the same reply had been marked complete.
    return activity.phase==='complete' && history?.phase==='awaiting_permission' && history.author==='assistant' &&
      history.messageId===replyId && history.revision>activity.baseReplyRevision &&
      history.marker?.documentId===owner.documentId && history.marker.routeEpoch===owner.routeEpoch;
  }
  function reduceSession(bookmark, input) {
    if (input.kind !== 'activity') {
      const activity=bookmark.activity, proof=input.activitySuccessor, evidence=normalizeEvidence(input.evidence);
      if (input.replacementSource) {
        const saved = bookmark.replyState, source = input.replacementSource;
        const successor = source.successor === true;
        const execution = input.workExecution && (typeof module!=='undefined'&&module.exports?require('./work-execution.js'):root.BookmarkWorkExecution)?.normalize(input.workExecution);
        const supplemental = successor && recoverableWorkSupplementalActivity(activity,saved) && execution &&
          execution.route===bookmark.id && execution.messageId===input.messageId && execution.userMessageId===saved.userMessageId &&
          execution.userMessageId===input.userMessageId && JSON.stringify(execution)===JSON.stringify(source.workExecution);
        const userCompletion = successor && recoverableWorkUserActivity(activity,saved) && input.userMessageId === saved.userMessageId || supplemental;
        const activityGap = successor && recoverableWorkActivityGap(activity,saved) && source.activityTurnId === activity.messageId.slice(5,-10);
        const unbound = successor && reloadedUnboundWork(activity,saved,source.documentId) &&
          input.messageId === `work-${source.confirmedTurnId}-assistant`;
        const eligible = successor ? (recoverableBoundActivity(activity,saved) || activityGap || userCompletion || unbound) &&
          (activity.source.tabId === input.sourceTabId || sameActivity(activity,source.departedActivity)) :
          replacedUnboundActivity(activity,saved,input.sourceTabId,source.documentId);
        if (!eligible || !source.documentId || !source.browserDocumentId ||
            !sameActivity(activity,input.activityBasis) || input.baseRevision !== saved.revision)
          return {accepted:false, current:bookmark, reason:'activity-stale-source'};
        const sameDocument = source.documentId === activity.source.documentId;
        if (sameDocument !== (source.browserDocumentId === activity.source.browserDocumentId) ||
            sameDocument && (!successor || activity.source.tabId !== input.sourceTabId || evidence?.routeEpoch !== activity.source.routeEpoch ||
              userCompletion && !supplemental && (saved.marker?.documentId!==source.documentId || saved.marker.routeEpoch!==evidence.routeEpoch)))
          return {accepted:false, current:bookmark, reason:'activity-stale-source'};
        if (successor) {
          const pair = input.author === 'assistant' && input.phase === 'complete' && input.messageId !== saved.messageId &&
            (supplemental || !input.workExecution && new RegExp('^work-' + UUID + '-assistant$', 'i').test(input.messageId || '') &&
              input.userMessageId === input.messageId.replace(/-assistant$/, '-user'));
          if (!pair || evidence?.documentId !== source.documentId) return {accepted:false,current:bookmark,reason:'unproven-message-order'};
          const association = supplemental ? {prior:saved,precedingMessageIds:[saved.messageId],evidence:{...evidence,
            ...(saved.marker?{basis:{generation:saved.marker.generation,approval:saved.marker.approval}}:{})}} : {};
          const result = reduceReply(saved, {...input,...association,userMessageIds:[saved.userMessageId,input.userMessageId]}, true);
          if (!result.accepted) return {...result,current:bookmark};
          const current = {...bookmark,replyState:result.current};
          if (activityGap && activity.messageId !== input.messageId) current.replyState = {...result.current,
            retiredMessageIds:[...new Set([...(result.current.retiredMessageIds||[]),activity.messageId,activity.messageId.replace(/-assistant$/, '-user')])].slice(-256)};
          delete current.activity;
          return {...result,current};
        }
        if (!['author','phase','messageId','userMessageId'].every(k => input[k] === saved[k]))
          return {accepted:false,current:bookmark,reason:'activity-stale-source'};
        // The saved reply itself was correct. Advance its revision to retire only the old overlay.
        const current = {...bookmark, replyState:{...saved, revision:saved.revision+1}};
        delete current.activity;
        return {accepted:true, current, reason:'accepted'};
      }
      if (input.executionSource) {
        const saved=bookmark.replyState,source=input.executionSource;
        const execution=(typeof module!=='undefined'&&module.exports?require('./work-execution.js'):root.BookmarkWorkExecution)?.normalize(input.workExecution);
        if (activity || !workSupplementalReply(saved) || saved.author!=='assistant' || !execution ||
            execution.route!==bookmark.id || execution.messageId!==input.messageId || execution.userMessageId!==saved.userMessageId ||
            input.userMessageId!==saved.userMessageId || input.author!=='assistant' || input.phase!=='complete' ||
            JSON.stringify(execution)!==JSON.stringify(source.proof) || JSON.stringify(source.basis)!==JSON.stringify(saved))
          return {accepted:false,current:bookmark,reason:'unproven-message-order'};
        const result=reduceReply(saved,{...input,prior:saved,precedingMessageIds:[saved.messageId],userMessageIds:[saved.userMessageId],
          evidence:{...evidence,...(saved.marker?{basis:{generation:saved.marker.generation,approval:saved.marker.approval}}:{})}},true);
        return {...result,current:result.accepted?{...bookmark,replyState:result.current}:bookmark};
      }
      const oldUser=proof && `work-${proof.predecessorTurnId}-user`;
      const retire=activity && ['running','unresolved'].includes(activity.phase) && activity.messageId && evidence &&
        proof?.adapter==='work-successor-v1' && proof.route===bookmark.id && proof.predecessorId===activity.messageId &&
        /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(proof.predecessorTurnId||'') &&
        input.author==='assistant' && input.phase==='complete' && input.messageId!==activity.messageId &&
        proof.messageId===input.messageId && proof.userMessageId===input.userMessageId && input.userMessageId!==oldUser &&
        /^work-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}-assistant$/i.test(input.messageId||'') &&
        input.userMessageId===input.messageId.replace(/-assistant$/,'-user') &&
        Array.isArray(input.userMessageIds) && input.userMessageIds.indexOf(oldUser)>=0 &&
        input.userMessageIds.indexOf(input.userMessageId)>input.userMessageIds.indexOf(oldUser) &&
        sameActivity(activity,input.activityBasis) &&
        (proof.sourceTabId===activity.source.tabId || sameActivity(activity,proof.departedSource));
      const result = reduceReply(bookmark.replyState,input,Boolean(retire));
      if (!result.accepted) return {...result,current:bookmark};
      const current={...bookmark,replyState:result.current};
      if (retire) {
        delete current.activity;
        current.replyState={...result.current,retiredMessageIds:[...new Set([...(result.current.retiredMessageIds||[]),activity.messageId,oldUser])].slice(-256)};
        return {...result,current};
      }
      // A committed new user starts the next interaction. Arbitrary old assistant
      // receipts cannot take ownership from an independently confirmed execution.
      const priorUser=bookmark.replyState?.userMessageId, nextUser=result.current.userMessageId;
      const successor=priorUser && nextUser && priorUser!==nextUser &&
        input.userMessageIds.indexOf(priorUser)>=0 && input.userMessageIds.indexOf(nextUser)>input.userMessageIds.indexOf(priorUser);
      const witnessedActivity=bookmark.activity && ['instance','generation','approval','revision'].every(k=>input.activityBasis?.[k]===bookmark.activity[k]);
      // A witnessed unbound execution can receive its identity from an accepted
      // completed successor in the same document. Keep its control lifetime:
      // clearing it here would turn a still-mounted Stop into a new execution.
      const bindCompleted=activity && !activity.messageId && ['running','unresolved'].includes(activity.phase) &&
        successor && result.current.author==='assistant' && result.current.phase==='complete' &&
        input.completedTurn?.route===bookmark.id && input.completedTurn.turnId &&
        result.current.messageId===`work-${input.completedTurn.turnId}-assistant` &&
        result.current.userMessageId===`work-${input.completedTurn.turnId}-user` &&
        sameActivity(activity,input.activityBasis) && input.sourceTabId===activity.source.tabId &&
        evidence?.documentId===activity.source.documentId && evidence.routeEpoch===activity.source.routeEpoch;
      if(bindCompleted){
        current.activity={...activity,messageId:result.current.messageId,revision:activity.revision+1,baseReplyRevision:result.current.revision};
        return {...result,current};
      }
      // History can catch up after execution has already started. Its own bound
      // assistant is not a successor execution and must keep the accepted receipt.
      const sameExecution=witnessedActivity && result.current.author==='assistant' &&
        bookmark.activity.messageId && bookmark.activity.messageId===result.current.messageId;
      if (bookmark.activity && (result.current.author==='user' || successor) && !sameExecution) delete current.activity;
      else if (bookmark.activity && !witnessedActivity)
        return {accepted:false,current:bookmark,reason:'activity-instance-required'};
      return {...result,current};
    }
    const previous=bookmark.activity, keep=reason=>({accepted:false,current:bookmark,reason});
    const source=input.source, proof=input.proof;
    if (!source || !['composer-form-v1','bound-reply-v1'].includes(proof?.adapter) || proof.route !== bookmark.id) return keep('activity-unproven-source');
    if (proof.adapter==='bound-reply-v1' &&
        (!boundReplySource(previous,bookmark.replyState,source,proof.head,proof.replyId) || input.messageId!==proof.head ||
          input.phase==='awaiting_permission' && !(proof.permission===true && proof.currentControl===true) ||
          input.instance!==previous.instance && input.phase!=='awaiting_permission'))
      return keep('activity-unproven-source');
    if(previous && input.baseRevision===previous.revision-1 && input.baseReplyRevision===previous.baseReplyRevision &&
        input.baseReplyRevision===(bookmark.replyState?.revision||0) &&
        ['phase','instance','messageId','permissionToken','permissionMessageId'].every(k=>(input[k]??null)===(previous[k]??null)) &&
        ['tabId','browserDocumentId','documentId','routeEpoch','sequence'].every(k=>source[k]===previous.source[k]))
      return keep('activity-replay');
    if (input.baseRevision !== (previous?.revision || 0) || input.baseReplyRevision !== (bookmark.replyState?.revision || 0)) return keep('activity-stale-revision');
    // A current Work request may be rendered inside a retired turn after a
    // follow-up. Keep the request's display identity separate from the reply
    // identity; it provides no authority to complete that older reply.
    if (input.permissionMessageId) {
      const history=bookmark.replyState, turn=proof.permissionTurnId;
      if (input.phase!=='awaiting_permission' || proof.permission!==true || proof.currentControl!==true ||
          !new RegExp('^'+UUID+'$','i').test(turn||'') || proof.replyId!==`work-${turn}-assistant` ||
          input.permissionMessageId!==proof.head || !workSupplementalReply(history) || history.userMessageId===`work-${turn}-user` ||
          (input.messageId||null)!==(previous?.messageId||null) ||
          previous?.messageId && previous.messageId!==history.userMessageId.replace(/-user$/,'-assistant')) return keep('activity-unproven-permission');
    }
    if(input.messageId && bookmark.replyState?.retiredMessageIds?.includes(input.messageId))return keep('activity-retired-message');
    const continuing=previous?.instance===input.instance;
    if (continuing) {
      const sameSource=['tabId','browserDocumentId','documentId','routeEpoch'].every(k=>source[k]===previous.source[k]);
      const recovery=proof.recovery && ['instance','revision','generation','approval'].every(k=>proof.recovery[k]===previous[k]);
      // A reload or a departed recovery tab may leave the same execution behind.
      // The background verifies departure through commit; the exact activity and
      // completed output must still match before another page can finish it.
      const departedSource=proof.departedSource && sameActivity(previous,proof.departedSource);
      const backgroundCompletion=(source.tabId===previous.source.tabId || departedSource) && input.phase==='complete' &&
        proof.complete===true && proof.output===true && proof.active===false && proof.currentControl===false;
      const turn=input.phase==='awaiting_permission'?proof.permissionTurnId:proof.primaryTurnId;
      const reopened=departedSource && proof.soleOpenChat===true && proof.adapter==='composer-form-v1' &&
        source.tabId!==previous.source.tabId && proof.currentControl===true && proof.complete===false &&
        new RegExp('^'+UUID+'$','i').test(turn||'') && proof.replyId==='work-'+turn+'-assistant' &&
        proof.head===previous.messageId && bookmark.replyState?.messageId===proof.replyId &&
        bookmark.replyState.userMessageId==='work-'+turn+'-user' && bookmark.replyState.phase==='generating' &&
        (input.phase==='running' && proof.active===true && !proof.permission ||
         input.phase==='awaiting_permission' && proof.permission===true);
      const reacquire=!sameSource && (source.current===true && source.tabId===previous.source.tabId || backgroundCompletion || recovery || reopened) &&
        ['running','unresolved'].includes(previous.phase) && (input.phase==='complete' || proof.currentControl===true && ['running','awaiting_permission'].includes(input.phase)) && previous.messageId &&
        proof.currentHead===previous.messageId && input.messageId===previous.messageId && proof.reacquire===true;
      if ((!sameSource && !reacquire) || sameSource && source.sequence <= previous.source.sequence) return keep('activity-stale-source');
      if (!input.basis || !['instance','revision','generation','approval'].every(k=>input.basis[k]===previous[k])) return keep('activity-stale-instance');
      if(previous.messageId && input.messageId && previous.messageId!==input.messageId)return keep('activity-message-mismatch');
      if (previous.phase==='awaiting_permission' && input.phase!=='awaiting_permission' && input.permissionResolved!==previous.permissionToken)
        return keep('activity-permission-unresolved');
      if (input.phase==='complete' && !(input.completion?.instance===previous.instance && input.completion.output===true &&
          input.completion.messageId && input.completion.messageId===input.messageId &&
          (!previous.messageId || input.messageId===previous.messageId))) return keep('activity-unproven-completion');
      if (previous.phase==='complete' && input.phase!=='complete') return keep('activity-ended-instance');
    } else if (proof.currentControl!==true || !['running','awaiting_permission'].includes(input.phase) ||
        (source.current!==true && !newBackgroundRun(bookmark, input)))
      return keep('activity-current-control-required');
    if (input.phase==='awaiting_permission' && !input.permissionToken) return keep('activity-permission-identity-required');
    let activity;
    try { activity=normalizeActivity({schema:1,phase:input.phase,instance:input.instance,revision:(previous?.revision||0)+1,
      generation:continuing?previous.generation:(previous?.generation||0)+1,
      approval:input.phase==='awaiting_permission' && (!continuing || previous.permissionToken!==input.permissionToken)?(previous?.approval||0)+1:previous?.approval||0,
      baseReplyRevision:input.baseReplyRevision,source,messageId:input.messageId||(continuing?previous?.messageId:undefined),
      permissionToken:input.phase==='awaiting_permission'?input.permissionToken:undefined,
      permissionMessageId:input.permissionMessageId,branch:input.branch}); }
    catch { return keep('activity-invalid'); }
    return {accepted:true,current:{...bookmark,activity},reason:'accepted'};
  }
  function awaitingReply(bookmark) { return markerState(bookmark).marker === 'red'; }
  function awaitingPermission(bookmark) {
    return markerState(bookmark).marker === 'green';
  }
  function replyCounts(state) {
    const counts = new Map();
    for (const b of state.bookmarks) if (awaitingReply(b)) counts.set(b.categoryId, (counts.get(b.categoryId) || 0) + 1);
    return counts;
  }
  function normalizeEvidence(value, source) {
    if (value?.schema!==1 || typeof value.documentId!=='string' || !value.documentId || value.documentId.length>160 ||
        !Number.isSafeInteger(value.routeEpoch) || !Number.isSafeInteger(value.sequence) || value.sequence<1) return null;
    if (source && (source.documentId!==value.documentId || source.routeEpoch!==value.routeEpoch)) return null;
    const basis=value.basis;
    return {schema:1,documentId:source?.documentId||value.documentId,routeEpoch:source?.routeEpoch??value.routeEpoch,sequence:value.sequence,
      basis:basis && Number.isSafeInteger(basis.generation) && Number.isSafeInteger(basis.approval)?
        {generation:basis.generation,approval:basis.approval}:null,
      ...(typeof value.permissionToken==='string'&&value.permissionToken.length<=160?{permissionToken:value.permissionToken}:{}),
      ...(value.permissionTransition==='new-request'?{permissionTransition:'new-request'}:{}),
      ...(value.interaction==='resume'?{interaction:'resume'}:{})};
  }
  // Pure session reducer: storage, receiver health and presentation are effects,
  // never alternate authorities for the accepted business transition.
  function reduceReply(previous, input, reconcileActivity = false) {
    const keep = reason => ({ accepted: false, current: previous || null, reason });
    if (!Number.isSafeInteger(input.baseRevision) || input.baseRevision < 0 ||
        !Array.isArray(input.userMessageIds) || input.userMessageIds.length > 8192 ||
        input.precedingMessageIds != null && (!Array.isArray(input.precedingMessageIds) || input.precedingMessageIds.length > 8192))
      throw new Error('观测版本无效。');
    const next = normalizeReplyState({ ...input, marker: undefined, retiredMessageIds: undefined, revision: (previous?.revision || 0) + 1 });
    const users = input.userMessageIds.map(messageId), preceding = (input.precedingMessageIds || []).map(messageId);
    const evidence = normalizeEvidence(input.evidence);
    const same = (a, b, fields = ['author','phase','messageId','userMessageId']) => a && b && fields.every(k => (a[k] ?? null) === (b[k] ?? null));
    const basis = input.prior, stamp = previous?.marker;
    const witnessed = basis?.revision === previous?.revision && same(basis, previous) &&
      (!stamp || evidence?.basis?.generation === stamp.generation && evidence?.basis?.approval === stamp.approval);
    const sameMessage = Boolean(next.messageId && next.messageId === previous?.messageId && next.userMessageId === previous?.userMessageId);
    const sameUser = Boolean(next.userMessageId && next.userMessageId === previous?.userMessageId);
    const boundUser = previous && !previous.userMessageId && next.userMessageId && users.includes(next.userMessageId) &&
      next.messageId && next.messageId === previous.messageId && next.author === previous.author;
    const edge = previous?.userMessageId && next.userMessageId && previous.userMessageId !== next.userMessageId &&
      users.indexOf(previous.userMessageId) >= 0 && users.indexOf(next.userMessageId) > users.indexOf(previous.userMessageId);
    const follows = sameUser && previous?.messageId && preceding.includes(previous.messageId);
    const completedSuccessor = follows && next.phase==='complete' && previous?.phase==='complete' &&
      basis?.messageId && preceding.includes(basis.messageId) && basis.userMessageId===previous.userMessageId &&
      stamp && evidence?.basis?.generation===stamp.generation && evidence.basis.approval===stamp.approval;
    const baseline=input.initialBaseline;
    // A first-read checkpoint can finish an already cleared episode. It grants
    // no permission-exit or new-generation authority, and cannot move to a later
    // approval revision after a coalesced storage notification.
    const freshCompletion=previous?.phase==='unknown' && next.phase==='complete' && next.author==='assistant' &&
      (sameMessage||follows) && same(baseline,previous) && baseline.revision===previous.revision &&
      baseline.observedAt===previous.observedAt && (Number.isFinite(baseline.documentStartedAt) && baseline.documentStartedAt>=0 && baseline.documentStartedAt<=Number.MAX_SAFE_INTEGER) &&
      baseline.documentStartedAt>=previous.observedAt && baseline.documentId===evidence?.documentId &&
      (!stamp || baseline.marker?.generation===stamp.generation && baseline.marker?.approval===stamp.approval);
    const completed=input.completedTurn;
    const historyCompletion=previous?.author==='assistant' && previous.phase==='complete' && !previous.userMessageId &&
      next.author==='assistant' && next.phase==='complete' && completed?.route===input.id && completed.actions===true &&
      /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(completed.turnId||'') &&
      next.messageId==='work-'+completed.turnId+'-assistant' && next.userMessageId==='work-'+completed.turnId+'-user' && users.includes(next.userMessageId) &&
      completed.predecessorId===previous.messageId && previous.messageId!==next.messageId &&
      same(baseline,previous) && baseline.revision===previous.revision && baseline.observedAt===previous.observedAt &&
      (Number.isFinite(baseline.documentStartedAt) && baseline.documentStartedAt>=0 && baseline.documentStartedAt<=Number.MAX_SAFE_INTEGER) && baseline.documentStartedAt>=previous.observedAt && baseline.documentId===evidence?.documentId &&
      (!stamp || baseline.marker?.generation===stamp.generation && baseline.marker?.approval===stamp.approval);
    // The saved Work assistant must still be present before the mounted new user.
    // This supplies an ordered anchor without inventing a missing user DOM node.
    // An unanchored complete tail, sample time, or composer alone grants nothing.
    const orderedCompletion=previous?.author==='assistant' && previous.phase==='generating' &&
      /^work-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}-assistant$/i.test(previous.messageId||'') &&
      previous.userMessageId===previous.messageId.replace(/-assistant$/,'-user') &&
      next.author==='assistant' && next.phase==='complete' && completed?.route===input.id && completed.composer===true &&
      /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(completed.turnId||'') &&
      next.messageId==='work-'+completed.turnId+'-assistant' && next.userMessageId==='work-'+completed.turnId+'-user' &&
      users.includes(next.userMessageId) && completed.predecessorId===previous.messageId && previous.messageId!==next.messageId &&
      same(baseline,previous) && baseline.revision===previous.revision && baseline.observedAt===previous.observedAt &&
      Number.isFinite(baseline.documentStartedAt) && baseline.documentStartedAt>=previous.observedAt &&
      baseline.documentStartedAt<=Number.MAX_SAFE_INTEGER && baseline.documentId===evidence?.documentId &&
      (!stamp || baseline.marker?.generation===stamp.generation && baseline.marker?.approval===stamp.approval);
    const permissionIdentity = sameMessage || stamp?.permissionToken && evidence?.permissionToken === stamp.permissionToken;
    if (stamp && !evidence) return keep('missing-instance-evidence');
    if (!reconcileActivity && same(previous, next) && previous.observedAt === next.observedAt &&
        (!stamp || evidence?.documentId === stamp.documentId && evidence.sequence === stamp.sequence && evidence.routeEpoch === stamp.routeEpoch))
      return keep('unchanged'); // Retry of the exact accepted event, not a revision rebase.
    if (input.baseRevision !== (previous?.revision || 0)) return keep(previous ? 'stale-revision' : 'uninitialized-revision');
    if (evidence && (!evidence.documentId || !Number.isSafeInteger(evidence.sequence) || evidence.sequence < 1 ||
        !Number.isSafeInteger(evidence.routeEpoch))) return keep('invalid-source-evidence');
    if (stamp && evidence?.documentId === stamp.documentId && evidence.routeEpoch === stamp.routeEpoch &&
        evidence.sequence <= stamp.sequence && (!same(previous, next) || reconcileActivity)) return keep('stale-source-sequence');
    if (previous) {
      if (next.observedAt < previous.observedAt) return keep('older-observation');
      // Matching fields are idempotent, but never grant an unseen generation or
      // approval episode to a collector merely because it read a newer revision.
      const replacement = next.phase === 'awaiting_permission' && stamp?.permissionToken && evidence?.permissionToken !== stamp.permissionToken;
      if (replacement && !(witnessed && evidence?.permissionTransition === 'new-request' && evidence.permissionToken))
        return keep('unwitnessed-permission-instance');
      if (same(previous, next) && !replacement) {
        if (stamp && evidence && (evidence.basis?.generation !== stamp.generation || evidence.basis?.approval !== stamp.approval))
          return keep('unwitnessed-instance');
        if (!reconcileActivity) return keep('unchanged');
      }
      if ((previous.retiredMessageIds || []).some(id => id === next.messageId || id === next.userMessageId))
        return keep('retired-identity');
      if (next.author === 'user' && (!next.messageId || next.userMessageId === previous.userMessageId)) return keep('answered-user');
      if (previous.userMessageId && !sameUser && !edge && !orderedCompletion) return keep('missing-user-ancestry');
      if (next.phase === 'unknown' && !(previous.phase === 'awaiting_permission' && witnessed && permissionIdentity && input.permissionCleared))
        return keep('unknown-unproven');
      if (previous.phase === 'awaiting_permission' && !edge &&
          !(witnessed && permissionIdentity && (!stamp?.permissionToken || evidence?.permissionToken === stamp.permissionToken || replacement)))
        return keep('unwitnessed-permission-exit');
      if (previous.author === 'assistant' && previous.phase === 'complete' && !edge &&
          !(sameMessage && witnessed) && !completedSuccessor && !historyCompletion && !(follows && witnessed && evidence?.interaction === 'resume'))
        return keep('unwitnessed-restart');
      if (previous.phase === 'unknown' && !edge && !freshCompletion && !(witnessed && (sameMessage || follows)))
        return keep('unwitnessed-continuation');
      if (stamp && previous.phase === 'generating' && next.phase === 'complete' && !edge && !witnessed && !orderedCompletion)
        return keep('unwitnessed-generation-end');
      if (!edge && !sameMessage && !follows && !boundUser && !historyCompletion && !orderedCompletion && !(permissionIdentity && witnessed) && !(previous.author === 'user' && sameUser))
        return keep('unproven-message-order');
    } else if (next.phase === 'unknown') return keep('unknown-unproven');
    const newGeneration = !previous || edge || historyCompletion || orderedCompletion || previous.author === 'user' && next.author !== 'user' ||
      previous.phase === 'complete' && next.phase !== 'complete';
    if (evidence) {
      const approval = next.phase === 'awaiting_permission' ?
        previous?.phase === 'awaiting_permission' && evidence.permissionToken === stamp?.permissionToken ? stamp?.approval || previous.revision : next.revision : stamp?.approval || 0;
      next.marker = { schema: 1, generation: newGeneration ? next.revision : stamp?.generation || previous.revision,
        approval, documentId: evidence.documentId, routeEpoch: evidence.routeEpoch, sequence: evidence.sequence,
        ...(next.phase === 'awaiting_permission' ? { permissionToken: evidence.permissionToken ||
          stamp?.permissionToken || evidence.documentId + ':' + next.revision } : {}) };
    }
    const retired = [...new Set([...(previous?.retiredMessageIds || []),
      previous?.messageId !== next.messageId && previous?.author !== 'user' ? previous?.messageId : null,
      previous?.userMessageId !== next.userMessageId ? previous?.userMessageId : null].filter(Boolean))].slice(-256);
    if (retired.length) next.retiredMessageIds = retired;
    return { accepted: true, current: next, reason: 'accepted' };
  }
  function observeReply(state, input, decision = () => {}) {
    if (typeof decision !== 'function') decision = () => {};
    const b = state.bookmarks.find(b => b.id === input.id && b.kind === 'chatgpt');
    if (!b) { decision('not-bookmarked'); return state; }
    const result = reduceSession(b, input);
    decision(result.reason);
    return result.accepted ? { ...state, bookmarks: state.bookmarks.map(item => item === b ?
      result.current : item) } : state;
  }
  function conversationActivity(item) {
    return item.lastConversationAt ?? item.activityAt ?? null;
  }
  function sortedBookmarks(state, category = 'all', query = '') {
    const term = query.trim().toLocaleLowerCase();
    if (category === REMOVED) return (state.archive || []).filter(item =>
      item.title.toLocaleLowerCase().includes(term) || item.url.toLocaleLowerCase().includes(term) || item.categoryName.toLocaleLowerCase().includes(term))
      .sort((first, second) => second.removedAt - first.removedAt || first.id.localeCompare(second.id));
    return state.bookmarks.filter(b => (category === 'all' || b.categoryId === (category === 'unfiled' ? null : category)) && b.title.toLocaleLowerCase().includes(term))
      .sort((a, b) => (conversationActivity(b) ?? -1) - (conversationActivity(a) ?? -1) || b.createdAt - a.createdAt || a.id.localeCompare(b.id));
  }
  function sortedCategories(state) {
    return [...state.categories];
  }
  const api = { VERSION, REMOVED, emptyState, demoState, demoLink, isConversation, label, normalizeURL, normalizeDotsURL, isDotsPage, normalizeDotsBinding, normalizeArchive, mergeArchive, normalizeState, addBookmark, updateBookmark, moveBookmark, removeBookmark, createCategory, reorderCategory, renameCategory, deleteCategory, createProject, joinProject, renameProject, dissolveProject, detachBookmark, mergeImport, sortedBookmarks, sortedCategories, conversationActivity, normalizeReplyState, observeReply, awaitingReply, awaitingPermission, replyCounts };
  Object.assign(api, { archiveCategory, editArchive, restoreArchive, sameActivity, boundReplySource, canSelectReply, departedUnboundActivity, replacedUnboundActivity, recoverableBoundActivity, recoverableWorkActivityGap, recoverableWorkUserActivity, recoverableWorkSupplementalActivity, reloadedUnboundWork, workSupplementalReply, sessionReceiptMatches, markerState, permissionViewKey, reduceReply, reduceSession, normalizeActivity, normalizeEvidence });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BookmarkModel = Object.freeze(api);
})(globalThis);
