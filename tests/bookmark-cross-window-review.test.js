'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const M=require('../model.js'),{contentFixture,chat,uuid}=require('./chatgpt-fixture.cjs'),{event}=require('./dom-fixture.cjs');
const settle=async(f,n=25)=>{for(let i=0;i<n;i++)await f.advance(100);};
async function setup(mode){
 const url=chat(1),state=M.addBookmark(M.emptyState(),{url,title:'Cross-window recovery'});
 state.bookmarks[0].replyState={author:'assistant',phase:'generating',messageId:'work-'+uuid(80)+'-assistant',userMessageId:'work-'+uuid(80)+'-user',revision:7,observedAt:100};
 const f=await contentFixture({route:url,initial:{sessionBookmarks:state},beforeStart(g){g.work(95,{controls:false});g.composer('');}});
 f.document.hidden=false;f.document.visibilityState='visible';f.document.readyState='complete';
 let focused=1,active=false,windowId=2;const actions=[];
 const tab=()=>({id:1,url,windowId,active,status:'complete'});
 f.chrome.tabs.get=async()=>tab();f.chrome.tabs.query=async q=>(!q?.active||active)&&(!q?.windowId||q.windowId===windowId)?[tab()]:[];
 f.chrome.tabs.update=async(id,values)=>{actions.push(['activate',id]);active=values.active;return tab();};
 f.chrome.tabs.create=async()=>{throw Error('must reuse the existing tab');};
 f.chrome.tabs.onActivated=event();f.chrome.tabs.onDetached=event();
 f.chrome.windows={getCurrent:async()=>({id:1}),get:async id=>({id,focused:focused===id,type:'normal',incognito:false}),
  update:async id=>{actions.push(['focus',id]);focused=id;return {id,focused:true};},onFocusChanged:event()};
 const panel=await f.mountPanel();await settle(f);const send=f.chrome.tabs.sendMessage;let prepared=false;
 f.chrome.tabs.sendMessage=async(n,m)=>{const r=await send(n,m);
  if(m.action==='selection-prepare'&&!prepared){prepared=true;
   if(mode==='focus-away'){focused=1;await f.chrome.windows.onFocusChanged.emit(1);}
   if(mode==='move-tab'){windowId=3;await f.chrome.tabs.onDetached.emit(1,{oldWindowId:2});}
   if(mode==='activate-other'){active=false;await f.chrome.tabs.onActivated.emit({windowId:2,tabId:99});}
  }return r;
 };
 return {f,panel,actions,prepared:()=>prepared};
}
for(const mode of ['complete','focus-away','move-tab','activate-other'])test('bookmark recovery uses the opened tab window: '+mode,async()=>{
 const {f,panel,actions,prepared}=await setup(mode);
 const done=panel.querySelector('.bookmark-link').click();await settle(f,340);await done;await settle(f);
 assert.equal(prepared(),true,'selection must reach the destination document');
 const b=f.values.sessionBookmarks.bookmarks[0];
 assert.equal(b.replyState.revision,mode==='complete'?8:7);
 if(mode==='complete')assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');
 else assert.equal(f.values.sessionBookmarksSelections?.length||0,0);
 assert.deepEqual(actions,[['activate',1],['focus',2]]);
});
