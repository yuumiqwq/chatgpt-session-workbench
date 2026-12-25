'use strict';
importScripts('work-execution.js');
importScripts('work-rendered-turn.js');
importScripts('model.js', 'repository.js', 'statistics.js', 'preferences.js', 'tab-groups.js', 'onboarding.js', 'tutorial-tabs.js', 'dots-guide.js', 'diagnostics.js', 'dots.js', 'codex-status.js', 'session-refresh.js', 'refresh-cadence.js', 'closed-watch.js', 'opened-refresh.js');
importScripts('receiver-recovery.js','collection-lifecycle.js');
importScripts('current-selection.js');
importScripts('navigation.js','bookmark-open.js');
importScripts('opened-archive.js');
importScripts('libraries.js', 'library-runtime.js');

function createWorkbench(chrome, collectionLifecycle, { panels, panelVisibility, hasVisiblePanel }) {
  const replySourceEpochs = new Map();
  const permissionViews=new Map();
  const permissionViewEpoch=crypto.randomUUID();
  function notifyMarkers(){void chrome.runtime.sendMessage?.({channel:'session-bookmarks-marker',action:'projected'})?.catch(()=>{});}
  function invalidateReplySource(id) {
    replySourceEpochs.set(id, (replySourceEpochs.get(id) || 0) + 1);
    repository.invalidateSource(id);
    openedArchive.invalidateSource(id);
    if(permissionViews.delete(id))notifyMarkers();
  }
  const BACKGROUND_VERSION = '0.4.85';
  const repository = BookmarkRepository.createRepository(chrome.storage.local, { onProjection() {
    void chrome.runtime.sendMessage?.({ channel: 'session-bookmarks-marker', action: 'projected' })?.catch(() => {});
  } });
  const openedArchive = BookmarkOpenedArchive.create({ browser: chrome, repository, onChanged: notifyMarkers,
    isTemporary: tab => sessionRefresh.isTemporary(tab) || closedWatch.isTemporary(tab) });
  const currentSelection = BookmarkCurrentSelection.create({browser:chrome,repository,
    isOwnedTemporary:tab=>closedWatch.ownsInactive(tab),
    sourceEpoch:id=>replySourceEpochs.get(id)||0});
  const receivers = BookmarkReceiverRecovery.createService({ browser: chrome, repository: openedArchive, version: BACKGROUND_VERSION, viewEpoch:permissionViewEpoch });
  const refreshCadence = BookmarkRefreshCadence.createStore(chrome.storage.local);
  const tutorialTabs = BookmarkTutorialTabs.createService({ browser: chrome, repository });
  const activeRepository = { dispatch(action, payload, ...args) {
    return repository.dispatch(action, action === 'load' ? { ...payload, activeOnly: true } : payload, ...args);
  } };
  const codexOpenState = BookmarkCodexStatus.createOpenState(chrome.storage.session);
  const codexStatus = BookmarkCodexStatus.createService({ browser: chrome, repository: activeRepository,
    onDisconnect() {
      void chrome.runtime.sendMessage?.({ channel: BookmarkCodexStatus.CHANNEL, action: 'disconnected' }).catch(() => {});
    }
  });
  // Demo rows are tutorial objects; status collectors only receive real saved destinations.
  const sessionRefresh = BookmarkSessionRefresh.createService({ browser: chrome,
    reconcileReply:value=>currentSelection.refresh(value),
    confirmationFailure:token=>closedWatch.manualFailure(token),
    beginConfirmation:value=>closedWatch.beginManual(value),confirmReceipt:(token,value)=>closedWatch.confirmManual(token,value),endConfirmation:token=>closedWatch.endManual(token), repository: {
    async dispatch(action, ...args) {
      const result = await activeRepository.dispatch(action, ...args);
      return action === 'load' ? { ...result, state: { ...result.state, bookmarks: result.state.bookmarks.filter(b => b.kind !== 'demo') } } : result;
    }
  }, codexStatus, commitDots: (tab,receipt,windowId)=>dots.commitManual(tab,receipt,windowId),
    reserveDots:(tab,ticket)=>dots.reserveSample(tab,ticket),cancelDots:id=>dots.cancelSample(id),isOtherTemporary: tab => closedWatch.isTemporary(tab) });
  const closedWatch = BookmarkClosedWatch.createService({ browser: chrome, repository: activeRepository, isOtherTemporary: tab => sessionRefresh.isTemporary(tab),
    reconcileReply:value=>currentSelection.refresh({...value,trigger:'background-reconcile'}),
    claim: refreshCadence.claim, preserveStartupDeadline: true, sourceHealth: id=>receivers.health(id),
    repairSource: async id=>{await receivers.changed(id);return (await receivers.health(id))?.status==='available';} });
  chrome.alarms?.onAlarm.addListener(alarm => {
    if (alarm.name === BookmarkReceiverRecovery.ALARM) {
      void collectionLifecycle.sync().catch(()=>{});
      void receivers.scan().catch(()=>{});
    }
    if (alarm.name === BookmarkClosedWatch.ALARM) void closedWatch.tick().catch(() => {});
    if (alarm.name === BookmarkClosedWatch.RETRY_ALARM) void closedWatch.retryPersistence().catch(() => {});
    if (alarm.name === BookmarkOpenedRefresh.ALARM) void closedWatch.withManualRun(() => openedRefresh.tick()).catch(() => {});
  });
  chrome.storage.onChanged?.addListener((changes, area) => {
    if (area === 'local' && changes.sessionBookmarks) void closedWatch.reconcile().catch(() => {});
    if(area==='local'&&(changes.sessionBookmarks||changes.sessionBookmarksRemoved))void collectionLifecycle.sync().catch(()=>{});
  });
  chrome.tabs.onCreated?.addListener(tab => { void closedWatch.tabSeen(tab).catch(() => {});void collectionLifecycle.sync().catch(()=>{}); });
  const statistics = BookmarkStatistics.createRepository(chrome.storage.local);
  const tabGroups = BookmarkTabGroups.createManager(chrome);
  const bookmarkOpen = BookmarkOpenRecovery.create({browser:chrome,repository,selection:currentSelection,
    ready:()=>closedWatch.recover(),isOwnedTemporary:tab=>closedWatch.ownsInactive(tab),
    sourceEpoch:id=>replySourceEpochs.get(id)||0,groupCreated:(id,url)=>tabGroups.groupCreatedTab(id,url)});
  const openedRefresh = BookmarkOpenedRefresh.createService({ browser: chrome, repository: activeRepository,
    isConflictPaused: id=>closedWatch.isConflictPaused(id),
    repairReceiver: async id => { await receivers.changed(id); return (await receivers.health(id))?.status === 'available'; },
    isTemporary: tab => sessionRefresh.isTemporary(tab) || closedWatch.isTemporary(tab), claim: refreshCadence.claim });
  const dotsGuide = BookmarkDotsGuide.createService(chrome.storage.local, { hasPanel: windowId => hasVisiblePanel(windowId) });
  const dots = BookmarkDots.createService({ browser: chrome, repository: activeRepository,
    groupCreated: (id, url) => tabGroups.groupCreatedTab(id, url) });
  const unreadTickets = new Map();
  const onboarding = BookmarkOnboarding.createStore(chrome.storage.local, {
    hasPanel: hasVisiblePanel, getTab: id => chrome.tabs.get(id)
  });
  async function notifyTutorial(windowId) {
    try {
      const owner = await onboarding.ownerWindow();
      if (owner === null || windowId !== undefined && owner !== windowId) return;
      const tabs = await chrome.tabs.query({ active: true, windowId: owner });
      const tab = tabs.find(t => t.active && t.windowId === owner);
      if (!tab || BookmarkModel.normalizeURL(tab.pendingUrl || tab.url).kind !== 'chatgpt') return;
      await chrome.tabs.sendMessage(tab.id, { channel: BookmarkOnboarding.CHANNEL, action: 'hint-probe' });
    } catch { /* A page without a content script has no prompt to update. */ }
  }
  async function configurePanel() {
    try { await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }); }
    catch (error) { console.error('侧栏初始化失败', error); }
  }
  chrome.runtime.onInstalled.addListener(async details => {
    await refreshCadence.defer();
    await configurePanel(); await repository.initialize(details?.reason); await onboarding.initialize(details?.reason);
    void receivers.start().catch(() => {});
    void dots.recoverCollectors().catch(()=>{});
    await openedRefresh.recover().catch(() => {});
    // Installation/update defers old pending jobs by a full cadence; it never catches up with a burst.
    await closedWatch.startup('install').catch(() => {});
  });
  chrome.runtime.onStartup.addListener(async () => {
    void receivers.start().catch(() => {});
    await refreshCadence.defer();
    const catchup = closedWatch.startup();
    await openedRefresh.recover().catch(() => {});
    await configurePanel(); await catchup;
  });
  chrome.tabs.onActivated?.addListener(info => {
    void dots.repairCollector(info.tabId).catch(()=>{});
    void receivers.scan().catch(() => {});
    void dots.activateTab(info.tabId, info.windowId).catch(() => {});
    void closedWatch.tabActivated(info.tabId).catch(() => {});
    if (closedWatch.ownsWindow(info.windowId)) return;
    void notifyTutorial(info.windowId);
  });
  chrome.tabs.onUpdated?.addListener((id, changes, tab) => {
    if(changes.url||changes.status==='loading'||changes.status==='complete')void collectionLifecycle.sync().catch(()=>{});
    if (changes.url || changes.status === 'loading') invalidateReplySource(id);
    if(changes.url||changes.status==='loading'||changes.frozen===false||changes.discarded===false) void closedWatch.cancelSource(id).catch(()=>{});
    if (changes.url || changes.status === 'loading') {
      void receivers.forget(id).catch(() => {});
      void openedRefresh.forgetTab(id).catch(()=>{});
      if (unreadTickets.has(id)) unreadTickets.set(id, unreadTickets.get(id) + 1);
      void dots.forgetTab(id).catch(() => {});
    }
    if (changes.url || changes.status === 'loading' || changes.status === 'complete') void closedWatch.tabSeen(tab).catch(() => {});
    if (closedWatch.isTemporary(tab)) return;
    if(changes.status==='complete')void dots.repairCollector(id).catch(()=>{});
    if (changes.status === 'complete') void receivers.scan().catch(() => {});
    if (tab?.active && (changes.url || changes.status === 'complete')) void notifyTutorial(tab.windowId);
  });
  chrome.tabs.onReplaced?.addListener((addedId,removedId)=>{
    void collectionLifecycle.sync().catch(()=>{});
    unreadTickets.delete(removedId);void dots.forgetTab(removedId).catch(()=>{});void dots.repairCollector(addedId).catch(()=>{});
    void closedWatch.cancelSource(removedId).catch(()=>{});
    void receivers.forget(removedId).catch(()=>{});
    void openedRefresh.forgetTab(removedId).catch(()=>{});
    void closedWatch.tabRemoved(removedId).then(()=>chrome.tabs.get(addedId)).then(tab=>closedWatch.tabSeen(tab)).catch(()=>{});
  });
  chrome.tabs.onRemoved?.addListener((id, info) => {
    void collectionLifecycle.sync().catch(()=>{});
    invalidateReplySource(id);
    void receivers.forget(id).catch(() => {});
    void openedRefresh.forgetTab(id).catch(()=>{});
    unreadTickets.delete(id); void dots.forgetTab(id).catch(() => {});
    void closedWatch.tabRemoved(id).catch(() => {});
  });
  chrome.tabs.onDetached?.addListener(id => {
    void closedWatch.cancelSource(id).catch(()=>{});
    void openedRefresh.forgetTab(id).catch(()=>{});
    void closedWatch.adopt(id, 'tab-moved').catch(()=>{});
    if (unreadTickets.has(id)) unreadTickets.set(id, unreadTickets.get(id) + 1);
    void dots.detachTab(id).catch(() => {});
  });
  chrome.tabs.onAttached?.addListener(id => {
    void closedWatch.cancelSource(id).catch(()=>{});
    void openedRefresh.forgetTab(id).catch(()=>{});
    if (unreadTickets.has(id)) unreadTickets.set(id, unreadTickets.get(id) + 1);
    void dots.attachTab(id).catch(() => {});
  });
  chrome.windows?.onCreated?.addListener(window => { void closedWatch.windowCreated(window).catch(() => {}); });
  chrome.windows?.onBoundsChanged?.addListener(window => { void closedWatch.windowChanged(window).catch(() => {}); });
  chrome.windows?.onRemoved?.addListener(windowId => {
    void dots.forgetWindow(windowId).catch(()=>{});
    void closedWatch.windowRemoved(windowId).catch(() => {});
  });
  chrome.windows?.onFocusChanged?.addListener(windowId => {
    if (windowId < 0) return;
    void closedWatch.windowChanged({ id: windowId }, true).catch(() => {});
    if (!closedWatch.ownsWindow(windowId)) void notifyTutorial(windowId);
  });
  async function soleOpenChat(tabId, id, closedActivity) {
    const tabs = await chrome.tabs.query({});
    const peers = tabs.filter(tab => [tab.url, tab.pendingUrl].some(url => url && BookmarkClosedWatch.pageId(url) === id));
    if (peers.length !== 1) return false;
    const tab = peers[0];
    return tab.id === tabId && !tab.frozen && !tab.discarded && !tab.pendingUrl &&
      BookmarkSessionRefresh.pageId(tab.url) === id &&
      (closedActivity ? closedWatch.ownsClosedActivity(tab,id,closedActivity) : !closedWatch.isTemporary(tab));
  }
  function replyTarget(sender, id) {
    if (new URL(sender.url).origin !== 'https://chatgpt.com' || new URL(sender.tab.url).origin !== 'https://chatgpt.com' ||
        typeof id !== 'string' || !id.startsWith('chatgpt:')) throw Error('reply-sender-invalid');
    const link = BookmarkModel.normalizeURL('https://chatgpt.com/c/' + id.slice(8));
    if (link.kind !== 'chatgpt' || link.id !== id) throw Error('reply-target-invalid');
    return link;
  }
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return false;
    if (message?.channel === 'session-bookmarks-receiver') {
      if (!['changed','sample-after'].includes(message.action) || sender.frameId !== 0 || !Number.isInteger(sender.tab?.id)) return false;
      let link;
      try { link = replyTarget(sender, message.id); } catch { return false; }
      const epoch=replySourceEpochs.get(sender.tab.id)||0;
      // A worker timer is independent of hidden-page timer batching. The request
      // only schedules a read; it grants no reply or activity transition authority.
      const delay=[2500,15000].includes(message.replayDelay)?message.replayDelay:100;
      const ready=message.action==='sample-after'?new Promise(resolve=>setTimeout(resolve,delay)):Promise.resolve();
      ready.then(()=>chrome.tabs.get(sender.tab.id)).then(tab => {
        if((replySourceEpochs.get(sender.tab.id)||0)!==epoch || tab.discarded || tab.frozen)throw Error('reply-route-changed');
        if (BookmarkModel.normalizeURL(tab.pendingUrl || tab.url).id !== link.id) throw Error('reply-route-changed');
        if(message.action==='changed')void receivers.changed(sender.tab.id).catch(() => {});
        respond({ ok: true });
      }).catch(() => respond({ ok: false, reason: 'reply-route-changed' }));
      return true;
    }
    if (message?.channel === BookmarkSessionRefresh.CHANNEL && message.action === 'claim') {
      if (sender.frameId !== 0 || !Number.isInteger(sender.tab?.id) ||
          !(BookmarkSessionRefresh.pageId(sender.url)||/^https:\/\/chatgpt\.com\/(?:#workbench-refresh-[a-z0-9-]+)?$/.test(sender.url||''))) return false;
      Promise.all([sessionRefresh.adopt(sender.tab.id), closedWatch.adopt(sender.tab.id)])
        .then(results => {
          const adopted = results.some(Boolean);
          if (adopted) void chrome.tabs.get(sender.tab.id).then(tab => closedWatch.tabSeen(tab)).catch(() => {});
          respond({ adopted });
        }, () => respond({ adopted: false }));
      return true;
    }
    if (message?.channel === BookmarkDots.CHANNEL) {
      // Retired account/plan invalidations never start a probe.
      return false;
    }
    if (message?.channel === BookmarkDots.UNREAD_CHANNEL) {
      if (message.action !== 'observe' || sender.frameId !== 0 || !Number.isInteger(sender.tab?.id) ||
          sender.documentLifecycle && sender.documentLifecycle !== 'active' ||
          !(message.unread === null || Number.isSafeInteger(message.unread) && message.unread >= 0)) return false;
      const page = value => { try { const u = new URL(value); return u.origin === 'https://chatgpt.com' && !u.pathname.startsWith('/settings') && !u.username && !u.password; } catch { return false; } };
      if (!page(sender.url) || sender.url !== message.documentURL || sender.tab.url !== sender.url) return false;
      const ticket = (unreadTickets.get(sender.tab.id) || 0) + 1; unreadTickets.set(sender.tab.id, ticket);
      void chrome.tabs.get(sender.tab.id).then(tab => {
        if (unreadTickets.get(tab.id) !== ticket || (tab.pendingUrl || tab.url) !== sender.url) return false;
        return dots.observeUnread(tab, message.unread, () => unreadTickets.get(tab.id) === ticket,
          {sampledAt:message.sampledAt,requestId:typeof message.requestId==='string'?message.requestId:null,
            documentId:typeof message.documentId==='string'?message.documentId:null});
      }).then(accepted => respond({ accepted: accepted === true }), () => respond({ accepted: false }));
      return true;
    }
    if (message?.channel === BookmarkOnboarding.CHANNEL) {
      if (sender.frameId !== 0 || !Number.isInteger(sender.tab?.id) || !Number.isInteger(sender.tab.windowId) ||
          !['hint-claim', 'hint-status', 'hint-shown', 'hint-dismiss', 'hint-return'].includes(message.action)) return false;
      let link;
      try {
        link = BookmarkModel.normalizeURL(sender.url);
        if (link.kind !== 'chatgpt' || BookmarkModel.normalizeURL(sender.tab.url).id !== link.id ||
            BookmarkModel.normalizeURL(message.url).id !== link.id) return false;
      } catch { return false; }
      // Start opening during the click's message dispatch so Chrome retains the user gesture.
      const opening = message.action === 'hint-return' && !hasVisiblePanel(sender.tab.windowId) ?
        chrome.sidePanel.open({ windowId: sender.tab.windowId }) : Promise.resolve();
      opening.then(() => onboarding.dispatch(message.action, { token: message.token, runId: message.runId, step: message.step },
        { tabId: sender.tab.id, windowId: sender.tab.windowId, id: link.id }))
        .then(result => respond({ ok: true, ...result }), () => respond({ ok: false, error: '返回侧栏失败，请重试。' }));
      return true;
    }
    if (message?.channel === 'session-bookmarks-statistics') {
      if (sender.frameId !== 0 || !Number.isInteger(sender.tab?.id) || !['stats-start', 'stats-record'].includes(message.action)) return false;
      const chatOrigin = value => {
        try { const url = new URL(value); return url.origin === 'https://chatgpt.com' && !url.username && !url.password; }
        catch { return false; }
      };
      if (!chatOrigin(sender.url) || !chatOrigin(sender.tab.url)) return false;
      (async () => {
        const tab = await chrome.tabs.get(sender.tab.id);
        if (!chatOrigin(tab.pendingUrl || tab.url)) throw Error();
        if (message.action === 'stats-start') return statistics.dispatch('stats-start', { startedAt: message.startedAt });
        const event = message.event || {};
        if (Object.keys(event).some(key => !['transactionId', 'messageId', 'sentAt', 'characters'].includes(key))) throw Error();
        return statistics.dispatch('stats-record', { transactionId: event.transactionId, messageId: event.messageId,
          sentAt: event.sentAt, characters: event.characters });
      })().then(result => respond({ ok: true, ...result }), () => respond({ ok: false }));
      return true;
    }
    if (message?.channel === 'session-bookmarks-reply') {
      if (sender.frameId !== 0 || !Number.isInteger(sender.tab?.id) ||
          !['reply-check', 'reply-observe', 'activity-observe','permission-view','work-execution-check','work-bound-complete','work-recover-head'].includes(message.action)) return false;
      let link;
      try {
        link = replyTarget(sender, message.id);
      } catch { return false; }
      // Resolve the live tab too: sender.tab can describe the page before a pending SPA/navigation update.
      (async () => {
        const p = message.observation || {};
        const boundWork=message.action==='work-bound-complete';
        const replacement = message.action === 'work-recover-head';
        const executionBasis=(boundWork||replacement||message.action==='work-execution-check'||p.workExecution||p.permissionMessageId)?
          await openedArchive.dispatch('reply-check',{id:link.id,sourceTabId:sender.tab.id}):null;
        const executionSnapshot=async(latest=false,earlierTurns)=>{
          const script=earlierTurns?{func:readWorkViewport,args:[link.id,executionBasis.current.userMessageId.slice(5,-5),earlierTurns]}:{
            func:(id,latest,replacement)=>{
              const observer=globalThis.__workbenchExecutionSnapshot;
              const view=(latest?observer?.readLatest?.(id):observer?.read(id))||null;
              return replacement?{view,requested:observer?.hasRequest?.(id)??Boolean(observer?.read(id))}:view;
            },args:[link.id,latest,replacement]};
          const frames=await chrome.scripting.executeScript({target:{tabId:sender.tab.id,frameIds:[0]},world:'MAIN',...script});
          const frame=frames.find(item=>item.frameId===0);
          if(frame?.documentId!==sender.documentId)throw Error('reply-route-changed');
          return frame.result;
        };
        const boundActivity=boundWork?executionBasis.activity:null;
        const reloadedTurn=boundWork && BookmarkWorkExecution.reloadedBoundTurn(executionBasis.current,boundActivity,sender.tab.id,message.documentId);
        let terminalView=null,permissionSnapshot=null;
        const reloadedUnbound = replacement && BookmarkModel.reloadedUnboundWork(executionBasis.activity,executionBasis.current,message.documentId);
        let replacementSuccessor=false, replacementUserCompletion=false, replacementSupplemental=false, replacementActivityGap=false, recoveryInSameDocument=false, recoveryFromDepartedTab=false;
        if (replacement) {
          const activity = executionBasis.activity, saved = executionBasis.current;
          replacementSuccessor = Boolean(saved && p.head?.messageId !== saved.messageId);
          replacementUserCompletion = BookmarkModel.recoverableWorkUserActivity(activity,saved);
          replacementSupplemental = p.head?.userMessageId!==saved?.userMessageId && BookmarkModel.recoverableWorkSupplementalActivity(activity,saved);
          replacementActivityGap = BookmarkModel.recoverableWorkActivityGap(activity,saved);
          const eligible = replacementSuccessor ? BookmarkModel.recoverableBoundActivity(activity,saved) || replacementActivityGap || replacementUserCompletion || replacementSupplemental :
            BookmarkModel.replacedUnboundActivity(activity,saved,sender.tab.id,message.documentId);
          if (!executionBasis.bookmarked || !message.documentId || !sender.documentId || !eligible ||
              !BookmarkModel.sameActivity(activity,p.basis) || p.baseRevision !== saved.revision ||
              !p.head || p.head.messageId !== 'work-'+p.head.turnId+'-assistant' ||
              p.head.userMessageId !== 'work-'+p.head.turnId+'-user' ||
              replacementSuccessor && (!Number.isSafeInteger(p.sequence) || p.sequence < 1)) return {accepted:false,reason:'activity-stale-source'};
          recoveryInSameDocument = activity.source.documentId === message.documentId;
          recoveryFromDepartedTab = activity.source.tabId !== sender.tab.id;
          if (recoveryInSameDocument !== (activity.source.browserDocumentId === sender.documentId) ||
              recoveryInSameDocument && (!replacementSuccessor || recoveryFromDepartedTab || activity.source.routeEpoch !== message.routeEpoch ||
                replacementUserCompletion && !replacementSupplemental && (saved.marker?.documentId!==message.documentId || saved.marker.routeEpoch!==message.routeEpoch)) ||
              recoveryFromDepartedTab && message.routeEpoch !== 1)
            return {accepted:false,reason:'activity-stale-source'};
        }
        if (boundWork) {
          const source=boundActivity?.source,marker=executionBasis.current?.marker;
          if (!executionBasis.bookmarked || !message.documentId || !source || boundActivity.phase!=='unresolved' || !boundActivity.messageId ||
              !BookmarkModel.sameActivity(boundActivity,p.basis) || executionBasis.revision!==p.baseReplyRevision ||
              source.tabId!==sender.tab.id || !Number.isSafeInteger(p.sequence) || p.sequence<1 ||
              (reloadedTurn ? source.browserDocumentId===sender.documentId || message.routeEpoch!==1 :
                source.browserDocumentId!==sender.documentId || source.documentId!==message.documentId ||
                source.routeEpoch!==message.routeEpoch || marker?.documentId!==message.documentId ||
                marker.routeEpoch!==message.routeEpoch || p.sequence<=source.sequence)) return {accepted:false,reason:'activity-stale-source'};
        }
        let executionPair=null,executionFloor=0,executionAssociation=null;
        let authorized = false;
        let activityCurrentGuard = false;
        let requireSoleChat = replacement || Boolean(reloadedTurn);
        let departedActivity = null;
        let activitySuccessor = null;
        const activitySourceDeparted = async activity => {
          const tabs = await chrome.tabs.query({});
          return !tabs.some(tab => {
            if (tab.id !== activity.source.tabId) return false;
            const url = tab.pendingUrl || tab.url;
            if (typeof url !== 'string' || !url) return true;
            try { return BookmarkModel.normalizeURL(url).id === link.id; }
            catch { return false; }
          });
        };
        if (recoveryFromDepartedTab) departedActivity=executionBasis.activity;
        const closedActivity = departedActivity && closedWatch.isTemporary(sender.tab) ? departedActivity : null;
        const sourceEpoch = replySourceEpochs.get(sender.tab.id) || 0;
        const verifyDocument = async () => {
          if ((replySourceEpochs.get(sender.tab.id) || 0) !== sourceEpoch) throw Error('reply-route-changed');
          if (message.action !== 'reply-check') {
            if (!sender.documentId || sender.documentLifecycle && sender.documentLifecycle !== 'active') throw Error('reply-document-required');
            const frames = await chrome.scripting.executeScript({ target: { tabId: sender.tab.id, frameIds: [0] }, func: () => location.href });
            const frame = frames.find(item => item.frameId === 0);
            if (frame?.documentId !== sender.documentId || BookmarkModel.normalizeURL(frame.result).id !== link.id)
              throw Error('reply-route-changed');
          }
          if (!message.documentId) return; // Previous protocol remains read-compatible.
          const requestId = crypto.randomUUID(); let deadline;
          try {
            const receipt = await Promise.race([chrome.tabs.sendMessage(sender.tab.id,
              { channel: 'session-bookmarks-refresh', action: 'health', requestId,viewEpoch:permissionViewEpoch,verifyActivity:message.action==='activity-observe',
                verifyExecution:message.action==='work-execution-check'||Boolean(p.workExecution)||replacementSupplemental,
                ...(boundWork?{verifyBoundWork:reloadedTurn?'reloaded':true}:{}),
                ...(replacement?{verifyReplacement:recoveryInSameDocument?'same-document':recoveryFromDepartedTab?'departed':true}:{}),
                ...(message.action==='reply-observe' && p.activitySuccessor?{verifySuccessor:p.activitySuccessor}:{}) }),
              new Promise((_, reject) => { deadline = setTimeout(() => reject(Error('reply-source-timeout')), 6000); })]);
            if (receipt?.requestId !== requestId || receipt.documentId !== message.documentId ||
                receipt.id !== link.id || receipt.routeEpoch !== message.routeEpoch ||
                (replySourceEpochs.get(sender.tab.id) || 0) !== sourceEpoch) throw Error('reply-route-changed');
            if(message.action==='permission-view' && JSON.stringify(receipt.permissionView)!==JSON.stringify(p))throw Error('reply-route-changed');
            if (replacement) {
              const head = receipt.replacementHead;
              if (!head || !Number.isFinite(receipt.documentStartedAt) ||
                  !recoveryInSameDocument && receipt.documentStartedAt < executionBasis.current.observedAt ||
                  ['turnId','messageId','userMessageId','realMessageId','atEnd','domRevision'].some(k=>head[k]!==p.head[k]) ||
                  JSON.stringify(head.historicalProgress)!==JSON.stringify(p.head.historicalProgress)) throw Error('reply-route-changed');
              const historyFloor=Math.floor(Math.max(receipt.documentStartedAt,executionBasis.current.observedAt));
              const {view,requested} = await executionSnapshot(true);
              // Outstanding or conflicting history takes precedence over a completed
              // pair that might still belong to a previous viewport.
              if (view) {
                const supplemental = replacementSupplemental && BookmarkWorkExecution.completion(view,receipt.executionPair,executionBasis.current.userMessageId) || null;
                // A different rendered user can be a normal later turn. Only
                // a verified execution association selects supplemental recovery.
                const answer = supplemental ? supplemental.messageId : BookmarkWorkExecution.terminalTurn(view,head.turnId);
                if (view.route !== link.id || !answer || head.realMessageId && head.realMessageId !== answer ||
                    supplemental && supplemental.turnId !== head.turnId ||
                    terminalView && JSON.stringify(terminalView.workExecution||null)!==JSON.stringify(supplemental) ||
                    !Number.isSafeInteger(view.sequence) || view.sequence < 1 ||
                    !Number.isSafeInteger(view.requestedAt) || view.requestedAt < historyFloor || view.requestedAt > Date.now() ||
                    terminalView && (terminalView.sequence !== view.sequence || terminalView.answer !== answer)) throw Error('history-mismatch');
                if (replacementSuccessor) {
                  const priorUser = executionBasis.current.userMessageId.slice(5,-5);
                  const prior = view.messages.findIndex(item=>item.id===priorUser);
                  const current = view.messages.findIndex(item=>item.id===head.turnId);
                  const {userCreatedAt} = view.messages[current];
                  // A replacement document may receive only the latest page.
                  // The later user must then postdate the saved observation.
                  const newer = (recoveryFromDepartedTab || reloadedUnbound) && prior===-1 && Number.isSafeInteger(userCreatedAt) &&
                    userCreatedAt > executionBasis.current.observedAt && userCreatedAt <= view.requestedAt;
                  if (replacementUserCompletion || supplemental ? !supplemental && prior !== current : !newer && (prior < 0 || prior >= current || view.messages[prior].role!=='user'))
                    throw Error('history-mismatch');
                  // A missed history write can leave the execution between the
                  // saved reply and the latest turn. Prove that execution's
                  // position too before retiring it.
                  if (replacementActivityGap) {
                    const activityTurn = executionBasis.activity.messageId.slice(5,-10);
                    const bound = view.messages.findIndex(item=>item.id===activityTurn);
                    if (bound < 0 || bound > current || view.messages[bound].role!=='user' || prior >= 0 && bound <= prior)
                      throw Error('history-mismatch');
                  }
                  const earlier = new Set(view.messages.slice(0,current).filter(item=>item.role==='user').map(item=>item.id));
                  if (head.historicalProgress?.some(key=>!earlier.has(key))) throw Error('history-mismatch');
                }
                terminalView = {sequence:view.sequence,answer,...(supplemental?{workExecution:supplemental}:{})};
              } else if (replacementSuccessor || requested !== false || terminalView || !head.atEnd) throw Error('no-fresh-history');
            }
            if (boundWork) {
              const gap=receipt.boundWorkGap;
              if (!gap || gap.instance!==boundActivity.instance || gap.messageId!==boundActivity.messageId ||
                  gap.runningSince!==p.runningSince || gap.domRevision!==p.domRevision || receipt.storedRevision!==executionBasis.revision) throw Error('reply-route-changed');
              const earlierTurns = reloadedTurn ? [] : gap.earlierTurns;
              const result=await executionSnapshot(true,earlierTurns);
              const snapshot=earlierTurns?result:{view:result};
              if (!snapshot?.view && !snapshot?.rendered) throw Error('no-fresh-history');
              const history=executionBasis.current;
              if (reloadedTurn && (!Number.isFinite(receipt.documentStartedAt) || receipt.documentStartedAt<history.observedAt ||
                  gap.reason!=='reloaded-document')) throw Error('reply-route-changed');
              const proof=reloadedTurn ?
                BookmarkWorkExecution.reloadedBoundCompletion(snapshot,link.id,reloadedTurn,history,Math.floor(receipt.documentStartedAt),Date.now()) :
                BookmarkWorkExecution.boundCompletion(snapshot,link.id,history,boundActivity,gap.runningSince,Date.now(),gap.earlierTurns);
              if (!proof || terminalView && (terminalView.answer!==proof.answer || terminalView.exchange!==proof.exchange ||
                  reloadedTurn && terminalView.sequence!==proof.sequence)) throw Error('history-mismatch');
              terminalView=proof;
            }
            if(message.action==='work-execution-check'||p.workExecution){
              executionPair=receipt.executionPair;
              executionFloor=Math.floor(Math.max(receipt.documentStartedAt||0,executionBasis.current?.observedAt||0));
              if(!executionPair||executionBasis?.activity)throw Error('reply-route-changed');
              if(p.workExecution){
                const proof=BookmarkWorkExecution.normalize(p.workExecution);
                if(!proof||proof.route!==link.id||proof.messageId!==p.messageId||proof.userMessageId!==p.userMessageId||
                    p.phase!=='complete'||p.author!=='assistant'||!BookmarkWorkExecution.matches(proof,executionPair))throw Error('reply-route-changed');
                const persisted=executionBasis.current?.workExecution;
                if(JSON.stringify(proof)!==JSON.stringify(persisted)){
                  const assistant=executionBasis.current?.author==='assistant',view=await executionSnapshot(assistant);
                  if(assistant&&(!BookmarkModel.workSupplementalReply(executionBasis.current)||!Number.isSafeInteger(view?.requestedAt)||
                      view.requestedAt<executionFloor||view.requestedAt>Date.now()))throw Error('history-mismatch');
                  const live=BookmarkWorkExecution.completion(view,executionPair,executionBasis.current?.userMessageId);
                  if(JSON.stringify(live)!==JSON.stringify(proof))throw Error('reply-route-changed');
                  if(assistant)executionAssociation={basis:executionBasis.current,proof};
                }
              }
            }
            if(message.action==='activity-observe') {
              const live=receipt.activityProof,proof=p.proof;
              if(!live || !proof || ['adapter','route','currentControl','head','replyId','active','complete','output','permission','primaryTurnId','primaryUserMessageId','permissionTurnId'].some(k=>live[k]!==proof[k]) ||
                  (proof.reacquire ? proof.currentHead!==live.head : proof.currentHead!==live.currentHead))throw Error('reply-route-changed');
              if(p.permissionMessageId){
                const activity=executionBasis.activity,history=executionBasis.current,source=activity?.source;
                const owns=source?.tabId===sender.tab.id && source.browserDocumentId===sender.documentId &&
                  source.documentId===message.documentId && source.routeEpoch===message.routeEpoch &&
                  activity.baseReplyRevision<=history?.revision && history.marker?.documentId===message.documentId &&
                  history.marker.routeEpoch===message.routeEpoch;
                if(!owns){
                  const view=await executionSnapshot(true),floor=Math.max(receipt.documentStartedAt||0,history?.observedAt||0);
                  const association=BookmarkWorkExecution.permission(view,proof.permissionTurnId,history?.userMessageId);
                  if(!association || association.route!==link.id || !Number.isSafeInteger(view?.sequence) || view.sequence<1 ||
                      !Number.isSafeInteger(view?.requestedAt) || view.requestedAt<floor || view.requestedAt>Date.now())
                    throw Error('no-fresh-history');
                  const snapshot=JSON.stringify([view.sequence,association]);
                  if(permissionSnapshot && permissionSnapshot!==snapshot)throw Error('reply-route-changed');
                  permissionSnapshot=snapshot;
                }
              }
            }
            if(message.action==='reply-observe' && p.activitySuccessor){
              const live=receipt.successorProof;
              if(!live || ['adapter','route','predecessorId','predecessorTurnId','messageId','userMessageId'].some(k=>live[k]!==p.activitySuccessor[k]))
                throw Error('reply-route-changed');
            }
          } finally { clearTimeout(deadline); }
        };
        const authorizeReply = async commit => {
          let tab;
          try { tab = await chrome.tabs.get(sender.tab.id); }
          catch (error) {
            // Only a generating write already validated against this live document may finish after onRemoved.
            if (authorized && message.action === 'reply-observe' && BookmarkClosedWatch.generating(p) &&
                closedWatch.wasRemoved(sender.tab.id, link.id)) return;
            throw error;
          }
          if (BookmarkModel.normalizeURL(tab.pendingUrl || tab.url).id !== link.id) throw Error('reply-route-changed');
          if (activityCurrentGuard && (tab.active!==true || (await chrome.windows.get(tab.windowId)).focused!==true)) throw Error('reply-route-changed');
          if (requireSoleChat && !await soleOpenChat(tab.id, link.id, closedActivity)) throw Error('reply-route-changed');
          if (departedActivity && !await activitySourceDeparted(departedActivity)) throw Error('activity-source-returned');
          await verifyDocument();
          await closedWatch.authorizeObservation(tab.id, link.id, commit);
          if ((replacement || reloadedTurn) && !await soleOpenChat(tab.id,link.id,closedActivity)) throw Error('reply-route-changed');
          if ((replySourceEpochs.get(sender.tab.id) || 0) !== sourceEpoch) throw Error('reply-route-changed');
          authorized = true;
        };
        await authorizeReply();
        if (replacement) {
          const saved = executionBasis.current;
          const workExecution = terminalView?.workExecution;
          const reply = replacementSuccessor ? { author:'assistant',phase:'complete', messageId:workExecution?.messageId||p.head.messageId,
            userMessageId:workExecution?.userMessageId||p.head.userMessageId, observedAt:Date.now(), evidence:{schema:1,documentId:message.documentId,
              routeEpoch:message.routeEpoch,sequence:p.sequence} } : saved;
          const result = await openedArchive.dispatch('reply-observe',{id:link.id,sourceTabId:sender.tab.id,
            author:reply.author,phase:reply.phase,messageId:reply.messageId,userMessageId:reply.userMessageId,
            ...(workExecution?{workExecution}:{}),
            ...(replacementSuccessor?{observedAt:reply.observedAt,evidence:reply.evidence}:{}), baseRevision:p.baseRevision,activityBasis:p.basis,
            replacementSource:{documentId:message.documentId,browserDocumentId:sender.documentId,successor:replacementSuccessor,departedActivity,
              ...(reloadedUnbound && !workExecution?{confirmedTurnId:p.head.turnId}:{}),
              ...(workExecution?{workExecution}:{}),
              ...(replacementActivityGap?{activityTurnId:executionBasis.activity.messageId.slice(5,-10)}:{})}},
            undefined,authorizeReply);
          await closedWatch.observed(sender.tab.id,link.id,result);
          return result;
        }
        if (boundWork) {
          const {instance,messageId,source}=boundActivity;
          const proof={adapter:'composer-form-v1',route:link.id,currentControl:false};
          const completionSource=reloadedTurn ?
            {tabId:sender.tab.id,browserDocumentId:sender.documentId,documentId:message.documentId,routeEpoch:message.routeEpoch,sequence:p.sequence} :
            {...source,sequence:p.sequence};
          if (reloadedTurn) Object.assign(proof,{reacquire:true,currentHead:messageId,complete:true,output:true,active:false});
          const result=await openedArchive.dispatch('activity-observe',{id:link.id,sourceTabId:sender.tab.id,kind:'activity',
            instance,messageId,phase:'complete',basis:boundActivity,baseRevision:boundActivity.revision,baseReplyRevision:executionBasis.revision,
            source:completionSource,proof,
            completion:{instance,messageId,output:true}},undefined,authorizeReply);
          await closedWatch.observed(sender.tab.id,link.id,result);
          return {...result,completionSource:terminalView.source};
        }
        if(message.action==='work-execution-check'){
          if(!executionBasis.bookmarked||executionBasis.activity||!BookmarkModel.workSupplementalReply(executionBasis.current))return {proof:null};
          const assistant=executionBasis.current.author==='assistant',view=await executionSnapshot(assistant);
          if(assistant&&(!Number.isSafeInteger(view?.requestedAt)||view.requestedAt<executionFloor||view.requestedAt>Date.now()))return {proof:null};
          const proof=BookmarkWorkExecution.completion(view,executionPair,executionBasis.current.userMessageId);
          await authorizeReply();
          return {proof,revision:executionBasis.revision};
        }
        if(message.action==='permission-view'){
          if(!Number.isSafeInteger(p.sequence)||p.sequence<1||!['present','absent'].includes(p.status)||
            p.key!==null&&(typeof p.key!=='string'||p.key.length>1500))throw Error('reply-route-changed');
          const previous=permissionViews.get(sender.tab.id);
          if(previous?.documentId===message.documentId && previous.routeEpoch===message.routeEpoch && previous.sequence>=p.sequence)return {accepted:false};
          permissionViews.set(sender.tab.id,{...p,id:link.id,tabId:sender.tab.id,incognito:!!sender.tab.incognito,
            documentId:message.documentId,routeEpoch:message.routeEpoch});
          notifyMarkers();return {accepted:true};
        }
        if (message.action === 'activity-observe') {
          const live=await chrome.tabs.get(sender.tab.id);
          const focused=live.active===true && (await chrome.windows.get(live.windowId)).focused===true;
          const basis=p.proof?.currentControl===true?await openedArchive.dispatch('reply-check',{id:link.id,sourceTabId:sender.tab.id},undefined,authorizeReply):{};
          const source={tabId:sender.tab.id,browserDocumentId:sender.documentId,documentId:message.documentId,
            routeEpoch:message.routeEpoch,sequence:p.source?.sequence};
          // Focus is not an activity lifetime. A document that owns the accepted
          // execution, or just committed this exact generating reply, keeps that
          // authority while hidden. Other documents still need their own proof.
          const ownsActivity=basis.activity?.source && ['tabId','browserDocumentId','documentId','routeEpoch'].every(k=>basis.activity.source[k]===source[k]);
          const ownsReply=!basis.activity && ['generating','awaiting_permission'].includes(basis.current?.phase) &&
            basis.current.messageId===p.messageId && basis.current.marker?.documentId===message.documentId &&
            basis.current.marker?.routeEpoch===message.routeEpoch;
          const reacquiringHead=basis.activity?.source.tabId===sender.tab.id && Boolean(basis.activity.messageId) &&
            basis.activity.messageId===p.messageId && p.proof?.head===p.messageId &&
            (p.proof.active===true || p.proof.currentHead===p.messageId);
          const witnessedCurrent=p.proof?.currentControl===true && Boolean(ownsActivity || ownsReply || reacquiringHead);
          // A collector can start after the user submitted and switched tabs.
          // Recheck that the running turn still belongs to the only open copy
          // before and after saving its first observation.
          requireSoleChat = !focused && !witnessedCurrent && !basis.activity && basis.current?.phase === 'complete' &&
            p.phase === 'running' && Boolean(p.proof?.primaryTurnId) && await soleOpenChat(live.id, link.id);
          const isolatedPermission = !focused && !witnessedCurrent && p.phase==='awaiting_permission' &&
            Boolean(p.permissionMessageId && p.proof?.permissionTurnId && p.proof.permission && p.proof.currentControl) &&
            await soleOpenChat(live.id,link.id);
          requireSoleChat ||= isolatedPermission;
          // A bookmark reopened in a new tab can still be running on the same
          // Work turn. Verify both departure and exclusivity through commit.
          if(p.proof?.reacquire===true && p.proof.currentControl===true &&
              ['running','awaiting_permission'].includes(p.phase) && basis.activity?.source &&
              basis.activity.source.tabId!==sender.tab.id && BookmarkModel.sameActivity(basis.activity,p.basis) &&
              await activitySourceDeparted(basis.activity) && await soleOpenChat(live.id,link.id)){
            departedActivity=basis.activity;
            requireSoleChat=true;
          }
          activityCurrentGuard=focused && !witnessedCurrent && !(p.phase==='complete' && p.proof?.complete===true && p.proof?.output===true &&
            p.proof?.active===false && p.proof?.currentControl===false);
          if(p.phase==='complete' && p.proof?.reacquire===true && p.proof.complete===true && p.proof.output===true &&
              p.proof.active===false && p.proof.currentControl===false){
            let basis;try{basis=BookmarkModel.normalizeActivity(p.basis);}catch{}
            if(basis && ['running','unresolved'].includes(basis.phase) && basis.source.tabId!==sender.tab.id &&
                await activitySourceDeparted(basis))departedActivity=basis;
          }
          const result=await openedArchive.dispatch('activity-observe',{...p,proof:{...p.proof,
              recovery:closedWatch.activityRecovery(sender.tab.id,link.id),departedSource:departedActivity,soleOpenChat:requireSoleChat},id:link.id,sourceTabId:sender.tab.id,
            source:{...source,current:focused||witnessedCurrent||isolatedPermission}},undefined,authorizeReply);
          await closedWatch.observed(sender.tab.id,link.id,result);return result;
        }
        if (message.action === 'reply-observe' && (!Number.isSafeInteger(p.observedAt) || p.observedAt > Date.now() + 1000)) throw new Error();
        if(message.action==='reply-observe' && p.activitySuccessor){
          let basis;try{basis=BookmarkModel.normalizeActivity(p.activityBasis);}catch{}
          if(basis && ['running','unresolved'].includes(basis.phase) && basis.source.tabId!==sender.tab.id && await activitySourceDeparted(basis))departedActivity=basis;
          const proof=p.activitySuccessor;
          activitySuccessor={adapter:proof.adapter,route:link.id,predecessorId:proof.predecessorId,predecessorTurnId:proof.predecessorTurnId,
            messageId:proof.messageId,userMessageId:proof.userMessageId,sourceTabId:sender.tab.id,departedSource:departedActivity};
        }
        const result = await openedArchive.dispatch(message.action, { id: link.id, sourceTabId: sender.tab.id, author: p.author, phase: p.phase,
          messageId: p.messageId, userMessageId: p.userMessageId, userMessageIds: p.userMessageIds,
          workExecution:p.workExecution?BookmarkWorkExecution.normalize(p.workExecution):undefined,
          ...(executionAssociation?{executionSource:executionAssociation}:{}),
          precedingMessageIds: p.precedingMessageIds,
          activityBasis:p.activityBasis,activitySuccessor,
          evidence: BookmarkModel.normalizeEvidence(p.evidence,{documentId:message.documentId,routeEpoch:message.routeEpoch}),
          completedTurn: p.completedTurn && { route: p.completedTurn.route, turnId: p.completedTurn.turnId, actions:p.completedTurn.actions===true, predecessorId:p.completedTurn.predecessorId, composer:p.completedTurn.composer===true },
          activeTurn: p.activeTurn && { route: p.activeTurn.route, turnId: p.activeTurn.turnId },
          observedAt: p.observedAt, baseRevision: p.baseRevision, permissionCleared: p.permissionCleared === true,
          initialBaseline: p.initialBaseline && { author: p.initialBaseline.author, phase: p.initialBaseline.phase,
            messageId: p.initialBaseline.messageId, userMessageId: p.initialBaseline.userMessageId, revision: p.initialBaseline.revision,
            observedAt:p.initialBaseline.observedAt,documentId:p.initialBaseline.documentId===message.documentId?message.documentId:null,
            documentStartedAt:p.initialBaseline.documentStartedAt,marker:p.initialBaseline.marker &&
              {generation:p.initialBaseline.marker.generation,approval:p.initialBaseline.marker.approval} },
          prior: p.prior && { author: p.prior.author, phase: p.prior.phase, messageId: p.prior.messageId,
            userMessageId: p.prior.userMessageId, revision: p.prior.revision } }, undefined, authorizeReply);
        if (message.action === 'reply-observe') {
          if (result.accepted && !closedWatch.isTemporary(sender.tab))
            void closedWatch.sourceChanged(sender.tab.id, result.current, message).catch(() => {});
          await closedWatch.observed(sender.tab.id, link.id, result);
        }
        return {...result,...(message.action==='reply-check'?{sourceTabId:sender.tab.id}:{}),
          permissionViewKnown:permissionViews.get(sender.tab.id)?.documentId===message.documentId};
      })().then(result => respond({ ok: true, ...result }), error => respond({ ok: false, reason: ['reply-route-changed','no-fresh-history','history-mismatch'].includes(error.message) ? error.message : ['closed-check-canceled','opened-check-stale'].includes(error.message) ? 'reply-recovery-canceled' : 'background-check-rejected' }));
      return true;
    }
    if (message?.channel === 'session-bookmarks-quick') {
      if (sender.frameId !== 0 || !Number.isInteger(sender.tab?.id) || !Number.isInteger(sender.tab?.windowId) || !['quick-check', 'quick-add'].includes(message.action)) return false;
      let link;
      try {
        if (new URL(sender.url).origin !== 'https://chatgpt.com' || new URL(sender.tab.url).origin !== 'https://chatgpt.com') return false;
        link = BookmarkModel.normalizeURL(message.url);
        if (link.kind !== 'chatgpt') return false;
      } catch { return false; }
      (async () => {
        const authorize = async () => {
          const tab = await chrome.tabs.get(sender.tab.id);
          let same = false;
          try { same = tab.windowId === sender.tab.windowId && BookmarkModel.normalizeURL(tab.pendingUrl || tab.url).id === link.id; } catch {}
          if (!same) throw Object.assign(Error('当前页面已切换，请在当前会话重试'), { code: 'QUICK_ROUTE_CHANGED' });
          return tab;
        };
        const tab = await authorize();
        const title = typeof tab.title === 'string' ? tab.title.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 200) : '';
        const panel = panels.get(tab.windowId);
        const categoryId = panel && panelVisibility.get(panel.port)?.visible ? panel.categoryId : null;
        return repository.dispatch(message.action, { url: link.url, title: title || 'ChatGPT', categoryId }, undefined, authorize);
      })().then(result => respond({ ok: true, bookmarked: result.bookmarked }),
        error => respond({ ok: false, code: error.code || 'QUICK_STORAGE_FAILED', error: error.message || '收藏读取或保存失败，请在侧栏检查' }));
      return true;
    }
    if (sender.url !== chrome.runtime.getURL('panel.html') || message?.channel !== 'session-bookmarks') return false;
    if(message.action==='open-bookmark'){
      bookmarkOpen.open(message.payload?.id,message.payload?.windowId).then(result=>respond({ok:true,...result}),
        error=>respond({ok:false,opened:error.opened===true,error:error.message}));return true;
    }
    if (message.action === 'sync-current') {
      currentSelection.run(message.payload?.windowId).then(result=>respond({ok:true,...result}),
        error=>respond({ok:false,error:error.message}));return true;
    }
    if (message.action === 'reply-select') return false;
    if (message.action === 'marker-status') {
      const incognito = message.payload?.incognito === true;
      const removed = new Set([...openedArchive.current(), ...openedArchive.current(true)].map(b => b.id));
      respond({ ok: true, openedArchive: openedArchive.current(incognito),
        projections: openedArchive.projections(incognito),
        permissionViews:[...permissionViews.values()].filter(v => !removed.has(v.id) || v.incognito === incognito) });
      void openedArchive.sync().catch(() => {});
      return false;
    }
    if (message.action === 'receiver-status') {
      Promise.all([receivers.snapshot(message.payload?.incognito === true),closedWatch.confirmations()]).then(([records,confirmed]) => { respond({ ok: true, records:[...records,...confirmed], projections:repository.projections() }); void receivers.scan().catch(() => {}); },
        () => respond({ ok: false, error: '页面状态读取失败。' }));
      return true;
    }
    if (message.action === 'refresh-sessions') {
      const windowId = message.payload?.windowId;
      const matchesPanel = [...panelVisibility.entries()].some(([port, panel]) => panel.windowId === windowId &&
        (!sender.documentId || port.sender.documentId === sender.documentId));
      if (!matchesPanel || sender.tab && sender.tab.windowId !== windowId) return false;
      openedRefresh.withManualRun(() => closedWatch.withManualRun(() => sessionRefresh.run(message.payload))).then(async result => {
        let tracking;
        try { tracking = await closedWatch.continueAfterManual(result); }
        catch { tracking = { scheduled: 0, warning: '后台复查安排失败' }; }
        respond({ ok: true, ...result, tracking });
        void chrome.runtime.sendMessage?.({ channel: BookmarkCodexStatus.CHANNEL, action: 'refreshed' }).catch(() => {});
      },
        () => respond({ ok: false, error: '刷新失败，请重试。' }));
      return true;
    }
    if (message.action === 'collect-diagnostics') {
      BookmarkDiagnostics.collect({ browser: chrome, repository, readOpened: openedArchive.readOpened, incognito: message.payload?.incognito === true,
        codexStatus, model: BookmarkModel, backgroundVersion: BACKGROUND_VERSION,
        collectionHealth:id=>openedRefresh.health(id), receiverHealth:id=>receivers.health(id),
        targetId: message.payload?.targetId, windowId: message.payload?.windowId }).then(
        async diagnostic => {
          diagnostic.monitorPersistence = closedWatch.persistence();
          diagnostic.bookmarkOpen = await bookmarkOpen.snapshot(message.payload?.targetId);
          respond({ ok: true, diagnostic });
        }, () => respond({ ok: false, error: '状态诊断读取失败。' }));
      return true;
    }
    if (message.action === 'codex-open-state') {
      codexOpenState(message.payload).then(() => respond({ ok: true }), error => respond({ ok: false, error: error.message }));
      return true;
    }
    if (message.action === 'codex-status') {
      codexStatus.read().then(snapshot => respond({ ok: true, snapshot }), () => respond({ ok: true, snapshot: BookmarkCodexStatus.emptySnapshot() }));
      return true;
    }
    if (message.action === 'codex-connect') {
      codexStatus.probe(message.payload).then(snapshot => respond({ ok: true, snapshot }),
        () => respond({ ok: false, error: 'Codex 连接检测失败，请重试。' }));
      return true;
    }
    if (['dots-get', 'dots-add', 'dots-open', 'dots-pro-get', 'dots-pro-set'].includes(message.action)) {
      const windowId = message.payload?.windowId;
      const matchesPanel = [...panelVisibility.entries()].some(([port, panel]) => panel.windowId === windowId &&
        (!sender.documentId || port.sender.documentId === sender.documentId));
      if (sender.tab && sender.tab.windowId !== windowId) return false;
      if (!matchesPanel) {
        respond({ ok: false, code: 'panel-not-registered' });
        return false;
      }
      const operation = async () => {
        // Reserve for the explicit opt-in window before the preference storage event reaches other panels.
        let guide;
        if (message.action === 'dots-pro-set' && message.payload.enabled === true && hasVisiblePanel(windowId))
          guide = await dotsGuide.claim(windowId, true).catch(() => ({ show: false }));
        try {
          const result = await dots.dispatch(message.action, message.payload);
          if (message.action === 'dots-pro-set' && message.payload.enabled === false) await dotsGuide.release();
          if (message.action === 'dots-get' && result.snapshot?.eligible && hasVisiblePanel(windowId))
            guide = await dotsGuide.claim(windowId, true).catch(() => ({ show: false }));
          return { ...result, ...(guide ? { guide } : {}) };
        } catch (error) {
          if (guide?.show) await dotsGuide.release(windowId, guide.token).catch(() => {});
          throw error;
        }
      };
      operation().then(result => respond({ ok: true, ...result }),
        error => respond({ ok: false, error: error.message }));
      return true;
    }
    if (message.action === 'dots-guide-shown') {
      const windowId = message.payload?.windowId;
      const matchesPanel = [...panelVisibility.entries()].some(([port, panel]) => panel.windowId === windowId &&
        (!sender.documentId || port.sender.documentId === sender.documentId));
      if (!matchesPanel || sender.tab && sender.tab.windowId !== windowId) return false;
      const acknowledge = async () => {
        if (!hasVisiblePanel(windowId)) return { shown: false };
        if (typeof message.payload?.runId === 'string') return await onboarding.dotsPresented(windowId, message.payload.runId) ?
          dotsGuide.shownInTour() : { shown: false };
        return dotsGuide.shown(windowId, message.payload?.token);
      };
      acknowledge().then(result => respond({ ok: true, ...result }),
        () => respond({ ok: false, error: 'Dots 教程状态保存失败。' }));
      return true;
    }
    if (typeof message.action === 'string' && message.action.startsWith('tutorial-')) {
      const windowId = message.payload?.windowId;
      // Bind requests to a live panel document when Chrome provides documentId.
      const matchesPanel = [...panelVisibility.entries()].some(([port, panel]) => panel.windowId === windowId &&
        (!sender.documentId || port.sender.documentId === sender.documentId));
      if (!matchesPanel || sender.tab && sender.tab.windowId !== windowId) return false;
      const operation = async () => {
        if (message.action === 'tutorial-geometry') {
          const [tab] = await chrome.tabs.query({ active: true, windowId });
          if (!tab?.active || tab.windowId !== windowId || tab.pendingUrl && tab.pendingUrl !== tab.url) return { geometry: null };
          try { if (BookmarkModel.normalizeURL(tab.url).kind !== 'chatgpt') return { geometry: null }; } catch { return { geometry: null }; }
          const response = await chrome.tabs.sendMessage(tab.id, { channel: BookmarkOnboarding.CHANNEL, action: 'quick-geometry' }, { frameId: 0 });
          const [current] = await chrome.tabs.query({ active: true, windowId });
          if (current?.id !== tab.id || current.windowId !== windowId || !current.active || current.url !== tab.url ||
              current.pendingUrl && current.pendingUrl !== current.url) return { geometry: null };
          const geometry = response?.geometry;
          return { geometry: geometry && [geometry.centerY, geometry.innerHeight, geometry.devicePixelRatio].every(Number.isFinite) &&
            geometry.innerHeight > 0 && geometry.devicePixelRatio > 0 && geometry.centerY >= 0 && geometry.centerY <= geometry.innerHeight ?
            { centerY: geometry.centerY, innerHeight: geometry.innerHeight, devicePixelRatio: geometry.devicePixelRatio } : null };
        }
        if (message.action !== 'tutorial-handoff') return onboarding.dispatch(message.action, message.payload);
        const tabs = await chrome.tabs.query({ active: true, windowId });
        const tab = tabs.find(t => t.active && t.windowId === windowId);
        if (!tab) throw Error('请先打开 ChatGPT 会话页。');
        const ready = await chrome.tabs.sendMessage(tab.id, { channel: BookmarkOnboarding.CHANNEL, action: 'hint-ready' });
        if (!ready?.ready) throw Error('当前网页没有可用的悬浮球。');
        return onboarding.dispatch(message.action, { ...message.payload, tabId: tab.id });
      };
      operation().then(async result => {
        if (message.action === 'tutorial-geometry') return result;
        const current = await onboarding.dispatch('tutorial-open', { windowId });
        const visible = await tutorialTabs.sync(current, windowId);
        return result.handoff ? result : visible;
      }).then(result => {
        respond({ ok: true, ...result }); if (message.action !== 'tutorial-geometry') void notifyTutorial(windowId);
        if (result.handoff && chrome.sidePanel.close) void chrome.sidePanel.close({ windowId }).catch(() => {});
      }, error => respond({ ok: false, error: error.message || '教程读取或保存失败。' }));
      return true;
    }
    if (['auto-group-get', 'auto-group-set', 'group-created-tab'].includes(message.action)) {
      const operation = message.action === 'auto-group-get' ? tabGroups.getEnabled().then(enabled => ({ enabled })) :
        message.action === 'auto-group-set' ? tabGroups.setEnabled(message.payload?.enabled).then(() => ({ enabled: message.payload.enabled })) :
        tabGroups.groupCreatedTab(message.payload?.tabId, message.payload?.createdURL);
      operation.then(result => respond({ ok: true, ...result }), () => respond({ ok: false,
        error: message.action === 'group-created-tab' ? '页面已打开，自动分组失败。' : '自动分组选项保存或读取失败。' }));
      return true;
    }
    if (message.action === 'stats-today') {
      statistics.dispatch('stats-today').then(result => respond({ ok: true, ...result }), () => respond({ ok: false, error: '统计读取失败。' }));
      return true;
    }
    if (['reply-check', 'reply-observe', 'stats-start', 'stats-record'].includes(message.action)) return false;
    repository.dispatch(message.action, message.payload).then(
      result => respond({ ok: true, ...result }),
      error => respond({ ok: false, error: error.message })
    );
    return true;
  });

  function activate(switching) {
    if (!switching) void configurePanel();
    void refreshCadence.initialize().catch(() => {});
    void tutorialTabs.releaseWindow().catch(() => {});
    void sessionRefresh.recover().then(() => switching ? closedWatch.reconcile() : closedWatch.recover()).catch(() => {});
    void openedRefresh.recover().catch(() => {});
    void collectionLifecycle.sync().catch(() => {});
    void dots.recoverCollectors().catch(() => {});
    if (switching) void receivers.scan().catch(() => {});
  }
  return { activate, repository, receivers, collectionLifecycle, openedRefresh, closedWatch, invalidateReplySource,
    dots, openedArchive, currentSelection, bookmarkOpen, notifyTutorial, tutorialTabs, onboarding,
    activeRepository, sessionRefresh, panelVisibility, permissionViews, notifyMarkers };
}

const defaultWorkbench = BookmarkLibraryRuntime.start(chrome, createWorkbench);
// Browser regressions inspect the default library through the Chrome debugger.
const { activeRepository, bookmarkOpen, closedWatch, collectionLifecycle, currentSelection, dots, invalidateReplySource,
  notifyMarkers, onboarding, openedArchive, openedRefresh, panelVisibility, permissionViews, receivers, repository,
  sessionRefresh } = defaultWorkbench;
