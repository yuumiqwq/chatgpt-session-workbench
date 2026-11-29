'use strict';
const assert = require('node:assert/strict');
const { contentFixture } = require('./chatgpt-fixture.cjs');
async function tick(f, count = 6) { for (let i = 0; i < count; i++) await f.advance(100); }

// Observe genuine collector receipts; never manufacture evidence or acknowledgements.
function monitor(f) {
  const receipts = [], send = f.chrome.runtime.sendMessage;
  f.chrome.runtime.sendMessage = async message => {
    const result = await send(message);
    if (message.action === 'reply-observe') receipts.push({ observation: structuredClone(message.observation), result });
    return result;
  };
  return receipts;
}
function driver(f, change) {
  const receipts = monitor(f);
  f.phase = async (phase, messageNumber) => {
    const before = structuredClone(f.bookmark(1).replyState), start = receipts.length, writes = f.writes.length;
    change(phase, messageNumber);
    await f.mutate(); await tick(f, 3);
    const after = f.bookmark(1).replyState;
    const receipt = receipts.slice(start).find(r => r.observation.phase === phase && r.result?.accepted);
    assert.ok(receipt, `peer ${before.phase} -> ${phase} needs a real accepted receipt: ${JSON.stringify(receipts.slice(start))}`);
    assert.equal(after.phase, phase);
    assert.equal(after.revision, before.revision + 1);
    assert.equal(receipt.result.revision, after.revision);
    assert.equal(after.marker.documentId, receipt.observation.evidence.documentId);
    assert.notEqual(after.marker.documentId, undefined);
    assert.equal(after.marker.generation, before.phase === 'complete' && phase !== 'complete' ? after.revision : before.marker.generation);
    assert.equal(after.marker.approval, phase === 'awaiting_permission' ? after.revision : before.marker.approval);
    assert.ok(f.writes.slice(writes).some(w => w.sessionBookmarks?.bookmarks.some(b => b.id === f.bookmark(1).id && b.replyState?.revision === after.revision)), 'peer transition must reach storage');
    return structuredClone(after);
  };
  f.copyTo = async (target, notify = true) => {
    target.values.sessionBookmarks = structuredClone(f.values.sessionBookmarks);
    if (notify && target.now() <= f.now()) await target.advance(f.now() - target.now() + 1);
    if (notify) await target.chrome.storage.onChanged.emit({ sessionBookmarks: {} }, 'local');
  };
  return f;
}
function workDriver(f, turn) {
  let card;
  return driver(f, phase => {
    card?.remove(); card = null;
    if (phase === 'awaiting_permission') {
      card = f.node('section', {}, '', turn.content);
      f.node('button', {}, 'Allow', card); f.node('button', {}, 'Deny', card);
    } else turn.turn.setAttribute('data-talvt-turn-state', phase === 'generating' ? 'in_progress' : phase === 'complete' ? 'complete' : 'pending');
  });
}
async function workPeer(f) {
  const current = structuredClone(f.bookmark(1).replyState); let turn;
  assert.ok(['generating', 'complete'].includes(current.phase), 'create peer at a DOM-verifiable baseline');
  const peer = await contentFixture({ initial: structuredClone(f.values), startedAt: f.now() + 1,
    beforeStart(g) { turn = g.work(1, { phase: current.phase === 'generating' ? 'in_progress' : 'complete' }); } });
  await tick(peer);
  assert.deepEqual(peer.bookmark(1).replyState, current);
  return workDriver(peer, turn);
}
async function standardPeer(f) {
  const current = structuredClone(f.bookmark(1).replyState); let assistant, number = 2, card;
  assert.equal(current.phase, 'generating');
  const peer = await contentFixture({ initial: structuredClone(f.values), startedAt: f.now() + 1,
    beforeStart(g) { g.standard(1); assistant = g.standard(2, { author: 'assistant', phase: 'in_progress' }); } });
  await tick(peer); assert.deepEqual(peer.bookmark(1).replyState, current);
  return driver(peer, (phase, next = number) => {
    card?.remove(); card = null;
    if (next !== number) { assistant.message.setAttribute('data-message-status', 'complete'); assistant = peer.standard(next, { author: 'assistant', phase: 'in_progress' }); number = next; }
    if (phase === 'awaiting_permission') {
      card = peer.node('section', {}, '', assistant.article);
      peer.node('button', {}, 'Allow', card); peer.node('button', {}, 'Deny', card);
    } else if (phase === 'unknown') assistant.message.removeAttribute('data-message-status');
    else assistant.message.setAttribute('data-message-status', phase === 'generating' ? 'in_progress' : 'complete');
  });
}
module.exports = { workPeer, workDriver, standardPeer, tick };
