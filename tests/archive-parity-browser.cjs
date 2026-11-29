'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

// This module runs only after browser-smoke's isolated in-memory Chrome adapter
// is ready. Layout and keyboard behavior are the browser's real implementations.
module.exports = async function archiveParity({ command, evaluate, waitFor, shot, click, root, output, results = [] }) {
  const report = {
    passed: false,
    startedAt: new Date().toISOString(),
    scope: 'Independent headless Edge panel; real DOM/layout and CDP keyboard events, with the existing in-memory Chrome adapter for tab and grouping calls.',
    geometry: [], keyboard: [], resize: [], navigation: [], screenshots: [], checks: []
  };
  const suffix = '-abcd-4000-8000-123456789abc';
  const small = [
    { id: `chatgpt:61000001${suffix}`, kind: 'chatgpt', url: `https://chatgpt.com/c/61000001${suffix}`, title: '短会话' },
    { id: `chatgpt:61000002${suffix}`, kind: 'chatgpt', url: `https://chatgpt.com/c/61000002${suffix}`, title: '这是一条用于验证正常收藏与已移除会话在窄侧栏和宽侧栏中都保持相同两行标题及内容高度的长标题' },
    { id: `codex:61000003${suffix}`, kind: 'codex', url: `codex://threads/61000003${suffix}`, title: '本机会话' }
  ].map((item, index) => ({ ...item, categoryId: 'parity', projectId: null, createdAt: 100 - index, updatedAt: 100 - index }));
  const smallArchive = small.map((item, index) => ({
    id: `archive:${62000001 + index}${suffix}`, title: item.title, url: item.url,
    categoryName: 'UI测试', removedAt: 1000 - index
  }));
  let revision = 0;
  const setViewport = async width => {
    await command('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false });
    await settle();
  };
  const settle = async () => evaluate(`new Promise(resolve => {
    let remaining = 5;
    const frame = () => remaining-- ? requestAnimationFrame(frame) : resolve(true);
    requestAnimationFrame(frame);
  })`);
  const screenshot = async name => { await shot(name); report.screenshots.push(name); };
  const passed = name => { report.checks.push(name); results.push(name); };
  const archiveLink = index => `.archived-bookmark[data-archive-index="${index}"] .bookmark-link`;
  const keys = { Tab: 9, Home: 36, End: 35, PageDown: 34, PageUp: 33, ArrowDown: 40, ArrowUp: 38 };
  async function press(key, shift = false) {
    const details = { key, code: key, windowsVirtualKeyCode: keys[key], nativeVirtualKeyCode: keys[key], modifiers: shift ? 8 : 0 };
    await command('Input.dispatchKeyEvent', { type: 'keyDown', ...details });
    await command('Input.dispatchKeyEvent', { type: 'keyUp', ...details });
    await settle();
  }
  async function seed(large = false) {
    await click('#filter-all');
    const archive = large ? `Array.from({length:10000}, (_, index) => ({
      id:'archive:'+String(index+1).padStart(8,'0')+'${suffix}',
      title:index%2 ? '归档 '+index+'：标题会随侧栏宽度换行' : '归档 '+index,
      url:'https://chatgpt.com/c/'+String(index+1).padStart(8,'0')+'${suffix}',
      categoryName:'UI测试', removedAt:1000000-index
    }))` : JSON.stringify(smallArchive);
    const currentRevision = `archive-parity-${++revision}`;
    await evaluate(`(async () => {
      testTabs=[]; testTabCalls=[]; testTabError=''; testActiveTabs=[]; testFocusedWindow=1;
      chrome.tabs.onRemoved.emit(999999);
      await chrome.storage.local.set({
        sessionBookmarks:{version:2,categories:[{id:'parity',name:'UI测试'}],projects:[],bookmarks:${JSON.stringify(large ? [] : small)},archiveRevision:${JSON.stringify(currentRevision)}},
        sessionBookmarksRemoved:{version:1,archiveRevision:${JSON.stringify(currentRevision)},archive:${archive}},
        sessionBookmarksRemovedPending:null
      });
    })()`);
    await waitFor(`document.querySelector('#list-count').textContent === '${large ? 0 : small.length}' && document.querySelector('#list-title').textContent === '全部收藏'`);
    await settle();
  }
  async function showArchive(count) {
    await click('#filter-removed');
    await waitFor(`document.querySelector('#list-count').textContent === '${count}' && document.querySelectorAll('.archived-bookmark').length > 0`);
    await settle();
  }
  async function geometry() {
    return evaluate(`(() => {
      return [...document.querySelectorAll('#bookmark-list .bookmark')].map(row => {
        const box=row.getBoundingClientRect(), link=row.querySelector('.bookmark-link');
        const rect=node=>{if(!node)return null;const r=node.getBoundingClientRect();return {left:r.left-box.left,top:r.top-box.top,width:r.width,height:r.height};};
        const title=row.querySelector('.bookmark-title'),meta=row.querySelector('.bookmark-meta');
        return {url:link.getAttribute('href'),title:title.textContent,height:box.height,width:box.width,
          link:rect(link),icon:rect(row.querySelector('.source-icon')),titleBox:rect(title),metaBox:rect(meta),close:rect(row.querySelector('.close-tab')),
          meta:meta.textContent,styles:{align:getComputedStyle(link).alignItems,titleFont:getComputedStyle(title).font,
            metaFont:getComputedStyle(meta).font,titleClamp:getComputedStyle(title).webkitLineClamp}};
      });
    })()`);
  }
  async function snapshot() {
    return evaluate(`(() => {
      const list=document.querySelector('#bookmark-list'),box=list.getBoundingClientRect();
      const active=document.activeElement,activeRow=active?.closest('.archived-bookmark');
      const rows=[...list.querySelectorAll('.archived-bookmark')].map(row=>{
        const r=row.getBoundingClientRect();return {index:Number(row.dataset.archiveIndex),id:row.dataset.archiveId,
          top:r.top,bottom:r.bottom,height:r.height,offset:r.top-box.top};
      }).sort((a,b)=>a.index-b.index);
      const visible=rows.filter(row=>row.bottom>box.top+.5&&row.top<box.bottom-.5);
      return {scrollTop:list.scrollTop,scrollHeight:list.scrollHeight,clientHeight:list.clientHeight,documentFocused:document.hasFocus(),
        viewport:{top:box.top,bottom:box.bottom},gap:parseFloat(getComputedStyle(list).getPropertyValue('--row-gap'))||0,
        domCount:rows.length,rows,firstVisible:visible[0]||null,lastVisible:visible.at(-1)||null,
        focus:activeRow?{index:Number(activeRow.dataset.archiveIndex),id:activeRow.dataset.archiveId,
          control:active.matches('.close-tab')?'close':active.matches('.bookmark-link')?'link':active.tagName}:null,
        overflow:document.documentElement.scrollWidth>innerWidth+1};
    })()`);
  }
  function checkWindow(value, label) {
    assert.ok(value.domCount > 0 && value.domCount < 80, `${label}: bounded DOM (${value.domCount})`);
    assert.equal(value.overflow, false, `${label}: no horizontal overflow`);
    assert.ok(value.firstVisible, `${label}: visible rows are populated`);
    for (let index = 1; index < value.rows.length; index++) {
      const previous = value.rows[index - 1], current = value.rows[index];
      assert.ok(current.top >= previous.bottom - 0.75, `${label}: rows ${previous.index}/${current.index} overlap`);
      if (current.index === previous.index + 1)
        assert.ok(Math.abs(current.top - previous.bottom - value.gap) <= 0.75,
          `${label}: unexpected gap at ${current.index}: ${current.top - previous.bottom}`);
    }
  }
  function checkFocusedVisible(value, label) {
    checkWindow(value, label);
    assert.ok(value.focus, `${label}: an archive control has focus`);
    const focused = value.rows.find(row => row.index === value.focus.index);
    assert.ok(focused && focused.top >= value.viewport.top - 1 && focused.bottom <= value.viewport.bottom + 1,
      `${label}: focused item ${value.focus.index} is fully visible`);
  }
  const near = (left, right, label) => assert.ok(Math.abs(left - right) <= 0.75, `${label}: ${left} vs ${right}`);

  try {
    report.version = JSON.parse(await fs.readFile(path.join(root, 'manifest.json'), 'utf8')).version;
    await evaluate(`(() => {
      globalThis.archiveParityGroups=[];
      const original=chrome.runtime.sendMessage.bind(chrome.runtime);
      chrome.runtime.sendMessage=async message=>{
        if(message.action==='group-created-tab') archiveParityGroups.push(structuredClone(message));
        return original(message);
      };
    })()`);
    await seed();

    for (const width of [260, 380, 520]) {
      await setViewport(width);
      await click('#filter-all'); await settle();
      const normal = await geometry();
      assert.equal(normal.length, small.length);
      await screenshot(`archive-normal-${width}.png`);
      await showArchive(smallArchive.length);
      const archived = await geometry();
      assert.equal(archived.length, small.length);
      for (const expected of normal) {
        const actual = archived.find(row => row.url === expected.url);
        assert.ok(actual, `${width}: matching archive row ${expected.url}`);
        for (const field of ['height', 'width']) near(actual[field], expected[field], `${width} ${expected.title} ${field}`);
        for (const field of ['link', 'icon', 'titleBox', 'metaBox', 'close']) {
          if (expected[field] === null) { assert.equal(actual[field], null); continue; }
          for (const dimension of ['left', 'top', 'width', 'height'])
            near(actual[field][dimension], expected[field][dimension], `${width} ${expected.title} ${field}.${dimension}`);
        }
        assert.equal(actual.meta, expected.meta, `${width}: source/category subtitle`);
        assert.deepEqual(actual.styles, expected.styles, `${width}: shared text styles`);
      }
      const short = archived.find(row => row.title === small[0].title), long = archived.find(row => row.title === small[1].title);
      assert.ok(long.titleBox.height > short.titleBox.height + 10, `${width}: long title really wraps to two lines`);
      assert.ok(long.height > short.height + 10, `${width}: row height follows its content`);
      assert.equal(await evaluate(`document.querySelectorAll('.archived-bookmark .reply-marker').length`), 0);
      checkWindow(await snapshot(), `small ${width}`);
      await screenshot(`archive-removed-${width}.png`);
      report.geometry.push({ width, normal, archived });
    }
    passed('Archive rows match normal short/two-line/Codex geometry at 260, 380 and 520 px');

    await setViewport(380);
    await seed(true);
    await showArchive(10000);
    checkWindow(await snapshot(), 'large initial');
    await evaluate(`document.querySelector(${JSON.stringify(archiveLink(0))}).focus({preventScroll:true})`);
    await press('End');
    let value = await snapshot();
    checkFocusedVisible(value, 'End'); assert.equal(value.focus.index, 9999);
    report.keyboard.push({ key: 'End', ...value });
    await screenshot('archive-large-end.png');
    await press('Home');
    value = await snapshot(); checkFocusedVisible(value, 'Home'); assert.equal(value.focus.index, 0);
    report.keyboard.push({ key: 'Home', ...value });
    await press('PageDown');
    const firstPage = await snapshot(); checkFocusedVisible(firstPage, 'PageDown 1'); assert.ok(firstPage.focus.index > 1);
    report.keyboard.push({ key: 'PageDown', ...firstPage });
    await press('PageDown');
    const secondPage = await snapshot(); checkFocusedVisible(secondPage, 'PageDown 2'); assert.ok(secondPage.focus.index > firstPage.focus.index);
    report.keyboard.push({ key: 'PageDown', ...secondPage });
    await press('PageUp');
    value = await snapshot(); checkFocusedVisible(value, 'PageUp'); assert.ok(value.focus.index < secondPage.focus.index);
    report.keyboard.push({ key: 'PageUp', ...value });
    passed('10,000-entry archive supports Home/End/pixel-based page navigation with fewer than 80 DOM rows');

    // Keep a real focused row while scrolling far away; intermediate records
    // must stay virtual and restoring focus must not pull the viewport back.
    await press('Home');
    await evaluate(`document.querySelector('#bookmark-list').scrollTop=document.querySelector('#bookmark-list').scrollHeight*.72`);
    await settle();
    value = await snapshot(); checkWindow(value, 'offscreen focus');
    assert.equal(value.focus.index, 0);
    assert.ok(value.firstVisible.index > 1000, 'manual scroll remains far from the focused first row');
    assert.ok(value.rows.some(row => row.index === 0), 'offscreen focused row remains mounted');
    report.offscreenFocus = value;
    await screenshot('archive-offscreen-focus.png');
    passed('A far offscreen focused row stays mounted without rendering the intervening history or reversing the scroll');

    // Resize from a real mid-list viewport. Medium titles change between one
    // and two lines across these widths, exercising measured-height invalidation.
    for (const width of [260, 520, 380]) {
      const before = await snapshot(), anchor = before.firstVisible;
      await setViewport(width);
      const after = await snapshot(); checkWindow(after, `resized ${width}`);
      const retained = after.rows.find(row => row.id === anchor.id);
      assert.ok(retained, `resized ${width}: previous visible anchor remains in the window`);
      near(retained.offset, anchor.offset, `resized ${width}: anchor offset`);
      report.resize.push({ width, anchorBefore: anchor, anchorAfter: retained, after });
      await screenshot(`archive-large-middle-${width}.png`);
    }
    const narrowRows = report.resize[0].after.rows, wideRows = report.resize[1].after.rows;
    assert.ok(narrowRows.some(row => wideRows.some(other => other.id === row.id && Math.abs(other.height - row.height) > 10)),
      'resize scenario actually changes at least one measured row height');
    passed('Narrow/wide resize invalidates measured heights while preserving a mid-list scroll anchor and consistent gaps');

    await press('Home');
    await evaluate(`(() => {
      testTabs=[0,1].map(index=>({id:201+index,windowId:1,active:false,
        url:'https://chatgpt.com/c/'+String(index+1).padStart(8,'0')+'${suffix}'}));
      testTabs.forEach(tab=>chrome.tabs.onCreated.emit(tab));
    })()`);
    await waitFor(`!document.querySelector('.archived-bookmark[data-archive-index="0"] .close-tab').disabled && !document.querySelector('.archived-bookmark[data-archive-index="1"] .close-tab').disabled`);
    await evaluate(`document.querySelector(${JSON.stringify(archiveLink(0))}).focus({preventScroll:true})`);
    await press('Tab');
    value = await snapshot(); assert.deepEqual(value.focus, { index: 0, id: `archive:00000001${suffix}`, control: 'close' });
    report.keyboard.push({ key: 'Tab to close', focus: value.focus });
    await press('Tab');
    value = await snapshot(); assert.equal(value.focus.index, 1); assert.equal(value.focus.control, 'link');
    report.keyboard.push({ key: 'Tab to next row', focus: value.focus });
    await press('Tab', true);
    value = await snapshot(); assert.equal(value.focus.index, 0); assert.equal(value.focus.control, 'close');
    report.keyboard.push({ key: 'Shift+Tab back', focus: value.focus });
    await press('End');
    await evaluate(`(() => {
      globalThis.archiveParityTabExit=null;
      document.addEventListener('keydown', event => {
        archiveParityTabExit={key:event.key,prevented:event.defaultPrevented};
      }, {once:true});
    })()`);
    await press('Tab');
    value = await snapshot();
    assert.deepEqual(await evaluate('archiveParityTabExit'), { key: 'Tab', prevented: false }, 'final Tab is left to native focus navigation');
    assert.ok(value.focus === null || value.focus.index !== 9999 || !value.documentFocused, 'Tab from the final record exits the archive or page');
    passed('Native Tab reaches enabled close controls; cross-row Tab/Shift+Tab and final-row exit preserve keyboard order');

    await seed(); await showArchive(smallArchive.length);
    const targetURL = small[0].url, targetSelector = archiveLink(0);
    const contentBefore = await evaluate('readTestContent()');
    for (const [name, tab] of [
      ['cross-window', { id: 501, windowId: 8, active: false, url: targetURL }],
      ['pending-navigation', { id: 502, windowId: 9, active: false, url: 'about:blank', pendingUrl: targetURL }]
    ]) {
      await evaluate(`(() => {testTabs=[${JSON.stringify(tab)}];testTabCalls=[];archiveParityGroups=[];chrome.tabs.onCreated.emit(testTabs[0]);})()`);
      await click(targetSelector);
      await waitFor(`testTabCalls.some(call=>call[0]==='focus'&&call[1]===${tab.windowId})`);
      const calls = await evaluate('structuredClone(testTabCalls)');
      assert.equal(calls.filter(call => call[0] === 'create').length, 0, `${name}: existing tab reused`);
      assert.ok(calls.some(call => call[0] === 'update' && call[1] === tab.id && call[2].active === true));
      assert.ok(calls.some(call => call[0] === 'focus' && call[1] === tab.windowId && call[2].focused === true));
      assert.equal(await evaluate('archiveParityGroups.length'), 0, `${name}: reuse does not invoke new-tab grouping`);
      report.navigation.push({ name, calls });
    }
    await evaluate(`(() => {
      testTabs=[];testTabCalls=[];archiveParityGroups=[];chrome.tabs.onRemoved.emit(502);
      const link=document.querySelector(${JSON.stringify(targetSelector)});link.click();link.click();
    })()`);
    await waitFor(`archiveParityGroups.length===1 && testTabCalls.filter(call=>call[0]==='create').length===1`);
    await settle();
    const created = await evaluate('({calls:structuredClone(testTabCalls),groups:structuredClone(archiveParityGroups)})');
    assert.equal(created.calls.filter(call => call[0] === 'create').length, 1, 'repeated UI clicks create one tab');
    assert.equal(created.groups.length, 1, 'the normal group-created-tab callback is reached once');
    assert.deepEqual(created.calls.find(call => call[0] === 'create')[1], { url: targetURL, active: true });
    assert.equal(created.groups[0].channel, 'session-bookmarks');
    assert.equal(created.groups[0].payload.createdURL, targetURL);
    assert.equal(created.groups[0].payload.tabId, 99);
    report.navigation.push({ name: 'repeated-click-create-and-group', ...created });
    assert.deepEqual(await evaluate('readTestContent()'), contentBefore, 'opening archived records does not change active bookmarks');
    assert.equal(await evaluate(`chrome.storage.local.get('sessionBookmarksRemoved').then(value=>value.sessionBookmarksRemoved.archive.length)`), smallArchive.length);
    passed('Archived ChatGPT clicks reuse cross-window and pending tabs, coalesce creation and reach the existing grouping callback without changing stored history');

    report.passed = true;
  } catch (error) {
    report.failure = { message: error.message, stack: error.stack };
    try { report.failure.layout = await snapshot(); } catch {}
    try { await screenshot('archive-parity-failure.png'); } catch {}
    throw error;
  } finally {
    report.finishedAt = new Date().toISOString();
    await fs.writeFile(path.join(output, 'archive-parity-report.json'), JSON.stringify(report, null, 2));
  }
  return report;
};
