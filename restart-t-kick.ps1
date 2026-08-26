Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

# /api/restart-t 后台入口：先等 2 秒让 HTTP 202 发出去，再跑 t.ps1。
# t.ps1 会杀掉 chat-proxy / Vite / 隧道并重新编译启动。
try {
    chcp 65001 | Out-Null
    [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
    $OutputEncoding = [Console]::OutputEncoding
} catch {}

$root = $PSScriptRoot
if (-not $root) {
    $root = Split-Path -Parent ([System.Diagnostics.Process]::GetCurrentProcess().MainModule.FileName)
}

$log = Join-Path -LiteralPath $root -ChildPath "restart-t.log"
$stamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
try {
    Add-Content -LiteralPath $log -Value "[$stamp] restart-t-kick 启动，2 秒后跑 t.ps1"
} catch {}

Start-Sleep -Seconds 2

$t = Join-Path -LiteralPath $root -ChildPath "t.ps1"
if (-not (Test-Path -LiteralPath $t)) {
    Write-Error "t.ps1 not found next to restart-t-kick.ps1."
    exit 1
}

$stamp2 = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
try {
    Add-Content -LiteralPath $log -Value "[$stamp2] 开始执行 t.ps1"
} catch {}

& $t
$ec = $LASTEXITCODE
$stamp3 = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
try {
    Add-Content -LiteralPath $log -Value "[$stamp3] t.ps1 结束，退出码 $ec"
} catch {}
exit $ec
