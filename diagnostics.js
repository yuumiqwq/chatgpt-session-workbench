(function (root) {
  'use strict';
  const CHANNEL = 'session-bookmarks-diagnostics';
  const INCIDENT_LIMIT = 20, INCIDENT_MAX_LENGTH = 24000, INCIDENT_STALE_MS = 15 * 60 * 1000;
  const stages = new Set(['initializing', 'observing', 'idle', 'generating', 'candidate', 'completed', 'awaiting_permission', 'init-error', 'optional-error', 'check-error', 'send-error']);
  const reasons = new Set(['script-start', 'observer-registered', 'context-invalidated', 'runtime-disconnected', 'reply-init-failed',
    'quick-guide-init-failed', 'statistics-init-failed', 'background-check-rejected', 'background-no-response', 'reply-route-changed', 'reply-recovery-canceled', 'reply-check-failed', 'unsupported-route',
    'no-valid-tail', 'background-observation-rejected', 'reply-observe-failed', 'storage-accepted', 'storage-synchronized','work-history-complete','work-rendered-complete','replaced-document-complete',
    'stale-observation-rejected', 'user-committed', 'permission-controls', 'generation-signal', 'completion-signal-quiet',
    'generation-ended-quiet', 'no-active-signal', 'dots-native-entry', 'unproven-history-tail','unread-sampled']);
  const version = value => typeof value === 'string' && /^\d{1,3}\.\d{1,3}\.\d{1,3}(?:\.\d{1,3})?$/.test(value) ? value : null;
  const code = value => {
    if (typeof value !== 'string') return null;
    const [v, reason] = value.split(':');
    return version(v) && reasons.has(reason) ? `${v}:${reason}` : null;
  };
  const identifier = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value) ? value : null;
  const executionId = value => typeof value === 'string' && /^[a-zA-Z0-9_:-]{1,160}$/.test(value) ? value : null;
  const activityReasons=new Set(['accepted','activity-replay','activity-unproven-source','activity-stale-revision','activity-stale-source',
    'activity-stale-instance','activity-message-mismatch','activity-permission-unresolved','activity-unproven-completion','activity-ended-instance',
    'activity-current-control-required','activity-permission-identity-required','activity-invalid','reply-route-changed','background-check-rejected']);
  const MARKER_MAX_LENGTH = 48000;
  const decisions = new Set(['accepted', 'unchanged', 'not-bookmarked', 'activity-instance-required', 'retired-identity', 'unknown-unproven', 'older-observation',
    'answered-user', 'missing-user-ancestry', 'unwitnessed-continuation', 'unwitnessed-restart', 'stale-revision', 'uninitialized-revision',
    'invalid-source-evidence', 'missing-instance-evidence', 'stale-source-sequence', 'unwitnessed-permission-exit', 'unwitnessed-generation-end',
    'unproven-message-order', 'unwitnessed-permission-instance', 'unwitnessed-instance']);
  const choose = (value, allowed) => allowed.includes(value) ? value : null;
  const snapshotReason = value => choose(value,['not-sampled','valid','no-messages','reply-render-failed','retained-route','empty-user','known-user-replay','message-user-conflict','unwitnessed-restart']);
  const booleans = (value, keys) => Object.fromEntries(keys.map(key => [key, value?.[key] === true]));
  function tail(value) {
    if (!value) return null;
    return { author: ['user', 'assistant', 'tool'].includes(value.author) ? value.author : null,
      phase: ['complete', 'generating', 'unknown', 'awaiting_permission'].includes(value.phase) ? value.phase : 'unknown',
      messageId: identifier(value.messageId), userMessageId: identifier(value.userMessageId) };
  }
  function page(value) {
    return { version: version(value.version), collector: ['running', 'failed'].includes(value.collector) ? value.collector : null,
      stage: stages.has(value.stage) ? value.stage : null, reason: code(value.reason), result: code(value.result), tail: tail(value.tail),
      sampledAt: integer(value.sampledAt), visibility: choose(value.visibility, ['visible', 'hidden']),
      evidence: evidence(value.evidence), structure: cleanStructure(value.structure), collection: collection(value.collection) };
  }
  function cleanStructure(value) {
    if(!value)return null;
    const layout=v=>({rendered:v?.rendered===true,cssHidden:v?.cssHidden===true,
      inViewport:typeof v?.inViewport==='boolean'?v.inViewport:null});
    const scope=value.conversation;
    return {conversation:scope?{reason:choose(scope.reason,['canonical','no-primary','ambiguous-primary','unpaired-primary','conflicting-primary','local-route-mismatch','local-primary']),
      routeId:identifier(scope.routeId),localId:identifier(scope.localId)}:null,
      turns:(Array.isArray(value.turns)?value.turns:[]).slice(-6).map(t=>({turnId:identifier(t.turnId),
      phase:choose(t.phase,['complete','in_progress','pending']),recognized:integer(t.recognized),assistantHeading:t.assistantHeading===true,...layout(t)})),
      stops:(Array.isArray(value.stops)?value.stops:[]).slice(0,4).map(s=>({
        label:choose(s.label,['Stop generating','停止生成','停止']),testId:choose(s.testId,['stop-button','stop-generating-button']),
        composerOwned:s.composerOwned===true,disabled:s.disabled===true,...layout(s)}))};
  }
  function evidence(value) {
    if (!value) return null;
    const p = value.permission;
    return { messages: integer(value.messages), permission: p ? { detected: p.detected === true,
      state: p.detected ? 'present' : p.reason === 'no-tail' || p.reason === 'unbounded-action-pair' || p.allow || p.deny ? 'unknown' : 'absent',
      reason: choose(p.reason, ['no-tail','not-assistant','completed-turn','action-pair','no-action-pair','unbounded-action-pair']),
      scope: choose(p.scope, ['message-turn','work-turn']), controls: integer(p.controls), allow: integer(p.allow), deny: integer(p.deny), depth: integer(p.depth) } : null,
      generation: booleans(value.generation, ['active','turn','message','streaming','stop','ariaBusy']),
      composer: booleans(value.composer, ['recognized','running','currentHead','permission']),
      completion: booleans(value.completion, ['turn','message','streamingEnded','actions']),
      ...(value.lineage?{lineage:cleanLineage(value.lineage)}:{}) };
  }
  function cleanLineage(value) {
    return {storedRevision:integer(value.storedRevision),storedAssistantIndex:integer(value.storedAssistantIndex),
      storedUserIndex:integer(value.storedUserIndex),currentUserIndex:integer(value.currentUserIndex),tailIndex:integer(value.tailIndex),
      ...booleans(value,['pairedTail','orderedStoredAssistant']),branchProof:'unavailable',omitted:integer(value.omitted),
      entries:(Array.isArray(value.entries)?value.entries:[]).slice(-15).map(n=>({index:integer(n.index),author:choose(n.author,['user','assistant','tool']),
        messageId:identifier(n.messageId),realMessageId:identifier(n.realMessageId),turnId:identifier(n.turnId),turnState:choose(n.turnState,['complete','in_progress','pending'])}))};
  }
  function collection(value) {
    if (!value) return null;
    return { route: refreshId(value.route), epoch: integer(value.epoch), documentStartedAt: Number.isFinite(value.documentStartedAt) && value.documentStartedAt>=0 && value.documentStartedAt<=Number.MAX_SAFE_INTEGER ? value.documentStartedAt : null,
      observedAt: integer(value.observedAt), observed: tail(value.observed), stored: tail(value.stored), acknowledged: tail(value.acknowledged),
      workExecution:value.stored?.workExecution?{turnId:identifier(value.stored.workExecution.turnId),messageId:identifier(value.stored.workExecution.messageId),
        userMessageId:identifier(value.stored.workExecution.userMessageId),exchangeId:identifier(value.stored.workExecution.exchangeId)}:null,
      health: health(value.health),
      lifecycle:value.lifecycle?{supported:value.lifecycle.supported===true,status:choose(value.lifecycle.status,['idle','pending','held','unavailable'])}:null,
      ...booleans(value, ['checked','enabled','checking','sending','suspended']),
      baseRevision: integer(value.baseRevision), storedRevision: integer(value.storedRevision), lastCheckAt: integer(value.lastCheckAt),
      snapshotReason: snapshotReason(value.snapshotReason),
      ...(value.boundWorkCheck?{boundWorkCheck:{at:integer(value.boundWorkCheck.at),viewportNotified:value.boundWorkCheck.viewportNotified===true,
        reason:value.boundWorkCheck.reason==='reloaded-document'?'reloaded-document':snapshotReason(value.boundWorkCheck.reason),
        source:choose(value.boundWorkCheck.source,['history','rendered-turn']),
        status:choose(value.boundWorkCheck.status,['checking','confirmed','unavailable','no-fresh-history','history-mismatch','reply-route-changed','activity-stale-source','activity-stale-revision','background-check-rejected'])}}:{}),
      ...(value.replacementCheck?{replacementCheck:{at:integer(value.replacementCheck.at),atEnd:value.replacementCheck.atEnd===true,
        status:choose(value.replacementCheck.status,['checking','confirmed','unavailable','no-fresh-history','history-mismatch','reply-route-changed','activity-stale-source','background-check-rejected'])}}:{}),
      localHead: identifier(value.localHead),
      localSend: value.localSend ? { userMessageId: identifier(value.localSend.userMessageId), at: integer(value.localSend.at),
        detached:value.localSend.detached===true,realUserMessageId:identifier(value.localSend.realUserMessageId) } : null,
      pendingSend: value.pendingSend ? { at: integer(value.pendingSend.at), strict: value.pendingSend.strict===true,
        committedUser: identifier(value.pendingSend.committedUser) } : null,
      decision: value.decision ? { at: integer(value.decision.at), status: choose(value.decision.status, ['sending','accepted','synchronized','rejected','timeout','transport-error']),
        reason: decisions.has(value.decision.reason) ? value.decision.reason : null, revision: integer(value.decision.revision) } : null,
      attempt: value.attempt ? { observedAt: integer(value.attempt.observedAt), revision: integer(value.attempt.revision),
        tries: integer(value.attempt.tries), blocked: value.attempt.blocked === true } : null,
      history: (Array.isArray(value.history) ? value.history : []).slice(-16).map(event => ({ at: integer(event.at),
        stage: stages.has(event.stage) ? event.stage : null, reason: code(event.reason), phase: tail(event).phase, revision: integer(event.revision),
        ...(event.gap?{gap:{reason:snapshotReason(event.gap.reason),messages:integer(event.gap.messages),visibility:choose(event.gap.visibility,['visible','hidden'])}}:{}) })) };
  }
  function health(value) {
    if(!value)return null;
    const at=Date.now(), validAt=integer(value.lastValidReadAt), failureAt=integer(value.failureSince);
    return {documentId:identifier(value.documentId),routeEpoch:integer(value.routeEpoch),currentValid:value.currentValid===true,pending:value.pending===true,
      confirmationBasis:choose(value.confirmationBasis,['history','activity']),
      activity:activity(value.activity),
      activityBinding:value.activityBinding?{instance:executionId(value.activityBinding.instance),messageId:identifier(value.activityBinding.messageId)}:null,
      activityProof:value.activityProof?{adapter:choose(value.activityProof.adapter,['composer-form-v1','bound-reply-v1']),
        head:identifier(value.activityProof.head),primaryTurnId:identifier(value.activityProof.primaryTurnId),
        permissionTurnId:identifier(value.activityProof.permissionTurnId),
        primaryUserMessageId:identifier(value.activityProof.primaryUserMessageId),replyId:identifier(value.activityProof.replyId),
        ...booleans(value.activityProof,['currentControl','active','complete','output','permission']),
        outputEvidence:value.activityProof.outputEvidence?{anchor:choose(value.activityProof.outputEvidence.anchor,['work-agent','work-heading','message-role']),
          ...booleans(value.activityProof.outputEvidence,['body','rendered','text'])}:null}:null,
      activityDecision:value.activityDecision?{at:integer(value.activityDecision.at),status:choose(value.activityDecision.status,['accepted','synchronized','rejected']),
        reason:activityReasons.has(value.activityDecision.reason)?value.activityDecision.reason:null}:null,
      permissionView:value.permissionView?{status:choose(value.permissionView.status,['present','absent']),sequence:integer(value.permissionView.sequence),bound:typeof value.permissionView.key==='string'}:null,
      lastAttemptAt:integer(value.lastAttemptAt),lastRespondedAt:integer(value.lastRespondedAt),lastValidReadAt:validAt,
      failureSince:failureAt,lastFailureReason:choose(value.lastFailureReason,['no-data','state-conflict','unacknowledged','candidate',
        'unproven-history-tail','invalid-receipt','document-changed','receiver-timeout','receiver-unavailable']),
      validAgeMs:validAt===null||validAt>at?null:at-validAt,failureAgeMs:failureAt===null||failureAt>at?null:at-failureAt,
      decision:choose(value.decision,['fresh','failing','unknown','pending'])};
  }
  function activity(value) {
    if(!value)return null;
    return {phase:choose(value.phase,['running','awaiting_permission','unresolved','complete']),instance:executionId(value.instance),
      revision:integer(value.revision),generation:integer(value.generation),approval:integer(value.approval),
      baseReplyRevision:integer(value.baseReplyRevision),messageId:identifier(value.messageId),permissionMessageId:identifier(value.permissionMessageId),
      source:value.source?{tabId:integer(value.source.tabId),documentId:identifier(value.source.documentId),
        browserDocumentId:identifier(value.source.browserDocumentId),routeEpoch:integer(value.source.routeEpoch),sequence:integer(value.source.sequence)}:null};
  }
  function marker(value, kind) {
    return kind === 'dots' || kind === 'demo' ? 'not-applicable' :
      ['assistant','tool'].includes(value?.author) && value.phase === 'awaiting_permission' ? 'green' :
      value?.author === 'assistant' && value.phase === 'complete' ? 'red' :
      value && value.phase !== 'unknown' ? 'none' : 'unknown';
  }
  const autoReasons = new Set(['foreground','guard-unavailable','window-interaction','document-changed','not-readable',
    'manual-refresh-running','no-longer-pending','recent-valid','cadence','confirmation-pending','invalid-receipt','rescanned',
    'no-data','state-conflict','state-conflict-paused','unacknowledged','receiver-timeout','receiver-unavailable','receiver-repaired','receiver-reload-requested','unverified-reload-requested',
    'opened-recovery-check','opened-recovery-queued','opened-recovery-pending','frozen','discarded','source-changed','awaiting-permission','closed-generating-check','navigation-pending','navigation-blocked','navigation-requested','still-generating','assistant-complete','background-selection',
    'background-selection-rejected','reconciliation-unconfirmed','timeout','temporary-adopted','trusted-user-takeover','tab-activated','tab-active','tab-moved','window-takeover','host-changed','canceled','no-browser-window','not-generating-or-reopened','tab-operation-failed']);
  function automaticEvent(value) {
    if(!value)return null;
    const g=value.guard, bool=v=>typeof v==='boolean'?v:null;
    return {id:refreshId(value.id),tabId:integer(value.tabId),at:integer(value.at),
      action:choose(value.action,['none','health','rescan','reload-pending','reload-blocked','reload-requested','navigate-requested']),
      result:choose(value.result,['refreshed','foreground','skipped','failed']),reason:autoReasons.has(value.reason)?value.reason:null,
      ...(value.reason==='background-selection-rejected'?{code:choose(value.code,['selection-source-changed','selection-document-changed',
        'selection-source-returned','selection-dom-changed','selection-layout-changed','selection-user-interaction','selection-not-ready','selection-receipt-invalid','selection-read-timeout','selection-rejected'])}:{}),
      guard:g?{at:integer(g.at),active:bool(g.active),windowFocused:bool(g.windowFocused),windowId:integer(g.windowId),interaction:bool(g.interaction),
        decision:choose(g.decision,['background','foreground','guard-unavailable','window-interaction','document-changed','not-readable',
          'manual-refresh-running','owned-minimized-blank','owned-background-blank','interaction-or-ownership-changed'])}:null};
  }
  function automaticRefresh(stored,targetId,at) {
    if(!stored)return {status:'unavailable'};
    const opened=stored.sessionBookmarksOpenRefresh,closed=stored.sessionBookmarksClosedWatch;
    const items=(Array.isArray(opened?.items)?opened.items:[]).map(automaticEvent).filter(Boolean)
      .sort((a,b)=>Number(b.id===targetId)-Number(a.id===targetId));
    const history=(Array.isArray(closed?.history)?closed.history:[]).filter(e=>autoReasons.has(e.reason)).slice(-10).map(automaticEvent);
    return {status:opened||closed?'recorded':'no-record',collectedAt:at,
      opened:opened?{startedAt:integer(opened.startedAt),finishedAt:integer(opened.finishedAt),
        summary:Object.fromEntries(['refreshed','foreground','skipped','failed'].map(k=>[k,integer(opened[k])])),
        lastNavigation:automaticEvent(opened.lastNavigation),recovery:automaticEvent(opened.recovery),items:items.slice(0,16),omittedItems:Math.max(0,items.length-16)}:null,
      closed:closed?{lastNavigation:automaticEvent(closed.lastNavigation),history,
        pausedConflicts:(closed.conflicts||[]).filter(c=>!targetId||c.id===targetId).slice(-16).map(c=>({id:refreshId(c.id),revision:integer(c.revision),activityRevision:integer(c.activityRevision),at:integer(c.at),reason:'state-conflict-paused'})),
        recoveryJobs:(closed.jobs||[]).filter(j=>j.mode==='opened-recovery').slice(0,16).map(j=>({id:refreshId(j.id),sourceTabId:integer(j.source?.tabId),
          documentId:identifier(j.source?.documentId),routeEpoch:integer(j.source?.routeEpoch),revision:integer(j.revision),dueAt:integer(j.dueAt)})),
        temporaryConfirmations:(closed.confirmations||[]).filter(c=>!targetId||c.id===targetId).slice(0,16).map(c=>({id:refreshId(c.id),source:'temporary-page',
          sourceTabId:integer(c.source?.tabId),checkedAt:integer(c.checkedAt),contentVersion:version(c.version),confirmed:{...tail(c.confirmed),revision:integer(c.confirmed?.revision)}}))}:null};
  }
  function refreshObservation(value = {}) {
    return { stage: stages.has(value?.stage) ? value.stage : null, reason: code(value?.reason), result: code(value?.result) };
  }
  const refreshCodes = new Set(['queued', 'loaded', 'reloaded', 'rescanned', 'native-reread', 'native-disconnected',
    'native-thread-missing', 'native-state-unknown', 'unsupported', 'temporary-capacity-exhausted', 'temporary-adopted',
    'temporary-close-failed', 'route-changed', 'no-data', 'state-conflict', 'receiver-unavailable-or-unsafe-reload',
    'initialization-timeout', 'tab-operation-failed', 'task-interrupted', 'dots-binding-unverified', 'receiver-version-mismatch', 'manual-only', 'assistant-not-hydrated',
    'unread-sampled','unverified-unread','document-changed','window-unavailable','receiver-timeout','source-changed','receipt-invalidated']);
  const integer = x => Number.isSafeInteger(x) && x >= 0 ? x : null;
  const refreshId = x => typeof x === 'string' && /^(chatgpt|codex|dots):[a-zA-Z0-9_-]{1,128}$/.test(x) ? x : null;
  const refreshStage = x => stages.has(x) || ['navigation', 'hydration', 'no-data', 'receiver-unavailable', 'receiver-timeout','document-restarted'].includes(x) ? x : null;
  function refresh(value) {
    if (!value || value.schema !== 1) return null;
    const codes = refreshCodes;
    const detail = d => ({ id: typeof d.id === 'string' && /^(chatgpt|codex|dots):[a-zA-Z0-9_-]{1,128}$/.test(d.id) ? d.id : null,
      kind: ['chatgpt', 'codex', 'dots'].includes(d.kind) ? d.kind : null,
      ...(Array.isArray(d.aliases)?{aliases:d.aliases.map(refreshId).filter(Boolean).slice(0,200),omittedAliases:Math.max(0,d.aliases.length-200)}:{}),
      result: ['pending','success','failed','skipped'].includes(d.result) ? d.result : null,
      reason: codes.has(d.reason) ? d.reason : null,
      collectionResult: ['success','failed','skipped'].includes(d.collectionResult) ? d.collectionResult : null,
      collectionReason: codes.has(d.collectionReason) ? d.collectionReason : null,
      originalTabId: integer(d.originalTabId), createdTabId: integer(d.createdTabId),
      cleanup: ['not-created','closed','retained','failed','ownership-unverified'].includes(d.cleanup) ? d.cleanup : null,
      closeAttempts: integer(d.closeAttempts), elapsedMs: integer(d.elapsedMs),
      navigationMs: integer(d.navigationMs), budgetMs: integer(d.budgetMs), lastResponseAtMs: integer(d.lastResponseAtMs), documentRestarts:integer(d.documentRestarts),
      verification: ['verified-dom','verified-unread','native-entry','saved-unverified','unknown'].includes(d.verification) ? d.verification : null,
      unread:integer(d.unread),sampledAt:integer(d.sampledAt),
      dots:dotsReading(d.dots),reconciliation:reconciliation(d.reconciliation),confirmationFailure:confirmationFailure(d.confirmationFailure),
      storageVerified: d.storageVerified === true,
      scope: d.scope === 'entry-unread' ? d.scope : null, unreadAvailable: d.unreadAvailable === true,
      transport: d.transport ? Object.fromEntries(['attempts','responses','timeouts','unavailable','errors','maxResponseMs'].map(key => [key, integer(d.transport[key])])) : null,
      timeline: (Array.isArray(d.timeline) ? d.timeline : []).slice(0,16).map(t => ({ atMs: integer(t.atMs),
        stage: refreshStage(t.stage) })),
      receiver: ['responded','unavailable','timeout-or-error'].includes(d.receiver) ? d.receiver : null,
      observation: d.observation ? { ...refreshObservation(d.observation), initialized: d.observation.initialized === true,
        stateConflict: d.observation.stateConflict === true, storedRevision: integer(d.observation.storedRevision),
        noData: d.observation.noData === true, version: version(d.observation.version),
        phase: tail({ phase: d.observation.phase }).phase, revision: integer(d.observation.revision) } : null,
      source: d.source ? detail({ ...d.source, source: null, pages: [] }) : null,
      pages: (Array.isArray(d.pages) ? d.pages : []).slice(0, 32).map(p => detail({ ...p, source: null, pages: [] })) });
    return { schema: 1, status: ['running','complete','interrupted'].includes(value.status) ? value.status : null,
      startedAt: integer(value.startedAt), completedAt: integer(value.completedAt), recoveredAt: integer(value.recoveredAt),
      total: value.details?.length || 0, success: integer(value.success), failed: integer(value.failed), skipped: integer(value.skipped),
      details: (value.details || []).slice(0, 200).map(detail), omittedDetails: Math.max(0, (value.details?.length || 0) - 200),
      recovery: (value.recovery || []).slice(0, 200).map(detail) };
  }
  // Refresh incidents remain a timestamped auxiliary snapshot in the marker report.
  async function collectIncident({ browser, now = Date.now, timeoutMs = 2000 }) {
    const report = { schema: 1, type: 'refresh-incident', version: version(browser.runtime.getManifest?.().version),
      collectedAt: now(), status: 'no-record', message: '无可用记录' };
    let stored;
    try {
      stored = await deadline(() => browser.storage.local.get('sessionBookmarksRefresh'), timeoutMs, null);
      if (stored === null) throw Error();
    } catch { return { ...report, status: 'unavailable', message: '刷新记录读取失败' }; }
    const value = stored?.sessionBookmarksRefresh;
    if (!value || value.schema !== 1 || !['running', 'complete', 'interrupted'].includes(value.status) || !Array.isArray(value.details)) return report;
    const startedAt = integer(value.startedAt), completedAt = integer(value.completedAt);
    // Recovery time is separate: reopening the browser does not make an old refresh recent.
    const eventAt = completedAt ?? startedAt, ageMs = eventAt === null ? null : report.collectedAt - eventAt;
    Object.assign(report, { refreshStatus: value.status, startedAt, completedAt, recoveredAt: integer(value.recoveredAt), eventAt, ageMs,
      stale: ageMs === null || ageMs < 0 || ageMs > INCIDENT_STALE_MS,
      summary: { total: value.details.length, success: 0, failed: 0, skipped: 0 }, details: [], omittedDetails: 0,
      expectedSkips: [], omittedExpectedSkips: 0 });
    const expectedSkip = d => d.result === 'skipped' && d.reason === 'manual-only' &&
      refreshId(d.id)?.startsWith('dots:') && (d.kind == null || d.kind === 'dots');
    const abnormal = d => d && (d.result === 'failed' || d.result === 'skipped' && !expectedSkip(d) ||
      ['failed', 'skipped'].includes(d.collectionResult) ||
      ['failed', 'ownership-unverified'].includes(d.cleanup));
    function visit(d, parentId, depth = 0, scope = 'target') {
      if (!d || typeof d !== 'object') return;
      const id = refreshId(d.id) || parentId;
      if (abnormal(d)) {
        if (report.details.length >= INCIDENT_LIMIT) report.omittedDetails++;
        else {
          const timeline = Array.isArray(d.timeline) ? d.timeline : [];
          report.details.push({ id, scope, depth, result: ['failed', 'skipped'].includes(d.result) ? d.result :
            ['failed', 'ownership-unverified'].includes(d.cleanup) ? 'failed' : d.collectionResult,
            ...(Array.isArray(d.aliases)?{aliases:d.aliases.map(refreshId).filter(Boolean).slice(0,200),omittedAliases:Math.max(0,d.aliases.length-200)}:{}),
            reason: refreshCodes.has(d.reason) ? d.reason : null,
            dots:dotsReading(d.dots),reconciliation:reconciliation(d.reconciliation),confirmationFailure:confirmationFailure(d.confirmationFailure),
            ...(['failed', 'skipped'].includes(d.collectionResult) ? { collectionResult: d.collectionResult,
              collectionReason: refreshCodes.has(d.collectionReason) ? d.collectionReason : null } : {}),
            receiver: ['responded', 'unavailable', 'timeout-or-error'].includes(d.receiver) ? d.receiver : null,
            cleanup: ['not-created', 'closed', 'retained', 'failed', 'ownership-unverified'].includes(d.cleanup) ? d.cleanup : null,
            originalTabId: integer(d.originalTabId), createdTabId: integer(d.createdTabId), elapsedMs: integer(d.elapsedMs),documentRestarts:integer(d.documentRestarts),
            stage: refreshStage(d.observation?.stage), stages: timeline.slice(-3).map(t => ({ atMs: integer(t?.atMs), stage: refreshStage(t?.stage) })) });
        }
      } else if (expectedSkip(d)) {
        if (report.expectedSkips.length >= INCIDENT_LIMIT) report.omittedExpectedSkips++;
        else report.expectedSkips.push({ id, reason: 'manual-only' });
      }
      // Journal page/source records have at most two nested levels; do not serialize their successful siblings.
      if (depth < 2) {
        visit(d.source, id, depth + 1, 'source');
        for (const page of Array.isArray(d.pages) ? d.pages : []) visit(page, id, depth + 1, 'page');
      }
    }
    for (const d of value.details) {
      if (['success', 'failed', 'skipped'].includes(d?.result)) report.summary[d.result]++;
      visit(d, null);
    }
    const hasAnomalies = report.details.length + report.omittedDetails > 0;
    report.status = hasAnomalies ? 'anomalies' : value.status === 'complete' ? 'no-anomalies' : value.status === 'running' ? 'in-progress' : 'interrupted';
    report.message = hasAnomalies ? '最近一次刷新异常快照' : value.status === 'complete' ? '最近一次刷新无异常' :
      value.status === 'running' ? '最近一次刷新尚未完成' : '最近一次刷新已中断';
    while (JSON.stringify(report, null, 2).length > INCIDENT_MAX_LENGTH && report.expectedSkips.length) { report.expectedSkips.pop(); report.omittedExpectedSkips++; }
    while (JSON.stringify(report, null, 2).length > INCIDENT_MAX_LENGTH && report.details.length) { report.details.pop(); report.omittedDetails++; }
    return report;
  }
  // On-demand structure only: no message text, prompt, URL query, or arbitrary attributes.
  function lineage(entries, stored, observed) {
    const last=entries.at(-1), predecessor=entries.findIndex(n=>n.author==='assistant' && n.id===stored?.messageId);
    const oldUser=entries.findIndex(n=>n.author==='user' && n.id===stored?.userMessageId);
    const currentUser=entries.findIndex(n=>n.author==='user' && n.id===observed?.userMessageId && n.turn===last?.turn);
    const chosen=new Set(entries.slice(-12).map((_,i)=>entries.length-Math.min(12,entries.length)+i));
    for(const i of [predecessor,oldUser,currentUser])if(i>=0)chosen.add(i);
    const index=n=>n<0?null:n;
    return {storedRevision:integer(stored?.revision),storedAssistantIndex:index(predecessor),storedUserIndex:index(oldUser),
      currentUserIndex:index(currentUser),tailIndex:index(entries.length-1),
      pairedTail:last?.author==='assistant' && currentUser>=0 && currentUser<entries.length-1,
      orderedStoredAssistant:predecessor>=0 && currentUser>predecessor,
      branchProof:'unavailable',omitted:entries.length-chosen.size,
      entries:[...chosen].sort((a,b)=>a-b).map(i=>{const n=entries[i];return {index:i,author:choose(n.author,['user','assistant','tool']),
        messageId:identifier(n.id),realMessageId:identifier(n.realId),turnId:identifier(n.turn?.closest('[data-turn-key]')?.getAttribute('data-turn-key')),
        turnState:choose(n.turn?.getAttribute('data-talvt-turn-state'),['complete','in_progress','pending'])};})};
  }
  function readPage(document, adapter, id, scriptVersion, collectorState) {
    const element = document.documentElement;
    const result = { schema: 1, id, status: 'ok', ...page({ version: scriptVersion,
      collector: element.getAttribute('data-workbench-collector'), stage: element.getAttribute('data-workbench-stage'),
      reason: element.getAttribute('data-workbench-reason'), result: element.getAttribute('data-workbench-result') }) };
    result.sampledAt = Date.now();
    result.visibility = document.hidden ? 'hidden' : 'visible';
    result.collection = collection(collectorState);
    try {
      const entries = adapter.messages(document);
      result.tail = tail(adapter.reply(document, entries));
      const execution=collectorState?.stored?.workExecution;
      if(execution?.route===id&&root.BookmarkWorkExecution?.matches(execution,adapter.executionPair?.(document,entries)))
        result.tail=tail({author:'assistant',phase:'complete',messageId:execution.messageId,userMessageId:execution.userMessageId});
      result.evidence = evidence(adapter.replyEvidence?.(document, entries));
      if(result.evidence)result.evidence.lineage=lineage(entries,collectorState?.stored,adapter.reply(document,entries));
      const view=document.defaultView||root,control=adapter.composerActivity?.(document,entries);
      const layout=node=>{
        let cssHidden=Boolean(node.closest('[hidden], [inert], [aria-hidden="true"]')),parent=node;
        for(let count=0;parent&&count<64;count++,parent=parent.parentElement){
          const css=view.getComputedStyle?.(parent);
          if(css&&(css.opacity==='0'||css.display==='none'||css.visibility==='hidden'||css.visibility==='collapse'||css.contentVisibility==='hidden'))cssHidden=true;
        }
        const rect=node.getBoundingClientRect(),width=view.innerWidth,height=view.innerHeight;
        return {rendered:adapter.visible(node),cssHidden,inViewport:Number.isFinite(width)&&Number.isFinite(height)?
          rect.width>0&&rect.height>0&&rect.right>0&&rect.bottom>0&&rect.left<width&&rect.top<height:null};
      };
      result.structure=cleanStructure({conversation:adapter.conversationEvidence?.(document),turns:[...document.querySelectorAll('[data-talvt-turn-state]')].slice(-6).map(turn=>({
        turnId:turn.closest('[data-turn-key]')?.getAttribute('data-turn-key'),phase:turn.getAttribute('data-talvt-turn-state'),
        recognized:entries.filter(item=>item.turn===turn).length,assistantHeading:Boolean(turn.querySelector('h4[data-conversation-role="assistant"]')),...layout(turn)})),
        stops:[...document.querySelectorAll('[data-testid="stop-button"], [data-testid="stop-generating-button"], button[aria-label="Stop generating"], button[aria-label="停止生成"], button[aria-label="停止"]')].slice(0,4).map(stop=>({
          label:stop.getAttribute('aria-label'),testId:stop.getAttribute('data-testid'),composerOwned:Boolean(control?.owner&&stop.closest('form')===control.owner),
          disabled:Boolean(stop.disabled||stop.getAttribute('aria-disabled')==='true'),...layout(stop)}))});
    }
    catch { result.status = 'dom-read-failed'; }
    return result;
  }
  function deadline(task, ms, fallback) {
    return new Promise(resolve => {
      const timer = setTimeout(() => resolve(fallback), ms);
      Promise.resolve().then(task).then(value => { clearTimeout(timer); resolve(value); }, () => { clearTimeout(timer); resolve(fallback); });
    });
  }
  async function collect({ browser, repository, readOpened, incognito, codexStatus, model, backgroundVersion, collectionHealth=async()=>null, receiverHealth=async()=>null, timeoutMs = 2000, targetId, windowId, now = Date.now }) {
    const startedAt = now();
    const automatic = deadline(()=>browser.storage.local.get(['sessionBookmarksOpenRefresh','sessionBookmarksClosedWatch']),timeoutMs,null);
    let loaded = await deadline(() => repository.dispatch('load'), timeoutMs, null);
    let state = loaded?.state || { bookmarks: [] }, storageReadAt = now();
    const parse = url => { try { const link = model.normalizeURL(url); return link.kind === 'chatgpt' ? link.id : null; } catch { return null; } };
    const allTabs = await deadline(() => browser.tabs.query({ url: 'https://chatgpt.com/*' }), timeoutMs, null);
    const queried = incognito == null ? allTabs : allTabs?.filter(tab => Boolean(tab.incognito) === incognito);
    const dotsTargets=(queried||[]).filter(t=>Number.isInteger(t.id)&&(windowId==null||t.windowId===windowId)&&
      (model.isDotsPage?.(t.pendingUrl||t.url)||(t.pendingUrl||t.url)==='https://chatgpt.com/'))
      .sort((a,b)=>Number(b.active===true)-Number(a.active===true)).slice(0,4);
    const dotsReadings=()=>Promise.all(dotsTargets.map(async tab=>{
      const result=await deadline(()=>browser.tabs.sendMessage(tab.id,{channel:CHANNEL,action:'read-dots'},{frameId:0}),timeoutMs,null);
      return {tabId:tab.id,status:result?.dots?'sampled':'unavailable',version:version(result?.version),reading:dotsReading(result?.dots)};
    }));
    targetId = refreshId(targetId) || parse((queried || []).find(t => t.active && (windowId == null || t.windowId === windowId))?.url);
    const prioritize = values => values.sort((a,b) => Number(b.id === targetId) - Number(a.id === targetId) || Number(b.active === true) - Number(a.active === true));
    const candidates = prioritize((queried || []).map(t => ({ tabId: t.id, id: parse(t.pendingUrl || t.url),
      active: t.active === true, windowId: integer(t.windowId), discarded: t.discarded === true, frozen: t.frozen === true })).filter(t => Number.isInteger(t.tabId) && t.id));
    const targets = candidates.slice(0, 32), tabs = new Array(targets.length);
    let cursor = 0;
    async function read(target) {
      try {
        if (parse((await browser.tabs.get(target.tabId)).url) !== target.id) return { ...target, status: 'route-changed' };
        const reply = await browser.tabs.sendMessage(target.tabId, { channel: CHANNEL, action: 'read' }, { frameId: 0 });
        if (!reply) return { ...target, status: 'receiver-unavailable' };
        if (reply.schema !== 1 || !['ok', 'dom-read-failed'].includes(reply.status)) return { ...target, status: 'invalid-response' };
        const current = await browser.tabs.get(target.tabId);
        if (reply.id !== target.id || parse(current.pendingUrl || current.url) !== target.id) return { ...target, status: 'route-changed' };
        return { ...target, status: reply.status, ...page(reply), dots:dotsReading(reply.dots), protocol: reply.collection ? 'markers' : 'legacy' };
      } catch (error) {
        return { ...target, status: /receiving end|establish connection|message port|context invalidated/i.test(error?.message || '') ? 'receiver-unavailable' : 'page-request-failed' };
      }
    }
    const native = state.bookmarks.some(b => b.kind === 'codex') ?
      deadline(() => codexStatus.read(), 6000, null) : Promise.resolve(null);
    await Promise.all(Array.from({ length: Math.min(4, targets.length) }, async () => {
      while (cursor < targets.length) {
        const index = cursor++, target = targets[index];
        const [pageResult,record,recovery]=await Promise.all([deadline(() => read(target), timeoutMs, { ...target, status: 'timeout' }),
          deadline(()=>collectionHealth(target.tabId),timeoutMs,null), deadline(()=>receiverHealth(target.tabId),timeoutMs,null)]);
        const recoveryReasons = ['not-checked','worker-restarted','document-not-ready','receiver-unavailable','injecting','rescan',
          'recovered','verified','injection-failed','receiver-timeout','state-conflict','unconfirmed-read','invalid-receipt','read-pending'];
        tabs[index]={...pageResult,health:health(record),recovery:recovery ? {
          status: choose(recovery.status, ['available','unavailable','recovering','checking','suspended']), reason: choose(recovery.reason, recoveryReasons),
          contentVersion: version(recovery.contentVersion), routeEpoch: integer(recovery.routeEpoch), recoveryPending: recovery.recoveryPending === true,
          invalidation: recovery.invalidation ? { revision: integer(recovery.invalidation.revision), ...tail(recovery.invalidation.observed),
            prior: recovery.invalidation.observed?.prior ? { ...tail(recovery.invalidation.observed.prior), revision:integer(recovery.invalidation.observed.prior.revision) } : null } : null,
          confirmed: recovery.confirmed ? { ...tail(recovery.confirmed), revision: integer(recovery.confirmed.revision) } : null,
          checkedAt: integer(recovery.checkedAt), documentId: identifier(recovery.documentId), browserDocumentId: identifier(recovery.browserDocumentId),
          history: (Array.isArray(recovery.history) ? recovery.history : []).slice(-16).map(e => ({ at: integer(e.at),
            status: choose(e.status, ['available','unavailable','recovering','checking','suspended']), reason: choose(e.reason, recoveryReasons) })) } : null};
      }
    }));
    const snapshot = await native;
    const latest = await deadline(() => repository.dispatch('load'), timeoutMs, null);
    if (latest?.state) { state = latest.state; storageReadAt = now(); }
    if (readOpened && candidates.length) {
      const ids = new Set(candidates.map(t => t.id));
      for (const b of state.bookmarks) ids.delete(b.id);
      if (ids.size) {
        const opened = await deadline(() => readOpened(incognito), timeoutMs, []);
        const removed = opened.filter(b => ids.has(b.id)).map(b => ({ ...b, openedArchive: true }));
        state = { ...state, bookmarks: [...state.bookmarks, ...removed] };
      }
    }
    const bookmarks = prioritize(state.bookmarks.filter(b => b.kind !== 'demo').map(b => ({ id: b.id, kind: b.kind,
      ...(b.openedArchive ? { openedArchive: true } : {}),
      saved: b.replyState ? { ...tail(b.replyState), revision: integer(b.replyState.revision), observedAt: integer(b.replyState.observedAt) } : null,
      activity:activity(b.activity),expected: marker(model.markerState?model.markerState(b).reply:b.replyState, b.kind) }))).slice(0, 200);
    const nativeModel = root.BookmarkCodexStatus || (typeof module !== 'undefined' && module.exports ? require('./codex-status.js') : null);
    const projectedAt = now();
    const displayed = nativeModel?.applyToState(state, snapshot || undefined, projectedAt);
    for (const b of bookmarks.filter(b => b.kind === 'codex')) b.expected = marker(displayed?.bookmarks.find(t => t.id === b.id)?.replyState, b.kind);
    for (const t of tabs) {
      const saved = bookmarks.find(b => b.id === t.id)?.saved;
      const compare = value => !value || !saved || value.phase === 'unknown' ? 'unknown' :
        ['author','phase','messageId','userMessageId'].every(key => value[key] === saved[key]) ? 'matched' : 'different';
      t.domVsSaved = compare(t.tail); t.collectorVsSaved = compare(t.collection?.stored);
      t.expectedFromDOM = marker(t.tail, 'chatgpt');
      const expected=bookmarks.find(b=>b.id===t.id)?.expected;
      t.currentControlConflict=t.evidence?.composer?.running && expected==='red'?'running-with-saved-red':null;
      const accepted=bookmarks.find(b=>b.id===t.id)?.activity,proof=t.collection?.health?.activityProof;
      t.completionConflict=['running','unresolved'].includes(accepted?.phase) && proof?.head===accepted.messageId &&
        proof.complete && !proof.currentControl && !proof.active ?
        proof.output?'bound-completion-pending':'bound-completion-without-output':null;
    }
    const wanted = new Set(bookmarks.filter(b => b.kind === 'codex').map(b => b.id.slice(6)));
    const refreshIncident = await collectIncident({ browser, now, timeoutMs });
    const storedDots=await deadline(()=>browser.storage.local.get('sessionBookmarksDotsDiagnostics'),timeoutMs,null);
    const dotsRecovery=(Array.isArray(storedDots?.sessionBookmarksDotsDiagnostics)?storedDots.sessionBookmarksDotsDiagnostics:[]).slice(-8).map(r=>({
      tabId:integer(r.tabId),version:version(r.version),sampledAt:integer(r.sampledAt),
      status:['available','recovered','unavailable'].includes(r.status)?r.status:null,reading:dotsReading(r.reading)}));
    const dots=[...await dotsReadings(),...tabs.filter(t=>t.dots).map(t=>({tabId:t.tabId,status:'sampled',version:t.version,reading:t.dots}))].slice(0,8);
    for(const tab of tabs)delete tab.dots;
    return fit({ schema: 2, type: 'marker-state', version: version(browser.runtime.getManifest?.().version), startedAt, collectedAt: now(),
      targetId, versions: { background: version(backgroundVersion), manifest: version(browser.runtime.getManifest?.().version) },
      evidenceStatus: 'current-sampled', storageReadAt, storageStatus: latest?.state ? 'ok' : loaded?.state ? 'stale-read' : 'unavailable', refreshIncident,
      automaticRefresh:automaticRefresh(await automatic,targetId,now()),
      bookmarks, tabs, dots, dotsRecovery, tabQuery: queried ? 'ok' : 'tab-query-unavailable',
      omittedBookmarks: Math.max(0, state.bookmarks.length - bookmarks.length), omittedTabs: Math.max(0, candidates.length - targets.length),
      codex: { status: !state.bookmarks.some(b => b.kind === 'codex') ? 'not-requested' : snapshot ? 'ok' : 'timeout-or-unavailable',
        connected: snapshot?.connected === true,
        observedAt: integer(snapshot?.observedAt), sampledAt: projectedAt,
        ageMs: integer(snapshot?.observedAt) === null ? null : Math.max(0, projectedAt - snapshot.observedAt),
        stale: snapshot ? !nativeModel?.isFresh(snapshot, projectedAt) : null,
        capabilities: Object.fromEntries(['completion', 'activeThread', 'approval'].map(k => [k, snapshot?.capabilities?.[k] === true])),
        activeThreadId: snapshot?.capabilities?.activeThread && wanted.has(snapshot.activeThreadId) ? snapshot.activeThreadId : null,
        hostVersion: typeof snapshot?.hostVersion === 'string' && /^\d{1,5}(?:\.\d{1,5}){2,3}$/.test(snapshot.hostVersion) ? snapshot.hostVersion : null,
        approvalSource: choose(snapshot?.approvalSource, ['disabled','not-checked','unavailable','unconfirmed','available','unsupported-protocol']),
        threads: (snapshot?.threads || []).filter(t => wanted.has(t.threadId)).map(t => ({ threadId: t.threadId, ...tail(t), updatedAt: integer(t.updatedAt) })) } });
  }
  function dotsReading(value){
    if(!value)return null;
    const bool=v=>v===true,ints=values=>(Array.isArray(values)?values:[]).slice(0,8).map(integer).filter(v=>v!==null);
    return {unread:integer(value.unread),navCount:integer(value.navCount),matchingNavCount:integer(value.matchingNavCount),
      matchingButtonCount:integer(value.matchingButtonCount),nativeButtonCount:integer(value.nativeButtonCount),
      candidates:(Array.isArray(value.candidates)?value.candidates:[]).slice(0,16).map(c=>({
        ...Object.fromEntries(['orbit','cycle','homeNav','labelPresent','disabled','readable','displayed'].map(k=>[k,bool(c?.[k])])),
        textCount:integer(c?.textCount),ariaCounts:ints(c?.ariaCounts),numericLeaves:ints(c?.numericLeaves)}))};
  }
  const reconciliation=value=>['manual-selection','selection-not-ready','selection-document-changed','selection-source-changed',
    'selection-receipt-invalid','selection-dom-changed','selection-layout-changed','selection-user-interaction','selection-read-timeout','selection-rejected'].includes(value)?value:null;
  const confirmationFailure=value=>['source-canceled','source-peer-changed','source-tab-changed','source-active','source-route-changed',
    'source-loading','source-resumed','source-window-unavailable','source-document-changed','receipt-packet-invalid','receipt-state-changed',
    'source-observation-changed'].includes(value)?value:null;
  function fit(report) {
    report.omittedForSize ||= 0;
    const nonTarget = items => (items || []).findLastIndex(item => item.id !== report.targetId);
    while (JSON.stringify(report, null, 2).length > MARKER_MAX_LENGTH) {
      const history = [...(report.tabs || [])].reverse().find(t => t.id !== report.targetId && t.collection?.history?.length);
      if (report.refreshIncident?.expectedSkips?.length) { report.refreshIncident.expectedSkips.pop(); report.refreshIncident.omittedExpectedSkips++; }
      else if(report.dots?.length>1)report.dots.pop();
      else if(report.dotsRecovery?.length>1)report.dotsRecovery.shift();
      else if (nonTarget(report.automaticRefresh?.opened?.items) >= 0) { report.automaticRefresh.opened.items.splice(nonTarget(report.automaticRefresh.opened.items),1); report.automaticRefresh.opened.omittedItems++; }
      else if (nonTarget(report.automaticRefresh?.closed?.history) >= 0) report.automaticRefresh.closed.history.splice(nonTarget(report.automaticRefresh.closed.history),1);
      else if (history) history.collection.history.shift();
      else if (nonTarget(report.panel?.rows) >= 0) { report.panel.rows.splice(nonTarget(report.panel.rows), 1); report.panel.omittedRows++; }
      else if (nonTarget(report.panel?.beforeCollection?.rows) >= 0) { report.panel.beforeCollection.rows.splice(nonTarget(report.panel.beforeCollection.rows),1); report.panel.beforeCollection.omittedRows++; }
      else if (nonTarget(report.panel?.beforeOpeningSettings?.rows) >= 0) { report.panel.beforeOpeningSettings.rows.splice(nonTarget(report.panel.beforeOpeningSettings.rows),1); report.panel.beforeOpeningSettings.omittedRows++; }
      else if (nonTarget(report.panel?.history) >= 0) report.panel.history.splice(nonTarget(report.panel.history),1);
      else if (nonTarget(report.tabs) >= 0) { report.tabs.splice(nonTarget(report.tabs), 1); report.omittedTabs++; }
      else if (nonTarget(report.bookmarks) >= 0) { report.bookmarks.splice(nonTarget(report.bookmarks), 1); report.omittedBookmarks++; }
      else if (report.refreshIncident?.details?.length) { report.refreshIncident.details.pop(); report.refreshIncident.omittedDetails++; }
      else if (report.tabs?.length > 1) { report.tabs.pop(); report.omittedTabs++; }
      else if (report.tabs?.[0]?.collection?.history?.length) report.tabs[0].collection.history.shift();
      else if (report.panel?.history?.length > 1) report.panel.history.shift();
      else if(report.dots?.[0]?.reading?.candidates?.length)report.dots[0].reading.candidates.pop();
      else break;
      report.omittedForSize++;
    }
    return report;
  }
  function fromBackground(value, { panelVersion, manifestVersion, targetId, now = Date.now }) {
    const current = value?.schema === 2 && value?.type === 'marker-state';
    // Old workers return only a historical incident. Keep that snapshot auxiliary,
    // and explicitly mark all missing live evidence instead of implying a current collection.
    const report = current ? value : { schema: 2, type: 'marker-state', collectedAt: now(), targetId: refreshId(targetId),
      evidenceStatus: 'partial-legacy-background', missing: ['current-storage','page-observations','acceptance-decisions'],
      storageStatus: 'unavailable', tabQuery: 'not-collected', bookmarks: [], tabs: [], omittedBookmarks: 0, omittedTabs: 0,
      refreshIncident: value?.type === 'refresh-incident' ? {
        type: 'refresh-incident', version: version(value.version), collectedAt: integer(value.collectedAt),
        startedAt: integer(value.startedAt), completedAt: integer(value.completedAt), eventAt: integer(value.eventAt),
        ageMs: integer(value.ageMs), stale: value.stale === true,
        summary: Object.fromEntries(['total','success','failed','skipped'].map(k => [k,integer(value.summary?.[k])])),
        details: refresh({schema:1,details:value.details || []}).details.slice(0,20) } : null };
    report.versions = { ...report.versions, panel: version(panelVersion), manifest: version(manifestVersion),
      background: current ? version(report.versions?.background) : version(value?.version),
      backgroundSource: current && report.versions?.background ? 'script' : 'legacy-reported',
      content: [...new Set((report.tabs || []).map(t => version(t.version)).filter(Boolean))] };
    const known = [report.versions.panel,report.versions.background,report.versions.manifest,...report.versions.content].filter(Boolean);
    report.versions.consistency = !current ? 'legacy-incomplete' : known.some(v => v !== report.versions.panel) ? 'mixed' :
      !report.versions.background ? 'unknown' : 'matched';
    return report;
  }
  const api = { CHANNEL, readPage, collect, collectIncident, refreshObservation, refresh, dotsReading, marker, fit, fromBackground,
    MARKER_MAX_LENGTH, INCIDENT_LIMIT, INCIDENT_MAX_LENGTH, INCIDENT_STALE_MS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BookmarkDiagnostics = Object.freeze(api);
})(globalThis);
