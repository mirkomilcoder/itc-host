# ITC-HOST: one command from your PC -> latest GitHub -> built -> uploaded -> installed on the server.
#
#   .\bin\update-server.ps1            pull origin/main, build, upload, install (asks the sudo password once)
#   .\bin\update-server.ps1 -NoInstall stop after the upload (the install step needs the server's sudo password)
#   .\bin\update-server.ps1 -Push      also push your local main to GitHub once the install worked
#   .\bin\update-server.ps1 -Server x  another ssh host (default: server)
#
# It never force-pushes, never touches Tailscale, and keeps the previous upload as ~/mk-src.prev on the server.
# The server has no Node, so the panel is built here; update-gw.sh on the server swaps the files in and
# rolls itself back if a service does not come up.
param([string]$Server = 'server', [switch]$NoInstall, [switch]$Push)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Set-Location $repo

function Step($t) { Write-Host "`n==> $t" -ForegroundColor Cyan }
function Run([string]$what, [scriptblock]$cmd) {
  & $cmd
  if ($LASTEXITCODE -ne 0) { throw "$what muvaffaqiyatsiz (kod $LASTEXITCODE)" }
}

Step 'GitHub dan yangiliklar'
if (git status --porcelain --untracked-files=no) { throw "Lokal o'zgarishlar commit qilinmagan. Avval commit yoki stash qiling." }
$branch = (git branch --show-current)
if ($branch -ne 'main') { throw "main branchda emassiz ($branch). 'git checkout main' qiling." }
Run 'git fetch' { git fetch origin }
$old = (git rev-parse HEAD)
$new = @(git log --format='  %h %an: %s' HEAD..origin/main)
if ($new.Count -eq 0) { Write-Host '  GitHub da yangi narsa yo`q' } else { $new; Write-Host "  Jami: $($new.Count) ta yangi commit" }
if ($new.Count -gt 0) {
  git merge --no-edit origin/main
  if ($LASTEXITCODE -ne 0) {
    git merge --abort
    throw "Birlashtirib bo'lmadi (konflikt). Hech narsa o'zgarmadi; konfliktni qo'lda hal qiling."
  }
}

Step 'Panelni build qilish'
$lockChanged = (git diff --name-only $old HEAD -- web/package.json web/package-lock.json)
Push-Location web
try {
  if (-not (Test-Path node_modules) -or $lockChanged) { Run 'npm ci' { npm ci --no-audit --no-fund } }
  Run 'npm run build' { npm run build }
} finally { Pop-Location }

Step 'Serverga yuklash'
$tmp = Join-Path $env:TEMP 'itc-src.tgz'
Run 'tar' { & "$env:SystemRoot\System32\tar.exe" --exclude=__pycache__ -czf $tmp agent configs web/dist paas/templates }  # Windows tar: Git's tar chokes on C:\ paths
Run 'scp' { scp -q $tmp "${Server}:/tmp/itc-src.tgz" }
Remove-Item $tmp -Force
$swap = 'set -e; rm -rf ~/mk-src.new; mkdir ~/mk-src.new; tar -xzf /tmp/itc-src.tgz -C ~/mk-src.new; rm -f /tmp/itc-src.tgz; ' +
        'rm -rf ~/mk-src.prev; mv ~/mk-src ~/mk-src.prev; mv ~/mk-src.new ~/mk-src; echo ~/mk-src yangilandi, eskisi ~/mk-src.prev da'  # no double quotes or parentheses: Windows PowerShell 5.1 mangles them in native args
Run 'ssh (almashtirish)' { ssh $Server $swap }

if ($NoInstall) {
  Write-Host "`nYuklandi. O'rnatish uchun:  ssh -t $Server `"sudo bash ~/mk-src/configs/itc/update-gw.sh`"" -ForegroundColor Yellow
  return
}

Step "Serverda o'rnatish (sudo parolini so'raydi)"
Run "o'rnatish" { ssh -t $Server 'sudo bash ~/mk-src/configs/itc/update-gw.sh' }

if ($Push) {
  Step 'GitHub ga push'
  Run 'git push' { git push origin main }
}
Write-Host "`nTayyor: server yangilandi." -ForegroundColor Green
