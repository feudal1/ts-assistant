# 巡检 8787：没在听就通过计划任务拉起 chat-proxy。
# 计划任务「工作项目助手-chat-proxy巡检」以 -Loop 常驻，大约每 8 秒检查一次。
param([switch]$Loop)
$ErrorActionPreference = 'Continue'
$log = Join-Path $env:TEMP 'chat-proxy-watchdog.log'

function Test-Listen([int]$Port) {
  $t = New-Object Net.Sockets.TcpClient
  try { return $t.ConnectAsync('127.0.0.1', $Port).Wait(500) } catch { return $false } finally { $t.Close() }
}

function Write-Log([string]$msg) {
  Add-Content -Path $log -Value ("{0} {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg) -Encoding utf8
}

function Get-ProxyNodes {
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue | Where-Object {
    $_.CommandLine -and
    $_.CommandLine -match 'server[\\/]chat-proxy\.mjs' -and
    $_.CommandLine -notmatch 'concurrently'
  }
}


function Ensure-TabletAudioRelay {
  if (Test-Listen 8876) { return }
  if (-not (Get-ScheduledTask -TaskName 'tablet-audio-relay' -ErrorAction SilentlyContinue)) { return }
  Write-Log '8876 down, schtasks /Run tablet-audio-relay'
  & schtasks.exe /Run /TN 'tablet-audio-relay' | Out-Null
  if ($LASTEXITCODE -ne 0) {
    Write-Log ("schtasks /Run tablet-audio-relay failed exit=" + $LASTEXITCODE)
  }
}

function Ensure-Vite {
  if (Test-Listen 5173) { return }
  Write-Log '5173 down, schtasks /Run 工作项目助手-vite'
  & schtasks.exe /Run /TN '工作项目助手-vite' | Out-Null
  if ($LASTEXITCODE -ne 0) {
    Write-Log ("schtasks /Run vite failed exit=" + $LASTEXITCODE)
  }
}

function Get-DshGatewayNodes {
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue | Where-Object {
    $_.CommandLine -and $_.CommandLine -match 'dshWebGateway\.mjs'
  }
}

# DeepSeek Harness Web（3080）：网关自己会守护 dsh（3081）并 3 秒重启，这里只负责网关本身。
# 3080 没监听且没有网关进程就拉起；网关进程在但 15 秒还不监听，视为卡死，结束后续起。
function Ensure-DshWeb {
  if (Test-Listen 3080) { return }
  $running = @(Get-DshGatewayNodes)
  if ($running.Count -gt 0) {
    $stale = @($running | Where-Object { $_.CreationDate -and ((Get-Date) - $_.CreationDate).TotalSeconds -gt 15 })
    if ($stale.Count -eq 0) { return }
    foreach ($p in $stale) {
      Write-Log ("dshWebGateway pid " + $p.ProcessId + " exists but 3080 not listening, taskkill")
      & taskkill.exe /PID $p.ProcessId /T /F | Out-Null
    }
  } else {
    Write-Log '3080 down, starting dshWebGateway'
  }
  $node = 'D:\nodejs\node.exe'
  if (-not (Test-Path $node)) { $node = (Get-Command node.exe -ErrorAction SilentlyContinue | Select-Object -First 1).Source }
  if (-not $node) { Write-Log 'node.exe not found, cannot start dshWebGateway'; return }
  $gateway = Join-Path $PSScriptRoot 'server\dshWebGateway.mjs'
  if (-not (Test-Path $gateway)) { Write-Log ("dshWebGateway missing: " + $gateway); return }
  $local = Join-Path $PSScriptRoot '.local'
  New-Item -ItemType Directory -Force -Path $local | Out-Null
  try {
    Start-Process -FilePath $node -ArgumentList @($gateway) -WorkingDirectory $PSScriptRoot -WindowStyle Hidden `
      -RedirectStandardOutput (Join-Path $local 'dshWebGateway.out.log') `
      -RedirectStandardError (Join-Path $local 'dshWebGateway.err.log') | Out-Null
  } catch {
    Write-Log ("dshWebGateway start failed: " + $_.Exception.Message)
  }
}

function Ensure-Proxy {
  if (Test-Listen 8787) { return }
  $running = @(Get-ProxyNodes)
  if ($running.Count -gt 0) {
    Start-Sleep -Seconds 8
    if (Test-Listen 8787) { return }
    Write-Log ("chat-proxy pid " + (($running | ForEach-Object { $_.ProcessId }) -join ',') + " exists but 8787 not listening, will re-run task")
  } else {
    Write-Log '8787 down, schtasks /Run 工作项目助手-chat-proxy'
  }
  & schtasks.exe /Run /TN '工作项目助手-chat-proxy' | Out-Null
  if ($LASTEXITCODE -ne 0) {
    Write-Log ("schtasks /Run failed exit=" + $LASTEXITCODE)
  }
}

if ($Loop) {
  Write-Log 'watchdog loop start'
  while ($true) {
    try { Ensure-Proxy; Ensure-Vite; Ensure-TabletAudioRelay; Ensure-DshWeb } catch { Write-Log ("watchdog error: " + $_) }
    Start-Sleep -Seconds 8
  }
} else {
  Ensure-Proxy
  Ensure-Vite
  Ensure-DshWeb
}
