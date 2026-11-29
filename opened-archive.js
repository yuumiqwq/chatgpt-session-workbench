(function (root) {
  'use strict';
  const M = typeof module !== 'undefined' && module.exports ? require('./model.js') : root.BookmarkModel;
  const R = typeof module !== 'undefined' && module.exports ? require('./repository.js') : root.BookmarkRepository;
  const KEY = 'sessionBookmarksOpenedArchive';
  const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  function create({ browser, repository, isTemporary = () => false, onChanged = () => {} }) {
    let queue = Promise.resolve(), archiveIndex = null, archiveRevision = 0, current = [];
    const memory = {}, session = browser.storage.session || {
      async get() { return structuredClone(memory); }, async set(values) { Object.assign(memory, structuredClone(values)); }
    };
    const keyFor = key => key === 'sessionBookmarks' ? KEY : KEY + ':' + key;
    const storage = {
      async get(keys) {
        const names = [keys].flat(), values = await session.get(names.map(keyFor));
        return Object.fromEntries(names.filter(key => Object.hasOwn(values, keyFor(key))).map(key => [key, values[keyFor(key)]]));
      },
      async set(values) {
        await session.set(Object.fromEntries(Object.entries(values).map(([key, value]) => [keyFor(key), value])));
        if (values.sessionBookmarks) current = values.sessionBookmarks.bookmarks;
        onChanged();
      }
    };
    const temporary = R.createRepository(storage, { onProjection: onChanged });
    const serial = work => { const task = queue.then(work, work); queue = task.catch(() => {}); return task; };
    function pageId(tab) {
      if (!Number.isInteger(tab?.id) || tab.incognito || isTemporary(tab)) return null;
      try { const link = M.normalizeURL(tab.pendingUrl || tab.url); return link.kind === 'chatgpt' ? link.id : null; }
      catch { return null; }
    }
    async function archives() {
      if (!archiveIndex) {
        const revision = archiveRevision;
        const result = await repository.dispatch('archive-load');
        if (revision !== archiveRevision) return archives();
        const index = new Map();
        for (const entry of result.archive || []) {
          try { const link = M.normalizeURL(entry.url); if (link.kind === 'chatgpt') index.set(link.id, { ...link, title: entry.title }); }
          catch {}
        }
        archiveIndex = index;
      }
      return archiveIndex;
    }
    async function reconcile() {
      const [{ state: active }, tabs, saved] = await Promise.all([
        repository.dispatch('load', { activeOnly: true }), browser.tabs.query?.({}) || [], storage.get('sessionBookmarks')
      ]);
      const activeIds = new Set(active.bookmarks.map(b => b.id));
      const openIds = new Set(tabs.map(pageId).filter(id => id && !activeIds.has(id)));
      const before = M.normalizeState(saved.sessionBookmarks, { includeArchive: false }).state;
      const index = openIds.size ? await archives() : new Map();
      const bookmarks = [...openIds].filter(id => index.has(id)).sort().map(id => {
        const previous = before.bookmarks.find(b => b.id === id), link = index.get(id);
        return previous ? { ...previous, title: link.title, url: link.url } : {
          ...link, categoryId: null, projectId: null, createdAt: Date.now(), updatedAt: Date.now()
        };
      });
      const state = { ...M.emptyState(), bookmarks };
      if (!equal(before, state)) await storage.set({ sessionBookmarks: state });
      current = state.bookmarks;
      return { active, state };
    }
    async function guard(id, sourceTabId, authorize, commit) {
      if (authorize) await authorize(commit);
      const [{ state }, index, tab] = await Promise.all([
        repository.dispatch('load', { activeOnly: true }), archives(), browser.tabs.get(sourceTabId)
      ]);
      if (state.bookmarks.some(b => b.id === id) || !index.has(id) || pageId(tab) !== id)
        throw Error('opened-archive-source-changed');
    }
    async function dispatch(action, payload, authorizeDots, authorizeReply) {
      if (action === 'load') return serial(async () => {
        const { active, state } = await reconcile();
        return { state: { ...active, bookmarks: [...active.bookmarks, ...state.bookmarks] }, rejected: 0, migrated: false };
      });
      const result = await repository.dispatch(action, payload, authorizeDots, authorizeReply);
      if (!['reply-check', 'reply-observe', 'activity-observe'].includes(action) || result.bookmarked)
        return { ...result, collectionMode: result.bookmarked ? 'bookmark' : 'none' };
      return serial(async () => {
        const { state } = await reconcile();
        if (!state.bookmarks.some(b => b.id === payload.id)) return { ...result, collectionMode: 'none' };
        const verify = commit => guard(payload.id, payload.sourceTabId, authorizeReply, commit);
        const observed = await temporary.dispatch(action, payload, authorizeDots, verify);
        return { ...observed, collectionMode: 'opened-archive' };
      });
    }
    function changed(changes, area) {
      if (area !== 'local' || !changes.sessionBookmarks && !changes.sessionBookmarksRemoved) return;
      if (changes.sessionBookmarksRemoved) { archiveIndex = null; archiveRevision++; }
      void sync().catch(() => {});
    }
    const sync = () => serial(reconcile);
    const schedule = () => { void sync().catch(() => {}); };
    browser.storage.onChanged?.addListener(changed);
    browser.tabs.onCreated?.addListener(schedule);
    browser.tabs.onRemoved?.addListener(schedule);
    browser.tabs.onReplaced?.addListener(schedule);
    browser.tabs.onUpdated?.addListener((id, changes) => { if (changes.url || changes.status === 'complete') schedule(); });
    return { dispatch, sync, current: () => current, async snapshot() { return (await sync()).state.bookmarks; },
      projections: () => [...repository.projections(), ...temporary.projections()],
      invalidateSource(id) { temporary.invalidateSource(id); } };
  }
  const api = { KEY, create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.BookmarkOpenedArchive = api;
})(globalThis);
