'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),M=require('../model.js');
const {contentFixture}=require('./chatgpt-fixture.cjs');
const cases=[
 {id:'08880000-c0de-4000-8000-000000000005',old:'957e5d6e-3f78-4206-b146-a10ee5d8ec74',turn:'5fe98a75-3222-4b3e-9929-292bf1917d9b',phase:'in_progress'},
 {id:'08880000-c0de-4000-8000-000000000006',old:'1e7353c9-b58d-46ff-87af-e7f5b5cc9261',turn:'95750ec2-69f5-469b-a848-9daef0fdcd11',phase:'complete'}
];
for(const c of cases)test('incident reconstruction preserves r12 and keeps an open conflict in its original page: '+c.id,async()=>{
 const url='https://chatgpt.com/c/'+c.id,s=M.addBookmark(M.emptyState(),{url,title:'Incident reconstruction'});
 s.bookmarks[0].replyState={author:'assistant',phase:'complete',revision:12,observedAt:1793171131642,messageId:'work-'+c.old+'-assistant',userMessageId:'work-'+c.old+'-user'};
 const f=await contentFixture({route:url,startedAt:1793293684066,initial:{sessionBookmarks:s},beforeStart(g){const t=g.work(1,{phase:c.phase});t.outer.setAttribute('data-turn-key',c.turn);t.heading.remove();g.node('button',{'data-testid':'stop-button'},'Stop');}});
 f.chrome.runtime.getManifest=()=>({version:require('../manifest.json').version});
 f.chrome.windows={async get(){return {id:1,focused:true,type:'normal',state:'normal'}}};
 for(let i=0;i<8;i++)await f.advance(100);
 const panel=await f.mountPanel();for(let i=0;i<40;i++)await f.advance(100);
 await require('node:vm').runInContext('receivers.scan()',f.context);await f.advance(100);
 assert.equal(f.values.sessionBookmarks.bookmarks[0].replyState.revision,12);
 assert.equal(panel.querySelector('.reply-marker')?.textContent,'!');
 assert.equal(panel.querySelector('.receiver-unavailable'),null);
 const job=f.values.sessionBookmarksClosedWatch?.jobs.find(j=>j.id===s.bookmarks[0].id);
 assert.equal(job,undefined,'an open-page conflict does not authorize a new automatic tab');
});
