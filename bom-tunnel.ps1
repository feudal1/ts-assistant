Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

# ============================================================================
# Assembly BOM standalone page - public tunnel script
# ----------------------------------------------------------------------------
# Exposes local vite (5173) to the public internet, then syncs the assigned
# public URL to a GitHub Gist. The PHP redirect page on InfinityFree reads
# this Gist and 302s to the latest URL, so rjbbom.ifree.page auto-follows
# whatever URL the tunnel assigns.
#
# Supported backends:
#   cpolar        - 默认。需 cpolar.exe（https://www.cpolar.com/download）。
#   ngrok         - 国际通用，但免费版会弹警告页，影响图片加载。
#   cloudflared   - Cloudflare quick tunnel ( bundled cloudflared.exe ).
#   localhost.run - ssh reverse tunnel fallback.
#
# Configure the preferred backend in bom-tunnel.config.json, e.g.:
#   { "tunnelBackend": "cpolar", "cpolarRegion": "cn" }
# mefrp / frp 已移除：配置里若仍写这两个值，会改走 cpolar，并杀掉残留 mefrpc/frpc。
#
# Invoked by t.ps1 after dev:all, or run manually:
#   powershell -ExecutionPolicy Bypass -File bom-tunnel.ps1
#   powershell -ExecutionPolicy Bypass -File bom-tunnel.ps1 --kick        # 杀掉重建
#   powershell -ExecutionPolicy Bypass -File bom-tunnel.ps1 --sync-only   # 不重启，把 4040 上已有地址写入 Gist
# ============================================================================

try {
    chcp 65001 | Out-Null
    [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
    $OutputEncoding = [Console]::OutputEncoding
} catch {}

Set-Location -LiteralPath $PSScriptRoot

# 只有在工作项目助手中注册为「内网穿透机」的电脑才允许启动隧道。
# 源代码机/拷贝机即使误启动脚本，也不会占用隧道或使用本机的穿透凭据。
$tunnelMachineMarker = Join-Path -Path $PSScriptRoot -ChildPath "tunnel-machine.enabled"
if (-not (Test-Path -LiteralPath $tunnelMachineMarker)) {
    Write-Host "[bom-tunnel] 当前电脑未注册为内网穿透机，跳过启动。" -ForegroundColor DarkGray
    return
}

$forceLock = $args -contains "--force"
$kickRequested = $args -contains "--kick"
$syncOnly = $args -contains "--sync-only"

function Get-ConfigString {
    param($Config, [string]$Name, [string]$Default = "")
    $prop = $Config.PSObject.Properties[$Name]
    if ($prop) { return [string]$prop.Value }
    return $Default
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
        "User-Agent"   = "bom-tunnel-ps1"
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

function Build-GistFullPayload {
    param(
        [string]$Url,
        [string]$Backend,
        [string]$DeviceId,
        [long]$Now = ([DateTimeOffset]::UtcNow.ToUnixTimeSeconds())
    )
    return @{
        files = @{
            "latest.json" = @{
                content = "{`"url`":`"$Url`",`"backend`":`"$Backend`",`"updatedAt`":`"$Now`"}"
            }
            "lock.json" = @{
                content = "{`"deviceId`":`"$DeviceId`",`"backend`":`"$Backend`",`"updatedAt`":`"$Now`"}"
            }
        }
    } | ConvertTo-Json -Depth 6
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

function Sync-Gist {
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

function Get-GistLatestUrl {
    param([string]$GistId, [hashtable]$Headers)
    try {
        $gist = Invoke-RestMethod -Method GET -Uri "https://api.github.com/gists/$GistId" -Headers $Headers -TimeoutSec 10
        $content = $gist.files.'latest.json'.content
        if (-not $content) { return $null }
        $parsed = $content | ConvertFrom-Json
        return [string]$parsed.url
    } catch {
        return $null
    }
}

function Format-GistApiError {
    param($ErrorRecord)
    $msg = [string]$ErrorRecord.Exception.Message
    $body = ""
    try {
        $resp = $ErrorRecord.Exception.Response
        if ($resp) {
            $stream = $resp.GetResponseStream()
            if ($stream -and $stream.CanRead) {
                $reader = New-Object System.IO.StreamReader($stream)
                $body = $reader.ReadToEnd()
            }
        }
    } catch {}
    if ($body -match "rate limit exceeded") {
        return "GitHub Gist 本小时更新次数已用完（约 100 次）。隧道本身还在，等额度恢复后再同步网址。详情: $msg"
    }
    if ($body) { return "$msg $body" }
    return $msg
}

$configPath = Join-Path -Path $PSScriptRoot -ChildPath "bom-tunnel.config.json"
if (-not (Test-Path -LiteralPath $configPath)) {
    Write-Host "[bom-tunnel] config not found: $configPath, skip." -ForegroundColor Yellow
    Write-Host "          Copy bom-tunnel.config.example.json to bom-tunnel.config.json and fill in values." -ForegroundColor Yellow
    Write-Host "          (根因: 该文件被 .gitignore 忽略,不会随 git 提交;克隆/清理目录后就会消失,需重建并填入 githubToken)" -ForegroundColor DarkGray
    return
}

$cfg = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json
if (-not (Get-ConfigString -Config $cfg -Name "gistId") -or -not (Get-ConfigString -Config $cfg -Name "githubToken")) {
    Write-Host "[bom-tunnel] config missing gistId / githubToken, skip." -ForegroundColor Yellow
    Write-Host "          本地模式:未配 GitHub PAT,公网隧道不启动;本地端口照常开启(dev 5173 / 生产预览 4173),手机连同一 WiFi 用局域网地址即可测试。" -ForegroundColor DarkGray
    Write-Host "          填好 githubToken 后重新运行 t.ps1 即可开启隧道。" -ForegroundColor DarkGray
    return
}

$gistId = Get-ConfigString -Config $cfg -Name "gistId"
$githubToken = Get-ConfigString -Config $cfg -Name "githubToken"
$deviceId = Get-DeviceId -Config $cfg
$apiHeaders = Get-GistApiHeaders -Token $githubToken

# ---------------------------------------------------------------------------
# Lock check: prevent multiple devices from fighting over the same Gist URL
# ---------------------------------------------------------------------------
$lock = Get-GistLock -GistId $gistId -Headers $apiHeaders
if (-not $forceLock -and (Test-GistLockHeldByOther -Lock $lock -DeviceId $deviceId -TtlSeconds 300)) {
    $otherDevice = [string]$lock.deviceId
    $lastSeen = [DateTimeOffset]::FromUnixTimeSeconds([long]$lock.updatedAt).ToLocalTime().ToString("yyyy-MM-dd HH:mm:ss")
    Write-Host "[bom-tunnel] ABORT: Gist lock is held by another device '$otherDevice' (last seen $lastSeen)." -ForegroundColor Red
    Write-Host "          Wait 5 minutes for the lock to expire, or run with --force to take over." -ForegroundColor DarkGray
    return
}
if ($forceLock -and $lock -and ([string]$lock.deviceId -ne $deviceId)) {
    Write-Host "[bom-tunnel] --force specified, taking lock from '$($lock.deviceId)' ..." -ForegroundColor Yellow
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

function Resolve-NgrokExecutable {
    param([string]$ExplicitPath)
    if ($ExplicitPath -and (Test-Path -LiteralPath $ExplicitPath)) { return $ExplicitPath }
    try {
        $fromPath = (Get-Command "ngrok.exe" -ErrorAction Stop).Source
        if ($fromPath) { return $fromPath }
    } catch {}
    $local = Join-Path -Path $PSScriptRoot -ChildPath "ngrok.exe"
    if (Test-Path -LiteralPath $local) { return $local }
    return $null
}

function Start-NgrokTunnel {
    param(
        [string]$NgrokExe,
        [string]$AuthToken,
        [string]$Domain,
        [string]$LogFile,
        [string]$ErrFile,
        [int]$Port = 5173
    )
    $args = @("http", "$Port", "--log-format", "logfmt", "--log", "stdout")
    if ($AuthToken) { $args += @("--authtoken", $AuthToken) }
    if ($Domain) { $args += @("--domain", $Domain) }
    $proc = Start-Process -FilePath $NgrokExe `
        -ArgumentList $args `
        -RedirectStandardOutput $LogFile `
        -RedirectStandardError $ErrFile `
        -NoNewWindow -PassThru
    return $proc
}

function Resolve-CpolarExecutable {
    param([string]$ExplicitPath)
    if ($ExplicitPath -and (Test-Path -LiteralPath $ExplicitPath)) { return $ExplicitPath }
    try {
        $fromPath = (Get-Command "cpolar.exe" -ErrorAction Stop).Source
        if ($fromPath) { return $fromPath }
    } catch {}
    $local = Join-Path -Path $PSScriptRoot -ChildPath "cpolar.exe"
    if (Test-Path -LiteralPath $local) { return $local }
    return $null
}

function Read-SharedText {
    param([string]$Path)
    if (-not $Path -or -not (Test-Path -LiteralPath $Path)) { return $null }
    try {
        $fs = [System.IO.File]::Open(
            $Path,
            [System.IO.FileMode]::Open,
            [System.IO.FileAccess]::Read,
            [System.IO.FileShare]::ReadWrite
        )
        $sr = $null
        try {
            $sr = New-Object System.IO.StreamReader($fs)
            return $sr.ReadToEnd()
        } finally {
            if ($null -ne $sr) { $sr.Dispose() }
            $fs.Dispose()
        }
    } catch {
        return $null
    }
}

function ConvertTo-CpolarHttpsUrl {
    param([string]$Url)
    if (-not $Url) { return $null }
    $u = $Url.Trim().TrimEnd('/')
    if ($u -match '^http://([A-Za-z0-9.-]+\.cpolar\.(?:cn|top))$') {
        return "https://$($Matches[1])"
    }
    if ($u -match '^https://[A-Za-z0-9.-]+\.cpolar\.(?:cn|top)$') {
        return $u
    }
    return $null
}

function Get-CpolarInspectHttpsUrls {
    $pages = @(
        "http://127.0.0.1:4040/http/in",
        "http://127.0.0.1:4040/status",
        "http://127.0.0.1:4040/api/tunnels",
        "http://127.0.0.1:4040/"
    )
    $urls = @()
    foreach ($page in $pages) {
        try {
            $resp = Invoke-WebRequest -Uri $page -Method GET -UseBasicParsing -TimeoutSec 2
            $text = [string]$resp.Content
            if (-not $text) { continue }
            $trim = $text.TrimStart()
            if ($trim.StartsWith('{') -or $trim.StartsWith('[')) {
                try {
                    $json = $text | ConvertFrom-Json
                    $tunnels = $json.tunnels
                    if (-not $tunnels) { $tunnels = $json.UiState.Tunnels }
                    foreach ($t in @($tunnels)) {
                        $u = [string]$t.public_url
                        if (-not $u) { $u = [string]$t.PublicUrl }
                        $https = ConvertTo-CpolarHttpsUrl -Url $u
                        if ($https) { $urls += $https }
                    }
                } catch {}
            }
            $fromHtml = @([regex]::Matches($text, 'https?://[A-Za-z0-9.-]+\.cpolar\.(?:cn|top)') | ForEach-Object {
                ConvertTo-CpolarHttpsUrl -Url $_.Value
            } | Where-Object { $_ })
            if ($fromHtml.Count -gt 0) { $urls += $fromHtml }
            if ($urls.Count -gt 0) { break }
        } catch {}
    }
    return @($urls | Select-Object -Unique)
}

function Get-EstablishedCpolarHttpsUrls {
    param([string]$LogFile)
    $text = Read-SharedText -Path $LogFile
    if (-not $text) { return @() }
    $urls = @()
    foreach ($m in [regex]::Matches($text, 'Tunnel established at (https://[A-Za-z0-9.-]+\.cpolar\.(?:cn|top))')) {
        $urls += $m.Groups[1].Value.TrimEnd('/')
    }
    foreach ($m in [regex]::Matches($text, 'Tunnel established at (http://[A-Za-z0-9.-]+\.cpolar\.(?:cn|top))')) {
        $https = ConvertTo-CpolarHttpsUrl -Url $m.Groups[1].Value
        if ($https) { $urls += $https }
    }
    return @($urls | Select-Object -Unique)
}

function Get-LatestEstablishedCpolarUrl {
    param([string]$LogFile)
    $urls = @(Get-EstablishedCpolarHttpsUrls -LogFile $LogFile)
    if ($urls.Count -eq 0) { return $null }
    return $urls[-1]
}

function Get-LiveCpolarHttpsUrl {
    # 只信正在跑的 cpolar + 本机 4040 检查页。bom-tunnel.log 里的
    # "Tunnel established" 会在进程退出后残留，不能当在线依据，
    # 否则会 skipStart，并把已失效的免费域名继续写入 Gist（公网 404）。
    if (-not (Get-Process -Name cpolar -ErrorAction SilentlyContinue)) { return $null }
    $urls = @(Get-CpolarInspectHttpsUrls)
    if ($urls.Count -eq 0) { return $null }
    $logFile = Join-Path -Path $PSScriptRoot -ChildPath "bom-tunnel.log"
    $logUrl = Get-LatestEstablishedCpolarUrl -LogFile $logFile
    if ($logUrl -and ($urls -contains $logUrl)) { return $logUrl }
    if ($logUrl) {
        Write-Host "[bom-tunnel] 4040 地址 $($urls[-1]) 与日志最新 $logUrl 不一致，改用 4040。" -ForegroundColor Yellow
    }
    return $urls[-1]
}

function Wait-UntilCpolarGone {
    param([int]$TimeoutSec = 12)
    $deadline = (Get-Date).AddSeconds($TimeoutSec)
    while ((Get-Date) -lt $deadline) {
        $left = @(Get-Process -Name cpolar -ErrorAction SilentlyContinue)
        $portBusy = Test-TcpPortListening -Port 4040
        if ($left.Count -eq 0 -and -not $portBusy) { return $true }
        foreach ($p in $left) {
            try { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue } catch {}
        }
        Start-Sleep -Milliseconds 400
    }
    return $false
}

function Test-CpolarAlive {
    param($Proc)
    try { if ($Proc) { $Proc.Refresh() } } catch {}
    if ($Proc -and -not $Proc.HasExited) { return $true }
    if (Get-Process -Name cpolar -ErrorAction SilentlyContinue) { return $true }
    if (Test-TcpPortListening -Port 4040) { return $true }
    return $false
}

function Write-CpolarLogTail {
    param([string[]]$Files)
    foreach ($f in @($Files)) {
        $text = Read-SharedText -Path $f
        if (-not $text) { continue }
        $lines = $text -split "`r?`n" | Where-Object { $_.Trim().Length -gt 0 } | Select-Object -Last 20
        if ($lines) {
            Write-Host "[bom-tunnel] tail $f :" -ForegroundColor DarkGray
            $lines | ForEach-Object { Write-Host "  $_" -ForegroundColor DarkGray }
        }
    }
}

function Start-CpolarTunnel {
    param(
        [string]$CpolarExe,
        [string]$Region,
        [string]$Subdomain,
        [string]$LogFile,
        [int]$Port = 5173
    )
    # 必须写 127.0.0.1，不能只写端口：cpolar 会连 localhost，Windows 优先走 [::1]，
    # 而 Vite host:true 只听 IPv4，隧道就会报 connectex refused。
    # -log 写 logrus（含 Tunnel established）；Forwarding 表仍打控制台，不要 RedirectStandardOutput（会锁文件导致读不到）
    $args = @("http", "127.0.0.1:$Port", "-log", $LogFile, "-log-level", "INFO")
    if ($Region) { $args += @("-region", $Region) }
    if ($Subdomain) { $args += @("-subdomain", $Subdomain) }
    $proc = Start-Process -FilePath $CpolarExe `
        -ArgumentList $args `
        -NoNewWindow -PassThru
    return $proc
}

function Get-CpolarPublicUrl {
    param(
        [string[]]$LogFiles,
        [string[]]$UrlsBefore = @()
    )
    $combined = ""
    foreach ($f in @($LogFiles)) {
        $part = Read-SharedText -Path $f
        if ($part) { $combined += "`n$part" }
    }
    $httpsUrl = $null
    $httpHost = $null
    if ($combined) {
        $estHttps = [regex]::Matches($combined, 'Tunnel established at (https://[A-Za-z0-9.-]+\.cpolar\.(?:cn|top))')
        if ($estHttps.Count -gt 0) {
            $httpsUrl = $estHttps[$estHttps.Count - 1].Groups[1].Value.TrimEnd('/')
        }
        if (-not $httpsUrl) {
            $estHttp = [regex]::Matches($combined, 'Tunnel established at (http://[A-Za-z0-9.-]+\.cpolar\.(?:cn|top))')
            if ($estHttp.Count -gt 0) {
                $httpsUrl = ConvertTo-CpolarHttpsUrl -Url $estHttp[$estHttp.Count - 1].Groups[1].Value
            }
        }
        if (-not $httpsUrl) {
            $any = [regex]::Matches($combined, 'https?://[A-Za-z0-9.-]+\.cpolar\.(?:cn|top)')
            if ($any.Count -gt 0) {
                $httpsUrl = ConvertTo-CpolarHttpsUrl -Url $any[$any.Count - 1].Value
            }
        }
        if ($httpsUrl -and $httpsUrl -match '^https://([^/]+)') {
            $httpHost = $Matches[1]
        }
    }
    $nowUrls = @(Get-CpolarInspectHttpsUrls)
    $fresh = @($nowUrls | Where-Object { $UrlsBefore -notcontains $_ })
    if ($httpHost) {
        $match = @($fresh | Where-Object { $_ -like "*${httpHost}*" })
        if ($match.Count -gt 0) { return $match[-1] }
        if ($httpsUrl -and ($UrlsBefore -notcontains $httpsUrl)) { return $httpsUrl }
    }
    if ($fresh.Count -gt 0) { return $fresh[-1] }
    if ($httpsUrl -and ($UrlsBefore -notcontains $httpsUrl)) { return $httpsUrl }
    return $null
}

# ---------------------------------------------------------------------------
# 1. Wait for target port (dev vite=5173，或 npm run publish:bom 起的生产预览=4173)
# ---------------------------------------------------------------------------
$targetPort = [int](Get-ConfigString -Config $cfg -Name "bomTargetPort" -Default "5173")
if (-not $syncOnly) {
    Write-Host "[bom-tunnel] Waiting for target port $targetPort ..." -ForegroundColor Cyan
    $waited = 0
    while (-not (Test-TcpPortListening -Port $targetPort)) {
        Start-Sleep -Seconds 1
        $waited++
        if ($waited -gt 45) {
            Write-Host "[bom-tunnel] port $targetPort not up after 45s, abort." -ForegroundColor Red
            Write-Host "          若 bomTargetPort=4173，请先在另一个终端跑 npm run publish:bom。" -ForegroundColor DarkGray
            return
        }
    }
    Write-Host "[bom-tunnel] port $targetPort is up (waited $waited s)." -ForegroundColor Green
}

$logFile = Join-Path -Path $PSScriptRoot -ChildPath "bom-tunnel.log"
$errFile = Join-Path -Path $PSScriptRoot -ChildPath "bom-tunnel.err.log"
$cfAppLog = Join-Path -Path $PSScriptRoot -ChildPath "cloudflared-app.log"

$tunnelProc = $null
$urlPattern = $null
$backend = ""
$urlSource = $logFile
$url = $null
$cpolarUrlGetter = $null
$skipStart = $false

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

$preferredBackend = Get-ConfigString -Config $cfg -Name "tunnelBackend"
if ($preferredBackend -in @("", "mefrp", "frp")) {
    if ($preferredBackend -in @("mefrp", "frp")) {
        Write-Host "[bom-tunnel] tunnelBackend=$preferredBackend 已停用，改用 cpolar。" -ForegroundColor Yellow
    }
    $preferredBackend = "cpolar"
}

$cpolarExe = Resolve-CpolarExecutable -ExplicitPath (Get-ConfigString -Config $cfg -Name "cpolarExePath")
$cpolarRegion = Get-ConfigString -Config $cfg -Name "cpolarRegion" -Default "cn"
$cpolarSubdomain = Get-ConfigString -Config $cfg -Name "cpolarSubdomain"
$useCpolar = ($preferredBackend -eq "cpolar")

# cpolar 已经在线时：直接把 4040 上的地址交给现有 Sync-Gist，不要先杀掉。
if ($useCpolar -and -not $kickRequested) {
    $liveUrl = Get-LiveCpolarHttpsUrl
    if ($liveUrl) {
        Write-Host "[bom-tunnel] 复用已在线的 cpolar，同步 Gist: $liveUrl" -ForegroundColor Cyan
        $url = $liveUrl
        $backend = "cpolar"
        $skipStart = $true
    }
}
if ($syncOnly -and -not $url) {
    Write-Host "[bom-tunnel] --sync-only: 本机 4040 没有 cpolar 公网地址。" -ForegroundColor Red
    return
}

# ---------------------------------------------------------------------------
# 2. Kill stale + start（仅当没有可复用的在线隧道）
# ---------------------------------------------------------------------------
if (-not $skipStart) {
    foreach ($procName in @("mefrpc", "frpc", "cpolar", "ngrok", "cloudflared", "ssh")) {
        $stale = Get-Process -Name $procName -ErrorAction SilentlyContinue
        if ($procName -eq "ssh") {
            $stale = @($stale | Where-Object {
                $_.Path -like '*\OpenSSH\*' -and $_.StartTime -gt (Get-Date).AddHours(-12)
            })
        }
        foreach ($p in $stale) {
            if ($procName -eq "ssh" -and $p.Path -notlike '*\OpenSSH\*') { continue }
            try {
                Write-Host "[bom-tunnel] killing stale $procName PID=$($p.Id)" -ForegroundColor DarkGray
                Stop-Process -Id $p.Id -Force -ErrorAction Stop
            } catch {}
        }
    }
    Start-Sleep -Seconds 2
    if (-not (Wait-UntilCpolarGone -TimeoutSec 12)) {
        Write-Host "[bom-tunnel] warning: cpolar/4040 still busy after kill; new client may fail to bind." -ForegroundColor Yellow
    }
    if ($kickRequested) {
        Write-Host "[bom-tunnel] --kick: 已清理残留隧道进程，准备重连。" -ForegroundColor Yellow
    }
    if (Test-Path -LiteralPath $logFile) { Remove-Item -LiteralPath $logFile -Force }
    if (Test-Path -LiteralPath $errFile) { Remove-Item -LiteralPath $errFile -Force }
    if (Test-Path -LiteralPath $cfAppLog) { Remove-Item -LiteralPath $cfAppLog -Force }

    if ($useCpolar -and $cpolarExe) {
        # 日志删不掉时旧 "Tunnel established" 仍在；必须先快照，只接受启动后新出现的域名。
        $cpolarUrlsBefore = @(Get-EstablishedCpolarHttpsUrls -LogFile $logFile) + @(Get-CpolarInspectHttpsUrls)
        $cpolarUrlsBefore = @($cpolarUrlsBefore | Where-Object { $_ } | Select-Object -Unique)
        Write-Host "[bom-tunnel] using cpolar (region=$cpolarRegion) ..." -ForegroundColor Cyan
        $tunnelProc = Start-CpolarTunnel `
            -CpolarExe $cpolarExe `
            -Region $cpolarRegion `
            -Subdomain $cpolarSubdomain `
            -LogFile $logFile `
            -Port $targetPort
        Start-Sleep -Seconds 2
        if (-not (Test-CpolarAlive -Proc $tunnelProc)) {
            Write-Host "[bom-tunnel] cpolar 启动后立刻退出，等待 4040 释放后重试一次。" -ForegroundColor Yellow
            Write-CpolarLogTail -Files @($logFile, $errFile)
            $null = Wait-UntilCpolarGone -TimeoutSec 8
            $tunnelProc = Start-CpolarTunnel `
                -CpolarExe $cpolarExe `
                -Region $cpolarRegion `
                -Subdomain $cpolarSubdomain `
                -LogFile $logFile `
                -Port $targetPort
            Start-Sleep -Seconds 2
        }
        $backend = "cpolar"
        $urlSource = $logFile
        $urlPattern = $null
        $cpolarUrlGetter = { Get-CpolarPublicUrl -LogFiles @($logFile, $errFile) -UrlsBefore $cpolarUrlsBefore }
    }
    elseif ($preferredBackend -eq "cpolar") {
        Write-Host "[bom-tunnel] cpolar requested but cpolar.exe not found. Download from https://www.cpolar.com/download and place it in PATH or next to this script." -ForegroundColor Red
        return
    }
}

# ---------------------------------------------------------------------------
# ngrok backend
# ---------------------------------------------------------------------------
if (-not $skipStart -and -not $tunnelProc) {
    $ngrokAuthToken = Get-ConfigString -Config $cfg -Name "ngrokAuthToken"
    $ngrokDomain = Get-ConfigString -Config $cfg -Name "ngrokDomain"
    $ngrokExePath = Get-ConfigString -Config $cfg -Name "ngrokExePath"
    $ngrokExe = Resolve-NgrokExecutable -ExplicitPath $ngrokExePath
    $ngrokConfigured = (Test-NgrokConfigured) -or ($ngrokAuthToken -ne "")
    $useNgrok = ($preferredBackend -eq "ngrok" -or ($preferredBackend -eq "" -and $ngrokExe -and $ngrokConfigured))

    if ($useNgrok) {
        if (-not $ngrokExe) {
            Write-Host "[bom-tunnel] ngrok requested but ngrok.exe not found. Download from https://ngrok.com/download and place it in PATH or next to this script." -ForegroundColor Red
            if ($preferredBackend -eq "ngrok") { return }
        }
        else {
            Write-Host "[bom-tunnel] using ngrok ..." -ForegroundColor Cyan
            $tunnelProc = Start-NgrokTunnel `
                -NgrokExe $ngrokExe `
                -AuthToken $ngrokAuthToken `
                -Domain $ngrokDomain `
                -LogFile $logFile `
                -ErrFile $errFile `
                -Port $targetPort
            # ngrok logfmt: url=https://xxxx.ngrok-free.app
            $urlPattern = 'https://[A-Za-z0-9-]+\.[A-Za-z0-9-]+\.ngrok\.io|https://[A-Za-z0-9-]+\.ngrok(-free)?\.app|https://[A-Za-z0-9-]+\.ngrok(-free)?\.dev'
            $backend = "ngrok"
            $urlSource = $logFile
        }
    }
}

# ---------------------------------------------------------------------------
# cloudflared / localhost.run fallback
# ---------------------------------------------------------------------------
if (-not $skipStart -and -not $tunnelProc) {
    $cfExe = Join-Path -Path $PSScriptRoot -ChildPath "cloudflared.exe"
    if (Test-Path -LiteralPath $cfExe) {
        Write-Host "[bom-tunnel] using cloudflared (Cloudflare quick tunnel) ..." -ForegroundColor Cyan
        # cloudflared 把 "Visit it at https://xxx.trycloudflare.com" 写到 --logfile 指定的文件
        # (stdout 通常是空的,只有 --logfile 才有 URL 横幅)
        $tunnelProc = Start-Process -FilePath $cfExe `
            -ArgumentList @(
                "tunnel", "--url", "http://localhost:$targetPort",
                "--no-autoupdate", "--protocol", "http2",
                "--logfile", $cfAppLog
            ) `
            -RedirectStandardOutput $logFile `
            -RedirectStandardError $errFile `
            -NoNewWindow -PassThru
        $urlPattern = 'https://[A-Za-z0-9-]+\.trycloudflare\.com'
        $backend = "cloudflared"
        $urlSource = $cfAppLog
    } else {
        Write-Host "[bom-tunnel] cloudflared.exe not found, falling back to localhost.run ssh ..." -ForegroundColor Yellow
        $tunnelProc = Start-Process -FilePath "ssh.exe" `
            -ArgumentList @(
                "-o", "StrictHostKeyChecking=accept-new",
                "-o", "ServerAliveInterval=30",
                "-o", "ServerAliveCountMax=3",
                "-o", "ExitOnForwardFailure=yes",
                "-R", "80:localhost:$targetPort",
                "nokey@localhost.run"
            ) `
            -RedirectStandardOutput $logFile `
            -RedirectStandardError $errFile `
            -NoNewWindow -PassThru
        $urlPattern = 'https://[A-Za-z0-9-]+\.lhr\.life'
        $backend = "localhost.run"
        $urlSource = $logFile
    }
}
if ($tunnelProc) {
    Write-Host "[bom-tunnel] tunnel PID=$($tunnelProc.Id), backend=$backend, URL source: $urlSource" -ForegroundColor DarkGray
} elseif ($skipStart) {
    Write-Host "[bom-tunnel] skip start, backend=$backend" -ForegroundColor DarkGray
}

# ---------------------------------------------------------------------------
# 4. Grab public URL from log / cpolar web UI
# ---------------------------------------------------------------------------
if (-not $url) {
$deadline = (Get-Date).AddSeconds(60)
while ((Get-Date) -lt $deadline -and -not $url) {
    Start-Sleep -Seconds 1

    # cpolar 通过本地 4040 的 web UI 取 URL
    if ($cpolarUrlGetter) {
        $url = & $cpolarUrlGetter
        if ($url) { break }
    }

    # 其他后端从日志/stdout 里正则匹配 URL
    foreach ($candidate in @($urlSource, $logFile, $errFile)) {
        if ($candidate -and (Test-Path -LiteralPath $candidate)) {
            $content = Get-Content -LiteralPath $candidate -Raw -ErrorAction SilentlyContinue
            if ($content -and $urlPattern -and ($content -match $urlPattern)) {
                $url = $Matches[0]
                break
            }
        }
    }
    if ($url) { break }

    if (-not (Test-CpolarAlive -Proc $tunnelProc)) {
        Write-Host "[bom-tunnel] tunnel exited unexpectedly. log: $logFile / err: $errFile / app: $cfAppLog" -ForegroundColor Red
        try { $tunnelProc.Refresh(); Write-Host "          exitCode=$($tunnelProc.ExitCode)" -ForegroundColor DarkGray } catch {}
        Write-CpolarLogTail -Files @($logFile, $errFile, $cfAppLog)
        return
    }
}
}

if (-not $url) {
    Write-Host "[bom-tunnel] URL not obtained in 60s. log: $logFile / err: $errFile / app: $cfAppLog" -ForegroundColor Red
    return
}

Write-Host "[bom-tunnel] public URL: $url" -ForegroundColor Green

# ---------------------------------------------------------------------------
# 5. Sync URL + lock to GitHub Gist
# ---------------------------------------------------------------------------
Write-Host "[bom-tunnel] syncing URL to Gist ..." -ForegroundColor Cyan

$existingUrl = Get-GistLatestUrl -GistId $gistId -Headers $apiHeaders
if ($existingUrl -and ($existingUrl.TrimEnd("/") -eq $url.TrimEnd("/"))) {
    Write-Host "[bom-tunnel] Gist 已是当前地址，跳过写入（避免打满每小时 100 次额度）。" -ForegroundColor DarkGray
} else {
    $payload = Build-GistFullPayload -Url $url -Backend $backend -DeviceId $deviceId
    try {
        $null = Sync-Gist -GistId $gistId -Headers $apiHeaders -Payload $payload
        Write-Host "[bom-tunnel] Gist sync OK." -ForegroundColor Green
    } catch {
        Write-Host "[bom-tunnel] Gist sync failed: $(Format-GistApiError $_)" -ForegroundColor Red
        return
    }
}
Write-Host "          公网请打开下面 Direct 地址；rjbbom.ifree.page 若仍跳旧域名，硬刷新或加 ?refresh=1。" -ForegroundColor DarkGray
Write-Host ""
Write-Host "============================================================" -ForegroundColor Green
Write-Host "  Assembly BOM public entry ($backend)" -ForegroundColor Green
Write-Host "------------------------------------------------------------" -ForegroundColor Green
Write-Host "  Direct (current session):" -ForegroundColor DarkGray
Write-Host "    $url/assembly-bom" -ForegroundColor White
Write-Host "  Via rjbbom.ifree.page redirect (after PHP uploaded):" -ForegroundColor DarkGray
Write-Host "    https://rjbbom.ifree.page/" -ForegroundColor White
Write-Host "============================================================" -ForegroundColor Green
