@echo off
REM 从主讲机（192.168.1.7，Administrator，SSH 别名 workspace）拷天津风 TTS 模型到本机，
REM 供草稿纸「AI 出教学视频」（phil_video 管线 tts_batch.py）在本机出片。
REM 前提：主讲机开机且 `ssh workspace echo ok` 能通；两台机器路径布局不同（本机仓库在 E:\code\code 下）。
REM 用法：直接双击或 cmd 里运行本脚本。失败就检查 ssh workspace 连通性。

setlocal
set DEST_PTTTS=E:\code\code\python-tools\ptools\tts
set DEST_GSV=%USERPROFILE%\.cache\gsv

echo === 1) 天津风 GPT ckpt（amatsukaze_ckpt，含 e10）===
ssh workspace "dir /b E:\code\python-tools\ptools\tts\amatsukaze_ckpt" 2>nul || (echo 主讲机连不上或目录不存在 & pause & exit /b 1)
scp -r "workspace:E:/code/python-tools/ptools/tts/amatsukaze_ckpt" "%DEST_PTTTS%\"

echo === 2) SoVITS 权重（~/.cache/gsv）===
ssh workspace "if exist C:\Users\Administrator\.cache\gsv\s2Gv2ProPlus.pth (echo found) else (echo missing)" 
scp -r "workspace:C:/Users/Administrator/.cache/gsv" "%USERPROFILE%\.cache\"

echo === 3) 参考/提示音频核对（ptools\tts 下的 mp3 本机仓库已有，缺了再补）===
scp "workspace:E:/code/python-tools/ptools/tts/181-Intro.mp3" "workspace:E:/code/python-tools/ptools/tts/181-Sec1.mp3" "%DEST_PTTTS%\" 2>nul

echo.
echo === 模型拷完了，还差 Python 环境（手工做）===
echo   1. 装 Python 3.12（本机只有 3.10）到 %LOCALAPPDATA%\Programs\Python\Python312
echo   2. 用它装：torch^（CUDA 版^）、gsv-tts-lite、soundfile、numpy
echo      gsv-tts-lite 的来源看主讲机：ssh workspace "C:\Users\Administrator\AppData\Local\Programs\Python\Python312\Scripts\pip.exe show gsv-tts-lite"
echo   3. 改新课 tts_batch.py 里的 TTS_DIR/GPT 为本机路径（E:\code\code\python-tools\ptools\tts\...）
echo   4. 验证：python tts_batch.py 1   （只合成第 1 章试音）
pause
