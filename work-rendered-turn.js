// Runs in the original page's MAIN world on demand. Only identifiers, status
// and timestamps leave the page, including when the final row is not mounted.
function readWorkViewport(route, turnId, earlierTurns) {
  const conversationId = route.slice('chatgpt:'.length);
  const observer = globalThis.__workbenchExecutionSnapshot;
  const view = observer?.readLatest?.(route) || null;
  const snapshot = {view, requestedAt:observer?.latestRequestAt?.(route) ?? view?.requestedAt ?? null,
    pending:!view && observer?.hasRequest?.(route) === true, rendered:null};
  const pageId = /^\/(?:g\/[\w-]+\/)?c\/([\da-f-]{36})\/?$/i.exec(location.pathname)?.[1];
  if (pageId?.toLowerCase() !== conversationId) return snapshot;

  const transcripts = [...document.querySelectorAll('main[data-app-shell-main-surface="browser"] [data-chatgpt-conversation-selection-target]')].filter(node =>
    node.getAttribute('data-chatgpt-conversation-selection-target')?.toLowerCase() === conversationId &&
    node.closest('[data-app-shell-active-page]')?.getAttribute('data-app-shell-active-page') === 'true' &&
    !node.closest('dialog, [role="dialog"], [hidden], [inert], [aria-hidden="true"]') &&
    node.getClientRects().length && node.checkVisibility?.({checkOpacity:true,checkVisibilityCSS:true}));
  if (transcripts.length !== 1) return snapshot;
  const transcript = transcripts[0];
  const key = Object.keys(transcript).find(name => name.startsWith('__reactFiber$'));
  const path = [];
  let node = transcript[key];
  for (; node && path.length < 1024; node = node.return) path.push(node);
  if (node || !path.length) return snapshot;
  const root = path.pop();
  let current = root.stateNode?.current, props, budget = 4096;
  if (!current || current !== root && current !== root.alternate) return snapshot;
  // React's DOM expando can point to either copy of a fiber. Follow child
  // links from the committed root so a pending or discarded render cannot win.
  while (path.length) {
    const wanted = path.pop();
    current = current.child;
    while (current && current !== wanted && current !== wanted.alternate && --budget > 0) current = current.sibling;
    if (!current || budget <= 0) return snapshot;
    const p = current.memoizedProps;
    if (p?.conversationId === conversationId && p.composerConversationId === conversationId &&
        Array.isArray(p.entries) && typeof p.isTurnActive === 'boolean') props = p;
  }
  if (current.stateNode !== transcript || !props || !props.entries.length || props.entries.length > 4096) return snapshot;
  const rows = props.entries, row = rows.at(-1);
  if (row?.conversationId !== conversationId || row.isMostRecentTurn !== true) return snapshot;
  const turn = row.turn;
  if (props.isTurnActive || props.awaitingGptContinuation || props.showPendingLoadingMessage ||
      row.hasStreamingFinalText || row.streamingDilFinalId || row.showPendingLoadingMessage ||
      row.turnKey === turnId && turn?.status !== 'complete' ||
      row.turnKey !== turnId && rows.some(r => r?.turnKey === turnId)) {
    snapshot.rendered = {state:'busy'};
    return snapshot;
  }
  if (row.turnKey !== turnId || props.isConversationLoading || props.isConversationFetching || props.loadError ||
      props.errorMessage || row.errorMessage || row.hasStreamingFinalText !== false ||
      !Array.isArray(turn?.items) || turn.items.length>4096 || !Array.isArray(turn.messageIds) || turn.messageIds.length>4096 ||
      turn.items[0]?.type !== 'user-message' || turn.items[0].messageId !== turnId ||
      turn.items.slice(1).some(item => item?.type === 'user-message') || turn.messageIds[0] !== turnId) return snapshot;
  const earlier = new Set(rows.slice(0,-1).filter(r => r?.conversationId === conversationId && r.isMostRecentTurn === false).map(r => r.turnKey));
  if (earlier.has(turnId) || !earlierTurns.every(id => earlier.has(id))) return snapshot;
  const answer = turn.items.at(-1);
  if (answer?.type !== 'assistant-message' || answer.phase !== 'final_answer' || answer.completed !== true ||
      !answer.messageId || answer.messageId !== answer.latestMessageId || answer.messageId !== turn.messageIds.at(-1) ||
      typeof answer.content !== 'string' || !/\S/.test(answer.content) ||
      !Number.isFinite(turn.workCompletedAtMs)) return snapshot;
  snapshot.rendered = {state:'complete', route, turnId, answer:answer.messageId, exchange:answer.turnExchangeId,
    completedAt:Math.floor(turn.workCompletedAtMs), earlierTurns};
  return snapshot;
}
if (typeof module !== 'undefined' && module.exports) module.exports = readWorkViewport;
