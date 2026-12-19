'use strict';
const assert = require('node:assert/strict');
module.exports = async ({ command, evaluate, waitFor, shot, viewport, layout, click, mouseClick, drag, results }) => {
  await evaluate(`(() => {
    let s=BookmarkModel.emptyState();
    for(const id of ['a','b']) s=BookmarkModel.createCategory(s,{id,name:id==='a'?'类别甲':'类别乙'});
    for(let i=0;i<6;i++) s=BookmarkModel.addBookmark(s,{url:'https://chatgpt.com/c/'+String(i).padStart(8,'0')+'-abcd-4000-8000-123456789abc',title:'会话标题 '+i,categoryId:'a'},i);
    const ids=s.bookmarks.map(b=>b.id).reverse();
    s=BookmarkModel.createProject(s,{id:'p',name:'项目内三态',sourceId:ids[0],targetId:ids[1]});
    s=BookmarkModel.joinProject(s,{id:ids[2],projectId:'p'});
    testTabs=[{id:10,windowId:1,active:true,url:s.bookmarks.find(b=>b.id===ids[2]).url},
      {id:11,windowId:1,active:false,url:s.bookmarks.find(b=>b.id===ids[1]).url},
      {id:12,windowId:2,active:true,url:s.bookmarks.find(b=>b.id===ids[5]).url},
      {id:13,windowId:2,active:false,url:s.bookmarks.find(b=>b.id===ids[4]).url}];
    testFocusedWindow=1;testActiveTabs=testTabs;chrome.tabs.onUpdated.emit();return setTestRaw(s);
  })()`);
  await click('#filter-all'); await waitFor('document.querySelectorAll(".bookmark").length===6 && document.querySelectorAll(".tab-open").length===4');
  const item = n => `[data-bookmark-id="chatgpt:${String(n).padStart(8,'0')}-abcd-4000-8000-123456789abc"]`;
  for(const width of [260,320,380,520]) {
    await viewport(width,800); await layout();
    assert.deepEqual(await evaluate(`(() => {
      const search=document.querySelector('.search').getBoundingClientRect(), actions=document.querySelector('.add-actions').getBoundingClientRect(), categories=document.querySelector('.categories');
      return [actions.top-search.bottom,categories.getBoundingClientRect().top-actions.bottom,getComputedStyle(categories).paddingTop,
        ...['search','add-current','add-codex','settings-toggle'].map(id=>getComputedStyle(document.getElementById(id)).fontSize),document.querySelector('#search').getBoundingClientRect().height];
    })()`),[8,11,'4px','15px','15px','15px','15px',44]);
    assert.deepEqual(await evaluate(`(() => {const list=document.querySelector('#category-list').getBoundingClientRect(), rows=[...document.querySelectorAll('.category-row')].map(n=>n.getBoundingClientRect());return [list.left,innerWidth-list.right,rows[0].width===rows[1].width,getComputedStyle(document.querySelector('.section-label')).paddingLeft];})()`),[width<=340?8:12,width<=340?8:12,true,'6px']);
    assert.deepEqual(await evaluate(`(() => {const header=document.querySelector('.section-label'), categories=document.querySelector('.categories');return [getComputedStyle(header).paddingBottom,getComputedStyle(categories).paddingBottom,getComputedStyle(header).top,getComputedStyle(document.querySelector('.category-button')).fontSize,document.querySelector('.category-button').getBoundingClientRect().height];})()`),['0px','4px','0px','15.5px',36]);
    assert.equal(await evaluate('document.querySelectorAll(".source-icon").length'),6);
    assert.equal(await evaluate(`Array.from(document.querySelectorAll('.source-icon')).every(n=>n.getBoundingClientRect().width===(n.closest('.session-project')?22:24) && n.querySelector('svg').getBoundingClientRect().width===16 && getComputedStyle(n).cursor==='pointer')`),true);
    assert.equal(await evaluate(`Array.from(document.querySelectorAll('.bookmark,.session-project,#bookmark-list')).every(n=>n.scrollWidth<=n.clientWidth && n.getBoundingClientRect().left>=0 && n.getBoundingClientRect().right<=innerWidth)`), true);
    for(const focused of [1,2]) {
      await evaluate(`testFocusedWindow=${focused};chrome.windows.onFocusChanged.emit()`);
      await waitFor(`document.querySelector('${item(focused===1?2:5)}').classList.contains('tab-active')`);
      await waitFor(`getComputedStyle(document.querySelector('${item(focused===1?2:5)}')).backgroundColor==='rgb(255, 247, 138)'`);
      const hoverPoint = await evaluate(`(() => {const link=document.querySelector('${item(focused===1?2:5)} .bookmark-link');link.focus({preventScroll:true});const r=link.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};})()`);
      await command('Input.dispatchMouseEvent',{type:'mouseMoved',...hoverPoint});
      assert.equal(await evaluate(`getComputedStyle(document.querySelector('${item(focused===1?2:5)}')).backgroundColor`),'rgb(255, 247, 138)');
      const styles = await evaluate(`Array.from(document.querySelectorAll('.bookmark')).map(n=>({
        id:n.dataset.bookmarkId,open:n.classList.contains('tab-open'),active:n.classList.contains('tab-active'),
        transform:getComputedStyle(n).transform,background:getComputedStyle(n).backgroundColor,
        title:getComputedStyle(n.querySelector('.bookmark-title')).fontSize,line:getComputedStyle(n.querySelector('.bookmark-title')).lineHeight,
        meta:getComputedStyle(n.querySelector('.bookmark-meta')).marginTop,
        horizontal:getComputedStyle(n.querySelector('.bookmark-link')).paddingLeft,
        projectInsets:n.closest('.session-project') ? (() => {
          const row=n.getBoundingClientRect(), project=n.closest('.session-project').getBoundingClientRect();
          return [row.left-project.left,project.right-row.right];
        })() : null,
        buttons:[...n.querySelectorAll('.icon-button')].map(b=>({width:b.getBoundingClientRect().width,height:b.getBoundingClientRect().height})),
        pointer:getComputedStyle(n.querySelector('.bookmark-link')).cursor
      }))`);
      for(const s of styles) {
        assert.equal(s.transform, s.open && !s.projectInsets ? 'matrix(1, 0, 0, 1, -3, 0)' : 'none');
        if(s.open && s.projectInsets) {
          const [left,right]=s.projectInsets;
          assert.ok(left>0 && Math.abs(left-right)<0.25, `project outline insets: ${left}, ${right}`);
        }
        if(s.active) assert.equal(s.background,'rgb(255, 247, 138)');
        assert.equal(s.title,'15px'); assert.equal(s.line,'21.75px'); assert.equal(s.meta,'1px');
        assert.equal(s.horizontal,s.projectInsets?'6px':'10px'); assert.equal(s.pointer,'pointer');
        assert.ok(s.buttons.every(b=>b.width===42 && b.height>=44));
      }
      await shot(`feedback-${width}-window-${focused}.png`);
    }
    assert.equal(await evaluate('getComputedStyle(document.querySelector(".category-button")).cursor'),'pointer');
    for(const n of [0,1,2,3,4,5]) {
      await mouseClick(`${item(n)} [aria-label^="编辑收藏"]`);
      assert.equal(await evaluate('document.querySelector("#editor").open'),true);
      await layout();
      assert.equal(await evaluate(`Array.from(document.querySelectorAll('#editor input,#editor select,#editor button:not(.icon-button)')).every(n=>getComputedStyle(n).fontSize==='16px')`),true);
      await click('#cancel-button');
    }
    await click('[data-category-id=a] [aria-label^="编辑类别"]');
    assert.equal(await evaluate('getComputedStyle(document.querySelector("#category-menu button")).fontSize'),'16px');
    assert.equal(await evaluate('document.querySelector("#category-menu").getBoundingClientRect().right<=innerWidth'),true);
    await evaluate('document.querySelector("#category-menu").hidePopover()');
    await click('[data-project-id=p] [aria-label^="编辑项目"]');
    assert.equal(await evaluate('getComputedStyle(document.querySelector("#project-menu button")).fontSize'),'16px');
    await evaluate('document.querySelector("#project-menu").hidePopover()');
    await click('#settings-toggle'); await layout();
    assert.equal(await evaluate('Array.from(document.querySelectorAll("#settings button")).every(n=>getComputedStyle(n).fontSize===getComputedStyle(document.querySelector("#add-current")).fontSize)'),true);
    await click('#settings-close');
    assert.equal(await evaluate('getComputedStyle(document.querySelector("#search")).fontSize'),'15px');
  }
  // The focused-window highlight differs from the saved-state button, which belongs to window 1.
  await waitFor('document.querySelector("#add-current").title==="此页面已收藏"');
  const before = await evaluate('readTestState()'); await mouseClick('#add-current');
  assert.equal(await evaluate('document.querySelector("#editor").open'),false);
  assert.equal(await evaluate('document.querySelector("#add-current").disabled'),false);
  assert.equal(await evaluate('getComputedStyle(document.querySelector("#add-current")).backgroundColor'),'rgb(238, 238, 238)');
  assert.deepEqual(await evaluate('readTestState()'),before);
  await evaluate(`testTabs[0].url='https://chatgpt.com/c/aaaaaaaa-abcd-4000-8000-123456789abc';chrome.tabs.onUpdated.emit()`);
  await waitFor('document.querySelector("#add-current").getAttribute("aria-disabled")==="false"');
  await click('[data-category-id=a] .category-button'); await click('#add-current');
  assert.equal(await evaluate('document.querySelector("[name=category]").value'),'a');
  await evaluate('document.querySelector("[name=category]").value="b"'); await click('#save-button');
  await waitFor('document.querySelector("#add-current").title==="此页面已收藏"');
  assert.equal(await evaluate('readTestState().bookmarks[0].categoryId'),'b');
  await evaluate('testDispatch("remove",{id:readTestState().bookmarks[0].id})');
  await waitFor('document.querySelector("#add-current").getAttribute("aria-disabled")==="false"');
  await evaluate(`testTabs[0].url='https://chatgpt.com/c/00000002-abcd-4000-8000-123456789abc';chrome.tabs.onActivated.emit()`);
  await waitFor('document.querySelector("#add-current").title==="此页面已收藏"');
  // Translation is included in target bounds; fusion and detach still use the actual row/title.
  await click('#filter-all');
  await drag(`${item(2)} .bookmark-title`, 'main');
  assert.equal(await evaluate(`readTestState().bookmarks.find(b=>b.id.endsWith('00000002-abcd-4000-8000-123456789abc')).projectId`),null);
  await drag(`${item(2)} .bookmark-title`, item(4));
  assert.equal(await evaluate('document.querySelector("#dialog-title").textContent'),'新建项目');
  await click('#cancel-button');
  results.push('Feedback UI at 260/320/380/520 px: project/standalone cards, #fff78a active state, no overflow, 44px action height; search/settings row above actions, 15px font and 8px action gap; settings share the 15px action font; dialog inputs/other menus 16px; category padding 4px top/bottom and symmetric sides');
  results.push('Window-local saved button retains tooltip/focus and is a no-op; SPA/storage changes refresh it; capture defaults to selected category with manual override; translated title drag supports detach and fusion');
};
