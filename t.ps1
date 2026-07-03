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

Write-Host @"
一体化启动（同一终端）：
  • LLM 代理 chat-proxy → http://127.0.0.1:<PORT>/api/chat（PORT 见 .env.local，默认 8787）
  • ptools 命令桥 → http://127.0.0.1:8790/（供「Python 命令」页；在页面点「启动 Python 服务」，不随 t.ps1 自动拉起）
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
