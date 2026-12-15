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
  # 沙箱可能在 E:\code 留下 Low/Medium 完整性标签，从这种目录起的 exe 会被降级运行，
  # 写不了 %APPDATA%/%LOCALAPPDATA%（日志静默丢失 + WebView2 E_ACCESSDENIED，条上没有按钮）。
  # 启动前把 exe 标签提到 High，保证按当前用户令牌运行；失败也不挡启动。
  & icacls.exe $exe /setintegritylevel High 2>$null | Out-Null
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
  # 出题/视频改由每日题页「开始今日一题」后再触发；开机不自动跑（方便先消化）
  "daily-quiz bili pipeline skipped (manual start on page)" | Out-File -FilePath $status -Append -Encoding utf8
}

function Start-SideServices {
  Start-TaskbarHost
  Start-DailyQuiz
}

# 预启动 OpenCode 会话总览（opencode-dashboard，8819）。
# 页面 /opencode-dashboard 自己也会按需拉起，这里提前拉好，开机后点进去即可用。
function Start-OpenCodeDashboard {
  if (Test-Port 8819) {
    "opencode-dashboard already running" | Out-File -FilePath $status -Append -Encoding utf8
    return
  }
  $ensure = Join-Path $PSScriptRoot 'scripts\ensure-opencode-dashboard.mjs'
  if (-not (Test-Path $ensure)) {
    "opencode-dashboard skipped: $ensure not found" | Out-File -FilePath $status -Append -Encoding utf8
    return
  }
  $node = (Get-Command node.exe -ErrorAction SilentlyContinue | Select-Object -First 1).Source
  if (-not $node) { $node = 'D:\nodejs\node.exe' }
  if (-not (Test-Path $node)) {
    "opencode-dashboard skipped: node.exe not found" | Out-File -FilePath $status -Append -Encoding utf8
    return
  }
  try {
    Start-Process -FilePath $node -ArgumentList @($ensure) -WorkingDirectory $PSScriptRoot -WindowStyle Hidden | Out-Null
    $up = $false
    for ($j = 0; $j -lt 120; $j++) {
      Start-Sleep -Milliseconds 500
      if (Test-Port 8819) { $up = $true; break }
    }
    if ($up) {
      "opencode-dashboard ready at " + (Get-Date -Format 'HH:mm:ss') | Out-File -FilePath $status -Append -Encoding utf8
    } else {
      "opencode-dashboard timeout after 60s" | Out-File -FilePath $status -Append -Encoding utf8
    }
  } catch {
    "opencode-dashboard ensure failed: " + $_.Exception.Message | Out-File -FilePath $status -Append -Encoding utf8
  }
}

# DeepSeek Harness Web（3080）：server\dshWebGateway.mjs = dsh(127.0.0.1:3081)
# + 0.0.0.0:3080 反代，没 cookie 时自动跳本次进程 token，所以手机/平板存
# http://<本机IP>:3080/ 就能直接进（2026-12-14 用户要求开机起、免 token 直开）。
function Start-DshWeb {
  if (Test-Port 3080) {
    "dsh-web already running" | Out-File -FilePath $status -Append -Encoding utf8
    return
  }
  $gateway = Join-Path $PSScriptRoot 'server\dshWebGateway.mjs'
  if (-not (Test-Path $gateway)) {
    "dsh-web skipped: $gateway not found" | Out-File -FilePath $status -Append -Encoding utf8
    return
  }
  $node = (Get-Command node.exe -ErrorAction SilentlyContinue | Select-Object -First 1).Source
  if (-not $node) { $node = 'D:\nodejs\node.exe' }
  if (-not (Test-Path $node)) {
    "dsh-web skipped: node.exe not found" | Out-File -FilePath $status -Append -Encoding utf8
    return
  }
  $out = Join-Path $PSScriptRoot '.local\dshWebGateway.out.log'
  $err = Join-Path $PSScriptRoot '.local\dshWebGateway.err.log'
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $out) | Out-Null
  try {
    Start-Process -FilePath $node -ArgumentList @($gateway) -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err | Out-Null
    $up = $false
    for ($i = 0; $i -lt 120; $i++) {
      Start-Sleep -Milliseconds 500
      if (-not (Test-Port 3080)) { continue }
      try {
        # 走一遍 302(token) → 303(cookie) → 200，确认 dsh 本体也起来了。
        $r = Invoke-WebRequest -Uri 'http://127.0.0.1:3080/' -UseBasicParsing -MaximumRedirection 6 -TimeoutSec 5 -ErrorAction Stop
        if ($r.StatusCode -ge 200 -and $r.StatusCode -lt 400) { $up = $true; break }
      } catch {
        # 还没起好（503/502）就继续等
      }
    }
    if ($up) {
      "dsh-web ready at " + (Get-Date -Format 'HH:mm:ss') | Out-File -FilePath $status -Append -Encoding utf8
    } else {
      "dsh-web timeout after 60s, see .local\dsh-web-gateway.log" | Out-File -FilePath $status -Append -Encoding utf8
    }
  } catch {
    "dsh-web start failed: " + $_.Exception.Message | Out-File -FilePath $status -Append -Encoding utf8
  }
}

"triggered at " + $now | Out-File -FilePath $status -Append -Encoding utf8

if (Test-Port 5173) {
  "already running at " + $now | Out-File -FilePath $status -Append -Encoding utf8
  Start-SideServices
  Start-OpenCodeDashboard
  Start-DshWeb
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
Start-OpenCodeDashboard
Start-DshWeb
