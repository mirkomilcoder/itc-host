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
