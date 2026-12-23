// MAIN world. Only consult the current page's in-memory query for a broken
// final paragraph. Never fetch, change the query, or relay message content.
(function () {
  'use strict';
  const marker = ':codex-annotation';
  const directive = /:codex-annotation\{index="([1-9]\d{0,4})"(?: id="([0-9a-f-]{36})")?\}/gi;
  const response = '[data-dil-response][data-dil-message-id]';
  const paragraph = 'p[data-d-component="text"]';
  const route = () => /^\/(?:g\/[\w-]+\/)?c\/([0-9a-f-]{36})\/?$/i.exec(location.pathname)?.[1];

  function missingTail(message, id) {
    if (message?.id !== id || message.author?.role !== 'assistant' || message.channel !== 'final' ||
        message.recipient !== 'all' || message.status !== 'finished_successfully' || message.end_turn !== true ||
        message.metadata?.is_complete !== true || message.metadata.is_visually_hidden_from_conversation ||
        message.metadata.finish_details?.type !== 'stop' || message.content?.content_type !== 'text') return;
    const dil = message.metadata.model_dil_v2;
    const parts = message.content.parts;
    if (!Array.isArray(parts) || parts.length !== 1 || typeof parts[0] !== 'string' || parts[0].length > 200000 ||
        typeof dil?.fallbackMarkdown !== 'string' || !/(?:^|\n)\\?:codex-annotation\s*$/.test(dil.fallbackMarkdown) ||
        !Array.isArray(dil.recoveryDiagnostics)) return;
    const error = dil.recoveryDiagnostics.find(d => d?.action === 'recovered_parse' &&
      d.code === 'unterminated_braced_value' && d.column === marker.length + 1 && Number.isInteger(d.line) && d.line > 0);
    if (!error) return;
    const lines = parts[0].split(/\r?\n/);
    const tail = lines.slice(error.line - 1).join('\n');
    if (tail.search(directive) !== 0 || !tail.replace(directive, '').trim()) return;
    // A quoted example in a fenced code block is not an annotation.
    let fence;
    for (const line of lines.slice(0, error.line - 1)) {
      const run = /^ {0,3}(\x60{3,}|~{3,})/.exec(line)?.[1];
      if (run && !fence) fence = run;
      else if (fence && run?.startsWith(fence) && line.trim() === run) fence = undefined;
    }
    if (!fence) return tail;
  }

  if (typeof module !== 'undefined' && module.exports && typeof document === 'undefined') {
    module.exports = { missingTail };
    return;
  }

  // QueryClient is an implementation detail. Missing providers or new shapes
  // leave the native reply alone. Do not search other conversations.
  function lookup(node, conversation, id) {
    const key = Object.keys(node).find(k => k.startsWith('__reactFiber$'));
    let fiber = key && node[key], annotations;
    for (let depth = 0; fiber && depth < 600; depth++, fiber = fiber.return) {
      const props = fiber.memoizedProps;
      if (props?.item?.messageId === id) annotations = props.item.responseAnnotationReferences;
      const client = props?.value;
      if (typeof client?.getQueryData !== 'function') continue;
      const data = client.getQueryData(['chatgpt-conversation', conversation]);
      if (data?.conversation_id !== conversation) continue;
      const message = data.mapping?.[id]?.message ?? data.messages?.find(m => m?.id === id);
      return { message, annotations, client };
    }
  }

  function element(parent, name, text) {
    const el = document.createElement(name);
    if (text !== undefined) el.textContent = text;
    parent.append(el);
    return el;
  }

  // Only create known elements. Treat arbitrary HTML, embeds and directives
  // as text. In particular, never run DIL or load remote images.
  function inline(parent, line, annotations) {
    const tokens = /(\x60[^\x60\n]+\x60|\*\*[^*\n]+\*\*|(?<!!)\[[^\]\n]{1,512}\]\(https?:\/\/[^\s()]{1,2048}\)|:codex-annotation\{[^}\n]{1,100}\})/g;
    for (const part of line.split(tokens)) {
      if (!part) continue;
      if (part.startsWith('\x60') && part.endsWith('\x60') && part.length > 2) element(parent, 'code', part.slice(1,-1));
      else if (part.startsWith('**') && part.endsWith('**') && part.length > 4) element(parent, 'strong', part.slice(2,-2));
      else if (/^\[[^\]]+\]\(https?:\/\/[^\s()]+\)$/.test(part)) {
        const split = part.indexOf('](');
        let url;
        try { url = new URL(part.slice(split + 2,-1)); } catch {}
        if (!url || url.username || url.password) { parent.append(part); continue; }
        const link = element(parent, 'a', part.slice(1,split));
        link.href = link.title = url.href;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
      } else if (part.startsWith(marker) && part.search(directive) === 0) {
        const [, index, id] = part.matchAll(directive).next().value;
        const ref = element(parent, 'sup', '[' + index + ']');
        const annotation = annotations?.[Number(index)-1];
        if (id && annotation?.id === id && typeof annotation.annotation === 'string') ref.title = annotation.annotation;
      } else parent.append(part);
    }
  }

  // Keep complete interactive components together when the site's DIL parser
  // failed. Preserve their source without interpreting directives or handlers.
  function interactiveBlocks(lines) {
    const blocks = new Map();
    const tags = [];
    let start, setup, fence, interactive;
    for (let i = 0; i < lines.length; i++) {
      let line = lines[i].trim();
      const run = /^(\x60{3,}|~{3,})/.exec(line)?.[1];
      if (fence || run) {
        if (!fence) fence = run;
        else if (run?.startsWith(fence) && line === run) fence = undefined;
        setup = undefined;
        continue;
      }
      if (!tags.length && /^\{@body\b/.test(line)) {
        setup ??= i;
        line = line.replace(/^\{@body\b.*?\}\s*(?=<(?:box|card|grid|row)\b)/, '');
        if (line.startsWith('{@body')) continue;
      }
      const open = /^<(box|card|grid|row)\b/.exec(line)?.[1];
      const close = /^<\/(box|card|grid|row)>$/.exec(line)?.[1];
      if (open && !/<\/(?:box|card|grid|row)>/.test(line) && !/\/>$/.test(line)) {
        if (!tags.length) {
          start = setup ?? i;
          interactive = setup !== undefined;
        }
        tags.push(open);
      }
      if (tags.length && /\{(?:@body|#(?:each|if|await))\b/.test(line)) interactive = true;
      if (close && close === tags.at(-1)) {
        tags.pop();
        if (!tags.length && interactive) blocks.set(start, i);
      }
      if (line) setup = undefined;
    }
    return blocks;
  }

  function render(tail, annotations) {
    const host = document.createElement('div');
    host.setAttribute('data-workbench-annotation-tail', '');
    const root = host.attachShadow({ mode:'open' });
    element(root, 'style', [
      ':host{display:block;overflow-wrap:anywhere;line-height:1.65}',
      'p,ul,pre,section{margin:0 0 1em}h1,h2,h3,h4,h5,h6{margin:1em 0 .35em;line-height:1.4}',
      'ul{padding-inline-start:1.5em}p,li{white-space:pre-wrap}pre,section{overflow:auto}',
      'pre,code{background:color-mix(in srgb,currentColor 6%,transparent);border-radius:.35em;padding:.12em .3em}pre{padding:1em}',
      'table{width:100%;border-collapse:collapse;text-align:start;font-size:.92em}th,td{text-align:start;border-bottom:1px solid color-mix(in srgb,currentColor 18%,transparent);padding:.45em}',
      'a{color:inherit;text-underline-offset:.18em}sup,small{opacity:.75}hr{opacity:.25}',
      'details{margin:0 0 1em}summary{cursor:pointer}'
    ].join(''));
    const lines = tail.split('\n');
    const interactive = interactiveBlocks(lines);
    let list, block;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      const fence = /^(\x60{3,}|~{3,})/.exec(line)?.[1];
      if (!/^[-*+] /.test(line)) list = null;
      if (fence) {
        const start = ++i;
        while (i < lines.length && !lines[i].trim().startsWith(fence)) i++;
        element(root, 'pre', lines.slice(start,i).join('\n'));
      } else if (interactive.has(i)) {
        const end = interactive.get(i);
        const details = element(root, 'details');
        element(details, 'summary', '查看组件源码');
        element(details, 'pre', lines.slice(i, end + 1).join('\n'));
        i = end;
        block = null;
      } else if (!line || /^<\/?box(?: [^>]*)?>$/.test(line)) {
        block = null;
      } else if (/^#{1,6} /.test(line)) {
        const level = line.indexOf(' ');
        inline(element(root, 'h' + level), line.slice(level + 1), annotations);
      } else if (/^<(title|caption)(?: [^>]*)?>.*<\/\1>$/.test(line)) {
        inline(element(root, line.startsWith('<title') ? 'h3' : 'small'), line.slice(line.indexOf('>') + 1,line.lastIndexOf('<')), annotations);
      } else if (line === '<divider/>' || line === '---') {
        element(root, 'hr');
      } else if (/^[-*+] /.test(line)) {
        list ??= element(root, 'ul');
        inline(element(list, 'li'), line.slice(2), annotations);
      } else if (/^\|.*\|$/.test(line) && /^\s*\|(?:\s*:?-+:?\s*\|)+\s*$/.test(lines[i+1] || '')) {
        const table = element(element(root, 'section'), 'table');
        const row = (text, tag) => {
          const tr = element(table, 'tr');
          for (const cell of text.trim().slice(1,-1).split('|')) {
            inline(element(tr, tag), cell.trim().replace(/^<text color="\w+">(.*)<\/text>$/, '$1'), annotations);
          }
        };
        row(line, 'th');
        i++;
        while (/^\s*\|.*\|\s*$/.test(lines[i+1] || '')) row(lines[++i], 'td');
      } else {
        if (!block || block !== root.lastChild) block = element(root, 'p');
        else block.append('\n');
        inline(block, lines[i], annotations);
      }
    }
    return host;
  }

  const active = new Map();
  const pending = new Set();
  const waiting = new WeakMap();
  let timer;

  function remove(node) {
    const entry = active.get(node);
    if (!entry) return;
    active.delete(node);
    entry.host.remove();
    entry.last.hidden = false;
    entry.unsubscribe?.();
  }

  function check(node) {
    const current = active.get(node);
    const last = node.lastElementChild;
    const conversation = route(), id = node.dataset.dilMessageId;
    const owner = node.closest('[data-response-annotation-conversation]');
    const body = node.closest('[data-response-body]');
    if (!conversation || !node.isConnected || !id || !body ||
        owner?.dataset.responseAnnotationConversation !== conversation || owner.dataset.responseAnnotationTarget !== id ||
        !last?.matches(paragraph) || last.textContent.trim() !== marker || last.childElementCount ||
        (last.hidden && last !== current?.last) || !body.textContent.trimEnd().endsWith(marker)) {
      remove(node);
      return;
    }
    const result = lookup(node, conversation, id);
    // A final DOM commit can precede the page's history cache update.
    // Retry only this exact paragraph, never poll a normal conversation.
    if (!result?.message || result.message.status === 'in_progress') {
      const previous = waiting.get(node);
      const attempt = previous?.last === last ? previous.attempt : 0;
      if (attempt < 3 && !previous?.timer) {
        const retry = { last, attempt: attempt + 1 };
        retry.timer = setTimeout(() => {
          retry.timer = null;
          if (waiting.get(node) === retry && node.isConnected && route() === conversation) schedule(node);
        }, [300, 1200, 3500][attempt]);
        waiting.set(node, retry);
      }
      return remove(node);
    }
    waiting.delete(node);
    const tail = missingTail(result.message, id);
    if (!tail) return remove(node);
    if (current?.last === last && current.host === node.nextSibling && current.tail === tail && last.hidden) return;
    remove(node);
    const host = render(tail, result.annotations);
    const entry = { last, host, tail };
    active.set(node, entry);
    node.after(host);
    last.hidden = true;
    const cache = result.client.getQueryCache?.();
    entry.unsubscribe = cache?.subscribe?.(event => {
      const key = event.query?.queryKey;
      if (key?.[0] === 'chatgpt-conversation' && key[1] === conversation &&
          (event.type === 'updated' || event.type === 'removed')) schedule(node);
    });
  }

  function flush() {
    timer = undefined;
    for (const node of pending) {
      try { check(node); } catch { remove(node); }
    }
    pending.clear();
  }

  function schedule(node) {
    pending.add(node);
    timer ??= setTimeout(flush, 80);
  }

  function candidate(node) {
    const last = node?.lastElementChild;
    if (last?.matches(paragraph) && !last.childElementCount && last.textContent.trim() === marker) schedule(node);
  }

  function scan(root) {
    if (root.matches?.(response)) candidate(root);
    root.querySelectorAll(response).forEach(candidate);
  }

  const observer = new MutationObserver(records => {
    for (const record of records) {
      const target = record.target.nodeType === 1 ? record.target : record.target.parentElement;
      if (active.size) {
        for (const node of active.keys()) {
          if (!node.isConnected || node.closest('[data-response-body]')?.contains(target)) schedule(node);
        }
      }
      if (record.type === 'attributes') scan(target);
      else {
        if (target?.matches(paragraph) && !target.childElementCount && target.textContent.trim() === marker) {
          candidate(target.parentElement?.closest(response));
        }
        for (const added of record.addedNodes) {
          if (added.nodeType !== 1) continue;
          if (added.matches(paragraph) && !added.childElementCount && added.textContent.trim() === marker) {
            candidate(added.parentElement?.closest(response));
          }
          if (added.childElementCount || added.hasAttribute('data-dil-response')) scan(added);
        }
      }
    }
  });
  function refresh() {
    for (const node of active.keys()) remove(node);
    scan(document);
  }
  observer.observe(document, { childList:true, subtree:true, characterData:true, attributes:true,
    attributeFilter:['data-dil-message-id','data-response-annotation-target','data-response-annotation-conversation'] });
  window.navigation?.addEventListener('currententrychange', refresh);
  window.addEventListener('popstate', refresh);
  window.addEventListener('pageshow', refresh);
  scan(document);
})();
