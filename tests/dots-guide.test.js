'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { KEY, CLAIM_MS, createService } = require('../dots-guide.js');
function fixture() {
  const state = {}, writes = [];
  let clock = 1000000, sequence = 0, fail = false;
  const storage = {
    async get() { return structuredClone(state); },
    async set(value) {
      if (fail) { fail = false; throw Error('storage unavailable'); }
      Object.assign(state, structuredClone(value)); writes.push(structuredClone(value));
    }
  };
  const make = () => createService(storage, { now: () => clock, newToken: () => 'token-' + ++sequence });
  return { state, writes, make, advance: ms => clock += ms, failOnce: () => { fail = true; } };
}
test('069 no Dots qualification means no Dots tutorial or storage reads/writes', async () => {
  const f = fixture(), guide = f.make();
  assert.deepEqual(await guide.claim(7, false), { show: false });
  assert.deepEqual(await guide.claim(-1, true), { show: false });
  assert.deepEqual(f.state, {}); assert.deepEqual(f.writes, []);
});
test('069 first confirmed Dots qualification reserves a one-shot tip, acknowledgement persists', async () => {
  const f = fixture(), guide = f.make(), claimed = await guide.claim(7, true);
  assert.equal(claimed.show, true); assert.equal(claimed.token, 'token-1');
  assert.equal((await guide.claim(7, true)).token, claimed.token);
  assert.deepEqual(await guide.claim(8, true), { show: false }, 'other window may not double-present');
  assert.deepEqual(await guide.shown(8, claimed.token), { shown: false });
  assert.deepEqual(await guide.shown(7, 'wrong-token'), { shown: false });
  assert.deepEqual(await guide.shown(7, claimed.token), { shown: true });
  assert.equal(f.state[KEY].status, 'shown');
  assert.deepEqual(await guide.claim(7, true), { show: false });
  assert.deepEqual(await f.make().claim(8, true), { show: false }, 'restarting extension cannot repeat tip');
});
test('069 abandoned window can be replaced after timeout, stale token cannot acknowledge', async () => {
  const f = fixture(), guide = f.make(), first = await guide.claim(7, true);
  f.advance(CLAIM_MS + 1);
  const next = await f.make().claim(8, true);
  assert.equal(next.show, true); assert.notEqual(next.token, first.token);
  assert.deepEqual(await guide.shown(7, first.token), { shown: false });
  assert.deepEqual(await guide.shown(8, next.token), { shown: true });
});
test('069 concurrent eligible windows serialize the one-shot claim', async () => {
  const f = fixture(), guide = f.make();
  const all = await Promise.all([guide.claim(7, true), guide.claim(8, true), guide.claim(7, true)]);
  assert.equal(all.filter(x => x.show).length, 2);
  assert.equal(all[0].token, all[2].token); assert.deepEqual(all[1], { show: false });
  assert.equal(f.writes.length, 1);
});

test('display margin renews the same owner without letting another visible owner steal its claim', async () => {
  for (const remaining of [500, 499, 1]) {
    const f = fixture(), guide = f.make(), original = await guide.claim(7, true);
    f.advance(CLAIM_MS - 501);
    assert.equal((await guide.claim(7, true)).token, original.token, 'outside the display margin remains unchanged');
    f.advance(501 - remaining);
    assert.deepEqual(await guide.claim(8, true), { show: false });
    assert.equal(f.writes.length, 1, 'other window cannot shorten the valid claim');
    const renewed = await guide.claim(7, true);
    assert.notEqual(renewed.token, original.token, `renew with ${remaining}ms left`);
    assert.equal(renewed.expiresAt, original.expiresAt + CLAIM_MS - remaining);
    assert.equal((await guide.claim(7, true)).token, renewed.token, 'fixed clock does not cause further renewals');
    assert.equal(f.writes.length, 2);
    assert.deepEqual(await guide.shown(7, original.token), { shown: false });
    assert.deepEqual(await guide.shown(7, renewed.token), { shown: true });
    assert.deepEqual(await guide.claim(8, true), { show: false }, 'shown remains consumed');
  }
});

test('exact expiry rejects the old acknowledgement and allows either owner to claim again', async () => {
  for (const owner of [7, 8]) {
    const f = fixture(), guide = f.make(), original = await guide.claim(7, true);
    f.advance(CLAIM_MS);
    assert.deepEqual(await guide.shown(7, original.token), { shown: false });
    const renewed = await guide.claim(owner, true);
    assert.equal(renewed.show, true); assert.notEqual(renewed.token, original.token);
    assert.deepEqual(await guide.shown(7, original.token), { shown: false });
    assert.deepEqual(await guide.shown(owner, renewed.token), { shown: true });
  }
});
test('069 failed storage acknowledgement does not silently mark tutorial as delivered', async () => {
  const f = fixture(), guide = f.make(), tip = await guide.claim(7, true);
  f.failOnce(); await assert.rejects(guide.shown(7, tip.token), /storage unavailable/);
  assert.equal(f.state[KEY].status, 'claimed');
  assert.deepEqual(await guide.shown(7, tip.token), { shown: true });
});

test('manual opt-in recovers an unshown hidden-window claim and release preserves a genuinely shown record',async()=>{
 const state={},visible=new Set([7]),storage={async get(){return structuredClone(state);},async set(v){Object.assign(state,structuredClone(v));}};
 let n=0;const guide=createService(storage,{newToken:()=>String(++n),hasPanel:id=>visible.has(id)});
 const original=await guide.claim(7,true);visible.delete(7);visible.add(8);
 const restored=await guide.claim(8,true);assert.equal(restored.show,true);assert.notEqual(restored.token,original.token);
 assert.deepEqual(await guide.shown(7,original.token),{shown:false});
 await guide.release(7,original.token);assert.equal(state[KEY].token,restored.token);
 await guide.release(8,restored.token);assert.equal(state[KEY].status,'pending');
 const retried=await guide.claim(8,true);await guide.shown(8,retried.token);await guide.release();
 assert.equal(state[KEY].status,'shown');assert.deepEqual(await guide.claim(8,true),{show:false});
});
