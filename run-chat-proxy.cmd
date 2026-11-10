@echo off
cd /d E:\code\ts-assistant
if not exist "%TEMP%\node-reports" mkdir "%TEMP%\node-reports"
set NODE_OPTIONS=--report-on-fatalerror --report-directory=%TEMP%\node-reports
echo ===== start %DATE% %TIME% =====>> "%TEMP%\chat-proxy-watchdog.log"
D:\nodejs\node.exe server\chat-proxy.mjs >> "%TEMP%\chat-proxy-out.log" 2>> "%TEMP%\chat-proxy-err.log"
echo ===== exit %ERRORLEVEL% %DATE% %TIME% =====>> "%TEMP%\chat-proxy-watchdog.log"
