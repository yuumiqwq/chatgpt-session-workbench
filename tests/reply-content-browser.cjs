'use strict';
const assert = require('node:assert/strict');
module.exports = async ({ evaluate, waitFor, results, chat, other }) => {
  await evaluate(`globalThis.replyFixture=(user,assistant,phase='complete',prior=[])=>{
    document.querySelector('#turns')?.remove();
    const root=document.createElement('main');root.id='turns';
    for(const id of [...prior,user]) {const n=document.createElement('article');n.dataset.testid='conversation-turn-'+id;const m=document.createElement('div');m.dataset.messageAuthorRole='user';m.dataset.messageId=id;m.textContent='测试用户 '+id;m.style.minHeight='20px';n.append(m);root.append(n);}
    if(assistant) {const n=document.createElement('article');n.dataset.testid='conversation-turn-'+assistant;
      const m=document.createElement('div');m.dataset.messageAuthorRole='assistant';m.dataset.messageId=assistant;m.style.minHeight='20px';n.append(m);
      if(phase==='complete'){const b=document.createElement('button');b.dataset.testid='copy-turn-action-button';n.append(b);}
      if(phase==='generating'){m.dataset.isStreaming='true';const b=document.createElement('button');b.dataset.testid='stop-button';n.append(b);}
      root.append(n);
    } document.body.append(root);
  };
  globalThis.currentReply=()=>quickRaw().bookmarks.find(b=>b.id===BookmarkModel.normalizeURL(location.href).id)?.replyState;
  replyFixture('u1','a1');`);
  await waitFor(`currentReply()?.author==='assistant' && currentReply()?.phase==='complete'`);
  assert.equal(await evaluate('BookmarkModel.awaitingReply(quickRaw().bookmarks.find(b=>b.url===location.href))'), true);
  const first = await evaluate('currentReply()'), writes = await evaluate('quickWrites.length');
  await evaluate(`document.querySelector('textarea').value='draft';document.querySelector('textarea').dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('textarea').focus();window.dispatchEvent(new Event('pageshow'));`);
  await evaluate('new Promise(r=>setTimeout(r,550))');
  assert.deepEqual(await evaluate('currentReply()'), first); assert.equal(await evaluate('quickWrites.length'), writes);
  await evaluate(`replyFixture('u1',null)`); await evaluate('new Promise(r=>setTimeout(r,250))');
  assert.deepEqual(await evaluate('currentReply()'), first);
  await evaluate(`replyFixture('u2',null,'complete',['u1'])`);
  await waitFor(`currentReply()?.author==='user' && currentReply()?.messageId==='u2'`);
  await evaluate(`replyFixture('u2','a2','generating',['u1'])`);
  await waitFor(`currentReply()?.phase==='generating'`);
  const streamingWrites = await evaluate('quickWrites.length');
  await evaluate(`for(let i=0;i<100;i++){const n=document.createElement('span');n.textContent='synthetic token';document.querySelector('[data-message-id=a2]').append(n);} `);
  await evaluate('new Promise(r=>setTimeout(r,450))');
  assert.equal(await evaluate('quickWrites.length'), streamingWrites);
  assert.equal(await evaluate('BookmarkModel.awaitingReply({replyState:currentReply()})'), false);
  // An action can appear before the generation/tool indicator disappears.
  await evaluate(`const action=document.createElement('button');action.dataset.testid='good-response-turn-action-button';document.querySelector('[data-message-id=a2]').parentElement.append(action);`);
  await evaluate('new Promise(r=>setTimeout(r,450))');
  assert.equal(await evaluate('currentReply().phase'), 'generating');
  await evaluate(`document.querySelector('[data-testid=stop-button]').remove();document.querySelector('[data-message-id=a2]').dataset.isStreaming='false';document.querySelector('[data-message-id=a2]').parentElement.setAttribute('aria-busy','true');`);
  await evaluate('new Promise(r=>setTimeout(r,450))');
  assert.equal(await evaluate('currentReply().phase'), 'generating');
  await evaluate(`document.querySelector('[data-message-id=a2]').parentElement.removeAttribute('aria-busy')`);
  await waitFor(`currentReply()?.phase==='complete'`);
  // A stale tab with the previous user cannot restore an obsolete assistant state.
  await evaluate(`replyFixture('u3',null,'complete',['u1','u2'])`);
  await waitFor(`currentReply()?.messageId==='u3'`);
  const latest = await evaluate('currentReply()');
  await evaluate(`replyFixture('u1','a1')`); await evaluate('new Promise(r=>setTimeout(r,550))');
  assert.deepEqual(await evaluate('currentReply()'), latest);
  await evaluate(`history.pushState({},'',${JSON.stringify(other)})`);
  await evaluate('new Promise(r=>setTimeout(r,550))');
  assert.equal(await evaluate('currentReply()'), undefined);
  // Even a cloned outgoing DOM is held out of the new conversation.
  await evaluate(`replyFixture('u1','a1')`); await evaluate('new Promise(r=>setTimeout(r,550))');
  assert.equal(await evaluate('currentReply()'), undefined);
  await evaluate(`replyFixture('b-u1','b-a1','unknown')`);
  await waitFor(`currentReply()?.phase==='unknown'`);
  assert.equal(await evaluate('BookmarkModel.awaitingReply({replyState:currentReply()})'), false);
  await evaluate(`replyFixture('b-u1','b-a1')`); await waitFor(`currentReply()?.phase==='complete'`);
  await evaluate(`history.pushState({},'',${JSON.stringify(chat)})`);
  await evaluate('new Promise(r=>setTimeout(r,550))'); assert.deepEqual(await evaluate('currentReply()'), latest);
  await evaluate(`replyFixture('u3','a3','complete',['u1','u2'])`); await waitFor(`currentReply()?.messageId==='a3'`);
  const sent = await evaluate(`quickCalls.filter(m=>m.channel==='session-bookmarks-reply' && m.observation).map(m=>m.observation)`);
  for (const p of sent) {
    assert.deepEqual(Object.keys(p).filter(key => !['prior', 'initialBaseline'].includes(key)).sort(),
      ['author','baseRevision','messageId','observedAt','permissionCleared','phase','precedingMessageIds','userMessageId','userMessageIds']);
    for (const value of [p.prior, p.initialBaseline].filter(Boolean))
      assert.deepEqual(Object.keys(value).sort(), ['author','messageId','phase','revision','userMessageId']);
  }
  assert.doesNotMatch(JSON.stringify(await evaluate('quickRaw()')), /synthetic token|draft/);
  results.push('Reply DOM: historical assistant completion on first observation; drafts/read/focus do not clear; user DOM clears; stop/stream/tool busy overrides action buttons; semantic dedup; unknown stays unknown; SPA retained/cloned nodes and stale user ancestry are rejected; only metadata transmitted');
};
