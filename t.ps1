Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

# 减轻「一体化启动」等中文在本机控制台下的乱码（尽量 UTF-8）
try {
    chcp 65001 | Out-Null
    [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
    $OutputEncoding = [Console]::OutputEncoding
} catch {}

Set-Location -LiteralPath $PSScriptRoot

$packageJson = Join-Path -Path $PSScriptRoot -ChildPath "package.json"
if (-not (Test-Path -LiteralPath $packageJson)) {
    Write-Error "package.json not found. Put t.ps1 in my_typescript folder."
    exit 1
}

function Test-TcpPortListening {
    param([int]$Port)
    try {
        $client = New-Object System.Net.Sockets.TcpClient
        $client.Connect("127.0.0.1", $Port)
        $client.Close()
        return $true
    } catch {
        return $false
    }
}

Write-Host @"
一体化启动（同一终端）：
  • LLM 代理 chat-proxy → http://127.0.0.1:<PORT>/api/chat（PORT 见 .env.local，默认 8787）
  • ptools 命令桥 → http://127.0.0.1:8790/（供「Python 命令」页；在页面点「启动 Python 服务」，不随 t.ps1 自动拉起）
  • SolidWorks 插件 HTTP → http://127.0.0.1:8789/（供「插件日志」等；须先启动 SolidWorks 并加载插件）
  • CAXA 命令桥 → http://127.0.0.1:8791/（须先在 CAXA 中 CRXLOAD mycaxa.crx，见「CAXA 命令」页）
  • Vite + Electron 桌面窗（勿单独用浏览器开 localhost，除非 npm run dev:web+sw）
需 .env.local 中 DEEPSEEK_*；若 8787 被占用会先执行 kill-port。
chat-proxy 使用 node --watch：改 server/*.mjs 后会自动重启（进行中的对话请求可能中断）。
首次 Python：在 my_python 目录执行 .\setup_venv.ps1（创建 .venv 并安装 requirements.txt）。
"@ -ForegroundColor Cyan

function Test-CaxaBridgePort {
    param([int]$Port = 8791)
    return Test-TcpPortListening -Port $Port
}

$swPluginPort = 8789
if (Test-TcpPortListening -Port $swPluginPort) {
    Write-Host "SolidWorks 插件 HTTP 已在 127.0.0.1:$swPluginPort 监听。" -ForegroundColor DarkGray
} else {
    Write-Host "SolidWorks 插件 HTTP 127.0.0.1:$swPluginPort 未监听：请启动 SolidWorks 并加载插件；打开「插件日志」页后轮询时会提示断开/恢复。" -ForegroundColor Yellow
}

if (-not (Test-CaxaBridgePort)) {
    Write-Host "CAXA 命令桥 127.0.0.1:8791 未监听：请启动 CAXA 并 CRXLOAD 最新 mycaxa.crx，在 CAXA 命令行执行 BridgeStatus。" -ForegroundColor Yellow
}

# ----------------------------------------------------------------------------
# dev:all 在后台跑(实时日志写到 dev-stdout.log),这样 bom-tunnel.ps1 可以在
# dev 起来后立刻接上 localhost.run 隧道,并把最新 URL 同步到 Gist
# ----------------------------------------------------------------------------
$devStdout = Join-Path -Path $PSScriptRoot -ChildPath "dev-stdout.log"
$devStderr = Join-Path -Path $PSScriptRoot -ChildPath "dev-stderr.log"
Write-Host "启动 dev:all（后台，实时日志: $devStdout）..." -ForegroundColor Cyan
$devProc = Start-Process -FilePath "npm.cmd" `
    -ArgumentList "run","dev:all" `
    -WorkingDirectory $PSScriptRoot `
    -RedirectStandardOutput $devStdout `
    -RedirectStandardError $devStderr `
    -NoNewWindow -PassThru
Write-Host "dev:all 已启动 PID=$($devProc.Id)。" -ForegroundColor DarkGray

# ----------------------------------------------------------------------------
# 装配体 BOM 公网隧道(由 .gitignore 中标注的 bom-tunnel.config.json 提供配置)
# ----------------------------------------------------------------------------
& "$PSScriptRoot\bom-tunnel.ps1"

# ----------------------------------------------------------------------------
# 隧道守护(独立 PowerShell 进程跑,关掉此窗口不影响): frpc / cloudflared 死了自动
# 重新调 bom-tunnel.ps1,完整走完「杀 stale + 拉新 + 抓 URL + 写 Gist」。
# ----------------------------------------------------------------------------
$watcherLog = Join-Path -Path $PSScriptRoot -ChildPath "bom-tunnel-watcher.log"
$watcherErrLog = Join-Path -Path $PSScriptRoot -ChildPath "bom-tunnel-watcher.err.log"
$watcherArgs = @(
    "-NoProfile",
    "-ExecutionPolicy", "Bypass",
    "-File", (Join-Path -Path $PSScriptRoot -ChildPath "bom-tunnel-watcher.ps1")
)
# 跳过已存在的 watcher
$existingWatcher = Get-Process -Name "powershell" -ErrorAction SilentlyContinue | Where-Object {
    try {
        $cmd = (Get-CimInstance Win32_Process -Filter "ProcessId=$($_.Id)" -ErrorAction SilentlyContinue).CommandLine
        $cmd -and $cmd -like '*bom-tunnel-watcher.ps1*'
    } catch { $false }
}
if ($existingWatcher) {
    Write-Host "bom-tunnel-watcher 已在运行 PID=$($existingWatcher.Id -join ','), 跳过启动。" -ForegroundColor DarkGray
} else {
    $watcherProc = Start-Process -FilePath "powershell.exe" `
        -ArgumentList $watcherArgs `
        -WorkingDirectory $PSScriptRoot `
        -WindowStyle Hidden `
        -RedirectStandardOutput $watcherLog `
        -RedirectStandardError  $watcherErrLog `
        -PassThru
    Write-Host "bom-tunnel-watcher 已启动 PID=$($watcherProc.Id)（独立进程,关此窗口不影响）。" -ForegroundColor DarkGray
}

Write-Host ""
Write-Host "============================================================" -ForegroundColor Green
Write-Host "  dev:all 与 BOM 隧道已在后台运行" -ForegroundColor Green
Write-Host "  - 关闭开发服务: Get-Process -Name node | Stop-Process -Force" -ForegroundColor DarkGray
Write-Host "  - 关闭 SSH 隧道: Get-Process -Name ssh | Stop-Process -Force" -ForegroundColor DarkGray
Write-Host "  - watcher 日志: bom-tunnel-watcher.log" -ForegroundColor DarkGray
Write-Host "  - 实时日志: dev-stdout.log / bom-tunnel.log" -ForegroundColor DarkGray
Write-Host "  - 直接关闭此窗口即可，后台服务（dev / cloudflared / watcher）不会被杀" -ForegroundColor Green
Write-Host "============================================================" -ForegroundColor Green

# 显示结果 5 秒后退出（不再阻塞等回车）：Start-Process 启动的 dev / cloudflared
# / watcher 全部是独立进程,父 PowerShell 退出不影响它们。
Start-Sleep -Seconds 5
exit 0
