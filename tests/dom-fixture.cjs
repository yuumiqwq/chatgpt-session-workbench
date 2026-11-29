'use strict';
// Minimal event/DOM adapter for executing the actual panel and content scripts in node:vm.
// Layout, native input and browser event delivery are covered by the headless Edge suite.
function event() {
  const listeners = new Set();
  return { addListener: fn => listeners.add(fn), removeListener: fn => listeners.delete(fn),
    emit: (...args) => Promise.all([...listeners].map(fn => fn(...args))) };
}
function dom() {
  const document = { activeElement: null };
  class Node {
    constructor(tag) {
      this.nodeType = 1;
      this.tagName = tag; this.children = []; this.dataset = {}; this.attributes = {}; this.events = {};
      this.style = { setProperty() {} }; this.className = ''; this.value = ''; this.textContent = '';
      this.disabled = false; this.hidden = false; this.open = false;
      this.classList = { contains: name => this.className.split(' ').includes(name),
        toggle: (name, on = !this.classList.contains(name)) => { this.className = this.className.split(' ').filter(c => c && c !== name).concat(on ? [name] : []).join(' '); },
        add: name => this.classList.toggle(name, true), remove: name => this.classList.toggle(name, false) };
    }
    get textContent() { return (this._text || '') + this.children.map(node => node.textContent).join(''); }
    set textContent(value) { this._text = String(value); this.replaceChildren(); }
    get childNodes() { return [...(this._text ? [{ nodeType: 3, textContent: this._text }] : []), ...this.children]; }
    get firstElementChild() { return this.children[0] || null; }
    get nextElementSibling() { return this.parentElement?.children[this.parentElement.children.indexOf(this) + 1] || null; }
    get isConnected() { return this === document.documentElement || Boolean(this.parentElement?.isConnected || this.host?.isConnected); }
    insertBefore(node, next) {
      if (node === next) return node;
      if (next !== null && !this.children.includes(next)) throw Error('Reference node is not a child');
      if (node.parentElement) node.parentElement.children.splice(node.parentElement.children.indexOf(node), 1);
      const index = next === null ? this.children.length : this.children.indexOf(next);
      node.parentElement = this; this.children.splice(index, 0, node); return node;
    }
    append(...nodes) { for (const node of nodes) this.insertBefore(node, null); }
    replaceChildren(...nodes) { for (const node of this.children) node.parentElement = null; this.children = []; this.append(...nodes); }
    setAttribute(k, v) {
      this.attributes[k] = String(v);
      if (k === 'class') this.className = String(v);
      if (k === 'id') this.id = String(v);
      if (k === 'hidden') this.hidden = true;
      if (k.startsWith('data-')) this.dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = String(v);
    }
    getAttribute(k) {
      if (k === 'id') return this.id ?? null;
      if (k === 'class') return this.className || null;
      if (k === 'hidden') return this.hidden ? '' : null;
      if (k.startsWith('data-')) return this.dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] ?? null;
      return this.attributes[k] ?? null;
    }
    removeAttribute(k) {
      delete this.attributes[k];
      if (k === 'hidden') this.hidden = false;
      if (k.startsWith('data-')) delete this.dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())];
    }
    contains(node) { return node === this || this.children.some(child => child.contains(node)); }
    remove() { if (this.parentElement) { const parent = this.parentElement; parent.children.splice(parent.children.indexOf(this), 1); this.parentElement = null; } }
    getClientRects() {
      for (let node = this; node; node = node.parentElement) if (node.hidden || node.style.display === 'none') return [];
      return this.isConnected ? [{}] : [];
    }
    getBoundingClientRect() { return this.rect || { left: 10, top: 40, right: 210, bottom: 72, width: 200, height: 32 }; }
    addEventListener(type, fn) { (this.events[type] ??= []).push(fn); }
    removeEventListener(type, fn) { this.events[type] = (this.events[type] || []).filter(item => item !== fn); }
    async emit(type, extra = {}) { for (const fn of this.events[type] || []) await fn({ target: this, currentTarget: this, preventDefault() {}, stopPropagation() {}, ...extra }); }
    click() { return this.disabled ? Promise.resolve() : this.emit('click'); }
    focus() { document.activeElement = this; }
    showModal() { this.open = true; }
    close() { this.open = false; void this.emit('close'); }
    attachShadow() { this.shadowRoot = new Node('shadow'); this.shadowRoot.host = this; return this.shadowRoot; }
    matches(selector) {
      if (selector.includes(',')) return selector.split(',').some(part => this.matches(part.trim()));
      const tag = selector.match(/^[a-z][\w-]*/i)?.[0];
      if (tag && this.tagName.toLowerCase() !== tag.toLowerCase()) return false;
      const attributes = [...selector.matchAll(/\[([^\s=\]~^*$]+)(?:([~^*$]?=)["']?([^"'\]]*)["']?)?\]/g)];
      for (const [, name, operator, expected] of attributes) {
        const value = this.getAttribute(name) ?? (name === 'name' ? this.name ?? null : null);
        if (value === null) return false;
        if (operator === '=' && value !== expected || operator === '^=' && !value.startsWith(expected) ||
            operator === '*=' && !value.includes(expected) || operator === '$=' && !value.endsWith(expected) ||
            operator === '~=' && !value.split(/\s+/).includes(expected)) return false;
      }
      const plain = selector.replace(/\[[^\]]*\]/g, '');
      for (const [, prefix, value] of plain.matchAll(/([.#])([\w/-]+)/g)) {
        if (prefix === '#' ? this.id !== value : !this.classList.contains(value)) return false;
      }
      return Boolean(tag || attributes.length || /[.#]/.test(plain));
    }
    querySelectorAll(selector) {
      const result = [];
      const visit = node => { for (const child of node.children) { if (selector.split(',').some(s => child.matches(s.trim()))) result.push(child); visit(child); } };
      visit(this); return result;
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
    closest(selector) { return this.matches(selector) ? this : this.parentElement?.closest(selector) || null; }
    get options() { return this.children; }
    get selectedOptions() { return this.children.filter(n => n.value === this.value); }
  }
  document.documentElement = new Node('html'); document.body = new Node('body'); document.documentElement.append(document.body);
  document.createElement = tag => new Node(tag);
  document.createElementNS = (_, tag) => new Node(tag);
  document.getElementById = id => document.documentElement.querySelector('#' + id);
  document.querySelector = s => document.documentElement.querySelector(s);
  document.querySelectorAll = s => document.documentElement.querySelectorAll(s);
  document.addEventListener = (...args) => document.documentElement.addEventListener(...args);
  document.removeEventListener = (...args) => document.documentElement.removeEventListener(...args);
  // Parse just the element tree; scripts are executed explicitly by the fixture.
  function panelHTML(html) {
    const stack = [document.body];
    for (const match of html.matchAll(/<\/?([a-z][\w-]*)([^>]*)>/g)) {
      const [source, tag, attrs] = match;
      if (source.startsWith('</')) { if (stack.at(-1).tagName === tag) stack.pop(); continue; }
      const node = new Node(tag);
      for (const a of attrs.matchAll(/([\w-]+)="([^"]*)"/g)) {
        if (a[1] === 'class') node.className = a[2]; else if (a[1] === 'id') node.id = a[2]; else node.setAttribute(a[1], a[2]);
      }
      stack.at(-1).append(node);
      if (!['input','meta','link','use','path','circle','rect'].includes(tag) && !source.endsWith('/>')) stack.push(node);
    }
  }
  return { document, panelHTML };
}
module.exports = { event, dom, flush: async () => { for (let i = 0; i < 12; i++) await new Promise(resolve => setImmediate(resolve)); } };
