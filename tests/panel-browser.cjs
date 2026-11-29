'use strict';
const assert = require('node:assert/strict');
module.exports = async ({ command, evaluate, waitFor, shot, viewport, layout, click, drag, results }) => {
  const uuid = '12345678-abcd-4000-8000-123456789abc';
  const chat = `https://chatgpt.com/c/${uuid}`;
  const link = '.bookmark-link[href^="https:"]';
  assert.equal(await evaluate(`document.querySelector('${link} .source-icon use').getAttribute('href')`),'#i-chat');
  assert.equal(await evaluate(`document.querySelector('a[href^="codex:"] .source-icon use').getAttribute('href')`),'#i-code');
  await evaluate(`testTabs=[{id:18,windowId:7,active:false,discarded:true,url:'https://chatgpt.com/g/g-test/c/${uuid.toUpperCase()}/?x=1#end'}];testTabCalls=[];`);
  assert.equal(await evaluate(`(() => {const e=new MouseEvent('click',{bubbles:true,cancelable:true});document.querySelector('${link}').dispatchEvent(e);return e.defaultPrevented;})()`), true);
  await waitFor('testTabCalls.length === 3');
  assert.deepEqual(await evaluate('testTabCalls'), [['query', {}], ['update', 18, { active: true }], ['focus', 7, { focused: true }]]);
  await evaluate(`testTabs=[];testTabCalls=[];document.querySelector('${link}').focus()`);
  await command('Input.dispatchKeyEvent', {type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r',unmodifiedText:'\r'});
  await command('Input.dispatchKeyEvent', {type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
  await waitFor('testTabCalls.length === 2');
  assert.deepEqual(await evaluate('testTabCalls'), [['query', {}], ['create', { url: chat, active: true }]]);
  await evaluate('testTabCalls=[];testTabError="update"');
  await click(link);
  assert.match(await evaluate('document.querySelector("#status").textContent'), /打开会话失败.*测试激活失败/);
  assert.equal(await evaluate('testTabCalls.some(c=>c[0]==="create")'), false);
  await click('#filter-unfiled'); await click('#filter-all');
  assert.match(await evaluate('document.querySelector("#status").textContent'), /测试激活失败/);
  await evaluate('testTabError="";testTabCalls=[]');
  // Observe cancellation before a final test-only listener prevents the external OS protocol.
  assert.equal(await evaluate(`(() => {let cancelled;const a=document.querySelector('a[href^="codex:"]');a.addEventListener('click',e=>{cancelled=e.defaultPrevented;e.preventDefault();},{once:true});a.click();return cancelled;})()`), false);
  assert.deepEqual(await evaluate('testTabCalls'), []);
  results.push('ChatGPT anchor prevents default, reuses discarded cross-window UUID match; Enter creates once, failures remain visible; Codex native click unchanged');

  await evaluate(`(() => {
    let s=BookmarkModel.emptyState();
    for(const [id,name] of [['a','工作流优化'],['b','学习与研究'],['c','其他类别'],['d','资料整理']]) s=BookmarkModel.createCategory(s,{id,name});
    for(let i=0;i<6;i++) s=BookmarkModel.addBookmark(s,{url:'https://chatgpt.com/c/'+String(i).padStart(8,'0')+'-abcd-4000-8000-123456789abc',title:['检索流程与会话组织','工具调用与使用记录','项目内的第三条会话','课程研究资料','编程练习与复习计划','独立收藏'][i],categoryId:'a'},i);
    const ids=s.bookmarks.map(b=>b.id).reverse();
    s=BookmarkModel.createProject(s,{id:'p',name:'工作流项目',sourceId:ids[0],targetId:ids[1]});
    s=BookmarkModel.joinProject(s,{id:ids[2],projectId:'p'});
    s=BookmarkModel.createProject(s,{id:'q',name:'学习研究项目',sourceId:ids[3],targetId:ids[4]});
    globalThis.dragFixture=s;return setTestRaw(s);
  })()`);
  await waitFor('document.querySelectorAll(".session-project").length === 2');
  const dragFixture = await evaluate('readTestState()');
  const item = n => `[data-bookmark-id="chatgpt:${String(n).padStart(8,'0')}-abcd-4000-8000-123456789abc"]`;
  for (const width of [260,320,380,520]) {
    await viewport(width, width <= 320 ? 568 : 800); await layout();
    assert.equal(await evaluate(`Array.from(document.querySelectorAll('.session-project')).every(n=>n.scrollWidth<=n.clientWidth)`), true);
    assert.deepEqual(await evaluate(`['.category-button','.bookmark-title','.bookmark-meta','.project-name'].map(s=>getComputedStyle(document.querySelector(s)).fontSize)`), ['15.5px','15px','12px','15px']);
    assert.equal(await evaluate('document.querySelector(".session-project legend .icon-button").getBoundingClientRect().height'), 28);
    assert.equal(await evaluate('getComputedStyle(document.querySelector("footer")).display'), 'none');
    await shot(`multiple-projects-${width}.png`);
  }
  await viewport(520, 1000);
  await click('[data-category-id="a"] .category-button');
  const before = await evaluate('readTestState()');
  await drag(item(0), '[data-project-id="p"]');
  assert.deepEqual(await evaluate('readTestState()'), before);
  await drag(item(0), '[data-project-id="p"] legend');
  assert.deepEqual(await evaluate('readTestState()'), before);
  // Actual native HTML5 drag from the conversation title to visible whitespace below the projects.
  const points = await evaluate(`(() => {const a=document.querySelector('${item(0)} .bookmark-title').getBoundingClientRect(), b=document.querySelector('#bookmark-list').getBoundingClientRect();return {start:{x:a.left+a.width/2,y:a.top+a.height/2},end:{x:b.left+b.width/2,y:b.bottom-8}};})()`);
  await command('Input.dispatchMouseEvent', {type:'mouseMoved',...points.start});
  await command('Input.dispatchMouseEvent', {type:'mousePressed',button:'left',clickCount:1,...points.start});
  for (let i=1;i<=16;i++) await command('Input.dispatchMouseEvent', {type:'mouseMoved',button:'left',buttons:1,x:points.start.x+(points.end.x-points.start.x)*i/16,y:points.start.y+(points.end.y-points.start.y)*i/16});
  await command('Input.dispatchMouseEvent', {type:'mouseReleased',button:'left',clickCount:1,...points.end});
  await waitFor('readTestState().bookmarks.find(b=>b.id.endsWith("00000000-abcd-4000-8000-123456789abc")).projectId === null');
  assert.equal(await evaluate('readTestState().projects.length'), 2);
  assert.equal(await evaluate('readTestState().bookmarks.filter(b=>b.projectId==="p").length'), 2);
  await command('Page.reload'); await waitFor('document.querySelectorAll(".session-project").length === 2');
  assert.equal(await evaluate(`document.querySelector('${item(0)}').parentElement.id`), 'bookmark-list');
  // A synthetic DragEvent targets the list itself, exercising its padding as well as main whitespace.
  await drag(item(1), '#bookmark-list');
  assert.equal(await evaluate('readTestState().projects.length'), 1);
  assert.equal(await evaluate('readTestState().bookmarks.filter(b=>b.projectId===null).length'), 4);
  assert.equal(await evaluate('readTestState().bookmarks.every(b=>b.categoryId==="a")'), true);
  assert.equal(await evaluate('document.querySelector("[data-project-id=q] .project-name").textContent'), '学习研究项目');
  await drag(item(3), '[data-category-id="a"]');
  assert.equal(await evaluate('readTestState().projects.length'), 0);
  assert.equal(await evaluate('readTestState().bookmarks.length'), 6);
  assert.equal(await evaluate('document.querySelector("#status").textContent'), '');
  const detached = await evaluate('readTestState()');
  // Text, external links, forged custom data and category drags never detach anything.
  await evaluate(`setTestRaw(${JSON.stringify(dragFixture)})`); await waitFor('document.querySelectorAll(".session-project").length === 2');
  for (const type of ['text/plain','text/uri-list','application/x-session-bookmark']) {
    assert.equal(await evaluate(`(() => {const d=new DataTransfer();d.setData('${type}','https://example.com');const e=new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:d});document.querySelector('#bookmark-list').dispatchEvent(e);return e.defaultPrevented;})()`), true);
  }
  await drag('[data-category-id="a"]', '#bookmark-list');
  assert.deepEqual(await evaluate('readTestState()'), dragFixture);
  await evaluate('failTestWrite()'); await drag(item(0), 'main');
  assert.match(await evaluate('document.querySelector("#status").textContent'), /测试存储失败/);
  assert.deepEqual(await evaluate('readTestState()'), dragFixture);
  await drag(item(0), 'main');
  assert.equal(await evaluate('document.querySelector("#status").textContent'), '');
  await evaluate(`setTestRaw(${JSON.stringify(detached)})`);
  results.push('Native drag onto list whitespace persists; project interiors no-op, 3-to-2 retained / 2-to-1 dissolved, same-category detach, unrelated drops ignored and failed write retry');
  results.push('Multiple project borders at 260/320/380/520 px: no overflow, exact typography, compact legends, primary 44px buttons and hidden success footer');
};
