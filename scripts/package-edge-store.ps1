[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$ExtensionDirectory,
    [Parameter(Mandatory = $true)][string]$OutputDirectory
)
$ErrorActionPreference = 'Stop'
$ExtensionDirectory = [IO.Path]::GetFullPath($ExtensionDirectory)
$OutputDirectory = [IO.Path]::GetFullPath($OutputDirectory)
if ($OutputDirectory.StartsWith($ExtensionDirectory.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase) -or $OutputDirectory -eq $ExtensionDirectory) { throw 'Store output must be outside the extension directory.' }
$manifest = Get-Content -LiteralPath (Join-Path $ExtensionDirectory 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
if ($manifest.manifest_version -ne 3 -or $manifest.version -notmatch '^\d+\.\d+\.\d+(\.\d+)?$') { throw 'Invalid extension manifest.' }
if (-not (Test-Path -LiteralPath (Join-Path $ExtensionDirectory 'assets\codex-connector.exe') -PathType Leaf)) { throw 'Build the bundled connector before packaging the store ZIP.' }
New-Item -ItemType Directory -Path $OutputDirectory -Force | Out-Null
$zip = Join-Path $OutputDirectory ('chatgpt-session-workbench-' + $manifest.version + '-edge-store.zip')
if (Test-Path -LiteralPath $zip -PathType Leaf) { Remove-Item -LiteralPath $zip -Force }
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::CreateFromDirectory($ExtensionDirectory, $zip, [IO.Compression.CompressionLevel]::Optimal, $false)
$archive = [IO.Compression.ZipFile]::OpenRead($zip)
$count = 0
try {
    $names = New-Object 'Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
    foreach ($entry in $archive.Entries) {
        if (-not $entry.Name) { continue }
        if (-not $names.Add($entry.FullName)) { throw 'Duplicate ZIP entry.' }
        if ($entry.FullName.Contains('\') -or $entry.FullName.StartsWith('/') -or $entry.FullName.Split('/') -contains '..') { throw 'Invalid ZIP path.' }
        $stream = $entry.Open(); $sha = [Security.Cryptography.SHA256]::Create()
        try { $hash = ([BitConverter]::ToString($sha.ComputeHash($stream))).Replace('-', '') }
        finally { $stream.Dispose(); $sha.Dispose() }
        if ($hash -ne (Get-FileHash -LiteralPath (Join-Path $ExtensionDirectory $entry.FullName) -Algorithm SHA256).Hash) { throw ('ZIP checksum mismatch: ' + $entry.FullName) }
        $count++
    }
    if (-not $names.Contains('manifest.json') -or -not $names.Contains('assets/codex-connector.exe')) { throw 'Store ZIP is missing its root manifest or connector.' }
    if ($count -ne @(Get-ChildItem -LiteralPath $ExtensionDirectory -File -Recurse).Count) { throw 'Store ZIP file count differs.' }
} finally { $archive.Dispose() }
$hash = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant()
[IO.File]::WriteAllText(($zip + '.sha256'), ($hash + '  ' + [IO.Path]::GetFileName($zip) + [Environment]::NewLine), (New-Object Text.UTF8Encoding($false)))
[pscustomobject]@{ passed = $true; version = $manifest.version; files = $count; sha256 = $hash; path = $zip } | ConvertTo-Json
