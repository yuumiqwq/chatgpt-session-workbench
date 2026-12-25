(function (root) {
  'use strict';
  function create({ document, getComputedStyle, viewport, now = Date.now }) {
    const rect = value => value && ['left','top','right','bottom'].every(k => Number.isFinite(value[k])) ?
      Object.fromEntries(['left','top','right','bottom'].map(k => [k, Math.round(value[k] * 100) / 100])) : null;
    const area = r => r ? Math.max(0, r.right - r.left) * Math.max(0, r.bottom - r.top) : 0;
    const intersect = (a, b) => ({ left: Math.max(a.left,b.left), top: Math.max(a.top,b.top), right: Math.min(a.right,b.right), bottom: Math.min(a.bottom,b.bottom) });
    function exposure(node) {
      if (!node?.isConnected || !node.getClientRects().length) return { visible: false, layout: false, reason: 'no-box' };
      const box = rect(node.getBoundingClientRect()), screen = viewport();
      const style = getComputedStyle(node);
      let opacity = 1;
      for (let parent = node; parent; parent = parent.parentElement) {
        const s = getComputedStyle(parent);
        if (s.display === 'none' || ['hidden','collapse'].includes(s.visibility)) return { visible: false, layout: false, reason: 'hidden-style', rect: box };
        if (s.opacity !== undefined && s.opacity !== '') opacity *= Number(s.opacity);
      }
      const result = { layout: true, rect: box, color: typeof style.color === 'string' ? style.color.slice(0,80) : null,
        opacity: Number.isFinite(opacity) ? Math.round(opacity * 1000) / 1000 : null };
      if (opacity <= 0) return { ...result, visible: false, reason: 'transparent' };
      if (document.hidden) return { ...result, visible: false, reason: 'document-hidden' };
      if (!area(box) || !screen?.width || !screen?.height) return { ...result, visible: null, reason: 'geometry-unavailable' };
      let shown = intersect(box, { left: 0, top: 0, right: screen.width, bottom: screen.height });
      if (!area(shown)) return { ...result, visible: false, reason: 'outside-viewport', visibleFraction: 0 };
      for (let parent = node.parentElement; parent; parent = parent.parentElement) {
        const s = getComputedStyle(parent), bounds = rect(parent.getBoundingClientRect());
        if (!bounds) continue;
        const x = /^(auto|scroll|hidden|clip)$/.test(s.overflowX || s.overflow || '');
        const y = /^(auto|scroll|hidden|clip)$/.test(s.overflowY || s.overflow || '');
        if (x || y) {
          const left = bounds.left + (parent.clientLeft || 0), top = bounds.top + (parent.clientTop || 0);
          shown = intersect(shown, { left: x ? left : shown.left, top: y ? top : shown.top,
            right: x ? left + (parent.clientWidth ?? bounds.right - bounds.left) : shown.right,
            bottom: y ? top + (parent.clientHeight ?? bounds.bottom - bounds.top) : shown.bottom });
        }
      }
      if (!area(shown)) return { ...result, visible: false, reason: 'overflow-clipped', visibleFraction: 0 };
      result.visibleRect = shown;
      result.visibleFraction = Math.round(area(shown) / area(box) * 1000) / 1000;
      if (typeof document.elementFromPoint !== 'function') return { ...result, visible: null, reason: 'hit-test-unavailable' };
      const fractions = [[.5,.5],[.25,.25],[.75,.25],[.25,.75],[.75,.75]];
      let exposed = 0;
      for (const [x,y] of fractions) {
        const hit = document.elementFromPoint(shown.left + (shown.right - shown.left) * x, shown.top + (shown.bottom - shown.top) * y);
        if (hit && (hit === node || node.contains(hit))) exposed++;
      }
      return { ...result, visible: exposed > 0, reason: exposed ? result.visibleFraction < 1 ? 'partly-visible' : 'visible' : 'covered', exposedPoints: exposed };
    }
    function sample({ bookmarks, targetId, markerView, receiverState, renderedAt, version, limit = 200 }) {
      const list = document.getElementById('bookmark-list');
      const rendered = new Map([...list.querySelectorAll('.bookmark')].map(row => [row.dataset.bookmarkId || row.dataset.pageId,row]));
      const brief = reply => reply ? { author: reply.author, phase: reply.phase, revision: reply.revision ?? null } : null;
      const order = new Map([...rendered.keys()].map((id,index) => [id,index]));
      const rows = [...bookmarks].sort((a,b) => Number(b.id === targetId) - Number(a.id === targetId) ||
        (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity)).slice(0,limit).map(b => {
        const row = rendered.get(b.id), marks = row ? [...row.querySelectorAll('.reply-marker')] : [];
        const rowExposure = row ? exposure(row) : null, markerExposure = marks.length === 1 ? exposure(marks[0]) : null;
        const rowState = !row ? 'not-rendered' : !rowExposure.layout ? 'hidden' : 'rendered';
        const domMarker = marks.length > 1 ? 'invalid' : !marks.length ? 'none' :
          marks[0].classList.contains('permission-marker') && marks[0].textContent === '?' ? 'green' : marks[0].textContent === '!' ? 'red' : 'invalid';
        const actual = rowState !== 'rendered' ? 'unknown' : markerExposure?.layout === false ? 'hidden' : domMarker;
        const view = markerView(b), expected = view.expected;
        return { id: b.id, expected, displayed: brief(view.reply), history: brief(b.replyState), row: rowState,
          receiverState: receiverState(b), receiverUnavailable: receiverState(b) !== 'available', markerPresent: row ? marks.length > 0 : null,
          markerVisible: markerExposure?.visible ?? (marks.length ? null : false), actual, domMarker,
          rowExposure, markerExposure, visibleMarker: markerExposure?.visible === true ? domMarker : null,
          comparisonScope: 'accepted-state-dom',
          matches: rowState !== 'rendered' || expected === 'unknown' ? null : actual === (expected === 'not-applicable' ? 'none' : expected) };
      });
      return { version, sampledAt: now(), renderedAt, targetId, rows, omittedRows: Math.max(0,bookmarks.length - rows.length),
        surface: { visibilityState: document.visibilityState || (document.hidden ? 'hidden' : 'visible'),
          verification: 'layout-style-hit-test',
          focused: typeof document.hasFocus === 'function' ? document.hasFocus() : null, viewport: viewport(),
          listScrollTop: Number.isFinite(list.scrollTop) ? list.scrollTop : null,
          settingsOpen: document.getElementById('settings')?.open === true } };
    }
    return { exposure, sample };
  }
  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BookmarkPanelDiagnostics = api;
})(globalThis);
