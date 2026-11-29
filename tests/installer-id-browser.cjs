/* Isolated headless Edge: no user profile, registry access or native installation. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const output = path.join(root, 'codex-generated/task-055/id-browser');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
let browser, socket, profilePath, report, sequence = 0;
const pending = new Map();
function send(method, params = {}, sessionId) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(Error(`Timeout: ${method}`)); }, 10000);
    pending.set(id, { resolve, reject, timer });
    socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
}
async function until(read, predicate, label) {
  const end = Date.now() + 15000;
  while (Date.now() < end) { const value = await read(); if (predicate(value)) return value; await delay(80); }
  throw Error(label);
}
async function evaluate(sessionId, expression) {
  const response = await send('Runtime.evaluate', { expression, returnByValue: true }, sessionId);
  assert.ok(!response.exceptionDetails, JSON.stringify(response.exceptionDetails));
  return response.result.value;
}
async function main() {
  await fs.mkdir(output, { recursive: true });
  const run = await fs.mkdtemp(path.join(output, 'run-'));
  const home = path.join(run, 'fixture-codex'); await fs.mkdir(home);
  const key = crypto.generateKeyPairSync('rsa', { modulusLength: 1024 }).publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const fixtures = [];
  for (const [name, extra] of [['standard', {}], ['中文 空格 (AbC)', {}], ['public-key', { key }]]) {
    const extension = path.join(run, name); await fs.mkdir(extension);
    await fs.writeFile(path.join(extension, 'manifest.json'), JSON.stringify({ manifest_version: 3, name, version: '1.0', background: { service_worker: 'worker.js' }, ...extra }));
    await fs.writeFile(path.join(extension, 'worker.js'), 'chrome.runtime.onInstalled.addListener(() => {});');
    await fs.writeFile(path.join(extension, 'probe.html'), '<!doctype html><meta charset="utf-8"><title>Installer ID fixture</title><main>Local fixture</main>');
    const result = spawnSync(path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'native-host/install.ps1'),
        '-InstallDirectory', path.join(run, 'never-installed-' + name), '-ExtensionDirectory', extension, '-CodexHome', home, '-PlanOnly'],
      { windowsHide: true, encoding: 'utf8', timeout: 10000 });
    assert.equal(result.status, 0, result.stderr);
    const plan = JSON.parse(result.stdout); fixtures.push({ name, extension, plan });
  }
  const profile = path.join(run, 'isolated-profile');
  profilePath = profile;
  browser = spawn(process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
      '--remote-debugging-port=0', `--user-data-dir=${profile}`, `--load-extension=${fixtures.map(f => f.extension).join(',')}`,
      `--disable-extensions-except=${fixtures.map(f => f.extension).join(',')}`, 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  await new Promise((resolve, reject) => { browser.once('spawn', resolve); browser.once('error', reject); });
  const port = await until(async () => { try { return (await fs.readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).trim().split('\n'); } catch { return null; } }, Boolean, 'Edge startup');
  socket = new WebSocket(`ws://127.0.0.1:${port[0]}${port[1]}`);
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data), item = pending.get(message.id);
    if (item) { pending.delete(message.id); clearTimeout(item.timer); if (message.error) item.reject(Error(message.error.message)); else item.resolve(message.result); }
  });
  const version = await send('Browser.getVersion');
  const targets = await until(async () => (await send('Target.getTargets')).targetInfos.filter(t => t.type === 'service_worker' && t.url.endsWith('/worker.js')), ts => ts.length === 3, 'three fixture workers');
  const comparisons = [];
  for (const target of targets) {
    const session = (await send('Target.attachToTarget', { targetId: target.targetId, flatten: true })).sessionId;
    const actual = await evaluate(session, '({id:chrome.runtime.id,name:chrome.runtime.getManifest().name})');
    const fixture = fixtures.find(f => f.name === actual.name); assert.ok(fixture);
    assert.equal(actual.id, fixture.plan.extensionId);
    const page = await send('Target.createTarget', { url: `chrome-extension://${actual.id}/probe.html` });
    const pageSession = (await send('Target.attachToTarget', { targetId: page.targetId, flatten: true })).sessionId;
    const pageId = await until(() => evaluate(pageSession, 'typeof chrome !== "undefined" && typeof chrome.runtime === "object" ? chrome.runtime.id : null'), Boolean, 'synthetic extension page');
    assert.equal(pageId, fixture.plan.extensionId);
    comparisons.push({ name: fixture.name, path: fixture.extension, idSource: fixture.plan.extensionIdSource, planId: fixture.plan.extensionId, workerId: actual.id, pageId });
  }
  report = { status: 'passed', version, comparisons, realUserProfile: false, nativeInstalled: false };
  console.log(`Edge ID comparison passed: ${comparisons.length}/3 (standard, Unicode, manifest.key).`);
}
main().catch(async error => { console.error(error.message); process.exitCode = 1; }).finally(async () => {
  let stopMethod = 'Browser.close';
  if (socket?.readyState === WebSocket.OPEN) { try { await send('Browser.close'); } catch {} socket.close(); }
  for (const item of pending.values()) { clearTimeout(item.timer); item.reject(Error('Browser closed')); } pending.clear();
  if (browser && browser.exitCode === null) {
    await Promise.race([new Promise(resolve => browser.once('exit', resolve)), delay(4000)]);
    if (browser.exitCode === null && browser.signalCode === null) {
      stopMethod = 'owned-process-kill'; browser.kill();
      await Promise.race([new Promise(resolve => browser.once('exit', resolve)), delay(4000)]);
    }
  }
  const cleanup = { pid: browser?.pid, stopMethod, exited: !!browser && (browser.exitCode !== null || browser.signalCode !== null), exitCode: browser?.exitCode, signal: browser?.signalCode, profile: profilePath, profileRemoved: false };
  try {
    assert.ok(cleanup.exited, 'Owned Edge process must exit before profile cleanup');
    const resolved = await fs.realpath(profilePath), allowed = await fs.realpath(output);
    assert.ok(resolved.startsWith(allowed + path.sep) && path.basename(resolved) === 'isolated-profile', 'Cleanup stays inside this test output');
    await fs.rm(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    cleanup.profileRemoved = !(await fs.stat(resolved).then(() => true, () => false));
    assert.ok(cleanup.profileRemoved);
  } catch (error) { cleanup.error = error.message; process.exitCode = 1; }
  await fs.writeFile(path.join(output, 'cleanup.json'), JSON.stringify(cleanup, null, 2));
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify({ ...(report || {}), status: process.exitCode ? 'failed' : 'passed', cleanup }, null, 2));
  console.log(`Owned Edge exited=${cleanup.exited}; profile removed=${cleanup.profileRemoved}.`);
});
