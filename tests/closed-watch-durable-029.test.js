'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const W=require('../closed-watch.js'),{fixture,chat}=require('./closed-watch-fixture.cjs');
function faults(f){const set=f.browser.storage.local.set;let failures=0,calls=0;f.browser.storage.local.set=async data=>{if(data[W.KEY]){calls++;if(failures>0){failures--;throw Error('private storage failure text');}}return set(data);};return{fail:n=>failures=n,get calls(){return calls;}};}
test('029 a transient close checkpoint failure retries and durably schedules once',async()=>{
 const f=fixture(),fault=faults(f);await f.service.recover();fault.fail(1);await f.close();assert.equal(f.jobs().length,1);assert.equal(f.jobs()[0].dueAt,f.now()+W.INTERVAL);assert.equal(f.values[W.KEY].persistence.failures,1);assert.equal(f.created.length,0);
});
test('029 exhausted writes retain dirty state and retry alarm; retry only checkpoints without navigation',async()=>{
 const f=fixture(),fault=faults(f);await f.service.recover();fault.fail(100);await assert.rejects(f.close());assert(f.alarms.has(W.RETRY_ALARM));assert.equal(f.service.persistence().status,'retrying');assert.equal(fault.calls,3);fault.fail(0);await f.service.retryPersistence();assert.equal(f.jobs().length,1);assert.equal(f.service.persistence().status,'ok');assert.equal(f.created.length,0);assert(!f.alarms.has(W.RETRY_ALARM));
});
test('029 restart after failed close uses persisted real index, never unrelated generated bookmark',async()=>{
 const f=fixture({count:2,serviceOptions:{preserveStartupDeadline:true}});f.tabs.delete(2);const fault=faults(f);await f.service.recover();fault.fail(100);await assert.rejects(f.close());fault.fail(0);f.restart();await f.service.startup();assert.deepEqual(f.jobs().map(j=>j.id),[W.pageId(chat(1))]);assert.equal(f.jobs()[0].dueAt,f.now()+W.INTERVAL);assert.equal(f.created.length,0);
});
test('029 early close witness survives restart until acknowledged generation arrives',async()=>{
 const f=fixture();f.values.sessionBookmarks.bookmarks[0].replyState=null;await f.service.recover();await f.close();assert.equal(f.jobs().length,0);f.restart();await f.service.recover();const id=W.pageId(chat(1));await f.repository.dispatch('reply-observe',{id,author:'assistant',phase:'generating',messageId:'new-assistant',userMessageId:'new-user',userMessageIds:['new-user'],observedAt:f.now(),baseRevision:0});await f.service.reconcile();assert.equal(f.jobs().length,1);assert.equal(f.jobs()[0].dueAt,f.now()+W.INTERVAL);assert.equal(f.created.length,0);
});
test('029 early close with no generation or expired witness never invents monitoring',async()=>{
 for(const phase of ['complete','awaiting_permission',null]){const f=fixture();f.values.sessionBookmarks.bookmarks[0].replyState=phase?{author:'assistant',phase,revision:1}:null;await f.service.recover();await f.close();f.advance(31000);f.restart();await f.service.recover();await f.service.reconcile();assert.equal(f.jobs().length,0);assert.equal(f.created.length,0);}
});
test('029 lease checkpoint failure cannot create windows and persistent errors remain bounded',async()=>{
 const f=fixture(),fault=faults(f);await f.service.recover();await f.close();f.advance();fault.fail(100);const before=fault.calls;await f.service.tick().catch(()=>{});assert.equal(f.created.length,0);assert(fault.calls-before<=6);assert(f.alarms.has(W.RETRY_ALARM));fault.fail(0);await f.service.retryPersistence();f.restart();await f.service.recover();assert.equal(f.jobs().length,1);assert.equal(f.closed.length,0);
});test('029 browser startup checkpoint failure keeps overdue jobs deferred during retry',async()=>{
 const f=fixture({serviceOptions:{preserveStartupDeadline:true}});await f.service.recover();await f.close();f.advance(360000);f.restart();const fault=faults(f);fault.fail(100);await assert.rejects(f.service.startup());fault.fail(0);await f.service.retryPersistence();assert.equal(f.jobs()[0].dueAt,f.now()+W.INTERVAL);assert.equal(f.created.length,0);
});
test('029 closing one duplicate during storage failure never creates a closed monitor',async()=>{
 const f=fixture(),fault=faults(f);await f.service.recover();await f.open(1,2);fault.fail(2);await assert.rejects(f.close(1));await f.service.retryPersistence();f.restart();await f.service.recover();assert.equal(f.jobs().length,0);assert.equal(f.tabs.has(2),true);assert.equal(f.created.length,0);assert.deepEqual(f.closed,[]);
});
test('029 failed initial recovery checkpoint retries current state without rereading stale storage',async()=>{
 const f=fixture(),fault=faults(f);fault.fail(2);await assert.rejects(f.service.recover());await f.service.retryPersistence();assert.equal(f.values[W.KEY].live.length,1);assert.equal(f.values[W.KEY].persistence.failures,2);await f.close();assert.equal(f.jobs().length,1);
});
test('029 failed post-create checkpoint retains owned page until identity can be persisted',async()=>{
 const f=fixture();await f.service.recover();await f.close();const set=f.browser.storage.local.set;let blocked=true;
 f.browser.storage.local.set=async data=>{if(blocked&&data[W.KEY]&&f.created.length)throw Error('storage unavailable after create');return set(data);};
 f.advance();await f.service.tick().catch(()=>{});assert.equal(f.created.length,1);assert.equal(f.closed.length,0,'keep marked owned page discoverable from durable intent');assert.equal(f.tabs.has(100),true);assert(f.alarms.has(W.RETRY_ALARM));blocked=false;f.restart();await f.service.recover();assert.equal(f.created.length,1);assert.equal(f.closed.length,1);assert.equal(f.values[W.KEY].leases.length,0);assert.equal(f.jobs().length,1);
});
