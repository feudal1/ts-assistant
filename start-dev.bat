@echo off
rem Dev launcher (no Electron): C# TaskbarHost (bottom bar) + API(8787) + Vite(5173) web.
rem TaskbarHost retries loading http://localhost:5173 until vite is up, so start order doesn't matter.
cd /d "%~dp0"
start "taskbar-host" "%~dp0csharp_taskbar\TaskbarHost.exe"
start "work-project-flow-dev" /min cmd /c "npm run dev:web+sw"
