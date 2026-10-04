@echo off
rem Dev launcher (no Electron): C# TaskbarHost opens the configured homepage in the default browser, plus API(8787) + Vite(5173).
rem TaskbarHost does not show a taskbar and does not retry; start Vite first if the page should load on that first open.
rem Optional: start-dev.bat tunnel  → also starts Cloudflare quick tunnel (trycloudflare URL).
cd /d "%~dp0"
start "taskbar-host" "%~dp0csharp_taskbar\TaskbarHost.exe"
if /I "%~1"=="tunnel" (
  start "work-project-flow-dev" /min cmd /c "npm run dev:tunnel"
) else (
  start "work-project-flow-dev" /min cmd /c "npm run dev:web+sw"
)
