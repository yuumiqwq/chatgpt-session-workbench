'use strict';
// MV3_ONLY=1 ANNOTATION_RECOVERY=1 node tests/browser-smoke.cjs
const assert = require('node:assert/strict');
const { id, tag, reply } = require('./annotation-fixture.cjs');

module.exports = async ({ command, evaluate, waitFor, socket }) => {
  const conversation = '87654321-abcd-4000-8000-123456789abc';
  const url = 'https://chatgpt.com/c/' + conversation;
  const requests = [];
  const respond = e => {
    const m = JSON.parse(e.data);
    if (m.method !== 'Fetch.requestPaused') return;
    requests.push(m.params.request.url);
    void command('Fetch.fulfillRequest', {requestId:m.params.requestId, responseCode:200,
      responseHeaders:[{name:'Content-Type',value:'text/html; charset=utf-8'}],
      body:Buffer.from('<!doctype html><main></main>').toString('base64')});
  };
  socket.addEventListener('message', respond);
  await command('Fetch.enable',{patterns:[{urlPattern:'*'}]});
  await command('Page.navigate',{url});
  await waitFor('document.querySelector("main") && !!window.__workbenchExecutionSnapshot');
  const m = reply();
  m.content.parts[0] += '\n## After\n'+tag+'\n[Link](https://example.com/) [Bad](javascript:alert)\n' +
    '<img src="https://example.com/pixel" onerror="alert(1)">\n| A | B |\n|---|---|\n| 1 | 2 |';
  const pause = () => new Promise(resolve => setTimeout(resolve,240));
  await evaluate(`
    const message=${JSON.stringify(m)}, id=message.id, conversation='${conversation}';
    const body=document.createElement('div'), node=document.createElement('div'), p=document.createElement('p');
    body.dataset.responseBody='';
    body.dataset.responseAnnotationConversation=conversation;
    body.dataset.responseAnnotationTarget=id;
    node.dataset.dilResponse='';
    node.dataset.dilMessageId=id;
    p.dataset.dComponent='text';
    p.textContent='Normal';
    node.append('Title',p);
    body.append(node);
    const subscribers=new Set();
    let reads=0, cache={conversation_id:conversation,mapping:{[id]:{message}}};
    const client={getQueryData:([name,c])=>{reads++;if(name==='chatgpt-conversation'&&c===conversation)return cache;},
      getQueryCache:()=>({subscribe:f=>{subscribers.add(f);return ()=>subscribers.delete(f)}})};
    node.__reactFiber$test={memoizedProps:{value:client}};
    const notify=()=>subscribers.forEach(f=>f({type:'updated',query:{queryKey:['chatgpt-conversation',conversation]}}));
    const tail=()=>document.querySelector('[data-workbench-annotation-tail]');
    document.querySelector('main').append(body);
  `);
  await pause();
  assert.equal(await evaluate('reads'),0);
  await evaluate("const original=cache;cache=null;p.firstChild.data=':codex-annotation'");
  await waitFor('reads>0');
  assert.equal(await evaluate('!!tail()'),false);
  await evaluate('cache=original');
  await waitFor('!!tail() && p.hidden');
  assert.deepEqual(await evaluate(`[tail().shadowRoot.querySelectorAll('a').length,
    tail().shadowRoot.querySelectorAll('img,script').length,tail().shadowRoot.querySelectorAll('tr').length,
    tail().shadowRoot.querySelectorAll('sup').length,tail().shadowRoot.querySelector('h2').textContent,
    subscribers.size]`), [1,0,2,2,'After',1]);
  await evaluate("notify();node.append('Previously absent text')");
  await waitFor('!tail() && !p.hidden && !subscribers.size');
  await evaluate("node.lastChild.remove();p.textContent=':codex-annotation'");
  await waitFor('!!tail()');
  await evaluate("p.textContent='Native full answer'");
  await waitFor('!tail() && !p.hidden && !subscribers.size');
  await evaluate("p.textContent=':codex-annotation'");
  await waitFor('!!tail()');
  await evaluate("node.append(document.createElement('span'))");
  await waitFor('!tail() && !p.hidden && !subscribers.size');
  await evaluate("node.lastChild.remove();p.textContent='Native full answer'");
  await pause();
  assert.equal(await evaluate('!!tail()'),false);
  await evaluate("p.textContent=':codex-annotation'");
  await waitFor('!!tail()');
  await evaluate('const dil=message.metadata.model_dil_v2, errors=dil.recoveryDiagnostics;delete dil.recoveryDiagnostics;notify()');
  await waitFor('!tail() && !p.hidden && !subscribers.size');
  await evaluate('body.remove();document.querySelector("main").append(body)');
  await pause();
  assert.equal(await evaluate('!!tail()'),false);
  await evaluate('dil.recoveryDiagnostics=errors;cache={conversation_id:conversation,messages:[message]};body.remove();document.querySelector("main").append(body)');
  await waitFor('!!tail()');
  await evaluate('notify();notify()');
  await pause();
  assert.equal(await evaluate('document.querySelectorAll("[data-workbench-annotation-tail]").length'),1);
  await evaluate('history.pushState(null,"","/c/"+id)');
  await waitFor('!tail() && !p.hidden && !subscribers.size');
  await evaluate('history.pushState(null,"","/c/"+conversation)');
  await waitFor('!!tail()');
  await evaluate('body.remove()');
  await waitFor('!p.hidden && !subscribers.size');
  assert.deepEqual(requests.filter(r=>!r.endsWith('/favicon.ico')),[url]);
  socket.removeEventListener('message',respond);
  console.log('Annotation recovery MV3 passed');
};
