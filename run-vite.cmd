@echo off
cd /d E:\code\ts-assistant
echo ===== vite start %DATE% %TIME% =====>> "%TEMP%\vite-watchdog.log"
D:\nodejs\node.exe "E:\code\ts-assistant\node_modules\vite\bin\vite.js" --mode web >> "%TEMP%\vite-out.log" 2>> "%TEMP%\vite-err.log"
echo ===== vite exit %ERRORLEVEL% %DATE% %TIME% =====>> "%TEMP%\vite-watchdog.log"
