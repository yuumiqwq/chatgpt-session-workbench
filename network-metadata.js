(function(root){
'use strict';
// Bounded JSON projection: discarded strings (including content) are scanned for
// syntax, never decoded, materialized as values, or passed to the observer.
const message = { id: true, author: { role: true }, status: true,
  end_turn: true, metadata: { turn_exchange_id: true } };
const REQUEST_SHAPE = { conversation_id: true, parent_message_id: true,
  action: true, messages: { '*': { id: true } } };
const RESPONSE_SHAPE = { conversation_id: true, message };
const SNAPSHOT_SHAPE = { current_node: true, mapping: {
  '*': { parent: true, message }
} };

function projectJSON(source, shape, { maxItems = 64, maxTokens = 8192 } = {}) {
  let i = 0, tokens = 0;
  const fail = () => { throw new Error('invalid-or-complex-json'); };
  const ws = () => { while (/[\x20\t\r\n]/.test(source[i] ?? '\0')) i++; };
  function string(keep, checkText = false) {
    const start = i++;
    let hasText = false;
    while (i < source.length) {
      let c = source.charCodeAt(i++);
      if (c === 34) return keep ? JSON.parse(source.slice(start, i)) : checkText ? hasText : undefined;
      if (c < 32) fail();
      if (c === 92) {
        const escape = source[i++];
        if (escape === 'u') {
          if (!/^[0-9a-fA-F]{4}$/.test(source.slice(i, i + 4))) fail();
          if (checkText && !hasText) c = parseInt(source.slice(i, i + 4), 16);
          i += 4;
        } else if (!escape || !'"\\/bfnrt'.includes(escape)) fail();
        else if ('bfnrt'.includes(escape)) c = 32;
      }
      if (checkText && !hasText && c > 32) hasText = /\S/u.test(String.fromCharCode(c));
    }
    fail();
  }
  function value(select, depth) {
    if (++tokens > maxTokens || depth > 48) fail();
    ws();
    const c = source[i];
    if (c === '"') return string(select === true, select === 'has-text');
    if (c === '{' || c === '[') {
      const object = c === '{', end = object ? '}' : ']';
      const keep = select && typeof select === 'object';
      // Collapse message parts to a single bit. Omitted parts still undergo
      // syntax and token-budget checks without allocating a per-part array.
      const textParts = !object && select === 'has-text-part';
      const out = keep ? (object ? Object.create(null) : []) : undefined;
      let count = 0, hasTextPart = false;
      i++; ws();
      if (source[i] === end) { i++; return textParts ? false : out; }
      while (i < source.length) {
        ws();
        let key;
        if (object) {
          if (source[i] !== '"') fail();
          // Only decode keys in retained containers. Unknown subtrees are skipped.
          key = string(!!keep); ws();
          if (source[i++] !== ':') fail();
        } else key = String(count);
        const child = keep ? (Object.hasOwn(select, key) ? select[key]
          : Object.hasOwn(select, '*') ? select['*'] : undefined) : textParts && !hasTextPart ? 'has-text' : undefined;
        // The bound applies to variable-size collections, not fixed schema keys.
        if (keep && child && Object.hasOwn(select, '*') && ++count > maxItems) fail();
        const result = value(child, depth + 1);
        if (textParts && result === true) hasTextPart = true;
        if (keep && child && result !== undefined) {
          if (object) out[key] = result;
          else out.push(result);
        }
        ws();
        if (source[i] === end) { i++; return textParts ? hasTextPart : out; }
        if (source[i++] !== ',') fail();
      }
      fail();
    }
    const start = i;
    while (i < source.length && !/[\x20\t\r\n,}\]]/.test(source[i])) i++;
    const token = source.slice(start, i);
    if (!/^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)$/.test(token)) fail();
    return select === true ? JSON.parse(token) : undefined;
  }
  const result = value(shape, 0); ws();
  if (i !== source.length || !result || Array.isArray(result)) fail();
  return result;
}

const api={projectJSON,REQUEST_SHAPE,RESPONSE_SHAPE,SNAPSHOT_SHAPE};if(typeof module!=="undefined"&&module.exports)module.exports=api;else root.BookmarkNetworkMetadata=api;
})(globalThis);
