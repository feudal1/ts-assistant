# /api/restart-t 后台入口：先等 2 秒让 HTTP 202 发出去，可选 git pull，再跑 t.ps1。
# t.ps1 会杀掉 chat-proxy / Vite / 隧道并重新编译启动。
# -GitPull：先拉取 origin 当前分支；失败则中止（不杀现有服务）。
param(
    [switch]$GitPull
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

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

function Write-KickLog {
    param([string]$Message)
    $stamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
    try {
        Add-Content -LiteralPath $log -Value "[$stamp] $Message"
    } catch {}
}

Write-KickLog "restart-t-kick 启动 GitPull=$GitPull，2 秒后继续"

Start-Sleep -Seconds 2

if ($GitPull) {
    $gitRoot = ""
    try {
        $gitRoot = (git -C $root rev-parse --show-toplevel 2>$null | Select-Object -First 1)
        if ($gitRoot) { $gitRoot = $gitRoot.ToString().Trim() }
    } catch {
        $gitRoot = ""
    }
    if (-not $gitRoot) {
        Write-KickLog "git pull 失败：找不到 Git 仓库（从 $root 向上查找），中止重启"
        exit 1
    }

    $branch = ""
    try {
        $branch = (git -C $gitRoot symbolic-ref --quiet --short HEAD 2>$null | Select-Object -First 1)
        if ($branch) { $branch = $branch.ToString().Trim() }
    } catch {
        $branch = ""
    }
    if (-not $branch) {
        Write-KickLog "git pull 失败：仓库 $gitRoot 当前不在任何分支上，中止重启"
        exit 1
    }

    Write-KickLog "git fetch origin $branch + rebase --autostash origin/$branch (root=$gitRoot)"
    $outFile = Join-Path -LiteralPath $root -ChildPath "restart-t-git-pull.stdout.log"
    $errFile = Join-Path -LiteralPath $root -ChildPath "restart-t-git-pull.stderr.log"
    foreach ($f in @($outFile, $errFile)) {
        if (Test-Path -LiteralPath $f) {
            Remove-Item -LiteralPath $f -Force -ErrorAction SilentlyContinue
        }
    }
    $steps = @(
        @{ Name = "fetch"; Args = @("-C", $gitRoot, "fetch", "origin", $branch) },
        @{ Name = "rebase"; Args = @("-C", $gitRoot, "rebase", "--autostash", "origin/$branch") }
    )
    foreach ($step in $steps) {
        $p = Start-Process -FilePath "git.exe" `
            -ArgumentList $step.Args `
            -WorkingDirectory $gitRoot `
            -Wait -PassThru -NoNewWindow `
            -RedirectStandardOutput $outFile `
            -RedirectStandardError $errFile
        $ec = 1
        if ($p) { $ec = [int]$p.ExitCode }
        $outText = ""
        $errText = ""
        try { $outText = [string](Get-Content -LiteralPath $outFile -Raw -ErrorAction SilentlyContinue) } catch {}
        try { $errText = [string](Get-Content -LiteralPath $errFile -Raw -ErrorAction SilentlyContinue) } catch {}
        if ($outText.Trim()) { Write-KickLog ("git $($step.Name) stdout: " + $outText.Trim()) }
        if ($errText.Trim()) { Write-KickLog ("git $($step.Name) stderr: " + $errText.Trim()) }
        if ($ec -ne 0) {
            if ($step.Name -eq "rebase") {
                try { git -C $gitRoot rebase --abort 2>$null } catch {}
            }
            Write-KickLog "git $($step.Name) 失败，退出码 $ec，中止重启（现有服务保持运行）"
            exit $ec
        }
    }
    Write-KickLog "git pull 完成"
}

$t = Join-Path -LiteralPath $root -ChildPath "t.ps1"
if (-not (Test-Path -LiteralPath $t)) {
    Write-KickLog "找不到 t.ps1"
    Write-Error "t.ps1 not found next to restart-t-kick.ps1."
    exit 1
}

Write-KickLog "开始执行 t.ps1"
& $t
$ecT = $LASTEXITCODE
Write-KickLog "t.ps1 结束，退出码 $ecT"
exit $ecT
