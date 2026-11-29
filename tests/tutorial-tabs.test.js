'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Tabs = require('../tutorial-tabs.js');
const url = 'https://chatgpt.com/#workbench-tutorial-11111111-2222-4333-8444-555555555555';
function fixture(change = {}, recordChange = {}) {
  const values = { [Tabs.KEY]: { runId: 'legacy', windowId: 7, tabId: 2, url, ...recordChange } }, removed = [];
  const tab = { id: 2, windowId: 7, url, active: false, ...change };
  const browser = { storage: { session: { async get() { return values; }, async set(data) { Object.assign(values, data); } } },
    tabs: { async get() { return tab; }, async create() { assert.fail('tutorial tab creation'); }, async remove(id) { removed.push(id); } } };
  return { service: Tabs.createService({ browser }), removed, values };
}
test('070 only an exact recorded inactive legacy tutorial tab may be cleaned up', async () => {
  const scenario = fixture();
  await scenario.service.sync({ show: true, runId: 'new', step: 6 }, 7);
  assert.deepEqual(scenario.removed, [2]); assert.equal(scenario.values[Tabs.KEY], null);
  await scenario.service.releaseWindow(7); assert.deepEqual(scenario.removed, [2]);
});
test('070 active, navigated, moved, unowned and other-window tabs survive legacy cleanup', async () => {
  for (const change of [{ active: true }, { url: 'https://chatgpt.com/c/user' }, { pendingUrl: 'https://chatgpt.com/c/user' }, { windowId: 8 }]) {
    const scenario = fixture(change); await scenario.service.releaseWindow(7);
    assert.deepEqual(scenario.removed, []);
  }
  const unowned = fixture({}, { url: 'https://chatgpt.com/' }); await unowned.service.releaseWindow(7);
  assert.deepEqual(unowned.removed, []);
  const other = fixture(); await other.service.sync({ show: false }, 8); await other.service.releaseWindow(8);
  assert.deepEqual(other.removed, []); assert.ok(other.values[Tabs.KEY]);
});
