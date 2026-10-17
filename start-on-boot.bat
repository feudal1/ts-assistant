@echo off
rem Manual/visible twin of start-on-boot.ps1 (the boot entry: shell:startup
rem shortcut runs the ps1 with a hidden window; double-clicking this bat shows
rem progress instead).
rem Starts API(8787)+Vite(5173) in a hidden console, then opens the default
rem browser once port 5173 is ready (cold boot is slow, a fixed 6s wait is not
rem enough). If already running, still opens the browser. Web only: never
rem starts TaskbarHost.
cd /d "%~dp0"
powershell -NoProfile -Command "$t=New-Object Net.Sockets.TcpClient;try{$t.Connect('127.0.0.1',5173);exit 0}catch{exit 1}" >nul 2>&1
if not errorlevel 1 (
  start "" "http://localhost:5173"
  exit /b 0
)
powershell -NoProfile -Command "Start-Process cmd -ArgumentList '/c','npm','run','dev:web+sw' -WindowStyle Hidden"
powershell -NoProfile -Command "for($i=0;$i -lt 180;$i++){Start-Sleep -Seconds 1;$t=New-Object Net.Sockets.TcpClient;try{$t.Connect('127.0.0.1',5173);Start-Process 'http://localhost:5173';break}catch{}}"
