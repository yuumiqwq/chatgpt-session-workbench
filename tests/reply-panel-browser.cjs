'use strict';
const assert = require('node:assert/strict');
module.exports = async ({ evaluate, waitFor, shot, viewport, layout, click, results }) => {
  await evaluate(`(() => {
    let s=BookmarkModel.emptyState();
    const names=['工作流优化','学习与研究','资料整理','编程练习','较长类别名称的显示检查'];
    for(let i=0;i<5;i++)s=BookmarkModel.createCategory(s,{id:'reply-'+i,name:names[i]});
    for(let i=0;i<18;i++) {
      const categoryId='reply-'+(i<1?0:i<3?1:i<15?4:i===15?2:3);
      s=BookmarkModel.addBookmark(s,{url:'https://chatgpt.com/c/'+String(i).padStart(8,'0')+'-abcd-4000-8000-123456789abc',title:['检索流程与会话组织','课程研究资料','工具调用与使用记录'][i%3],categoryId},i);
      if(i<15) s=BookmarkModel.observeReply(s,{id:s.bookmarks[0].id,author:'assistant',phase:'complete',messageId:'a'+i,userMessageId:'u'+i,userMessageIds:['u'+i],observedAt:100,baseRevision:0});
      if(i===15) s=BookmarkModel.observeReply(s,{id:s.bookmarks[0].id,author:'assistant',phase:'awaiting_permission',messageId:'a'+i,userMessageId:'u'+i,userMessageIds:['u'+i],observedAt:100,baseRevision:0});
    }
    const ids=s.bookmarks.map(b=>b.id).reverse();
    s=BookmarkModel.createProject(s,{id:'reply-project',name:'研究项目',sourceId:ids[1],targetId:ids[2]});
    s=BookmarkModel.addBookmark(s,{url:'codex://threads/aaaaaaaa-abcd-4000-8000-123456789abc',title:'桌面会话',categoryId:'reply-2'},1);
    globalThis.replyTarget=s.bookmarks.find(b=>b.id===ids[0]);
    testTabs=[{id:200,windowId:1,index:1,url:replyTarget.url,active:true},{id:201,windowId:2,index:0,url:replyTarget.url},
      {id:202,windowId:1,index:2,url:s.bookmarks.find(b=>b.id===ids[1]).url},{id:203,windowId:1,index:3,url:s.bookmarks.find(b=>b.id===ids[2]).url},
      {id:204,windowId:1,index:4,url:'https://example.com'}];
    testFocusedWindow=1;testActiveTabs=testTabs;chrome.tabs.onUpdated.emit();return setTestRaw(s);
  })()`);
  await click('#filter-all'); await waitFor(`document.querySelectorAll('.reply-marker').length===16 && document.querySelectorAll('.tab-open').length===3`);
  assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('.category-row')).map(n=>n.querySelector('.reply-count')?.textContent||'0')`), ['1','2','0','0','12']);
  assert.equal(await evaluate(`document.querySelector('#list-count').textContent`), '19');
  assert.equal(await evaluate(`document.querySelector('[data-bookmark-id^="codex:"] .close-tab')`), null);
  for (const width of [260,320,380,520]) {
    await viewport(width,800); await layout();
    await evaluate(`document.querySelector('#search').focus({preventScroll:true});document.querySelector('#bookmark-list').scrollTop=0`);
    assert.equal(await evaluate(`Array.from(document.querySelectorAll('.category-name')).every(n=>n.getBoundingClientRect().width>=28 && n.parentElement.getAttribute('aria-label')===n.textContent && / 个会话待你回复$/.test(n.parentElement.title))`),true);
    assert.equal(await evaluate(`Array.from(document.querySelectorAll('.reply-count')).every(n=>{const a=n.previousElementSibling.getBoundingClientRect(),b=n.getBoundingClientRect(),p=n.parentElement.getBoundingClientRect();return a.right<=b.left && b.left-a.right<=4.1 && b.right<=p.right && b.width<24;})`),true);
    assert.equal(await evaluate(`Array.from(document.querySelectorAll('.reply-marker')).every(n=>{
      const permission=n.classList.contains('permission-marker'), css=getComputedStyle(n);
      return n.getBoundingClientRect().height===17 && css.fontSize==='17px' && css.lineHeight==='17px' &&
        n.textContent===(permission?'?':'!') && n.getAttribute('title')==='' && n.getAttribute('aria-label')===(permission?'等待权限确认':'待你回复') &&
        css.color===(permission?'rgb(39, 128, 69)':'rgb(201, 44, 44)');
    })`),true);
    assert.equal(await evaluate(`Array.from(document.querySelectorAll('.close-tab')).every(n=>{
      const detail=n.previousElementSibling,a=detail.getBoundingClientRect(),b=n.getBoundingClientRect();
      return detail.getAttribute('aria-label').startsWith('编辑收藏：') && !n.nextElementSibling &&
        a.right<=b.left && b.left-a.right<=1.1 && b.right<=n.parentElement.getBoundingClientRect().right;
    })`),true);
    assert.equal(await evaluate(`Array.from(document.querySelectorAll('.bookmark + .bookmark')).every(n=>Math.abs(n.getBoundingClientRect().top-n.previousElementSibling.getBoundingClientRect().bottom-4)<.1)`),true);
    await shot(`reply-layout-${width}.png`);
  }
  const before = await evaluate('readTestState()');
  const target = '[data-bookmark-id="chatgpt:00000000-abcd-4000-8000-123456789abc"]';
  await evaluate('testTabCalls=[]'); await click(`${target} .close-tab`);
  await waitFor(`!testTabs.some(t=>t.id===200)`); assert.deepEqual(await evaluate(`testTabCalls.filter(c=>c[0]==='remove')`),[['remove',200]]);
  await click(`${target} .close-tab`); await waitFor(`document.querySelector('${target} .close-tab').disabled`);
  assert.deepEqual(await evaluate(`testTabs.map(t=>t.id)`),[202,203,204]);
  assert.deepEqual(await evaluate('readTestState()'),before);
  assert.equal(await evaluate(`document.querySelector('${target} .reply-marker').getAttribute('title')`),'');
  await evaluate(`testDispatch('move',{id:replyTarget.id,categoryId:'reply-1'})`);
  await waitFor(`document.querySelector('[data-category-id=reply-1] .reply-count').textContent==='3'`);
  assert.equal(await evaluate(`document.querySelector('[data-category-id=reply-0] .reply-count')`),null);
  await evaluate(`testDispatch('remove',{id:replyTarget.id})`);
  await waitFor(`document.querySelector('[data-category-id=reply-1] .reply-count').textContent==='2'`);
  const member = await evaluate(`readTestState().bookmarks.find(b=>b.projectId==='reply-project').id`);
  await evaluate(`testDispatch('reply-observe',{id:${JSON.stringify(member)},author:'user',phase:'complete',messageId:'new-user',userMessageId:'new-user',userMessageIds:[readTestState().bookmarks.find(b=>b.id===${JSON.stringify(member)}).replyState.userMessageId,'new-user'],observedAt:200,baseRevision:1})`);
  await waitFor(`document.querySelector('[data-category-id=reply-1] .reply-count').textContent==='1'`);
  results.push('Reply UI screenshots 260/320/380/520: counts 1/2/12 exclude green ?, green ? and red ! share 17px marker geometry; details precede rightmost close; shared 4px card gaps; mock close removes exactly current-window then duplicate tab, retains bookmark/pending; moves/deletion/replies update category counts; no Codex close');
};
