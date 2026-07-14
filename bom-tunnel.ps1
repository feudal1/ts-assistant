Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

# ============================================================================
# Assembly BOM standalone page - public tunnel script
# ----------------------------------------------------------------------------
# Starts a Cloudflare quick tunnel (cloudflared) exposing local vite (5173)
# to the public internet, then syncs the assigned *.trycloudflare.com URL
# to a GitHub Gist. The PHP redirect page on InfinityFree (index.php) reads
# this Gist and 302s to the latest URL, so rjbbom.ifree.page auto-follows
# whatever trycloudflare assigns.
#
# Falls back to localhost.run ssh tunnel if cloudflared is missing/fails
# (localhost.run is on Cloudflare too, so usually works; but lhr.life
# subdomain may not resolve in some networks).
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

$configPath = Join-Path -Path $PSScriptRoot -ChildPath "bom-tunnel.config.json"
if (-not (Test-Path -LiteralPath $configPath)) {
    Write-Host "[bom-tunnel] config not found: $configPath, skip." -ForegroundColor Yellow
    Write-Host "          Copy bom-tunnel.config.example.json to bom-tunnel.config.json and fill in values." -ForegroundColor Yellow
    return
}

$cfg = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json
if (-not $cfg.gistId -or -not $cfg.githubToken) {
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
foreach ($procName in @("cloudflared", "ssh")) {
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
Write-Host "[bom-tunnel] tunnel PID=$($tunnelProc.Id), backend=$backend, URL source: $urlSource" -ForegroundColor DarkGray

# ---------------------------------------------------------------------------
# 4. Grab public URL from log
# ---------------------------------------------------------------------------
$url = $null
$deadline = (Get-Date).AddSeconds(60)
while ((Get-Date) -lt $deadline -and -not $url) {
    Start-Sleep -Seconds 1
    # 主源: urlSource (cloudflared 是 --logfile, ssh 是 stdout)
    # 备选: 也扫一下 stdout/stderr 兜底
    foreach ($candidate in @($urlSource, $logFile, $errFile)) {
        if (Test-Path -LiteralPath $candidate) {
            $content = Get-Content -LiteralPath $candidate -Raw -ErrorAction SilentlyContinue
            if ($content -match $urlPattern) {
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

$gistId = $cfg.gistId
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
            Authorization  = "Bearer $($cfg.githubToken)"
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
