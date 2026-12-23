(function (root) {
  'use strict';
  const ID = /^[a-zA-Z0-9_-]{1,128}$/;
  const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  const COMPOSER = '[data-composer-markdown][contenteditable="true"], #prompt-textarea, textarea[data-testid="prompt-textarea"], textarea[placeholder]';
  const STOP = '[data-testid="stop-button"], [data-testid="stop-generating-button"], button[aria-label="Stop generating"], button[aria-label="停止生成"], button[aria-label="停止"]';
  const MESSAGE_BUSY = '[data-is-streaming="true"], [data-message-status="in_progress"], .result-streaming, [aria-busy="true"]';
  const COMPLETED = '[data-testid="copy-turn-action-button"], [data-testid="good-response-turn-action-button"], [data-testid="bad-response-turn-action-button"]';
  const WORK_AGENT = '[data-chatgpt-agent-turn-start]';
  const WORK_CONTENT = 'pre, code, blockquote, .markdown, .prose, .whitespace-pre-wrap, [data-user-message-bubble], [class~="group/user-message"]';
  const WORK_BODY = `${WORK_CONTENT}, [data-content-search-unit-key]`;
  const LOCAL_CONVERSATION = /^local-chatgpt:([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i;
  const localConversations = new Map();
  const MAIN_SURFACE = 'main[data-app-shell-main-surface="browser"]';
  function conversationScope(document = root.document) {
    const path=root.location?.pathname || (root.location?.href?new URL(root.location.href).pathname:null);
    const id=/^\/(?:g\/[a-zA-Z0-9_-]+\/)?c\/([0-9a-f-]{36})\/?$/i.exec(path||'')?.[1]?.toLowerCase();
    const scope = { id, localId: null, surface: null, reason: 'canonical' };
    if (!id || !document) return scope;
    // A newly created Work chat keeps its local ID in both DOM scopes after
    // the URL receives its server ID. Only the active main surface can bind
    // that alias; floating chats and retained panes must keep their own IDs.
    const surfaces = [...document.querySelectorAll(MAIN_SURFACE)].filter(node =>
      node.closest('[data-app-shell-active-page]')?.getAttribute('data-app-shell-active-page') === 'true' &&
      !node.closest('dialog, [role="dialog"]') && rendered(node, true));
    if (surfaces.length !== 1) return { ...scope, reason: surfaces.length ? 'ambiguous-primary' : 'no-primary' };
    const surface = surfaces[0];
    const owned = selector => [...surface.querySelectorAll(selector)].filter(node =>
      node.closest(MAIN_SURFACE) === surface && rendered(node, true) &&
      !node.closest('dialog, [role="dialog"], [data-turn-key], [data-message-author-role], pre, code, blockquote'));
    const transcripts = owned('[data-chatgpt-conversation-selection-target]');
    const composers = owned('[data-map-composer-conversation]');
    if (transcripts.length !== 1 || composers.length !== 1) return { ...scope, reason: 'unpaired-primary' };
    const values = [transcripts[0].getAttribute('data-chatgpt-conversation-selection-target'),
      composers[0].getAttribute('data-map-composer-conversation')].map(value => value?.toLowerCase());
    const aliases = [...new Set(values.filter(value => LOCAL_CONVERSATION.test(value || '')))];
    const primary = { transcript: transcripts[0], composer: composers[0] };
    if (!aliases.length) return values.every(value => value === id) ? { ...scope, primary } : scope;
    if (aliases.length !== 1 || values.some(value => value !== id && value !== aliases[0]))
      return { ...scope, reason: 'conflicting-primary' };
    const localId = aliases[0], prior = localConversations.get(localId);
    if (prior && prior !== id) return { ...scope, reason: 'local-route-mismatch' };
    localConversations.set(localId, id);
    return { id, localId, surface, primary, reason: 'local-primary' };
  }
  function currentConversation(node, scope = conversationScope()) {
    const { id, localId, surface } = scope;
    if(!id)return true;
    const transcript=node?.closest('[data-chatgpt-conversation-selection-target]');
    const composer=node?.closest('[data-map-composer-conversation]');
    const matches = (owner, attribute) => {
      if (!owner) return true;
      const value = owner.getAttribute(attribute)?.toLowerCase();
      return value === id || Boolean(localId && value === localId && owner.closest(MAIN_SURFACE) === surface &&
        !owner.closest('dialog, [role="dialog"], [data-turn-key], [data-message-author-role], pre, code, blockquote'));
    };
    return matches(transcript, 'data-chatgpt-conversation-selection-target') && matches(composer, 'data-map-composer-conversation');
  }
  function conversationEvidence(document) {
    const scope = conversationScope(document);
    return { reason: scope.reason, routeId: scope.id || null, localId: scope.localId?.slice(14) || null };
  }
  function rendered(node, allowContents) {
    if (!node || node.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
    const copy = node.closest('[data-chatgpt-search-message-ids]');
    if (copy?.getAttribute('data-chatgpt-search-message-ids')?.startsWith('fallback-turn-')) return false;
    const css = root.getComputedStyle(node);
    if (css.visibility === 'hidden' || css.visibility === 'collapse' || css.display === 'none') return false;
    // A retained Work pane can still have layout rectangles under a transparent
    // ancestor. Its old messages and Stop button do not describe the shown pane.
    // Page visibility is deliberately unrelated: background tabs still collect.
    if(typeof node.checkVisibility==='function' && css.display!=='contents'){
      if(!node.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))return false;
    }else for(let parent=node;parent;parent=parent.parentElement){
      const style=parent===node?css:root.getComputedStyle(parent);
      if(style.opacity==='0'||style.contentVisibility==='hidden')return false;
    }
    return Boolean(node.getClientRects().length) || Boolean(allowContents && css.display === 'contents' && rendered(node.parentElement, true));
  }
  function visible(node) { return rendered(node, false); }
  function searchIdentity(node,body,author) {
    const candidates=new Set();let ambiguous=false,kind;
    const parts=[node,body,...(body?.querySelectorAll('[data-chatgpt-search-message-ids], [data-chatgpt-search-unit-key]')||[])].filter(Boolean);
    for (const part of new Set(parts)) {
      if (part.closest('pre, code, blockquote') || part.closest('[data-message-author-role]') && part.closest('[data-message-author-role]')!==node) continue;
      const raw=part.getAttribute('data-chatgpt-search-message-ids');
      if (raw) {
        let ids;try{ids=raw.startsWith('[')?JSON.parse(raw):[raw];}catch{ids=[];}
        if(Array.isArray(ids)&&ids.length===1&&typeof ids[0]==='string'&&UUID.test(ids[0])){candidates.add(ids[0].toLowerCase());kind='search-message-id';}
        else ambiguous=true;
      }
      const key=part.getAttribute('data-chatgpt-search-unit-key'),match=key?.match(/^([0-9a-f-]{36}):\d+:(user|assistant|tool)$/i);
      if(match&&UUID.test(match[1])&&match[2].toLowerCase()===author){candidates.add(match[1].toLowerCase());kind||='search-unit-key';}
    }
    return !ambiguous&&candidates.size===1?{id:[...candidates][0],identity:kind}:null;
  }
  function messages(document) {
    const result = [], scope = conversationScope(document);
    for (const node of document.querySelectorAll(`[data-message-author-role], h4, ${WORK_AGENT}`)) {
      if(!currentConversation(node, scope))continue;
      let author = node.getAttribute('data-message-author-role'), turn, body = node, id, syntheticId, identity;
      if (author) {
        if (!['user', 'assistant', 'tool'].includes(author) || !visible(node)) continue;
        turn = node.closest('[data-testid^="conversation-turn-"], article') || node;
        const value = node.getAttribute('data-message-id');
        id = ID.test(value || '') ? value : null;
      } else {
        turn = node.closest('[data-talvt-turn-state]');
        const agentStart = node.matches(WORK_AGENT);
        if (!turn || node.closest('[data-message-author-role]') || !visible(turn) ||
            !(agentStart ? rendered(node.parentElement, true) : visible(node))) continue;
        // A body remains content even when it copies a role attribute or sentinel.
        // Explicit role markers can have arbitrary layout ancestors; their local
        // header position, rather than a wrapper count, identifies the message group.
        const parent = node.parentElement;
        const explicitRole = node.getAttribute('data-conversation-role');
        // Work indexes the whole final-message group, including its role heading.
        // A first-child explicit heading in a role-matched index wrapper is still
        // a message boundary. Index wrappers inside actual content remain content.
        const indexedRole = parent.getAttribute('data-content-search-unit-key')?.match(/^[a-zA-Z0-9_-]{1,128}:\d+:(user|assistant)$/)?.[1];
        const indexedGroup = indexedRole && indexedRole === explicitRole && parent.firstElementChild === node &&
          node.nextElementSibling && !parent.parentElement?.closest(WORK_BODY);
        if (node.closest(WORK_CONTENT) || node.closest(WORK_BODY) && !indexedGroup ||
            result.some(item => item.turn === turn && item.body?.contains(node))) continue;
        if (agentStart || explicitRole) {
          if (parent.firstElementChild !== node && parent !== turn && parent.parentElement !== turn) continue;
        } else {
          // Text-only headings have no role attribute: retain the observed shallow
          // turn/content/message-group slots, ignoring transparent layout wrappers.
          let container = parent, levels = 0;
          while (container && container !== turn && levels <= 2) {
            if (root.getComputedStyle(container).display !== 'contents') levels++;
            container = container.parentElement;
          }
          if (container !== turn || levels > 2 || parent.firstElementChild !== node || !node.nextElementSibling) continue;
        }
        const label = node.textContent.trim();
        author = agentStart ? 'assistant' : explicitRole ? (['user', 'assistant'].includes(explicitRole) ? explicitRole : null) :
          /^(?:你说[：:]|You said:)$/.test(label) ? 'user' : /^(?:ChatGPT\s*说[：:]|ChatGPT said:)$/.test(label) ? 'assistant' : null;
        if (!author) continue;
        const key = turn.closest('[data-turn-key]')?.getAttribute('data-turn-key');
        id = UUID.test(key || '') ? `work-${key.toLowerCase()}-${author}` : null;
        syntheticId=id;
        body = node.nextElementSibling;
        // The ChatGPT turn layout mounts a hidden agent-start sentinel before reasoning/tools, and only
        // mounts the assistant heading for a final answer. Both describe one turn.
        const earlier = result.findIndex(item => item.turn === turn && item.author === author);
        if (earlier >= 0) result.splice(earlier, 1);
      }
      const real=(syntheticId || !id)?searchIdentity(node,body,author):null;
      if(real){identity=real.identity;if(!id)id=real.id;}
      // Keep the existing Work association key stable across upgrades. Actual
      // message IDs are an explicit alias, used by execution binding, never a
      // fabricated replacement user ancestry for already saved Work records.
      result.push({ node, turn, body, author, id, ...(syntheticId?{syntheticId}:{}),...(real?{realId:real.id,identity}:{}) });
    }
    return result;
  }
  function permissionEvidence(last) {
    const result = { detected: false, reason: 'no-tail', scope: null, controls: 0, allow: 0, deny: 0, depth: null };
    if (!last) return result;
    const { node, turn, author } = last;
    if (!['assistant', 'tool'].includes(author)) return { ...result, reason: 'not-assistant' };
    if (turn.getAttribute('data-talvt-turn-state') === 'complete' || node.getAttribute('data-message-status') === 'complete' ||
        node.getAttribute('data-is-streaming') === 'false') return { ...result, reason: 'completed-turn' };
    const work = turn.closest('[data-turn-key]');
    const scope = work && UUID.test(work.getAttribute('data-turn-key') || '') ? work : turn;
    result.scope = scope === turn ? 'message-turn' : 'work-turn';
    const ordered = [...scope.querySelectorAll(`[data-message-author-role], h4, ${WORK_AGENT}, button, [role="button"]`)];
    const anchor = ordered.findIndex(part => part === node || part.matches(WORK_AGENT) && part.closest('[data-talvt-turn-state]') === turn);
    const sameOwner = button => {
      const messageOwner = button.closest('[data-message-author-role]');
      const turnOwner = button.closest('[data-talvt-turn-state]');
      return (!messageOwner || messageOwner === node) && (!turnOwner || turnOwner === turn) &&
        button.closest('[data-turn-key]') === work;
    };
    const controls = ordered.slice(anchor + 1).filter(button =>
      button.matches('button, [role="button"]') && sameOwner(button) && visible(button) && !button.disabled && button.getAttribute('disabled') === null &&
      !button.closest('[aria-disabled="true"], fieldset[disabled], pre, code, blockquote, [data-message-author-role="user"], [class~="group/user-message"], [data-talvt-turn-state="complete"], [data-message-status="complete"], [data-is-streaming="false"]'));
    function actionText(part) {
      if (part.nodeType === 3) return part.textContent;
      if (part.nodeType !== 1 || part.matches('kbd, svg, [aria-hidden="true"], [hidden]')) return '';
      return [...part.childNodes].map(actionText).join('');
    }
    // Normalize only a trailing keyboard hint/icon, never arbitrary permission prose.
    const label = button => (button.getAttribute('aria-label') || actionText(button)).trim().replace(/\s+/g, ' ')
      .replace(/(?:\s*(?:Esc|Escape|Enter|Return|回车|↵|⏎|⌄|▾|▼))+$/i, '').trim();
    const allow = /^(?:允许|允许一次|允许本次|始终允许|批准|批准一次|批准此请求|Allow|Allow once|Always allow|Approve|Approve once|Approve request)$/i;
    const deny = /^(?:拒绝|不允许|拒绝请求|Deny|Deny request|Reject|Reject request|Don't allow|Do not allow)$/i;
    const allows = controls.filter(button => allow.test(label(button))), denies = controls.filter(button => deny.test(label(button)));
    Object.assign(result, { controls: controls.length, allow: allows.length, deny: denies.length, reason: 'no-action-pair' });
    for (const button of allows) {
      let card = button.parentElement;
      const request = button.closest('form, dialog, [role="dialog"]');
      for (let depth = 0; depth < 8 && card && card !== scope && !card.contains(node); depth++, card = card.parentElement) {
        const buttons = [...card.querySelectorAll('button, [role="button"]')];
        if (buttons.length <= 12 && buttons.some(other => denies.includes(other) &&
            other.closest('form, dialog, [role="dialog"]') === request)) return { ...result, detected: true, reason: 'action-pair', depth };
      }
    }
    if (allows.length && denies.length) result.reason = 'unbounded-action-pair';
    return result;
  }
  // Preserve selected, actually observed ancestors while keeping each protocol array
  // at 256 IDs. Required current identity wins, then caller order, then recent IDs;
  // the returned order always remains the original DOM order.
  function boundedIds(values, important = [], required) {
    const ids = [...new Set(values.filter(id => typeof id === 'string' && ID.test(id)))];
    if (ids.length <= 256) return ids;
    const available = new Set(ids), selected = new Set();
    if (available.has(required)) selected.add(required);
    for (const id of important) {
      if (selected.size >= 256) break;
      if (available.has(id)) selected.add(id);
    }
    for (let i = ids.length - 1; i >= 0 && selected.size < 256; i--) selected.add(ids[i]);
    return ids.filter(id => selected.has(id));
  }
  function rememberedUser(id, options) {
    if (typeof id !== 'string' || !ID.test(id)) return undefined;
    const associations = options.rememberedAssociations;
    const remembered = typeof associations?.get === 'function' ? associations.get(id) :
      associations && Object.hasOwn(associations, id) ? associations[id] : undefined;
    const known = options.knownUser?.messageId === id ? options.knownUser.userMessageId : undefined;
    const valid = value => typeof value === 'string' && ID.test(value);
    if (valid(remembered) && valid(known) && remembered !== known) return null;
    return valid(remembered) ? remembered : valid(known) ? known : undefined;
  }
  // Work may mount the two roles of its latest turn in reverse order.
  // Select a logical tail without changing the physical entries used by lineage.
  function logicalTail(document, entries = messages(document)) {
    const user = entries.at(-1), assistant = entries.at(-2);
    if (!document || user?.author !== 'user' || assistant?.author !== 'assistant' ||
        user.turn !== assistant.turn) return user;
    const key = user.turn.closest('[data-turn-key]')?.getAttribute('data-turn-key')?.toLowerCase();
    if (!UUID.test(key || '') || user.id !== `work-${key}-user` || assistant.id !== `work-${key}-assistant` ||
        entries.filter(item => item.id === user.id || item.id === assistant.id).length !== 2 ||
        !visible(user.node) || !(assistant.node.matches(WORK_AGENT) ? rendered(assistant.node.parentElement, true) : visible(assistant.node))) return user;
    const phase = user.turn.getAttribute('data-talvt-turn-state');
    if (phase === 'in_progress') return assistant;
    if (phase === 'complete' && assistant.body && textOnly(assistant.body).trim() &&
        !generationActive(document, assistant) && !permissionEvidence(assistant).detected) return assistant;
    return user;
  }
  function reply(document, entries = messages(document), busy, options = {}) {
    options ||= {};
    if (!entries.length) return null;
    const last = logicalTail(document, entries), users = entries.filter(m => m.author === 'user');
    const { node, turn, author } = last;
    if (busy === undefined) busy = generationActive(document, last);
    const ended = turn.getAttribute('data-talvt-turn-state') === 'complete' ||
      node.getAttribute('data-is-streaming') === 'false' || node.getAttribute('data-message-status') === 'complete';
    const completed = ended ||
      [...turn.querySelectorAll(COMPLETED)].some(visible);
    const permission = permissionEvidence(last).detected;
    const work = last.id?.startsWith('work-');
    const turnUser = work ? users.findLast(message => message.turn === turn) : users.at(-1);
    const remembered = rememberedUser(last.id, options);
    const expectedWorkUser = work ? last.id.replace(/-(?:assistant|tool)$/, '-user') : null;
    const userMessageId = author === 'user' ? last.id : remembered !== undefined ?
      (work && remembered !== expectedWorkUser ? null : remembered) : turnUser?.id || null;
    // With a virtualized owner, only exact remembered pairs prove predecessors.
    // A mounted user from another turn is not a replacement boundary.
    const boundary = entries.findLastIndex(message => message.author === 'user');
    const predecessors = userMessageId ? entries.slice(boundary + 1, -1).filter(message => {
      if (message.author === 'user' || !message.id || message.id === last.id || work && message.turn !== turn) return false;
      const owner = rememberedUser(message.id, options);
      return owner !== undefined ? owner === userMessageId : turnUser?.id === userMessageId;
    }).map(message => message.id) : [];
    const important = Array.isArray(options.importantAncestorIds) || Object.prototype.toString.call(options.importantAncestorIds) === '[object Set]' ? options.importantAncestorIds : [];
    const precedingMessageIds = boundedIds(predecessors, important);
    // A composer can start the next execution before its messages mount. Its
    // Stop control does not reopen a finished historical message; activity
    // tracking represents that pending execution independently of reply history.
    const generating = busy && (!ended || messageGenerationActive(last));
    return { author, phase: author === 'user' ? 'complete' : outputUnavailable(last) ? 'unknown' : permission ? 'awaiting_permission' : generating ? 'generating' : author === 'assistant' && completed ? 'complete' : 'unknown',
      messageId: last.id, userMessageId, userMessageIds: boundedIds(users.map(m => m.id), important, userMessageId), precedingMessageIds };
  }
  function outputUnavailable(last) {
    return Boolean(last?.author === 'assistant' && last.body &&
      [...last.body.querySelectorAll('[data-dil-render-failed]')].some(node =>
        rendered(node, true) && !node.closest('pre, code, blockquote') && node.closest('[data-dil-response]') &&
        node.closest('[data-talvt-turn-state], [data-testid^="conversation-turn-"], article') === last.turn));
  }
  function missingWorkTail(document, entries, messageId, userMessageId, knownUser) {
    const last=logicalTail(document,entries);
    const scope=conversationScope(document);
    const relevant=node=>currentConversation(node,scope) && rendered(node,true) && !node.closest('pre, code, blockquote');
    const turns=[...document.querySelectorAll('[data-talvt-turn-state]')].filter(relevant);
    if (turns.some(turn=>turn.getAttribute('data-talvt-turn-state')!=='complete') ||
        [...document.querySelectorAll('dialog[open], [role="dialog"], [data-turn-key] [aria-busy="true"], [data-turn-key] [data-is-streaming="true"], [data-turn-key] [data-message-status="in_progress"], [data-turn-key] .result-streaming')].some(relevant))
      return null;
    const keys=turns.map(turn=>turn.closest('[data-turn-key]')?.getAttribute('data-turn-key')?.toLowerCase());
    if (last && !outputUnavailable(last)) {
      // A completed historical viewport is a reason to look up the bound turn.
      // Its own answers are never completion evidence for that turn.
      if (!keys.length || keys.length>256 || new Set(keys).size!==keys.length ||
          keys.some(key=>!UUID.test(key||'') || `work-${key}-user`===userMessageId || !knownUser?.(`work-${key}-user`)) ||
          entries.some(item=>!turns.includes(item.turn) || item.id===messageId || item.realId===messageId ||
            item.id===userMessageId || !['assistant','user'].includes(item.author))) return null;
      return {reason:'known-user-replay',earlierTurns:keys};
    }
    if (keys.length && `work-${keys.at(-1)}-user`!==userMessageId ||
        last && (![last.id,last.realId].includes(messageId) || entries.some(item=>permissionEvidence(item).detected))) return null;
    return {reason:last?'reply-render-failed':'no-messages'};
  }
  function messageGenerationActive(last) {
    if (outputUnavailable(last)) return false;
    const turn = last?.turn;
    return Boolean(turn?.getAttribute('data-talvt-turn-state') === 'in_progress' ||
      [last?.node,turn].some(node => node?.matches(MESSAGE_BUSY) && rendered(node, true)) ||
      turn && [...turn.querySelectorAll(MESSAGE_BUSY)]
        .some(node => rendered(node, true) && !node.closest('pre, code, blockquote') &&
          node.closest('[data-talvt-turn-state], [data-testid^="conversation-turn-"], article') === turn));
  }
  function generationActive(document, last = messages(document).at(-1)) {
    return messageGenerationActive(last) || Boolean(composerControl(document)?.stop);
  }
  function replySignal(document, last, busy) {
    if (!last) return '';
    const { node, turn } = last;
    const state = turn.getAttribute('data-talvt-turn-state'), status = node.getAttribute('data-message-status');
    busy = busy === false ? false : generationActive(document, last);
    return JSON.stringify([node.isConnected, visible(turn), node.getAttribute('data-message-id'),
      turn.closest('[data-turn-key]')?.getAttribute('data-turn-key'), state, status, node.getAttribute('data-is-streaming'), busy,
      !busy && [...turn.querySelectorAll(COMPLETED)].some(visible), outputUnavailable(last)]);
  }
  function activeTurnEvidence(entries, observed, document = root.document) {
    const last = logicalTail(document, entries);
    if (observed?.author !== 'assistant' || !['generating', 'awaiting_permission'].includes(observed.phase) ||
        last?.turn.getAttribute('data-talvt-turn-state') !== 'in_progress') return null;
    const turnId = last.turn.closest('[data-turn-key]')?.getAttribute('data-turn-key')?.toLowerCase();
    return UUID.test(turnId || '') && last.id === `work-${turnId}-assistant` &&
      (!observed.userMessageId || observed.userMessageId === `work-${turnId}-user`) ? { turnId } : null;
  }
  function replyEvidence(document, entries = messages(document)) {
    const last = logicalTail(document, entries), node = last?.node, turn = last?.turn;
    const control=composerActivity(document,entries);
    return { messages: entries.length, permission: permissionEvidence(last), outputUnavailable: outputUnavailable(last),
      composer:{recognized:Boolean(control),running:Boolean(control?.running),currentHead:Boolean(control?.currentHead),permission:Boolean(control?.permission)},
      generation: { active: generationActive(document, last),
        turn: turn?.getAttribute('data-talvt-turn-state') === 'in_progress',
        message: node?.getAttribute('data-message-status') === 'in_progress',
        streaming: !!turn && [...turn.querySelectorAll('[data-is-streaming="true"], .result-streaming')].some(n => rendered(n, true)),
        stop: Boolean(composerControl(document)?.stop),
        ariaBusy: turn?.getAttribute('aria-busy') === 'true' || !!turn && [...turn.querySelectorAll('[aria-busy="true"]')].some(n => rendered(n, true)) },
      completion: { turn: turn?.getAttribute('data-talvt-turn-state') === 'complete',
        message: node?.getAttribute('data-message-status') === 'complete', streamingEnded: node?.getAttribute('data-is-streaming') === 'false',
        actions: !!turn && [...turn.querySelectorAll(COMPLETED)].some(visible) } };
  }
  function completedTurnEvidence(entries, observed, document = root.document) {
    const last = logicalTail(document, entries);
    if (observed?.author !== 'assistant' || observed.phase !== 'complete' || !last || outputUnavailable(last) ||
        last.turn.getAttribute('data-talvt-turn-state') !== 'complete') return null;
    const turnId = last.turn.closest('[data-turn-key]')?.getAttribute('data-turn-key')?.toLowerCase();
    if (!UUID.test(turnId || '') || last.id !== `work-${turnId}-assistant` ||
        observed.userMessageId !== `work-${turnId}-user` ||
        !entries.some(item => item.author === 'user' && item.id === observed.userMessageId && item.turn === last.turn)) return null;
    const actions=[...last.node.parentElement.querySelectorAll(COMPLETED)].some(n=>visible(n) && n.closest('[data-talvt-turn-state]')===last.turn && !n.closest(WORK_BODY));
    return { turnId, ...(actions?{actions:true}:{}) };
  }
  function textOnly(node) {
    if (!rendered(node, true)) return '';
    // Walk the rendered text leaves; controls and attachment metadata never enter the digest/count.
    const skip = 'button, svg, img, picture, video, audio, input, script, style, [hidden], [inert], [aria-hidden="true"], [data-testid*="attachment"], [data-testid*="file-thumbnail"], [download], [contenteditable="false"]';
    function read(part) {
      if (part.nodeType === 3) return part.textContent;
      if (part.nodeType !== 1 || part.matches(skip) || !rendered(part, true)) return '';
      return [...part.childNodes].map(read).join('');
    }
    return read(node);
  }
  function userText(message) {
    if (message.author !== 'user' || !message.body) return '';
    const bubbles = [...message.body.querySelectorAll('[data-user-message-bubble="true"]')].filter(node => rendered(node, true));
    if (bubbles.length) return bubbles.map(textOnly).join('\n');
    const selector = message.id?.startsWith('work-') ? 'div.w-full[data-content-search-unit-key]' : '.whitespace-pre-wrap';
    const bodies = [message.body, ...message.body.querySelectorAll(selector)].filter(node => node.matches(selector) && rendered(node, true));
    // The turn wrapper also contains selected-text and image controls, outside the body div.
    return bodies.length ? bodies.filter(n => !bodies.some(other => other !== n && other.contains(n))).map(textOnly).join('\n') :
      message.id?.startsWith('work-') ? '' : textOnly(message.body);
  }
  function userHasAttachment(message) {
    return message.author === 'user' && !!message.body &&
      [...message.body.querySelectorAll('img, a[download]')].some(visible);
  }
  function composer(document) {
    const scope = conversationScope(document);
    return [...document.querySelectorAll(COMPOSER)].find(node=>currentConversation(node, scope)&&visible(node)) || null;
  }
  function recoveryScrollTarget(document,id) {
    const conversationId=typeof id==='string'&&id.startsWith('chatgpt:')?id.slice(8):null;
    if(!UUID.test(conversationId||''))return null;
    const targets=[...document.querySelectorAll('[data-thread-frame-scrollbar]')].filter(node=>{
      if(!rendered(node,true)||!node.querySelector('[data-thread-scroll-footer]')||
          node.closest('[data-turn-key], [data-message-author-role], pre, code, blockquote'))return false;
      const scopes=[...node.querySelectorAll('[data-chatgpt-conversation-selection-target]')].filter(n=>rendered(n,true));
      return scopes.length>0&&scopes.every(n=>n.getAttribute('data-chatgpt-conversation-selection-target')?.toLowerCase()===conversationId);
    });
    return targets.length===1?targets[0]:null;
  }
  // Structural adapter contract. A global Stop, voice control, or a composer
  // embedded in transcript content does not establish current execution.
  function composerControl(document) {
    const scope = conversationScope(document);
    const inputs=[...document.querySelectorAll('#prompt-textarea, [data-composer-markdown][contenteditable="true"], textarea[data-testid="prompt-textarea"]')]
      .filter(n=>currentConversation(n, scope) && visible(n) && n.closest('form') && !n.closest('article, [data-turn-key], [data-message-author-role], pre, code, blockquote'));
    if(inputs.length!==1)return null;
    const input=inputs[0],owner=input.closest('form');
    const stop=[...owner.querySelectorAll(STOP)]
      .find(n=>visible(n) && n.closest('form')===owner && !n.disabled && n.getAttribute('aria-disabled')!=='true' &&
        !n.closest('article, [data-turn-key], [data-message-author-role], pre, code, blockquote'));
    return {owner,input,stop,scope};
  }
  // A background document can first see a run after its saved predecessor has
  // scrolled out. Its own Stop and a uniquely paired current Work turn identify
  // that execution independently of the older bookmark history.
  function primaryRunningTurn(control, entries, last, permission = false, document) {
    const primary = control.scope.primary;
    const dialog = 'dialog, [role="dialog"]';
    if (!primary || last?.author !== 'assistant' ||
        (permission ? !permissionEvidence(last).detected : !control.stop || last.turn.getAttribute('data-talvt-turn-state') !== 'in_progress') ||
        control.input.closest('[data-map-composer-conversation]') !== primary.composer ||
        !permission && (control.stop.closest('[data-map-composer-conversation]') !== primary.composer ||
          control.stop.closest(dialog) || control.stop.closest('fieldset[disabled], [aria-disabled="true"]')) ||
        control.input.closest(dialog) ||
        last.node.closest('[data-chatgpt-conversation-selection-target]') !== primary.transcript ||
        last.node.closest(dialog)) return null;
    if (permission) {
      const scroll = recoveryScrollTarget(document, 'chatgpt:'+control.scope.id);
      if (!scroll || scroll.clientHeight<=0 || Math.abs(scroll.scrollHeight-scroll.clientHeight-scroll.scrollTop)>2) return null;
    }
    const key = last.turn.closest('[data-turn-key]')?.getAttribute('data-turn-key')?.toLowerCase();
    if (!UUID.test(key || '') || last.id !== `work-${key}-assistant`) return null;
    const users = entries.filter(entry => entry.author === 'user' && entry.id === `work-${key}-user`);
    if (users.length !== 1 || users[0].turn !== last.turn || users[0].node.closest(dialog) ||
        users[0].node.closest('[data-chatgpt-conversation-selection-target]') !== primary.transcript) return null;
    let found = false;
    for (const turn of primary.transcript.querySelectorAll('[data-talvt-turn-state]')) {
      if (turn === last.turn) { found = true; continue; }
      if ((found || turn.getAttribute('data-talvt-turn-state') === 'in_progress') && rendered(turn, true)) return null;
    }
    return found ? { key, userMessageId: users[0].realId || users[0].id } : null;
  }
  function composerActivity(document, entries = []) {
    const control=composerControl(document);
    if(!control)return null;
    const {owner,input,stop}=control, last=logicalTail(document,entries);
    const references=[...new Set([owner,input].flatMap(n=>(n.getAttribute('aria-controls')||'').trim().split(/\s+/)).filter(Boolean))];
    const target=references.length===1?document.getElementById(references[0]):null;
    const currentHead=target && target!==document.body && last?.id && target.contains(last.node) ? last.realId||last.id : null;
    const rawId=input.closest('[data-map-composer-conversation]')?.getAttribute('data-map-composer-conversation')?.toLowerCase()||null;
    const conversationId=rawId && rawId===control.scope.localId?control.scope.id:rawId;
    const primaryTurn = (!references.length || currentHead) ? primaryRunningTurn(control, entries, last) : null;
    const permissionTurn = (!references.length || currentHead) ? primaryRunningTurn(control, entries, last, true, document) : null;
    return {adapter:'composer-form-v1',owner,input,conversationId,running:Boolean(stop),currentHead,hasHeadReference:references.length>0,primaryTurn,
      permissionTurn,permission:Boolean(permissionTurn || currentHead && permissionEvidence(last).detected)};
  }
  // Execution identity is independent of where virtualization places old turns.
  // A unique active assistant can bind an execution; a completed tail alone cannot.
  function executionHead(document,entries=messages(document),binding) {
    const last=logicalTail(document,entries);
    if(!last?.id || last.author!=='assistant' || outputUnavailable(last))return null;
    // Work may add or drop the search message ID as it replaces streaming output.
    // Preserve the accepted execution identity when the same Work turn survives.
    const boundId=binding?.messageId;
    const sameWorkTurn=last.syntheticId && (boundId===last.id ||
      boundId && binding.replyId===last.id && !last.realId);
    const id=sameWorkTurn?boundId:last.realId||last.id;
    if(entries.some(item=>item!==last && (item.id===id || item.realId===id || sameWorkTurn &&
        (item.id===last.id || last.realId && item.realId===last.realId))))return null;
    const turn=last.turn,node=last.node;
    const active=turn.getAttribute('data-talvt-turn-state')==='in_progress' || node.getAttribute('data-message-status')==='in_progress' ||
      node.getAttribute('data-is-streaming')==='true' || [...turn.querySelectorAll('[data-is-streaming="true"], .result-streaming')].some(n=>rendered(n,true));
    const complete=!active && (turn.getAttribute('data-talvt-turn-state')==='complete' || node.getAttribute('data-message-status')==='complete' || node.getAttribute('data-is-streaming')==='false');
    const outputEvidence=complete?{anchor:node.matches(WORK_AGENT)?'work-agent':node.matches('h4')?'work-heading':'message-role',
      body:Boolean(last.body),rendered:Boolean(last.body && rendered(last.body,true)),text:Boolean(last.body && textOnly(last.body).trim())}:null;
    return {id,replyId:last.id,active,complete,output:outputEvidence?.text===true,outputEvidence,permission:permissionEvidence(last).detected};
  }
  function composerText(node) { return node?.tagName.toLowerCase() === 'textarea' ? node.value : textOnly(node); }
  function sendButton(node) {
    const button = node?.closest('button');
    if (!button || !currentConversation(button) || !visible(button) || button.disabled || button.getAttribute('aria-disabled') === 'true') return false;
    return ['send-button', 'composer-submit-button'].includes(button.getAttribute('data-testid')) ||
      /^(?:发送|发送消息|发送提示|Send|Send message|Send prompt)$/i.test(button.getAttribute('aria-label') || '');
  }
  // Keep text inside the content-script world. Only IDs and status cross the message channel.
  function sendSummary(text) { return root.BookmarkStatistics.summarize(text.normalize('NFC')); }
  function replyFingerprint(document, last = logicalTail(document)) {
    return last ? sendSummary(textOnly(last.body || last.node)).digest : '';
  }
  function createReplyMachine() {
    let state = 'idle', key = '', user = '', message = '', generation = null, generated = false, fingerprint = '', quietAt = 0;
    return {
      reset() { state = 'idle'; key = ''; user = ''; message = ''; generation = null; generated = false; fingerprint = ''; quietAt = 0; },
      acknowledgeGeneration(value, instance) {
        // This is called only for our accepted write. Replacing the provisional
        // ID with its persisted stamp must not erase an actually seen generation.
        if(value.messageId===message && value.userMessageId===user)generation=instance??null;
      },
      observe(value, textKey, now, busy = false) {
        // Quiet time begins when an observed active generation ends, not at its
        // last token. Streaming can be quiet for seconds before the stop disappears.
        if (['generating', 'awaiting_permission'].includes(state) && !busy && !['generating', 'awaiting_permission'].includes(value.phase)) quietAt = now;
        const nextKey = `${value.userMessageId}:${value.messageId}`;
        const nextGeneration = value.generationId ?? null;
        if (value.messageId !== message || nextGeneration !== generation ||
            value.userMessageId !== user && !(user == null && message === value.messageId)) {
          generated = false; fingerprint = ''; quietAt = now;
        }
        user = value.userMessageId; message = value.messageId; generation = nextGeneration;
        if (nextKey !== key) { key = nextKey; fingerprint = ''; quietAt = now; }
        if (textKey !== fingerprint) { fingerprint = textKey; quietAt = now; }
        if (busy) generated = true;
        let reason;
        if (value.author === 'user') { state = 'idle'; reason = 'user-committed'; }
        else if (value.phase === 'awaiting_permission') { state = 'awaiting_permission'; generated = false; quietAt = now; reason = 'permission-controls'; }
        else if (value.phase === 'generating') { state = 'generating'; generated = true; quietAt = now; reason = 'generation-signal'; }
        // Explicit completion also covers history loaded in batches. Route/message
        // ownership and retired IDs are checked by the collector and repository.
        else if (value.author === 'assistant' && (value.phase === 'complete' || generated)) {
          state = now - quietAt >= 300 ? 'completed' : 'candidate';
          reason = value.phase === 'complete' ? 'completion-signal-quiet' : 'generation-ended-quiet';
        } else { state = 'idle'; reason = 'no-active-signal'; }
        return { state, reason,
          value: state === 'completed' ? { ...value, phase: 'complete' } : value };
      }
    };
  }
  // Explicit user selection describes the displayed pair, not server branch order.
  // No text or digest leaves the content-script world.
  function currentSelection(document, entries = messages(document)) {
    const tail = logicalTail(document, entries);
    const control = composerActivity(document, entries);
    if (!tail || tail.author !== 'assistant' || outputUnavailable(tail) || !control || control.running || composerText(control.input).trim() ||
        generationActive(document, tail) || entries.some(item => permissionEvidence(item).detected) ||
        !tail.body || !textOnly(tail.body).trim() || !rendered(tail.body, true)) return null;
    const key = tail.turn.closest('[data-turn-key]')?.getAttribute('data-turn-key')?.toLowerCase();
    const turns = [...document.querySelectorAll('[data-turn-key]')].filter(n=>currentConversation(n)&&rendered(n,true));
    if (!UUID.test(key || '') || tail.turn.getAttribute('data-talvt-turn-state') !== 'complete' ||
        tail.id !== `work-${key}-assistant` || turns.at(-1) !== tail.turn.closest('[data-turn-key]')) return null;
    const pair = entries.filter(item => item.turn === tail.turn);
    if (pair.length !== 2 || !pair.some(item => item.author === 'user' && item.id === `work-${key}-user` &&
        visible(item.node) && (userText(item).trim() || userHasAttachment(item))) ||
        entries.some(item => item !== tail && item.id === tail.id) ||
        !entries.slice(-2).every(item => item.turn === tail.turn)) return null;
    return { author: 'assistant', phase: 'complete', messageId: tail.id, userMessageId: `work-${key}-user`, turnId: key };
  }
  function executionPair(document,entries=messages(document),pair=currentSelection(document,entries)){
    if(!pair)return null;
    const last=logicalTail(document,entries),user=entries.find(item=>item.id===pair.userMessageId);
    // Work's indexed final group can repeat one actual message ID. Read only
    // structural wrappers beside the role heading, never IDs inside reply text.
    const realId=item=>{
      if(item?.realId)return item.realId;
      // Supplemental users share the turn key but keep their own indexed ID
      // on the user bubble beside the heading.
      const userGroup=item?.author==='user' && item.body===item.node?.nextElementSibling &&
        item.body?.matches('[class~="group/user-message"]');
      const group=userGroup?item.body:item?.node?.parentElement;
      if(!group||!userGroup&&group.firstElementChild!==item.node||group.parentElement?.closest(WORK_BODY))return null;
      const key=group.getAttribute('data-content-search-unit-key')||group.getAttribute('data-chatgpt-search-unit-key');
      if(!key?.endsWith(':'+item.author))return null;
      const raw=group.getAttribute('data-chatgpt-search-message-ids');let ids;
      try{ids=raw?.startsWith('[')?JSON.parse(raw):raw?.trim().split(/\s+/);}catch{return null;}
      if(!Array.isArray(ids)||!ids.length||ids.length>64||ids.some(id=>typeof id!=='string'||!UUID.test(id)))return null;
      const unique=new Set(ids.map(id=>id.toLowerCase()));return unique.size===1?[...unique][0]:null;
    };
    const realMessageId=realId(last),realUserMessageId=realId(user);
    return realMessageId&&realUserMessageId?{...pair,realMessageId,realUserMessageId}:null;
  }
  function replacementHead(document, route, entries = messages(document), departed = false) {
    const pair = currentSelection(document, entries);
    if (!pair) return null;
    const scope = conversationScope(document), primary = scope.primary, tail = logicalTail(document, entries);
    const input = composer(document);
    if (entries.filter(item=>item.id===pair.userMessageId).length !== 1 ||
        tail.node.closest('dialog, [role="dialog"]') || input?.closest('dialog, [role="dialog"]') ||
        primary && (!primary.transcript.contains(tail.turn) || !primary.composer.contains(input))) return null;
    if ([...document.querySelectorAll('dialog[open], [role="dialog"]')].some(node =>
        currentConversation(node,scope) && rendered(node,true) && !node.closest('pre, code, blockquote'))) return null;
    const signals = '[data-talvt-turn-state], ' + MESSAGE_BUSY;
    const historicalProgress = [];
    for (const node of document.querySelectorAll(signals)) {
      if (!currentConversation(node,scope) || !rendered(node,true) || node.closest('pre, code, blockquote') ||
          !node.closest('[data-turn-key], [data-chatgpt-conversation-selection-target]')) continue;
      if (node.matches(MESSAGE_BUSY)) return null;
      const state = node.getAttribute('data-talvt-turn-state');
      if (state === 'complete') continue;
      const key = node.closest('[data-turn-key]')?.getAttribute('data-turn-key')?.toLowerCase();
      // Work may retain an earlier turn's state attribute after reopening.
      // The worker must establish its position in the current server history.
      if (!departed || state !== 'in_progress' || !primary?.transcript.contains(node) ||
          !UUID.test(key || '') || key === pair.turnId || historicalProgress.includes(key) || historicalProgress.length >= 256) return null;
      historicalProgress.push(key);
    }
    const viewport = recoveryScrollTarget(document, route);
    const bounds = viewport?.getBoundingClientRect(), turn = tail.turn.getBoundingClientRect();
    const atEnd = Boolean(primary && viewport?.contains(primary.transcript) && viewport.clientHeight > 0 &&
      viewport.scrollHeight >= viewport.clientHeight && Math.abs(viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop) <= 2 &&
      turn.bottom > bounds.top && turn.top < bounds.bottom);
    const indexed = executionPair(document,entries,pair);
    return {turnId:pair.turnId, messageId:pair.messageId, userMessageId:pair.userMessageId,
      realMessageId:tail.realId || indexed?.realMessageId || null, atEnd, historicalProgress};
  }
  // An activity can lag behind reply history by an entire Work turn. Retire it
  // only with two unique mounted pairs in order and a finished current tail.
  function completedActivitySuccessor(document, predecessorId, entries = messages(document)) {
    if (!predecessorId) return null;
    const next = currentSelection(document, entries);
    if (!next) return null;
    const matches = entries.filter(item => item.author === 'assistant' && (item.id === predecessorId || item.realId === predecessorId));
    if (matches.length !== 1) return null;
    const prior = matches[0], turnId = prior.turn.closest('[data-turn-key]')?.getAttribute('data-turn-key')?.toLowerCase();
    if (!UUID.test(turnId || '') || turnId === next.turnId || prior.id !== `work-${turnId}-assistant`) return null;
    const pair = entries.filter(item => item.turn === prior.turn), userId = `work-${turnId}-user`;
    if (pair.length !== 2 || !pair.some(item => item.author === 'user' && item.id === userId && (userText(item).trim() || userHasAttachment(item))) ||
        entries.filter(item => item.id === userId).length !== 1 ||
        Math.max(...pair.map(item => entries.indexOf(item))) >= entries.length - 2) return null;
    const turns = [...document.querySelectorAll('[data-turn-key]')].filter(n=>currentConversation(n)&&rendered(n,true));
    if ([turnId,next.turnId].some(key => turns.filter(node => node.getAttribute('data-turn-key')?.toLowerCase() === key).length !== 1)) return null;
    return {adapter:'work-successor-v1',predecessorId,predecessorTurnId:turnId,messageId:next.messageId,userMessageId:next.userMessageId};
  }
  const api = { currentSelection, executionPair, replacementHead, recoveryScrollTarget, conversationEvidence, visible, messages, logicalTail, reply, outputUnavailable, missingWorkTail, userText, userHasAttachment, composer, composerText, composerActivity, executionHead, sendButton,
    sendSummary, replyFingerprint, createReplyMachine, generationActive, replySignal, permissionEvidence, replyEvidence, completedTurnEvidence, activeTurnEvidence, completedActivitySuccessor };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BookmarkChatDOM = api;
})(globalThis);
