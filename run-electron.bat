@echo off
cd /d "%~dp0"
start "" cmd /c "title 工作项目助手 && npm run electron:start"
