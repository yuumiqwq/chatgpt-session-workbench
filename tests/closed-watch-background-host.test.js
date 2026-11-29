'use strict';
const test=require('node:test'),assert=require('node:assert/strict');const {fixture}=require('./closed-watch-fixture.cjs'),W=require('../closed-watch.js');
function host(f){f.tabs.delete(0);f.tabs.set(50,{id:50,url:'https://example.com/',windowId:1,active:true,status:'complete'});}
test('automatic recovery uses only an inactive owned tab in an existing normal window',async()=>{
 const f=fixture();host(f);let popups=0,updates=0;f.browser.windows.create=async()=>{popups++;throw Error('popup forbidden');};f.browser.windows.update=async()=>{updates++;throw Error('window mutation forbidden');};
 await f.service.recover();await f.close();f.advance();await f.service.tick();assert.equal(popups,0);assert.equal(updates,0);assert.equal(f.created.length,1);assert.equal(f.created[0].windowId,1);assert.equal(f.created[0].active,false);assert.equal(f.tabs.get(50).active,true);assert.equal(f.probes.length,1);assert.deepEqual(f.closed,[100]);assert.equal(f.values[W.KEY].leases.length,0);
});
for(const unsafe of ['no-window','popup-only','no-selected-host'])test('automatic recovery defers without safe background host: '+unsafe,async()=>{
 const f=fixture();await f.service.recover();await f.close();if(unsafe==='no-window')f.windows.clear();else if(unsafe==='popup-only')f.windows.get(1).type='popup';else f.tabs.delete(0);
 let creates=0;f.browser.windows.create=async()=>{creates++;throw Error('forbidden');};f.advance();await f.service.tick();assert.equal(creates,0);assert.equal(f.created.length,0);assert.equal(f.jobs().length,1);assert.equal(f.jobs()[0].dueAt,f.now()+W.INTERVAL);
});
for(const race of ['activated','moved','selection-changed'])test('background host race preserves user takeover: '+race,async()=>{
 const f=fixture();host(f);await f.service.recover();await f.close();const create=f.browser.tabs.create;f.browser.tabs.create=async o=>{const t=await create(o);if(race==='activated'){f.tabs.get(t.id).active=true;void f.service.tabActivated(t.id);}else if(race==='moved'){f.tabs.get(t.id).windowId=2;void f.service.adopt(t.id,'tab-moved');}else{f.tabs.get(50).active=false;f.tabs.set(51,{id:51,windowId:1,active:true,url:'https://example.org/'});}return t;};
 f.advance();await f.service.tick();assert.equal(f.probes.length,0);assert.ok(f.created.every(t=>t.url.startsWith('about:blank')));assert.ok(f.tabs.has(50));if(race!=='selection-changed')assert.ok(f.tabs.has(100));
});
