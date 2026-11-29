'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const uuid = n => `${String(n).padStart(8,'0')}-abcd-4000-8000-123456789abc`;
const url = `https://chatgpt.com/c/${uuid(71)}`;
function serve(req, res) {
  if (req.url !== `/c/${uuid(71)}`) return false;
  res.writeHead(200, {'content-type':'text/html; charset=utf-8','cache-control':'no-store'});
  res.end(`<!doctype html><title>Streaming 059 local fixture</title><main></main><form><textarea id="prompt-textarea"></textarea><button type="button" data-testid="send-button">Send</button></form>
    <script>window.turn=(n,phase='complete',user=true,assistant=true,text='local user')=>{
      document.querySelector('main').innerHTML='<div data-turn-key="'+String(n).padStart(8,'0')+'-abcd-4000-8000-123456789abc"><div data-talvt-turn-state="'+phase+'">'+
        (user?'<h4>You said:</h4><div class="w-full" data-content-search-unit-key="user">'+text+'</div>':'')+
        (assistant?'<div style="display:contents"><span hidden data-chatgpt-agent-turn-start></span><h4 data-conversation-role="assistant">ChatGPT said:</h4><div>local answer</div></div>':'')+'</div></div>';
    };turn(1);</script>`);
  return true;
}
async function run({ send, runtime, until, worker, origin, output, version }) {
  const before = await worker('chrome.tabs.query({}).then(t=>t.map(t=>t.id))');
  await worker(`chrome.storage.local.set({sessionBookmarksOnboarding:{version:1,status:'existing',step:0,hint:'off'},sessionBookmarks:(()=>{
    const s=BookmarkModel.addBookmark(BookmarkModel.emptyState(),{url:${JSON.stringify(url)},title:'Streaming 059'});
    s.bookmarks[0].replyState={author:'assistant',phase:'complete',messageId:'work-${uuid(1)}-assistant',userMessageId:'work-${uuid(1)}-user',observedAt:100,revision:4};return s;
  })()})`);
  const tab = await worker(`chrome.tabs.create({url:${JSON.stringify(url)},active:false})`);
  const pageTarget = await until(async()=> (await send('Target.getTargets')).targetInfos.find(t=>t.url===url),Boolean,'local page');
  const session = (await send('Target.attachToTarget',{targetId:pageTarget.targetId,flatten:true})).sessionId;
  const page = runtime(session);
  await until(()=>page('typeof turn'),v=>v==='function','fixture mounted');
  const panelTarget = await send('Target.createTarget',{url:`${origin}/panel.html`});
  const panelSession=(await send('Target.attachToTarget',{targetId:panelTarget.targetId,flatten:true})).sessionId;
  const panel=runtime(panelSession), phases=[];
  const read=()=>worker("chrome.storage.local.get('sessionBookmarks').then(s=>s.sessionBookmarks.bookmarks[0].replyState)");
  async function state(phase, marker) {
    const saved=await until(read,s=>s.phase===phase,phase);
    await until(()=>panel(`document.querySelector('.reply-marker')?.textContent||null`),s=>s===marker,'marker '+phase);
    const png=await send('Page.captureScreenshot',{format:'png'},panelSession);
    await fs.writeFile(path.join(output,`phase-${phases.length}-${phase}.png`),Buffer.from(png.data,'base64'));
    phases.push({phase,marker,saved}); return saved;
  }
  await state('complete','!');
  // Only the current agent turn is mounted; the preceding user is absent.
  await page("turn(2,'in_progress',false)");
  const active=await state('generating',null);
  assert.equal(active.messageId,`work-${uuid(2)}-assistant`);
  assert.equal(await panel("document.querySelector('.bookmark-link').title"),'工作中');
  const rev=active.revision;
  await page("new Promise(r=>setTimeout(r,700))"); assert.equal((await read()).revision,rev);
  await page("document.querySelector('[data-talvt-turn-state]').setAttribute('data-talvt-turn-state','complete')");
  await page("new Promise(r=>setTimeout(r,180))"); assert.equal((await read()).phase,'generating');
  await state('complete','!');
  // A streaming marker arriving asynchronously must replace the already saved completion.
  await page(`setTimeout(()=>{const b=document.createElement('div');b.id='stream';b.dataset.isStreaming='true';b.style.display='contents';b.innerHTML='<span>streaming token</span>';document.querySelector('[data-talvt-turn-state]').append(b);},150)`);
  await state('generating',null);
  await page("new Promise(r=>setTimeout(r,700))");
  await page("document.querySelector('#stream').remove()");
  await page("new Promise(r=>setTimeout(r,180))"); assert.equal((await read()).phase,'generating');
  await state('complete','!');
  // The user send is committed only by matching hydrated DOM, without a reload.
  await page(`document.querySelector('textarea').value='next question';document.querySelector('[data-testid=send-button]').click();turn(3,'in_progress',true,false,'')`);
  await page("new Promise(r=>setTimeout(r,450))"); assert.equal((await read()).author,'assistant');
  await page("document.querySelector('[data-content-search-unit-key]').textContent='next question'");
  await until(read,s=>s.author==='user','hydrated user');
  await until(()=>panel("document.querySelector('.reply-marker')?.textContent||null"),s=>s===null,'user clear');
  const png=await send('Page.captureScreenshot',{format:'png'},panelSession);
  await fs.writeFile(path.join(output,'streaming-panel.png'),Buffer.from(png.data,'base64'));
  await send('Target.closeTarget',{targetId:panelTarget.targetId});
  await worker(`chrome.tabs.remove(${tab.id})`);
  const after=await worker('chrome.tabs.query({}).then(t=>t.map(t=>t.id))'); assert.deepEqual(after,before);
  const report={passed:true,browser:version.product,mode:'isolated Edge / real MV3 / local synthetic HTTPS only',phases,user:await read(),before,after};
  await fs.writeFile(path.join(output,'streaming-report.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify({passed:true,phases:phases.map(s=>s.phase),ownedTabsClosed:true})); return report;
}
module.exports={serve,run};
if(require.main===module){process.env.WORKBENCH_STREAMING_059='1';require('./session-refresh-mv3.cjs');}
