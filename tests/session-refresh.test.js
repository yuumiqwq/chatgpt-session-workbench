'use strict';
const CURRENT_VERSION = require('../manifest.json').version;
const { test } = require('node:test');
const assert = require('node:assert/strict');
const R = require('../session-refresh.js');
const M = require('../model.js');
const { event, flush } = require('./dom-fixture.cjs');
const chat = n => `https://chatgpt.com/c/${String(n).padStart(8, '0')}-abcd-4000-8000-123456789abc`;
test('refresh accepts only supported chat and native Dots routes', () => {
  for (const url of [chat(1), chat(1).replace('/c/', '/g/g-test/c/') + '?model=x#last', 'https://chatgpt.com/dots/home', 'https://chatgpt.com/dots/home/?x=1']) assert.ok(R.pageId(url), url);
  for (const url of ['https://chatgpt.com/', 'https://chatgpt.com/auth/login', 'https://chatgpt.com/settings', 'https://chatgpt.com/#settings', 'https://chatgpt.com/codex', 'https://chatgpt.com/codex/tasks/123', 'codex://threads/00000001-abcd-4000-8000-123456789abc', 'https://chatgpt.com/dots/settings', 'https://chatgpt.com/dots/home/../settings', 'https://chatgpt.com/dots/home#settings', chat(1) + '#settings/General', 'https://example.com/c/1', chat(1).replace('chatgpt.com', 'chatgpt.com.evil.test'), chat(1).replace('https:', 'http:')]) assert.equal(R.pageId(url), null, url);
});

test('manual native refresh waits for bounded history reads and leaves terminal unknown states unconfirmed',async()=>{
  const {fixture}=require('./session-refresh-fixture.cjs'), id='11111111-2222-3333-4444-555555555555';
  for(const terminal of ['complete','unknown']){
    const f=fixture(['codex://threads/'+id],[]);let reads=0;
    f.codexStatus.refresh=async()=>({connected:true,threads:[{threadId:id,author:++reads<3?null:'assistant',phase:reads<3?'unknown':terminal,...(reads<3?{pending:true}:{})}]});
    const result=await f.service.run({windowId:8});
    assert.equal(reads,3);assert.equal(result.success,terminal==='complete'?1:0);assert.equal(result.skipped,terminal==='unknown'?1:0);
  }
  const f=fixture(['codex://threads/'+id],[]);
  f.codexStatus.refresh=async()=>({connected:true,threads:[{threadId:id,author:null,phase:'unknown',pending:true}]});
  const result=await f.service.run({windowId:8});assert.equal(result.success,0);assert.equal(result.skipped,1);
});
