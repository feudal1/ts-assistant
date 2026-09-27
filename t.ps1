Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

# 减轻「一体化启动」等中文在本机控制台下的乱码（尽量 UTF-8）
try {
    chcp 65001 | Out-Null
    [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
    $OutputEncoding = [Console]::OutputEncoding
} catch {}

# 定位脚本所在目录：直接运行 t.ps1 时用 $PSScriptRoot；
# 用 ps2exe 编译成 t.exe 后 $PSScriptRoot 为空，回退到 exe 所在目录。
$script:Root = $PSScriptRoot
if (-not $script:Root) {
    $script:Root = Split-Path -Parent ([System.Diagnostics.Process]::GetCurrentProcess().MainModule.FileName)
}

Set-Location -LiteralPath $script:Root

# 上次从任务栏退出会留下标记，让隧道守护不要自动拉起 vite。再次启动时清掉。
$desktopQuitFlag = Join-Path $env:TEMP "work-project-flow-desktop-quit"
if (Test-Path -LiteralPath $desktopQuitFlag) {
    Remove-Item -LiteralPath $desktopQuitFlag -Force -ErrorAction SilentlyContinue
}

# ----------------------------------------------------------------------------
# 自动更新：启动前 git fetch + rebase --autostash origin/<branch>。
# 未提交修改自动 stash 并恢复；本地已有提交会被变基到远端之上，不丢。
# 离线/冲突/超时都不阻塞启动：警告后继续用本地代码。
# ----------------------------------------------------------------------------
function Invoke-GitWithTimeout {
    param([string[]]$GitArgs, [int]$TimeoutSec = 90)
    $outFile = [IO.Path]::GetTempFileName()
    $errFile = [IO.Path]::GetTempFileName()
    try {
        $proc = Start-Process -FilePath "git" -ArgumentList $GitArgs `
            -NoNewWindow -PassThru `
            -RedirectStandardOutput $outFile -RedirectStandardError $errFile
        if (-not $proc.WaitForExit($TimeoutSec * 1000)) {
            try { $proc.Kill() } catch {}
            return @{ ok = $false; detail = "git 超时（>${TimeoutSec}s）" }
        }
        # 超时版 WaitForExit 成功后补一次无参等待，确保 ExitCode / 输出句柄就绪
        $proc.WaitForExit() | Out-Null
        $detail = ((Get-Content -LiteralPath $outFile -Raw -ErrorAction SilentlyContinue) + " " +
                   (Get-Content -LiteralPath $errFile -Raw -ErrorAction SilentlyContinue)).Trim()
        return @{ ok = ($proc.ExitCode -eq 0); detail = $detail }
    } finally {
        Remove-Item -LiteralPath $outFile, $errFile -Force -ErrorAction SilentlyContinue
    }
}

try {
    $gitRoot = (git rev-parse --show-toplevel 2>$null | Select-Object -First 1).ToString().Trim()
    if ($LASTEXITCODE -eq 0 -and $gitRoot) {
        $autoBranch = (git branch --show-current 2>$null | Select-Object -First 1).ToString().Trim()
        $hasOriginBranch = $false
        if ($autoBranch) {
            git rev-parse --verify --quiet "origin/$autoBranch" *> $null
            $hasOriginBranch = ($LASTEXITCODE -eq 0)
        }
        if ($autoBranch -and $hasOriginBranch) {
            $beforeCommit = (git rev-parse --short HEAD 2>$null | Select-Object -First 1).ToString().Trim()
            Write-Host "自动 git pull（$autoBranch）..." -ForegroundColor Cyan
            $fetchResult = Invoke-GitWithTimeout -GitArgs @("fetch", "origin", $autoBranch) -TimeoutSec 90
            if ($fetchResult.ok) {
                $rebaseResult = Invoke-GitWithTimeout -GitArgs @("rebase", "--autostash", "origin/$autoBranch") -TimeoutSec 120
                if ($rebaseResult.ok) {
                    $afterCommit = (git rev-parse --short HEAD 2>$null | Select-Object -First 1).ToString().Trim()
                    if ($afterCommit -ne $beforeCommit) {
                        Write-Host "自动 git pull 完成：$beforeCommit → $afterCommit" -ForegroundColor Green
                    } else {
                        Write-Host "自动 git pull 完成：已是最新（$afterCommit）。" -ForegroundColor Green
                    }
                } else {
                    # 失败可能把仓库留在变基中途，abort 恢复（未在变基时该命令静默失败）
                    git rebase --abort 2>$null | Out-Null
                    Write-Host "自动 git pull 失败（rebase）：$($rebaseResult.detail)" -ForegroundColor Yellow
                    Write-Host "继续用本地代码启动；稍后可手动 git pull。" -ForegroundColor Yellow
                }
            } else {
                Write-Host "自动 git pull 跳过（fetch）：$($fetchResult.detail)" -ForegroundColor Yellow
                Write-Host "继续用本地代码启动。" -ForegroundColor Yellow
            }
        }
    }
} catch {
    Write-Host "自动 git pull 出错（不影响启动）：$($_.Exception.Message)" -ForegroundColor Yellow
}

# 在最前面用醒目颜色打印当前代码版本，便于确认启动脚本与代码是否一致。
# t.ps1 位于仓库子目录时，通过 rev-parse 自动向上查找 .git。
try {
    $gitRoot = (git rev-parse --show-toplevel 2>$null | Select-Object -First 1).ToString().Trim()
    if ($LASTEXITCODE -eq 0 -and $gitRoot) {
        $gitCommit = (git rev-parse --short HEAD 2>$null | Select-Object -First 1).ToString().Trim()
        $gitBranch = (git branch --show-current 2>$null | Select-Object -First 1).ToString().Trim()
        if (-not $gitBranch) { $gitBranch = "detached" }
        $gitDirty = @(git status --porcelain --untracked-files=no 2>$null).Count -gt 0
        Write-Host ""
        Write-Host "============================================================" -ForegroundColor Yellow
        Write-Host "代码版本: $gitCommit ($gitBranch)$(if ($gitDirty) { '，有未提交修改' } else { '' })" -ForegroundColor Yellow
        Write-Host "Git 根目录: $gitRoot" -ForegroundColor DarkYellow
        Write-Host "============================================================" -ForegroundColor Yellow
        Write-Host ""
    }
} catch {
    # git 不可用或当前目录不是有效仓库时不影响启动。
}

$packageJson = Join-Path -Path $script:Root -ChildPath "package.json"
if (-not (Test-Path -LiteralPath $packageJson)) {
    Write-Error "package.json not found. Put t.ps1 in my_typescript folder."
    exit 1
}

# chat-proxy 的代码同步接口需要这个本机配置；统一入口首次运行时自动补齐，
# 避免公网请求返回 401「代码同步服务未配置」。配置只写 root，不需要 projectId。
$codeSyncConfigPath = Join-Path -Path $script:Root -ChildPath "code-sync-server.json"
if (-not (Test-Path -LiteralPath $codeSyncConfigPath)) {
    $codeSyncRoot = Split-Path -Parent $script:Root
    try {
        # Windows PowerShell 5.1 的 Set-Content -Encoding UTF8 会写 BOM，Node JSON.parse 无法直接解析。
        $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
        $cfg = @{ root = $codeSyncRoot }
        [System.IO.File]::WriteAllText($codeSyncConfigPath, (ConvertTo-Json -InputObject $cfg -Depth 3), $utf8NoBom)
        Write-Host "已创建代码同步配置: $codeSyncConfigPath（root=$codeSyncRoot，无 BOM）" -ForegroundColor Green
    } catch {
        Write-Host "无法创建代码同步配置: $($_.Exception.Message)" -ForegroundColor Yellow
    }
}

# ----------------------------------------------------------------------------
# 依赖自举：node_modules 缺失或不完整时自动 npm install。
# 防止「脚本能跑、但 dev:all 全挂」的情况（vite 找不到、Electron 不弹窗等）。
# 用 vite + electron 作为标志：两者都在 devDependencies，缺一就触发安装。
# 关键：不抑制 npm 输出，下载/解压进度要实时打印到控制台。
# ----------------------------------------------------------------------------
$nodeModulesPath = Join-Path -Path $script:Root -ChildPath "node_modules"
$criticalMarkers = @(
    (Join-Path -Path $nodeModulesPath -ChildPath "vite\package.json"),
    (Join-Path -Path $nodeModulesPath -ChildPath "electron\package.json")
)
$needsInstall = $false
foreach ($m in $criticalMarkers) {
    if (-not (Test-Path -LiteralPath $m)) { $needsInstall = $true; break }
}
if ($needsInstall) {
    Write-Host ""
    Write-Host "============================================================" -ForegroundColor Yellow
    Write-Host "  node_modules 缺失或不完整,开始 npm install" -ForegroundColor Yellow
    Write-Host "  首次安装 3-5 分钟,electron 较大,请耐心等待" -ForegroundColor Yellow
    Write-Host "============================================================" -ForegroundColor Yellow
    Write-Host ""
    $installLog = Join-Path -Path $script:Root -ChildPath "npm-install.log"
    $sw = [Diagnostics.Stopwatch]::StartNew()
    # 关键:不接 Out-Null,让 npm 的下载/解压/警告实时显示在控制台
    # Tee-Object 同步落盘,失败后可查
    # 临时把 ErrorActionPreference 放宽到 Continue,避免脚本顶部 Set-StrictMode + Stop
    # 把 npm 的 deprecation 警告当成 RemoteCommandError 误杀整个脚本
    $prevEAP = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        # 经 cmd 合并 stderr,避免 PS5.1 把 npm 警告包装成 NativeCommandError 红屏
        cmd /c "npm.cmd install --no-audit --no-fund 2>&1" | Tee-Object -FilePath $installLog
        $ec = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $prevEAP
    }
    $sw.Stop()
    Write-Host ""
    if ($ec -ne 0) {
        Write-Host "============================================================" -ForegroundColor Red
        Write-Host "  ✗ npm install 失败,退出码 $ec,耗时 $([int]$sw.Elapsed.TotalSeconds) 秒" -ForegroundColor Red
        Write-Host "  详细日志: $installLog" -ForegroundColor Red
        Write-Host "" -ForegroundColor Red
        Write-Host "  常见原因:" -ForegroundColor Yellow
        Write-Host "    1) 杀毒/Windows 索引服务锁住文件 (EPERM/EBUSY)" -ForegroundColor Yellow
        Write-Host "    2) node_modules 是半装状态,需要先清掉" -ForegroundColor Yellow
        Write-Host "    3) 上一轮 npm install 异常退出留了 lock 文件" -ForegroundColor Yellow
        Write-Host "" -ForegroundColor Yellow
        Write-Host "  恢复步骤 (在 $script:Root 下执行):" -ForegroundColor Yellow
        Write-Host "    1) 关闭本目录的「资源管理器」窗口,临时关掉杀毒实时扫描" -ForegroundColor Yellow
        Write-Host "    2) Remove-Item node_modules -Recurse -Force" -ForegroundColor Yellow
        Write-Host "    3) npm cache clean --force" -ForegroundColor Yellow
        Write-Host "    4) 重新跑 t.ps1" -ForegroundColor Yellow
        Write-Host "============================================================" -ForegroundColor Red
        Write-Host "  15 秒后自动关闭,先看上面信息..." -ForegroundColor DarkGray
        Start-Sleep -Seconds 15
        exit $ec
    }
    $stillMissing = $false
    foreach ($m in $criticalMarkers) {
        if (-not (Test-Path -LiteralPath $m)) {
            Write-Host "  ✗ npm install 退出 0 但仍缺少关键依赖: $m" -ForegroundColor Red
            $stillMissing = $true
        }
    }
    if ($stillMissing) {
        Write-Host "  15 秒后自动关闭..." -ForegroundColor DarkGray
        Start-Sleep -Seconds 15
        exit 1
    }
    Write-Host "============================================================" -ForegroundColor Green
    Write-Host "  ✓ npm install 完成,耗时 $([int]$sw.Elapsed.TotalSeconds) 秒" -ForegroundColor Green
    Write-Host "============================================================" -ForegroundColor Green
    Write-Host ""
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

function Stop-PreviousStack {
    # 本次 t.ps1 自带 kill：清掉上次留下的 dev / 隧道 / watcher，再干净启动。
    # 不杀当前进程；不碰 SolidWorks / 无关 node。
    $selfPid = $PID
    $rootHint = $script:Root
    $killed = New-Object System.Collections.Generic.List[string]

    function Stop-PidSafe {
        param([int]$ProcessId, [string]$Label)
        if ($ProcessId -le 0 -or $ProcessId -eq $selfPid) { return }
        try {
            Stop-Process -Id $ProcessId -Force -ErrorAction Stop
            $killed.Add("${Label}:${ProcessId}")
        } catch {}
    }

    Get-CimInstance Win32_Process -Filter "Name='powershell.exe' OR Name='pwsh.exe'" -ErrorAction SilentlyContinue | ForEach-Object {
        $cmd = [string]$_.CommandLine
        if (-not $cmd) { return }
        if ($cmd -like '*bom-tunnel-watcher.ps1*' -or
            ($cmd -like '*bom-tunnel.ps1*' -and $cmd -notlike '*bom-tunnel-watcher*') -or
            ($cmd -like '*\t.ps1*' -or $cmd -like '*/t.ps1*' -or $cmd -like '* t.ps1*')) {
            # 别杀正在跑本脚本的外壳
            if ([int]$_.ProcessId -eq $selfPid) { return }
            if ($cmd -like "*$rootHint*" -or $cmd -like '*my_typescript*t.ps1*' -or $cmd -like '*bom-tunnel*') {
                Stop-PidSafe -ProcessId ([int]$_.ProcessId) -Label 'powershell'
            }
        }
    }

    foreach ($name in @('cpolar', 'mefrpc', 'frpc', 'cloudflared', 'ngrok')) {
        Get-Process -Name $name -ErrorAction SilentlyContinue | ForEach-Object {
            Stop-PidSafe -ProcessId $_.Id -Label $name
        }
    }

    Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue | ForEach-Object {
        $cmd = [string]$_.CommandLine
        if (-not $cmd) { return }
        if ($cmd -like "*$rootHint*" -or
            $cmd -like '*my_typescript*' -or
            $cmd -like '*chat-proxy.mjs*' -or
            ($cmd -like '*vite*' -and $cmd -like '*my_typescript*')) {
            Stop-PidSafe -ProcessId ([int]$_.ProcessId) -Label 'node'
        }
    }

    Get-CimInstance Win32_Process -Filter "Name='cmd.exe'" -ErrorAction SilentlyContinue | ForEach-Object {
        $cmd = [string]$_.CommandLine
        if ($cmd -and ($cmd -like '*dev:all*' -or ($cmd -like '*npm*' -and $cmd -like "*$rootHint*"))) {
            Stop-PidSafe -ProcessId ([int]$_.ProcessId) -Label 'cmd'
        }
    }

    # 释放常见开发端口（dev:all 里也会 kill 8787，这里提前清干净；4173 是 BOM 隧道生产预览端口）
    foreach ($port in @(8787, 5173, 4173)) {
        try {
            $conns = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
            foreach ($c in $conns) {
                Stop-PidSafe -ProcessId ([int]$c.OwningProcess) -Label "port$port"
            }
        } catch {}
    }

    if ($killed.Count -gt 0) {
        Write-Host ("已清理旧进程: {0}" -f ($killed -join ', ')) -ForegroundColor Yellow
        Start-Sleep -Seconds 1
    } else {
        Write-Host "无旧进程需要清理。" -ForegroundColor DarkGray
    }
}

Write-Host @"
一体化启动（同一终端）：
  • LLM 代理 chat-proxy → http://127.0.0.1:<PORT>/api/chat（PORT 见 .env.local，默认 8787）
  • ptools 命令桥 → http://127.0.0.1:8790/（供「Python 命令」页；在页面点「启动 Python 服务」，不随 t.ps1 自动拉起）
  • SolidWorks 插件 HTTP → http://127.0.0.1:8789/（供「插件日志」等；须先启动 SolidWorks 并加载插件）
  • CAXA 命令桥 → http://127.0.0.1:8791/（须先在 CAXA 中 CRXLOAD mycaxa.crx，见「CAXA 命令」页）
  • Vite + Electron 桌面窗（勿单独用浏览器开 localhost，除非 npm run dev:web+sw）
需 .env.local 中 DEEPSEEK_*；启动前会 kill 上次的 dev/隧道/watcher。
chat-proxy 使用 node --watch：改 server/*.mjs 后会自动重启（进行中的对话请求可能中断）。
首次 Python：在 my_python 目录执行 .\setup_venv.ps1（创建 .venv 并安装 requirements.txt）。
"@ -ForegroundColor Cyan

Write-Host "清理上次残留进程..." -ForegroundColor Cyan
Stop-PreviousStack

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
# 解析 npm.cmd：PATH 里找不到时回退常见安装位置（新装 Node 后旧终端 PATH 未刷新仍可用）
# ----------------------------------------------------------------------------
$npmCmd = Get-Command npm.cmd -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source -First 1
if (-not $npmCmd) {
    foreach ($cand in @("$env:ProgramFiles\nodejs\npm.cmd", "${env:ProgramFiles(x86)}\nodejs\npm.cmd", "$env:LOCALAPPDATA\Programs\nodejs\npm.cmd")) {
        if (Test-Path -LiteralPath $cand) { $npmCmd = $cand; break }
    }
}
if (-not $npmCmd) { throw "未找到 npm.cmd，请先安装 Node.js 或将其加入 PATH" }

# ----------------------------------------------------------------------------
# dev:all 在后台跑(实时日志写到 dev-stdout.log),这样 bom-tunnel.ps1 可以在
# dev 起来后立刻接上 localhost.run 隧道,并把最新 URL 同步到 Gist
# ----------------------------------------------------------------------------
$devStdout = Join-Path -Path $script:Root -ChildPath "dev-stdout.log"
$devStderr = Join-Path -Path $script:Root -ChildPath "dev-stderr.log"
Write-Host "启动 dev:all（后台，实时日志: $devStdout）..." -ForegroundColor Cyan
$devProc = Start-Process -FilePath $npmCmd `
    -ArgumentList "run","dev:all" `
    -WorkingDirectory $script:Root `
    -RedirectStandardOutput $devStdout `
    -RedirectStandardError $devStderr `
    -NoNewWindow -PassThru
Write-Host "dev:all 已启动 PID=$($devProc.Id)。" -ForegroundColor DarkGray

# 公网 cpolar 走 dist-web 打包页（Vite 开发模块会被隧道掐断导致黑屏）。
# 与 dev:all 并行，不另起 chat-proxy，避免抢 8787。
$bomPublishStdout = Join-Path -Path $script:Root -ChildPath "bom-publish-stdout.log"
$bomPublishStderr = Join-Path -Path $script:Root -ChildPath "bom-publish-stderr.log"
Write-Host "后台 npm run build:web（公网隧道用打包产物，实时日志: $bomPublishStdout）..." -ForegroundColor Cyan
$bomPublishProc = Start-Process -FilePath $npmCmd `
    -ArgumentList "run","build:web" `
    -WorkingDirectory $script:Root `
    -RedirectStandardOutput $bomPublishStdout `
    -RedirectStandardError $bomPublishStderr `
    -NoNewWindow -PassThru
Write-Host "build:web 已启动 PID=$($bomPublishProc.Id)。" -ForegroundColor DarkGray

# ----------------------------------------------------------------------------
# 若 bom-tunnel.config.json 里 bomTargetPort 指向生产预览(如 4173，而非 dev 的
# 5173)，这里再跑 vite preview（API 已由 dev:all 提供）。
# ----------------------------------------------------------------------------
$bomTunnelConfigPath = Join-Path -Path $script:Root -ChildPath "bom-tunnel.config.json"
$bomTargetPort = "5173"
if (Test-Path -LiteralPath $bomTunnelConfigPath) {
    try {
        $bomCfg = Get-Content -LiteralPath $bomTunnelConfigPath -Raw | ConvertFrom-Json
        $prop = $bomCfg.PSObject.Properties["bomTargetPort"]
        if ($prop -and [string]$prop.Value) { $bomTargetPort = [string]$prop.Value }
    } catch {}
}
if ($bomTargetPort -ne "5173") {
    $previewStdout = Join-Path -Path $script:Root -ChildPath "bom-preview-stdout.log"
    $previewStderr = Join-Path -Path $script:Root -ChildPath "bom-preview-stderr.log"
    Write-Host "bomTargetPort=$bomTargetPort，启动 npm run preview:web（API 已由 dev:all 提供）..." -ForegroundColor Cyan
    $null = Start-Process -FilePath $npmCmd `
        -ArgumentList "run","preview:web" `
        -WorkingDirectory $script:Root `
        -RedirectStandardOutput $previewStdout `
        -RedirectStandardError $previewStderr `
        -NoNewWindow -PassThru
    Write-Host "preview:web 已启动，bom-tunnel.ps1 会等待端口 $bomTargetPort。" -ForegroundColor DarkGray
}

# ----------------------------------------------------------------------------
# 装配体 BOM 公网隧道(由 .gitignore 中标注的 bom-tunnel.config.json 提供配置)
# ----------------------------------------------------------------------------
# 若杀毒/索引短暂锁 .ps1，重试即可（启动前已 kill 旧实例）。
$bomTunnelPs1 = Join-Path -Path $script:Root -ChildPath "bom-tunnel.ps1"
$maxAttempts = 8
for ($attempt = 1; $attempt -le $maxAttempts; $attempt++) {
    try {
        & $bomTunnelPs1
        break
    } catch {
        $msg = [string]$_.Exception.Message
        $sharing = $msg -match '正由另一进程使用|being used by another process|Sharing violation'
        if ($sharing -and (Test-Path -LiteralPath $bomTunnelPs1) -and $attempt -lt $maxAttempts) {
            Write-Host "bom-tunnel.ps1 暂时被占用，重试 $attempt/$maxAttempts ..." -ForegroundColor Yellow
            Start-Sleep -Milliseconds (400 * $attempt)
            continue
        }
        throw
    }
}

# ----------------------------------------------------------------------------
# 隧道守护(独立 PowerShell 进程跑,关掉此窗口不影响): cpolar / cloudflared 死了自动
# 重新调 bom-tunnel.ps1,完整走完「杀 stale + 拉新 + 抓 URL + 写 Gist」。
# ----------------------------------------------------------------------------
# 注意：不要把 RedirectStandardOutput 指到 bom-tunnel-watcher.log —— watcher 自己
# 用 Add-Content 写该文件；Start-Process 重定向会独占打开，导致双方都写失败。
$watcherStdoutLog = Join-Path -Path $script:Root -ChildPath "bom-tunnel-watcher.stdout.log"
$watcherErrLog = Join-Path -Path $script:Root -ChildPath "bom-tunnel-watcher.err.log"
$watcherArgs = @(
    "-NoProfile",
    "-ExecutionPolicy", "Bypass",
    "-File", (Join-Path -Path $script:Root -ChildPath "bom-tunnel-watcher.ps1")
)
$watcherProc = Start-Process -FilePath "powershell.exe" `
    -ArgumentList $watcherArgs `
    -WorkingDirectory $script:Root `
    -WindowStyle Hidden `
    -RedirectStandardOutput $watcherStdoutLog `
    -RedirectStandardError  $watcherErrLog `
    -PassThru
Write-Host "bom-tunnel-watcher 已启动 PID=$($watcherProc.Id)（独立进程,关此窗口不影响）。" -ForegroundColor DarkGray

Write-Host ""
Write-Host "============================================================" -ForegroundColor Green
Write-Host "  dev:all 与 BOM 隧道已在后台运行" -ForegroundColor Green
Write-Host "  - 关闭开发服务: Get-Process -Name node | Stop-Process -Force" -ForegroundColor DarkGray
Write-Host "  - 关闭 SSH 隧道: Get-Process -Name ssh | Stop-Process -Force" -ForegroundColor DarkGray
Write-Host "  - watcher 日志: bom-tunnel-watcher.log" -ForegroundColor DarkGray
Write-Host "  - 实时日志: dev-stdout.log / bom-tunnel.log / bom-publish-stdout.log" -ForegroundColor DarkGray
Write-Host "  - 直接关闭此窗口即可，后台服务（dev / cloudflared / watcher）不会被杀" -ForegroundColor Green
Write-Host "============================================================" -ForegroundColor Green

# 显示结果 5 秒后退出（不再阻塞等回车）：Start-Process 启动的 dev / cloudflared
# / watcher 全部是独立进程,父 PowerShell 退出不影响它们。
Start-Sleep -Seconds 5
exit 0
