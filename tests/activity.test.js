'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const M = require('../model.js');
const { createRepository } = require('../repository.js');
const url=n=>`https://chatgpt.com/c/${String(n).padStart(8,'0')}-abcd-4000-8000-123456789abc`;
function fixture() {
  let state=M.emptyState();
  for(let i=0;i<5;i++)state=M.addBookmark(state,{url:url(i),title:'会话 '+i},i);
  return state;
}
const order=state=>M.sortedBookmarks(state).map(b=>Number(b.id.slice(8,16)));

test('real conversation timestamps sort descending, unknowns keep stable fallback without claiming bookmark/edit time', () => {
  let state=fixture();
  state.bookmarks.find(b=>b.url===url(0)).lastConversationAt=100;
  state.bookmarks.find(b=>b.url===url(2)).activityAt=200;
  state.bookmarks.find(b=>b.url===url(1)).updatedAt=999999;
  assert.deepEqual(order(state),[2,0,4,3,1]);
  state=M.updateBookmark(state,{id:state.bookmarks.find(b=>b.url===url(1)).id,title:'改名',categoryId:null},9999999);
  assert.deepEqual(order(state),[2,0,4,3,1]);
  assert.equal(M.conversationActivity(state.bookmarks.find(b=>b.url===url(1))),null);
  state.bookmarks.find(b=>b.url===url(3)).lastConversationAt=0;
  assert.deepEqual(order(state),[2,0,3,4,1]);
});

test('activity aliases accept epoch milliseconds and ISO dates, survive normalization/re-add/import, and reject invalid times', () => {
  let state=fixture();const entry=state.bookmarks[0];
  entry.lastConversationAt='2026-10-01T00:00:00Z';entry.activityAt=100;
  state=M.normalizeState(state,{strict:true}).state;
  const expected=Date.parse('2026-10-01T00:00:00Z');
  assert.equal(state.bookmarks[0].lastConversationAt,expected);
  assert.equal(M.conversationActivity(state.bookmarks[0]),expected);
  state=M.addBookmark(state,{url:entry.url,title:'改名'},99999);
  assert.equal(state.bookmarks[0].lastConversationAt,expected);
  assert.equal(state.bookmarks[0].activityAt,100);
  const imported=M.mergeImport(M.emptyState(),state);
  assert.deepEqual(imported,state);
  for(const value of [-1,'not-a-date',Infinity,true]) {
    const invalid=structuredClone(state);invalid.bookmarks[0].activityAt=value;
    assert.throws(()=>M.normalizeState(invalid,{strict:true}));
    assert.equal(M.normalizeState(invalid).rejected,1);
  }
  assert.equal(Object.hasOwn(fixture().bookmarks[0],'lastConversationAt'),false);
});

test('repository load is read-only and edits/project operations/export retain actual activity metadata', async () => {
  const state=fixture();state.bookmarks[0].lastConversationAt=100;state.bookmarks[1].activityAt=200;
  let saved=structuredClone(state),writes=0;
  const repo=createRepository({get:async()=>({sessionBookmarks:structuredClone(saved)}),set:async data=>{saved=structuredClone(data.sessionBookmarks);writes++;}});
  await repo.dispatch('load');assert.equal(writes,0);
  const [a,b]=state.bookmarks;
  await repo.dispatch('edit',{id:a.id,title:'改名',categoryId:null});
  await repo.dispatch('project-create',{name:'项目',sourceId:a.id,targetId:b.id});
  await repo.dispatch('project-detach',{id:a.id});
  const exported=(await repo.dispatch('export')).backup;
  assert.equal(exported.bookmarks.find(item=>item.id===a.id).lastConversationAt,100);
  assert.equal(exported.bookmarks.find(item=>item.id===b.id).activityAt,200);
  assert.deepEqual(order(exported),[3,4,2,1,0]);
});
