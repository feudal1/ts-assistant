# Boot autostart, no visible windows. Fired by the Scheduled Task
# '工作项目助手-开机启动' (trigger = at logon, register via
# register-boot-task.ps1). The old shell:startup shortcut was throttled
# by Explorer's startup-item delay: on a busy logon it fired ~3 minutes
# late (2026-10-20: logon 19:27, fired 19:30:31), so it was removed.
# Task action:
#   powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File start-on-boot.ps1
# Twin of start-on-boot.bat (manual runs, shows progress). Starts
# API(8787)+Vite(5173) in a hidden console, opens the browser once port 5173
# answers. If already running, still opens the browser. Web only, never TaskbarHost.
# boot-status.log = append-per-run lines (triggered / already running /
# ready / timeout); boot-log.txt = npm/server output, reset each boot.
# (Two files: a cmd >> redirect holds its own write pointer, so appending
# status into the same file gets clobbered by late npm output.)
$ErrorActionPreference = 'Continue'
Set-Location -LiteralPath $PSScriptRoot
$log = Join-Path $PSScriptRoot 'boot-log.txt'
$status = Join-Path $PSScriptRoot 'boot-status.log'
$now = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'

function Test-Port([int]$Port) {
  # Bounded wait: a bare Connect() can hang for minutes right after a
  # hibernate/fast-startup resume while the network stack reinitializes.
  $t = New-Object Net.Sockets.TcpClient
  try { return $t.ConnectAsync('127.0.0.1', $Port).Wait(500) } catch { return $false } finally { $t.Close() }
}

"triggered at " + $now | Out-File -FilePath $status -Append -Encoding utf8

if (Test-Port 5173) {
  "already running at " + $now + ", browser opened" | Out-File -FilePath $status -Append -Encoding utf8
  Start-Process 'http://localhost:5173'
  exit 0
}

("==== boot " + $now + " ====") | Out-File -FilePath $log -Encoding utf8
("==== boot " + $now + " ====") | Out-File -FilePath $status -Append -Encoding utf8
Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', "npm run dev:web+sw >> `"$log`" 2>&1" -WorkingDirectory $PSScriptRoot -WindowStyle Hidden

$ready = $false
for ($i = 0; $i -lt 360; $i++) {
  Start-Sleep -Milliseconds 500
  if (Test-Port 5173) { $ready = $true; break }
}
if ($ready) {
  ("ready after " + ($i * 0.5) + "s at " + (Get-Date -Format 'HH:mm:ss') + ", browser opened") | Out-File -FilePath $status -Append -Encoding utf8
  Start-Process 'http://localhost:5173'
} else {
  "TIMEOUT after 180s, npm output in boot-log.txt" | Out-File -FilePath $status -Append -Encoding utf8
}
