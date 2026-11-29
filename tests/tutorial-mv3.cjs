'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

exports.run = async ({ send, runtime, until, worker, origin, version, output }) => {
  const screenshots = [], layouts = [], scenarios = [], zooms = [];
  const chat = number => `https://chatgpt.com/c/${String(number).padStart(8, '0')}-abcd-4000-8000-123456789abc`;
  const attach = async url => {
    const target = await send('Target.createTarget', { url });
    const session = (await send('Target.attachToTarget', { targetId: target.targetId, flatten: true })).sessionId;
    await send('Runtime.enable', {}, session);
    return { target, session, evaluate: runtime(session) };
  };
  const shot = async (name, session) => {
    const image = await send('Page.captureScreenshot', { format: 'png' }, session);
    await fs.writeFile(path.join(output, name), Buffer.from(image.data, 'base64')); screenshots.push(name);
  };
  const page = await attach(chat(99));
  await until(() => page.evaluate(`Boolean(document.querySelector('#session-bookmarks-quick')?.shadowRoot.querySelector('button[aria-disabled="false"]:not([disabled])'))`), Boolean, 'production ball');
  const pageTabId = await worker(`chrome.tabs.query({}).then(tabs=>tabs.find(tab=>tab.url===${JSON.stringify(chat(99))}).id)`);
  const windowId = await worker(`chrome.tabs.get(${pageTabId}).then(tab=>tab.windowId)`);
  const installed = await worker('chrome.storage.local.get("sessionBookmarks")');
  // The Dots one-shot has its own browser suite; isolate this main-walkthrough fixture.
  await worker('chrome.storage.local.set({sessionBookmarksDotsGuide:{version:1,status:"shown",shownAt:1}})');
  let panel;
  const evaluate = expression => panel.evaluate(expression);
  const idle = () => until(() => evaluate('Boolean(document.querySelector("#tutorial")?.open && !document.querySelector("#tutorial-next").disabled)'), Boolean, 'idle tutorial');
  const at = async (step, part = 0) => {
    await until(() => evaluate('({step:document.querySelector("#tutorial")?.dataset.step,part:document.querySelector("#tutorial")?.dataset.part})'),
      value => value.step === step && value.part === String(part), step + ':' + part); await idle();
  };
  const click = async selector => {
    await send('Page.bringToFront', {}, panel.session);
    // A synthetic panel is a tab: activation may recalculate quick geometry.
    await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>setTimeout(resolve,120))))');
    const point = await evaluate(`(()=>{const element=document.querySelector(${JSON.stringify(selector)}),rect=element.getBoundingClientRect(),hit=document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2);return {x:rect.left+rect.width/2,y:rect.top+rect.height/2,hit:hit===element||element.contains(hit)}})()`);
    assert.equal(point.hit, true, selector + ' receives pointer input');
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: point.x, y: point.y, button: 'left', clickCount: 1 }, panel.session);
  };
  const next = async (step, part = 0) => { await idle(); await click('#tutorial-next'); await at(step, part); };
  const previous = async (step, part = 0) => { await idle(); await click('#tutorial-previous'); await at(step, part); };
  const viewport = async (width = 360, height = 820) => {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }, panel.session);
    await new Promise(resolve => setTimeout(resolve, 120));
    await evaluate('document.querySelector(".tutorial-bubble").getBoundingClientRect().toJSON()');
  };
  const snapshot = () => worker('chrome.storage.local.get(null)');
  const protectedData = data => Object.fromEntries(Object.entries(data).filter(([key]) => key !== 'sessionBookmarksOnboarding'));
  const tabs = () => worker('chrome.tabs.query({}).then(tabs=>tabs.map(tab=>({id:tab.id,url:tab.url})))');
  const resetTrace = () => worker(`globalThis.tutorialTrace={created:[],removed:[]};if(!globalThis.originalTutorialCreate){globalThis.originalTutorialCreate=chrome.tabs.create;globalThis.originalTutorialRemove=chrome.tabs.remove;chrome.tabs.create=async function(options){tutorialTrace.created.push(options);return originalTutorialCreate.call(this,options)};chrome.tabs.remove=async function(ids){tutorialTrace.removed.push(ids);return originalTutorialRemove.call(this,ids)}}`);
  const getTrace = () => worker('tutorialTrace');
  const seed = await worker(`(()=>{let state=BookmarkModel.emptyState();for(const [id,name] of [['a','类别甲'],['b','类别乙'],['c','类别丙']])state=BookmarkModel.createCategory(state,{id,name});
    for(let number=1;number<=4;number++)state=BookmarkModel.addBookmark(state,{url:'https://chatgpt.com/c/'+String(number).padStart(8,'0')+'-abcd-4000-8000-123456789abc',title:'真实收藏 '+number,categoryId:number<=2?'a':number===3?'b':'c'},number);
    state=BookmarkModel.createProject(state,{id:'project',name:'真实项目',sourceId:state.bookmarks.find(item=>item.title==='真实收藏 1').id,targetId:state.bookmarks.find(item=>item.title==='真实收藏 2').id},5);
    return BookmarkModel.addBookmark(state,{url:'codex://threads/11111111-2222-4333-8444-555555555555',title:'真实 Codex',categoryId:'b'},100)})()`);
  const mount = async (state, selection = 'unfiled', search = 'nonmatching-original-search') => {
    if (panel) await send('Target.closeTarget', { targetId: panel.target.targetId });
    await worker(`chrome.storage.local.set({sessionBookmarks:${JSON.stringify(state)},sessionBookmarksSelectedCategory:${JSON.stringify(selection)},sessionBookmarksOnboarding:{version:3,status:'pending',runId:null,windowId:null,step:0,part:0,hint:'off',claim:null}})`);
    panel = await attach(`${origin}/panel.html`); await at('collect'); await viewport();
    await evaluate(`document.querySelector('#search').value=${JSON.stringify(search)};document.querySelector('#search').dispatchEvent(new Event('input',{bubbles:true}))`);
    await until(() => evaluate('document.querySelector("#list-count").textContent'), count => count === '0', 'original empty filtered list');
  };
  const organize = async () => { await next('quick'); await next('codex'); await next('codex', 1); await next('organize'); };
  const visible = () => evaluate(`(()=>{const list=document.querySelector('#bookmark-list');return {ids:[...list.querySelectorAll('.bookmark')].map(row=>row.dataset.bookmarkId),categories:[...document.querySelectorAll('#category-list .category-row')].map(row=>row.dataset.categoryId),categoriesVisible:!document.querySelector('#category-list').hidden,search:document.querySelector('#search').value,all:document.querySelector('#filter-all').getAttribute('aria-pressed'),project:list.querySelectorAll('.session-project').length,first:list.querySelector('.bookmark')?.dataset.bookmarkId,close:document.querySelector('.tutorial-target')?.dataset.focusKey,disabled:document.querySelector('.tutorial-target')?.disabled}})()`);
  const validateList = async state => {
    const result = await visible();
    assert.deepEqual([...result.ids].sort(), state.bookmarks.map(item => item.id).sort());
    assert.deepEqual(result.categories, state.categories.map(item => item.id));
    assert.equal(result.categoriesVisible, true); assert.equal(result.search, ''); assert.equal(result.all, 'true');
    assert.equal(result.project, state.projects.length);
    return result;
  };
  const validateHighlight = async () => {
    const geometry = await evaluate(`(()=>{const highlight=document.querySelector('.tutorial-highlight'),target=document.querySelector('.tutorial-target'),bubble=document.querySelector('.tutorial-bubble'),rect=node=>node?.getBoundingClientRect().toJSON();return {hidden:highlight.hidden,highlight:rect(highlight),target:rect(target),bubble:rect(bubble),width:innerWidth,height:innerHeight}})()`);
    assert.ok(geometry.bubble.left >= 0 && geometry.bubble.right <= geometry.width && geometry.bubble.top >= 0 && geometry.bubble.bottom <= geometry.height, JSON.stringify(geometry));
    if (geometry.target) {
      assert.equal(geometry.hidden, false);
      assert.ok(Math.abs(geometry.highlight.width - geometry.target.width - 4) < 1);
      assert.ok(Math.abs(geometry.highlight.height - geometry.target.height - 4) < 1);
      assert.ok(geometry.target.width <= 48 && geometry.target.height <= 48,JSON.stringify(geometry));
    }
    layouts.push(geometry); return geometry;
  };
  await mount(seed);
  await resetTrace();
  const before = await snapshot(), beforeTabs = await tabs();
  await next('quick');
  await worker(`chrome.tabs.update(${pageTabId},{active:true})`);
  const panelTabId = await evaluate('new Promise(resolve=>chrome.tabs.getCurrent(tab=>resolve(tab.id)))');
  const readGeometry = () => evaluate(`chrome.runtime.sendMessage({channel:'session-bookmarks',action:'tutorial-geometry',payload:{windowId:${windowId}}})`);
  const component = expression => `(()=>{const button=${expression};const style=getComputedStyle(button),svg=button.querySelector('svg');return {path:svg.querySelector('path').getAttribute('d'),background:style.backgroundColor,color:style.color,border:style.borderTopColor,stroke:getComputedStyle(svg).stroke,fill:getComputedStyle(svg).fill,saved:button.getAttribute('aria-disabled'),disabled:button.disabled}})()`;
  const production = await page.evaluate(component(`document.querySelector('#session-bookmarks-quick').shadowRoot.querySelector('button')`));
  const preview = await evaluate(component(`document.querySelector('.tutorial-quick-preview').shadowRoot.querySelector('button')`));
  assert.deepEqual(preview, production); assert.equal(preview.background, 'rgb(51, 51, 51)'); assert.equal(preview.color, 'rgb(255, 255, 255)'); assert.equal(preview.fill, 'none'); assert.equal(preview.saved, 'false');
  assert.equal(await evaluate('document.querySelector(".tutorial-quick-preview").inert'), true);
  assert.equal(await evaluate('document.querySelector(".tutorial-images img")'), null);
  await shot('quick-production.png', page.session);
  for (const pageZoom of [1, 1.25, 1.5, 2]) for (const panelZoom of [1, 1.25, 1.5, 2]) {
    await worker(`chrome.tabs.setZoom(${pageTabId},${pageZoom})`);
    await worker(`chrome.tabs.setZoom(${panelTabId},${panelZoom})`);
    const measured = await readGeometry();
    assert.ok(measured.ok && measured.geometry, JSON.stringify(measured));
    const actual = await page.evaluate('({centerY:document.querySelector("#session-bookmarks-quick").shadowRoot.querySelector("button").getBoundingClientRect().top+22,innerHeight,devicePixelRatio})');
    assert.deepEqual(measured.geometry, actual);
    const panelMetrics = await evaluate('({innerHeight,devicePixelRatio})');
    const projected = await evaluate(`BookmarkTutorial.panelCenterY(${JSON.stringify(actual)},${JSON.stringify(panelMetrics)})`);
    assert.ok(Math.abs(projected - (panelMetrics.innerHeight - (actual.innerHeight - actual.centerY) * actual.devicePixelRatio / panelMetrics.devicePixelRatio)) < 1e-8);
    zooms.push({ pageZoom, panelZoom, page: actual, panel: panelMetrics, projected });
    await fs.writeFile(path.join(output, 'zooms.json'), JSON.stringify(zooms, null, 2));
  }
  await worker(`Promise.all([chrome.tabs.setZoom(${pageTabId},1),chrome.tabs.setZoom(${panelTabId},1)])`);
  await viewport(360, 820);
  await until(async () => {
    const measured = await readGeometry();
    const result = await evaluate(`(()=>{const bubble=document.querySelector('.tutorial-bubble'),rect=bubble.getBoundingClientRect();return {arrowY:rect.top+parseFloat(bubble.style.getPropertyValue('--pointer-top')),expected:BookmarkTutorial.panelCenterY(${JSON.stringify(measured.geometry)},{innerHeight,devicePixelRatio})}})()`);
    return Math.abs(result.arrowY - result.expected) < 1;
  }, Boolean, 'live ball arrow position');
  const pointer = await evaluate(`(()=>{const bubble=document.querySelector('.tutorial-bubble'),before=getComputedStyle(bubble,'::before'),after=getComputedStyle(bubble,'::after');return {pointer:bubble.dataset.pointer,width:before.width,height:before.height,transform:before.transform,background:after.borderRightColor,copy:document.querySelector('#tutorial-text').textContent}})()`);
  assert.deepEqual(pointer, { pointer: 'left', width: '0px', height: '0px', transform: 'none', background: 'rgb(255, 255, 255)', copy: '侧栏关闭状态下，可以点击页面右侧的悬浮球将当前页面快速收藏到“未分类”。' });
  await shot('quick-live-geometry.png', panel.session);
  await next('codex'); await next('codex', 1); await next('organize'); await validateList(seed);
  await shot('organize-real-categories.png', panel.session);
  await next('open'); await next('close');
  let close = await validateList(seed); assert.ok(close.first.startsWith('codex:')); assert.ok(close.close.startsWith('close:chatgpt:')); assert.equal(close.disabled, true);
  await validateHighlight(); await shot('close-real-disabled-first-x.png', panel.session);
  for (const [width, height] of [[320, 568], [260, 620], [420, 820]]) { await viewport(width, height); await validateHighlight(); await shot(`close-real-${width}.png`, panel.session); }
  await previous('open'); await next('close'); await validateList(seed);
  await next('new'); await next('markers'); await next('remove'); await click('#tutorial-next');
  await until(() => evaluate('document.querySelector("#tutorial").open'), value => !value, 'main tutorial completion');
  assert.equal(await evaluate('document.querySelector("#search").value'), 'nonmatching-original-search');
  assert.equal(await evaluate('document.querySelector("#filter-unfiled").getAttribute("aria-pressed")'), 'true');
  const after = await snapshot(); assert.deepEqual(protectedData(after), protectedData(before)); assert.deepEqual(await tabs(), beforeTabs);
  assert.deepEqual(await getTrace(), { created: [], removed: [] });
  await fs.writeFile(path.join(output, 'main-before-after.json'), JSON.stringify({ before, after }, null, 2));
  scenarios.push({ name: 'three-categories-project-codex-first-unfiled-empty-search', passed: true });
  for (const [name, state] of [['one-real-no-padding', { ...seed, projects: [], bookmarks: [{ ...seed.bookmarks.find(item => item.kind === 'chatgpt'), projectId: null }] }],
    ['completely-empty', { version: seed.version, categories: [], projects: [], bookmarks: [] }], ['existing-install-demo-preserved', installed.sessionBookmarks]]) {
    await mount(state); await resetTrace(); const saved = await snapshot(), existingTabs = await tabs();
    await organize(); await validateList(state); await shot(`${name}-organize.png`, panel.session);
    await next('open'); await next('close'); await validateList(state);
    if (!state.bookmarks.some(item => ['chatgpt', 'dots'].includes(item.kind))) {
      assert.equal(await evaluate('document.querySelector(".tutorial-target")'), null);
      assert.equal(await evaluate('document.querySelector(".tutorial-highlight").hidden'), true);
    }
    await shot(`${name}-close.png`, panel.session);
    await click('#tutorial-close'); await until(() => evaluate('document.querySelector("#tutorial").open'), value => !value, 'close tutorial');
    assert.equal(await evaluate('document.querySelector("#search").value'), 'nonmatching-original-search');
    assert.deepEqual(protectedData(await snapshot()), protectedData(saved)); assert.deepEqual(await tabs(), existingTabs); assert.deepEqual(await getTrace(), { created: [], removed: [] });
    scenarios.push({ name, passed: true });
  }
  await mount(seed); await organize(); await next('open'); await next('close');
  const saved = await snapshot(); await send('Target.closeTarget', { targetId: panel.target.targetId }); panel = null;
  panel = await attach(`${origin}/panel.html`); await at('close'); await viewport(); await validateList(seed);
  await resetTrace(); await click('#tutorial-skip'); await until(() => evaluate('document.querySelector("#tutorial").open'), value => !value, 'resumed skip');
  assert.deepEqual(protectedData(await snapshot()), protectedData(saved)); assert.deepEqual(await getTrace(), { created: [], removed: [] });
  scenarios.push({ name: 'close-step-panel-reopen', passed: true });
  const opened = await attach(chat(1));
  await mount(seed); await organize(); await next('open'); await next('close');
  await until(visible, value => value.first === seed.bookmarks.find(item => item.title === '真实收藏 1').id && !value.disabled, 'real open row sorted first');
  await resetTrace(); const clickBefore = await snapshot(), clickTabsBefore = await tabs();
  // The real X executes in the panel context, not the worker context.
  await evaluate('globalThis.explicitPanelCloses=[];const remove=chrome.tabs.remove.bind(chrome.tabs);chrome.tabs.remove=async id=>{explicitPanelCloses.push(id);return remove(id)}');
  await validateHighlight(); await shot('close-real-open-first-x.png', panel.session); await click('.tutorial-target');
  await until(() => worker(`chrome.tabs.query({}).then(tabs=>tabs.some(tab=>tab.url===${JSON.stringify(chat(1))}))`), value => !value, 'explicit X closes only real tab');
  await until(visible, value => value.first.startsWith('codex:') && value.disabled, 'sort and disabled refresh while mounted');
  const trace = await getTrace(), explicitCloses = await evaluate('explicitPanelCloses'), clickTabsAfter = await tabs();
  assert.deepEqual(trace.created, []); assert.deepEqual(trace.removed, []); assert.equal(explicitCloses.length, 1);
  assert.equal(clickTabsBefore.find(t=>t.id===explicitCloses[0]).url,chat(1));
  assert.deepEqual(clickTabsAfter,clickTabsBefore.filter(t=>t.id!==explicitCloses[0]));
  trace.removed=explicitCloses;
  const {sessionBookmarksClosedWatch:watchAfter,...afterClick}=protectedData(await snapshot());
  const {sessionBookmarksClosedWatch:watchBefore,...beforeClick}=protectedData(clickBefore);
  assert.deepEqual(afterClick,beforeClick);
  await shot('close-after-explicit-click.png', panel.session);
  scenarios.push({ name: 'only-explicit-real-x-closes-tab-and-updates-order', passed: true, trace, fixtureTarget: opened.target.targetId });
  let nativeSidePanel;
  try {
    const targetsBefore = (await send('Target.getTargets')).targetInfos.map(target => target.targetId);
    const attached = (await send('Target.getTargets')).targetInfos.find(target => target.type === 'service_worker' && target.url.endsWith('/background.js'));
    const session = (await send('Target.attachToTarget', { targetId: attached.targetId, flatten: true })).sessionId;
    const result = await send('Runtime.evaluate', { expression: `chrome.sidePanel.open({windowId:${windowId}}).then(()=>true,error=>String(error))`, awaitPromise: true, returnByValue: true, userGesture: true }, session);
    const targetsAfter = (await send('Target.getTargets')).targetInfos.filter(target => !targetsBefore.includes(target.targetId));
    nativeSidePanel = { openResult: result.result.value, targets: targetsAfter, verified: false, limitation: 'Headless native side-panel layout is not accepted as real Edge side-panel validation; panel.html screenshots use isolated extension tabs.' };
  } catch (error) { nativeSidePanel = { verified: false, error: error.message }; }
  return { passed: true, version, steps: await evaluate('BookmarkTutorial.steps.map(step=>({id:step.id,title:step.title}))'), layouts, screenshots, scenarios, zooms,
    production, preview, pointer, nativeSidePanel, realAccountPages: false, proxySettingsChanged: false, sourceOnlyVersion: '0.4.14' };
};
