'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const output = process.env.WORKBENCH_INSTALLER_TEST_OUTPUT || path.join(root, 'codex-generated/task-055/install-fixtures');
const ps = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
const idFor = bytes => crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 32).replace(/[0-9a-f]/g, c => String.fromCharCode(97 + parseInt(c, 16)));
function fixture(name, manifest = {}) {
  fs.mkdirSync(output, { recursive: true });
  const dir = fs.mkdtempSync(path.join(output, name));
  const extension = path.join(dir, 'extension'), home = path.join(dir, 'codex'), install = path.join(dir, 'installed');
  fs.mkdirSync(extension); fs.mkdirSync(home);
  fs.writeFileSync(path.join(extension, 'manifest.json'), JSON.stringify({ manifest_version: 3, name: 'Installer fixture', version: '1.0', ...manifest }));
  for (const file of ['install.ps1', 'uninstall.ps1']) fs.copyFileSync(path.join(root, 'native-host', file), path.join(dir, file));
  return { dir, extension, home, install };
}
function run(f, extra = [], script = path.join(f.dir, 'install.ps1')) {
  return spawnSync(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script,
    '-InstallDirectory', f.install, '-CodexHome', f.home, '-PlanOnly', ...extra], { encoding: 'utf8', windowsHide: true, timeout: 15000 });
}
function plan(result) { assert.equal(result.status, 0, result.stderr || result.error?.message); return JSON.parse(result.stdout.replace(/^\uFEFF/, '')); }
test('automatic installation uses per-user programs and only reuses a matching local registration', () => {
  const f = fixture('auto-path-');
  const wrapper = path.join(f.dir, 'auto.ps1');
  fs.writeFileSync(wrapper, `$ErrorActionPreference = 'Stop'
function Get-Item {
    param($LiteralPath, $ErrorAction)
    if ($LiteralPath -notlike 'HKCU:*') { throw 'Unexpected lookup' }
    if ($env:TEST_MANIFEST) {
        $key = [PSCustomObject]@{}
        $key | Add-Member ScriptMethod GetValue { $env:TEST_MANIFEST }
        return $key
    }
}
& (Join-Path $PSScriptRoot 'install.ps1') -PlanOnly
`);
  const auto = (registration = '') => plan(spawnSync(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', wrapper],
    { windowsHide: true, encoding: 'utf8', timeout: 15000,
      env: { ...process.env, LOCALAPPDATA: f.dir, CODEX_HOME: f.home, TEST_MANIFEST: registration } }));
  const fresh = auto();
  assert.equal(fresh.installDirectory, path.join(f.dir, 'Programs', 'ChatGPTSessionWorkbench'));
  assert.equal(fresh.codexHome, f.home);
  assert.equal(fs.existsSync(fresh.installDirectory), false);
  const custom = plan(run(f));
  fs.mkdirSync(path.dirname(custom.manifestPath), { recursive: true });
  fs.writeFileSync(custom.manifestPath, '{}');
  assert.equal(auto(custom.manifestPath).installDirectory, fresh.installDirectory);
  const state = path.join(f.install, 'install-state.json');
  fs.writeFileSync(state, JSON.stringify({ ...custom, codexHome: path.join(f.dir, 'missing') }));
  const upgraded = auto(custom.manifestPath);
  assert.equal(upgraded.installDirectory, f.install);
  assert.equal(upgraded.codexHome, f.home);
  fs.writeFileSync(state, JSON.stringify({ ...custom, manifestPath: 'wrong' }));
  assert.equal(auto(custom.manifestPath).installDirectory, fresh.installDirectory);
});
test('installer derives ID without a parameter from colocated extension using Windows UTF-16LE', () => {
  const f = fixture('auto-');
  const p = plan(run(f));
  assert.equal(p.extensionId, idFor(Buffer.from(f.extension, 'utf16le')));
  assert.equal(p.extensionDirectory, f.extension);
  assert.equal(fs.existsSync(f.install), false);
});
test('installer preserves path case, Chinese, spaces and parentheses; normalizes drive and trailing separators', () => {
  const f = fixture('中文 空格 (AbC)-');
  const p = plan(run(f, ['-ExtensionDirectory', f.extension[0].toLowerCase() + f.extension.slice(1) + '\\']));
  assert.equal(p.extensionId, idFor(Buffer.from(f.extension, 'utf16le')));
  assert.notEqual(p.extensionId, idFor(Buffer.from(f.extension.toLowerCase(), 'utf16le')));
  assert.notEqual(p.extensionId, idFor(Buffer.from(f.extension, 'utf8')));
});
test('manifest key takes precedence over path; invalid keys fail before writes', () => {
  const key = crypto.generateKeyPairSync('rsa', { modulusLength: 1024 }).publicKey.export({ type: 'spki', format: 'der' });
  const f = fixture('key-', { key: key.toString('base64') });
  assert.equal(plan(run(f)).extensionId, idFor(key));
  fs.writeFileSync(path.join(f.extension, 'manifest.json'), JSON.stringify({ key: `-----BEGIN PUBLIC KEY-----\n${key.toString('base64')}\n-----END PUBLIC KEY-----` }));
  assert.equal(plan(run(f)).extensionId, idFor(key));
  for (const key of ['not base64!', '', 12, null]) {
    fs.writeFileSync(path.join(f.extension, 'manifest.json'), JSON.stringify({ key }));
    assert.notEqual(run(f).status, 0);
    assert.equal(fs.existsSync(f.install), false);
  }
});
test('explicit extension ID remains supported and validated', () => {
  const f = fixture('explicit-');
  assert.equal(plan(run(f, ['-ExtensionId', 'a'.repeat(32)])).extensionId, 'a'.repeat(32));
  assert.notEqual(run(f, ['-ExtensionId', 'invalid']).status, 0);
});
test('own previous extension directory and Codex home survive reinstall; explicit home wins', () => {
  const f = fixture('retained-'), other = fixture('previous-');
  fs.mkdirSync(f.install);
  fs.writeFileSync(path.join(f.install, 'install-state.json'), JSON.stringify({ version: 1, installDirectory: f.install, extensionDirectory: other.extension, codexHome: other.home }));
  const args = ['-NoProfile', '-NonInteractive', '-File', path.join(f.dir, 'install.ps1'), '-InstallDirectory', f.install, '-PlanOnly'];
  const p = plan(spawnSync(ps, args, { encoding: 'utf8', windowsHide: true, timeout: 15000, env: { ...process.env, CODEX_HOME: f.home } }));
  assert.equal(p.extensionDirectory, other.extension); assert.equal(p.codexHome, other.home);
  assert.equal(plan(run(f)).codexHome, f.home);
});
test('missing Codex home fails before plan or installation writes', () => {
  const f = fixture('missing-'); fs.rmdirSync(f.home);
  const dest = path.join(f.dir, 'plan');
  const result = run(f, ['-PlanDirectory', dest]);
  assert.notEqual(result.status, 0); assert.match(result.stderr, /CODEX_HOME_MISSING/);
  assert.equal(fs.existsSync(dest), false); assert.equal(fs.existsSync(f.install), false);
});
test('PlanOnly never calls registry commands; installation registration is checked through injected functions', () => {
  const f = fixture('registry-');
  fs.mkdirSync(path.join(f.dir, 'native-host'));
  fs.writeFileSync(path.join(f.dir, 'native-host/workbench-codex-host.exe'), 'fixture, never executed');
  for(const name of ['zstd-x64.dll','zstd-x86.dll','zstd-LICENSE.txt'])fs.writeFileSync(path.join(f.dir,'native-host',name),'fixture');
  const wrapper = path.join(f.dir, 'capture.ps1');
  fs.writeFileSync(wrapper, `param([string]$InstallDirectory,[string]$CodexHome,[switch]$PlanOnly)\n$ErrorActionPreference='Stop'\n$global:calls=New-Object System.Collections.ArrayList\nfunction New-Item { param($Path,$ItemType,[switch]$Force) if ($Path -like 'HKCU:*') {[void]$global:calls.Add(@{operation='create';path=$Path});return} Microsoft.PowerShell.Management\\New-Item @PSBoundParameters }\nfunction Set-Item { param($LiteralPath,$Value) if ($LiteralPath -notlike 'HKCU:*') {throw 'Unexpected target'} [void]$global:calls.Add(@{operation='set';path=$LiteralPath;value=$Value}) }\n& (Join-Path $PSScriptRoot 'install.ps1') -InstallDirectory $InstallDirectory -CodexHome $CodexHome -PlanOnly:$PlanOnly\n[IO.File]::WriteAllText((Join-Path $PSScriptRoot 'calls.json'),(ConvertTo-Json -InputObject @($global:calls) -Depth 5))\n`);
  plan(run(f, [], wrapper));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(f.dir, 'calls.json'))), []);
  const result = spawnSync(ps, ['-NoProfile', '-NonInteractive', '-File', wrapper, '-InstallDirectory', f.install, '-CodexHome', f.home], { encoding: 'utf8', windowsHide: true, timeout: 15000 });
  const p = plan(result), calls = JSON.parse(fs.readFileSync(path.join(f.dir, 'calls.json')));
  assert.deepEqual(calls.map(c => c.operation), ['create', 'set']);
  assert.equal(calls[1].value, p.manifestPath);
  for(const name of ['zstd-x64.dll','zstd-x86.dll','zstd-LICENSE.txt'])assert.equal(fs.readFileSync(path.join(path.dirname(p.executable),name),'utf8'),'fixture');
  assert.deepEqual(JSON.parse(fs.readFileSync(p.manifestPath)).allowed_origins, [`chrome-extension://${p.extensionId}/`]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(path.dirname(p.executable), 'host-config.json'))),
    { version: 1, codexHome: f.home, desktopApproval: true });
});
test('setup headless plan runs PowerShell 5.1 with literal Unicode/metacharacter paths and no installation', () => {
  const f = fixture("启动器 空格 (括号) &$';-");
  const compiler = path.join(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
  const exe = path.join(f.dir, 'setup.exe');
  const built = spawnSync(compiler, ['/nologo', '/target:winexe', '/langversion:5', '/codepage:65001',
    '/reference:System.Windows.Forms.dll', '/reference:System.Drawing.dll', '/out:' + exe, path.join(root, 'native-host/Setup.cs')],
  { encoding: 'utf8', windowsHide: true, timeout: 20000 });
  assert.equal(built.status, 0, built.stdout + built.stderr);
  const resultFile = path.join(f.dir, 'result.json');
  const args = ['--headless', '--plan-only', '--install-directory', f.install, '--codex-home', f.home + '\\', '--result', resultFile];
  const result = spawnSync(exe, args, { windowsHide: true, timeout: 20000 });
  assert.equal(result.status, 0, result.error?.message);
  const p = JSON.parse(fs.readFileSync(resultFile, 'utf8'));
  assert.equal(p.extensionDirectory, f.extension);
  assert.equal(p.extensionId, idFor(Buffer.from(f.extension, 'utf16le')));
  assert.equal(fs.existsSync(f.install), false);
  const manifestPath = path.join(f.extension, 'manifest.json'), manifest = fs.readFileSync(manifestPath);
  fs.unlinkSync(manifestPath);
  assert.notEqual(spawnSync(exe, args, { windowsHide: true, timeout: 20000 }).status, 0);
  assert.match(fs.readFileSync(resultFile, 'utf8'), /EXTENSION_DIRECTORY_MISSING/);
  fs.writeFileSync(manifestPath, manifest);
  fs.rmdirSync(f.home);
  assert.notEqual(spawnSync(exe, args, { windowsHide: true, timeout: 20000 }).status, 0);
  assert.match(fs.readFileSync(resultFile, 'utf8'), /CODEX_HOME_MISSING/);
  assert.equal(fs.existsSync(f.install), false);
  fs.unlinkSync(path.join(f.dir, 'install.ps1'));
  assert.notEqual(spawnSync(exe, args, { windowsHide: true, timeout: 20000 }).status, 0);
  assert.equal(fs.readFileSync(resultFile, 'utf8'), 'MISSING_INSTALL_FILES');
  assert.equal(spawnSync(exe, ['--headless'], { windowsHide: true, timeout: 5000 }).status, 2);
});

test('browser-installed extension needs only its actual ID and preserves previously registered origins on reinstall', () => {
  const f = fixture('store-'), oldId = 'b'.repeat(32), newId = 'c'.repeat(32);
  fs.rmSync(f.extension, { recursive: true });
  let p = plan(run(f, ['-ExtensionId', oldId]));
  assert.equal(p.extensionDirectory || null, null);
  fs.mkdirSync(f.install); fs.writeFileSync(path.join(f.install, 'install-state.json'), JSON.stringify(p));
  p = plan(run(f, ['-ExtensionId', newId]));
  assert.deepEqual(p.allowedOrigins, [`chrome-extension://${newId}/`, `chrome-extension://${oldId}/`]);
  assert.equal(p.extensionDirectory || null, null);
  fs.writeFileSync(path.join(f.install, 'install-state.json'), JSON.stringify(p));
  const reinstalled = plan(run(f));
  assert.equal(reinstalled.extensionId, newId); assert.equal(reinstalled.extensionDirectory || null, null);
  assert.deepEqual(reinstalled.allowedOrigins, p.allowedOrigins);
});

test('downloaded single EXE includes all dependencies and configures its filename ID without adjacent extension files', () => {
  const f = fixture('独立下载 (空格)-'), id = 'abcdefghijklmnopabcdefghijklmnop';
  const source = process.env.WORKBENCH_CONNECTOR_SETUP || path.join(root, 'assets/codex-connector.exe');
  const downloads = path.join(f.dir, 'Downloads'); fs.mkdirSync(downloads);
  const exe = path.join(downloads, `codex-connector-${id} (1).exe`);
  fs.copyFileSync(source, exe);
  // A file next to the download must not replace the embedded installer.
  fs.writeFileSync(path.join(downloads, 'install.ps1'), "throw 'UNTRUSTED_ADJACENT_SCRIPT'");
  const resultFile = path.join(f.dir, 'single-plan.json');
  const args = ['--headless', '--plan-only', '--result', resultFile, '--install-directory', f.install, '--codex-home', f.home];
  const result = spawnSync(exe, args, { windowsHide: true, timeout: 20000 });
  assert.equal(result.status, 0, result.error?.message || fs.readFileSync(resultFile, 'utf8'));
  const p = JSON.parse(fs.readFileSync(resultFile, 'utf8'));
  assert.equal(p.extensionId, id); assert.equal(p.extensionDirectory || null, null);
  assert.equal(fs.existsSync(f.install), false);
  assert.deepEqual(p.allowedOrigins, [`chrome-extension://${id}/`]);
  const renamed = path.join(downloads, 'renamed.exe'); fs.copyFileSync(exe, renamed);
  assert.notEqual(spawnSync(renamed, args, { windowsHide: true, timeout: 20000 }).status, 0);
  assert.match(fs.readFileSync(resultFile, 'utf8'), /EXTENSION_DIRECTORY_MISSING/);
  assert.equal(spawnSync(renamed, [...args, '--extension-id', id], { windowsHide: true, timeout: 20000 }).status, 0);
});

test('embedded payload matches release sources and installs through a mocked registry with no extension directory', () => {
  const f = fixture('embedded-payload-'), id = 'd'.repeat(32);
  const source = process.env.WORKBENCH_CONNECTOR_SETUP || path.join(root, 'assets/codex-connector.exe');
  const extractor = path.join(f.dir, 'extract.ps1');
  fs.writeFileSync(extractor, `param([string]$Executable,[string]$Destination)\n$ErrorActionPreference='Stop'\n$a=[Reflection.Assembly]::LoadFile($Executable)\nforeach($name in @('install.ps1','uninstall.ps1','native-host/workbench-codex-host.exe','native-host/zstd-x64.dll','native-host/zstd-x86.dll','native-host/zstd-LICENSE.txt')){\n$p=Join-Path $Destination $name\nNew-Item -ItemType Directory -Path (Split-Path -Parent $p) -Force|Out-Null\n$s=$a.GetManifestResourceStream('payload.'+$name.Replace('/','.'));if(!$s){throw 'Missing payload'}\n$o=[IO.File]::Create($p);try{$s.CopyTo($o)}finally{$o.Dispose();$s.Dispose()}\n}\n`);
  const extracted = path.join(f.dir, 'payload');
  const extraction = spawnSync(ps, ['-NoProfile', '-NonInteractive', '-File', extractor, '-Executable', source, '-Destination', extracted], { windowsHide: true, encoding: 'utf8', timeout: 15000 });
  assert.equal(extraction.status, 0, extraction.stderr);
  for (const file of ['install.ps1', 'uninstall.ps1']) assert.equal(fs.readFileSync(path.join(extracted, file), 'utf8').replace(/\r\n/g, '\n'), fs.readFileSync(path.join(root, 'native-host', file), 'utf8').replace(/\r\n/g, '\n'));
  for (const file of ['zstd-x64.dll', 'zstd-x86.dll', 'zstd-LICENSE.txt']) assert.deepEqual(fs.readFileSync(path.join(extracted, 'native-host', file)), fs.readFileSync(path.join(root, 'native-host/vendor', file)));
  const wrapper = path.join(extracted, 'mock-install.ps1');
  fs.writeFileSync(wrapper, `param([string]$InstallDirectory,[string]$CodexHome,[string]$ExtensionId)\n$ErrorActionPreference='Stop'\n$global:calls=0\nfunction New-Item { param($Path,$ItemType,[switch]$Force) if($Path -like 'HKCU:*'){return};Microsoft.PowerShell.Management\\New-Item @PSBoundParameters }\nfunction Set-Item { param($LiteralPath,$Value) if($LiteralPath -notlike 'HKCU:*'){throw 'Unexpected target'};$global:calls++ }\n& (Join-Path $PSScriptRoot 'install.ps1') -InstallDirectory $InstallDirectory -CodexHome $CodexHome -ExtensionId $ExtensionId\nif($global:calls -ne 1){throw 'Registration not attempted'}\n`);
  const p = plan(spawnSync(ps, ['-NoProfile', '-NonInteractive', '-File', wrapper, '-InstallDirectory', f.install, '-CodexHome', f.home, '-ExtensionId', id], { windowsHide: true, encoding: 'utf8', timeout: 15000 }));
  assert.equal(p.extensionDirectory || null, null); assert.equal(p.extensionId, id);
  assert.deepEqual(JSON.parse(fs.readFileSync(p.manifestPath)).allowed_origins, [`chrome-extension://${id}/`]);
  for (const file of ['workbench-codex-host.exe', 'zstd-x64.dll', 'zstd-x86.dll', 'zstd-LICENSE.txt']) assert.deepEqual(fs.readFileSync(path.join(path.dirname(p.executable), file)), fs.readFileSync(path.join(extracted, 'native-host', file)));
});

test('reinstall and upgrade succeed with the current executable locked; uninstall enumerates only owned payload files', () => {
  const f = fixture('locked-upgrade-'); fs.mkdirSync(path.join(f.dir, 'native-host'));
  for (const name of ['workbench-codex-host.exe', 'zstd-x64.dll', 'zstd-x86.dll', 'zstd-LICENSE.txt']) fs.writeFileSync(path.join(f.dir, 'native-host', name), 'first payload');
  const wrapper = path.join(f.dir, 'upgrade.ps1');
  fs.writeFileSync(wrapper, `param([string]$InstallDirectory,[string]$CodexHome)\n$ErrorActionPreference='Stop'\nfunction New-Item { param($Path,$ItemType,[switch]$Force) if($Path -like 'HKCU:*'){return};Microsoft.PowerShell.Management\\New-Item @PSBoundParameters }\nfunction Set-Item { param($LiteralPath,$Value) if($LiteralPath -notlike 'HKCU:*'){throw 'Unexpected target'} }\n$script=Join-Path $PSScriptRoot 'install.ps1'\n$first=(& $script -InstallDirectory $InstallDirectory -CodexHome $CodexHome -ExtensionId ('e'*32)|Out-String|ConvertFrom-Json)\n$lock=[IO.File]::Open($first.executable,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)\ntry{\n$second=(& $script -InstallDirectory $InstallDirectory -CodexHome $CodexHome -ExtensionId ('e'*32)|Out-String|ConvertFrom-Json)\nif($first.executable -ne $second.executable){throw 'Reinstall changed identical payload path'}\n[IO.File]::WriteAllText((Join-Path $PSScriptRoot 'native-host/workbench-codex-host.exe'),'second payload')\n$next=(& $script -InstallDirectory $InstallDirectory -CodexHome $CodexHome -ExtensionId ('e'*32)|Out-String|ConvertFrom-Json)\nif($first.executable -eq $next.executable){throw 'Upgrade reused locked executable'}\nif([IO.File]::ReadAllText($first.executable) -ne 'first payload'){throw 'Old executable changed'}\n$next|ConvertTo-Json -Depth 5\n}finally{$lock.Dispose()}\n`);
  const p = plan(spawnSync(ps, ['-NoProfile', '-NonInteractive', '-File', wrapper, '-InstallDirectory', f.install, '-CodexHome', f.home], { encoding: 'utf8', windowsHide: true, timeout: 20000 }));
  assert.equal(fs.readFileSync(p.executable, 'utf8'), 'second payload');
  const reinstall = plan(run(f, [], path.join(f.install, 'install.ps1')));
  assert.equal(reinstall.executable, p.executable, 'installed diagnostic script locates its recorded payload');
  const extra = path.join(path.dirname(p.executable), 'keep.txt'); fs.writeFileSync(extra, 'unrelated fixture');
  const removed = plan(spawnSync(ps, ['-NoProfile', '-NonInteractive', '-File', path.join(f.install, 'uninstall.ps1'), '-InstallDirectory', f.install, '-PlanOnly'], { encoding: 'utf8', windowsHide: true, timeout: 10000 }));
  assert.ok(removed.removeFiles.includes(p.executable)); assert.equal(removed.removeFiles.includes(extra), false);
  const payloads = fs.readdirSync(path.join(f.install, 'native-host')).filter(name => /^v-[a-f0-9]{16}$/.test(name));
  assert.equal(payloads.length, 2);
  for (const dir of payloads) assert.ok(removed.removeFiles.includes(path.join(f.install, 'native-host', dir, 'workbench-codex-host.exe')));
});
