'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const M=require('../model.js');
const {contentFixture,chat,uuid}=require('./chatgpt-fixture.cjs');
const url=chat(1),uid=n=>'work-'+uuid(n)+'-user';
async function setup({indexed=false,hidden=false,instant=false,bound=false,phase='in_progress',fault}={}){
  const state=M.addBookmark(M.emptyState(),{url,title:'Supplemental permission'});
  let turn,composer,transcript;const responses=[];
  const f=await contentFixture({route:url,startedAt:100000,initial:{sessionBookmarks:state},beforeStart(g){
    g.document.readyState='complete';
    const shell=g.node('div',{'data-app-shell-active-page':'true'}),main=g.node('main',{'data-app-shell-main-surface':'browser'},'',shell);
    const viewport=g.node('div',{'data-thread-frame-scrollbar':''},'',main);Object.assign(viewport,{clientHeight:400,scrollHeight:1000,scrollTop:600});
    transcript=g.node('div',{'data-chatgpt-conversation-selection-target':uuid(1)},'',viewport);g.node('div',{'data-thread-scroll-footer':''},'',viewport);
    turn=g.work(1,{controls:false,indexed});transcript.append(turn.outer);
    const owner=g.node('div',{'data-map-composer-conversation':uuid(1)},'',main);composer=g.composer('');owner.append(composer.form);
    const c=g.context.chrome;c.tabs.get=async()=>({id:1,windowId:1,url,active:true});c.windows={get:async()=>({focused:true})};
    const send=c.runtime.sendMessage;c.runtime.sendMessage=async message=>{const result=await send(message);if(message.action==='activity-observe')responses.push({observation:message.observation,result});return result;};
  }});
  await f.elapse(1600);assert.equal(M.markerState(f.bookmark(1)).marker,'red');
  composer.input.textContent='Supplement';await f.dispatch('click',composer.send);composer.input.textContent='';
  let next=f.work(2,{text:'Supplement',assistant:false,controls:false});transcript.append(next.outer);
  const stop=f.node('button',{'aria-label':'停止'},'',composer.form);await f.mutate();await f.elapse(1500);
  assert.equal(f.bookmark(1).replyState.userMessageId,uid(2));assert.equal(f.bookmark(1).activity?.phase,'running');
  if(bound){next.outer.remove();next=f.work(2,{text:'Supplement',phase:'in_progress',controls:false});transcript.append(next.outer);await f.mutate();await f.elapse(1500);}
  const beforePermission=structuredClone(f.values);
  if(hidden){f.document.hidden=true;f.document.visibilityState='hidden';f.chrome.tabs.get=async()=>({id:1,windowId:1,url,active:false});}
  next.outer.remove();turn.turn.setAttribute('data-talvt-turn-state',phase);
  if(!instant){await f.mutate();await f.elapse(1500);}stop.remove();
  const card=f.node('section',{},'',turn.content);f.node('button',{},'Allow once',card);f.node('button',{},'Deny',card);
  if(fault==='disabled')for(const button of card.querySelectorAll('button'))button.disabled=true;
  if(fault==='hidden')card.hidden=true;
  if(fault==='history')turn.turn.setAttribute('data-talvt-turn-state','complete');
  if(fault==='scrolled')transcript.parentElement.scrollTop=0;
  if(fault==='later-user')transcript.append(f.work(3,{assistant:false}).outer);
  if(fault==='reference')composer.form.setAttribute('aria-controls','unrelated');
  if(fault==='foreign')composer.form.parentElement.setAttribute('data-map-composer-conversation',uuid(99));
  if(fault==='during-write'){
    const set=f.chrome.storage.local.set;f.chrome.storage.local.set=async value=>{await set(value);if(value.sessionBookmarks?.bookmarks[0].activity?.phase==='awaiting_permission')card.remove();};
  }
  await f.mutate();await f.elapse(1800);
  return {f,card,turn,composer,transcript,responses,beforePermission};
}
for(const indexed of [false,true])for(const hidden of [false,true])for(const instant of [false,true])for(const bound of [false,true])
test(`supplemental permission: indexed=${indexed} hidden=${hidden} immediate=${instant} bound=${bound}`,async()=>{
  const {f,responses,beforePermission}=await setup({indexed,hidden,instant,bound}),panel=await f.mountPanel();
  assert.equal(panel.querySelector('.permission-marker')?.textContent,'?',JSON.stringify({bookmark:f.bookmark(1),responses:responses.slice(-2)}));
  assert.deepEqual(f.bookmark(1).replyState,beforePermission.sessionBookmarks.bookmarks[0].replyState);
  assert.equal(f.bookmark(1).activity.permissionMessageId,'work-'+uuid(1)+'-assistant');
  assert.equal((await f.chrome.tabs.sendMessage(1,{channel:'session-bookmarks-refresh',action:'health'})).currentValid,true);
});
for(const phase of ['pending','in_progress'])for(const fault of ['disabled','hidden','history','scrolled','later-user','reference','foreign','during-write'])
test('supplemental permission excludes '+phase+'/'+fault,async()=>{
  const {f}=await setup({phase,fault,instant:true}),panel=await f.mountPanel();
  assert.equal(panel.querySelector('.permission-marker'),null);
  assert.notEqual(f.bookmark(1).activity?.phase,'awaiting_permission');
});
test('request resolution and a second request preserve identity, then verified supplemental completion becomes red',async()=>{
  const {f,card,turn}=await setup({indexed:true}),panel=await f.mountPanel();
  const first=f.bookmark(1).activity.permissionToken;assert.equal(panel.querySelector('.permission-marker')?.textContent,'?');
  card.remove();await f.mutate();await f.elapse(1200);assert.equal(panel.querySelector('.reply-marker'),null);
  const next=f.node('section',{},'',turn.content);f.node('button',{},'Allow once',next);f.node('button',{},'Deny',next);
  await f.mutate();await f.elapse(1200);assert.equal(panel.querySelector('.permission-marker')?.textContent,'?');
  assert.notEqual(f.bookmark(1).activity.permissionToken,first);
  next.remove();turn.turn.setAttribute('data-talvt-turn-state','complete');
  const view={route:M.normalizeURL(url).id,latestPage:true,current:uuid(1001),sequence:1,requestedAt:f.now(),messages:[
    {id:uuid(1),role:'user',exchange:uuid(90)},
    {id:uuid(2),role:'user',exchange:uuid(90),parent:uuid(1)},
    {id:uuid(1001),role:'assistant',exchange:uuid(90),parent:uuid(2),complete:true,publicAnswer:true}]};
  f.chrome.scripting.executeScript=async args=>[{frameId:0,documentId:'browser-document',result:args.world==='MAIN'?(args.args?.[2]?{view,requested:true}:view):url}];
  await f.mutate();await f.elapse(3000);
  assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');assert.equal(f.bookmark(1).activity,undefined);
  assert.equal(f.bookmark(1).replyState.userMessageId,uid(2));assert.equal(f.bookmark(1).replyState.messageId,uuid(1001));
});

async function reopen({mode='reloaded',hidden=true,fault}={}){
  let currentTurn,currentCard;
  const {beforePermission}=await setup(),state=beforePermission.sessionBookmarks;
  if(mode==='closed')state.bookmarks[0].activity.source.tabId=2;
  if(mode==='missing-activity')delete state.bookmarks[0].activity;
  const view={route:M.normalizeURL(url).id,latestPage:true,current:uuid(1001),sequence:1,requestedAt:200000,messages:[
    {id:uuid(1),role:'user',exchange:uuid(90)},
    {id:uuid(2),role:'user',exchange:uuid(90),parent:uuid(1)},
    {id:uuid(1001),role:'assistant',exchange:uuid(90),parent:uuid(2),complete:false}]};
  if(fault==='stale')view.requestedAt=199999;
  if(fault==='foreign')view.route=M.normalizeURL(chat(2)).id;
  if(fault==='other-exchange')view.messages[1].exchange=uuid(91);
  if(fault==='later-user')view.messages.splice(2,0,{id:uuid(3),role:'user',exchange:uuid(90)});
  const f=await contentFixture({route:url,startedAt:200000,initial:beforePermission,beforeStart(g){
    g.document.readyState='complete';g.document.hidden=hidden;g.document.visibilityState=hidden?'hidden':'visible';
    const shell=g.node('div',{'data-app-shell-active-page':'true'}),main=g.node('main',{'data-app-shell-main-surface':'browser'},'',shell);
    const viewport=g.node('div',{'data-thread-frame-scrollbar':''},'',main);Object.assign(viewport,{clientHeight:400,scrollHeight:1000,scrollTop:600});
    const transcript=g.node('div',{'data-chatgpt-conversation-selection-target':uuid(1)},'',viewport);g.node('div',{'data-thread-scroll-footer':''},'',viewport);
    const turn=g.work(1,{phase:'pending',controls:false,indexed:true});transcript.append(turn.outer);currentTurn=turn;
    const card=g.node('section',{},'',turn.content);g.node('button',{},'Allow once',card);g.node('button',{},'Deny',card);currentCard=card;
    const owner=g.node('div',{'data-map-composer-conversation':uuid(1)},'',main);owner.append(g.composer('').form);
    const c=g.context.chrome;c.tabs.get=async()=>({id:1,windowId:1,url,active:!hidden});c.windows={get:async()=>({focused:!hidden})};
    c.tabs.query=async()=>[{id:1,windowId:1,url,active:!hidden},...(fault==='peer'?[{id:2,windowId:1,url,active:true}]:[])];
    c.scripting.executeScript=async args=>[{frameId:0,documentId:'browser-document',result:args.world==='MAIN'?(fault==='no-history'?null:args.args?.[2]?{view,requested:true}:view):url}];
    if(fault==='during-write'){
      const set=c.storage.local.set;c.storage.local.set=async value=>{await set(value);if(value.sessionBookmarks?.bookmarks[0].activity?.phase==='awaiting_permission')view.sequence++;};
    }
  }});
  await f.elapse(1600);return Object.assign(f,{permissionScenario:{turn:currentTurn,card:currentCard,view}});
}
for(const mode of ['reloaded','closed','missing-activity'])for(const hidden of [false,true])
test('fresh history associates a supplemental permission after '+mode+', hidden='+hidden,async()=>{
  const f=await reopen({mode,hidden}),panel=await f.mountPanel();
  assert.equal(panel.querySelector('.permission-marker')?.textContent,'?');
  assert.equal(f.bookmark(1).replyState.userMessageId,uid(2));
  const {turn,card,view}=f.permissionScenario;
  card.remove();await f.mutate();await f.elapse(1200);
  assert.equal(panel.querySelector('.permission-marker'),null);
  assert.equal(panel.querySelector('.reply-marker'),null);
  turn.turn.setAttribute('data-talvt-turn-state','complete');
  Object.assign(view.messages.at(-1),{complete:true,publicAnswer:true});
  view.sequence++;view.requestedAt=f.now();
  await f.mutate();await f.elapse(3000);
  assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');
  assert.equal(f.bookmark(1).activity,undefined);
  assert.equal(f.bookmark(1).replyState.userMessageId,uid(2));
  assert.equal(f.bookmark(1).replyState.messageId,uuid(1001));
});
for(const fault of ['stale','foreign','other-exchange','later-user','no-history','peer','during-write'])
test('a fresh collector does not adopt an unverified supplemental request: '+fault,async()=>{
  const f=await reopen({mode:'closed',fault}),panel=await f.mountPanel();
  assert.equal(panel.querySelector('.permission-marker'),null);assert.notEqual(f.bookmark(1).activity?.phase,'awaiting_permission');
});
for(const fault of ['stale','foreign','other-exchange','later-user','incomplete','during-write'])
test('adopting a permission does not authorize an unverified final: '+fault,async()=>{
  const f=await reopen(),panel=await f.mountPanel();
  assert.equal(panel.querySelector('.permission-marker')?.textContent,'?');
  const {turn,card,view}=f.permissionScenario;
  card.remove();await f.mutate();await f.elapse(1200);
  turn.turn.setAttribute('data-talvt-turn-state','complete');
  Object.assign(view.messages.at(-1),{complete:true,publicAnswer:true});
  view.sequence++;view.requestedAt=f.now();
  if(fault==='stale')view.requestedAt=199999;
  if(fault==='foreign')view.route=M.normalizeURL(chat(2)).id;
  if(fault==='other-exchange')view.messages[1].exchange=uuid(91);
  if(fault==='later-user')view.messages.splice(2,0,{id:uuid(3),role:'user',exchange:uuid(90)});
  if(fault==='incomplete')view.messages.at(-1).complete=false;
  if(fault==='during-write'){
    const set=f.chrome.storage.local.set;
    f.chrome.storage.local.set=async value=>{await set(value);if(value.sessionBookmarks?.bookmarks[0].replyState?.messageId===uuid(1001))view.sequence++;};
  }
  await f.mutate();await f.elapse(3000);
  assert.equal(panel.querySelector('.reply-marker'),null);
  assert.equal(f.bookmark(1).replyState.messageId,uid(2));
});
