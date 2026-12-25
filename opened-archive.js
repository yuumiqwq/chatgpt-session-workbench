(function (root) {
  'use strict';
  const M = typeof module !== 'undefined' && module.exports ? require('./model.js') : root.BookmarkModel;
  const R = typeof module !== 'undefined' && module.exports ? require('./repository.js') : root.BookmarkRepository;
  const KEY = 'sessionBookmarksOpenedArchive';
  const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  function create({ browser, repository, isTemporary = () => false, onChanged = () => {} }) {
    let queue = Promise.resolve(), archiveIndex = null, archiveRevision = 0;
    const memory = {}, session = browser.storage.session || {
      async get() { return structuredClone(memory); }, async set(values) { Object.assign(memory, structuredClone(values)); }
    };
    // Edge shares the worker and storage.session between normal and InPrivate windows.
    function createScope(key) {
      const scope = { key, current: [] };
      const keyFor = name => name === 'sessionBookmarks' ? key : key + ':' + name;
      scope.storage = {
        async get(keys) {
          const names = [keys].flat(), values = await session.get(names.map(keyFor));
          return Object.fromEntries(names.filter(name => Object.hasOwn(values, keyFor(name))).map(name => [name, values[keyFor(name)]]));
        },
        async set(values) {
          await session.set(Object.fromEntries(Object.entries(values).map(([name, value]) => [keyFor(name), value])));
          if (values.sessionBookmarks) scope.current = values.sessionBookmarks.bookmarks;
          onChanged();
        }
      };
      scope.temporary = R.createRepository(scope.storage, { onProjection: onChanged });
      return scope;
    }
    const normal = createScope(KEY), privateScope = createScope(KEY + ':private');
    const scopeFor = incognito => incognito ? privateScope : normal;
    const serial = work => { const task = queue.then(work, work); queue = task.catch(() => {}); return task; };
    function pageId(tab) {
      if (!Number.isInteger(tab?.id)) return null;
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
        repository.dispatch('load', { activeOnly: true }), browser.tabs.query?.({}) || [], session.get([normal.key, privateScope.key])
      ]);
      const activeIds = new Set(active.bookmarks.map(b => b.id));
      const open = new Map([[normal, new Set()], [privateScope, new Set()]]);
      for (const tab of tabs) {
        const id = pageId(tab);
        if (id && !activeIds.has(id) && !isTemporary(tab)) open.get(scopeFor(tab.incognito)).add(id);
      }
      for (const [scope, ids] of open) {
        const before = M.normalizeState(saved[scope.key], { includeArchive: false }).state;
        const index = ids.size ? await archives() : new Map();
        const bookmarks = [...ids].filter(id => index.has(id)).sort().map(id => {
          const previous = before.bookmarks.find(b => b.id === id), link = index.get(id);
          return previous ? { ...previous, title: link.title, url: link.url } : {
            ...link, categoryId: null, projectId: null, createdAt: Date.now(), updatedAt: Date.now()
          };
        });
        const state = { ...M.emptyState(), bookmarks };
        if (!equal(before, state)) await scope.storage.set({ sessionBookmarks: state });
        scope.current = bookmarks;
      }
      return { active, tabs };
    }
    async function guard(scope, id, sourceTabId, authorize, commit) {
      if (authorize) await authorize(commit);
      const [{ state }, index, tab] = await Promise.all([
        repository.dispatch('load', { activeOnly: true }), archives(), browser.tabs.get(sourceTabId)
      ]);
      if (state.bookmarks.some(b => b.id === id) || !index.has(id) || pageId(tab) !== id || isTemporary(tab) || scopeFor(tab.incognito) !== scope)
        throw Error('opened-archive-source-changed');
    }
    async function dispatch(action, payload, authorizeDots, authorizeReply) {
      if (action === 'load') return serial(async () => {
        const { active } = await reconcile();
        const opened = scopeFor(payload?.incognito).current;
        return { state: { ...active, bookmarks: [...active.bookmarks, ...opened] }, rejected: 0, migrated: false };
      });
      const result = await repository.dispatch(action, payload, authorizeDots, authorizeReply);
      if (!['reply-check', 'reply-observe', 'activity-observe'].includes(action) || result.bookmarked)
        return { ...result, collectionMode: result.bookmarked ? 'bookmark' : 'none' };
      return serial(async () => {
        const { tabs } = await reconcile();
        const tab = tabs.find(t => t.id === payload.sourceTabId);
        const scope = scopeFor(tab?.incognito);
        if (!scope.current.some(b => b.id === payload.id)) return { ...result, collectionMode: 'none' };
        const verify = commit => guard(scope, payload.id, payload.sourceTabId, authorizeReply, commit);
        const observed = await scope.temporary.dispatch(action, payload, authorizeDots, verify);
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
    return { dispatch, sync, current: incognito => scopeFor(incognito).current,
      trackedTabs() {
        return serial(async () => {
          const { active, tabs } = await reconcile();
          const saved = new Set(active.bookmarks.filter(b => b.kind === 'chatgpt').map(b => b.id));
          return tabs.filter(tab => {
            const id = pageId(tab);
            return id && (saved.has(id) || !isTemporary(tab) && scopeFor(tab.incognito).current.some(b => b.id === id));
          });
        });
      },
      async readOpened(incognito) {
        const { sessionBookmarks } = await scopeFor(incognito).storage.get('sessionBookmarks');
        return M.normalizeState(sessionBookmarks, { includeArchive: false }).state.bookmarks;
      },
      snapshot(incognito) { return serial(async () => { await reconcile(); return scopeFor(incognito).current; }); },
      projections: incognito => [...repository.projections(), ...scopeFor(incognito).temporary.projections()],
      invalidateSource(id) { normal.temporary.invalidateSource(id); privateScope.temporary.invalidateSource(id); } };
  }
  const api = { KEY, create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.BookmarkOpenedArchive = api;
})(globalThis);
