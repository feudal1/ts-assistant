Set-StrictMode -Version Latest
$ErrorActionPreference = "Continue"

# ============================================================================
# BOM 公网隧道守护进程
# ----------------------------------------------------------------------------
# 每 15 秒检查当前配置的隧道后端进程(cpolar / cloudflared / ngrok / ssh)是否在跑；
# 若发现挂了，就重新调用 bom-tunnel.ps1，由它处理「杀 stale 隧道 + 拉新隧道 +
# 取新 URL + 同步 Gist」完整流程。
#
# 自身被 t.ps1 拉起，独立进程运行；日志写到 bom-tunnel-watcher.log。
# 关闭时由主进程 Stop-Process 终止；如需手动终止：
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
    for ($i = 1; $i -le 5; $i++) {
        try {
            Add-Content -LiteralPath $logFile -Value $line -Encoding UTF8 -ErrorAction Stop
            break
        } catch {
            # 偶发与外部读日志/杀毒争用；短暂退避后重试
            if ($i -ge 5) { break }
            Start-Sleep -Milliseconds (50 * $i)
        }
    }
    try { Write-Host $line } catch {}
}

function Get-ConfigString {
    param($Config, [string]$Name, [string]$Default = "")
    $prop = $Config.PSObject.Properties[$Name]
    if ($prop) { return [string]$prop.Value }
    return $Default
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

function Test-NgrokConfigured {
    $candidates = @(
        Join-Path $env:LOCALAPPDATA "ngrok\ngrok.yml"
        Join-Path $env:USERPROFILE ".ngrok2\ngrok.yml"
    )
    foreach ($c in $candidates) {
        if (Test-Path -LiteralPath $c) { return $true }
    }
    return $false
}

function Test-CpolarAvailable {
    $local = Join-Path -Path $PSScriptRoot -ChildPath "cpolar.exe"
    if (Test-Path -LiteralPath $local) { return $true }
    try {
        $cmd = Get-Command "cpolar.exe" -ErrorAction SilentlyContinue
        return [bool]$cmd
    } catch { return $false }
}

function Get-DeviceId {
    param($Config)
    $fromConfig = Get-ConfigString -Config $Config -Name "deviceId"
    if ($fromConfig) { return $fromConfig }
    $hash = [System.BitConverter]::ToString(
        [System.Security.Cryptography.SHA256]::Create().ComputeHash(
            [System.Text.Encoding]::UTF8.GetBytes("$env:COMPUTERNAME\$env:USERDOMAIN\$env:USERNAME")
        )
    ).Replace("-", "").Substring(0, 16)
    return "$env:COMPUTERNAME-$hash".ToLower()
}

function Get-GistApiHeaders {
    param([string]$Token)
    return @{
        Authorization  = "Bearer $Token"
        "User-Agent"   = "bom-tunnel-watcher-ps1"
        Accept         = "application/vnd.github+json"
        "X-GitHub-Api-Version" = "2022-11-28"
    }
}

function Get-GistLock {
    param([string]$GistId, [hashtable]$Headers)
    try {
        $gist = Invoke-RestMethod -Method GET -Uri "https://api.github.com/gists/$GistId" -Headers $Headers -TimeoutSec 10
        $lockContent = $gist.files.'lock.json'.content
        if (-not $lockContent) { return $null }
        return $lockContent | ConvertFrom-Json
    } catch {
        return $null
    }
}

function Test-GistLockHeldByOther {
    param(
        [object]$Lock,
        [string]$DeviceId,
        [int]$TtlSeconds = 300
    )
    if (-not $Lock) { return $false }
    $lockDeviceId = [string]$Lock.deviceId
    $lockUpdatedAt = [long]$Lock.updatedAt
    if ($lockDeviceId -eq $DeviceId) { return $false }
    $now = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
    return ($now - $lockUpdatedAt) -lt $TtlSeconds
}

function Build-GistLockPayload {
    param(
        [string]$Backend,
        [string]$DeviceId,
        [long]$Now = ([DateTimeOffset]::UtcNow.ToUnixTimeSeconds())
    )
    return @{
        files = @{
            "lock.json" = @{
                content = "{`"deviceId`":`"$DeviceId`",`"backend`":`"$Backend`",`"updatedAt`":`"$Now`"}"
            }
        }
    } | ConvertTo-Json -Depth 6
}

function Sync-GistLock {
    param(
        [string]$GistId,
        [hashtable]$Headers,
        [string]$Payload
    )
    return Invoke-RestMethod -Method PATCH `
        -Uri "https://api.github.com/gists/$GistId" `
        -Headers $Headers `
        -ContentType "application/json; charset=utf-8" `
        -Body $Payload `
        -TimeoutSec 15
}

function Get-ExpectedBackend {
    $configPath = Join-Path -Path $PSScriptRoot -ChildPath "bom-tunnel.config.json"
    if (-not (Test-Path -LiteralPath $configPath)) { return "cpolar" }
    try {
        $cfg = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json
        $backend = Get-ConfigString -Config $cfg -Name "tunnelBackend"
        if ($backend -in @("mefrp", "frp", "")) { $backend = "cpolar" }
        if ($backend -in @("cpolar", "ngrok", "cloudflared", "localhost.run")) { return $backend }
        # 未指定或已停用的 mefrp/frp：优先 cpolar
        if (Test-CpolarAvailable) { return "cpolar" }
        $hasToken = [bool](Get-ConfigString -Config $cfg -Name "ngrokAuthToken")
        if (($hasToken -or (Test-NgrokConfigured))) {
            $ngrok = Get-Command "ngrok.exe" -ErrorAction SilentlyContinue
            $localNgrok = Join-Path -Path $PSScriptRoot -ChildPath "ngrok.exe"
            if ($ngrok -or (Test-Path -LiteralPath $localNgrok)) { return "ngrok" }
        }
        return "cpolar"
    } catch {
        return "cpolar"
    }
}

$backend = Get-ExpectedBackend

$cfg = $null
try { $cfg = Get-Content -LiteralPath (Join-Path $PSScriptRoot "bom-tunnel.config.json") -Raw | ConvertFrom-Json } catch {}
$bomTargetPort = if ($cfg) { [string](Get-ConfigString -Config $cfg -Name "bomTargetPort" -Default "5173") } else { "5173" }
Write-WatcherLog "watcher started (PID=$PID, backend=$backend, targetPort=$bomTargetPort, check=${checkSec}s, grace=${graceSec}s)"
$deviceId = if ($cfg) { Get-DeviceId -Config $cfg } else { $null }
$gistId = if ($cfg) { Get-ConfigString -Config $cfg -Name "gistId" } else { $null }
$githubToken = if ($cfg) { Get-ConfigString -Config $cfg -Name "githubToken" } else { $null }
$apiHeaders = if ($githubToken) { Get-GistApiHeaders -Token $githubToken } else { $null }
$lockHeartbeatSec = 180
$lastLockHeartbeat = [DateTime]::MinValue
$lastCpolarSync = [DateTime]::MinValue
$lastSyncedPublicUrl = ""
$gistPatchBackoffUntil = [DateTime]::MinValue
$tunnelDisabledLogged = $false
# 任务栏「退出」会把 electron 连带 vite 一起停掉。这个文件在则视为用户要退出，不要再拉起 vite。
$desktopQuitFlag = Join-Path $env:TEMP "work-project-flow-desktop-quit"
$desktopQuitLogged = $false

while ($true) {
    Start-Sleep -Seconds $checkSec
    try {
        # 动态读取配置, 支持用户切换后端后不用重启 watcher
        $backend = Get-ExpectedBackend
        try {
            $liveCfg = Get-Content -LiteralPath (Join-Path $PSScriptRoot "bom-tunnel.config.json") -Raw | ConvertFrom-Json
            $bomTargetPort = [string](Get-ConfigString -Config $liveCfg -Name "bomTargetPort" -Default "5173")
        } catch {}
        # 本地模式:缺少 gistId / githubToken(未配 GitHub PAT)时,不启动公网隧道,
        # 只守护本地端口(bomTargetPort)供局域网 / 手机测试;填入 token 后自动恢复。
        $liveGistId = if ($liveCfg) { Get-ConfigString -Config $liveCfg -Name "gistId" } else { "" }
        $liveGithubToken = if ($liveCfg) { Get-ConfigString -Config $liveCfg -Name "githubToken" } else { "" }
        $tunnelEnabled = [bool]($liveCfg -and $liveGistId -and $liveGithubToken)
        if (-not $tunnelEnabled) {
            if (-not $tunnelDisabledLogged) {
                Write-WatcherLog "本地模式:bom-tunnel.config.json 缺少 gistId / githubToken(未配 GitHub PAT),公网隧道不启动,仅保持本地端口 $bomTargetPort 供局域网/手机测试;填入 token 后约 1 分钟内自动恢复隧道守护。"
                $tunnelDisabledLogged = $true
            }
        } else {
            $tunnelDisabledLogged = $false
        }
        $procName = switch ($backend) {
            "cpolar" { "cpolar" }
            "ngrok" { "ngrok" }
            "localhost.run" { "ssh" }
            "cloudflared" { "cloudflared" }
            default { "cpolar" }
        }

        $nowUtc = [DateTime]::UtcNow
        $gistPatchAllowed = $nowUtc -ge $gistPatchBackoffUntil

        # 每 3 分钟刷新一次 Gist lock；失败也记时间，避免 15 秒一轮狂打 PATCH 打满额度
        $shouldHeartbeat = [bool]$apiHeaders -and [bool]$gistId -and [bool]$deviceId -and $gistPatchAllowed
        $secondsSinceLastHeartbeat = ($nowUtc - $lastLockHeartbeat).TotalSeconds
        $heartbeatDue = $secondsSinceLastHeartbeat -ge $lockHeartbeatSec
        if ($shouldHeartbeat -and $heartbeatDue) {
            try {
                $lock = Get-GistLock -GistId $gistId -Headers $apiHeaders
                if (Test-GistLockHeldByOther -Lock $lock -DeviceId $deviceId -TtlSeconds 300) {
                    Write-WatcherLog "WARNING: Gist lock held by other device '$($lock.deviceId)', this watcher should not be active."
                    $lastLockHeartbeat = $nowUtc
                } else {
                    $payload = Build-GistLockPayload -Backend $backend -DeviceId $deviceId
                    $null = Sync-GistLock -GistId $gistId -Headers $apiHeaders -Payload $payload
                    $lastLockHeartbeat = $nowUtc
                }
            } catch {
                $lastLockHeartbeat = $nowUtc
                $err = [string]$_.Exception.Message
                if ($err -match "403") {
                    $gistPatchBackoffUntil = $nowUtc.AddMinutes(20)
                    Write-WatcherLog "lock heartbeat 403，暂停 Gist 写入 20 分钟（多半是每小时 100 次额度用尽）: $err"
                } else {
                    Write-WatcherLog "lock heartbeat failed: $err"
                }
            }
        }

        # 目标端口掉了就要拉起来：5173 是 vite（dev:all 里 electron 插件 IPC 崩了会把 vite 一起带走），
        # 非 5173 才是 npm run publish:bom 的 vite preview。
        # 任务栏点退出会留下 desktop quit 标记：这时 vite 被连带关掉是故意的，不要重启。
        $portUp = Test-TcpPortListening -Port ([int]$bomTargetPort)
        if ($portUp) { $desktopQuitLogged = $false }
        if (-not $portUp) {
            if ($bomTargetPort -eq "5173" -and (Test-Path -LiteralPath $desktopQuitFlag)) {
                if (-not $desktopQuitLogged) {
                    Write-WatcherLog "port 5173 down after taskbar quit, not restarting vite"
                    $desktopQuitLogged = $true
                }
                continue
            }
            if ($bomTargetPort -eq "5173") {
                Write-WatcherLog "port 5173 not listening, restarting vite --host"
                try {
                    $viteOut = Join-Path -Path $PSScriptRoot -ChildPath "dev-stdout.log"
                    $viteErr = Join-Path -Path $PSScriptRoot -ChildPath "dev-stderr.log"
                    $vp = Start-Process -FilePath "npx.cmd" -ArgumentList "vite","--host" -WorkingDirectory $PSScriptRoot -RedirectStandardOutput $viteOut -RedirectStandardError $viteErr -NoNewWindow -PassThru
                    Write-WatcherLog "  spawned vite PID=$($vp.Id)"
                } catch {
                    Write-WatcherLog "  failed to spawn vite: $($_.Exception.Message)"
                }
            } else {
                Write-WatcherLog "port $bomTargetPort not listening, restarting npm run publish:bom"
                try {
                    $pubOut = Join-Path -Path $PSScriptRoot -ChildPath "bom-publish-stdout.log"
                    $pubErr = Join-Path -Path $PSScriptRoot -ChildPath "bom-publish-stderr.log"
                    $pp = Start-Process -FilePath "npm.cmd" -ArgumentList "run","publish:bom" -WorkingDirectory $PSScriptRoot -RedirectStandardOutput $pubOut -RedirectStandardError $pubErr -NoNewWindow -PassThru
                    Write-WatcherLog "  spawned publish:bom PID=$($pp.Id)"
                } catch {
                    Write-WatcherLog "  failed to spawn publish:bom: $($_.Exception.Message)"
                }
            }
            Start-Sleep -Seconds $graceSec
            continue
        }

        if (-not $tunnelEnabled) {
            # 本地模式:守护完本地端口后不再尝试拉起隧道进程
            continue
        }

        $running = Get-Process -Name $procName -ErrorAction SilentlyContinue
        $alive = [bool]$running
        if ($backend -eq "cpolar") {
            $inspectUp = Test-TcpPortListening -Port 4040
            $alive = $alive -and $inspectUp
            if ($running -and -not $inspectUp) {
                Write-WatcherLog "cpolar process present but 4040 down, treating as dead"
            }
        }
        if ($alive) {
            if ($backend -eq "cpolar" -and $tunnelEnabled) {
                $liveUrl = $null
                try {
                    $insp = Invoke-WebRequest -Uri "http://127.0.0.1:4040/api/tunnels" -UseBasicParsing -TimeoutSec 2
                    $json = $insp.Content | ConvertFrom-Json
                    foreach ($t in @($json.tunnels)) {
                        $u = [string]$t.public_url
                        if ($u -like "https://*") { $liveUrl = $u; break }
                    }
                } catch {}
                $urlChanged = [bool]$liveUrl -and ($liveUrl -ne $lastSyncedPublicUrl)
                $secondsSinceSync = ([DateTime]::UtcNow - $lastCpolarSync).TotalSeconds
                if ($urlChanged -or ($secondsSinceSync -ge 600 -and $gistPatchAllowed)) {
                    try {
                        if ($urlChanged) {
                            Write-WatcherLog "cpolar URL 变为 $liveUrl，同步到 Gist"
                        } else {
                            Write-WatcherLog "cpolar 定时对账 Gist"
                        }
                        $sp = Start-Process -FilePath "powershell.exe" `
                            -ArgumentList @("-NoProfile","-ExecutionPolicy","Bypass","-File",$restartPs1,"--sync-only") `
                            -WorkingDirectory $PSScriptRoot -Wait -PassThru -NoNewWindow
                        Write-WatcherLog "  sync-only exit=$($sp.ExitCode)"
                        if ($liveUrl) { $lastSyncedPublicUrl = $liveUrl }
                    } catch {
                        Write-WatcherLog "  sync-only failed: $($_.Exception.Message)"
                    }
                    $lastCpolarSync = [DateTime]::UtcNow
                }
            }
            continue
        }
        Write-WatcherLog "$procName not running, restarting bom-tunnel.ps1 --kick"
        try {
            $p = Start-Process -FilePath "powershell.exe" -ArgumentList @("-NoProfile","-ExecutionPolicy","Bypass","-File",$restartPs1,"--kick") -WorkingDirectory $PSScriptRoot -NoNewWindow -PassThru
            Write-WatcherLog "  spawned bom-tunnel.ps1 --kick PID=$($p.Id)"
        } catch {
            Write-WatcherLog "  failed to spawn bom-tunnel.ps1: $($_.Exception.Message)"
            continue
        }
        # 给 bom-tunnel.ps1 充足时间：等 vite + 启隧道 + 抓 URL + 写 Gist
        Start-Sleep -Seconds $graceSec
    } catch {
        Write-WatcherLog "loop error: $($_.Exception.Message)"
    }
}
