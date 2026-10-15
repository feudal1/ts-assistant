@echo off
rem Boot autostart entry (shortcut in shell:startup points here).
rem Starts API(8787)+Vite(5173), then opens the default browser once port 5173
rem is ready (cold boot is slow, a fixed 6s wait is not enough).
rem Exits immediately if already running. Web only: never starts TaskbarHost.
cd /d "%~dp0"
powershell -NoProfile -Command "$t=New-Object Net.Sockets.TcpClient;try{$t.Connect('127.0.0.1',5173);exit 0}catch{exit 1}" >nul 2>&1
if not errorlevel 1 exit /b 0
start "work-project-flow-dev" /min cmd /c "npm run dev:web+sw"
powershell -NoProfile -Command "for($i=0;$i -lt 180;$i++){Start-Sleep -Seconds 1;$t=New-Object Net.Sockets.TcpClient;try{$t.Connect('127.0.0.1',5173);Start-Process 'http://localhost:5173';break}catch{}}"
