@echo off
REM 从主讲机拷天津风 TTS 模型到本机。主讲机 IP 会变，由 sync-tts-models.ps1 自动扫网段搜寻，
REM 找到后顺手更新 ~/.ssh/config 的 Host workspace，以后 ssh/scp workspace 继续可用。
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0sync-tts-models.ps1"
pause
