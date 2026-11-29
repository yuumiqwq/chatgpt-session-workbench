'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const conversation='08880000-c0de-4000-8000-000000000007',id='chatgpt:'+conversation,url='https://chatgpt.com/c/'+conversation;
const turns=['74b58e6e-8676-409c-95f1-f8a1cc34bf49','786bea7e-9fad-4795-bff0-0c1e6e4c1770','f10b2a2a-1fc1-4065-897e-c2ef24cb3ee0','be8dd22b-1a3e-4884-a55d-0268e1165669'];
const saved={author:'assistant',phase:'complete',messageId:'work-9f08494d-f1ea-4270-ba88-0ae6ff677e0a-assistant',userMessageId:null,revision:4,observedAt:1793173353455};
function serve(req,res){
 if(!req.url.startsWith('/c/'+conversation))return false;
 res.writeHead(200,{'content-type':'text/html;charset=utf-8','cache-control':'no-store'});
 res.end(`<!doctype html><meta charset="utf-8"><main>${turns.map((t,n)=>`<div data-turn-key="${t}"><div data-talvt-turn-state="${n===3?'in_progress':'complete'}"><section><h4>你说：</h4><div class="group/user-message"><div data-content-search-unit-key="fallback-turn-${n}:0:user">Synthetic question ${n}</div></div></section><section><span hidden data-chatgpt-agent-turn-start></span><div>Synthetic answer ${n}</div></section></div></div>`).join('')}</main><form><div><div data-composer-markdown contenteditable="true" role="textbox"></div></div><div><button type="button" aria-label="停止"></button></div></form>`);return true;
}
async function run({send,runtime,until,worker,origin,output,version}){
 assert.equal(process.env.WORKBENCH_REAL_THROTTLE,'1');const raw=worker;worker=s=>raw(`(async()=>{${s}})()`);
 await worker(`globalThis.stopTrace={reload:[],update:[],windows:[]};for(const k of ['reload','update']){const fn=chrome.tabs[k].bind(chrome.tabs);chrome.tabs[k]=(...a)=>{stopTrace[k].push(a);return fn(...a);};}const create=chrome.windows.create.bind(chrome.windows);chrome.windows.create=(...a)=>{stopTrace.windows.push(a);return create(...a);};
 const s=BookmarkModel.addBookmark(BookmarkModel.createCategory(BookmarkModel.emptyState(),{id:'family',name:'Family'}),{url:'${url}',title:'r4 composer',categoryId:'family'});s.bookmarks[0].replyState=${JSON.stringify(saved)};await chrome.storage.local.set({sessionBookmarks:s,sessionBookmarksSelectedCategory:'all',sessionBookmarksOnboarding:{version:1,status:'existing',step:0,hint:'off'}});await chrome.tabs.create({url:'${origin}/panel.html',active:false});`);
 const panelTarget=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url===origin+'/panel.html'),Boolean,'panel');
 const panel=runtime((await send('Target.attachToTarget',{targetId:panelTarget.targetId,flatten:true})).sessionId);
 const tab=await worker(`return await chrome.tabs.create({url:'${url}',active:true});`);
 const target=await until(async()=>(await send('Target.getTargets')).targetInfos.find(t=>t.url===url),Boolean,'source');
 const page=runtime((await send('Target.attachToTarget',{targetId:target.targetId,flatten:true})).sessionId);
 const read=()=>worker(`return (await repository.dispatch('load')).state.bookmarks.find(b=>b.id==='${id}');`);
 const view=()=>panel(`(()=>{const r=document.querySelector('[data-bookmark-id="${id}"]');return{marker:r?.querySelector('.reply-marker')?.textContent||null,count:document.querySelector('.reply-count')?.textContent||null}})()`);
 const checks=[],stages=[];
 async function stage(phase,marker){const b=await until(read,b=>b?.activity?.phase===phase,phase);assert.deepEqual(b.replyState,saved);const v=await until(view,v=>v.marker===marker,'marker '+phase);assert.equal(v.count,marker==='!'?'1':null);stages.push({phase,activity:b.activity,view:v});return b;}
 const first=await stage('running',null);const timeOrigin=await page('performance.timeOrigin');
 const facts=await worker(`return await chrome.tabs.sendMessage(${tab.id},{channel:'session-bookmarks-diagnostics',action:'read'});`);
 assert.equal(facts.evidence.messages,8);assert.equal(facts.evidence.composer.running,true);checks.push('exact r4 / null user / eight nodes: label-only form Stop clears marker and category count on initial load without submit');
 await page(`const turn=document.querySelectorAll('[data-talvt-turn-state]')[3];turn.insertAdjacentHTML('beforeend','<section id="permission"><button>Allow</button><button>Deny</button></section>');`);
 await stage('awaiting_permission','?');checks.push('permission outranks the simultaneous Stop');
 await page(`document.querySelector('#permission').remove()`);await stage('running',null);checks.push('permission disappears in witnessed execution: green clears');
 await page(`document.querySelector('form button').remove();document.querySelectorAll('[data-talvt-turn-state]')[3].setAttribute('data-talvt-turn-state','pending')`);
 await stage('unresolved',null);checks.push('Stop disappearing alone never resurrects old complete red');
 await page(`document.querySelectorAll('[data-talvt-turn-state]')[3].setAttribute('data-talvt-turn-state','complete')`);
 const done=await stage('complete','!');assert.equal(done.activity.instance,first.activity.instance);checks.push('same current Work finishes: red and category count return while saved r4 history remains');
 await page(`document.querySelector('form').insertAdjacentHTML('beforeend','<button type="button" aria-label="停止"></button>');document.querySelectorAll('[data-talvt-turn-state]')[3].setAttribute('data-talvt-turn-state','in_progress')`);
 const next=await stage('running',null);assert.notEqual(next.activity.instance,first.activity.instance);checks.push('next execution clears the newly completed red');
 assert.equal(await page('performance.timeOrigin'),timeOrigin);
 const trace=await worker('return stopTrace;');assert.deepEqual(trace.reload,[]);assert.deepEqual(trace.windows,[]);
 for(const update of trace.update)assert.deepEqual(update,[tab.id,{autoDiscardable:false}]);
 const report={passed:true,version,checks,stages,realThrottle:true,source:'local synthetic DOM matching read-only live-controls.json: aria-label Stop in same native composer form; no authenticated page writes',sourceTab:tab.id};
 await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({passed:true,checks}));return report;
}
module.exports={serve,run};
