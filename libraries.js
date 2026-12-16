(function (root) {
  'use strict';

  const KEY = 'sessionBookmarksLibraries';
  const DEFAULT_ID = 'default';
  const PREFIX = 'sessionBookmarksLibrary:';
  const globalKeys = new Set([KEY, 'sessionBookmarksAutoGroup', 'sessionBookmarksManualPro',
    'sessionBookmarksOnboarding', 'sessionBookmarksTutorialTab', 'sessionBookmarksDotsGuide', 'sessionBookmarksDailyStats']);
  const initial = () => ({ activeId: DEFAULT_ID, revision: 0, items: [{ id: DEFAULT_ID, name: '默认库' }] });
  const validId = id => typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id);

  function normalize(value) {
    if (!value || !Array.isArray(value.items)) return initial();
    const result = initial();
    const ids = new Set([DEFAULT_ID]);
    for (const item of value.items) {
      if (!validId(item?.id) || ids.has(item.id) || typeof item.name !== 'string' || !item.name.trim()) continue;
      ids.add(item.id);
      result.items.push({ id: item.id, name: item.name });
    }
    if (ids.has(value.activeId)) result.activeId = value.activeId;
    if (Number.isSafeInteger(value.revision) && value.revision > 0) result.revision = value.revision;
    return result;
  }

  function change(current, action, payload) {
    if (action === 'library-create') {
      const name = typeof payload?.name === 'string' ? payload.name.trim() : '';
      if (!name || name.length > 80) throw Error('请输入 1 至 80 个字符的收藏库名称。');
      if (current.items.some(item => item.name === name)) throw Error('已存在同名收藏库。');
      const id = crypto.randomUUID();
      return { activeId: id, revision: current.revision + 1, items: [...current.items, { id, name }] };
    }
    if (!current.items.some(item => item.id === payload?.id)) throw Error('收藏库不存在。');
    return payload.id === current.activeId ? current : { ...current, activeId: payload.id, revision: current.revision + 1 };
  }

  function key(id, name) {
    return id === DEFAULT_ID || globalKeys.has(name) ? name : `${PREFIX}${id}:${name}`;
  }

  function forArea(area, id) {
    if (!area || id === DEFAULT_ID) return area;
    return {
      async get(input) {
        const keys = typeof input === 'string' ? [input] : input;
        const values = await area.get(keys.map(name => key(id, name)));
        return Object.fromEntries(keys.filter(name => Object.hasOwn(values, key(id, name))).map(name => [name, values[key(id, name)]]));
      },
      set(values) {
        return area.set(Object.fromEntries(Object.entries(values).map(([name, value]) => [key(id, name), value])));
      }
    };
  }

  function changesFor(changes, id) {
    const prefix = `${PREFIX}${id}:`;
    const visible = {};
    for (const [name, change] of Object.entries(changes)) {
      if (globalKeys.has(name) || (id === DEFAULT_ID && !name.startsWith(PREFIX))) visible[name] = change;
      else if (name.startsWith(prefix)) visible[name.slice(prefix.length)] = change;
    }
    return visible;
  }

  function collectionChanged(changes, names) {
    return Object.keys(changes).some(name => names.includes(name) ||
      name.startsWith(PREFIX) && names.includes(name.slice(name.lastIndexOf(':') + 1)));
  }

  const api = { KEY, DEFAULT_ID, normalize, change, forArea, changesFor, collectionChanged };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BookmarkLibraries = api;
})(globalThis);
