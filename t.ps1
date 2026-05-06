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

Write-Host @"
一体化启动（同一终端）：
  • LLM 代理 chat-proxy → http://127.0.0.1:<PORT>/api/chat（PORT 见 .env.local，默认 8787）
  • Vite + Electron 桌面窗（勿单独用浏览器开 localhost，除非 npm run dev:web+sw）
需 .env.local 中 DEEPSEEK_*；若 8787 被占用会先执行 kill-port。
"@ -ForegroundColor Cyan

npm run dev:all
