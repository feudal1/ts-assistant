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
#   frp           - 自建 frp 服务器，稳定可控；需 frpc + frpc.toml/ini。
#   ngrok         - 国际通用，但免费版会弹警告页，影响图片加载。
#   cloudflared   - Cloudflare quick tunnel ( bundled cloudflared.exe ).
#   localhost.run - ssh reverse tunnel fallback.
#
# Configure the preferred backend in bom-tunnel.config.json, e.g.:
#   { "tunnelBackend": "frp", "frpcConfigPath": "frpc.toml", "frpPublicUrl": "https://xxx.com" }
#
# Invoked by t.ps1 after dev:all, or run manually:
#   powershell -ExecutionPolicy Bypass -File bom-tunnel.ps1
#   powershell -ExecutionPolicy Bypass -File bom-tunnel.ps1 --kick   # 先强制下线再连（关于页重连按钮）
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

function Resolve-MefrpExecutable {
    param([string]$ExplicitPath)
    if ($ExplicitPath -and (Test-Path -LiteralPath $ExplicitPath)) { return $ExplicitPath }
    $candidates = @(
        (Join-Path -Path $PSScriptRoot -ChildPath "mefrpc.exe")
        (Join-Path -Path (Split-Path -Parent $PSScriptRoot) -ChildPath "mefrpc.exe")
    )
    foreach ($c in $candidates) { if (Test-Path -LiteralPath $c) { return $c } }
    try { $cmd = (Get-Command "mefrpc.exe" -ErrorAction Stop).Source; if ($cmd) { return $cmd } } catch {}
    return $null
}

function Start-MefrpTunnel {
    param(
        [string]$MefrpExe,
        [string]$Token,
        [string]$TunnelId,
        [string]$ConfigPath,
        [string]$LogFile,
        [string]$ErrFile
    )
    # Next 核心：用 -c 直连 frps，绕过快捷启动 API「隧道当前在线」锁
    if ($ConfigPath) {
        $proc = Start-Process -FilePath $MefrpExe `
            -ArgumentList @("-c", $ConfigPath) `
            -RedirectStandardOutput $LogFile `
            -RedirectStandardError $ErrFile `
            -NoNewWindow -PassThru
        return $proc
    }
    $proc = Start-Process -FilePath $MefrpExe `
        -ArgumentList @("-t", $Token, "-p", $TunnelId) `
        -RedirectStandardOutput $LogFile `
        -RedirectStandardError $ErrFile `
        -NoNewWindow -PassThru
    return $proc
}

function Resolve-MefrpConfigPath {
    param([string]$ExplicitPath)
    if ($ExplicitPath) {
        if ([System.IO.Path]::IsPathRooted($ExplicitPath)) {
            if (Test-Path -LiteralPath $ExplicitPath) { return $ExplicitPath }
        } else {
            $joined = Join-Path -Path $PSScriptRoot -ChildPath $ExplicitPath
            if (Test-Path -LiteralPath $joined) { return $joined }
        }
    }
    foreach ($name in @("mefrp-next.json", "mefrp-next.toml", "mefrp.toml", "mefrp.json")) {
        $local = Join-Path -Path $PSScriptRoot -ChildPath $name
        if (Test-Path -LiteralPath $local) { return $local }
    }
    return $null
}

function Get-MefrpPublicUrlFromConfig {
    param([string]$ConfigPath, [string]$ExplicitUrl)
    if ($ExplicitUrl) { return $ExplicitUrl.TrimEnd('/') }
    if (-not $ConfigPath -or -not (Test-Path -LiteralPath $ConfigPath)) { return $null }
    $content = Get-Content -LiteralPath $ConfigPath -Raw -ErrorAction SilentlyContinue
    if (-not $content) { return $null }
    # JSON Next 核心
    try {
        $json = $content | ConvertFrom-Json
        $addr = [string]$json.serverAddr
        $remote = $null
        if ($json.proxies -and $json.proxies.Count -gt 0) {
            $remote = $json.proxies[0].remotePort
        }
        if ($addr -and $remote) { return ("http://{0}:{1}" -f $addr, $remote).TrimEnd('/') }
    } catch {}
    # TOML: serverAddr = "x" / remotePort = N
    $addrM = [regex]::Match($content, '(?im)^\s*serverAddr\s*=\s*"([^"]+)"')
    $portM = [regex]::Match($content, '(?im)^\s*remotePort\s*=\s*(\d+)')
    if ($addrM.Success -and $portM.Success) {
        return ("http://{0}:{1}" -f $addrM.Groups[1].Value, $portM.Groups[1].Value).TrimEnd('/')
    }
    return $null
}

function Get-MefrpPublicUrl {
    param([string]$LogFile)
    if (-not $LogFile -or -not (Test-Path -LiteralPath $LogFile)) { return $null }
    $content = Get-Content -LiteralPath $LogFile -Raw -ErrorAction SilentlyContinue
    if (-not $content) { return $null }
    # MEFRP 输出类似：您可以使用 [106.15.47.59:41760] 访问您的服务
    # 不依赖中文字符编码，直接匹配 [IPv4:port]
    $m = [regex]::Match($content, '\[((?:\d{1,3}\.){3}\d{1,3}:\d+)\]')
    if (-not $m.Success) { return $null }
    $endpoint = $m.Groups[1].Value.Trim()
    return "http://$endpoint".TrimEnd('/')
}

function Test-MefrpOnlineLockError {
    param([string]$LogFile)
    if (-not $LogFile -or -not (Test-Path -LiteralPath $LogFile)) { return $false }
    $content = Get-Content -LiteralPath $LogFile -Raw -ErrorAction SilentlyContinue
    if (-not $content) { return $false }
    return $content -match '隧道当前在线|强制下线'
}

function Test-MefrpLoginFailed {
    param([string]$LogFile)
    if (-not $LogFile -or -not (Test-Path -LiteralPath $LogFile)) { return $false }
    $content = Get-Content -LiteralPath $LogFile -Raw -ErrorAction SilentlyContinue
    if (-not $content) { return $false }
    # mefrpc 的中文错误在非 UTF8 控制台下可能乱码,故用不受编码影响的 ASCII 关键字判定
    return $content -match 'i/o timeout|connection refused|dial tcp|no such host'
}

function Invoke-MefrpKick {
    param(
        [string]$ApiToken,
        [string]$TunnelId
    )
    if (-not $ApiToken -or -not $TunnelId) {
        return @{ ok = $false; skipped = $true; message = "缺少 mefrpApiToken / mefrpTunnelId，跳过 kick" }
    }
    $proxyId = 0
    if (-not [int]::TryParse($TunnelId, [ref]$proxyId)) {
        return @{ ok = $false; skipped = $false; message = "mefrpTunnelId 不是数字: $TunnelId" }
    }
    $headers = @{
        Authorization = "Bearer $ApiToken"
        "User-Agent"  = "bom-tunnel-ps1/1.0"
        Accept        = "application/json"
    }
    $body = (@{ proxyId = $proxyId } | ConvertTo-Json -Compress)
    try {
        $resp = Invoke-RestMethod -Method POST `
            -Uri "https://api.mefrp.com/api/auth/proxy/kick" `
            -Headers $headers `
            -ContentType "application/json; charset=utf-8" `
            -Body ([System.Text.Encoding]::UTF8.GetBytes($body)) `
            -TimeoutSec 20
        $code = [int]($resp.code)
        $msg = [string]($resp.message)
        if ($code -eq 200) {
            return @{ ok = $true; skipped = $false; message = $(if ($msg) { $msg } else { "强制下线成功" }) }
        }
        return @{ ok = $false; skipped = $false; message = $(if ($msg) { $msg } else { "kick 失败 code=$code" }) }
    } catch {
        $detail = $_.Exception.Message
        try {
            $errBody = $_.ErrorDetails.Message
            if ($errBody) {
                $parsed = $errBody | ConvertFrom-Json
                if ($parsed.message) { $detail = [string]$parsed.message }
            }
        } catch {}
        return @{ ok = $false; skipped = $false; message = $detail }
    }
}

function Resolve-FrpcExecutable {
    param([string]$ExplicitPath)
    if ($ExplicitPath -and (Test-Path -LiteralPath $ExplicitPath)) { return $ExplicitPath }
    try {
        $fromPath = (Get-Command "frpc.exe" -ErrorAction Stop).Source
        if ($fromPath) { return $fromPath }
    } catch {}
    $local = Join-Path -Path $PSScriptRoot -ChildPath "frpc.exe"
    if (Test-Path -LiteralPath $local) { return $local }
    return $null
}

function Resolve-FrpcConfig {
    param([string]$ExplicitPath)
    if ($ExplicitPath -and (Test-Path -LiteralPath $ExplicitPath)) { return $ExplicitPath }
    foreach ($name in @("frpc.toml", "frpc.ini")) {
        $local = Join-Path -Path $PSScriptRoot -ChildPath $name
        if (Test-Path -LiteralPath $local) { return $local }
    }
    return $null
}

function Get-FrpPublicUrl {
    param([string]$ExplicitUrl, [string]$ConfigPath)
    if ($ExplicitUrl) { return $ExplicitUrl.TrimEnd('/') }
    if (-not $ConfigPath -or -not (Test-Path -LiteralPath $ConfigPath)) { return $null }
    $content = Get-Content -LiteralPath $ConfigPath -Raw -ErrorAction SilentlyContinue
    if (-not $content) { return $null }
    # frpc.toml: customDomains = ["vite.example.com"]
    $toml = [regex]::Match($content, '(?im)^\s*customDomains\s*=\s*\[\s*"([^"]+)"')
    if ($toml.Success) { return "https://$($toml.Groups[1].Value)".TrimEnd('/') }
    # frpc.ini: custom_domain = vite.example.com
    $ini = [regex]::Match($content, '(?im)^\s*custom_domain\s*=\s*([^\s\r\n]+)')
    if ($ini.Success) { return "https://$($ini.Groups[1].Value)".TrimEnd('/') }
    return $null
}

function Start-FrpTunnel {
    param(
        [string]$FrpcExe,
        [string]$ConfigPath
    )
    $proc = Start-Process -FilePath $FrpcExe `
        -ArgumentList @("-c", $ConfigPath) `
        -RedirectStandardOutput $logFile `
        -RedirectStandardError $errFile `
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

function Start-CpolarTunnel {
    param(
        [string]$CpolarExe,
        [string]$Region,
        [string]$Subdomain,
        [string]$LogFile,
        [int]$Port = 5173
    )
    $args = @("http", "$Port", "-log", $LogFile, "-log-level", "INFO")
    if ($Region) { $args += @("-region", $Region) }
    if ($Subdomain) { $args += @("-subdomain", $Subdomain) }
    $proc = Start-Process -FilePath $CpolarExe `
        -ArgumentList $args `
        -NoNewWindow -PassThru
    return $proc
}

function Get-CpolarTunnelUrl {
    param([int]$TimeoutSec = 45)
    $inspectAddr = "127.0.0.1:4040"
    $deadline = (Get-Date).AddSeconds($TimeoutSec)
    while ((Get-Date) -lt $deadline) {
        try {
            $resp = Invoke-WebRequest -Uri "http://$inspectAddr/api/tunnels" -Method GET -UseBasicParsing -TimeoutSec 2
            $html = $resp.Content
            # window.data = JSON.parse("{...}");
            if ($html -match 'window\.data\s*=\s*JSON\.parse\("(.+?)"\)\s*;') {
                $jsonRaw = $Matches[1] -replace '\\"', '"' -replace '\\\\', '\'
                $data = $jsonRaw | ConvertFrom-Json
                $tunnels = $data.UiState.Tunnels
                if ($tunnels) {
                    $httpsTunnel = $tunnels | Where-Object { $_.PublicUrl -like 'https://*' } | Select-Object -First 1
                    if ($httpsTunnel) { return $httpsTunnel.PublicUrl }
                }
            }
        } catch {}
        Start-Sleep -Seconds 1
    }
    return $null
}

# ---------------------------------------------------------------------------
# 1. Wait for target port (dev vite=5173，或 npm run publish:bom 起的生产预览=4173)
# ---------------------------------------------------------------------------
$targetPort = [int](Get-ConfigString -Config $cfg -Name "bomTargetPort" -Default "5173")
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

# ---------------------------------------------------------------------------
# 2. Kill any stale tunnel processes from previous runs
# ---------------------------------------------------------------------------
foreach ($procName in @("mefrpc", "frpc", "cpolar", "ngrok", "cloudflared", "ssh")) {
    $stale = Get-Process -Name $procName -ErrorAction SilentlyContinue | Where-Object {
        $_.StartTime -gt (Get-Date).AddHours(-12)
    }
    foreach ($p in $stale) {
        if ($procName -eq "ssh" -and $p.Path -notlike '*\OpenSSH\*') { continue }
        try {
            Write-Host "[bom-tunnel] killing stale $procName PID=$($p.Id)" -ForegroundColor DarkGray
            Stop-Process -Id $p.Id -Force -ErrorAction Stop
        } catch {}
    }
}
Start-Sleep -Seconds 1

# ---------------------------------------------------------------------------
# 3. Pick tunnel backend
# ---------------------------------------------------------------------------
$logFile = Join-Path -Path $PSScriptRoot -ChildPath "bom-tunnel.log"
$errFile = Join-Path -Path $PSScriptRoot -ChildPath "bom-tunnel.err.log"
$cfAppLog = Join-Path -Path $PSScriptRoot -ChildPath "cloudflared-app.log"
if (Test-Path -LiteralPath $logFile) { Remove-Item -LiteralPath $logFile -Force }
if (Test-Path -LiteralPath $errFile) { Remove-Item -LiteralPath $errFile -Force }
if (Test-Path -LiteralPath $cfAppLog) { Remove-Item -LiteralPath $cfAppLog -Force }

$tunnelProc = $null
$urlPattern = $null
$backend = ""
$urlSource = $logFile   # 哪个文件出现 URL 就读哪个
$url = $null
$mefrpUrlGetter = $null
$cpolarUrlGetter = $null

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

# ---------------------------------------------------------------------------
# mefrp backend
# ---------------------------------------------------------------------------
$mefrpExe = Resolve-MefrpExecutable -ExplicitPath (Get-ConfigString -Config $cfg -Name "mefrpExePath")
$mefrpToken = Get-ConfigString -Config $cfg -Name "mefrpToken"
$mefrpTunnelId = Get-ConfigString -Config $cfg -Name "mefrpTunnelId"
$mefrpPublicUrl = Get-ConfigString -Config $cfg -Name "mefrpPublicUrl"
# mefrpConfigPath 显式留空 + 已有 token/tunnelId → 用快捷启动 (-t/-p)，勿自动捡 mefrp-next.json
$mefrpConfigPathRaw = Get-ConfigString -Config $cfg -Name "mefrpConfigPath"
if ($mefrpConfigPathRaw) {
    $mefrpConfigPath = Resolve-MefrpConfigPath -ExplicitPath $mefrpConfigPathRaw
} elseif ($mefrpToken -and $mefrpTunnelId) {
    $mefrpConfigPath = $null
} else {
    $mefrpConfigPath = Resolve-MefrpConfigPath -ExplicitPath ""
}
# kick API 需要「访问密钥」(Bearer)，与快捷启动用的 frpToken(-t) 不同；优先 mefrpApiToken
$mefrpApiToken = Get-ConfigString -Config $cfg -Name "mefrpApiToken"
if (-not $mefrpApiToken) { $mefrpApiToken = $mefrpToken }
$useMefrp = ($preferredBackend -eq "mefrp" -or ($preferredBackend -eq "" -and $mefrpExe -and (($mefrpToken -and $mefrpTunnelId) -or $mefrpConfigPath)))
$mefrpKickRetried = $false

if ($useMefrp -and $mefrpExe) {
    if (-not $mefrpConfigPath -and (-not $mefrpToken -or -not $mefrpTunnelId)) {
        Write-Host "[bom-tunnel] mefrp requested but need mefrpConfigPath (Next 核心) or mefrpToken+mefrpTunnelId." -ForegroundColor Red
        return
    }
    if ($kickRequested -and $mefrpTunnelId) {
        Write-Host "[bom-tunnel] --kick: forcing ME Frp offline (tunnelId=$mefrpTunnelId) ..." -ForegroundColor Yellow
        $kickResult = Invoke-MefrpKick -ApiToken $mefrpApiToken -TunnelId $mefrpTunnelId
        if ($kickResult.ok) {
            Write-Host "[bom-tunnel] kick OK: $($kickResult.message)" -ForegroundColor Green
            Start-Sleep -Seconds 2
        } elseif ($kickResult.skipped) {
            Write-Host "[bom-tunnel] kick skipped: $($kickResult.message)" -ForegroundColor DarkGray
        } else {
            Write-Host "[bom-tunnel] kick failed: $($kickResult.message)" -ForegroundColor Yellow
            Write-Host "          请在 bom-tunnel.config.json 填写 mefrpApiToken（ME Frp 控制台访问密钥，不是 frpToken），或先在网页强制下线。" -ForegroundColor DarkGray
        }
    }
    if ($mefrpConfigPath) {
        Write-Host "[bom-tunnel] using mefrp Next core (-c $mefrpConfigPath) ..." -ForegroundColor Cyan
    } else {
        Write-Host "[bom-tunnel] using mefrp shortcut (tunnelId=$mefrpTunnelId) ..." -ForegroundColor Cyan
    }
    $tunnelProc = Start-MefrpTunnel -MefrpExe $mefrpExe -Token $mefrpToken -TunnelId $mefrpTunnelId -ConfigPath $mefrpConfigPath -LogFile $logFile -ErrFile $errFile
    # Next 核心登记成功会写「您可以使用 [ip:port]」；登录失败（如 dial tcp ... i/o timeout）通常在
    # 10s 左右才写入日志，故等待窗口需覆盖该时长，且不能仅凭 1s 内 HasExited 误判
    $bootDeadline = (Get-Date).AddSeconds(15)
    $bootUrl = $null
    $loginFailed = $false
    while ((Get-Date) -lt $bootDeadline -and -not $bootUrl -and -not $loginFailed) {
        Start-Sleep -Milliseconds 400
        $bootUrl = Get-MefrpPublicUrl -LogFile $logFile
        if (-not $bootUrl) { $loginFailed = Test-MefrpLoginFailed -LogFile $logFile }
        try { $tunnelProc.Refresh() } catch {}
        if ($tunnelProc.HasExited -and -not $bootUrl) { break }
    }
    try { $tunnelProc.Refresh() } catch {}
    if ($loginFailed -and -not $bootUrl) {
        Write-Host "[bom-tunnel] mefrpc 登录节点失败（网络无法连接节点，非在线状态）。log: $logFile" -ForegroundColor Red
        Write-Host "          请检查节点地址是否可达（防火墙/ISP 是否拦截了对应端口），或在 ME Frp 控制台确认节点状态。" -ForegroundColor DarkGray
        return
    }
    if ($tunnelProc.HasExited -and -not $bootUrl) {
        Write-Host "[bom-tunnel] mefrpc exited immediately. log: $logFile / err: $errFile" -ForegroundColor Red
        return
    }
    if ($tunnelProc.HasExited -and $bootUrl) {
        Write-Host "[bom-tunnel] mefrpc process exited but log already has URL $bootUrl — check if another mefrpc holds the tunnel." -ForegroundColor Yellow
    }
    if (-not $bootUrl) {
        Write-Host "[bom-tunnel] mefrpc 在 15s 内未确认登录成功（无 [ip:port] 成功标志），不采用配置里预填的 mefrpPublicUrl，视为失败。" -ForegroundColor Red
        Write-Host "          log: $logFile" -ForegroundColor DarkGray
        return
    }
    $backend = "mefrp"
    $urlSource = $logFile
    $mefrpUrlGetter = { Get-MefrpPublicUrl -LogFile $logFile }
    $cpolarUrlGetter = $null
    # 仅在已确认真实登录成功(拿到 bootUrl)后,才允许用配置里更好看的固定 mefrpPublicUrl 展示
    $url = Get-MefrpPublicUrlFromConfig -ConfigPath $mefrpConfigPath -ExplicitUrl $mefrpPublicUrl
    if (-not $url) { $url = $bootUrl }
}
elseif ($preferredBackend -eq "mefrp") {
    Write-Host "[bom-tunnel] mefrp requested but mefrpc.exe not found. Place mefrpc.exe next to this script or in PATH." -ForegroundColor Red
    return
}

# ---------------------------------------------------------------------------
# frp backend
# ---------------------------------------------------------------------------
$frpcExe = Resolve-FrpcExecutable -ExplicitPath (Get-ConfigString -Config $cfg -Name "frpcExePath")
$frpcConfigPath = Get-ConfigString -Config $cfg -Name "frpcConfigPath"
$frpcConfigResolved = Resolve-FrpcConfig -ExplicitPath $frpcConfigPath
$frpPublicUrl = Get-ConfigString -Config $cfg -Name "frpPublicUrl"
$useFrp = ($preferredBackend -eq "frp" -or ($preferredBackend -eq "" -and $frpcExe))

if ($useFrp -and $frpcExe) {
    if (-not $frpcConfigResolved) {
        Write-Host "[bom-tunnel] frp requested but frpc config (frpc.toml / frpc.ini) not found." -ForegroundColor Red
        return
    }
    Write-Host "[bom-tunnel] using frp ..." -ForegroundColor Cyan
    $tunnelProc = Start-FrpTunnel -FrpcExe $frpcExe -ConfigPath $frpcConfigResolved
    Start-Sleep -Seconds 1
    if ($tunnelProc.HasExited) {
        Write-Host "[bom-tunnel] frpc exited immediately. err: $errFile" -ForegroundColor Red
        return
    }
    $backend = "frp"
    $urlSource = $logFile
    $url = Get-FrpPublicUrl -ExplicitUrl $frpPublicUrl -ConfigPath $frpcConfigResolved
    if (-not $url) {
        Write-Host "[bom-tunnel] frpPublicUrl missing and cannot parse customDomains/custom_domain from frpc config." -ForegroundColor Red
        return
    }
    $cpolarUrlGetter = $null
}
elseif ($preferredBackend -eq "frp") {
    Write-Host "[bom-tunnel] frp requested but frpc.exe not found. Download frpc and place it in PATH or next to this script." -ForegroundColor Red
    return
}

# ---------------------------------------------------------------------------
# cpolar backend
# ---------------------------------------------------------------------------
$cpolarExe = Resolve-CpolarExecutable -ExplicitPath (Get-ConfigString -Config $cfg -Name "cpolarExePath")
$cpolarRegion = Get-ConfigString -Config $cfg -Name "cpolarRegion" -Default "cn"
$cpolarSubdomain = Get-ConfigString -Config $cfg -Name "cpolarSubdomain"
$useCpolar = ($preferredBackend -eq "cpolar")

if ($useCpolar -and $cpolarExe) {
    Write-Host "[bom-tunnel] using cpolar (region=$cpolarRegion) ..." -ForegroundColor Cyan
    $tunnelProc = Start-CpolarTunnel `
        -CpolarExe $cpolarExe `
        -Region $cpolarRegion `
        -Subdomain $cpolarSubdomain `
        -LogFile $logFile `
        -Port $targetPort
    $backend = "cpolar"
    $urlSource = $null
    $cpolarUrlGetter = { Get-CpolarTunnelUrl -TimeoutSec 45 }
}
elseif ($preferredBackend -eq "cpolar") {
    Write-Host "[bom-tunnel] cpolar requested but cpolar.exe not found. Download from https://www.cpolar.com/download and place it in PATH or next to this script." -ForegroundColor Red
    return
}

# ---------------------------------------------------------------------------
# ngrok backend
# ---------------------------------------------------------------------------
if (-not $tunnelProc) {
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
if (-not $tunnelProc) {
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
Write-Host "[bom-tunnel] tunnel PID=$($tunnelProc.Id), backend=$backend, URL source: $urlSource" -ForegroundColor DarkGray

# ---------------------------------------------------------------------------
# 4. Grab public URL from log / cpolar web UI
# ---------------------------------------------------------------------------
# frp / mefrp Next 核心可能已从配置得到固定公网 URL，勿无 $null 覆盖
if (-not $url) {
$deadline = (Get-Date).AddSeconds(60)
while ((Get-Date) -lt $deadline -and -not $url) {
    Start-Sleep -Seconds 1

    # cpolar 通过本地 4040 的 web UI 取 URL
    if ($mefrpUrlGetter) {
        $url = & $mefrpUrlGetter
        if ($url) { break }
    }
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

    # --kick 场景：若仍报「隧道当前在线」，再 kick 一次并重启 mefrpc
    if (
        $kickRequested -and
        -not $mefrpKickRetried -and
        $backend -eq "mefrp" -and
        $mefrpExe -and
        (Test-MefrpOnlineLockError -LogFile $logFile)
    ) {
        $mefrpKickRetried = $true
        Write-Host "[bom-tunnel] detected online-lock in log, kick + restart mefrpc ..." -ForegroundColor Yellow
        try { Stop-Process -Id $tunnelProc.Id -Force -ErrorAction SilentlyContinue } catch {}
        Get-Process -Name "mefrpc" -ErrorAction SilentlyContinue | ForEach-Object {
            try { Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue } catch {}
        }
        $kickResult = Invoke-MefrpKick -ApiToken $mefrpApiToken -TunnelId $mefrpTunnelId
        if ($kickResult.ok) {
            Write-Host "[bom-tunnel] kick OK: $($kickResult.message)" -ForegroundColor Green
        } else {
            Write-Host "[bom-tunnel] kick result: $($kickResult.message)" -ForegroundColor Yellow
        }
        Start-Sleep -Seconds 2
        if (Test-Path -LiteralPath $logFile) { Remove-Item -LiteralPath $logFile -Force -ErrorAction SilentlyContinue }
        if (Test-Path -LiteralPath $errFile) { Remove-Item -LiteralPath $errFile -Force -ErrorAction SilentlyContinue }
        $tunnelProc = Start-MefrpTunnel -MefrpExe $mefrpExe -Token $mefrpToken -TunnelId $mefrpTunnelId -ConfigPath $mefrpConfigPath -LogFile $logFile -ErrFile $errFile
        Start-Sleep -Seconds 1
        $deadline = (Get-Date).AddSeconds(60)
        continue
    }

    if ($tunnelProc.HasExited) {
        Write-Host "[bom-tunnel] tunnel exited unexpectedly. log: $logFile / err: $errFile / app: $cfAppLog" -ForegroundColor Red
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

$payload = Build-GistFullPayload -Url $url -Backend $backend -DeviceId $deviceId

try {
    $null = Sync-Gist -GistId $gistId -Headers $apiHeaders -Payload $payload
} catch {
    Write-Host "[bom-tunnel] Gist sync failed: $($_.Exception.Message)" -ForegroundColor Red
    return
}

Write-Host "[bom-tunnel] Gist sync OK." -ForegroundColor Green
Write-Host ""
Write-Host "============================================================" -ForegroundColor Green
Write-Host "  Assembly BOM public entry ($backend)" -ForegroundColor Green
Write-Host "------------------------------------------------------------" -ForegroundColor Green
Write-Host "  Direct (current session):" -ForegroundColor DarkGray
Write-Host "    $url/assembly-bom" -ForegroundColor White
Write-Host "  Via rjbbom.ifree.page redirect (after PHP uploaded):" -ForegroundColor DarkGray
Write-Host "    https://rjbbom.ifree.page/" -ForegroundColor White
Write-Host "============================================================" -ForegroundColor Green
