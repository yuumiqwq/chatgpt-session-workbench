'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const M=require('../model.js'),R=require('../repository.js');
const uuid=n=>String(n).padStart(8,'0')+'-abcd-4000-8000-123456789abc',url=n=>'https://chatgpt.com/c/'+uuid(n);
function source(){
 let s=M.createCategory(M.emptyState(),{id:'a',name:'Imported category'});
 s=M.addBookmark(s,{url:url(1),title:'Removed',categoryId:'a'},10);s=M.removeBookmark(s,s.bookmarks[0].id,20);
 return M.addBookmark(s,{url:url(2),title:'Active',categoryId:'a'},30);
}
function fixture(state){const values={[R.KEY]:structuredClone(state)};const storage={get:async()=>structuredClone(values),set:async v=>Object.assign(values,structuredClone(v))};return {values,storage,repo:R.createRepository(storage)};}
for(const mode of ['id-collision','same-name','deleted-category'])for(const entryPoint of ['model','repository'])test('imported removed record follows its category mapping: '+mode+', '+entryPoint,async()=>{
 const incoming=source(),before=structuredClone(incoming);
 const existing=M.createCategory(M.emptyState(),{id:mode==='same-name'?'b':'a',name:mode==='same-name'?'Imported category':'Existing category'});
 if(mode==='deleted-category')incoming.categories=[];
 const raw=structuredClone(incoming);let merged,archive;
 if(entryPoint==='model'){merged=M.mergeImport(existing,incoming);archive=merged.archive;}
 else {const f=fixture(existing);merged=(await f.repo.dispatch('import',incoming)).state;archive=(await f.repo.dispatch('archive-load')).archive;
  await f.repo.dispatch('import',incoming);assert.deepEqual((await f.repo.dispatch('archive-load')).archive,archive);
 }
 const expected=mode==='deleted-category'?null:merged.bookmarks.find(b=>b.url===url(2)).categoryId;
 assert.equal(archive[0].categoryId,expected);assert.equal(M.archiveCategory(merged,archive[0]),expected);
 assert.equal(archive[0].categoryName,before.archive[0].categoryName);assert.equal(archive[0].removedAt,20);
 assert.deepEqual(incoming,raw);
 const restored=M.restoreArchive({...merged,archive},{id:archive[0].id,title:'Restored',categoryId:M.archiveCategory(merged,archive[0])});
 assert.equal(restored.bookmarks[0].categoryId,expected);
});

test('archive import retains existing records and old name-only snapshots',async()=>{
 const incoming=source(),existing=M.createCategory(M.emptyState(),{id:'a',name:'Existing category'});
 existing.archive=[{...incoming.archive[0],id:'archive:'+uuid(10),categoryName:'Existing category'}];
 delete incoming.archive[0].categoryId;
 const result=M.mergeImport(existing,incoming);
 assert.deepEqual(result.archive[0],existing.archive[0]);assert.equal(Object.hasOwn(result.archive[1],'categoryId'),false);
 assert.equal(M.archiveCategory(result,result.archive[1]),result.bookmarks[0].categoryId);
});

for(const committed of ['active','archive','both'])test('interrupted mapped import rolls back and can be retried: '+committed,async()=>{
 const existing=M.createCategory(M.emptyState(),{id:'a',name:'Existing category'}),incoming=source();
 existing.archiveRevision='previous';
 const removed={version:1,archiveRevision:'previous',archive:[{...incoming.archive[0],id:'archive:'+uuid(12),categoryName:'Existing category'}]};
 const f=fixture(existing);f.values[R.REMOVED_KEY]=structuredClone(removed);
 const set=f.storage.set;let failed=false;
 f.storage.set=async values=>{
  if(!failed&&values[R.KEY]&&values[R.REMOVED_KEY]){
   failed=true;
   await set(Object.fromEntries(Object.entries(values).filter(([key])=>committed==='both'||key===(committed==='active'?R.KEY:R.REMOVED_KEY))));
   throw Error('interrupted write');
  }
  return set(values);
 };
 await assert.rejects(f.repo.dispatch('import',incoming),/interrupted write/);
 assert.deepEqual(f.values[R.KEY],existing);assert.deepEqual(f.values[R.REMOVED_KEY],removed);assert.equal(f.values[R.PENDING_KEY],null);
 const restarted=R.createRepository(f.storage),merged=(await restarted.dispatch('import',incoming)).state;
 const archive=(await restarted.dispatch('archive-load')).archive;
 assert.deepEqual(archive[0],removed.archive[0]);assert.equal(archive.length,2);
 assert.equal(archive[1].categoryId,merged.bookmarks[0].categoryId);assert.notEqual(archive[1].categoryId,'a');
});
