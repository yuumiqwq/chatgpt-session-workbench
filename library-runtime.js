(function (root) {
  'use strict';
  const L = root.BookmarkLibraries;
  const browserEvents = {
    runtime: ['onMessage', 'onInstalled', 'onStartup'],
    storage: ['onChanged'],
    alarms: ['onAlarm'],
    tabs: ['onActivated', 'onAttached', 'onCreated', 'onDetached', 'onRemoved', 'onReplaced', 'onUpdated'],
    windows: ['onBoundsChanged', 'onCreated', 'onFocusChanged', 'onRemoved']
  };
  const activeMethods = {
    tabs: ['create', 'group', 'reload', 'sendMessage', 'update'],
    windows: ['create', 'update'], tabGroups: ['update'], alarms: ['clear', 'create'],
    runtime: ['sendMessage'], scripting: ['executeScript'], sidePanel: ['close']
  };

  function start(browser, createWorkbench) {
    let registry = L.normalize();
    let ready = false;
    let loading;
    let changes = Promise.resolve();
    let pendingSwitches = 0;
    let current;
    const workbenches = new Map();
    const panel = sender => sender?.id === browser.runtime.id && sender.url === browser.runtime.getURL('panel.html');
    const changingLibrary = message => ['library-create', 'library-select'].includes(message?.action);
    const panels = new Map();
    const panelVisibility = new Map();
    const hasVisiblePanel = windowId => [...panelVisibility.values()].some(item => item.visible && item.windowId === windowId);
    let panelSequence = 0;
    const collectionLifecycle = root.BookmarkCollectionLifecycle.createService({ browser, repository: {
      dispatch(...args) { return current.workbench.openedArchive.dispatch(...args); }
    } });

    browser.runtime.onConnect.addListener(port => {
      if (port.name !== 'session-bookmarks-panel' || !panel(port.sender)) return;
      const order = ++panelSequence;
      let windowId, disconnected = false;
      const notify = () => void loading.then(() => current.workbench.notifyTutorial(windowId));
      port.onMessage.addListener(message => {
        if (disconnected || !Number.isInteger(message?.windowId) || message.windowId < 0 ||
            (windowId !== undefined && windowId !== message.windowId)) return;
        windowId = message.windowId;
        const previous = panelVisibility.get(port);
        const visible = message.visible === true;
        panelVisibility.set(port, { windowId, visible });
        if (!previous || previous.visible !== visible) notify();
        if (!previous) {
          try { port.postMessage?.({ channel: 'session-bookmarks-panel', action: 'ready', windowId }); }
          catch { /* A replacement port will register again. */ }
        }
        if ((panels.get(windowId)?.order ?? 0) > order || (message.libraryRevision ?? 0) !== registry.revision) return;
        const categoryId = typeof message.categoryId === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(message.categoryId) &&
          !['all', 'unfiled'].includes(message.categoryId) ? message.categoryId : null;
        panels.set(windowId, { port, categoryId, order });
      });
      port.onDisconnect.addListener(() => {
        disconnected = true;
        panelVisibility.delete(port);
        if (windowId !== undefined && ![...panelVisibility.values()].some(item => item.windowId === windowId))
          void loading.then(() => current.workbench.tutorialTabs.releaseWindow(windowId)).catch(() => {});
        if (windowId !== undefined) notify();
        if (panels.get(windowId)?.port === port) panels.delete(windowId);
      });
    });

    function deliver(namespace, event, args) {
      if (namespace === 'runtime' && event === 'onMessage') {
        const [message, sender, respond] = args;
        if (panel(sender) && message?.channel === 'session-bookmarks') {
          if (changingLibrary(message)) {
            pendingSwitches++;
            const operation = changes.then(async () => {
              const updated = L.change(registry, message.action, message.payload);
              if (updated !== registry) {
                await browser.storage.local.set({ [L.KEY]: updated });
                activate(updated);
              }
              return registry;
            }).finally(() => { pendingSwitches--; });
            changes = operation.catch(() => {});
            operation.then(value => respond({ ok: true, registry: value }), error => respond({ ok: false, error: error.message }));
            return true;
          }
          if ((message.libraryRevision ?? 0) !== registry.revision) {
            respond({ ok: false, error: '收藏库已切换，请重试。' });
            return false;
          }
        }
      }
      const listeners = [...(current.events.get(`${namespace}.${event}`) || [])];
      if (namespace === 'storage' && event === 'onChanged') {
        const scoped = L.changesFor(args[0], registry.activeId);
        if (!Object.keys(scoped).length) return;
        args = [scoped, args[1]];
      }
      const responses = listeners.map(listener => listener(...args));
      return namespace === 'runtime' && event === 'onMessage' ? responses.includes(true) : Promise.all(responses);
    }

    function waitForMessage(args, barrier) {
      const [message, sender, respond] = args;
      void barrier.then(() => {
        let sent = false;
        const pending = deliver('runtime', 'onMessage', [message, sender, value => { sent = true; respond(value); }]);
        if (!sent && !pending) respond(undefined);
      });
      return true;
    }

    for (const [namespace, events] of Object.entries(browserEvents)) {
      for (const event of events) browser[namespace]?.[event]?.addListener((...args) => {
        if (namespace === 'runtime' && event === 'onMessage') {
          const [message, sender] = args;
          if (sender?.id !== browser.runtime.id || message?.channel === 'session-bookmarks' && !panel(sender)) return false;
          if (!ready) return waitForMessage(args, loading);
          if (pendingSwitches && !changingLibrary(message)) return waitForMessage(args, changes);
        }
        if (ready) return deliver(namespace, event, args);
        return loading.then(() => deliver(namespace, event, args));
      });
    }

    function create(id) {
      const events = new Map();
      const scoped = Object.create(browser);
      const inherit = namespace => {
        if (!browser[namespace]) return null;
        if (!Object.hasOwn(scoped, namespace)) Object.defineProperty(scoped, namespace, { value: Object.create(browser[namespace]) });
        return scoped[namespace];
      };
      for (const [namespace, names] of Object.entries(browserEvents)) {
        const target = inherit(namespace);
        for (const name of names) {
          if (!target?.[name]) continue;
          const listeners = new Set();
          events.set(`${namespace}.${name}`, listeners);
          Object.defineProperty(target, name, { value: {
            addListener(listener) { listeners.add(listener); }, removeListener(listener) { listeners.delete(listener); }
          } });
        }
      }
      for (const [namespace, names] of Object.entries(activeMethods)) {
        const target = inherit(namespace);
        for (const name of names) {
          if (!target) continue;
          Object.defineProperty(target, name, { get() {
            const method = browser[namespace][name];
            if (!method) return undefined;
            return (...args) => {
              if (registry.activeId === id) return method.apply(browser[namespace], args);
              if (namespace === 'alarms' || namespace === 'runtime') return Promise.resolve(false);
              return Promise.reject(Error('收藏库已切换。'));
            };
          } });
        }
      }
      for (const area of ['local', 'session']) Object.defineProperty(scoped.storage, area, { value: L.forArea(browser.storage[area], id) });
      return { events, workbench: createWorkbench(scoped, collectionLifecycle, { panels, panelVisibility, hasVisiblePanel }) };
    }

    function activate(updated) {
      const previous = ready ? registry.activeId : null;
      registry = updated;
      if (previous === updated.activeId) return;
      if (updated.revision) panels.clear();
      if (!workbenches.has(registry.activeId)) workbenches.set(registry.activeId, create(registry.activeId));
      current = workbenches.get(registry.activeId);
      ready = true;
      current.workbench.activate(previous !== null);
    }

    const defaultWorkbench = create(L.DEFAULT_ID);
    workbenches.set(L.DEFAULT_ID, defaultWorkbench);
    loading = browser.storage.local.get(L.KEY).then(values => activate(L.normalize(values[L.KEY])), () => activate(L.normalize()));
    return { ...defaultWorkbench.workbench, ready: loading };
  }

  root.BookmarkLibraryRuntime = { start };
})(globalThis);
