'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

// Real production HTML/CSS rendering; the fixture only selects visible/enabled toolbar states.
// No extension installation, account observation, network page or actual bookmark data is used.
module.exports = async ({ command, evaluate, waitFor, shot, root, output, version }) => {
  await command('Page.navigate', { url: pathToFileURL(path.join(root, 'panel.html')).href });
  await waitFor('document.readyState === "complete" && document.querySelector("#empty-text")?.textContent === "还没有收藏"');
  await evaluate('document.fonts.ready.then(() => true)');
  const measurements = [], failures = [];
  for (const width of [260, 320, 340, 380, 480]) {
    await command('Emulation.setDeviceMetricsOverride', { width, height: 600, deviceScaleFactor: 1, mobile: false });
    for (const dots of [true, false]) {
      await evaluate(`(() => {
        document.querySelector('.add-actions').classList.toggle('has-dots', ${dots});
        document.querySelector('#add-dots').hidden = ${!dots};
        for (const id of ['add-current', 'add-codex', 'add-dots']) document.getElementById(id).disabled = false;
      })()`);
      await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
      const measured = await evaluate(`(() => {
        const rect = n => { const r=n.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}; };
        const buttons = ['add-current','add-codex',...(${dots}?['add-dots']:[])].map(id => {
          const n=document.getElementById(id), s=getComputedStyle(n), label=n.querySelector('span') || n;
          const range=document.createRange();range.selectNodeContents(label);
          return {id,...rect(n),text:n.textContent.trim(),fontSize:s.fontSize,paddingLeft:parseFloat(s.paddingLeft),paddingRight:parseFloat(s.paddingRight),
            border:parseFloat(s.borderLeftWidth)+parseFloat(s.borderRightWidth),textWidth:range.getBoundingClientRect().width,
            clientWidth:n.clientWidth,scrollWidth:n.scrollWidth,labelClientWidth:label.clientWidth,labelScrollWidth:label.scrollWidth};
        });
        return {width:innerWidth,dots:${dots},scrollWidth:document.documentElement.scrollWidth,buttons,
          search:rect(document.querySelector('.search')),settings:rect(document.querySelector('#settings-toggle')),
          categoryPlus:rect(document.querySelector('#new-category')),chatPlus:rect(document.querySelector('#new-chat'))};
      })()`);
      measurements.push(measured);
      const check = (condition, message) => { if (!condition) failures.push(`${width}px dots=${dots}: ${message}`); };
      const [main, ...auxiliary] = measured.buttons;
      check(measured.scrollWidth === width, 'page overflows');
      check(main.text === '收藏当前对话', 'main label changed');
      check(main.top === 64, 'first action vertical alignment changed');
      check(measured.search.right <= measured.settings.left && measured.settings.bottom < main.top, 'search/settings row overlaps');
      check(Math.abs(measured.categoryPlus.right-measured.chatPlus.right)<0.1, 'plus alignment changed');
      for (const b of measured.buttons) {
        check(b.fontSize === '15px' && b.height === 44, `${b.id}: font/height changed`);
        check(b.left>=0 && b.right<=width && b.scrollWidth<=b.clientWidth && b.labelScrollWidth<=b.labelClientWidth,
          `${b.id}: clipped/overflowed label`);
        check(b.width+0.1>=b.textWidth+b.paddingLeft+b.paddingRight+b.border, `${b.id}: insufficient text space`);
      }
      for (const b of auxiliary) {
        check(main.width>b.width, `${b.id}: main action is not largest`);
        check(b.paddingLeft>=6 && b.paddingLeft<=8 && b.paddingLeft===b.paddingRight, `${b.id}: auxiliary padding outside 6–8px`);
        check(Math.abs(b.width-b.textWidth-b.paddingLeft-b.paddingRight-b.border)<1, `${b.id}: stretches beyond content width`);
      }
      if (dots && width<=320) check(auxiliary.every(b=>b.top>=main.bottom+4) && auxiliary[0].top===auxiliary[1].top,
        'narrow layout does not place compact auxiliaries on second row');
      else check(auxiliary.every(b=>b.top===main.top), 'normal action row wraps');
      check(auxiliary.every((b,i)=>!i || b.left>=auxiliary[i-1].right+4), 'auxiliary buttons overlap');
      await shot(`toolbar-${width}-${dots?'dots':'no-dots'}.png`);
    }
  }
  const report = { browser: version.product, extensionInstalled: false, mode: 'isolated headless profile / production local HTML and CSS', measurements, failures };
  await fs.writeFile(path.join(output, 'toolbar-report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  assert.deepEqual(failures, []);
};
