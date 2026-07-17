@echo off
cd /d "%~dp0"
set "ELECTRON_OVERRIDE_DIST_PATH="
set "ELECTRON_SKIP_BINARY_DOWNLOAD="
set "ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/"
if not exist "node_modules\electron\cli.js" (
  echo First run: installing Electron dependencies...
  where npm >nul 2>nul
  if errorlevel 1 (
    echo npm was not found. Install Node.js first.
    pause
    exit /b 1
  )
  call npm ci --ignore-scripts=false
  if errorlevel 1 (
    echo npm ci failed.
    pause
    exit /b 1
  )
)
if not exist "node_modules\electron\dist\electron.exe" (
  echo Electron binary is missing. Trying install.js...
  call node node_modules\electron\install.js
)
if not exist "node_modules\electron\dist\electron.exe" (
  echo install.js did not produce electron.exe. Trying PowerShell fallback...
  for /f "tokens=*" %%V in ('node -p "require('./node_modules/electron/package').version"') do set "ELECTRON_VERSION=%%V"
  if not defined ELECTRON_VERSION (
    echo Cannot determine Electron version.
    pause
    exit /b 1
  )
  echo Electron version: %ELECTRON_VERSION%
  powershell -NoProfile -ExecutionPolicy Bypass -Command ^
    "$ver = $env:ELECTRON_VERSION;" ^
    "$url = \"https://npmmirror.com/mirrors/electron/$ver/electron-v$ver-win32-x64.zip\";" ^
    "Write-Host \"Downloading $url\";" ^
    "$tmp = \"$env:TEMP\electron-$ver.zip\";" ^
    "try { Invoke-WebRequest -Uri $url -OutFile $tmp -UseBasicParsing } catch { Write-Host \"Download failed: $_\"; exit 1 };" ^
    "$dist = \"$PWD\node_modules\electron\dist\";" ^
    "if (Test-Path $dist) { Remove-Item $dist -Recurse -Force };" ^
    "New-Item -ItemType Directory -Path $dist -Force | Out-Null;" ^
    "Add-Type -AssemblyName System.IO.Compression.FileSystem;" ^
    "[System.IO.Compression.ZipFile]::ExtractToDirectory($tmp, $dist);" ^
    "Remove-Item $tmp -Force;" ^
    "if (Test-Path \"$dist\electron.exe\") { Write-Host 'Electron extracted OK' } else { Write-Host 'electron.exe still missing after extraction'; exit 1 }"
  if errorlevel 1 (
    echo PowerShell fallback failed.
    pause
    exit /b 1
  )
)
if not exist "node_modules\electron\dist\electron.exe" (
  echo Electron binary is still missing. Cannot start.
  pause
  exit /b 1
)
start "Work Project Assistant" "%~dp0node_modules\electron\dist\electron.exe" .
