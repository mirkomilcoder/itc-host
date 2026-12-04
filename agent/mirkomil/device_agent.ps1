# ITC Host device agent for Windows (macOS and Linux have device_agent.py). Runs on YOUR OWN
# computer once you add it in the panel ("Qurilmalarim"). Windows PowerShell 5.1+, nothing to install.
#
#   $env:ITC_TOKEN='itc_device_...'; $env:ITC_SERVER='https://panel.example.com'; irm https://panel.example.com/device/agent.ps1 | iex
#
# One token = one computer: the first heartbeat binds the token to this machine's id (kept in
# ~/.itc-device-id, shared with the Python agent); the server refuses it from anywhere else.
# Sends a heartbeat (hostname, OS, Docker state) every 30 seconds; Ctrl+C to stop.
# Docker Desktop has no unattended install on Windows, so it is only checked and reported.

& {
  $ErrorActionPreference = 'Stop'
  $token = $env:ITC_TOKEN
  $server = "$env:ITC_SERVER".TrimEnd('/')
  if (-not $token -or -not $server) { Write-Host "ITC_TOKEN va ITC_SERVER kerak" -ForegroundColor Red; return }
  try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch {}

  $idFile = Join-Path $HOME '.itc-device-id'
  $mid = ''
  if (Test-Path $idFile) { $mid = (Get-Content $idFile -Raw).Trim() }
  if ($mid.Length -lt 8 -or $mid.Length -gt 64) {
    $mid = [guid]::NewGuid().ToString()
    Set-Content -Path $idFile -Value $mid -NoNewline
  }

  function Get-DockerState {
    $ErrorActionPreference = 'Continue'  # with 'Stop', docker's stderr lines would throw in Windows PowerShell 5.1
    if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { return @{ installed = $false; running = $false; error = $null } }
    $out = (& docker info 2>&1 | Out-String)
    if ($LASTEXITCODE -eq 0) { return @{ installed = $true; running = $true; error = $null } }
    $msg = $out.Trim(); if ($msg.Length -gt 300) { $msg = $msg.Substring($msg.Length - 300) }
    return @{ installed = $true; running = $false; error = $msg }
  }

  function Deploy-Project($repo, $branch) {
    # shortcut: only Dockerfile repos run here — no framework auto-detection (that's engine.py,
    # server-side only); the app's real port isn't known so it's published with an ephemeral one.
    $name = (($repo.TrimEnd('/') -split '/')[-1] -replace '\.git$', '').ToLower() -replace '[^a-z0-9-]+', '-'
    $name = $name.Trim('-'); if (-not $name) { $name = 'app' }; if ($name.Length -gt 40) { $name = $name.Substring(0, 40) }
    $appsDir = Join-Path $HOME '.itc-host\apps'
    New-Item -ItemType Directory -Force -Path $appsDir | Out-Null
    $path = Join-Path $appsDir $name
    $ErrorActionPreference = 'Continue'
    if (Test-Path (Join-Path $path '.git')) {
      & git -C $path fetch --depth 1 origin $branch 2>&1 | Out-Null
      if ($LASTEXITCODE -eq 0) { & git -C $path reset --hard "origin/$branch" 2>&1 | Out-Null }
    } else {
      & git clone --branch $branch --depth 1 $repo $path 2>&1 | Out-Null
    }
    if ($LASTEXITCODE -ne 0) { return "git xatosi (chiqish kodi $LASTEXITCODE)" }
    if (-not (Test-Path (Join-Path $path 'Dockerfile'))) { return "Bu repoda Dockerfile topilmadi - hozircha faqat Dockerfile bo'lgan loyihalar qurilmada ishga tushadi." }
    $container = "itc-device-$name"
    $buildOut = (& docker build -t $container $path 2>&1 | Out-String)
    if ($LASTEXITCODE -ne 0) { return "docker build xatosi: $($buildOut.Substring([Math]::Max(0, $buildOut.Length - 300)))" }
    & docker rm -f $container 2>&1 | Out-Null
    $runOut = (& docker run -d -P --restart unless-stopped --name $container $container 2>&1 | Out-String)
    if ($LASTEXITCODE -ne 0) { return "docker run xatosi: $($runOut.Substring([Math]::Max(0, $runOut.Length - 300)))" }
    $ports = (& docker port $container 2>&1 | Out-String).Trim()
    return "$name ishga tushdi. Portlar: $(if ($ports) { $ports } else { 'aniqlanmadi' })"
  }

  $os = (Get-CimInstance Win32_OperatingSystem -ErrorAction SilentlyContinue).Caption
  if (-not $os) { $os = [Environment]::OSVersion.VersionString }
  Write-Host "ITC Host device agent: $env:COMPUTERNAME -> $server"
  $docker = Get-DockerState
  if (-not $docker.installed) { Write-Host "Docker topilmadi. Docker Desktop'ni o'rnating: https://www.docker.com/products/docker-desktop" -ForegroundColor Yellow }

  $told = $false
  while ($true) {
    $body = @{
      machine_id = $mid; hostname = $env:COMPUTERNAME; os = "$os"
      metrics = @{ cpu_count = [Environment]::ProcessorCount; docker = $docker }
    } | ConvertTo-Json -Depth 4 -Compress
    try {
      $reply = Invoke-RestMethod -Method Post -Uri "$server/api/device/heartbeat" -Body ([Text.Encoding]::UTF8.GetBytes($body)) `
        -ContentType 'application/json' -Headers @{ Authorization = "Bearer $token" } -UserAgent 'itc-host-device-agent' -TimeoutSec 10
      if (-not $told) { Write-Host "Ulandi. Panelda qurilma «Ulangan» bo'ladi. Oynani yopmang (Ctrl+C - to'xtatish)." -ForegroundColor Green; $told = $true }
      # the server's one command (docker.install): Windows has no unattended install, so point at the download
      if ($reply.cmd -and $reply.cmd.verb -eq 'docker.install') { Write-Host "Server Docker'ni qayta o'rnatishni so'radi. Docker Desktop'ni o'rnating: https://www.docker.com/products/docker-desktop" -ForegroundColor Yellow }
      elseif ($reply.cmd -and $reply.cmd.verb -eq 'project.deploy') {
        $a = $reply.cmd.args
        Write-Host "Loyihani deploy qilish so'raldi: $($a.repo) ($($a.branch))"
        Write-Host (Deploy-Project $a.repo $a.branch)
      }
      $docker = Get-DockerState
    } catch {
      $code = 0
      if ($_.Exception.Response) { $code = [int]$_.Exception.Response.StatusCode }
      if ($code -eq 401) { Write-Host "Token bekor qilingan yoki qurilma o'chirilgan - panelda yangi buyruq oling." -ForegroundColor Red; return }
      if ($code -eq 409) { Write-Host "Bu token boshqa qurilmaga ulangan. Bitta token = bitta qurilma: panelda yangi qurilma qo'shing." -ForegroundColor Red; return }
      Write-Host "ulanib bo'lmadi: $($_.Exception.Message)" -ForegroundColor Yellow
    }
    Start-Sleep -Seconds 30
  }
}
