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
#   cpolar        - 国内节点，访问快，无拦截页；免费版可用随机子域名。
#   ngrok         - 国际通用，但免费版会弹警告页，影响图片加载。
#   cloudflared   - Cloudflare quick tunnel ( bundled cloudflared.exe ).
#   localhost.run - ssh reverse tunnel fallback.
#
# Configure the preferred backend in bom-tunnel.config.json, e.g.:
#   { "tunnelBackend": "cpolar", "cpolarRegion": "cn" }
#
# Invoked by t.ps1 after dev:all, or run manually:
#   powershell -ExecutionPolicy Bypass -File bom-tunnel.ps1
# ============================================================================

try {
    chcp 65001 | Out-Null
    [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
    $OutputEncoding = [Console]::OutputEncoding
} catch {}

Set-Location -LiteralPath $PSScriptRoot

function Get-ConfigString {
    param($Config, [string]$Name, [string]$Default = "")
    $prop = $Config.PSObject.Properties[$Name]
    if ($prop) { return [string]$prop.Value }
    return $Default
}

$configPath = Join-Path -Path $PSScriptRoot -ChildPath "bom-tunnel.config.json"
if (-not (Test-Path -LiteralPath $configPath)) {
    Write-Host "[bom-tunnel] config not found: $configPath, skip." -ForegroundColor Yellow
    Write-Host "          Copy bom-tunnel.config.example.json to bom-tunnel.config.json and fill in values." -ForegroundColor Yellow
    return
}

$cfg = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json
if (-not (Get-ConfigString -Config $cfg -Name "gistId") -or -not (Get-ConfigString -Config $cfg -Name "githubToken")) {
    Write-Host "[bom-tunnel] config missing gistId / githubToken, skip." -ForegroundColor Yellow
    return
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
        [string]$ErrFile
    )
    $args = @("http", "5173", "--log-format", "logfmt", "--log", "stdout")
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

function Start-CpolarTunnel {
    param(
        [string]$CpolarExe,
        [string]$Region,
        [string]$Subdomain,
        [string]$LogFile
    )
    $args = @("http", "5173", "-log", $LogFile, "-log-level", "INFO")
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
# 1. Wait for vite (5173)
# ---------------------------------------------------------------------------
Write-Host "[bom-tunnel] Waiting for vite 5173 ..." -ForegroundColor Cyan
$waited = 0
while (-not (Test-TcpPortListening -Port 5173)) {
    Start-Sleep -Seconds 1
    $waited++
    if ($waited -gt 45) {
        Write-Host "[bom-tunnel] vite 5173 not up after 45s, abort." -ForegroundColor Red
        return
    }
}
Write-Host "[bom-tunnel] vite 5173 is up (waited $waited s)." -ForegroundColor Green

# ---------------------------------------------------------------------------
# 2. Kill any stale tunnel processes from previous runs
# ---------------------------------------------------------------------------
foreach ($procName in @("cpolar", "ngrok", "cloudflared", "ssh")) {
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
# cpolar backend
# ---------------------------------------------------------------------------
$cpolarExe = Resolve-CpolarExecutable -ExplicitPath (Get-ConfigString -Config $cfg -Name "cpolarExePath")
$cpolarRegion = Get-ConfigString -Config $cfg -Name "cpolarRegion" -Default "cn"
$cpolarSubdomain = Get-ConfigString -Config $cfg -Name "cpolarSubdomain"
$useCpolar = ($preferredBackend -eq "cpolar" -or ($preferredBackend -eq "" -and $cpolarExe))

if ($useCpolar -and $cpolarExe) {
    Write-Host "[bom-tunnel] using cpolar (region=$cpolarRegion) ..." -ForegroundColor Cyan
    $tunnelProc = Start-CpolarTunnel `
        -CpolarExe $cpolarExe `
        -Region $cpolarRegion `
        -Subdomain $cpolarSubdomain `
        -LogFile $logFile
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
                -ErrFile $errFile
            # ngrok logfmt: url=https://xxxx.ngrok-free.app
            $urlPattern = 'https://[A-Za-z0-9-]+\.[A-Za-z0-9-]+\.ngrok\.io|https://[A-Za-z0-9-]+\.ngrok(-free)?\.app|https://[A-Za-z0-9-]+\.ngrok\.dev'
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
                "tunnel", "--url", "http://localhost:5173",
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
                "-R", "80:localhost:5173",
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
$url = $null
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
    if ($tunnelProc.HasExited) {
        Write-Host "[bom-tunnel] tunnel exited unexpectedly. log: $logFile / err: $errFile / app: $cfAppLog" -ForegroundColor Red
        return
    }
}

if (-not $url) {
    Write-Host "[bom-tunnel] URL not obtained in 60s. log: $logFile / err: $errFile / app: $cfAppLog" -ForegroundColor Red
    return
}

Write-Host "[bom-tunnel] public URL: $url" -ForegroundColor Green

# ---------------------------------------------------------------------------
# 5. Sync URL to GitHub Gist
# ---------------------------------------------------------------------------
Write-Host "[bom-tunnel] syncing URL to Gist ..." -ForegroundColor Cyan

$gistId = Get-ConfigString -Config $cfg -Name "gistId"
$githubToken = Get-ConfigString -Config $cfg -Name "githubToken"
$payload = @{
    files = @{
        "latest.json" = @{
            content = "{`"url`":`"$url`",`"backend`":`"$backend`",`"updatedAt`":`"$([DateTimeOffset]::UtcNow.ToUnixTimeSeconds())`"}"
        }
    }
} | ConvertTo-Json -Depth 6

try {
    $null = Invoke-RestMethod -Method PATCH `
        -Uri "https://api.github.com/gists/$gistId" `
        -Headers @{
            Authorization  = "Bearer $githubToken"
            "User-Agent"   = "bom-tunnel-ps1"
            Accept         = "application/vnd.github+json"
            "X-GitHub-Api-Version" = "2022-11-28"
        } `
        -ContentType "application/json; charset=utf-8" `
        -Body $payload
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
