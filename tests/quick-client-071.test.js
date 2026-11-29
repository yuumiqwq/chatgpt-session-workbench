'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
const Q=require('../quick-button.js');
const url='https://chatgpt.com/c/12345678-abcd-4000-8000-123456789abc';
test('071 quick client only reports a save after explicit storage acknowledgement',async()=>{
 const messages=[];let saved=false;
 const send=Q.createClient({id:'extension',async sendMessage(m){messages.push(m);if(m.action==='quick-add')saved=true;return{ok:true,bookmarked:saved};}});
 assert.equal(await send('quick-check',url),false);assert.equal(await send('quick-add',url),true);assert.equal(await send('quick-check',url),true);
 assert.deepEqual(Object.keys(messages[0]).sort(),['action','channel','url']);
 const unconfirmed=Q.createClient({id:'extension',async sendMessage(){return{ok:true,bookmarked:false};}});
 await assert.rejects(unconfirmed('quick-add',url),e=>e.code==='SAVE_NOT_CONFIRMED');
});
test('071 lost response receives one idempotent retry and can recover its saved state',async()=>{
 let sends=0,saves=0,saved=false;const delays=[];
 const send=Q.createClient({id:'extension',async sendMessage(){sends++;if(!saved){saved=true;saves++;throw Error('The message port closed before a response was received.');}return{ok:true,bookmarked:true};}},{pause:async n=>delays.push(n)});
 assert.equal(await send('quick-add',url),true);assert.equal(saves,1);assert.equal(sends,2);assert.deepEqual(delays,[150]);
});
test('071 invalidated old content requires a page refresh and never repeats a dead request',async()=>{
 let sends=0,pauses=0;
 const send=Q.createClient({id:'extension',async sendMessage(){sends++;throw Error('Extension context invalidated.');}},{pause:async()=>pauses++});
 await assert.rejects(send('quick-add',url),e=>e.code==='CONTEXT_INVALIDATED'&&e.reload===true&&/刷新当前页面/.test(e.message));
 assert.equal(sends,1);assert.equal(pauses,0);
 const absent=Q.createClient({async sendMessage(){assert.fail('must not call dead runtime');}});
 await assert.rejects(absent('quick-add',url),e=>e.code==='CONTEXT_INVALIDATED');
});
test('071 a real storage rejection keeps its reason and is not retried as a transport failure',async()=>{
 let sends=0;const send=Q.createClient({id:'extension',async sendMessage(){sends++;return{ok:false,code:'QUOTA_BYTES',error:'Storage quota exceeded'};}},{pause:async()=>assert.fail('no retry')});
 await assert.rejects(send('quick-add',url),e=>e.code==='QUOTA_BYTES'&&e.message==='Storage quota exceeded');assert.equal(sends,1);
});
test('071 invalid response retries at most once and cannot become a false success',async()=>{
 let sends=0;const send=Q.createClient({id:'extension',async sendMessage(){sends++;return undefined;}},{pause:async()=>{}});
 await assert.rejects(send('quick-add',url),e=>e.code==='RESPONSE_INVALID');assert.equal(sends,2);
});
test('071 floating and tutorial button share dark-ready and pale-saved styles with hollow SVG',()=>{
 assert.match(Q.css,/background: #333; color: #fff/);assert.match(Q.css,/aria-disabled="true"\]\s*\{[^}]*background: #eee; color: #aaa; border-color: #ddd/);assert.match(Q.css,/fill: none; stroke: currentColor/);
 const {dom}=require('./dom-fixture.cjs'),{document}=dom();const actual=Q.create(document),preview=Q.preview(document),copy=preview.shadowRoot.querySelector('button');
 assert.equal(actual.style.textContent,preview.shadowRoot.querySelector('style').textContent);
 assert.equal(actual.button.querySelector('path').getAttribute('d'),copy.querySelector('path').getAttribute('d'));assert.equal(copy.getAttribute('aria-disabled'),'false');
});
