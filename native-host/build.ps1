[CmdletBinding()]
param(
    [string]$RepositoryRoot,
    [string]$OutputDirectory,
    [switch]$UpdateConnectorAsset
)
$ErrorActionPreference = 'Stop'
if (-not $RepositoryRoot) { $RepositoryRoot = Split-Path -Parent $PSScriptRoot }
if (-not $OutputDirectory) { $OutputDirectory = Join-Path $RepositoryRoot 'codex-generated\task-20261018\distribution' }
$RepositoryRoot = [IO.Path]::GetFullPath($RepositoryRoot)
$OutputDirectory = [IO.Path]::GetFullPath($OutputDirectory)
$compiler = @(
    (Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'),
    (Join-Path $env:SystemRoot 'Microsoft.NET\Framework\v4.0.30319\csc.exe')
) | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
if (-not $compiler) { throw 'The .NET Framework C# compiler was not found.' }
if (-not (Test-Path -LiteralPath (Join-Path $RepositoryRoot 'manifest.json') -PathType Leaf)) { throw 'The extension manifest was not found.' }
$manifest = Get-Content -LiteralPath (Join-Path $RepositoryRoot 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$packageMetadata = Get-Content -LiteralPath (Join-Path $RepositoryRoot 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
if ($manifest.version -ne $packageMetadata.version -or $manifest.version -notmatch '^\d+\.\d+\.\d+(\.\d+)?$') { throw 'Extension and package versions must match.' }
$contentVersion = [regex]::Match((Get-Content -LiteralPath (Join-Path $RepositoryRoot 'content.js') -Raw -Encoding UTF8), "const VERSION = '([^']+)';").Groups[1].Value
if ($contentVersion -ne $manifest.version) { throw 'Content script and extension versions must match.' }
foreach ($script in @(@('background.js','BACKGROUND_VERSION'),@('panel.js','PANEL_VERSION'))) {
    $scriptVersion = [regex]::Match((Get-Content -LiteralPath (Join-Path $RepositoryRoot $script[0]) -Raw -Encoding UTF8), ('const ' + $script[1] + " = '([^']+)';")).Groups[1].Value
    if ($scriptVersion -ne $manifest.version) { throw 'Background, panel and extension versions must match.' }
}
$dependencyHashes = @{
    'zstd-x64.dll' = '8f07e1112ed283e5cd2798833e9a3c32d8961381bc36da04af57a1b0ca9bd40b'
    'zstd-x86.dll' = '85853869cb2567890bf67be6eee8467676b636dd8dfc0f5c050cf984d4bae420'
    'zstd-LICENSE.txt' = '7055266497633c9025b777c78eb7235af13922117480ed5c674677adc381c9d8'
}
foreach ($name in $dependencyHashes.Keys) {
    if ((Get-FileHash -LiteralPath (Join-Path $PSScriptRoot ('vendor\' + $name)) -Algorithm SHA256).Hash -ne $dependencyHashes[$name]) { throw 'Native decoder dependency checksum mismatch.' }
}
$package = Join-Path $OutputDirectory 'chatgpt-session-workbench'
$native = Join-Path $package 'native-host'
$extension = Join-Path $package 'extension'
if ([IO.Path]::GetFullPath($package) -ne (Join-Path $OutputDirectory 'chatgpt-session-workbench')) { throw 'Unexpected package output path.' }
if (Test-Path -LiteralPath $package -PathType Container) { Remove-Item -LiteralPath $package -Recurse -Force }
New-Item -ItemType Directory -Path $native, $extension -Force | Out-Null
$assemblyInfo = Join-Path $OutputDirectory 'AssemblyInfo.cs'
$assemblyVersion = if ($manifest.version.Split('.').Length -eq 3) { $manifest.version + '.0' } else { $manifest.version }
[IO.File]::WriteAllText($assemblyInfo, ('[assembly: System.Reflection.AssemblyVersion("' + $assemblyVersion + '")]' + [Environment]::NewLine + '[assembly: System.Reflection.AssemblyFileVersion("' + $assemblyVersion + '")]'), (New-Object Text.UTF8Encoding($false)))
$executable = Join-Path $native 'workbench-codex-host.exe'
& $compiler /nologo /target:exe /optimize+ /langversion:5 /reference:System.Web.Extensions.dll ('/out:' + $executable) $assemblyInfo (Join-Path $PSScriptRoot 'Program.cs') (Join-Path $PSScriptRoot 'FileState.cs') (Join-Path $PSScriptRoot 'MetadataLine.cs') (Join-Path $PSScriptRoot 'CompressedState.cs') (Join-Path $PSScriptRoot 'DesktopApproval.cs')
if ($LASTEXITCODE -ne 0) { throw 'Native host compilation failed.' }
foreach ($dependency in @('zstd-x64.dll', 'zstd-x86.dll', 'zstd-LICENSE.txt')) { Copy-Item -LiteralPath (Join-Path $PSScriptRoot ('vendor\' + $dependency)) -Destination (Join-Path $native $dependency) -Force }
$setup = Join-Path $package 'setup.exe'
$resources = @('/resource:' + $executable + ',payload.native-host.workbench-codex-host.exe')
foreach ($dependency in @('zstd-x64.dll', 'zstd-x86.dll', 'zstd-LICENSE.txt')) {
    $resources += '/resource:' + (Join-Path $native $dependency) + ',payload.native-host.' + $dependency
}
foreach ($script in @('install.ps1', 'uninstall.ps1')) {
    $resources += '/resource:' + (Join-Path $PSScriptRoot $script) + ',payload.' + $script
}
& $compiler /nologo /target:winexe /optimize+ /langversion:5 /codepage:65001 /reference:System.Windows.Forms.dll /reference:System.Drawing.dll ('/out:' + $setup) @resources $assemblyInfo (Join-Path $PSScriptRoot 'Setup.cs')
if ($LASTEXITCODE -ne 0) { throw 'Setup compilation failed.' }
$runtimeExtensions = @('.js', '.mjs', '.css', '.html')
Get-ChildItem -LiteralPath $RepositoryRoot -File | Where-Object {
    ($_.Name -eq 'manifest.json' -or $runtimeExtensions -contains $_.Extension.ToLowerInvariant()) -and $_.Name -notmatch '\.(test|spec)\.[^.]+$'
} | ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $extension $_.Name) -Force }
$icons = Join-Path $RepositoryRoot 'icons'
if (Test-Path -LiteralPath $icons -PathType Container) {
    Copy-Item -LiteralPath $icons -Destination (Join-Path $extension 'icons') -Recurse -Force
}
$locales = Join-Path $RepositoryRoot '_locales'
if (Test-Path -LiteralPath $locales -PathType Container) {
    Copy-Item -LiteralPath $locales -Destination (Join-Path $extension '_locales') -Recurse -Force
}
$tutorialAssets = Join-Path $RepositoryRoot 'assets\tutorial'
if (Test-Path -LiteralPath $tutorialAssets -PathType Container) {
    New-Item -ItemType Directory -Path (Join-Path $extension 'assets') -Force | Out-Null
    Copy-Item -LiteralPath $tutorialAssets -Destination (Join-Path $extension 'assets\tutorial') -Recurse -Force
}
New-Item -ItemType Directory -Path (Join-Path $extension 'assets') -Force | Out-Null
Copy-Item -LiteralPath $setup -Destination (Join-Path $extension 'assets\codex-connector.exe') -Force
if ($UpdateConnectorAsset) {
    New-Item -ItemType Directory -Path (Join-Path $RepositoryRoot 'assets') -Force | Out-Null
    Copy-Item -LiteralPath $setup -Destination (Join-Path $RepositoryRoot 'assets\codex-connector.exe') -Force
}
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'install.ps1') -Destination (Join-Path $package 'install.ps1') -Force
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'uninstall.ps1') -Destination (Join-Path $package 'uninstall.ps1') -Force
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'README.md') -Destination (Join-Path $package 'README.md') -Force
Copy-Item -LiteralPath (Join-Path $RepositoryRoot 'docs\quick-start.txt') -Destination (Join-Path $package '开始使用.txt') -Force
$manifest = Get-Content -LiteralPath (Join-Path $extension 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$hashes = Get-ChildItem -LiteralPath $package -File -Recurse | Where-Object { $_.Name -ne 'SHA256SUMS.txt' } | ForEach-Object {
    $relative = $_.FullName.Substring($package.Length + 1).Replace('\', '/')
    (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant() + '  ' + $relative
}
[IO.File]::WriteAllLines((Join-Path $package 'SHA256SUMS.txt'), [string[]]$hashes, (New-Object Text.UTF8Encoding($false)))
$zip = Join-Path $OutputDirectory ('chatgpt-session-workbench-' + $manifest.version + '-windows.zip')
if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip -Force }
Compress-Archive -LiteralPath $package -DestinationPath $zip -CompressionLevel Optimal
$zipHash = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant()
[IO.File]::WriteAllText(($zip + '.sha256'), ($zipHash + '  ' + [IO.Path]::GetFileName($zip) + [Environment]::NewLine), (New-Object Text.UTF8Encoding($false)))
[pscustomobject]@{ packageDirectory = $package; executable = $executable; setup = $setup; archive = $zip; sha256 = $zipHash; version = $manifest.version; compiler = $compiler } | ConvertTo-Json
