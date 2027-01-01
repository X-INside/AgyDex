# Run after building. Only ship the plugin runtime and its documentation.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
$root = Split-Path -Parent $PSScriptRoot
$manifest = Get-Content (Join-Path $root 'plugin.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$package = Get-Content (Join-Path $root 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
if ($manifest.name -ne 'agydex' -or $manifest.version -ne $package.version) {
    throw 'Check plugin ID and package version before packaging.'
}
if ($manifest.version -notmatch '^1\.0\.\d{10}$') { throw 'Expected AgyDex 1.0.YYYYMMDDHH' }
$out = Join-Path $root "release/v$($manifest.version)"
New-Item -ItemType Directory -Path $out -Force | Out-Null
$files = @(
    'plugin.json', 'hooks.json', 'mcp_config.json', 'assets/logo.svg',
    'assets/tasks-running-light.png', 'assets/tasks-running-dark.png',
    'assets/tasks-reply-light.png', 'assets/tasks-reply-dark.png',
    'assets/codex-progress-light.png', 'assets/codex-progress-dark.png',
    'assets/preferences-light.png', 'assets/preferences-dark.png',
    'assets/sessions-light.png', 'assets/sessions-dark.png',
    'skills/delegate-codex/SKILL.md', 'scripts/hot-update.ps1', 'dist/entry.cjs', 'dist/runtime.json',
    'dist/server.cjs', 'dist/app.html', 'dist/card.html',
    'sidecars/dispatch/launch.cjs', 'sidecars/dispatch/sidecar.json',
    'dist/THIRD-PARTY.txt', 'LICENSE', 'README.md', 'README.en.md'
)
$archiveName = 'AgyDex-Install.zip'
$zip = Join-Path $out $archiveName
$unexpected = Get-ChildItem -LiteralPath $out -Force | Where-Object { $_.Name -notin @($archiveName, "$archiveName.sha256", "$archiveName.tmp") }
if ($unexpected) { throw "Unexpected files in release folder $out. Use a clean version directory." }
$stream = [IO.File]::Create("$zip.tmp")
try {
    $archive = [IO.Compression.ZipArchive]::new($stream, [IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach ($file in $files) {
            $source = Join-Path $root $file
            $entry = $archive.CreateEntry("agydex/$file")
            $entry.LastWriteTime = [DateTimeOffset]::new(2000, 1, 1, 0, 0, 0, [TimeSpan]::Zero)
            $dest = $entry.Open()
            try {
                if ($file -like 'README*.md') {
                    # Source links in the installed docs point to this release's tag.
                    $base = 'https://github.com/X-INside/AgyDex'
                    $tag = "v$($manifest.version)"
                    $doc = [IO.File]::ReadAllText($source).Replace('](src/', "]($base/blob/$tag/src/")
                    $doc = $doc.Replace('](build.mjs)', "]($base/blob/$tag/build.mjs)")
                    $doc = $doc.Replace('](test/)', "]($base/tree/$tag/test/)")
                    $doc = $doc.Replace('](ui/)', "]($base/tree/$tag/ui/)")
                    $bytes = [Text.Encoding]::UTF8.GetBytes($doc)
                } else {
                    $bytes = [IO.File]::ReadAllBytes($source)
                }
                $dest.Write($bytes, 0, $bytes.Length)
            } finally { $dest.Dispose() }
        }
    } finally { $archive.Dispose() }
} finally { $stream.Dispose() }
Move-Item -LiteralPath "$zip.tmp" -Destination $zip -Force
$sha = [Security.Cryptography.SHA256]::Create()
try {
    $hash = [BitConverter]::ToString($sha.ComputeHash([IO.File]::ReadAllBytes($zip))).Replace('-', '').ToLowerInvariant()
} finally { $sha.Dispose() }
Set-Content -LiteralPath "$zip.sha256" -Value "$hash  $archiveName" -Encoding Ascii
Write-Output "AgyDex v$($manifest.version) packaged as $zip"
