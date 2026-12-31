# Run from the installed plugin. The launcher stays in place across updates.
[CmdletBinding(DefaultParameterSetName='Apply')]
param(
    [Parameter(Mandatory,Position=0,ParameterSetName='Apply')][string]$Zip,
    [Parameter(ParameterSetName='Apply')][string]$Checksum,
    [Parameter(Mandatory,ParameterSetName='Rollback')][switch]$Rollback,
    [Parameter(Mandatory,ParameterSetName='Status')][switch]$Status
)
$ErrorActionPreference='Stop'
$entry=Join-Path (Split-Path -Parent $PSScriptRoot) 'dist/entry.cjs'
function Sync-AgyDexSkill {
    & node (Join-Path $PSScriptRoot '../dist/server.cjs') sync-skill
    if($LASTEXITCODE){[Console]::Error.WriteLine('SKILL.md sync deferred until MCP startup.')}
}
if ($Status -or $Rollback) {
    $action=if($Status){'status'}else{'rollback'}
    & node $entry $action
    if($LASTEXITCODE){throw "AgyDex $action failed"}
    if($Rollback){Sync-AgyDexSkill}
    return
}
$zipFile=(Get-Item -LiteralPath $Zip).FullName
if(!$Checksum){$Checksum="$zipFile.sha256"}
$line=[IO.File]::ReadAllText((Get-Item -LiteralPath $Checksum).FullName).Trim()
if ($line -notmatch '^([a-f0-9]{64})  AgyDex-Install\.zip$'){throw 'Invalid AgyDex-Install.zip.sha256'}
$expected=$Matches[1]
Add-Type -AssemblyName System.IO.Compression
$stream=[IO.File]::OpenRead($zipFile)
try {
    $sha = [Security.Cryptography.SHA256]::Create()
    try {
        $actual = [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '').ToLowerInvariant()
    } finally { $sha.Dispose() }
    if($actual -ne $expected){throw 'AgyDex ZIP checksum mismatch'}
    $stream.Position=0
    $archive=[IO.Compression.ZipArchive]::new($stream,[IO.Compression.ZipArchiveMode]::Read,$true)
    $dir=Join-Path ([IO.Path]::GetTempPath()) ('agydex-snapshot-'+[guid]::NewGuid().ToString('N'))
    try {
        # Materialize only the fixed payload paths. Never use an archive name as a destination.
        foreach($file in @('plugin.json','mcp_config.json','hooks.json','skills/delegate-codex/SKILL.md',
                           'dist/entry.cjs','dist/runtime.json','dist/server.cjs','dist/THIRD-PARTY.txt',
                           'dist/app.html','dist/card.html')){
            $item=$archive.GetEntry("agydex/$file")
            if(!$item -or $item.Length -gt 32MB){throw "Missing or invalid $file"}
            $target=Join-Path $dir $file
            [IO.Directory]::CreateDirectory((Split-Path -Parent $target))|Out-Null
            $src=$item.Open()
            try {
                $dest=[IO.File]::Open($target,[IO.FileMode]::CreateNew)
                try {$src.CopyTo($dest)} finally {$dest.Dispose()}
            } finally {$src.Dispose()}
        }
        & node $entry update $dir
        if($LASTEXITCODE){throw 'AgyDex runtime update failed'}
        Sync-AgyDexSkill
    } finally {
        $archive.Dispose()
        if(Test-Path -LiteralPath $dir){
            $tmp=[IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\','/')
            $actual=(Get-Item -LiteralPath $dir -Force)
            if($actual.Parent.FullName -eq $tmp -and $actual.Name -match '^agydex-snapshot-[a-f0-9]{32}$' -and
               !($actual.Attributes -band [IO.FileAttributes]::ReparsePoint)){
                Remove-Item -LiteralPath $actual.FullName -Recurse -Force
            }
        }
    }
} finally {$stream.Dispose()}
