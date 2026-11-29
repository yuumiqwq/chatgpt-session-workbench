'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const M=require('../model.js'),{contentFixture,chat,uuid}=require('./chatgpt-fixture.cjs');
const settle=async(f,n=25)=>{for(let i=0;i<n;i++)await f.advance(100);};
async function setup(withArchive=false){
 const state=M.addBookmark(M.emptyState(),{url:chat(1),title:'Restore review'});
 state.bookmarks[0].replyState={author:'assistant',phase:'complete',revision:18,observedAt:100,messageId:'work-'+uuid(1)+'-assistant',userMessageId:'work-'+uuid(1)+'-user'};
 const f=await contentFixture({initial:{sessionBookmarks:state,...(withArchive?{sessionBookmarksRemoved:{version:1,archive:[]}}:{})},beforeStart(g){g.work(1,{controls:false});g.composer('');}});
 await settle(f);const panel=await f.mountPanel();return {f,panel,state};
}
for(const withArchive of [false,true])for(const revision of [5,18,30])test('open collector resumes after backup replacement: revision='+revision+', archive='+withArchive,async()=>{
 const {f,panel,state}=await setup(withArchive);const backup=structuredClone(state);backup.bookmarks[0].replyState.revision=revision;
 const before=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'health'});
 f.context.backup=backup;await vm.runInContext("repository.dispatch('restore',backup)",f.context);await settle(f);
 const after=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'health'});
 assert.equal(after.documentId,before.documentId);assert.ok(after.routeEpoch>before.routeEpoch);assert.equal(after.currentValid,true);
 assert.equal(after.storedRevision,revision);assert.equal(typeof f.values.sessionBookmarksCollectionEpoch,'string');
 f.work(2,{assistant:false,controls:false});await f.mutate();await settle(f);
 assert.equal(f.bookmark(1).replyState.author,'user');assert.equal(f.bookmark(1).replyState.userMessageId,'work-'+uuid(2)+'-user');
 assert.equal(panel.querySelector('.reply-marker'),null);
});

test('a reply-check delayed across backup replacement cannot retain the old collector basis',async()=>{
 const {f,state}=await setup(),send=f.chrome.runtime.sendMessage;let release,held=false;
 f.chrome.runtime.sendMessage=async message=>{const r=await send(message);if(message.action==='reply-check'&&!held){held=true;await new Promise(resolve=>release=resolve);}return r;};
 await f.emitWindow('focus');await settle(f,2);assert.equal(typeof release,'function');
 const backup=structuredClone(state);backup.bookmarks[0].replyState.revision=5;f.context.backup=backup;
 await vm.runInContext("repository.dispatch('restore',backup)",f.context);release();await settle(f);
 f.work(2,{assistant:false,controls:false});await f.mutate();await settle(f);
 assert.equal(f.bookmark(1).replyState.author,'user');
});

for(const failure of ['before-write','archive-cleanup'])test('failed restore remains readable and later collection continues: '+failure,async()=>{
 const {f,state}=await setup(failure==='archive-cleanup'),set=f.chrome.storage.local.set;let failed=false;
 f.chrome.storage.local.set=async values=>{
  if(!failed&&(failure==='before-write'&&values.sessionBookmarksCollectionEpoch||failure==='archive-cleanup'&&values.sessionBookmarksRemovedPending===null)){
   failed=true;throw Error('injected restore failure');
  }return set(values);
 };
 const backup=structuredClone(state);backup.bookmarks[0].replyState.revision=5;f.context.backup=backup;
 await assert.rejects(vm.runInContext("repository.dispatch('restore',backup)",f.context),/injected restore failure/);await settle(f);
 assert.equal(f.bookmark(1).replyState.revision,18);
 f.work(2,{assistant:false,controls:false});await f.mutate();await settle(f);assert.equal(f.bookmark(1).replyState.author,'user');
});

test('restore epoch survives repository reconstruction, stays outside backup and is unchanged by merge',async()=>{
 const {f,state}=await setup();f.context.backup=state;
 await vm.runInContext("repository.dispatch('restore',backup)",f.context);await settle(f);
 const token=f.values.sessionBookmarksCollectionEpoch;
 const check=await vm.runInContext("BookmarkRepository.createRepository(chrome.storage.local).dispatch('reply-check',{id:backup.bookmarks[0].id})",f.context);
 assert.equal(check.collectionEpoch,token);
 const exported=await vm.runInContext("repository.dispatch('export')",f.context);assert.equal(exported.backup.sessionBookmarksCollectionEpoch,undefined);
 await vm.runInContext("repository.dispatch('import',backup)",f.context);assert.equal(f.values.sessionBookmarksCollectionEpoch,token);
});

test('explicit backup replacement discards replay history from the replaced collection epoch',async()=>{
 const {f,state}=await setup();const later=f.work(2,{controls:false});await f.mutate();await settle(f);
 assert.equal(f.bookmark(1).replyState.messageId,'work-'+uuid(2)+'-assistant');
 later.outer.remove();await f.mutate();await settle(f);
 assert.equal((await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-diagnostics',action:'read'})).collection.snapshotReason,'known-user-replay');
 f.context.backup=state;await vm.runInContext("repository.dispatch('restore',backup)",f.context);await settle(f);
 const health=await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'health'});
 assert.equal(health.currentValid,true);assert.equal(health.replyState.messageId,state.bookmarks[0].replyState.messageId);
 f.work(3,{assistant:false,controls:false});await f.mutate();await settle(f);
 assert.equal(f.bookmark(1).replyState.userMessageId,'work-'+uuid(3)+'-user');
});
