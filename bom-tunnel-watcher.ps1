Set-StrictMode -Version Latest
$ErrorActionPreference = "Continue"

# ============================================================================
# BOM 公网隧道守护进程
# ----------------------------------------------------------------------------
# 每 15 秒检查 cloudflared 进程是否在跑；若发现挂了（cloudflared 进程不存在）
# 就重新调用 bom-tunnel.ps1，由它处理「杀 stale 隧道 + 拉新 cloudflared +
# 取新 URL + 同步 Gist」完整流程。
#
# bom-tunnel.ps1 自己的「杀 stale cloudflared」只覆盖 12 小时内的进程；本脚本
# 是更稳的兜底：即使 cloudflared 自己崩了、过 12 小时又被杀、OS 重启残留
# 旧进程等场景都能拉起新的 trycloudflare.com URL。
#
# 自身被 t.ps1 拉起，独立进程运行；日志写到 bom-tunnel-watcher.log。
# 关闭时由主进程 Stop-Process 终止；如需手动终止：
#   Get-Process -Name powershell | Where-Object { $_.Path ... }  # 或者
#   Get-CimInstance Win32_Process -Filter "Name='powershell.exe' AND CommandLine LIKE '%bom-tunnel-watcher%'" | Stop-Process
# ============================================================================

try {
    chcp 65001 | Out-Null
    [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
    $OutputEncoding = [Console]::OutputEncoding
} catch {}

Set-Location -LiteralPath $PSScriptRoot

$logFile    = Join-Path -Path $PSScriptRoot -ChildPath "bom-tunnel-watcher.log"
$restartPs1 = Join-Path -Path $PSScriptRoot -ChildPath "bom-tunnel.ps1"
$checkSec   = 15
$graceSec   = 60   # 调起 bom-tunnel.ps1 后给它完成启动的宽限

function Write-WatcherLog {
    param([string]$Message)
    $line = "[{0}] {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $Message
    Add-Content -LiteralPath $logFile -Value $line -Encoding UTF8
    try { Write-Host $line } catch {}
}

Write-WatcherLog "watcher started (PID=$PID, check=${checkSec}s, grace=${graceSec}s)"

while ($true) {
    Start-Sleep -Seconds $checkSec
    try {
        $cf = Get-Process -Name "cloudflared" -ErrorAction SilentlyContinue
        if ($cf) {
            continue
        }
        Write-WatcherLog "cloudflared not running, restarting bom-tunnel.ps1"
        try {
            $p = Start-Process -FilePath "powershell.exe" `
                -ArgumentList @("-ExecutionPolicy","Bypass","-File",$restartPs1) `
                -WorkingDirectory $PSScriptRoot `
                -NoNewWindow `
                -PassThru
            Write-WatcherLog "  spawned bom-tunnel.ps1 PID=$($p.Id)"
        } catch {
            Write-WatcherLog "  failed to spawn bom-tunnel.ps1: $($_.Exception.Message)"
            continue
        }
        # 给 bom-tunnel.ps1 充足时间：等 vite + 启 cloudflared + 抓 URL + 写 Gist
        Start-Sleep -Seconds $graceSec
    } catch {
        Write-WatcherLog "loop error: $($_.Exception.Message)"
    }
}
