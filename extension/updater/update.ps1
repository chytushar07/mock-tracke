# Mock Tracker updater (SPEC §8.2). Run every 5 minutes by the "MockTracker updater" scheduled task.
# Checks the latest GitHub Release; if it is newer than this folder's extension, downloads the zip
# and copies it over the extension folder, manifest.json last. The extension then reloads itself
# between sections. Log: %LOCALAPPDATA%\MockTracker\updater.log
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$ext = Split-Path -Parent $PSScriptRoot
$logDir = Join-Path $env:LOCALAPPDATA 'MockTracker'
New-Item -ItemType Directory -Force $logDir | Out-Null
$log = Join-Path $logDir 'updater.log'
function Log($m) {
  if ((Test-Path $log) -and (Get-Item $log).Length -gt 200KB) { Remove-Item $log -Force }
  "$(Get-Date -Format s) $m" | Add-Content $log
}
try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $local = (Get-Content (Join-Path $ext 'manifest.json') -Raw | ConvertFrom-Json).version
  $release = Invoke-RestMethod 'https://api.github.com/repos/chytushar07/mock-tracke/releases/latest' -Headers @{ 'User-Agent' = 'mock-tracker-updater' } -TimeoutSec 30
  $remote = $release.tag_name.TrimStart('v')
  if ([version]$remote -le [version]$local) { exit 0 }
  $asset = $release.assets | Where-Object { $_.name -like 'mock-tracker-*.zip' } | Select-Object -First 1
  if (-not $asset) { throw "release $remote has no zip" }
  $tmp = Join-Path $env:TEMP "mt-update-$remote"
  $zip = "$tmp.zip"
  Remove-Item $tmp, $zip -Recurse -Force -ErrorAction SilentlyContinue
  Invoke-WebRequest $asset.browser_download_url -OutFile $zip -UseBasicParsing -TimeoutSec 180
  Expand-Archive $zip $tmp -Force
  $newManifest = Join-Path $tmp 'manifest.json'
  $v = (Get-Content $newManifest -Raw | ConvertFrom-Json).version
  if ($v -ne $remote) { throw "zip holds $v, release says $remote" }
  Get-ChildItem $tmp -Recurse -File | Where-Object { $_.FullName -ne $newManifest } | ForEach-Object {
    $dst = Join-Path $ext $_.FullName.Substring($tmp.Length + 1)
    New-Item -ItemType Directory -Force (Split-Path -Parent $dst) | Out-Null
    Copy-Item $_.FullName $dst -Force
  }
  Copy-Item $newManifest (Join-Path $ext 'manifest.json') -Force
  Remove-Item $tmp, $zip -Recurse -Force -ErrorAction SilentlyContinue
  Log "updated $local -> $remote"
} catch {
  Log "error: $($_.Exception.Message)"
  exit 1
}
