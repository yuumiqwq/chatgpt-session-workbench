'use strict';
(() => {
  if (window.top !== window || !globalThis.chrome?.runtime?.id) return;
  if (globalThis.__workbenchRecoveryURL) {
    const expectedURL = globalThis.__workbenchRecoveryURL; delete globalThis.__workbenchRecoveryURL;
    if (location.href !== expectedURL) return;
  }
  const VERSION = '0.4.85';
  const L = globalThis.BookmarkLibraries;
  const storageChanged = (changes, ...names) => L?.collectionChanged(changes, names) ?? names.some(name => Boolean(changes[name]));
  if (globalThis.__workbenchReceiver?.version === VERSION) {
    globalThis.__workbenchReceiver.ensure();
    return;
  }
  const receivers = [];
  const registerReceiver = listener => { receivers.push(listener); chrome.runtime.onMessage?.addListener(listener); };
  globalThis.__workbenchReceiver = { version: VERSION, ensure() {
    for (const listener of receivers) {
      chrome.runtime.onMessage?.removeListener?.(listener);
      chrome.runtime.onMessage?.addListener(listener);
    }
  } };
  const documentId = crypto.randomUUID();
  const documentStartedAt = Number.isFinite(globalThis.performance?.timeOrigin) ? globalThis.performance.timeOrigin : Date.now();
  const root = document.documentElement;
  root.setAttribute('data-workbench-version', VERSION);
  let loggedErrors = 0;
  const markerHistory = [];
  let markerCollector = () => null;
  function diagnose(stage, reason, observed, revision, gap) {
    root.setAttribute('data-workbench-stage', stage);
    root.setAttribute('data-workbench-reason', `${VERSION}:${reason}`);
    if (stage.endsWith('-error') || /storage-|rejected/.test(reason)) {
      root.setAttribute('data-workbench-result', `${VERSION}:${reason}`);
    }
    const event = { stage, reason: `${VERSION}:${reason}`, phase: observed?.phase, revision, ...(gap?{gap}:{}) };
    if (JSON.stringify(event) !== markerHistory.at(-1)?.key) {
      markerHistory.push({ ...event, at: Date.now(), key: JSON.stringify(event) });
      if (markerHistory.length > 16) markerHistory.shift();
    }
  }
  function failure(stage, error, fallback) {
    const code = /context invalidated/i.test(error?.message || '') ? 'context-invalidated' :
      /receiving end|message port|connection/i.test(error?.message || '') ? 'runtime-disconnected' : fallback;
    diagnose(stage, code);
    if (loggedErrors++ < 3) console.warn('[workbench reply]', { version: VERSION, stage, code });
  }
  diagnose('initializing', 'script-start');
  let rescanReply = async () => ({ initialized: false });
  let readHealth = () => ({id:null,documentId,routeEpoch:0,lastValidReadAt:null});
  let refreshPermissionView=()=>{};
  let selectCurrent = () => null;
  // Only trusted interaction with this document transfers a refresh-owned tab to the user.
  // Activation alone also occurs when a background window loses its other tabs.
  let refreshClaimed = false, refreshOwned = false;
  for (const name of ['pointerdown', 'keydown', 'wheel']) document.addEventListener(name, event => {
    if (!event.isTrusted || refreshClaimed || !refreshOwned && !/#workbench-refresh-[a-z0-9-]+$/.test(location.href)) return;
    refreshClaimed = true;
    void chrome.runtime.sendMessage({ channel: 'session-bookmarks-refresh', action: 'claim' })
      .then(result => { if (!result?.adopted) refreshClaimed = false; }, () => { refreshClaimed = false; });
  }, true);
  const safeToReload = () => {
    const D = BookmarkChatDOM, tail = D.reply(document);
    return tail?.phase === 'complete' && !D.generationActive(document) && !D.composerText(D.composer(document)).trim();
  };
  registerReceiver((message, sender, respond) => {
    if (message?.channel !== 'session-bookmarks-refresh' || !['version', 'rescan', 'health', 'selection-state', 'selection-prepare', 'selection-verify', 'selection-accept', 'refresh-source', 'refresh-prepare', 'refresh-verify', 'refresh-accept', 'reconcile-source-prepare', 'reconcile-source-verify', 'reconcile-source-accept'].includes(message.action) ||
        sender.id !== chrome.runtime.id || sender.tab || sender.url !== chrome.runtime.getURL('background.js')) return false;
    if (message.temporary === true) refreshOwned = true;
    const url = location.href;
    if (message.action.startsWith('selection-')||message.action.startsWith('refresh-')||message.action.startsWith('reconcile-source-')) {
      respond(selectCurrent(message)); return false;
    }
    if(message.action==='health'){refreshPermissionView(message.viewEpoch);respond({version:VERSION,url,requestId:message.requestId,...readHealth(message.verifyActivity===true,message.verifySuccessor,message.verifyExecution===true,message.verifyBoundWork,message.verifyReplacement)});return false;}
    if (message.action === 'version') {
      let safe = false;
      try { safe = safeToReload(); } catch { /* An unreadable document is not safe to reload. */ }
      const home = new URL(url).pathname === '/' && !new URL(url).hash.startsWith('#settings');
      if(home)try{safe=!BookmarkChatDOM.generationActive(document)&&!BookmarkChatDOM.composerText(BookmarkChatDOM.composer(document)).trim();}catch{}
      respond({ version: VERSION, url, documentId, documentStartedAt, safeToReload: safe }); return false;
    }
    (async () => {
      // Work restores reading positions in newly created tabs. Only an owned,
      // untouched background collector may reveal its virtualized latest turn.
      if(message.temporary===true && !refreshClaimed && document.hidden===true && message.id?.startsWith('chatgpt:') &&
          /#workbench-refresh-[a-z0-9-]+$/.test(url) && BookmarkModel.normalizeURL(url).id===message.id){
        try {
          const scroll=BookmarkChatDOM.recoveryScrollTarget(document,message.id);
          if(scroll && typeof scroll.scrollTo==='function' && scroll.scrollHeight-scroll.clientHeight-scroll.scrollTop>2){
            scroll.scrollTo({top:scroll.scrollHeight,left:scroll.scrollLeft||0,behavior:'instant'});
            // Chromium may defer native scroll events in a hidden document. Notify
            // the virtualizer of the actual position without activating the tab.
            scroll.dispatchEvent(new Event('scroll'));
          }
        } catch(error) { failure('recovery-position-error',error,'recovery-position-failed'); }
      }
      const result = message.id === 'dots:home' ? {id:message.id,...(await globalThis.BookmarkDotsUnread?.sample?.({requestId:message.requestId,documentId}) ||
        {initialized:false,noData:true}),dots:globalThis.BookmarkDotsUnread?.inspect(document)||null} : await rescanReply(message.id);
      // Reuse the collector's result; diagnostics must not repeat the full DOM scan.
      const diagnostic = message.id === 'dots:home' ? { stage: result.initialized?'completed':'observing', reason: `${VERSION}:${result.initialized?'unread-sampled':'no-valid-tail'}`, result: null } : {
        stage: result.activity ? (result.activity.phase==='complete'?'completed':'observing') : root.getAttribute('data-workbench-stage'), reason: root.getAttribute('data-workbench-reason'), result: root.getAttribute('data-workbench-result') };
      const loads = (globalThis.performance?.getEntriesByType?.('resource') || []).filter(entry => {
        try { return new URL(entry.name).pathname === '/backend-api/conversations/' + message.id?.slice(8); } catch { return false; }
      });
      respond({ version: VERSION, url, ...result, documentId, documentStartedAt, routeEpoch:readHealth().routeEpoch, diagnostic, requestId: message.requestId,
        sampledAt: result.sampledAt ?? Date.now(), progress: { resources: loads.length, lastResourceAt: Math.round(loads.at(-1)?.responseEnd || 0),
          readyState: document.readyState }, initialized: location.href === url && result.initialized === true });
    })().catch(() => respond({ version: VERSION, url, initialized: false }));
    return true;
  });
  registerReceiver((message, sender, respond) => {
    if (message?.channel !== 'session-bookmarks-diagnostics' || !['read','read-dots'].includes(message.action) ||
        sender.id !== chrome.runtime.id || sender.tab || sender.url !== chrome.runtime.getURL('background.js')) return false;
    if(message.action==='read-dots'){
      respond({schema:1,version:VERSION,dots:globalThis.BookmarkDotsUnread?.inspect(document)||null});return false;
    }
    let id;
    try {
      const link = BookmarkModel.normalizeURL(location.href);
      if (link.kind !== 'chatgpt') return false;
      id = link.id;
    } catch { return false; }
    respond({...BookmarkDiagnostics.readPage(document, BookmarkChatDOM, id, VERSION, markerCollector()),dots:globalThis.BookmarkDotsUnread?.inspect(document)||null});
    return false;
  });
  // Reply collection does not depend on optional tutorial or statistics setup.
  try { startReplyObserver(); root.setAttribute('data-workbench-collector', 'running'); diagnose('observing', 'observer-registered'); }
  catch (error) { root.setAttribute('data-workbench-collector', 'failed'); failure('init-error', error, 'reply-init-failed'); }
  let quickGuide = { hide() {}, check() {} };
  try {
  document.getElementById('session-bookmarks-quick')?.remove();
  const host = document.createElement('div');
  host.id = 'session-bookmarks-quick';
  host.style.setProperty('all', 'initial', 'important');
  const shadow = host.attachShadow({ mode: 'open' });
  const { style, button } = BookmarkQuickButton.create(document);
  // Reference Edge native side-panel header: 40 CSS px at matching page/panel zoom.
  // #add-current top = tools padding 10 + search outer height (44 + 2 borders) + gap 8.
  // 40 + 10 + 46 + 8 = 104; retains the existing fixed-header alignment model.
  style.textContent += `
    .quick-button { position: fixed; z-index: 2147483646;
      top: 104px; right: max(16px, env(safe-area-inset-right)); }
    .status { position: fixed; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  `;
  button.hidden = true;
  registerReceiver((message, sender, respond) => {
    if (sender.id === chrome.runtime.id && message?.channel === BookmarkOnboarding.CHANNEL && message.action === 'quick-geometry') {
      respond({ geometry: BookmarkQuickButton.geometry(button, window) });
    }
  });
  const status = document.createElement('span');
  status.className = 'status'; status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
  shadow.append(style, button, status);
  document.documentElement.append(host);
  let currentURL = '';
  let sequence = 0;
  let bookmarked = false;
  let scheduled = false, invalidated = false;
  const request = BookmarkQuickButton.createClient(chrome.runtime);
  function showQuickError(error, action) {
    const detail = BookmarkQuickButton.failure(error);
    invalidated = detail.reload;
    button.title = detail.reload ? detail.message : action === 'quick-add' ? '收藏失败：' + detail.message : '无法检查收藏：' + detail.message;
    button.setAttribute('aria-label', button.title);
    status.textContent = button.title;
    root.setAttribute('data-workbench-quick-stage', action);
    root.setAttribute('data-workbench-quick-error', detail.code);
  }
  function paint(saved) {
    bookmarked = saved;
    invalidated = false;
    root.removeAttribute('data-workbench-quick-error');
    root.setAttribute('data-workbench-quick-stage', saved ? 'saved' : 'ready');
    const label = saved ? '此页面已收藏' : '收藏当前对话';
    if (button.title !== label) button.title = label;
    if (button.getAttribute('aria-label') !== label) button.setAttribute('aria-label', label);
    if (button.getAttribute('aria-disabled') !== String(saved)) button.setAttribute('aria-disabled', String(saved));
  }
  async function refresh(force = false) {
    const url = location.href;
    if (!force && url === currentURL) return;
    currentURL = url;
    const ticket = ++sequence;
    status.textContent = '';
    try {
      if (BookmarkModel.normalizeURL(url).kind !== 'chatgpt') throw new Error();
    } catch { button.hidden = true; quickGuide.hide(); return; }
    button.hidden = false; button.disabled = true; paint(false);
    try {
      const saved = await request('quick-check', url);
      if (ticket === sequence && location.href === url) paint(saved);
    } catch (error) {
      if (ticket === sequence) showQuickError(error, 'quick-check');
    } finally { if (ticket === sequence) { button.disabled = invalidated; if (!invalidated) void quickGuide.check(); } }
  }
  button.addEventListener('click', async () => {
    if (button.disabled) return;
    if (currentURL !== location.href) { await refresh(); return; }
    if (bookmarked) return;
    const url = currentURL;
    const ticket = ++sequence;
    button.disabled = true;
    try {
      const saved = await request('quick-add', url);
      if (ticket === sequence && location.href === url) { paint(saved); status.textContent = '已收藏'; }
    } catch (error) {
      if (ticket === sequence) showQuickError(error, 'quick-add');
    } finally { if (ticket === sequence) { button.disabled = invalidated; if (!invalidated) void quickGuide.check(); } }
  });
  function scheduleRefresh() {
    if (scheduled || location.href === currentURL) return;
    scheduled = true;
    queueMicrotask(() => { scheduled = false; void refresh(); });
  }
  // Navigation API observes pushState/replaceState across isolated worlds.
  window.navigation?.addEventListener('currententrychange', scheduleRefresh);
  window.addEventListener('popstate', scheduleRefresh);
  window.addEventListener('hashchange', scheduleRefresh);
  window.addEventListener('pageshow', () => { void refresh(true); });
  new MutationObserver(scheduleRefresh).observe(document.documentElement, { childList: true, subtree: true });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && storageChanged(changes, 'sessionBookmarks', L?.KEY)) void refresh(true);
  });
  quickGuide = BookmarkQuickGuide.createPrompt({ document, window, button, shadow, location, chrome });
  void refresh();
  } catch (error) { failure('optional-error', error, 'quick-guide-init-failed'); }
  try { startStatisticsObserver(); }
  catch (error) { failure('optional-error', error, 'statistics-init-failed'); }

  function startStatisticsObserver() {
    const D = BookmarkChatDOM, S = BookmarkStatistics;
    const startedAt = Date.now();
    let timer, sending = false, retryTimer, ready = false, suspended = false;
    const outbox = [];
    function getRoute() {
      try { return BookmarkModel.normalizeURL(location.href).id; }
      catch { return `new:${new URL(location.href).pathname}`; }
    }
    const tracker = S.createTracker({ route: getRoute(), entries: D.messages(document), readText: D.userText,
      newId: () => crypto.randomUUID() });
    async function flush() {
      if (sending || suspended) return;
      clearTimeout(retryTimer); retryTimer = null;
      sending = true;
      try {
        if (!ready) {
          const result = await chrome.runtime.sendMessage({ channel: 'session-bookmarks-statistics', action: 'stats-start', startedAt });
          if (!result?.ok) throw Error();
          ready = true;
        }
        while (outbox.length && !suspended) {
          const result = await chrome.runtime.sendMessage({ channel: 'session-bookmarks-statistics', action: 'stats-record', event: outbox[0] });
          if (!result?.ok) throw Error();
          outbox.shift();
        }
      } catch {
        // Retry the same metadata transaction if the service worker/storage was temporarily unavailable.
        if (!suspended && !retryTimer) retryTimer = setTimeout(() => { retryTimer = null; void flush(); }, 5000);
      } finally { sending = false; }
    }
    function inspect() {
      if (!tracker.hasPending) return;
      const entries = D.messages(document), route = getRoute();
      const record = tracker.observe({ entries, route });
      if (record) { outbox.push(record); void flush(); }
    }
    function schedule() {
      if (!suspended && !timer && tracker.hasPending) timer = setTimeout(() => { timer = null; inspect(); }, 50);
    }
    function begin() {
      const composer = D.composer(document);
      if (!composer) return;
      // Consume a preceding confirmed send before beginning a second, possibly identical, message.
      inspect();
      tracker.begin({ route: getRoute(), entries: D.messages(document), text: D.composerText(composer) });
      schedule();
    }
    document.addEventListener('click', event => { if (D.sendButton(event.target)) begin(); }, true);
    document.addEventListener('keydown', event => {
      if (event.key !== 'Enter' || event.shiftKey || event.altKey || event.isComposing || event.keyCode === 229 || event.repeat) return;
      const composer = D.composer(document);
      if (composer && (event.target === composer || composer.contains(event.target))) begin();
    }, true);
    document.addEventListener('submit', event => {
      const composer = D.composer(document);
      if (composer && event.target.contains(composer) && (!event.submitter || D.sendButton(event.submitter))) begin();
    }, true);
    new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true,
      attributeFilter: ['data-message-id', 'data-message-author-role', 'data-turn-key', 'data-talvt-turn-state', 'hidden', 'inert', 'aria-hidden', 'class', 'style'] });
    window.navigation?.addEventListener('currententrychange', schedule);
    for (const event of ['popstate', 'hashchange']) window.addEventListener(event, schedule);
    window.addEventListener('pageshow', event => {
      suspended = false;
      if (event.persisted) tracker.reset({ route: getRoute(), entries: D.messages(document) });
      schedule();
      if (!ready || outbox.length) void flush();
    });
    window.addEventListener('pagehide', () => {
      suspended = true;
      clearTimeout(timer); timer = null;
      clearTimeout(retryTimer); retryTimer = null;
    });
    void flush();
  }

  function startReplyObserver() {
    const D = BookmarkChatDOM;
    const collectionLease=globalThis.BookmarkCollectionLifecycle?.createPageLease({locks:globalThis.navigator?.locks,name:'session-bookmarks-collection:'+chrome.runtime.id,alive:()=>Boolean(chrome.runtime?.id)});
    let selection = null, selectionScopes = [], selectionFailure = null, selectionInteracted = false;
    let selectionLayoutChanged = false;
    const invalidateSelection = reason => { selection = null; selectionFailure = reason; };
    const selectionObserver = new MutationObserver(records => {
      if (!selection) return;
      // Page chrome can repaint while the reply stays identical. Keep the receipt
      // through those changes, but remember even an ABA change within the reply,
      // composer, or message/control nodes added and removed in a single batch.
      const markers='[data-turn-key], [data-message-author-role], [data-conversation-role], button, [role="button"], #prompt-textarea';
      const sensitive = node => node && (selectionScopes.some(scope=>scope===node || scope.contains(node) || node.contains?.(scope)) ||
        node.matches?.(markers) || node.querySelector?.(markers));
      const changes = records.filter(record => selectionScopes.some(scope=>scope===record.target || scope.contains(record.target)) ||
        record.type==='attributes' && ['data-chatgpt-conversation-selection-target','data-map-composer-conversation','data-app-shell-active-page','data-app-shell-main-surface'].includes(record.attributeName) &&
          selectionScopes.some(scope=>record.target?.contains?.(scope)) ||
        record.type==='attributes' && record.target?.matches?.('button, [role="button"]') ||
        [...(record.addedNodes||[]),...(record.removedNodes||[])].some(sensitive));
      const pair=D.currentSelection(document);
      if (!pair || Object.keys(pair).some(key=>pair[key]!==selection[key])) {
        invalidateSelection('selection-dom-changed');
      } else if (changes.length) {
        // A styling update can get a fresh sample. Content, draft and control
        // changes still invalidate the original selection even if it returns.
        const layoutOnly = changes.every(record => record.type==='attributes' && ['class','style'].includes(record.attributeName) &&
          record.target?.matches?.('[data-talvt-turn-state]') && !record.target.querySelector?.('button, [role="button"]'));
        if (layoutOnly) selectionLayoutChanged = true;
        else invalidateSelection('selection-dom-changed');
      }
    });
    selectionObserver.observe(document.documentElement, {childList:true,subtree:true,characterData:true,attributes:true,
      attributeFilter:['data-talvt-turn-state','data-turn-key','data-message-id','data-message-author-role','hidden','style','class',
        'data-conversation-role','data-chatgpt-agent-turn-start','data-chatgpt-conversation-selection-target','data-map-composer-conversation','data-app-shell-active-page','data-app-shell-main-surface',
        'data-chatgpt-search-message-ids','data-content-search-unit-key','data-testid','aria-label','aria-busy','aria-hidden','inert','disabled','aria-disabled','role']});
    for (const name of ['pointerdown','keydown','wheel']) document.addEventListener(name,event=>{if(event.isTrusted){selectionInteracted=true;invalidateSelection('selection-user-interaction');}},true);
    selectCurrent = message => {
      syncRoute();
      if(message.action==='refresh-source')return {id:route,requestId:message.requestId,documentId,routeEpoch:healthEpoch,
        pair:document.readyState!=='loading'&&!pendingSend?D.currentSelection(document):null};
      const automaticSource=message.action.startsWith('reconcile-source-');
      const manual=message.action.startsWith('refresh-')||automaticSource;
      if(manual&&!automaticSource&&(!refreshOwned||refreshClaimed||message.temporary!==true||selectionInteracted))return null;
      const action=automaticSource?message.action.replace('reconcile-source-','selection-'):manual?message.action.replace('refresh-','selection-'):message.action;
      if(message.action==='selection-state'){
        const entries=D.messages(document),reply=D.reply(document,entries);
        return {id:route,documentId,routeEpoch:healthEpoch,requestId:message.requestId,
          readyState:document.readyState,interacted:selectionInteracted,eligible:document.readyState!=='loading'&&Boolean(D.currentSelection(document)),blocked:document.hidden||document.visibilityState!=='visible'||
          Boolean(pendingSend)||D.generationActive(document)||entries.some(item=>D.permissionEvidence(item).detected)||
          reply?.author==='user'||Boolean(D.composerText(D.composer(document)).trim())};
      }
      if (suspended || document.readyState === 'loading' || !manual&&(document.visibilityState !== 'visible' || document.hidden) || !route || message.id !== route ||
          pendingSend && Date.now()-pendingSend.at<120000) return null;
      const pair = D.currentSelection(document);
      if (!pair) { selection = null; return null; }
      if (action === 'selection-prepare') {
        if (typeof message.requestId !== 'string' || !message.requestId) return null;
        selection = { ...pair, ...(manual?{executionPair:D.executionPair(document)}:{}), id:route, requestId:message.requestId, documentId, routeEpoch:healthEpoch,
          sequence:++sampleSequence, sampledAt:Date.now(), url:location.href };
        selectionFailure=null;
        selectionLayoutChanged=false;
        selectionScopes=[...D.messages(document).map(item=>item.turn||item.node),D.composer(document)?.closest('form')].filter(Boolean);
      }
      if (!selection && selectionFailure && action==='selection-verify') return {selectionError:selectionFailure};
      if (!selection || message.requestId !== selection.requestId || selection.id !== route ||
          selection.routeEpoch !== healthEpoch || Date.now()-selection.sampledAt>6000 ||
          Object.keys(pair).some(key => pair[key] !== selection[key])) return null;
      if (selectionLayoutChanged && action==='selection-verify') return {selectionError:'selection-layout-changed'};
      if (action === 'selection-accept') {
        const current = message.current;
        if (!current || !automaticSource && (current.marker?.documentId !== documentId || current.marker.sequence !== selection.sequence ||
            current.marker.routeEpoch !== healthEpoch) || !sameReply(current, pair) && !(automaticSource&&message.preserveHead===true&&sameReply(current,storedReply)) ||
            current.revision < storedRevision) return null;
        // The committed explicit choice is the new local head. Retain earlier
        // known identities so a later history repaint still cannot replay them.
        localSend = null; unprovenTail = false;
        userHeads.set(route,current.userMessageId);
        knownUsers.add(`${route}:${current.userMessageId}`);
        messageUsers.set(`${route}:${current.messageId}`,current.userMessageId);
        storedReply = current; storedRevision = baseRevision = acknowledgedRevision = current.revision;
        acknowledgedMarker = current.marker; acknowledged = sameReply(current,pair)?snapshot():null; attempt = null;
        storedActivity = null; activityBinding = null; activityWitness = null; activityAttempt = null; activitySignature = '';
        activityMachine.reset();machine.reset();
        lastSignature = ''; validatedSignature = ''; selection = null; schedule();
        return {accepted:true};
      }
      return {...selection};
    };
    let route = null, epoch = 0, baseRevision = 0, enabled = false, collectionMode = null, collectionEpoch;
    let timer, workerSample = null, checked = false, checking = false, checkAgain = false, sending = false, lastSignature = '', validatedSignature = '';
    let lastCheckAt = 0;
    let probeTimer, checkTimer, checkRetries = 0, hydrationTries = 0, probeStep = 0, probeMode = '', tailSignal = '', tailNode = null, inspectAgain = false, suspended = false;
    let observedAt = 0, latestObserved = null, latestCandidate = null, lastDecision = null, snapshotReason = 'not-sampled';
    let transportTimer;
    async function requestReply(message) {
      let deadline;
      try { return await Promise.race([chrome.runtime.sendMessage(message), new Promise((_, reject) => {
        deadline = setTimeout(() => reject(Error('reply-request-timeout')), document.hidden ? 5000 : 1000);
      })]); } finally { clearTimeout(deadline); }
    }
    const machine = D.createReplyMachine();
    const activityMachine = D.createReplyMachine(), composerRoutes = new WeakMap();
    const ownsComposer=control=>control && (control.conversationId?'chatgpt:'+control.conversationId===route:composerRoutes.get(control.owner)===route);
    let storedActivity=null, activityWitness=null, activitySending=false, activitySequence=0, activitySerial=0, collectorTabId=null;
    let activitySignature='', activityBinding=null, activityAttempt=null, currentActivityProof=null, activityRetryAt=0, activityRetryTimer=null, activityFailures=0;
    let activityDecision=null,activitySuperseded=false;
    let activityRead=null,activityDOMRevision=0;
    const activityReadMachine=D.createReplyMachine();
    function clearActivityRetry() {
      clearTimeout(activityRetryTimer);activityRetryTimer=null;activityRetryAt=0;activityFailures=0;
    }
    function forgetActivityAttempt() {
      activityAttempt=null;activityBinding=null;activitySignature='';
      clearActivityRetry();
    }
    function completedActivityHistoryAdvanced(sent, result) {
      const activity=result.activity, history=result.current;
      const matchesHead=history?.messageId && (history.messageId===activity?.messageId ||
        sent.proof.head===activity?.messageId && history.messageId===sent.proof.replyId);
      return !sent.basis && sent.proof.currentControl && activity?.phase==='complete' &&
        activity.instance!==sent.instance && activity.revision===sent.baseRevision && BookmarkModel.sameActivity(activity,storedActivity) &&
        activity.source.documentId===documentId && activity.source.routeEpoch===healthEpoch &&
        matchesHead && history.author==='assistant' && (history.phase==='complete' ||
          history.phase==='awaiting_permission' && sent.phase==='awaiting_permission' && sent.messageId===activity.messageId) &&
        history.marker?.documentId===documentId && history.marker.routeEpoch===healthEpoch && result.revision>sent.baseReplyRevision;
    }
    function boundCompletionHistoryAdvanced(sent, result) {
      const activity=result.activity, history=result.current, proof=sent.proof;
      return proof.complete && proof.output && !proof.active && !proof.currentControl && !proof.permission &&
        activity?.messageId===sent.messageId && ['running','unresolved'].includes(activity?.phase) &&
        BookmarkModel.sameActivity(activity,sent.basis) && history?.author==='assistant' && history.phase==='complete' &&
        (history.messageId===sent.messageId || history.messageId===proof.replyId) &&
        history.marker?.documentId===documentId && history.marker.routeEpoch===healthEpoch && result.revision>sent.baseReplyRevision;
    }
    function activityProof(control,head) {
      if (control && !ownsComposer(control)) return null;
      const followPermission=!control && activityBinding?.sawPermission && activityBinding.instance===storedActivity?.instance;
      const bound=!pendingSend && !control?.hasHeadReference && (head?.permission || followPermission) &&
        BookmarkModel.boundReplySource(storedActivity,storedReply,{tabId:collectorTabId,documentId,routeEpoch:healthEpoch},head?.id,head?.replyId);
      if (!control && !bound) return null;
      return {adapter:bound?'bound-reply-v1':control.adapter,route,
        currentControl:Boolean(control?.running||control?.permission||bound && head.permission),
        currentHead:bound || control?.currentHead && head ? head.id : control?.currentHead,
        permission:head?.permission===true,replyId:head?.replyId||null,
        head:head?.id||null,active:head?.active===true,complete:head?.complete===true,output:head?.output===true,
        primaryTurnId:control?.primaryTurn?.key||null,primaryUserMessageId:control?.primaryTurn?.userMessageId||null,
        permissionTurnId:control?.permissionTurn?.key||null,
        outputEvidence:head?.outputEvidence||null};
    }
    function liveActivityProof() {
      const entries=sendEntries(D.messages(document));
      return suspended?null:activityProof(D.composerActivity(document,entries),currentExecutionHead(entries));
    }
    function currentExecutionHead(entries) {
      return D.executionHead(document,entries,activityBinding?.messageId?activityBinding:storedActivity);
    }
    function liveSuccessorProof(predecessorId,entries=D.messages(document)) {
      const control=D.composerActivity(document,entries);
      if(suspended || pendingSend || !ownsComposer(control) || entries.some(item=>
          ownership.has(item.node) && ownership.get(item.node).route!==route || messageRoutes.has(item.id) && messageRoutes.get(item.id)!==route))return null;
      const proof=D.completedActivitySuccessor(document,predecessorId,entries);
      return proof?{...proof,route}:null;
    }
    function adoptActivity(value,witnessed=false) {
      if(!value || storedActivity && (value.baseReplyRevision<storedActivity.baseReplyRevision ||
          value.baseReplyRevision===storedActivity.baseReplyRevision && value.revision<storedActivity.revision))return false;
      const pending=activityAttempt?.observation;
      const receipt=!witnessed && pending && value.revision===pending.baseRevision+1 && value.baseReplyRevision===pending.baseReplyRevision &&
        value.source.documentId===documentId && value.source.routeEpoch===healthEpoch && value.source.sequence===pending.source.sequence &&
        ['instance','phase','messageId','permissionToken','permissionMessageId'].every(k=>(value[k]??null)===(pending[k]??null));
      const historyBinding=activityWitness && storedActivity && !storedActivity.messageId && value.messageId &&
        value.messageId===storedReply?.messageId && value.baseReplyRevision===storedRevision &&
        activityWitness.source.documentId===documentId && activityWitness.source.routeEpoch===healthEpoch &&
        BookmarkModel.sameActivity(activityWitness,storedActivity) && BookmarkModel.sameActivity(value,
          {...storedActivity,messageId:value.messageId,revision:storedActivity.revision+1,baseReplyRevision:storedRevision});
      if(historyBinding){
        activityWitness=value;activityBinding={...(activityBinding?.instance===value.instance?activityBinding:{}),instance:value.instance,messageId:value.messageId};
        activityAttempt=null;activitySignature='';activityMachine.reset();activityRetryAt=0;
        clearTimeout(activityRetryTimer);activityRetryTimer=null;activityFailures=0;
      }
      if(receipt) {
        // Storage may confirm our exact accepted event before its transport reply.
        // This receipt can bind later output even if that reply was lost.
        activityWitness=value;activitySignature=activityAttempt.signature;activityAttempt=null;activityRetryAt=0;
        clearTimeout(activityRetryTimer);activityRetryTimer=null;activityFailures=0;
      }
      if ((receipt || witnessed) && value.phase==='awaiting_permission' && activityBinding?.instance===value.instance)
        activityBinding.sawPermission=true;
      if(!witnessed && !receipt && storedActivity && (value.instance!==storedActivity.instance ||
          ['tabId','browserDocumentId','documentId','routeEpoch'].some(k=>value.source[k]!==storedActivity.source[k]))) {
        activitySuperseded=true;
        activityWitness=null;activityBinding=null;activityAttempt=null;activitySignature='';activityMachine.reset();
      }
      storedActivity=value;return true;
    }
    let debugState = '';
    function trace(state, reason, observed, revision = baseRevision) {
      diagnose(state, reason, observed, revision);
      const identity = `${state}:${observed?.messageId}:${revision}`;
      if (globalThis.BookmarkReplyDebug === true && identity !== debugState) {
        console.debug('[workbench reply]', { state, reason, route, turnId: observed?.messageId || null, revision });
      }
      debugState = identity;
    }
    let acknowledged = null, attempt = null, witnessedPermission = null, storedReply = null, storedRevision = 0, unprovenTail = false;
    let executionProof=null,executionRequest=null,executionRetryAt=0;
    let historyWake=0, lastBoundCheck=null;
    let replacementCheck=null;
    window.addEventListener('message',event=>{
      if(event.source===window&&event.origin===location.origin&&event.data?.channel==='session-bookmarks-work-execution'&&event.data.route===route){
        historyWake++;executionRetryAt=0;clearActivityRetry();schedule();
      }
    });
    function executionCompletion(observed,nodes){
      const W=globalThis.BookmarkWorkExecution;
      if(!W||storedActivity||observed.author!=='assistant'||observed.phase!=='complete'||!BookmarkModel.workSupplementalReply(storedReply)&&!storedReply?.workExecution)return;
      const pair=D.executionPair(document,nodes);if(!pair)return;
      const proof=storedReply?.workExecution||executionProof?.revision===storedRevision&&executionProof.proof;
      if(proof?.route===route&&proof.userMessageId===storedReply?.userMessageId&&W.matches(proof,pair)){
        Object.assign(observed,{messageId:proof.messageId,userMessageId:proof.userMessageId,
          userMessageIds:[...new Set([...observed.userMessageIds,proof.userMessageId])],workExecution:proof});
        return;
      }
      if(!BookmarkModel.workSupplementalReply(storedReply)||storedReply.userMessageId===observed.userMessageId||!checked||!enabled||
          executionRequest||Date.now()<executionRetryAt||pendingSend)return;
      const id=route,revision=storedRevision,ticket=epoch;
      executionRetryAt=Date.now()+5000;
      executionRequest=requestReply({channel:'session-bookmarks-reply',action:'work-execution-check',id,documentId,routeEpoch:healthEpoch})
        .then(result=>{
          if(ticket!==epoch||route!==id||revision!==storedRevision||result?.revision!==revision||!result.ok||!W.matches(result.proof,D.executionPair(document)))return;
          executionProof={proof:result.proof,revision};attempt=null;lastSignature='';validatedSignature='';void check();
        }).catch(()=>{}).finally(()=>{executionRequest=null;});
    }
    function reloadedWorkHead(entries) {
      const head = liveReplacementHead(entries,true);
      return head && (head.messageId === storedReply?.messageId || storedReply?.retiredMessageIds?.includes(head.messageId) ||
        storedReply?.retiredMessageIds?.includes(head.userMessageId)) ? head : null;
    }
    function boundWorkGap(entries, reloaded = false) {
      if (reloaded) {
        const turn = globalThis.BookmarkWorkExecution?.reloadedBoundTurn(storedReply,storedActivity,collectorTabId,documentId);
        if (!turn || !checked || !enabled || documentStartedAt < storedReply.observedAt) return null;
        const head = reloadedWorkHead(entries);
        if (!head) return null;
        return {reason:'reloaded-document',instance:storedActivity.instance,messageId:storedActivity.messageId,domRevision:head.domRevision};
      }
      if (suspended || !checked || !enabled || pendingSend || !activityBinding?.runningSince ||
          !activityBinding.messageId || storedReply?.phase!=='generating' || !storedReply.userMessageId) return null;
      const control=D.composerActivity(document,entries);
      if (!ownsComposer(control) || control.running || control.permission || permissionView?.status==='present' ||
          localSend && localSend.user!==storedReply.userMessageId) return null;
      const gap=D.missingWorkTail(document,entries,activityBinding.messageId,storedReply.userMessageId,
        user=>userHeads.get(route)===storedReply.userMessageId && knownUsers.has(`${route}:${user}`));
      return gap?{...gap,instance:activityBinding.instance,messageId:activityBinding.messageId,runningSince:activityBinding.runningSince,domRevision:activityDOMRevision}:null;
    }
    function recheckQuietReplay(binding, status) {
      if (binding.quietWake) return;
      binding.quietWake=true;
      // The page may finish an unmounted row without mutating the viewport.
      // Keep one local read scheduled on the worker clock while this gap lasts.
      binding.quietSince ??= Date.now();
      const replayDelay=status==='no-fresh-history' && Date.now()-binding.quietSince>=30000?15000:2500;
      void chrome.runtime.sendMessage({channel:'session-bookmarks-receiver',action:'sample-after',id:route,replayDelay})
        .then(result=>{
          if (result?.ok && !suspended && enabled && binding===activityBinding && storedActivity?.phase==='unresolved' &&
              lastBoundCheck?.reason==='known-user-replay') {
            lastBoundCheck.retryQuiet=true;schedule();
          }
        }).catch(()=>{}).finally(()=>{binding.quietWake=false;});
    }
    async function checkMissingWorkTail(mounted, reloaded = false) {
      if (checking || sending || activitySending || storedActivity?.phase!=='unresolved' ||
          !reloaded && !BookmarkModel.sameActivity(activityWitness,storedActivity)) return;
      const gap=boundWorkGap(mounted,reloaded);
      if (!gap || gap.instance!==storedActivity.instance || gap.messageId!==storedActivity.messageId) return;
      // Work's virtualizer can miss a hidden viewport notification. Only replay
      // its actual bottom position once for this run; preserve the reading position.
      if (!reloaded && document.hidden && gap.reason!=='reply-render-failed' && activityBinding.viewportNotified!==gap.runningSince) {
        const scroll=D.recoveryScrollTarget(document,route);
        if (scroll?.clientHeight>0 && scroll.scrollHeight>=scroll.clientHeight && Math.abs(scroll.scrollHeight-scroll.clientHeight-scroll.scrollTop)<=2) {
          activityBinding.viewportNotified=gap.runningSince;
          scroll.dispatchEvent(new Event('scroll'));
        }
      }
      const key=[gap.instance,storedActivity.revision,storedRevision,historyWake,gap.reason].join('/');
      const changedDuringCheck=lastBoundCheck?.status==='reply-route-changed' && lastBoundCheck.domRevision!==gap.domRevision;
      if (lastBoundCheck?.key===key && !changedDuringCheck && !lastBoundCheck.retryQuiet && Date.now()-lastBoundCheck.at<60000) {
        if (gap.reason!=='known-user-replay' || gap.domRevision===lastBoundCheck.domRevision) return;
        if (Date.now()-lastBoundCheck.at<500) {schedule();return;}
      }
      const ticket=epoch,binding=activityBinding, record={key,reason:gap.reason,domRevision:gap.domRevision,at:Date.now(),status:'checking',
        viewportNotified:!reloaded && binding.viewportNotified===gap.runningSince};
      lastBoundCheck=record;activitySending=true;
      try {
        const result=await requestReply({channel:'session-bookmarks-reply',action:'work-bound-complete',id:route,documentId,routeEpoch:healthEpoch,
          observation:{basis:storedActivity,baseReplyRevision:storedRevision,sequence:++activitySequence,runningSince:gap.runningSince,domRevision:gap.domRevision}});
        if (epoch!==ticket) return;
        record.status=result?.accepted?'confirmed':result?.reason||'unavailable';
        if (result?.accepted && adoptActivity(result.activity,true)) {
          record.source=result.completionSource;
          if (reloaded) {
            record.activity=result.activity;
            record.historyWake=historyWake;
          }
          activityWitness=result.activity;
          diagnose('completed',record.source==='rendered-turn'?'work-rendered-complete':'work-history-complete',{phase:'complete'},result.revision);
        }
      } catch {record.status='unavailable';}
      finally {if (ticket===epoch) {
        activitySending=false;
        if (gap.reason==='known-user-replay' && binding===activityBinding && ['no-fresh-history','history-mismatch'].includes(record.status))
          recheckQuietReplay(binding,record.status);
        schedule();
      }}
    }
    function liveReplacementHead(entries = D.messages(document), mode) {
      const closedCollector = mode==='departed' && document.hidden && !refreshClaimed;
      const completedLocalSend = mode==='same-document' && localSend?.user===storedReply?.userMessageId;
      if (suspended || mode!=='same-document' && healthEpoch !== 1 || document.readyState !== 'complete' || pendingSend || localSend && !completedLocalSend ||
          refreshOwned && !closedCollector || !ownsComposer(D.composerActivity(document,entries))) return null;
      const head = D.replacementHead(document,route,entries,mode==='departed');
      return head && {...head, domRevision:activityDOMRevision};
    }
    function recoverWorkHead(observed, entries, successor = false) {
      if (observed?.author!=='assistant' || observed.phase!=='complete' || sameReply(observed,storedReply) === successor ||
          checking || sending || activitySending || replacementCheck?.pending) return;
      const sameDocument = storedActivity?.source.documentId === documentId;
      const userCompletion = successor && (BookmarkModel.recoverableWorkUserActivity(storedActivity,storedReply) && observed.userMessageId===storedReply.userMessageId ||
        observed.userMessageId!==storedReply?.userMessageId && BookmarkModel.recoverableWorkSupplementalActivity(storedActivity,storedReply) && D.executionPair(document,entries));
      const eligible = successor ? BookmarkModel.recoverableBoundActivity(storedActivity,storedReply) ||
        BookmarkModel.recoverableWorkActivityGap(storedActivity,storedReply) || userCompletion ||
        BookmarkModel.reloadedUnboundWork(storedActivity,storedReply,documentId) :
        BookmarkModel.replacedUnboundActivity(storedActivity,storedReply,collectorTabId,documentId);
      if (!eligible || sameDocument && storedActivity.source.routeEpoch!==healthEpoch ||
          !sameDocument && storedRevision !== baseRevision) return;
      const mode = sameDocument?'same-document':storedActivity.source.tabId!==collectorTabId?'departed':true;
      const head = liveReplacementHead(entries,mode);
      if (!head || head.messageId !== observed.messageId || head.userMessageId !== observed.userMessageId) return;
      const requestHistory = historyWake;
      const key = JSON.stringify([storedActivity.instance,storedActivity.revision,storedRevision,head.turnId,head.atEnd,requestHistory]);
      if (replacementCheck?.key === key && Date.now() < replacementCheck.retryAt) return;
      const record = {key, pending:true, at:Date.now(), atEnd:head.atEnd, status:'checking'};
      record.retryAt = record.at+5000;
      replacementCheck = record;
      void requestReply({channel:'session-bookmarks-reply', action:'work-recover-head', id:route, documentId, routeEpoch:healthEpoch,
        observation:{basis:storedActivity,baseRevision:storedRevision,head,...(successor?{sequence:++sampleSequence}:{})}})
        .then(result => {
          if (replacementCheck !== record) return;
          record.status = result?.accepted?'confirmed':result?.reason||'unavailable';
          if (result?.accepted) {
            // Advance the replay guard only after the worker has proved the
            // newer head and committed it. A later submit still owns the DOM.
            const live = successor && liveReplacementHead(undefined,mode);
            const execution = result.current?.workExecution;
            const matches = sameReply(result.current,observed) || execution && globalThis.BookmarkWorkExecution?.matches(execution,D.executionPair(document));
            if (live?.messageId===head.messageId && matches && storedRevision<=result.revision) {
              if (execution && localSend?.user===execution.userMessageId) localSend=null;
              userHeads.set(route,head.userMessageId);
              knownUsers.add(`${route}:${head.userMessageId}`);
              acknowledgedMarker = result.current.marker;
            }
            diagnose('completed',sameDocument?'work-successor-confirmed':'replaced-document-complete',observed,result.revision);
            void check();
          } else if (result?.reason === 'reply-route-changed' && head.domRevision !== activityDOMRevision) {
            record.retryAt = 0;
            schedule();
          }
        }).catch(()=>{record.status='unavailable';}).finally(()=>{
          record.pending=false;
          // A new history response can arrive while this check is in flight.
          if (replacementCheck===record && historyWake!==requestHistory) schedule();
        });
    }
    // This baseline belongs to the new content document, not subsequent SPA visits or
    // storage notifications. It allows an already finished, freshly loaded reply to
    // recover from unknown without granting old tabs a fresh permission-exit revision.
    let initialRead = false, initialBaseline = null;
    let acknowledgedRevision = 0, acknowledgedMarker = null, sampleSequence = 0, permissionToken = null;
    let lastHealthNotice = '', lastEvidenceNotice = '';
    let permissionView=null,permissionViewSignature='',permissionViewSent='',permissionViewSequence=0,permissionViewSending=false;
    let permissionViewRetries=0,permissionViewTimer=null;
    let permissionWorkerEpoch=null;
    refreshPermissionView=worker=>{if(typeof worker==='string'&&worker!==permissionWorkerEpoch){permissionWorkerEpoch=worker;permissionViewSent='';permissionViewRetries=0;schedule();}};
    let healthEpoch=0, latestSample=null, health={currentValid:false,lastAttemptAt:null,lastRespondedAt:null,lastValidReadAt:null,failureSince:null,lastFailureReason:null};
    const resetHealth=()=>{healthEpoch++;latestSample=null;health={currentValid:false,lastAttemptAt:null,lastRespondedAt:null,lastValidReadAt:null,failureSince:null,lastFailureReason:null};};
    function validRead(sample, observed){
      if(sample!==latestSample||sample.epoch!==epoch||sample.routeEpoch!==healthEpoch||suspended||!checked||!enabled||checking||sending||baseRevision!==storedRevision||
        !sameReply(storedReply,acknowledged)||acknowledgedRevision!==storedRevision||!sameReply(observed,acknowledged)||validatedSignature!==sample.signature||
        !acknowledged||acknowledged.phase==='unknown')return;
      Object.assign(health,{currentValid:true,lastValidReadAt:sample.at,failureSince:null,lastFailureReason:null});
      const notice = `${route}:${healthEpoch}:${baseRevision}`;
      if (notice !== lastHealthNotice) {
        lastHealthNotice = notice;
        // Notify after the current storage acknowledgement has left its sending phase.
        void Promise.resolve().then(() => chrome.runtime.sendMessage({ channel: 'session-bookmarks-receiver', action: 'changed', id: route, documentId, routeEpoch: healthEpoch, observation: { author: observed.author, phase: observed.phase, messageId: observed.messageId, userMessageId: observed.userMessageId } }))
          .catch(() => { if (lastHealthNotice === notice) lastHealthNotice = ''; });
      }
    }
    function validActivityRead() {
      return activityRead && !checking && !sending && !activitySending && !suspended && checked && enabled &&
        activityRead.routeEpoch===healthEpoch && activityRead.domRevision===activityDOMRevision &&
        activityRead.storedRevision===storedRevision && BookmarkModel.sameActivity(activityRead.activity,storedActivity) &&
        (activityRead.historyWake==null || activityRead.historyWake===historyWake);
    }
    function confirmActivityRead(entries,domRevision) {
      const proof=currentActivityProof, saved=storedActivity;
      activityRead=null;
      if(domRevision!==activityDOMRevision || !saved || !proof || proof.route!==route || suspended){activityReadMachine.reset();return;}
      const recovered=lastBoundCheck;
      if (recovered?.activity && recovered.historyWake===historyWake && BookmarkModel.sameActivity(saved,recovered.activity) &&
          !proof.active && !proof.currentControl && reloadedWorkHead(entries)) {
        activityRead={activity:saved,storedRevision,routeEpoch:healthEpoch,domRevision,at:Date.now(),historyWake};
        if (!recovered.notified) {
          recovered.notified=true;
          void chrome.runtime.sendMessage({channel:'session-bookmarks-receiver',action:'changed',id:route,documentId,routeEpoch:healthEpoch})
            .catch(()=>{recovered.notified=false;});
        }
        return;
      }
      const exact=proof.head===saved.messageId;
      const exactPermission=proof.head===(saved.permissionMessageId||saved.messageId);
      const completed=exact && proof.complete===true && proof.output===true && !proof.active && !proof.currentControl;
      let valid=false;
      if(completed) {
        const transition=activityReadMachine.observe({author:'assistant',phase:'complete',messageId:saved.messageId,
          userMessageId:null,generationId:saved.instance},D.replyFingerprint(document,D.logicalTail(document,entries)),Date.now(),false);
        valid=saved.phase==='complete' && transition.state==='completed';
        if(transition.state==='candidate')schedule();
      } else {
        activityReadMachine.reset();
        const witnessed=BookmarkModel.sameActivity(saved,activityWitness) && saved.source.documentId===documentId && saved.source.routeEpoch===healthEpoch;
        valid=witnessed && (saved.phase==='running' && proof.currentControl && (!proof.head || !saved.messageId || exact) ||
          saved.phase==='awaiting_permission' && exactPermission && permissionView?.status==='present' ||
          saved.phase==='unresolved' && exact && !proof.currentControl && !proof.active);
      }
      if(valid)activityRead={activity:saved,storedRevision,routeEpoch:healthEpoch,domRevision,at:Date.now()};
    }
    readHealth=(verifyActivity=false,verifySuccessor,verifyExecution=false,verifyBoundWork=false,verifyReplacement=false)=>{syncRoute();collectionLease?.set(enabled&&!suspended);const activityValid=Boolean(validActivityRead());
      const historyValid=!storedActivity&&health.currentValid===true&&!checking&&!sending&&!suspended&&baseRevision===storedRevision&&sameReply(storedReply,acknowledged);
      return {id:route,documentId,documentStartedAt,routeEpoch:healthEpoch,...health,
      pending:checking||sending||activitySending, storedRevision, candidate: latestCandidate, snapshotReason,
      activity:storedActivity, activityProof:verifyActivity?liveActivityProof():currentActivityProof,activityDecision,
      ...(verifyExecution?{executionPair:!suspended&&!pendingSend?D.executionPair(document):null}:{}),
      ...(verifyBoundWork?{boundWorkGap:boundWorkGap(D.messages(document),verifyBoundWork==='reloaded')}:{}),
      ...(verifyReplacement?{replacementHead:liveReplacementHead(undefined,verifyReplacement)}:{}),
      ...(verifySuccessor?{successorProof:liveSuccessorProof(verifySuccessor.predecessorId)}:{}),
      activityBinding:activityBinding?{instance:activityBinding.instance,messageId:activityBinding.messageId}:null,
      permissionView,
      replyState: activityValid ? storedReply : acknowledged ? { author: acknowledged.author, phase: acknowledged.phase, messageId: acknowledged.messageId,
        userMessageId: acknowledged.userMessageId, revision: baseRevision } : null,
      observed: latestObserved ? { author: latestObserved.author, phase: latestObserved.phase,
        messageId: latestObserved.messageId, userMessageId: latestObserved.userMessageId,
        prior: acknowledged && baseRevision === storedRevision && sameReply(acknowledged, storedReply) ?
          { author: acknowledged.author, phase: acknowledged.phase, messageId: acknowledged.messageId,
            userMessageId: acknowledged.userMessageId, revision: baseRevision } : null } : null,
      ...(activityValid?{lastValidReadAt:activityRead.at,failureSince:null,lastFailureReason:null}:{}),
      confirmationBasis:activityValid?'activity':historyValid?'history':null,currentValid:activityValid||historyValid};};
    const sameReply = (a, b) => a && b && ['author', 'phase', 'messageId', 'userMessageId'].every(key => a[key] === b[key]);
    const followsReply = (a, b) => a && b && a.author !== 'user' && b.author !== 'user' && b.messageId &&
      b.messageId !== a.messageId && b.userMessageId && b.userMessageId === a.userMessageId &&
      a.messageId && b.precedingMessageIds.includes(a.messageId);
    const ownership = new WeakMap();
    const messageRoutes = new Map();
    const userHeads = new Map(), knownUsers = new Set(), messageUsers = new Map();
    const sentUsers = new Map();
    let pendingSend = null, localSend = null;
    function confirmSend(user, nodes) {
      sentUsers.set(`${route}:${user}`, pendingSend.users);
      // A witnessed Work submit owns its turn even while React temporarily
      // places retained history after it. Keep that identity until completion.
      if (/^work-.*-user$/.test(user)) {
        const entry=nodes.find(item=>item.author==='user' && item.id===user);
        localSend = { user, at: pendingSend.at, realId:entry?.realId||null, digest:pendingSend.digest,
          characters:pendingSend.characters, known:pendingSend.known };
        messageUsers.set(`${route}:${user.replace(/-user$/, '-assistant')}`, user);
      }
      pendingSend = null;
    }
    function captureSend(nodes) {
      if (pendingSend && Date.now() - pendingSend.at > 120000) pendingSend = null;
      if (!pendingSend || pendingSend.strict) return;
      const matches = nodes.filter(item => item.author === 'user' && item.id &&
        !pendingSend.known.has(`${route}:${item.id}`) &&
        (pendingSend.characters || D.userHasAttachment(item)) &&
        D.sendSummary(D.userText(item)).digest === pendingSend.digest);
      if (matches.length === 1) confirmSend(matches[0].id, nodes);
    }
    function sendEntries(nodes) {
      if (!localSend) return nodes;
      const mounted=nodes.filter(item=>item.author==='user' && item.id===localSend.user);
      if(mounted.length===1 && !localSend.realId)localSend.realId=mounted[0].realId||null;
      if(!nodes.some(item=>item.id===localSend.user || item.id===localSend.user.replace(/-user$/, '-assistant')) && localSend.realId) {
        // Work can replace its render key while preserving the actual submitted
        // message. Require that unique identity and its local text fingerprint;
        // a matching question alone must never authorize replaying older history.
        const aliases=nodes.filter(item=>item.author==='user' && item.realId===localSend.realId);
        const entry=aliases.length===1?aliases[0]:null;
        if(entry && /^work-.*-user$/.test(entry.id) && !localSend.known.has(`${route}:${entry.id}`) &&
            !storedReply?.retiredMessageIds?.includes(entry.id) &&
            localSend.characters>0 && D.sendSummary(D.userText(entry)).digest===localSend.digest) {
          const previous=localSend.user;
          sentUsers.set(`${route}:${entry.id}`,[...new Set([...(sentUsers.get(`${route}:${previous}`)||[]),previous])]);
          localSend.user=entry.id;localSend.detached=false;
          messageUsers.set(`${route}:${entry.id.replace(/-user$/, '-assistant')}`,entry.id);
        }
      }
      const assistant = localSend.user.replace(/-user$/, '-assistant');
      const end = nodes.findLastIndex(item => item.id === localSend.user || item.id === assistant);
      // Virtualization is not evidence that every remaining message is history.
      // Let the normal ancestry checks examine it without poisoning knownUsers.
      if(end<0)localSend.detached=true;
      if(localSend.detached)return nodes;
      // Remember the excluded identities as history, without advancing the head
      // or allowing a retained completed turn to bind the current execution.
      for (const item of nodes.slice(end + 1)) if (item.author === 'user' && item.id) {
        knownUsers.add(`${route}:${item.id}`);localSend.known.add(`${route}:${item.id}`);
      }
      while (localSend.known.size > 512) localSend.known.delete(localSend.known.values().next().value);
      while (knownUsers.size > 512) knownUsers.delete(knownUsers.values().next().value);
      return nodes.slice(0, end + 1);
    }
    let previousNodes = [];
    markerCollector = () => ({ route, epoch, documentStartedAt, observedAt, observed: latestObserved,
      lifecycle:collectionLease?.snapshot(),
      checked, enabled, checking, sending, suspended, baseRevision, storedRevision, stored: storedReply, acknowledged,
      lastCheckAt, snapshotReason, decision: lastDecision, boundWorkCheck:lastBoundCheck, replacementCheck,
      localHead: userHeads.get(route) || null,
      localSend: localSend ? { userMessageId: localSend.user, at: localSend.at, detached:localSend.detached===true,
        realUserMessageId:localSend.realId } : null,
      pendingSend: pendingSend ? { at: pendingSend.at, strict: pendingSend.strict, committedUser: pendingSend.committedUser || null } : null,
      attempt: attempt && { observedAt: attempt.observedAt, revision: attempt.revision, tries: attempt.tries, blocked: attempt.blocked },
      history: markerHistory, health:readHealth() });
    function getRoute() {
      try { const link = BookmarkModel.normalizeURL(location.href); return link.kind === 'chatgpt' ? link.id : null; }
      catch { return null; }
    }
    function syncRoute(force = false) {
      const next = getRoute();
      if (next === route && !force) return;
      // Retained React nodes from the previous conversation are not evidence for the new URL.
      for (const item of previousNodes) if (!ownership.has(item.node)) ownership.set(item.node, { route, id: item.id });
      route = next; epoch++; baseRevision = 0; enabled = false; collectionMode = null;
      collectionLease?.set(false);
      executionProof=null;executionRetryAt=0;lastBoundCheck=null;replacementCheck=null;historyWake=0;
      workerSample=null;
      resetHealth();
      clearTimeout(transportTimer); transportTimer = null; latestCandidate = null;
      lastSignature = ''; validatedSignature = ''; machine.reset(); checked = false; checking = false; checkAgain = false; sending = false;
      acknowledged = null; attempt = null;
      unprovenTail = false;
      storedReply = null; storedRevision = 0;
      witnessedPermission = null;
      permissionView=null;permissionViewSignature='';permissionViewSent='';permissionViewRetries=0;clearTimeout(permissionViewTimer);permissionViewTimer=null;
      initialRead = false; initialBaseline = null; acknowledgedRevision = 0; acknowledgedMarker = null; permissionToken = null;
      storedActivity=null;activityWitness=null;activitySending=false;activitySignature='';activityBinding=null;activityAttempt=null;currentActivityProof=null;activityRetryAt=0;activityMachine.reset();
      activityDecision=null;activitySuperseded=false;
      activityRead=null;activityReadMachine.reset();
      clearTimeout(activityRetryTimer);activityRetryTimer=null;activityFailures=0;
      pendingSend = null; localSend = null;
      markerHistory.length = 0; observedAt = 0; latestObserved = null; lastDecision = null;
      clearTimeout(probeTimer); probeTimer = null;
      clearTimeout(checkTimer); checkTimer = null;
      checkRetries = 0; hydrationTries = 0; probeStep = 0; probeMode = ''; tailSignal = ''; tailNode = null; inspectAgain = false;
    }
    function snapshot(nodes = D.messages(document), busy) {
      const reject = reason => { snapshotReason = reason; return null; };
      snapshotReason = 'valid';
      previousNodes = nodes;
      captureSend(nodes);
      nodes = sendEntries(nodes);
      if (!nodes.length) { latestCandidate = null; return reject('no-messages'); }
      const last = D.logicalTail(document, nodes), owner = ownership.get(last.node);
      if (D.outputUnavailable(last)) { latestCandidate = null; return reject('reply-render-failed'); }
      if (owner && owner.route !== route && owner.id === last.id) return reject('retained-route');
      if (last.id && messageRoutes.has(last.id) && messageRoutes.get(last.id) !== route) return reject('retained-route');
      for (const item of nodes) if (!ownership.has(item.node) || ownership.get(item.node).id !== item.id) ownership.set(item.node, { route, id: item.id });
      for (const item of nodes) if (item.id && !messageRoutes.has(item.id)) messageRoutes.set(item.id, route);
      while (messageRoutes.size > 512) messageRoutes.delete(messageRoutes.keys().next().value);
      const activityUser=storedActivity?.messageId && nodes.find(item=>item.author==='assistant' &&
        (item.id===storedActivity.messageId || item.realId===storedActivity.messageId))?.id?.replace(/-assistant$/,'-user');
      const observed = D.reply(document, nodes, busy, {
        rememberedAssociations: { get: id => messageUsers.get(route + ':' + id) },
        knownUser: storedReply,
        importantAncestorIds: [storedReply?.userMessageId, storedReply?.messageId, acknowledged?.userMessageId, userHeads.get(route),activityUser].filter(Boolean)
      });
      executionCompletion(observed,nodes);
      latestCandidate = { author: observed.author, phase: observed.phase, messageId: observed.messageId, userMessageId: observed.userMessageId };
      // The live Work turn UUID identifies both roles even when its user has been
      // virtualized. Only that turn's explicit in-progress state supplies this proof.
      const activeTurn = D.activeTurnEvidence(nodes, observed);
      if (activeTurn && !observed.userMessageId) {
        observed.userMessageId = `work-${activeTurn.turnId}-user`;
        observed.userMessageIds = [...new Set([...observed.userMessageIds, observed.userMessageId])];
      }
      // A surviving, previously witnessed assistant is a chronological anchor even
      // when its user node was virtualized away before the next submit event.
      const anchor = acknowledged && nodes.findIndex(item => item.id === acknowledged.messageId);
      const userIndex = nodes.findIndex(item => item.author === 'user' && item.id === observed.userMessageId);
      if (acknowledged?.userMessageId && anchor >= 0 && userIndex > anchor &&
          observed.userMessageId !== acknowledged.userMessageId) {
        observed.userMessageIds = [...new Set([acknowledged.userMessageId, ...observed.userMessageIds.slice(-255)])];
      }
      if (!observed.userMessageId && acknowledged?.messageId === observed.messageId && acknowledged.userMessageId) {
        observed.userMessageId = acknowledged.userMessageId;
        observed.userMessageIds = [acknowledged.userMessageId];
      }
      // Preserve a user identity actually witnessed for this same Work assistant,
      // even if its initial storage check failed before completion and virtualization.
      const witnessedUser = messageUsers.get(`${route}:${observed.messageId}`);
      if (!storedReply && !observed.userMessageId && observed.author === 'assistant' && observed.phase === 'complete' &&
          observed.messageId?.startsWith('work-') && witnessedUser === observed.messageId.replace(/-assistant$/, '-user') &&
          last.turn.getAttribute('data-talvt-turn-state') === 'complete') {
        observed.userMessageId = witnessedUser;
        observed.userMessageIds = [witnessedUser];
      }
      // A mounted complete Work turn can retain its verified user identity after user virtualization.
      // Saved metadata alone, or a different/unknown/permission tail, supplies no completion evidence.
      if (!observed.userMessageId && observed.author === 'assistant' && observed.phase === 'complete' &&
          (storedReply?.phase === 'complete' || storedReply?.phase === 'generating' && initialBaseline?.id === route &&
            initialBaseline.phase === 'generating' && initialBaseline.revision === storedRevision && sameReply(initialBaseline, storedReply)) &&
          storedReply.author === observed.author && storedReply.messageId === observed.messageId &&
          observed.messageId?.startsWith('work-') && storedReply.userMessageId === observed.messageId.replace(/-assistant$/, '-user') &&
          last.turn.getAttribute('data-talvt-turn-state') === 'complete') {
        observed.userMessageId = storedReply.userMessageId;
        observed.userMessageIds = [storedReply.userMessageId];
      }
      const head = userHeads.get(route), user = observed.userMessageId;
      const mountedUser = nodes.findLast(item => item.author === 'user' && item.id === user);
      if (observed.author === 'user' && head && user !== head && mountedUser &&
          !D.sendSummary(D.userText(mountedUser)).characters && !D.userHasAttachment(mountedUser)) return reject('empty-user');
      // A confirmed local send can replace the entire mounted transcript window.
      // Carry the witnessed predecessor IDs across that replacement, without
      // interpreting a click or a history-only DOM change as a completed send.
      if (pendingSend && Date.now() - pendingSend.at > 120000) pendingSend = null;
      if (pendingSend?.strict) {
        if (Date.now() - pendingSend.at > 30000 || pendingSend.revision !== storedRevision) pendingSend = null;
        else {
          const committed = nodes.findLast(item => item.author === 'user' && item.id &&
            !pendingSend.known.has(`${route}:${item.id}`) && pendingSend.characters &&
            D.sendSummary(D.userText(item)).digest === pendingSend.digest);
          if (committed) pendingSend.committedUser = committed.id;
          // The stored predecessor supplies identity, never evidence that a send succeeded.
          // Require its new text in this document, a cleared composer and the same fresh
          // Work UUID generating with a stop control before bridging that predecessor.
          if (activeTurn && ['generating','awaiting_permission'].includes(observed.phase) && user === pendingSend.committedUser &&
              !D.sendSummary(D.composerText(D.composer(document))).characters &&
              (observed.phase === 'awaiting_permission' || D.replyEvidence(document, nodes).generation.stop)) {
            confirmSend(user, nodes);
          }
        }
      }
      const sentPredecessors = sentUsers.get(`${route}:${user}`);
      if (sentPredecessors) observed.userMessageIds = [...new Set([...sentPredecessors, ...observed.userMessageIds, user])].slice(-256);
      while (sentUsers.size > 256) sentUsers.delete(sentUsers.keys().next().value);
      // An initial in-progress UUID can be older mounted history. Require the
      // witnessed completed predecessor or a newly committed user's ancestry.
      if (storedReply?.author === 'assistant' && storedReply.phase === 'complete' && observed.phase !== 'complete' &&
          !sameReply(acknowledged, storedReply) &&
          !(user && user !== storedReply.userMessageId && observed.userMessageIds.includes(storedReply.userMessageId)))
        return reject('unwitnessed-restart');
      // React can retain/reorder an old turn. A previously seen user cannot become a new tail again.
      if (head && user && user !== head && knownUsers.has(`${route}:${user}`) && !sentPredecessors?.includes(head) && !observed.workExecution) return reject('known-user-replay');
      if (observed.author !== 'user' && observed.messageId) {
        const key = `${route}:${observed.messageId}`;
        if (messageUsers.has(key) && messageUsers.get(key) !== user) return reject('message-user-conflict');
        if (user) messageUsers.set(key, user);
      }
      // Record known ownership for the whole visible history, not just its tail.
      // A retained earlier assistant must not become an answer to a later user
      // after reordering; absent user hydration is not a permanent null binding.
      const turnUsers = new Map(nodes.filter(item => item.author === 'user' && item.id).map(item => [item.turn, item.id]));
      let precedingUser = null;
      for (const item of nodes) {
        if (item.author === 'user') { precedingUser = item.id; continue; }
        const itemUser = item.id?.startsWith('work-') ? turnUsers.get(item.turn) : precedingUser;
        if (item.id && itemUser && !messageUsers.has(`${route}:${item.id}`)) messageUsers.set(`${route}:${item.id}`, itemUser);
      }
      // Keep this newly validated pair stable through the completion quiet window.
      // Previously seen old users were rejected above; this does not rebase storage.
      const completedTurn = D.completedTurnEvidence(nodes, observed);
      // A committed local user can mount before its assistant, after a replay
      // hid the previous head. Remember it before adding it to knownUsers.
      const committedSend = localSend && localSend.user === user && !localSend.detached;
      if (user && (!head || observed.userMessageIds.includes(head) || completedTurn || activeTurn || committedSend)) userHeads.set(route, user);
      for (const id of observed.userMessageIds) knownUsers.add(`${route}:${id}`);
      while (knownUsers.size > 512) knownUsers.delete(knownUsers.values().next().value);
      while (messageUsers.size > 512) messageUsers.delete(messageUsers.keys().next().value);
      while (userHeads.size > 32) userHeads.delete(userHeads.keys().next().value);
      if (observed.phase === 'awaiting_permission') {
        permissionToken ||= documentId + ':' + healthEpoch + ':permission:' + (sampleSequence + 1);
        witnessedPermission = observed;
      }
      if (completedTurn) {
        observed.completedTurn = {...completedTurn,route};
        // Recover only a visible ordered completion chain; a newer sample or
        // different Work UUID alone does not establish a successor.
        const predecessor=nodes.findIndex(n=>n.author==='assistant' && n.id===storedReply?.messageId && n.turn.getAttribute('data-talvt-turn-state')==='complete');
        const currentUser=nodes.findIndex(n=>n.author==='user' && n.id===observed.userMessageId && n.turn===nodes.at(-1)?.turn);
        if(predecessor>=0 && currentUser>predecessor) {
          if(storedReply?.phase==='complete' && !storedReply.userMessageId && completedTurn.actions)
            observed.completedTurn.predecessorId=storedReply.messageId;
          const control=D.composerActivity(document,nodes);
          if(storedReply?.author==='assistant' && storedReply.phase==='generating' && control && !control.running) {
            observed.completedTurn.predecessorId=storedReply.messageId;
            observed.completedTurn.composer=true;
          }
        }
      }
      if (activeTurn) observed.activeTurn = { ...activeTurn, route };
      return observed;
    }
    function schedule() {
      syncRoute();
      if (suspended) return;
      if(document.hidden && route && (!checked || enabled)) {
        clearTimeout(timer);timer=null;
        if(workerSample)return;
        const ticket={epoch};workerSample=ticket;
        // Keep one coalesced request in flight. Both the first hidden mutation
        // and completion's quiet-time follow-up use the worker's clock.
        void chrome.runtime.sendMessage({channel:'session-bookmarks-receiver',action:'sample-after',id:route})
          .then(result=>{
            if(workerSample!==ticket)return;
            workerSample=null;
            if(ticket.epoch!==epoch || suspended)return;
            if(result?.ok)void inspect();else fallback();
          },()=>{if(workerSample===ticket){workerSample=null;fallback();}});
        return;
      }
      if (timer) return;
      // Leading bounded throttle: continual streaming mutations cannot postpone detection forever.
      timer = setTimeout(() => { timer = null; void inspect(); }, 100);
    }
    function fallback(){
      if(!timer&&!suspended)timer=setTimeout(()=>{timer=null;void inspect();},1000);
    }
    function watchTail(observed) {
      const execution=['running','unresolved'].includes(storedActivity?.phase);
      const active = execution || observed?.author !== 'user' && observed?.phase === 'generating';
      const mode = execution?'activity':active ? 'generating' : !observed || observed.author !== 'user' && observed.phase === 'unknown' ? 'hydration' : '';
      if (mode !== probeMode) {
        clearTimeout(probeTimer); probeTimer = null;
        probeMode = mode; probeStep = 0; hydrationTries = 0;
      }
      if (!mode || probeTimer || suspended || !route || !enabled || !active && hydrationTries >= 5) return;
      const delay = active ? [10000, 30000, 60000][Math.min(probeStep++, 2)] : [500, 1500, 5000, 15000, 30000][hydrationTries++];
      probeTimer = setTimeout(() => {
        probeTimer = null;
        syncRoute();
        if (suspended || !enabled) return;
        if (execution || !active || D.replySignal(document, D.logicalTail(document, previousNodes)) !== tailSignal) schedule();
        else {health.lastRespondedAt=Date.now();watchTail(observed);}
      }, delay);
    }
    function retryCheck() {
      if (checkTimer || suspended || checkRetries >= 3) return;
      checkTimer = setTimeout(() => { checkTimer = null; void check(); }, [500, 2000, 5000][checkRetries++]);
    }
    async function check() {
      syncRoute();
      if (!route) return;
      if (checking) { checkAgain = true; return; }
      const ticket = epoch, id = route;
      checking = true; checkAgain = false;
      lastCheckAt = Date.now();
      try {
        const result = await requestReply({ channel: 'session-bookmarks-reply', action: 'reply-check', id, documentId, routeEpoch: healthEpoch });
        if (ticket !== epoch || getRoute() !== id) return;
        if (!result?.ok) { diagnose('check-error', !result ? 'background-no-response' : ['reply-route-changed','reply-recovery-canceled'].includes(result.reason) ? result.reason : 'background-check-rejected'); retryCheck(); return; }
        if (collectionMode && result.collectionMode && collectionMode !== result.collectionMode) {
          const mode = result.collectionMode; syncRoute(true); collectionMode = mode; schedule(); return;
        }
        collectionMode = result.collectionMode || collectionMode;
        const nextCollectionEpoch=result.collectionEpoch??null;
        if(collectionEpoch!==undefined && nextCollectionEpoch!==collectionEpoch){
          // An explicit backup replacement invalidates this collector's old
          // receipts. Ordinary delayed reads still obey the revision guard below.
          knownUsers.clear();userHeads.clear();messageUsers.clear();sentUsers.clear();
          syncRoute(true);collectionEpoch=nextCollectionEpoch;schedule();return;
        }
        collectionEpoch=nextCollectionEpoch;
        clearTimeout(checkTimer); checkTimer = null; checkRetries = 0;
        // A delayed read must not replace metadata acknowledged by a newer write.
        if (result.bookmarked && result.revision !== 0 && result.revision < storedRevision) return;
        collectorTabId=result.sourceTabId;
        storedReply = result.current; storedRevision = result.revision;
        if (localSend && storedReply?.retiredMessageIds?.includes(localSend.user)) localSend=null;
        if(result.permissionViewKnown===false){permissionViewSent='';permissionViewRetries=0;}
        if (!result.activity && storedActivity && result.revision>storedActivity.baseReplyRevision) {
          // Only a newer accepted history transition can delete an execution. A
          // delayed read preceding its write must not erase a newer local receipt.
          storedActivity=null;activityWitness=null;activityBinding=null;activityAttempt=null;activitySignature='';activityMachine.reset();
          activitySuperseded=false;
          clearTimeout(activityRetryTimer);activityRetryTimer=null;activityRetryAt=0;activityFailures=0;
        } else if (result.activity) adoptActivity(result.activity);
        if (activityAttempt && !activityWitness && !storedActivity && activityAttempt.observation.baseReplyRevision!==result.revision) {
          // Re-sample a current control after a rejected first attempt; never grant
          // a historical execution the basis of an unobserved successor.
          forgetActivityAttempt();
        }
        const initialPermission = !checked && result.current?.phase === 'awaiting_permission' &&
          result.current.observedAt <= documentStartedAt && sameReply(result.current, witnessedPermission);
        if (!initialRead) {
          initialRead = true;
          if ((['unknown','generating'].includes(result.current?.phase) || result.current?.author==='assistant' && result.current.phase==='complete' && !result.current.userMessageId) && result.current.observedAt <= documentStartedAt)
            initialBaseline = { id, ...result.current, documentId, documentStartedAt };
        }
        const observed = snapshot();
        // A legacy completion gains its first stamp when the same reply is
        // explicitly confirmed. Its generation stays at the witnessed revision;
        // a later generation or approval episode still needs its own evidence.
        const legacySameInstance=!acknowledgedMarker && acknowledged?.phase==='complete' && sameReply(result.current,acknowledged) &&
          result.current?.marker?.generation===acknowledgedRevision && result.current.marker.approval===0;
        const sameInstance = !result.current?.marker || legacySameInstance || acknowledgedMarker && result.current.marker.generation === acknowledgedMarker.generation && result.current.marker.approval === acknowledgedMarker.approval;
        const witnessed = sameInstance && (sameReply(result.current, acknowledged) || sameReply(result.current, observed));
        const newUser = result.current?.userMessageId && observed?.userMessageId &&
          observed.userMessageId !== result.current.userMessageId && observed.userMessageIds.includes(result.current.userMessageId);
        const laterMessage = followsReply(result.current, observed) && !['awaiting_permission', 'unknown'].includes(result.current.phase);
        const activeTurn = observed?.activeTurn && result.current?.phase === 'complete' &&
          !(result.current.retiredMessageIds || []).some(value => value === observed.messageId || value === observed.userMessageId);
        const executionCompletion=observed?.workExecution&&observed.userMessageId===result.current?.userMessageId&&!result.activity;
        const canRebase = witnessed || newUser || laterMessage || activeTurn || executionCompletion;
        if (!enabled || result.revision === 0) {
          if (!enabled || baseRevision !== 0) { lastSignature = ''; acknowledged = null; attempt = null; }
          baseRevision = result.revision;
        } else if (result.revision >= baseRevision) {
          // Rebase only on a witnessed state or visible later user/message; an unseen
          // permission/clear cycle still cannot authorize an old tab's exit.
          if (canRebase) baseRevision = result.revision;
        }
        if (sameReply(result.current, observed) &&
            !(result.current?.phase === 'awaiting_permission' && result.current.marker && result.current.marker.documentId !== documentId) &&
            (!acknowledged || acknowledgedRevision === result.revision || legacySameInstance ||
            acknowledgedMarker && result.current?.marker?.generation === acknowledgedMarker.generation &&
            result.current?.marker?.approval === acknowledgedMarker.approval)) {
          acknowledged = observed; acknowledgedRevision = result.revision; acknowledgedMarker = result.current?.marker || null;
          if (observed.phase === 'awaiting_permission' && acknowledgedMarker?.permissionToken) permissionToken = acknowledgedMarker.permissionToken;
          lastSignature = JSON.stringify(observed);
        }
        else if (initialPermission && !result.current?.marker) acknowledged = witnessedPermission;
        if (attempt && result.revision > (attempt.revision ?? baseRevision) && attempt.transportRevision == null && canRebase) {
          attempt.blocked = false;
          if (result.revision > (attempt.rebasedTo ?? -1)) {
            attempt.rebasedTo = result.revision;
            if (attempt.tries >= 2) attempt.tries = 0;
          }
          // New DOM evidence may have arrived before another tab's last metadata write.
          attempt.observedAt = Date.now();
        }
        enabled = result.bookmarked; checked = true;
        collectionLease?.set(enabled&&!suspended);
      } catch (error) { failure('check-error', error, 'reply-check-failed'); retryCheck(); }
      finally {
        if (ticket === epoch) {
          checking = false;
          if (latestSample && latestObserved) validRead(latestSample, latestObserved);
          // A second storage event during the read still needs one coalesced fresh read.
          if (checkAgain) void check();
          if (enabled) schedule();
        }
      }
    }
    async function inspectActivity(entries) {
      const control=D.composerActivity(document,entries);
      if (control && !composerRoutes.has(control.owner)) composerRoutes.set(control.owner,route);
      const head=currentExecutionHead(entries);
      currentActivityProof=activityProof(control,head);
      if(activitySuperseded && !control?.running)activitySuperseded=false;
      if (!checked || checking || !enabled || activitySending || !currentActivityProof || activitySuperseded) return;
      // A failed first observation can outlive its DOM turn. Only an unaccepted
      // binding can be replaced by the newly verified main-composer run.
      if (!storedActivity && !activityWitness && activityAttempt?.observation.messageId &&
          control?.primaryTurn && head?.active && head.id !== activityAttempt.observation.messageId) {
        forgetActivityAttempt();
      }
      // A short-lived prompt may appear during the prior running sample's
      // retry delay. Retry once on that transition, not on every DOM mutation.
      if (Date.now()<activityRetryAt) {
        if(!head?.permission || !control?.permissionTurn || !activityAttempt?.observation ||
            activityAttempt.observation.phase==='awaiting_permission')return;
        clearActivityRetry();
      }
      const continuing=activityWitness && activityWitness.instance===storedActivity?.instance &&
        activityWitness.source.documentId===documentId && activityWitness.source.routeEpoch===healthEpoch;
      const reacquire=!continuing && ['running','unresolved'].includes(storedActivity?.phase) &&
        Boolean(storedActivity.messageId) && head?.id===storedActivity.messageId;
      const {currentControl,currentHead}=currentActivityProof;
      const supplementalPermission=!pendingSend && head?.permission && control?.permissionTurn &&
        head.replyId===`work-${control.permissionTurn.key}-assistant` && BookmarkModel.workSupplementalReply(storedReply) &&
        storedReply.userMessageId!==`work-${control.permissionTurn.key}-user` &&
        (!storedActivity?.messageId || storedActivity.messageId===storedReply.userMessageId.replace(/-user$/,'-assistant'));
      if (!currentControl && !reacquire && (!continuing || storedActivity.phase==='complete')) return;
      const last=D.logicalTail(document,entries);
      if (reacquire) {
        if (!(currentControl || head.complete && head.output)) return;
        activityBinding={instance:storedActivity.instance,messageId:storedActivity.messageId};
        currentActivityProof.currentHead=head.id;
        currentActivityProof.reacquire=true;
      }
      if (!activityBinding || continuing && storedActivity.phase==='complete') {
        activityBinding={instance:documentId+':'+healthEpoch+':execution:'+(++activitySerial),
          messageId: supplementalPermission ? storedActivity?.messageId||null :
            head && !storedReply?.retiredMessageIds?.includes(head.id) && (head.active || currentHead===head.id && head.permission) ? head.id : null};
        activityWitness=null;activitySignature='';activityMachine.reset();
      }
      if (supplementalPermission || storedActivity?.permissionMessageId) {
        activityBinding.supplemental=true;
        activityBinding.messageId=storedActivity?.messageId||null;
      }
      if(!activityBinding.messageId && !activityBinding.supplemental && head && !storedReply?.retiredMessageIds?.includes(head.id) &&
          (control?.running && head.active || currentHead===head.id)) {
        activityBinding.messageId=head.id;activityMachine.reset();
      }
      const instance=activityBinding.instance;
      const tailId=head?.id;
      const sameMessage=activityBinding.messageId && tailId===activityBinding.messageId;
      if (sameMessage) activityBinding.replyId=head.replyId;
      let phase=control?.running || sameMessage && head.active?'running':'unresolved', completion;
      if (supplementalPermission || sameMessage && head.permission) {phase='awaiting_permission';activityMachine.reset();}
      else if (!activityBinding.supplemental && phase!=='running' && sameMessage && head.complete && head.output) {
        const transition=activityMachine.observe({author:'assistant',phase:'complete',messageId:tailId,userMessageId:null,generationId:instance},D.replyFingerprint(document,last),Date.now(),false);
        if (transition.state==='completed') {phase='complete';completion={instance,messageId:tailId,output:true};}
        else {schedule();if(reacquire)return;}
      } else activityMachine.reset();
      if (phase==='running' && activityBinding.lastPhase!=='running') {
        activityBinding.runningSince=Date.now();
        activityBinding.quietSince=null;
      }
      if (phase==='awaiting_permission') activityBinding.runningSince=null;
      activityBinding.lastPhase=phase;
      if(phase!=='awaiting_permission')activityBinding.permissionToken=null;
      const token=phase==='awaiting_permission' ? (activityBinding.permissionToken ||= activityWitness?.permissionToken || instance+':permission:'+(activitySequence+1)) : undefined;
      const permissionMessageId=supplementalPermission?head.id:undefined;
      const signature=JSON.stringify([instance,phase,activityBinding.messageId,token,permissionMessageId]);
      if(signature===activitySignature)return;
      const ticket=epoch;
      activitySending=true;
      try {
        if(activityAttempt?.signature!==signature || JSON.stringify(activityAttempt?.observation.proof)!==JSON.stringify(currentActivityProof))activityAttempt={signature,observation:{kind:'activity',phase,instance,baseRevision:storedActivity?.revision||0,baseReplyRevision:storedRevision,
            source:{sequence:++activitySequence},proof:currentActivityProof,basis:activityWitness||(reacquire?storedActivity:null),
            messageId:activityBinding.messageId,completion,permissionToken:token,permissionMessageId,
            permissionResolved:activityWitness?.phase==='awaiting_permission'&&!head?.permission?activityWitness.permissionToken:undefined}};
        const sent=activityAttempt.observation;
        const result=await requestReply({channel:'session-bookmarks-reply',action:'activity-observe',id:route,documentId,routeEpoch:healthEpoch,observation:sent});
        if(ticket!==epoch)return;
        activityDecision={at:Date.now(),status:result?.accepted?'accepted':result?.synchronized?'synchronized':'rejected',reason:result?.reason||null};
        if(result?.accepted||result?.synchronized){if(adoptActivity(result.activity,true)){activityWitness=result.activity;activitySignature=signature;}activityAttempt=null;activityRetryAt=0;activityFailures=0;await publishPermissionView();}
        else {
          activityRetryAt=Date.now()+5000;
          if(result?.reason==='activity-stale-revision'){
            // The just-finished activity and its history are saved separately.
            // If our own history write won that race, sample the next control
            // anew instead of replaying its rejected revision on a hidden timer.
            if(completedActivityHistoryAdvanced(sent,result))forgetActivityAttempt();
           else if(activityAttempt?.observation===sent && boundCompletionHistoryAdvanced(sent,result)) {
             // Keep the same execution binding and sample its live state against
             // the new reply revision after reading storage.
             activityAttempt=null;
             clearActivityRetry();
           }
            void check();
          }
        }
      } catch {activityRetryAt=Date.now()+5000;} finally {if(ticket===epoch){
        activitySending=false;
        if(activityRetryAt && !activityRetryTimer){
          const delay=[5000,15000,60000,180000][Math.min(activityFailures++,3)];activityRetryAt=Date.now()+delay;
          activityRetryTimer=setTimeout(()=>{activityRetryTimer=null;if(ticket===epoch&&!suspended)schedule();},delay);
        }
      }}
    }
    async function publishPermissionView(entries) {
      if(!checked||!enabled)return;
      const key=BookmarkModel.permissionViewKey({replyState:storedReply,activity:storedActivity});
      if(key===null&&!permissionView)return;
      entries ||= sendEntries(D.messages(document));
      const last=D.logicalTail(document,entries),target=storedActivity||storedReply;
      const messageId=storedActivity && last?.author==='assistant' ? currentExecutionHead(entries)?.id :
        storedActivity ? last?.realId||last?.id : last?.id;
      const present=!suspended&&key&&last&&['assistant','tool'].includes(last.author)&&
        (messageId||null)===(target?.permissionMessageId||target?.messageId||null)&&D.permissionEvidence(last).detected;
      const signature=JSON.stringify([key,present?'present':'absent']);
      if(signature!==permissionViewSignature){permissionViewSignature=signature;permissionViewRetries=0;
        permissionView={key,status:present?'present':'absent',sequence:++permissionViewSequence};}
      if(permissionViewSending)return;
      if(permissionViewSent===signature||permissionViewRetries>=3)return;
      const ticket=epoch,view=permissionView;permissionViewSending=true;
      try{
        const result=await requestReply({channel:'session-bookmarks-reply',action:'permission-view',id:route,documentId,routeEpoch:healthEpoch,observation:view});
        if(ticket===epoch&&result?.ok){permissionViewSent=signature;permissionViewRetries=0;}
        else if(ticket===epoch)permissionViewRetries++;
      }catch{if(ticket===epoch)permissionViewRetries++;}
      finally{permissionViewSending=false;if(ticket===epoch&&permissionViewSignature!==signature)schedule();
        if(ticket===epoch&&permissionViewSent!==signature&&permissionViewRetries<3&&!permissionViewTimer)
        permissionViewTimer=setTimeout(()=>{permissionViewTimer=null;schedule();},2000*permissionViewRetries);}
    }
    async function inspect() {
      syncRoute();
      if (!route) { diagnose('idle', 'unsupported-route'); return; }
      const mounted = D.messages(document);
      captureSend(mounted);
      const entries = sendEntries(mounted), last = D.logicalTail(document, entries);
      const activitySampleRevision=activityDOMRevision;
      const sampleEpoch=epoch;
      await inspectActivity(entries);
      await publishPermissionView(activitySampleRevision===activityDOMRevision && sampleEpoch===epoch?entries:undefined);
      // Storage and permission checks yield to DOM commits. An old node list
      // must not move the local head after a newer submit has already mounted.
      if (sampleEpoch!==epoch || activitySampleRevision!==activityDOMRevision) { schedule(); return; }
      confirmActivityRead(entries,activitySampleRevision);
      const busy = last ? D.generationActive(document, last) : false;
      const nextSignal = D.replySignal(document, last, busy);
      if (nextSignal !== tailSignal || last?.node !== tailNode) {
        clearTimeout(probeTimer); probeTimer = null;
        tailSignal = nextSignal; tailNode = last?.node; probeStep = 0; hydrationTries = 0;
      }
      let observed = snapshot(entries, busy);
      observedAt = Date.now(); latestObserved = observed;
      let sample=Object.freeze({epoch,routeEpoch:healthEpoch,at:observedAt,signature:JSON.stringify(observed)});
      latestSample=sample;health.currentValid=false;
      health.lastAttemptAt=observedAt;health.lastRespondedAt=observedAt;
      if (observed && (observed.author === 'user' || ['generating','awaiting_permission'].includes(observed.phase)) && !sameReply(observed, storedReply)) {
        const notice = JSON.stringify([route, healthEpoch, storedRevision, observed.author, observed.phase, observed.messageId, observed.userMessageId]);
        if (notice !== lastEvidenceNotice) {
          lastEvidenceNotice = notice;
          void Promise.resolve().then(() => chrome.runtime.sendMessage({ channel: 'session-bookmarks-receiver', action: 'changed', id: route, documentId, routeEpoch: healthEpoch, observation: { author: observed.author, phase: observed.phase, messageId: observed.messageId, userMessageId: observed.userMessageId } }))
            .catch(() => { if (lastEvidenceNotice === notice) lastEvidenceNotice = ''; });
        }
      }
      watchTail(observed);
      if (!observed) {
        diagnose('observing','no-valid-tail',null,undefined,{reason:snapshotReason,messages:mounted.length,visibility:document.visibilityState});
        if (['no-messages','reply-render-failed','known-user-replay'].includes(snapshotReason)) void checkMissingWorkTail(mounted);
        // A virtualized viewport may re-mount a previously seen turn.
        // Keep rejecting replay until the worker verifies its history order.
        if (enabled && snapshotReason==='known-user-replay') recoverWorkHead(latestCandidate,mounted,true);
      }
      if (!enabled) { if (!checked && !checking && !checkTimer) void check(); return; }
      if (!observed) { validatedSignature = ''; health.failureSince ??= observedAt;health.lastFailureReason='no-data';return; }
      if (sending) { inspectAgain = true; return; }
      // Active generation resets quiet time on every observation; its body digest is unused.
      // Resume fingerprinting immediately when generation ends to retain completion hydration checks.
      const generationId=activityWitness?.instance || (acknowledgedMarker ? `${acknowledgedMarker.generation}:${acknowledgedMarker.approval}` : undefined);
      const transition = machine.observe({...observed,generationId}, observed.phase === 'generating' ? '' : D.replyFingerprint(document, last), Date.now(), busy);
      trace(transition.state, transition.reason, observed);
      if (transition.state === 'candidate') { validatedSignature = ''; health.lastFailureReason='candidate';schedule(); return; }
      observed = {...transition.value};delete observed.generationId;
      // The quiet-time machine can confirm completion from an otherwise unknown
      // DOM tail. Health must describe that same accepted sample, not its raw input.
      latestObserved = observed;
      latestSample = sample = Object.freeze({ ...sample, signature: JSON.stringify(observed) });
      watchTail(observed);
      unprovenTail = Boolean(observed.completedTurn && storedReply?.author === 'assistant' &&
        storedReply.phase === 'complete' && storedReply.userMessageId !== observed.userMessageId &&
        !observed.userMessageIds.includes(storedReply.userMessageId) &&
        !(storedReply.userMessageId==null && observed.completedTurn.predecessorId===storedReply.messageId));
      if (unprovenTail) {
        validatedSignature = '';health.lastFailureReason='unproven-history-tail';trace('observing', 'unproven-history-tail', observed);
        recoverWorkHead(observed,entries,true);
        const notice=JSON.stringify([route,healthEpoch,storedRevision,'unproven',observed.messageId]);
        if(lastEvidenceNotice!==notice){lastEvidenceNotice=notice;
          void chrome.runtime.sendMessage({channel:'session-bookmarks-receiver',action:'changed',id:route})
            .catch(()=>{if(lastEvidenceNotice===notice)lastEvidenceNotice='';});}
        return;
      }
      const signature = JSON.stringify(observed);
      const now = Date.now();
      let successor=['running','unresolved'].includes(storedActivity?.phase)?liveSuccessorProof(storedActivity.messageId,entries):null;
      if(successor && (observed.phase!=='complete' || observed.messageId!==successor.messageId || observed.userMessageId!==successor.userMessageId))successor=null;
      const successorKey=successor?JSON.stringify([successor,storedActivity]):'';
      const activityBasis=successor?storedActivity:activityWitness;
      // The reply and activity can reach storage in either order. A rejected
      // observation can try again once its collector owns the new activity.
      const acquiredActivity=attempt?.blocked && attempt.reason==='activity-instance-required' &&
        activityBasis && BookmarkModel.sameActivity(activityBasis,storedActivity) && !BookmarkModel.sameActivity(activityBasis,attempt.activityBasis);
      if (attempt?.signature !== signature || attempt.successorKey !== successorKey || acquiredActivity) {
        clearTimeout(transportTimer); transportTimer = null;
        attempt = { signature, successorKey, observedAt: now, tries: 0, revision: null, blocked: false };
      }
      if (!successor && signature === lastSignature && acknowledgedRevision === storedRevision) {
        validatedSignature = signature;validRead(sample,observed);
        if (localSend?.user===observed.userMessageId && observed.author==='assistant' && observed.phase==='complete' &&
            !D.composerActivity(document,entries)?.running && D.logicalTail(document,mounted)?.id===observed.messageId) localSend=null;
        recoverWorkHead(observed,entries);
        return;
      }
      health.lastFailureReason='unacknowledged';
      // A fresh document cannot own the previous collector's unbound run. Once
      // the ordinary observation is rejected, verify this user's terminal
      // answer against fresh history instead of waiting for a bookmark click.
      if (attempt.blocked && attempt.reason==='missing-user-ancestry' && BookmarkModel.reloadedUnboundWork(storedActivity,storedReply,documentId)) {
        recoverWorkHead(observed,entries,true);
      }
      if (attempt.blocked && ['activity-instance-required','retired-identity'].includes(attempt.reason)) {
        if (observed.author==='assistant' && observed.phase==='complete') void checkMissingWorkTail(mounted,true);
        recoverWorkHead(observed,entries,true);
      }
      if(successor && attempt.successorRetryAt){
        if(now<attempt.successorRetryAt)return;
        Object.assign(attempt,{tries:0,revision:null,transportRevision:null,blocked:false,sequence:null,observedAt:now,successorRetryAt:null});
      }
      if (attempt.transportRevision != null && attempt.tries >= 2 && now >= (attempt.retryAt || Infinity)) {
        attempt.tries = 0; attempt.revision = null;
      }
      if (attempt.blocked || attempt.tries >= 2 || attempt.tries && attempt.revision === baseRevision) return;
      const ticket = epoch, id = route, pending = attempt;
      let successorAccepted=false;
      pending.sequence ||= ++sampleSequence;
      pending.activityBasis = activityBasis;
      pending.tries++; pending.revision = pending.transportRevision ?? baseRevision;
      lastDecision = { at: Date.now(), status: 'sending', revision: pending.revision };
      sending = true;
      try {
        const result = await requestReply({ channel: 'session-bookmarks-reply', action: 'reply-observe', id, documentId, routeEpoch: healthEpoch,
          observation: { ...observed, observedAt: pending.observedAt, baseRevision: pending.revision,
            activityBasis,
            ...(successor?{activitySuccessor:successor}:{}),
            evidence: { schema: 1, documentId, routeEpoch: healthEpoch, sequence: pending.sequence,
              basis: acknowledgedMarker, permissionToken },
            ...(initialBaseline?.id === id ? { initialBaseline: { author: initialBaseline.author, phase: initialBaseline.phase,
              messageId: initialBaseline.messageId, userMessageId: initialBaseline.userMessageId, revision: initialBaseline.revision,
              observedAt:initialBaseline.observedAt,documentId:initialBaseline.documentId,documentStartedAt:initialBaseline.documentStartedAt,
              marker:initialBaseline.marker } } : {}),
            ...(acknowledged ? { prior: { author: acknowledged.author, phase: acknowledged.phase,
              messageId: acknowledged.messageId, userMessageId: acknowledged.userMessageId, revision: acknowledgedRevision } } : {}),
            permissionCleared: observed.phase === 'unknown' && acknowledged?.phase === 'awaiting_permission' &&
              (permissionToken && acknowledgedMarker?.permissionToken === permissionToken ||
                ['author', 'messageId', 'userMessageId'].every(key => observed[key] && observed[key] === acknowledged[key])) } });
        if (ticket !== epoch || getRoute() !== id) return;
        if (!result?.ok) {
          lastDecision = { at: Date.now(), status: 'transport-error' };
          diagnose('send-error', 'background-observation-rejected');
          pending.transportRevision = pending.revision; pending.revision = null;
          return;
        }
        enabled = result.bookmarked;
        collectionLease?.set(enabled&&!suspended);
        successorAccepted=result.accepted===true;
        lastDecision = { at: Date.now(), status: result.accepted ? 'accepted' : result.synchronized ? 'synchronized' : 'rejected',
          reason: result.reason, revision: result.revision };
        if (result.revision >= storedRevision) { storedReply = result.current; storedRevision = result.revision; }
        if ((result.accepted || result.synchronized) && result.revision >= baseRevision) {
          baseRevision = result.revision; acknowledged = observed; acknowledgedRevision = result.revision;
          acknowledgedMarker = result.current?.marker || null;
          if(result.accepted)machine.acknowledgeGeneration(observed,activityWitness?.instance ||
            (acknowledgedMarker?`${acknowledgedMarker.generation}:${acknowledgedMarker.approval}`:undefined));
          if (observed.phase !== 'awaiting_permission') permissionToken = null;
          lastSignature = signature;
          validatedSignature = signature;
          await publishPermissionView();
          validRead(sample,observed);
          trace(transition.state, result.accepted ? 'storage-accepted' : 'storage-synchronized', observed);
        } else {
          health.lastFailureReason='state-conflict';
          trace(transition.state, 'stale-observation-rejected', observed, result.revision);
          // A check may unblock only a witnessed state or a proven later user/message.
          // Another tab's unseen permission state still cannot authorize a stale exit.
          pending.blocked = true;
          pending.reason = result.reason;
          if (pending.tries === 1) await check();
        }
        schedule();
      } catch (error) {
        lastDecision = { at: Date.now(), status: /timeout/.test(error?.message || '') ? 'timeout' : 'transport-error' };
        failure('send-error', error, 'reply-observe-failed');
        // A transport error can retry once on a later event; rejected metadata follows the stricter rule above.
        pending.transportRevision = pending.revision;
        pending.revision = null;
      }
      finally {
        if (ticket === epoch) {
          sending = false;
          if (latestSample && latestObserved) validRead(latestSample, latestObserved);
          // Both a transport failure and a DOM event coalesced during I/O need a
          // follow-up even if this was the document's last mutation. The same
          // attempt keeps its original timestamp/revision and at most two sends.
          if (inspectAgain || pending.transportRevision != null && pending.tries < 2) schedule();
          inspectAgain = false;
          if (successor && !successorAccepted && pending===attempt && !transportTimer) {
            const delay=[5000,15000,60000,180000][Math.min(pending.successorRetries||0,3)];
            pending.successorRetries=(pending.successorRetries||0)+1;pending.successorRetryAt=Date.now()+delay;
            transportTimer=setTimeout(()=>{transportTimer=null;if(ticket===epoch&&pending===attempt&&!suspended)void inspect();},delay);
          } else if (pending === attempt && pending.transportRevision != null && pending.tries >= 2 && !pending.blocked && !transportTimer) {
            const delay = Math.min(180000, 30000 * 2 ** Math.min(pending.retryRound || 0, 3));
            pending.retryRound = (pending.retryRound || 0) + 1; pending.retryAt = Date.now() + delay;
            transportTimer = setTimeout(() => {
              transportTimer = null;
              if (ticket === epoch && pending === attempt && !suspended) void inspect();
            }, delay);
          }
        }
      }
    }
    rescanReply = async id => {
      syncRoute();
      if (!id || id !== route) return { id: route, initialized: false };
      const started=Date.now(),end=started+1100,ticket=epoch;let deadline;
      // One total receipt budget, including checks already in flight. The existing
      // collector can finish later; a pending confirmation never claims success.
      try { if (document.hidden) {
        // Hidden-page timers may be batched. Sample directly when idle and let
        // the collector finish outstanding storage work without a 25ms polling loop.
        if (!checked && !checking) void check();
        if (!checking && !sending) await inspect();
      } else await Promise.race([(async()=>{
        if (!checking && (!checked || Date.now()-lastCheckAt>=1000)) await check();
        while((checking||sending)&&Date.now()<end)await new Promise(resolve=>setTimeout(resolve,25));
        if(ticket===epoch&&getRoute()===id&&Date.now()<end)await inspect();
      })(),new Promise(resolve=>{deadline=setTimeout(resolve,1100);})]); }
      finally {clearTimeout(deadline);}
      if(ticket!==epoch||getRoute()!==id)return {id:route,initialized:false};
      const observed=latestObserved, current=readHealth();
      if(current.confirmationBasis==='activity' && current.lastValidReadAt>=started)return {id:route,sampledAt:current.lastValidReadAt,initialized:true,
        storedRevision,replyState:storedReply,activity:storedActivity,confirmationBasis:'activity',pending:false,noData:false,stateConflict:false,health:current};
      // A completed, accepted history head can still be covered by an obsolete
      // execution. Report that conflict so the independent-page verifier runs;
      // the receipt alone does not authorize clearing the activity.
      const activityConflict=Boolean(!current.pending && !pendingSend && observed?.author==='assistant' && observed.phase==='complete' &&
        sameReply(observed,storedReply) && ['running','unresolved'].includes(storedActivity?.phase) && storedActivity.messageId &&
        storedActivity.messageId!==observed.messageId && current.activityProof?.head===observed.messageId &&
        current.activityProof.complete && current.activityProof.output && !current.activityProof.active && !current.activityProof.currentControl);
      // Completion quiet time, storage acknowledgement and route identity must all agree.
      // A refresh never resets the state machine or grants a newer storage revision.
      return { id: route, sampledAt:latestSample?.at??started, pending:checking||sending||health.lastFailureReason==='candidate', initialized: current.currentValid && latestSample?.at>=started &&
        Boolean(observed && acknowledged && baseRevision === storedRevision && sameReply(storedReply, acknowledged) &&
          validatedSignature === JSON.stringify(observed) && sameReply(observed, acknowledged) &&
          (observed.phase !== 'unknown' || observed.author === 'user')),
        noData: checked && enabled && (!observed || observed.phase === 'unknown'),
        stateConflict: activityConflict || unprovenTail || Boolean(observed && storedReply && !sameReply(observed, storedReply) &&
          (attempt?.blocked || storedRevision !== baseRevision)),
        storedRevision, activity:storedActivity, health:current,
        replyState: acknowledged ? { author: acknowledged.author, phase: acknowledged.phase, revision: baseRevision,
          messageId: acknowledged.messageId, userMessageId: acknowledged.userMessageId } : null };
    };
    const observer = new MutationObserver(() => {
      activityDOMRevision++;activityRead=null;
      // Capture committed user DOM before the normal sampling timer and virtualization.
      if (pendingSend) { syncRoute(); snapshot(); }
      schedule();
    });
    observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true,
      attributeFilter: ['data-message-author-role', 'data-message-id', 'data-conversation-role', 'data-chatgpt-agent-turn-start', 'data-chatgpt-conversation-selection-target', 'data-map-composer-conversation', 'data-app-shell-active-page', 'data-app-shell-main-surface', 'data-turn-key', 'data-talvt-turn-state', 'data-is-streaming', 'data-message-status', 'data-user-message-bubble', 'data-content-search-unit-key', 'data-chatgpt-search-message-ids', 'data-chatgpt-search-unit-key', 'aria-controls', 'aria-busy', 'data-testid', 'aria-label', 'disabled', 'aria-disabled', 'role', 'hidden', 'inert', 'aria-hidden', 'class', 'style'] });
    function sendingUser(kind, event) {
      syncRoute();
      const composer = D.composer(document), before = snapshot() || acknowledged;
      const baseline = before?.userMessageId ? before : checked && enabled ? storedReply : null;
      const strict = baseline === storedReply && !before?.userMessageId;
      if (route && baseline?.userMessageId && composer &&
          (!strict || event?.isTrusted === true && !document.hidden && !D.generationActive(document))) {
        const summary = D.sendSummary(D.composerText(composer));
        // Key/click and submit can describe one transaction after React cleared the
        // composer. Keep its original digest and pre-send identities through hydration.
        if (!pendingSend && localSend && !summary.characters && kind==='submit' && Date.now()-localSend.at<250) {
          schedule(); return;
        }
        if (!pendingSend || summary.characters && summary.digest !== pendingSend.digest ||
            !summary.characters && kind !== 'submit' && Date.now() - pendingSend.at > 250) {
          const mounted = D.messages(document).flatMap(item => [item.id, item.id?.replace(/-assistant$/, '-user')]).filter(Boolean);
          // The last accepted head may be virtualized or disagree with a mounted
          // history window. Only a fresh matching commit of this new submission
          // can advance it; the pre-submit snapshot itself still grants nothing.
          pendingSend = { users: [...new Set([storedReply?.userMessageId, ...(baseline.userMessageIds || []), baseline.userMessageId].filter(Boolean))],
            known: new Set([...knownUsers, ...mounted.map(id => `${route}:${id}`),
              ...(storedReply?.retiredMessageIds || []).map(id => `${route}:${id}`)]),
            strict, revision: storedRevision, at: Date.now(), ...summary };
        }
      }
      schedule();
    }
    // The actual new user DOM commits the clear; drafts and failed sends do not.
    document.addEventListener('click', event => { if (D.sendButton(event.target)) sendingUser('click', event); }, true);
    document.addEventListener('keydown', event => {
      if (event.key !== 'Enter' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || event.isComposing || event.keyCode === 229 || event.repeat) return;
      const composer = D.composer(document);
      if (composer && (event.target === composer || composer.contains(event.target)) &&
          [...document.querySelectorAll('button')].some(D.sendButton)) sendingUser('keydown', event);
    }, true);
    document.addEventListener('submit', event => {
      const composer = D.composer(document);
      if (composer && event.target.contains(composer) && (!event.submitter || D.sendButton(event.submitter))) sendingUser('submit', event);
    }, true);
    function resume() {
      suspended = false; checkRetries = 0; hydrationTries = 0; probeStep = 0;
      collectionLease?.set(enabled);
      activityRetryAt=0;clearTimeout(activityRetryTimer);activityRetryTimer=null;activityFailures=0;
      clearTimeout(probeTimer); probeTimer = null;
      // Explicit restoration can retry an exhausted transport, but cannot unblock
      // a repository conflict or grant a new permission-exit baseline.
      if (attempt?.transportRevision != null && !attempt.blocked) attempt.tries = 0;
      if (!checking && (!checked || Date.now() - lastCheckAt >= 1000)) void check();
      schedule();
    }
    for (const name of ['popstate', 'hashchange']) window.addEventListener(name, schedule);
    for (const name of ['pageshow', 'focus']) window.addEventListener(name, resume);
    function suspend() {
      suspended = true;
      collectionLease?.set(false);
      workerSample=null;
      void publishPermissionView([]);
      resetHealth();
      activityRead=null;activityReadMachine.reset();
      activityWitness=null;activityBinding=null;activitySignature='';activityAttempt=null;activityMachine.reset();
      clearTimeout(activityRetryTimer);activityRetryTimer=null;activityRetryAt=0;
      clearTimeout(timer); timer = null;
      clearTimeout(probeTimer); probeTimer = null;
      clearTimeout(checkTimer); checkTimer = null;
    }
    window.addEventListener('pagehide', suspend);
    document.addEventListener('freeze', suspend);
    document.addEventListener('resume', resume);
    window.navigation?.addEventListener('currententrychange', schedule);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) resume();else schedule(); });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && L && changes[L.KEY]) {
        knownUsers.clear(); userHeads.clear(); messageUsers.clear(); sentUsers.clear();
        syncRoute(true);
      }
      if (area === 'local' && storageChanged(changes, 'sessionBookmarks', 'sessionBookmarksRemoved', 'sessionBookmarksCollectionEpoch', L?.KEY) ||
          area === 'session' && storageChanged(changes, 'sessionBookmarksOpenedArchive')) void check();
    });
    syncRoute(); schedule();
  }
})();
