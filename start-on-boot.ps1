# Boot autostart, no visible windows. Fired by the Scheduled Task
# '工作项目助手-开机启动' (trigger = at logon, register via
# register-boot-task.ps1). The old shell:startup shortcut was throttled
# by Explorer's startup-item delay: on a busy logon it fired ~3 minutes
# late (2026-10-20: logon 19:27, fired 19:30:31), so it was removed.
# Task action:
#   powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File start-on-boot.ps1
# Twin of start-on-boot.bat (manual runs, shows progress). Starts
# API(8787)+Vite(5173) in a hidden console and just waits for port 5173 to
# answer — no browser is opened; the page is shown by TaskbarHost instead
# (2026-11-04: dropped the Start-Process on http://localhost:5173). Then pulls up
# TaskbarHost (../taskbar-host, restored 2026-11-02 so the bar can show the
# AI-camera countdown). game-buddy and its gsv-lite dependency have their own
# optional logon task in the game-buddy repository.
# boot-status.log = append-per-run lines (triggered / already running /
# ready / timeout); boot-log.txt = npm/server output, reset each boot.
# (Two files: a cmd >> redirect holds its own write pointer, so appending
# status into the same file gets clobbered by late npm output.)
$ErrorActionPreference = 'Continue'
Set-Location -LiteralPath $PSScriptRoot
$log = Join-Path $PSScriptRoot 'boot-log.txt'
$status = Join-Path $PSScriptRoot 'boot-status.log'
$now = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'

function Test-Port([int]$Port) {
  # Bounded wait: a bare Connect() can hang for minutes right after a
  # hibernate/fast-startup resume while the network stack reinitializes.
  $t = New-Object Net.Sockets.TcpClient
  try { return $t.ConnectAsync('127.0.0.1', $Port).Wait(500) } catch { return $false } finally { $t.Close() }
}

# 任务栏宿主 TaskbarHost（../taskbar-host/TaskbarHost.exe，node build.mjs 产物，mode=bar）：
# exe 没编译则跳过并记日志。放在 5173 就绪之后起，省得 WebView 空转重试。
function Start-TaskbarHost {
  $exe = Join-Path (Split-Path -Parent $PSScriptRoot) 'taskbar-host\TaskbarHost.exe'
  if (-not (Test-Path $exe)) {
    "taskbar-host skipped: TaskbarHost.exe not built (run node build.mjs in taskbar-host)" | Out-File -FilePath $status -Append -Encoding utf8
    return
  }
  if (Get-Process -Name TaskbarHost -ErrorAction SilentlyContinue) {
    "taskbar-host already running at " + (Get-Date -Format 'HH:mm:ss') | Out-File -FilePath $status -Append -Encoding utf8
    return
  }
  Start-Process -FilePath $exe -WorkingDirectory (Split-Path -Parent $exe) | Out-Null
  "taskbar-host launched at " + (Get-Date -Format 'HH:mm:ss') | Out-File -FilePath $status -Append -Encoding utf8
}

# 每日两题（互动视频出题）：今天 .done 标记不存在就开 5173 的 dailyQuiz 页。
# 标记在 <my_data>/kaoyan_quiz/daily/YYYY-MM-DD.done，两题都自评完由 chat-proxy 写入。
function Start-DailyQuiz {
  $today = Get-Date -Format 'yyyy-MM-dd'
  $dirs = @('C:\my_data\kaoyan_quiz', 'E:\my_data\kaoyan_quiz') | Where-Object { Test-Path $_ }
  $store = if ($dirs.Count -gt 0) { $dirs[0] } else { 'C:\my_data\kaoyan_quiz' }
  if (Test-Path (Join-Path $store 'daily\PAUSED')) {
    "daily-quiz skipped: paused" | Out-File -FilePath $status -Append -Encoding utf8
    return
  }
  if (Test-Path (Join-Path $store "daily\$today.bili.done")) {
    "daily-quiz skipped: $today already on bilibili" | Out-File -FilePath $status -Append -Encoding utf8
    return
  }
  # 后台跑每日两题B站管线：出题 -> 渲染卡 -> 6P 上传 -> 提交剧情树
  # （需 chat-proxy 起好出题；B站分P限速重试可能要十几分钟）
  Start-Process -FilePath 'conhost' -ArgumentList '--headless','py','-3.12','-X','utf8','E:\tools\biliup\daily_quiz_video.py' `
    -WorkingDirectory 'E:\tools\biliup' | Out-Null
  "daily-quiz bili pipeline launched at " + (Get-Date -Format 'HH:mm:ss') | Out-File -FilePath $status -Append -Encoding utf8
}

function Start-SideServices {
  Start-TaskbarHost
  Start-DailyQuiz
}

"triggered at " + $now | Out-File -FilePath $status -Append -Encoding utf8

if (Test-Port 5173) {
  "already running at " + $now | Out-File -FilePath $status -Append -Encoding utf8
  Start-SideServices
  exit 0
}

("==== boot " + $now + " ====") | Out-File -FilePath $log -Encoding utf8
("==== boot " + $now + " ====") | Out-File -FilePath $status -Append -Encoding utf8
# Services live in dedicated scheduled tasks (工作项目助手-chat-proxy / -vite,
# launched under conhost --headless so no terminal window ever shows) that the
# watchdog keeps alive. `schtasks /Run` on an already-running task errors —
# harmless. Fallback for machines where those tasks were never registered:
# the legacy hidden `npm run dev:web+sw` console.
$proxyTask = Get-ScheduledTask -TaskName '工作项目助手-chat-proxy' -ErrorAction SilentlyContinue
$viteTask = Get-ScheduledTask -TaskName '工作项目助手-vite' -ErrorAction SilentlyContinue
if ($proxyTask -and $viteTask) {
  schtasks.exe /Run /TN '工作项目助手-chat-proxy' | Out-Null
  schtasks.exe /Run /TN '工作项目助手-vite' | Out-Null
} else {
  Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', "npm run dev:web+sw >> `"$log`" 2>&1" -WorkingDirectory $PSScriptRoot -WindowStyle Hidden
}

$ready = $false
for ($i = 0; $i -lt 360; $i++) {
  Start-Sleep -Milliseconds 500
  if (Test-Port 5173) { $ready = $true; break }
}
if ($ready) {
  ("ready after " + ($i * 0.5) + "s at " + (Get-Date -Format 'HH:mm:ss')) | Out-File -FilePath $status -Append -Encoding utf8
} else {
  "TIMEOUT after 180s, npm output in boot-log.txt" | Out-File -FilePath $status -Append -Encoding utf8
}
Start-SideServices
