'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const P = require('../panel-diagnostics.js');
const { dom } = require('./dom-fixture.cjs');
function setup() {
  const { document } = dom(), parent = document.createElement('div'), marker = document.createElement('span');
  document.body.append(parent); parent.append(marker);
  marker.rect = { left: 20, top: 20, right: 30, bottom: 40 };
  parent.rect = { left: 0, top: 0, right: 100, bottom: 100 };
  document.elementFromPoint = () => marker;
  const probe = P.create({ document, getComputedStyle: node => ({ display: 'block', visibility: 'visible', ...node.style }), viewport: () => ({ width: 100, height: 100 }) });
  return { document, parent, marker, read: () => probe.exposure(marker) };
}
test('diagnostics distinguishes DOM presence from viewport and overflow exposure', () => {
  const f = setup(); assert.equal(f.read().visible,true);
  f.marker.rect = { left: 20, top: -40, right: 30, bottom: -20 };
  assert.equal(f.read().reason,'outside-viewport'); assert.equal(f.read().layout,true);
  f.marker.rect = { left: 20, top: 20, right: 30, bottom: 40 };
  f.parent.style.overflow = 'auto'; f.parent.rect.top = 45;
  assert.equal(f.read().reason,'overflow-clipped');
  f.parent.rect.top = 30;
  assert.equal(f.read().reason,'partly-visible'); assert.equal(f.read().visibleFraction,.5);
});
test('diagnostics reports covering layers and transparent ancestors without claiming screen pixels', () => {
  const f = setup(); f.document.elementFromPoint = () => f.document.body;
  assert.equal(f.read().reason,'covered'); assert.equal(f.read().visible,false);
  f.parent.style.opacity = '0'; assert.equal(f.read().reason,'transparent');
  delete f.parent.style.opacity; f.document.hidden = true; assert.equal(f.read().reason,'document-hidden');
  f.document.hidden = false; delete f.document.elementFromPoint;
  assert.equal(f.read().visible,null); assert.equal(f.read().reason,'hit-test-unavailable');
});
