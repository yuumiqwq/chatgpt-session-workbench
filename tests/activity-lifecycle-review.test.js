'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const M=require('../model.js'),{contentFixture,chat,uuid}=require('./chatgpt-fixture.cjs');
const settle=async(f,n=25)=>{for(let i=0;i<n;i++)await f.advance(100);};
const mid=n=>'work-'+uuid(n)+'-assistant';
async function setup(bound=false){
 const state=M.addBookmark(M.emptyState(),{url:chat(1),title:'Lifecycle review'});
 state.bookmarks[0].replyState={author:'assistant',phase:'complete',revision:18,observedAt:100,messageId:mid(1),userMessageId:'work-'+uuid(1)+'-user'};
 let tail,composer,stop;
 const f=await contentFixture({initial:{sessionBookmarks:state},beforeStart(g){
  g.work(1,{controls:false});tail=bound?g.work(2,{phase:'in_progress',controls:false}):null;composer=g.composer('');
  stop=g.node('button',{'aria-label':'停止'},'',composer.form);
  g.context.chrome.tabs.get=async()=>({id:1,url:chat(1),active:true,windowId:1});g.context.chrome.windows={get:async()=>({focused:true})};
 }});await settle(f);const panel=await f.mountPanel();
 return {f,panel,tail,composer,stop};
}
async function completed(){
 const s=await setup(true);s.stop.remove();s.tail.turn.setAttribute('data-talvt-turn-state','complete');await s.f.mutate();await settle(s.f);
 assert.equal(s.f.bookmark(1).activity.phase,'complete');return s;
}
for(const lifecycle of ['freeze','pagehide'])for(const virtualized of [false,true])test('unbound execution can bind new output after '+lifecycle+', virtualized='+virtualized,async()=>{
 const {f,composer,stop,panel}=await setup();assert.equal(f.bookmark(1).activity.messageId,undefined);
 if(lifecycle==='freeze')await f.dispatch('freeze',f.document);else await f.emitWindow('pagehide');
 if(lifecycle==='freeze')await f.dispatch('resume',f.document);else await f.emitWindow('pageshow');
 await settle(f);if(virtualized)f.document.querySelector('[data-turn-key="'+uuid(1)+'"]').remove();
 const next=f.work(2,{phase:'in_progress',controls:false});await f.mutate();await settle(f);
 assert.equal(f.bookmark(1).activity.messageId,mid(2),JSON.stringify(f.calls.filter(c=>c.action==='activity-observe').at(-1)));
 stop.remove();next.turn.setAttribute('data-talvt-turn-state','complete');await f.mutate();await settle(f);
 assert.equal(f.bookmark(1).activity.phase,'complete');assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');
});
for(const lifecycle of ['current','freeze','pagehide'])test('a completed execution starts a permission-only cycle without Stop: '+lifecycle,async()=>{
 const {f,tail,composer,panel}=await completed(),previous=f.bookmark(1).activity.instance;
 if(lifecycle==='freeze'){await f.dispatch('freeze',f.document);await f.dispatch('resume',f.document);await settle(f);}
 if(lifecycle==='pagehide'){await f.emitWindow('pagehide');await f.emitWindow('pageshow');await settle(f);}
 tail.turn.id='permission-owner';composer.form.setAttribute('aria-controls','permission-owner');tail.turn.setAttribute('data-talvt-turn-state','pending');
 const card=f.node('section',{},'',tail.content);f.node('button',{},'Allow once',card);f.node('button',{},'Deny',card);
 await f.mutate();await settle(f);
 assert.equal(f.bookmark(1).activity.phase,'awaiting_permission');assert.notEqual(f.bookmark(1).activity.instance,previous);
 assert.equal(panel.querySelector('.reply-marker')?.textContent,'?');
 const permission=structuredClone(f.bookmark(1).activity);
 card.remove();tail.turn.setAttribute('data-talvt-turn-state','complete');await f.mutate();await settle(f);
 assert.equal(f.bookmark(1).activity.phase,'complete');assert.equal(f.bookmark(1).activity.instance,permission.instance);
 assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');
});
test('a completed execution does not keep red when a new Stop appears after resume',async()=>{
 const {f,composer,panel}=await completed(),previous=f.bookmark(1).activity.instance;
 await f.dispatch('freeze',f.document);await f.dispatch('resume',f.document);await settle(f);
 f.node('button',{'aria-label':'停止'},'',composer.form);await f.mutate();await settle(f);
 assert.equal(f.bookmark(1).activity.phase,'running');assert.notEqual(f.bookmark(1).activity.instance,previous);
 assert.equal(panel.querySelector('.reply-marker'),null);
});

for(const mode of ['historical-card','card-removed-during-validation','focus-lost-during-validation'])test('permission restart preserves current-control requirements: '+mode,async()=>{
 const {f,tail,composer}=await completed();tail.turn.id='permission-owner';composer.form.setAttribute('aria-controls','permission-owner');
 if(mode!=='historical-card')tail.turn.setAttribute('data-talvt-turn-state','pending');
 const card=f.node('section',{},'',tail.content);f.node('button',{},'Allow once',card);f.node('button',{},'Deny',card);
 const send=f.chrome.tabs.sendMessage;let intervened=false;
 f.chrome.tabs.sendMessage=async(n,message)=>{
  if(message.action==='health'&&message.verifyActivity&&!intervened){intervened=true;
   if(mode==='card-removed-during-validation')card.remove();
   if(mode==='focus-lost-during-validation')f.chrome.windows.get=async()=>({focused:false});
  }return send(n,message);
 };
 await f.mutate();await settle(f);
 assert.equal(f.bookmark(1).activity.phase,mode==='focus-lost-during-validation'?'awaiting_permission':'complete');
 if(mode!=='historical-card')assert.equal(intervened,true);
});
