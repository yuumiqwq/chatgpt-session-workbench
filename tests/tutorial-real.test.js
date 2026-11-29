'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Tabs = require('../tutorial-tabs.js');
const Tutorial = require('../tutorial.js');

test('070 tutorial never creates tabs even for repeated or resumed close steps', async () => {
  const created = [], removed = [], values = {};
  const service = Tabs.createService({ browser: { storage: { session: {
    async get() { return values; }, async set(data) { Object.assign(values, data); }
  } }, tabs: { async create(options) { created.push(options); return { id: 9 }; },
    async get() { return null; }, async remove(id) { removed.push(id); } } } });
  for (const step of [6, 5, 6, 7, 6]) await service.sync({ show: true, runId: 'real', step }, 1);
  await service.releaseWindow(1);
  assert.deepEqual(created, []);
  assert.deepEqual(removed, []);
});

test('070 bottom-aligned ball geometry handles independent zoom and native header offset', () => {
  for (const pageZoom of [1, 1.25, 1.5, 2]) for (const panelZoom of [1, 1.25, 1.5, 2]) {
    const page = { centerY: 126, innerHeight: 1000 / pageZoom, devicePixelRatio: 1.5 * pageZoom };
    const panel = { innerHeight: 960 / panelZoom, devicePixelRatio: 1.5 * panelZoom };
    assert.ok(Math.abs(Tutorial.panelCenterY(page, panel) - (126 * pageZoom - 40) / panelZoom) < 1e-8);
  }
  assert.equal(Tutorial.panelCenterY(null, { innerHeight: 900, devicePixelRatio: 1 }), null);
  for (const page of [{ centerY: NaN, innerHeight: 900, devicePixelRatio: 1 }, { centerY: 126, innerHeight: 0, devicePixelRatio: 1 },
    { centerY: 126, innerHeight: 900, devicePixelRatio: 0 }, { centerY: 901, innerHeight: 900, devicePixelRatio: 1 }]) {
    assert.equal(Tutorial.panelCenterY(page, { innerHeight: 900, devicePixelRatio: 1 }), null);
  }
});

test('070 late geometry responses cannot move a later step or overwrite a newer resize', async () => {
  const { dom, flush } = require('./dom-fixture.cjs'), { document } = dom(), pending = [];
  const fallback = document.createElement('button'); fallback.id = 'add-current'; document.body.append(fallback);
  const window = { innerHeight: 900, innerWidth: 360, devicePixelRatio: 1, addEventListener() {}, removeEventListener() {} };
  let step = 1;
  const tour = Tutorial.createTour({ document, window, request: action => action === 'tutorial-geometry' ?
    new Promise(resolve => pending.push(resolve)) : Promise.resolve({ ok: true, show: true, runId: 'real', step }) });
  await tour.sync(); await flush();
  const latest = tour.refreshGeometry();
  pending[1]({ ok: true, geometry: { centerY: 240, innerHeight: 900, devicePixelRatio: 1 } }); await latest;
  const bubble = document.querySelector('.tutorial-bubble'), top = bubble.style.top;
  pending[0]({ ok: true, geometry: { centerY: 126, innerHeight: 900, devicePixelRatio: 1 } }); await flush();
  assert.equal(bubble.style.top, top);
  const leaving = tour.refreshGeometry(); step = 2; await tour.sync();
  const otherTop = bubble.style.top;
  pending[2]({ ok: true, geometry: { centerY: 400, innerHeight: 900, devicePixelRatio: 1 } }); await leaving;
  assert.equal(document.getElementById('tutorial').dataset.step, 'codex'); assert.equal(bubble.style.top, otherTop);
  tour.destroy();
});
