@echo off
rem Dev launcher (web only): API(8787) + Vite(5173), then open the configured homepage in the default browser.
rem Optional: start-dev.bat tunnel  → also starts Cloudflare quick tunnel (trycloudflare URL).
cd /d "%~dp0"
if /I "%~1"=="tunnel" (
  start "work-project-flow-dev" /min cmd /c "npm run dev:tunnel"
) else (
  start "work-project-flow-dev" /min cmd /c "npm run dev:web+sw"
  timeout /t 6 /nobreak >nul
  start "" "http://localhost:5173"
)
