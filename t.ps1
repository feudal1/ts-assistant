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

function Resolve-PtoolsPythonExe {
    param([string]$MyPythonDir)
    $venvPy = Join-Path -Path $MyPythonDir -ChildPath ".venv\Scripts\python.exe"
    if (Test-Path -LiteralPath $venvPy) {
        return $venvPy
    }
    $py = Get-Command python -ErrorAction SilentlyContinue
    if ($py) {
        return $py.Source
    }
    return $null
}

function Start-PtoolsCommandBridgeIfNeeded {
    $port = 8790
    if (Test-TcpPortListening -Port $port) {
        Write-Host "ptools 命令桥已在 127.0.0.1:$port 监听，跳过启动。" -ForegroundColor DarkGray
        return
    }

    $myPython = Join-Path -Path (Split-Path -Parent $PSScriptRoot) -ChildPath "my_python"
    if (-not (Test-Path -LiteralPath $myPython)) {
        Write-Host "未找到 my_python，跳过 ptools 命令桥。" -ForegroundColor Yellow
        return
    }

    $pythonExe = Resolve-PtoolsPythonExe -MyPythonDir $myPython
    if (-not $pythonExe) {
        Write-Host "未找到 Python。请在 my_python 运行 .\setup_venv.ps1 创建 .venv。" -ForegroundColor Yellow
        return
    }

    try {
        npx --yes kill-port $port 2>$null | Out-Null
    } catch {}

    $venvHint = if ($pythonExe -like "*\.venv\Scripts\python.exe") { " (.venv)" } else { " (系统 python)" }
    Write-Host "后台启动 ptools 命令桥$venvHint → http://127.0.0.1:$port/ …" -ForegroundColor DarkGray
    Start-Process `
        -FilePath $pythonExe `
        -ArgumentList @("-m", "ptools.command_bridge_server") `
        -WorkingDirectory $myPython `
        -WindowStyle Minimized `
        | Out-Null
}

Write-Host @"
一体化启动（同一终端）：
  • LLM 代理 chat-proxy → http://127.0.0.1:<PORT>/api/chat（PORT 见 .env.local，默认 8787）
  • ptools 命令桥（后台）→ http://127.0.0.1:8790/（供「Python 命令」页；与 Vite 并行，不阻塞桌面窗）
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

Start-PtoolsCommandBridgeIfNeeded

$swPluginPort = 8789
if (Test-TcpPortListening -Port $swPluginPort) {
    Write-Host "SolidWorks 插件 HTTP 已在 127.0.0.1:$swPluginPort 监听。" -ForegroundColor DarkGray
} else {
    Write-Host "SolidWorks 插件 HTTP 127.0.0.1:$swPluginPort 未监听：请启动 SolidWorks 并加载插件；打开「插件日志」页后轮询时会提示断开/恢复。" -ForegroundColor Yellow
}

if (-not (Test-CaxaBridgePort)) {
    Write-Host "CAXA 命令桥 127.0.0.1:8791 未监听：请启动 CAXA 并 CRXLOAD 最新 mycaxa.crx，在 CAXA 命令行执行 BridgeStatus。" -ForegroundColor Yellow
}

npm run dev:all
