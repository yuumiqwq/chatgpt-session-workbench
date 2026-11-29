'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

module.exports = async ({ command, evaluate, waitFor, shot, click, results, output }) => {
  const measurements = [];
  await click('#filter-all');
  for (const count of [5, 2]) {
    await evaluate(`(() => {
      let s=BookmarkModel.emptyState();
      const names=['工作流优化','学习与研究','资料整理','编程练习','较长类别名称的显示检查'];
      for(let i=0;i<${count};i++) s=BookmarkModel.createCategory(s,{id:'spacing-'+i,name:names[i]});
      s=BookmarkModel.addBookmark(s,{url:'https://chatgpt.com/c/12345678-abcd-4000-8000-123456789abc',title:'会话收藏布局检查',categoryId:'spacing-0'},1);
      return setTestRaw(s);
    })()`);
    await waitFor(`document.querySelectorAll('.category-row').length === ${count}`);
    // Device scale exercises fractional/high-DPI rasterization, not independent tab zoom.
    for (const scale of [1, 1.25, 2]) for (const width of [260, 320, 380, 520]) {
      await command('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: scale, mobile: false });
      const m = await evaluate(`(() => {
        const rect=s=>document.querySelector(s).getBoundingClientRect();
        const nav=rect('.categories'), header=rect('.section-label'), grid=rect('#category-list');
        const rows=[...document.querySelectorAll('.category-row')].map(n=>n.getBoundingClientRect());
        const action=rect('#add-current'), search=rect('.search'), filters=rect('.category-filters');
        const newChat=rect('#new-chat'), newCategory=rect('#new-category');
        const headingCSS=getComputedStyle(document.querySelector('.list-heading'));
        const toolsCSS=getComputedStyle(document.querySelector('.tools')), navCSS=getComputedStyle(document.querySelector('.categories')),
          mainCSS=getComputedStyle(document.querySelector('main'));
        return {
          panelTop:action.top, actionHeight:action.height, searchHeight:search.height,
          headerHeight:header.height, rowHeights:rows.map(r=>r.height), rowWidths:rows.map(r=>r.width),
          topInset:header.top-nav.top, bottomInset:nav.bottom-grid.bottom,
          headerGap:grid.top-header.bottom, rowGap:rows.length>2?rows[2].top-rows[0].bottom:null, columnGap:rows[1].left-rows[0].right,
          toolsGap:nav.top-action.bottom-parseFloat(toolsCSS.borderBottomWidth), listGap:newChat.top-nav.bottom-parseFloat(mainCSS.borderTopWidth),
          actionGap:action.top-search.bottom, listHeadingHeight:rect('.list-heading').height,
          sides:[grid.left,innerWidth-grid.right], navHeight:nav.height,
          borders:[toolsCSS.borderBottomWidth,mainCSS.borderTopWidth,navCSS.borderTopWidth,navCSS.borderBottomWidth],
          separatorColors:[toolsCSS.borderBottomColor,mainCSS.borderTopColor],
          fonts:[...document.querySelectorAll('.category-button')].map(n=>getComputedStyle(n).fontSize),
          controlHeights:[newCategory.height,...[...document.querySelectorAll('.category-row button')].map(n=>n.getBoundingClientRect().height)],
          newChat:[newChat.width,newChat.height,newChat.right-newCategory.right,(newChat.left+newChat.width/2)-(newCategory.left+newCategory.width/2)],
          listHeadingPadding:[headingCSS.paddingTop,headingCSS.paddingBottom],
          titleCountGap:rect('#list-count').left-rect('#list-title').right,
          twoColumns:rows[0].top===rows[1].top && rows[0].right<rows[1].left,
          filtersAtRight:filters.left>=rect('.section-label > span').right && filters.right<=newCategory.left && filters.top>=header.top && filters.bottom<=header.bottom,
          overflow:document.documentElement.scrollWidth>innerWidth || [...document.querySelectorAll('.categories,#category-list,.category-row')].some(n=>n.scrollWidth>n.clientWidth),
          rightEdge:Math.max(...rows.map(r=>r.right))
        };
      })()`);
      assert.equal(m.overflow, false); assert.equal(m.twoColumns, true); assert.equal(m.filtersAtRight, true);
      assert.ok(m.rightEdge <= width); assert.deepEqual(m.sides, [width<=340?8:12, width<=340?8:12]);
      assert.ok(m.rowWidths.every(w=>Math.abs(w-m.rowWidths[0])<0.1));
      assert.equal(m.headerHeight, 32); assert.ok(m.headerHeight <= 38);
      assert.ok(m.rowHeights.every(h=>h===36)); assert.ok(m.fonts.every(f=>f==='15.5px'));
      assert.deepEqual(m.controlHeights, [32, ...Array(count*2).fill(36)]);
      assert.deepEqual(m.newChat, [28, 32, 0, 0]); assert.deepEqual(m.listHeadingPadding, ['4px', '4px']);
      assert.equal(m.listHeadingHeight,40); assert.equal(m.actionGap,8);
      assert.ok(Math.abs(m.titleCountGap-8)<0.1);
      assert.deepEqual(m.borders, ['1px', '1px', '0px', '0px']);
      assert.deepEqual(m.separatorColors, ['rgb(222, 222, 222)', 'rgb(222, 222, 222)']);
      assert.deepEqual([m.topInset,m.bottomInset,m.toolsGap,m.listGap], [4,4,10,4]);
      assert.ok(Math.abs(m.topInset-m.bottomInset)<=4); assert.equal(m.headerGap,2);
      assert.equal(m.columnGap,4);
      if (count>2) assert.equal(m.rowGap,2);
      assert.equal(m.actionHeight,44); assert.equal(m.searchHeight,46); assert.equal(m.panelTop,64);
      measurements.push({ count, width, scale, nativeHeader:40, ...m });
      if (scale===1 || (scale===2 && width===380)) await shot(`spacing-${count}-categories-${width}-${scale}x.png`);
    }
  }
  await fs.writeFile(path.join(output, 'spacing-measurements.json'), JSON.stringify(measurements,null,2));
  results.push('Category spacing: 5/2 categories at 260/320/380/520 CSS px and 1/1.25/2 device scale; equal columns, no overflow, 32px category header; 28x32 new-chat button aligned with new-category; 36px rows, 2px row/heading gaps, 4px column gaps and category insets, 10px tools insets and 8px action gap; 4/4px list heading padding, 40px heading height, 64px action top; 1px #dedede separators on tools/main, no category borders');
  return measurements;
};
