'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {fixture}=require('./closed-watch-fixture.cjs');
for(const takeover of [false,true])test('real monitor ownership survives fragment removal; takeover='+takeover,async()=>{
 const f=fixture(),stages=[];await f.service.recover();await f.close();f.advance();
 const create=f.browser.tabs.create,update=f.browser.tabs.update,send=f.browser.tabs.sendMessage;
 f.browser.tabs.create=async options=>{const tab=await create(options);stages.push(['blank',f.service.ownsInactive(tab)]);return tab;};
 f.browser.tabs.update=async(id,data)=>{await update(id,data);f.tabs.get(id).url=data.url.split('#')[0];const tab=await f.browser.tabs.get(id);stages.push(['navigated',f.service.ownsInactive(tab)]);return tab;};
 let seen=false;
 f.browser.tabs.sendMessage=async(id,m)=>{
  if(!seen){seen=true;if(takeover){f.tabs.get(id).active=true;await f.service.adopt(id);stages.push(['taken',f.service.ownsInactive(await f.browser.tabs.get(id))]);}}
  return send(id,m);
 };
 await f.service.tick();assert.deepEqual(stages.slice(0,2),[['blank',false],['navigated',true]]);
 if(takeover){assert.deepEqual(stages[2],['taken',false]);assert.equal(f.closed.length,0);assert.ok(f.tabs.has(f.created[0].id));}
 else assert.equal(f.closed.length,1);
});
