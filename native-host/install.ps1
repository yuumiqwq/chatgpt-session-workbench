[CmdletBinding()]
param(
    [ValidatePattern('^[a-p]{32}$')][string]$ExtensionId,
    [string]$InstallDirectory,
    [string]$ExtensionDirectory,
    [string]$DefaultExtensionDirectory,
    [string]$CodexHome,
    [switch]$PlanOnly,
    [string]$PlanDirectory
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
$hostName = 'com.chatgpt_session_workbench.codex'
function Get-PayloadHash([string]$Path) {
    $stream = [IO.File]::OpenRead($Path)
    $sha = [Security.Cryptography.SHA256]::Create()
    try { return ([BitConverter]::ToString($sha.ComputeHash($stream))).Replace('-', '').ToLowerInvariant() }
    finally { $stream.Dispose(); $sha.Dispose() }
}
$registryPath = 'HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\' + $hostName
function Get-RegisteredDirectory {
    # Only reuse a local installation identified by both Edge and our own record.
    $key = Get-Item -LiteralPath $registryPath -ErrorAction SilentlyContinue
    if (-not $key) { return }
    $path = $key.GetValue('')
    if ($path -isnot [string] -or $path -notmatch '^[a-z]:\\') { return }
    try {
        $drive = [IO.DriveInfo]::new([IO.Path]::GetPathRoot($path))
        if ($drive.DriveType -ne 'Fixed' -or -not $drive.IsReady) { return }
        $directory = [IO.Path]::GetDirectoryName([IO.Path]::GetDirectoryName($path))
        if ($path -ne (Join-Path $directory "native-host\$hostName.json") -or -not [IO.File]::Exists($path)) { return }
        $record = Join-Path $directory 'install-state.json'
        if (-not [IO.File]::Exists($record)) { return }
        $saved = Get-Content -LiteralPath $record -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($saved.version -eq 1 -and $saved.installDirectory -eq $directory -and $saved.manifestPath -eq $path) {
            return $directory
        }
    } catch { return }
}
if (-not $InstallDirectory) { $InstallDirectory = Get-RegisteredDirectory }
if (-not $InstallDirectory) { $InstallDirectory = Join-Path $env:LOCALAPPDATA 'Programs\ChatGPTSessionWorkbench' }
function Get-ExtensionPath([string]$Path) {
    $full = [IO.Path]::GetFullPath($Path)
    if ($full.Length -gt [IO.Path]::GetPathRoot($full).Length) { $full = $full.TrimEnd([char[]]'\/') }
    if ($full -cmatch '^[a-z]:') { $full = $full.Substring(0, 1).ToUpperInvariant() + $full.Substring(1) }
    return $full
}
$InstallDirectory = [IO.Path]::GetFullPath($InstallDirectory)
$previous = $null
$statePath = Join-Path $InstallDirectory 'install-state.json'
if (Test-Path -LiteralPath $statePath -PathType Leaf) {
    $state = Get-Content -LiteralPath $statePath -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($state.version -ne 1 -or -not $state.installDirectory -or [IO.Path]::GetFullPath($state.installDirectory) -ne $InstallDirectory) {
        throw 'The existing installation record does not match this installation directory.'
    }
    $previous = $state
}
if (-not $CodexHome -and $previous.codexHome -and [IO.Directory]::Exists($previous.codexHome)) { $CodexHome = $previous.codexHome }
if (-not $CodexHome) {
    if ($env:CODEX_HOME) { $CodexHome = $env:CODEX_HOME }
    else { $CodexHome = Join-Path ([Environment]::GetFolderPath('UserProfile')) '.codex' }
}
$CodexHome = [IO.Path]::GetFullPath($CodexHome)
if (-not $ExtensionDirectory -and -not $ExtensionId) {
    if ($previous.extensionIdSource -eq 'explicit' -and $previous.extensionId -cmatch '^[a-p]{32}$') { $ExtensionId = $previous.extensionId }
    if ($previous) { $ExtensionDirectory = $previous.extensionDirectory }
    if (-not $ExtensionDirectory -and -not $ExtensionId) {
        $ExtensionDirectory = if ($DefaultExtensionDirectory) { $DefaultExtensionDirectory } else { Join-Path $PSScriptRoot 'extension' }
    }
}
if (-not (Test-Path -LiteralPath $CodexHome -PathType Container)) { throw 'CODEX_HOME_MISSING: Run Codex first or select its data directory.' }
if ($ExtensionDirectory) {
    $ExtensionDirectory = Get-ExtensionPath $ExtensionDirectory
    $extensionManifestPath = Join-Path $ExtensionDirectory 'manifest.json'
    if (-not (Test-Path -LiteralPath $extensionManifestPath -PathType Leaf)) { throw 'EXTENSION_DIRECTORY_MISSING: The extension directory does not contain manifest.json.' }
}
$idSource = 'explicit'
if (-not $ExtensionId) {
    $extensionManifest = Get-Content -LiteralPath $extensionManifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
    $bytes = [Text.Encoding]::Unicode.GetBytes($ExtensionDirectory)
    $idSource = 'windows-path'
    if ($extensionManifest.PSObject.Properties.Name -contains 'key') {
        $key = $extensionManifest.key
        if ($key -isnot [string] -or -not $key -or $key.Length -gt 102400) { throw 'Invalid manifest.key.' }
        if ($key.StartsWith('-----BEGIN')) {
            $key = $key -replace '\s+', ''
            if ($key -notmatch '^-----BEGIN[^-]*KEY-----(.+)-----END[^-]*KEY-----$') { throw 'Invalid manifest.key PEM.' }
            $key = $Matches[1]
        }
        try { $bytes = [Convert]::FromBase64String($key) } catch { throw 'Invalid manifest.key base64.' }
        if ($bytes.Length -eq 0) { throw 'Invalid empty manifest.key.' }
        $idSource = 'manifest-key'
    }
    $sha = [Security.Cryptography.SHA256]::Create()
    try { $digest = $sha.ComputeHash($bytes) } finally { $sha.Dispose() }
    $ExtensionId = -join (0..15 | ForEach-Object { [char](97 + ($digest[$_] -shr 4)); [char](97 + ($digest[$_] -band 15)) })
}
$native = Join-Path $InstallDirectory 'native-host'
$sourceNative = Join-Path $PSScriptRoot 'native-host'
if (-not (Test-Path -LiteralPath (Join-Path $sourceNative 'workbench-codex-host.exe') -PathType Leaf) -and
    [IO.Path]::GetFullPath($PSScriptRoot) -eq $InstallDirectory -and $previous.executable) {
    $recordedExe = [IO.Path]::GetFullPath($previous.executable)
    $expectedParent = Join-Path $native ([IO.Path]::GetFileName([IO.Path]::GetDirectoryName($recordedExe)))
    if ([IO.Path]::GetFileName($expectedParent) -cmatch '^v-[0-9a-f]{16}$' -and $recordedExe -eq (Join-Path $expectedParent 'workbench-codex-host.exe')) { $sourceNative = $expectedParent }
}
$sourceExe = Join-Path $sourceNative 'workbench-codex-host.exe'
$dependencies = @('zstd-x64.dll', 'zstd-x86.dll', 'zstd-LICENSE.txt')
$payloadHashes = foreach ($name in @('workbench-codex-host.exe') + $dependencies) {
    $source = Join-Path $sourceNative $name
    if (Test-Path -LiteralPath $source -PathType Leaf) { Get-PayloadHash $source }
    else { 'missing:' + $name }
}
$sha = [Security.Cryptography.SHA256]::Create()
try { $payloadHash = ([BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes(($payloadHashes -join '|'))))).Replace('-', '').ToLowerInvariant() }
finally { $sha.Dispose() }
# New payloads have new paths, so an existing browser connection can finish
# using its executable while registration switches to the new files.
$payloadDirectory = Join-Path $native ('v-' + $payloadHash.Substring(0, 16))
$hostPath = Join-Path $payloadDirectory 'workbench-codex-host.exe'
$manifestPath = Join-Path $native ($hostName + '.json')
$origins = @('chrome-extension://' + $ExtensionId + '/')
foreach ($origin in @($previous.allowedOrigins) + @($(if ($previous.extensionId -cmatch '^[a-p]{32}$') { 'chrome-extension://' + $previous.extensionId + '/' }))) {
    if ($origin -is [string] -and $origin -cmatch '^chrome-extension://[a-p]{32}/$' -and $origins -cnotcontains $origin) { $origins += $origin }
}
$hostManifest = [ordered]@{
    name = $hostName
    description = 'ChatGPT Session Workbench Codex status'
    path = $hostPath
    type = 'stdio'
    allowed_origins = $origins
}
$config = [ordered]@{ version = 1; codexHome = $CodexHome; desktopApproval = $true }
$plan = [ordered]@{
    version = 1
    extensionId = $ExtensionId
    extensionIdSource = $idSource
    installDirectory = $InstallDirectory
    codexHome = $CodexHome
    extensionDirectory = $ExtensionDirectory
    executable = $hostPath
    manifestPath = $manifestPath
    registryPath = $registryPath
    registryDefaultValue = $manifestPath
    allowedOrigins = $hostManifest.allowed_origins
    requiresAdministrator = $false
    preservesBrowserStorage = $true
}
$utf8 = New-Object Text.UTF8Encoding($false)
if ($PlanOnly) {
    if ($PlanDirectory) {
        $PlanDirectory = [IO.Path]::GetFullPath($PlanDirectory)
        New-Item -ItemType Directory -Path $PlanDirectory -Force | Out-Null
        [IO.File]::WriteAllText((Join-Path $PlanDirectory 'install-plan.json'), ($plan | ConvertTo-Json -Depth 5), $utf8)
        [IO.File]::WriteAllText((Join-Path $PlanDirectory ($hostName + '.json')), ($hostManifest | ConvertTo-Json -Depth 5), $utf8)
        [IO.File]::WriteAllText((Join-Path $PlanDirectory 'host-config.json'), ($config | ConvertTo-Json -Depth 5), $utf8)
    }
    $plan | ConvertTo-Json -Depth 5
    return
}
if (-not (Test-Path -LiteralPath $sourceExe -PathType Leaf)) { throw 'MISSING_INSTALL_FILES: The packaged native host executable was not found.' }
foreach ($name in $dependencies) {
    if (-not (Test-Path -LiteralPath (Join-Path $sourceNative $name) -PathType Leaf)) { throw 'MISSING_INSTALL_FILES: A compressed history reader dependency was not found.' }
}
if (-not (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'uninstall.ps1') -PathType Leaf)) { throw 'MISSING_INSTALL_FILES: The uninstall script was not found.' }
function Copy-PayloadFile([string]$Source, [string]$Destination) {
    if ((Test-Path -LiteralPath $Destination -PathType Leaf) -and (Get-PayloadHash $Source) -eq (Get-PayloadHash $Destination)) { return }
    Copy-Item -LiteralPath $Source -Destination $Destination -Force
}
function Write-InstalledJson([string]$Path, $Value) {
    $temporary = $Path + '.tmp-' + [Guid]::NewGuid().ToString('N')
    try {
        [IO.File]::WriteAllText($temporary, ($Value | ConvertTo-Json -Depth 5), $utf8)
        if (Test-Path -LiteralPath $Path -PathType Leaf) { [IO.File]::Replace($temporary, $Path, [NullString]::Value) }
        else { [IO.File]::Move($temporary, $Path) }
    } finally { if (Test-Path -LiteralPath $temporary -PathType Leaf) { Remove-Item -LiteralPath $temporary -Force } }
}
New-Item -ItemType Directory -Path $payloadDirectory -Force | Out-Null
Copy-PayloadFile $sourceExe $hostPath
foreach ($name in $dependencies) {
    $source = Join-Path $sourceNative $name
    $destination = Join-Path $payloadDirectory $name
    Copy-PayloadFile $source $destination
}
foreach ($name in @('install.ps1', 'uninstall.ps1')) {
    $source = Join-Path $PSScriptRoot $name
    $destination = Join-Path $InstallDirectory $name
    if ([IO.Path]::GetFullPath($source) -ne $destination) { Copy-Item -LiteralPath $source -Destination $destination -Force }
}
Write-InstalledJson (Join-Path $payloadDirectory 'host-config.json') $config
Write-InstalledJson $manifestPath $hostManifest
Write-InstalledJson (Join-Path $InstallDirectory 'install-state.json') $plan
New-Item -Path $registryPath -Force | Out-Null
Set-Item -LiteralPath $registryPath -Value $manifestPath
$plan | ConvertTo-Json -Depth 5
