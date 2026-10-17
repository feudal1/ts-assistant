# Boot autostart, no visible windows. Startup shortcut runs:
#   powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File start-on-boot.ps1
# Twin of start-on-boot.bat (manual runs, shows progress). Starts
# API(8787)+Vite(5173) in a hidden console, opens the browser once port 5173
# answers. If already running, still opens the browser. Web only, never TaskbarHost.
# boot-status.log = boot/result lines; boot-log.txt = npm/server output.
# (Two files: a cmd >> redirect holds its own write pointer, so appending
# status into the same file gets clobbered by late npm output.)
$ErrorActionPreference = 'Continue'
Set-Location -LiteralPath $PSScriptRoot
$log = Join-Path $PSScriptRoot 'boot-log.txt'
$status = Join-Path $PSScriptRoot 'boot-status.log'

function Test-Port([int]$Port) {
  $t = New-Object Net.Sockets.TcpClient
  try { $t.Connect('127.0.0.1', $Port); return $true } catch { return $false } finally { $t.Close() }
}

if (Test-Port 5173) {
  "already running at " + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + ", browser opened" | Out-File -FilePath $status -Append -Encoding utf8
  Start-Process 'http://localhost:5173'
  exit 0
}

("==== boot " + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + " ====") | Out-File -FilePath $log -Encoding utf8
("==== boot " + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + " ====") | Out-File -FilePath $status -Encoding utf8
Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', "npm run dev:web+sw >> `"$log`" 2>&1" -WorkingDirectory $PSScriptRoot -WindowStyle Hidden

$ready = $false
for ($i = 0; $i -lt 180; $i++) {
  Start-Sleep -Seconds 1
  if (Test-Port 5173) { $ready = $true; break }
}
if ($ready) {
  ("ready after " + $i + "s at " + (Get-Date -Format 'HH:mm:ss') + ", browser opened") | Out-File -FilePath $status -Append -Encoding utf8
  Start-Process 'http://localhost:5173'
} else {
  "TIMEOUT after 180s, npm output in boot-log.txt" | Out-File -FilePath $status -Append -Encoding utf8
}
