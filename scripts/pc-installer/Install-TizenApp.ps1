<#
.SYNOPSIS
    Installs/updates a Tizen TV .wgt app from a GitHub repo's releases, directly
    from this PC over SDB — no on-device installer app needed.

.DESCRIPTION
    Exists because TV-side installers (TizenBrewInstaller, TizenBrew's own
    update mechanism) require the TV's Developer Mode "Host PC IP" set to
    127.0.0.1, which conflicts with standalone's proxy path wanting Host PC
    IP set to this PC's real address instead (see this repo's AGENTS.md
    "Known unresolved issues" for why — short version: neither path is
    simply "correct", but this conflict exists regardless of which one you
    use). SDB installs work identically over a network connection as over
    USB, so this does the whole install from the PC side instead, using
    whatever Host PC IP is already set.

    Remembers repos you've used before (like TizenBrewInstaller's own saved
    repos list) in installer-config.json next to this script, along with
    each repo's app id and the version this script last installed.

    Does NOT query the TV for installed versions live — tested on-device,
    this TV's `sdb shell 0 <cmd>` only responds to specific whitelisted
    "wascmd" commands (debug, vd_appinstall, was_execute, etc.); generic
    commands (ls, echo, pkgcmd -l) produce no output at all, so there's no
    reliable live inventory to query. TizenBrewInstaller has the same
    constraint and works around it the same way: track locally what was
    last installed via this tool, compare that against GitHub's latest.
    This means if you install something through a *different* tool (or a
    fresh TV that's never seen this script before), this script won't know
    about it until you install through it at least once.

.PARAMETER TvIp
    The TV's IP address. Prompted for if not supplied and not already saved.

.PARAMETER Owner
    GitHub repo owner (e.g. "KrX3D"). Prompted for (with saved repos to pick
    from) if not supplied.

.PARAMETER Repo
    GitHub repo name (e.g. "TizenTube"). Prompted for if not supplied.

.PARAMETER Version
    Release tag to install, or "latest" (default). Prompted for (with a
    pickable list of recent releases, showing what's already installed per
    this script's local record) if not supplied.

.PARAMETER CheckOnly
    Just show cached install status (installed vs. latest known version)
    for a repo, without downloading or installing anything.

.EXAMPLE
    .\Install-TizenApp.ps1
    Fully interactive: pick a saved repo (or add a new one), see whether an
    update is available, pick a release (defaults to latest), install it.

.EXAMPLE
    .\Install-TizenApp.ps1 -TvIp 192.168.70.169 -Owner KrX3D -Repo TizenTube -Version latest
    Non-interactive, e.g. for scripting/automation.

.EXAMPLE
    .\Install-TizenApp.ps1 -Owner KrX3D -Repo TizenTube -CheckOnly
    Just report whether an update is available, without installing.
#>

param(
    [string]$TvIp,
    [string]$Owner,
    [string]$Repo,
    [string]$Version,
    [switch]$CheckOnly
)

$ErrorActionPreference = 'Stop'
$ConfigPath = Join-Path $PSScriptRoot 'installer-config.json'
$SdbPort = 26101

function Get-SdbPath {
    $candidates = @(
        'C:\tizentv-tools\sdb\sdb.exe',
        'C:\tizen-studio\tools\sdb.exe'
    )
    foreach ($c in $candidates) {
        if (Test-Path $c) { return $c }
    }
    throw "sdb.exe not found at any known location. Install it via 'npm install -g @tizentv/wits' (downloads it on first 'wits -i') or install Tizen Studio."
}

function Get-Config {
    if (Test-Path $ConfigPath) {
        return Get-Content $ConfigPath -Raw | ConvertFrom-Json
    }
    return [PSCustomObject]@{ repos = @(); lastTvIp = '' }
}

function Save-Config($config) {
    $config | ConvertTo-Json -Depth 5 | Set-Content -Path $ConfigPath -Encoding UTF8
}

function Get-RepoEntry($config, [string]$owner, [string]$repo) {
    $entries = @($config.repos)
    foreach ($e in $entries) {
        if ($e.owner -eq $owner -and $e.repo -eq $repo) { return $e }
    }
    return $null
}

function Set-RepoEntry($config, [string]$owner, [string]$repo, [hashtable]$updates) {
    $entries = @($config.repos)
    $found = $false
    for ($i = 0; $i -lt $entries.Count; $i++) {
        if ($entries[$i].owner -eq $owner -and $entries[$i].repo -eq $repo) {
            foreach ($key in $updates.Keys) {
                $entries[$i] | Add-Member -MemberType NoteProperty -Name $key -Value $updates[$key] -Force
            }
            $found = $true
            break
        }
    }
    if (-not $found) {
        $newEntry = [PSCustomObject]@{
            owner                = $owner
            repo                 = $repo
            appId                = $null
            lastInstalledVersion = $null
            lastInstalledDate    = $null
            latestKnownVersion   = $null
            latestCheckedDate    = $null
        }
        foreach ($key in $updates.Keys) {
            $newEntry | Add-Member -MemberType NoteProperty -Name $key -Value $updates[$key] -Force
        }
        $entries += $newEntry
    }
    $config.repos = $entries
    Save-Config $config
    return $config
}

function Select-Repo {
    $config = Get-Config
    $saved = @($config.repos)
    if ($saved.Count -gt 0) {
        Write-Host "`nSaved repos:"
        for ($i = 0; $i -lt $saved.Count; $i++) {
            $e = $saved[$i]
            $status = if ($e.lastInstalledVersion) { "installed: $($e.lastInstalledVersion)" } else { "never installed via this script" }
            Write-Host "  [$($i + 1)] $($e.owner)/$($e.repo)  ($status)"
        }
        Write-Host "  [n] Add a new repo"
        $choice = Read-Host "Pick a repo (number or 'n')"
        if ($choice -ne 'n' -and $choice -match '^\d+$' -and [int]$choice -ge 1 -and [int]$choice -le $saved.Count) {
            $picked = $saved[[int]$choice - 1]
            return @{ Owner = $picked.owner; Repo = $picked.repo }
        }
    }
    $owner = Read-Host "GitHub repo owner (e.g. KrX3D)"
    $repo = Read-Host "GitHub repo name (e.g. TizenTube)"
    return @{ Owner = $owner; Repo = $repo }
}

function Get-Releases([string]$owner, [string]$repo) {
    $url = "https://api.github.com/repos/$owner/$repo/releases"
    return Invoke-RestMethod -Uri $url -Headers @{ 'User-Agent' = 'TizenTube-PC-Installer' }
}

function Get-WgtAsset($release) {
    $asset = $release.assets | Where-Object { $_.name -like '*.wgt' } | Select-Object -First 1
    if (-not $asset) { throw "Release '$($release.tag_name)' has no .wgt asset attached." }
    return $asset
}

function Show-UpdateStatus([string]$installed, [string]$latest) {
    if (-not $installed) {
        Write-Host "Not previously installed via this script. Latest available: $latest" -ForegroundColor Yellow
    } elseif ($installed -eq $latest) {
        Write-Host "Up to date (installed: $installed)." -ForegroundColor Green
    } else {
        Write-Host "Update available: $installed -> $latest" -ForegroundColor Yellow
    }
}

function Select-Release($releases, [string]$installedVersion) {
    if (-not $releases -or $releases.Count -eq 0) {
        throw "No releases found for this repo."
    }
    Write-Host "`nRecent releases:"
    $shown = $releases | Select-Object -First 15
    for ($i = 0; $i -lt $shown.Count; $i++) {
        $hasWgt = ($shown[$i].assets | Where-Object { $_.name -like '*.wgt' }) -ne $null
        $markers = @()
        if (-not $hasWgt) { $markers += 'no .wgt asset' }
        if ($installedVersion -and $shown[$i].tag_name -eq $installedVersion) { $markers += 'currently installed' }
        $suffix = if ($markers.Count -gt 0) { "  ($($markers -join ', '))" } else { '' }
        Write-Host "  [$($i + 1)] $($shown[$i].tag_name)$suffix"
    }
    Write-Host "  [Enter] = latest ($($shown[0].tag_name))"
    $choice = Read-Host "Pick a release (number, or Enter for latest)"
    if ([string]::IsNullOrWhiteSpace($choice)) { return $shown[0] }
    if ($choice -match '^\d+$' -and [int]$choice -ge 1 -and [int]$choice -le $shown.Count) {
        return $shown[[int]$choice - 1]
    }
    throw "Invalid selection."
}

function Connect-Tv([string]$sdb, [string]$tvIp) {
    Write-Host "Connecting to $tvIp..."
    & $sdb connect "${tvIp}:${SdbPort}" | ForEach-Object { Write-Host "  $_" }

    $devices = & $sdb devices
    $deviceLine = $devices | Select-String ([regex]::Escape($tvIp))
    if (-not $deviceLine) {
        throw "Device not found after connect. Check the TV IP, and that Developer Mode's Host PC IP is set to THIS PC's address (not 127.0.0.1)."
    }
    return ($deviceLine -split "`t")[0].Trim()
}

function Get-AppInstallDir([string]$sdb, [string]$deviceName) {
    $capability = & $sdb -s $deviceName capability
    $line = $capability | Select-String 'sdk_toolpath'
    if (-not $line) { throw "Could not determine app install path from device capability info." }
    $path = ($line -split ':', 2)[1].Trim()
    return "$path/"
}

function Get-WgtAppId([string]$wgtPath) {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [System.IO.Compression.ZipFile]::OpenRead($wgtPath)
    try {
        $configEntry = $zip.Entries | Where-Object { $_.FullName -eq 'config.xml' }
        if (-not $configEntry) { throw "config.xml not found inside $wgtPath — is this a valid .wgt?" }
        $stream = $configEntry.Open()
        $reader = New-Object System.IO.StreamReader($stream)
        $xmlContent = $reader.ReadToEnd()
        $reader.Close()
        $stream.Close()
    } finally {
        $zip.Dispose()
    }
    [xml]$configXml = $xmlContent
    $appNode = $configXml.widget.application
    if (-not $appNode) { throw "No <tizen:application> element found in config.xml." }
    return $appNode.id
}

function Install-WgtToTv([string]$wgtPath, [string]$tvIp) {
    $sdb = Get-SdbPath
    $deviceName = Connect-Tv $sdb $tvIp
    $installDir = Get-AppInstallDir $sdb $deviceName
    $appId = Get-WgtAppId $wgtPath

    $wgtFileName = Split-Path $wgtPath -Leaf
    $remotePath = "$installDir$wgtFileName"

    Write-Host "App id: $appId"
    Write-Host "Pushing $wgtFileName to $remotePath..."
    & $sdb -s $deviceName push $wgtPath $remotePath | ForEach-Object { Write-Host "  $_" }

    Write-Host "Installing..."
    $result = & $sdb -s $deviceName shell 0 vd_appinstall $appId $remotePath
    $result | ForEach-Object { Write-Host "  $_" }
    if ($result -match 'failed\[') {
        throw "Install failed. See sdb output above."
    }
    Write-Host "`nDone. $appId installed from $wgtFileName." -ForegroundColor Green
    return $appId
}

# ── Main ─────────────────────────────────────────────────────────────────

if (-not $Owner -or -not $Repo) {
    $picked = Select-Repo
    $Owner = $picked.Owner
    $Repo = $picked.Repo
}

$config = Get-Config
$entry = Get-RepoEntry $config $Owner $Repo

Write-Host "`nFetching releases for $Owner/$Repo..."
$releases = Get-Releases $Owner $Repo
$latestTag = $releases[0].tag_name

$config = Set-RepoEntry $config $Owner $Repo @{
    latestKnownVersion = $latestTag
    latestCheckedDate  = (Get-Date).ToString('o')
}
$entry = Get-RepoEntry $config $Owner $Repo

Show-UpdateStatus $entry.lastInstalledVersion $latestTag

if ($CheckOnly) {
    return
}

if ($Version -and $Version -ne 'latest') {
    $release = $releases | Where-Object { $_.tag_name -eq $Version } | Select-Object -First 1
    if (-not $release) { throw "Release '$Version' not found in $Owner/$Repo." }
} elseif ($Version -eq 'latest') {
    $release = $releases | Select-Object -First 1
} else {
    $release = Select-Release $releases $entry.lastInstalledVersion
}

if (-not $TvIp) {
    $default = $config.lastTvIp
    $prompt = if ($default) { "TV IP address [$default]" } else { "TV IP address" }
    $inputIp = Read-Host $prompt
    $TvIp = if ([string]::IsNullOrWhiteSpace($inputIp)) { $default } else { $inputIp }
    if (-not $TvIp) { throw "TV IP address is required." }
}
$config.lastTvIp = $TvIp
Save-Config $config

$asset = Get-WgtAsset $release
$tempPath = Join-Path $env:TEMP $asset.name
Write-Host "Downloading $($asset.name) ($($release.tag_name))..."
Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $tempPath -Headers @{ 'User-Agent' = 'TizenTube-PC-Installer' }

try {
    $appId = Install-WgtToTv $tempPath $TvIp
    $config = Get-Config
    Set-RepoEntry $config $Owner $Repo @{
        appId                = $appId
        lastInstalledVersion = $release.tag_name
        lastInstalledDate    = (Get-Date).ToString('o')
    } | Out-Null
} finally {
    Remove-Item $tempPath -ErrorAction SilentlyContinue
}
