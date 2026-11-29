'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const D=require('../dots.js'),P=require('../preferences.js'),{dom,event,flush}=require('./dom-fixture.cjs');
const version=require('../manifest.json').version;
function fixture(){
 const values={[P.MANUAL_PRO_KEY]:true},tab={id:1,windowId:8,active:true,status:'complete',url:'https://chatgpt.com/dots/home'},injected=[];
 let alive=false;
 const browser={runtime:{getManifest:()=>({version})},storage:{local:{get:async()=>structuredClone(values),set:async v=>Object.assign(values,structuredClone(v))}},
  tabs:{get:async()=>({...tab}),query:async()=>[{...tab}],sendMessage:async()=>{if(!alive)throw Error('Receiving end does not exist');return {version,url:tab.url,reading:{unread:1,navCount:1,matchingNavCount:1,matchingButtonCount:1,nativeButtonCount:1,candidates:[]}};}},
  scripting:{executeScript:async options=>{if(options.files){injected.push(options);alive=true;return [];}return [{frameId:0,documentId:'browser-document',result:tab.url}];}}};
 return {values,tab,browser,injected,service:D.createService({browser})};
}
test('reload recovery restores a missing Dots collector in its exact existing document without opening or reloading pages',async()=>{
 const f=fixture();const results=await f.service.recoverCollectors();assert.equal(results[0].status,'recovered');
 assert.deepEqual(f.injected,[{target:{tabId:1,documentIds:['browser-document']},files:['dots-unread.js']}]);
 assert.equal(f.values.sessionBookmarksDotsDiagnostics[0].reading.unread,1);
 assert.equal((await f.service.repairCollector(1)).status,'available');assert.equal(f.injected.length,1);
});
for(const mode of ['disabled','discarded','frozen','loading','settings','pending','navigation'])test('Dots collector recovery skips '+mode,async()=>{
 const f=fixture();
 if(mode==='disabled')f.values[P.MANUAL_PRO_KEY]=false;
 if(['discarded','frozen'].includes(mode))f.tab[mode]=true;
 if(mode==='loading')f.tab.status='loading';
 if(mode==='settings')f.tab.url='https://chatgpt.com/#settings/account';
 if(mode==='pending')f.tab.pendingUrl='https://chatgpt.com/';
 if(mode==='navigation')f.browser.scripting.executeScript=async()=>{f.tab.url='https://example.com/';return [{frameId:0,documentId:'old-document',result:'https://chatgpt.com/dots/home'}];};
 await f.service.repairCollector(1);assert.equal(f.injected.length,0);
});
test('Dots re-injection owns one observer connection and one authenticated receiver, then publishes a native count',async()=>{
 const {document}=dom(),listeners=new Set(),changes=event(),sent=[],timers=new Map();let counter=0;
 const make=(tag,attrs={},text='',parent=document.body)=>{const n=document.createElement(tag);for(const [k,v]of Object.entries(attrs))n.setAttribute(k,v);n.textContent=text;parent.append(n);return n;};
 const nav=make('nav',{'aria-label':'首页'}),header=make('div',{},'',nav),list=make('div',{class:'group/nav-list'},'',header);
 const button=make('button',{'data-sidebar-destination':'builtin:orbit','data-sidebar-cycle-item':''},'',list);
 make('span',{class:'text-fade-truncate'},'PRIVATE NAME',button);make('span',{},'未读消息：1 条',button);
 const chrome={runtime:{id:'fixture',getManifest:()=>({version}),getURL:file=>'chrome-extension://fixture/'+file,
  onMessage:{addListener:fn=>listeners.add(fn),removeListener:fn=>listeners.delete(fn)},sendMessage:async m=>{sent.push(m);return {accepted:true};}},
  storage:{onChanged:changes,local:{get:async()=>({[P.MANUAL_PRO_KEY]:true})}}};
 const context=vm.createContext({chrome,document,location:{href:'https://chatgpt.com/dots/home'},window:{addEventListener(){},removeEventListener(){}},
  getComputedStyle:n=>({visibility:'visible',display:'block',...n.style}),setTimeout:fn=>{timers.set(++counter,fn);return counter;},clearTimeout:id=>timers.delete(id)});
 const source=fs.readFileSync(path.join(__dirname,'../dots-unread.js'),'utf8');
 vm.runInContext(source,context);await flush();vm.runInContext(source,context);await flush();
 assert.equal(listeners.size,1);assert.equal(timers.size,1);
 for(const fn of timers.values())fn();await flush();assert.equal(sent.length,1);assert.equal(sent[0].unread,1);
 let reply;const listener=[...listeners][0],message={channel:D.UNREAD_CHANNEL,action:'version'};
 listener(message,{id:'fixture',url:'chrome-extension://fixture/panel.html'},r=>reply=r);assert.equal(reply,undefined);
 listener(message,{id:'fixture',url:'chrome-extension://fixture/background.js'},r=>reply=r);
 assert.equal(reply.version,version);assert.equal(reply.reading.unread,1);assert.equal(JSON.stringify(reply).includes('PRIVATE'),false);
 context.__workbenchDotsReceiver.stop();assert.equal(listeners.size,0);
});
