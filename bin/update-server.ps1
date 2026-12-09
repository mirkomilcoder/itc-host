# ITC-HOST: update the server from your PC with one command (or double-click update-server.cmd).
#
#   .\bin\update-server.ps1              the server downloads the latest GitHub release and installs it
#                                        (sudo itc-host update: checksum, tests, backup, health checks, rollback)
#   .\bin\update-server.ps1 -Check       only say whether a newer release exists
#   .\bin\update-server.ps1 -Local       install THIS checkout instead (builds the panel here, uploads it)
#   .\bin\update-server.ps1 -Local -Push also push your branch to GitHub once the install worked
#   .\bin\update-server.ps1 -Server x    another ssh host (default: server — your Tailscale ssh alias)
#   .\bin\update-server.ps1 -Force       install even when tests fail (otherwise it asks, default No)
#
# Tests gate every update: with -Local the panel's typecheck runs here; the Python tests always run on the
# server before anything there changes. It never force-pushes and never touches Tailscale, ssh or ufw.
param([string]$Server = 'server', [switch]$Local, [switch]$Check, [switch]$Push, [switch]$Force)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Set-Location $repo
$raw = 'https://raw.githubusercontent.com/mirkomilcoder/itc-host/main/configs/itc/itc-update.sh'

function Step($t) { Write-Host "`n==> $t" -ForegroundColor Cyan }
function AskAnyway([string]$why) {
  if ($Force) { Write-Host "!!! -Force: $why, baribir davom etilmoqda" -ForegroundColor Yellow; return }
  Write-Host "`n!!! $why. Serverda hech narsa o'zgartirilmadi." -ForegroundColor Red
  $a = Read-Host "Baribir o'rnatilsinmi? [y/N]"
  if ($a -notmatch '^[yYhH]$') { Write-Host "O'rnatilmadi." -ForegroundColor Yellow; exit 2 }
}
function Run([string]$what, [scriptblock]$cmd) {
  & $cmd
  if ($LASTEXITCODE -ne 0) { throw "$what muvaffaqiyatsiz (kod $LASTEXITCODE)" }
}
function Done([int]$code) {
  if ($code -eq 2) { Write-Host "`nO'rnatilmadi: testlar o'tmadi (server eski versiyada ishlayapti)." -ForegroundColor Yellow; exit 2 }
  if ($code -ne 0) { throw "o'rnatish muvaffaqiyatsiz (kod $code)" }
}
$envForce = if ($Force) { 'env ITC_FORCE=1 ' } else { '' }

if (-not $Local) {
  # no double quotes or parentheses below: Windows PowerShell 5.1 mangles them in native arguments
  $flag = if ($Check) { '--check' } else { '' }
  $cmd = "if test -x /usr/local/sbin/itc-update; then sudo ${envForce}/usr/local/sbin/itc-update $flag; " +
         "else curl -fsSL $raw -o /tmp/itc-update.sh && sudo ${envForce}bash /tmp/itc-update.sh $flag; fi"
  Step "Serverda: GitHub relizidan yangilash (sudo parolini so'raydi)"
  ssh -t $Server $cmd
  if ($Check -and $LASTEXITCODE -eq 10) { exit 0 }
  Done $LASTEXITCODE
  Write-Host "`nTayyor." -ForegroundColor Green
  return
}

Step 'Lokal nusxa'
if (git status --porcelain --untracked-files=no) { throw "Lokal o'zgarishlar commit qilinmagan. Avval commit yoki stash qiling." }
$branch = (git branch --show-current)
$sha = (git rev-parse --short HEAD)
Write-Host "  $branch @ $sha"

Step 'Panelni build qilish'
Push-Location web
try {
  if (-not (Test-Path node_modules)) { Run 'npm ci' { npm ci --no-audit --no-fund } }
  npm run typecheck
  if ($LASTEXITCODE -ne 0) { AskAnyway 'Panel typecheck xatolar topdi' }
  Run 'vite build' { npx vite build }
} finally { Pop-Location }

Step 'Serverga yuklash'
$tar = Join-Path $env:TEMP 'itc-host.tar'
if (Test-Path $tar) { Remove-Item $tar -Force }
Run 'git archive' { git archive --format=tar --prefix=itc-host/ -o $tar HEAD }
Set-Content -NoNewline -Encoding ascii VERSION "dev-$sha"
try {
  # Windows tar (bsdtar): append the built panel and VERSION under itc-host/
  Run 'tar' { & "$env:SystemRoot\System32\tar.exe" -r -f $tar -s ',^,itc-host/,' web/dist VERSION }
} finally { Remove-Item VERSION -Force }
Run 'scp' { scp -q $tar "${Server}:/tmp/itc-host.tar" }
Remove-Item $tar -Force

Step "Serverda o'rnatish (sudo parolini so'raydi)"
$cmd = 'set -e; rm -rf ~/itc-host-upload; mkdir -m 700 ~/itc-host-upload; tar -xf /tmp/itc-host.tar -C ~/itc-host-upload; rm -f /tmp/itc-host.tar; ' +
       "rc=0; sudo ${envForce}bash ~/itc-host-upload/itc-host/configs/itc/update.sh || rc=`$?; rm -rf ~/itc-host-upload; exit `$rc"
ssh -t $Server $cmd
Done $LASTEXITCODE

if ($Push) {
  Step 'GitHub ga push'
  Run 'git push' { git push origin $branch }
}
Write-Host "`nTayyor: server yangilandi ($branch @ $sha)." -ForegroundColor Green
