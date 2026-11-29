'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

module.exports = async ({ command, evaluate, waitFor, shot, viewport, socket, root, results, panelGeometry = [] }) => {
  const chat = 'https://chatgpt.com/c/12345678-abcd-4000-8000-123456789abc';
  const other = 'https://chatgpt.com/g/g-test/c/87654321-abcd-4000-8000-123456789abc';
  // Serve only a synthetic document through CDP; no account or ChatGPT API traffic.
  const html = '<!doctype html><html><head><title>测试对话</title></head><body style="margin:0;background:#fafafa;font:15px sans-serif"><textarea aria-label="输入" style="position:fixed;bottom:24px;left:10%;width:80%;height:80px;box-sizing:border-box"></textarea></body></html>';
  const fetches = []; const fetchErrors = [];
  const intercept = event => {
    const message = JSON.parse(event.data);
    if (message.method === 'Fetch.requestPaused') fetches.push(command('Fetch.fulfillRequest', { requestId: message.params.requestId, responseCode: 200, responseHeaders: [{ name:'Content-Type', value:'text/html; charset=utf-8' }], body: Buffer.from(html).toString('base64') }).catch(error => fetchErrors.push(error.message)));
  };
  socket.addEventListener('message', intercept);
  await command('Fetch.enable', { patterns: [{ urlPattern:'*' }] });
  await command('Page.navigate', { url: chat });
  await waitFor('document.querySelector("textarea") !== null');
  const sources = await Promise.all(['model.js', 'repository.js', 'statistics.js', 'preferences.js', 'tab-groups.js', 'chatgpt-dom.js', 'onboarding.js', 'tutorial-tabs.js', 'dots-guide.js', 'quick-button.js', 'quick-guide.js', 'dots.js', 'refresh-cadence.js', 'codex-status.js', 'diagnostics.js', 'session-refresh.js', 'closed-watch.js', 'opened-refresh.js', 'background.js', 'content.js'].map(file => fs.readFile(path.join(root, file), 'utf8')));
  await evaluate(`(() => {
    const values = {sessionBookmarksRefreshCadence:{schema:2,entries:[],notBefore:0}}; const changed = []; const listeners = new Set();
    globalThis.quickWrites = []; globalThis.quickCalls = []; globalThis.failQuickWrite = false;
    Object.defineProperty(globalThis, 'chrome', {configurable:true,value:{
      runtime:{id:'isolated-extension',getURL:file=>'chrome-extension://isolated-extension/'+file,
        onConnect:{addListener(){}},onInstalled:{addListener(){}},onStartup:{addListener(){}},
        onMessage:{addListener(fn){listeners.add(fn);},removeListener(fn){listeners.delete(fn);}},
        sendMessage(message){quickCalls.push(message);return new Promise(resolve=>{
          const sender={id:'isolated-extension',frameId:0,url:location.href,tab:{id:1,windowId:1,url:location.href,title:document.title}};
          let pending=false;
          for(const listener of listeners) if(listener(message,sender,resolve)===true) pending=true;
          if(!pending) resolve(undefined);
        });}},
      tabs:{async get(){return {id:1,windowId:1,url:location.href,title:document.title};}},
      sidePanel:{async setPanelBehavior(){}},
      storage:{local:{async get(){return structuredClone(values);},async set(data){
        if(failQuickWrite){failQuickWrite=false;throw Error('QUOTA');}
        quickWrites.push(structuredClone(data));Object.assign(values,structuredClone(data));
        queueMicrotask(()=>changed.forEach(fn=>fn(Object.fromEntries(Object.keys(data).map(key=>[key,{}])),'local')));
      }},onChanged:{addListener(fn){changed.push(fn);}}}
    }});
    globalThis.quickRaw=()=>structuredClone(values.sessionBookmarks);
    globalThis.importScripts=()=>{};
  })();\n${sources.join('\n')}
  globalThis.quickErrors=[];const realDispatch=repository.dispatch;
  repository.dispatch=async(...args)=>{try{return await realDispatch(...args);}catch(error){quickErrors.push({action:args[0],message:error.message});throw error;}};`);
  const button = 'document.querySelector("#session-bookmarks-quick").shadowRoot.querySelector("button")';
  await waitFor(`${button}.hidden === false && !${button}.disabled`);
  assert.equal(await evaluate(`${button}.getAttribute('aria-label')`), '收藏当前对话');
  assert.equal(await evaluate('quickWrites.filter(write=>Object.hasOwn(write,"sessionBookmarks")).length'), 0);
  for (const [width,height] of [[320,568],[520,720],[1280,800],[1280,1600]]) {
    await viewport(width,height);
    assert.equal(await evaluate(`(() => {const b=${button}.getBoundingClientRect(), i=document.querySelector('textarea').getBoundingClientRect(); return b.top===104 && innerWidth-b.right===16 && b.width===44 && b.height===44 && b.right<=innerWidth && b.bottom<i.top && getComputedStyle(${button}).borderRadius==='50%';})()`), true);
    await shot(`quick-unfiled-${width}.png`);
  }
  for (const m of panelGeometry) {
    await command('Emulation.setDeviceMetricsOverride', {width:m.width,height:800,deviceScaleFactor:m.scale,mobile:false});
    const floating = await evaluate(`(() => {const r=${button}.getBoundingClientRect();return {top:r.top,height:r.height,right:innerWidth-r.right};})()`);
    // The native Edge header is outside panel.html; explicitly model its 40 CSS px offset.
    assert.ok(Math.abs(floating.top-(m.nativeHeader+m.panelTop))<=2, JSON.stringify({floating,panel:m}));
    assert.ok(Math.abs(floating.top+floating.height/2-(m.nativeHeader+m.panelTop+m.actionHeight/2))<=2);
    assert.equal(floating.right,16); assert.equal(floating.top,104); assert.equal(floating.height,44);
  }
  await viewport(1280,800);
  if (panelGeometry.length) results.push('Quick button top/center matches measured panel action + modeled 40px native header within 2 CSS px across four widths and three device scales; top 104px, height 44px and right 16px unchanged');
  // Actual keyboard input activates the native shadow button.
  await evaluate(`${button}.focus()`);
  await command('Input.dispatchKeyEvent', {type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r',unmodifiedText:'\r'});
  await command('Input.dispatchKeyEvent', {type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
  try { await waitFor(`${button}.getAttribute('aria-label') === '此页面已收藏' && !${button}.disabled`); }
  catch (error) { throw new Error(error.message + '\n' + JSON.stringify(await evaluate(`({errors:quickErrors,calls:quickCalls,writes:quickWrites,button:${button}.outerHTML,focus:document.activeElement?.id})`))); }
  assert.equal(await evaluate('quickRaw().bookmarks[0].categoryId'), null);
  assert.equal(await evaluate('quickRaw().bookmarks[0].projectId'), null);
  assert.equal(await evaluate(`${button}.title`), '此页面已收藏');
  assert.equal(await evaluate(`${button}.getAttribute('aria-disabled')`), 'true');
  await waitFor(`getComputedStyle(${button}).backgroundColor === 'rgb(238, 238, 238)' && getComputedStyle(${button}).color === 'rgb(170, 170, 170)'`);
  assert.equal(await evaluate(`getComputedStyle(${button}).backgroundColor`), 'rgb(238, 238, 238)');
  assert.equal(await evaluate(`getComputedStyle(${button}).color`), 'rgb(170, 170, 170)');
  await evaluate(`${button}.click(); ${button}.click();`);
  assert.equal(await evaluate('quickWrites.filter(write=>Object.hasOwn(write,"sessionBookmarks")).length'), 1);
  assert.deepEqual(await evaluate('Object.keys(quickCalls.find(m=>m.action==="quick-add")).sort()'), ['action','channel','url']);
  await evaluate('new Promise(resolve=>setTimeout(resolve,200))');
  await shot('quick-saved-1280.png');

  // Cross-world History navigation is observed by Navigation API without DOM mutations.
  const { frameTree } = await command('Page.getFrameTree');
  const { executionContextId } = await command('Page.createIsolatedWorld', {frameId:frameTree.frame.id,worldName:'history-test'});
  await command('Runtime.evaluate', {contextId:executionContextId,expression:`history.pushState({}, '', ${JSON.stringify(other)})`});
  await waitFor(`${button}.getAttribute('aria-label') === '收藏当前对话' && !${button}.disabled`);
  await evaluate('failQuickWrite=true'); await evaluate(`${button}.click()`);
  await waitFor(`${button}.title.startsWith('收藏失败：') && !${button}.disabled`);
  assert.equal(await evaluate('quickRaw().bookmarks.length'), 1);
  await evaluate(`${button}.click()`);
  await waitFor(`${button}.getAttribute('aria-label') === '此页面已收藏' && !${button}.disabled`);
  assert.equal(await evaluate('quickRaw().bookmarks.length'), 2);
  await evaluate(`repository.dispatch('remove', {id:BookmarkModel.normalizeURL(location.href).id})`);
  await waitFor(`${button}.getAttribute('aria-label') === '收藏当前对话' && !${button}.disabled`);
  await evaluate(`repository.dispatch('quick-add', {url:location.href,title:'另一侧栏收藏'})`);
  await waitFor(`${button}.getAttribute('aria-label') === '此页面已收藏' && !${button}.disabled`);
  const callsBefore = await evaluate('quickCalls.length');
  await evaluate(`for(let i=0;i<100;i++){const n=document.createElement('div'); document.body.append(n);n.remove();}`);
  assert.equal(await evaluate('quickCalls.length'), callsBefore);
  await evaluate(`history.pushState({}, '', '/')`);
  await waitFor(`${button}.hidden`);
  await evaluate('history.back()');
  await waitFor(`!${button}.hidden && ${button}.getAttribute('aria-label') === '此页面已收藏' && !${button}.disabled`);
  await evaluate(`history.replaceState({}, '', '/c/not-a-uuid')`);
  await waitFor(`${button}.hidden`);
  await evaluate(`history.replaceState({}, '', ${JSON.stringify(chat)})`);
  await waitFor(`!${button}.hidden && ${button}.getAttribute('aria-label') === '此页面已收藏' && !${button}.disabled`);
  await require('./reply-content-browser.cjs')({evaluate,waitFor,results,chat,other,button});
  socket.removeEventListener('message', intercept); await Promise.all(fetches);
  await command('Fetch.disable'); assert.deepEqual(fetchErrors, []);
  results.push('Shadow circle at 320/520/1280 px, keyboard add unfiled, duplicate no-op, cross-world SPA History/back/invalid routes, storage badge refresh, failure retry and no mutation polling');
};
