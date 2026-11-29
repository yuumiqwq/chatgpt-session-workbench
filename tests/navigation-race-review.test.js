'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createNavigator}=require('../navigation.js');
const url='https://chatgpt.com/c/12345678-abcd-4000-8000-123456789abc';
function fixture({beforeGet,afterActivate,exclude}={}){
 const calls=[],tab={id:8,url,windowId:2,active:false};let reads=0;
 const browser={tabs:{
  query:async()=>[structuredClone(tab)],
  get:async()=>{if(++reads===1)beforeGet?.(tab);return structuredClone(tab);},
  update:async(id,values)=>{calls.push(['activate',id]);Object.assign(tab,values);afterActivate?.(tab);return structuredClone(tab);},
  create:async()=>{assert.fail('a stale candidate must not create a duplicate');}
 },windows:{update:async id=>{calls.push(['focus',id]);}}};
 return {calls,tab,browser,open:createNavigator(browser,{exclude})};
}
for(const change of ['url','pendingUrl','ownership'])test('opening refuses a candidate changed after tabs.query: '+change,async()=>{
 let owned=false;
 const f=fixture({beforeGet:tab=>{if(change==='ownership')owned=true;else tab[change]='https://example.com/';},exclude:()=>owned});
 await assert.rejects(f.open(url),/页面已变化/);assert.deepEqual(f.calls,[]);
});
for(const stage of ['beforeGet','afterActivate'])test('opening uses the actual destination after a tab moves: '+stage,async()=>{
 const f=fixture({[stage]:tab=>{tab.windowId=3;}}),opened=await f.open(url);
 assert.equal(opened.windowId,3);assert.equal(opened.active,true);
 assert.deepEqual(f.calls,[['activate',8],['focus',3]]);
});
test('navigation during activation prevents focusing or returning the unrelated page',async()=>{
 const f=fixture({afterActivate:tab=>{tab.pendingUrl='https://example.com/';}});
 await assert.rejects(f.open(url),/页面已变化/);assert.deepEqual(f.calls,[['activate',8]]);
});
test('failed fresh reads propagate without creation and release the click lock',async()=>{
 const f=fixture(),get=f.browser.tabs.get;
 f.browser.tabs.get=async()=>{throw Error('No tab with id: 8.');};
 await assert.rejects(f.open(url),/No tab/);assert.deepEqual(f.calls,[]);
 f.browser.tabs.get=get;assert.equal((await f.open(url)).id,8);
});
test('activation without a tab result rechecks the current destination',async()=>{
 const f=fixture(),update=f.browser.tabs.update;
 f.browser.tabs.update=async(...args)=>{await update(...args);f.tab.windowId=4;};
 assert.equal((await f.open(url)).windowId,4);assert.deepEqual(f.calls,[['activate',8],['focus',4]]);
});
