@echo off
cd /d "%~dp0"
set "ELECTRON_OVERRIDE_DIST_PATH="
set "ELECTRON_SKIP_BINARY_DOWNLOAD="
set "ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/"
set "ELECTRON_EXECUTABLE="

REM Prefer an Electron already installed globally. This avoids downloading the
REM Electron binary on client machines that already have the matching runtime.
for /f "delims=" %%E in ('where electron 2^>nul') do if not defined ELECTRON_EXECUTABLE set "ELECTRON_EXECUTABLE=%%E"
if not defined ELECTRON_EXECUTABLE if exist "%~dp0..\..\node_modules\electron\dist\electron.exe" set "ELECTRON_EXECUTABLE=%~dp0..\..\node_modules\electron\dist\electron.exe"
if not defined ELECTRON_EXECUTABLE if exist "%~dp0..\node_modules\electron\dist\electron.exe" set "ELECTRON_EXECUTABLE=%~dp0..\node_modules\electron\dist\electron.exe"
if not defined ELECTRON_EXECUTABLE if exist "node_modules\electron\dist\electron.exe" set "ELECTRON_EXECUTABLE=%~dp0node_modules\electron\dist\electron.exe"

REM The Vite Electron main bundle keeps CJS runtime dependencies external.
REM Prefer the shared dependency cache before falling back to npm ci.
set "LOCAL_NODE_MODULES=%~dp0node_modules"
set "SHARED_NODE_MODULES=%~dp0..\..\node_modules"
if exist "%LOCAL_NODE_MODULES%\exceljs\package.json" goto runtime_deps_ready
if exist "%SHARED_NODE_MODULES%\exceljs\package.json" (
  echo Linking runtime dependencies from %SHARED_NODE_MODULES% ...
  if not exist "%LOCAL_NODE_MODULES%" mkdir "%LOCAL_NODE_MODULES%"
  for %%P in (dotenv exceljs fast-xml-parser jspdf react react-dom react-markdown sql.js) do (
    if exist "%SHARED_NODE_MODULES%\%%P" if not exist "%LOCAL_NODE_MODULES%\%%P" mklink /J "%LOCAL_NODE_MODULES%\%%P" "%SHARED_NODE_MODULES%\%%P" >nul
  )
  goto runtime_deps_ready
)

echo Shared runtime dependencies are unavailable. Installing project dependencies...
where npm >nul 2>nul
if errorlevel 1 (
  echo npm was not found. Install Node.js first.
  pause
  exit /b 1
)
if defined ELECTRON_EXECUTABLE (
  call npm ci --omit=dev --ignore-scripts=false
) else (
  call npm ci --ignore-scripts=false
)
if errorlevel 1 (
  echo npm ci failed.
  pause
  exit /b 1
)
if not defined ELECTRON_EXECUTABLE if exist "node_modules\electron\dist\electron.exe" set "ELECTRON_EXECUTABLE=%~dp0node_modules\electron\dist\electron.exe"

:runtime_deps_ready

if not defined ELECTRON_EXECUTABLE (
  echo Electron is not available globally or locally. Cannot start.
  pause
  exit /b 1
)

REM Replace the desktop shortcut on every launch so it always points here.
set "WORK_ASSISTANT_BAT=%~f0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$desktop = [Environment]::GetFolderPath('Desktop'); $shortcut = Join-Path $desktop '工作项目助手.lnk'; if (Test-Path -LiteralPath $shortcut) { Remove-Item -LiteralPath $shortcut -Force }; $ws = New-Object -ComObject WScript.Shell; $sc = $ws.CreateShortcut($shortcut); $sc.TargetPath = $env:WORK_ASSISTANT_BAT; $sc.WorkingDirectory = Split-Path -Parent $env:WORK_ASSISTANT_BAT; $sc.Description = '工作项目助手'; $sc.Save()"

echo Using Electron: %ELECTRON_EXECUTABLE%
start "Work Project Assistant" "%ELECTRON_EXECUTABLE%" .
