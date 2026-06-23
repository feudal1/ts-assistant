Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

# Startup entry: Startup shortcut -> boot-start.ps1 -> t.ps1 (same as manual t.ps1)
try {
    chcp 65001 | Out-Null
    [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
    $OutputEncoding = [Console]::OutputEncoding
} catch {}

Set-Location -LiteralPath $PSScriptRoot

$t = Join-Path -Path $PSScriptRoot -ChildPath "t.ps1"
if (-not (Test-Path -LiteralPath $t)) {
    Write-Error "t.ps1 not found next to boot-start.ps1."
    exit 1
}

& $t
