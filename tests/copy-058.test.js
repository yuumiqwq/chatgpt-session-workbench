'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { steps } = require('../tutorial.js');
test('060 tutorial bodies preserve approved text and the requested close/new split verbatim', () => {
  const expected = {
    collect: '收藏当前对话，默认放入当前打开的类别，没有打开的类别则放入未分类。',
    quick: '侧栏关闭状态下，可以点击页面右侧的悬浮球将当前页面快速收藏到“未分类”。',
    organize: '可以拖动会话来调整类别。\n\n项目是可选的结构，把多个会话拖动到一起可以形成项目，只有同类别的会话可以形成项目。',
    open: '已打开的 ChatGPT 会话会拥有边框，当前正在查看的会话会被高亮。',
    close: '点这里会关闭该会话的标签页，不会删除对该会话的收藏哦。',
    new: '此处可以跳转 ChatGPT 新对话界面。',
    markers: '红色感叹号表示回复完成，等待你继续回复；绿色问号表示等待你确认权限。',
    remove: '如果你不再准备继续回复某个会话，可以在该会话的编辑界面移除它。',
    dots: '交给dots正在跟进的事宜也可以创建为会话。\n由于dots跟进的事宜常常不止一项，同一个dots可以创建为多个会话。'
  };
  for (const [id, text] of Object.entries(expected)) assert.equal(steps.find(s => s.id === id).text, text, id);
  assert.equal(steps.length, 10);
});
test('058 toolbar tooltip 01 is exact approved copy', () => {
  const manifest = JSON.parse(fs.readFileSync('manifest.json'));
  const messages = JSON.parse(fs.readFileSync(`_locales/${manifest.default_locale}/messages.json`));
  const key = /^__MSG_(\w+)__$/.exec(manifest.action.default_title)?.[1];
  assert.equal(key ? messages[key].message : manifest.action.default_title, '工作台');
});
test('058 Codex assets exist and Windows build includes the complete tutorial directory', () => {
  for (const image of steps.find(step => step.id === 'codex').images) {
    const bytes=fs.readFileSync(image.src);assert.equal(bytes.toString('ascii',0,4),'RIFF');assert.equal(bytes.toString('ascii',8,12),'WEBP');
  }
  assert.equal(steps.find(step => step.id === 'quick').images, undefined);
  for (const file of ['content.js', 'tutorial.js', 'panel.html', 'manifest.json']) assert.match(fs.readFileSync(file, 'utf8'), /quick-button/);
  const build=fs.readFileSync('native-host/build.ps1','utf8');
  assert.match(build,/\$tutorialAssets = Join-Path \$RepositoryRoot 'assets\\tutorial'/);
  assert.match(build,/Copy-Item -LiteralPath \$tutorialAssets -Destination \(Join-Path \$extension 'assets\\tutorial'\) -Recurse -Force/);
});
