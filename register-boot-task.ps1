# Registers the logon Scheduled Tasks for the boot chain.
# Idempotent (re-register overwrites). Optional -Test fires the boot task once.
# All actions run under `conhost.exe --headless`: with Windows Terminal set as
# the default console host, `-WindowStyle Hidden` is ignored and every service
# pops a visible terminal window/tab (seen 2026-11-11: watchdog + chat-proxy +
# vite = 3 terminals at logon). conhost --headless keeps the process inside the
# interactive user session (TaskbarHost GUI launch and ffmpeg gdigrab desktop
# screenshots keep working) while allocating no visible window at all.
# File must stay UTF-8 with BOM (Chinese task names, Windows PowerShell 5.1).
param([switch]$Test)
$ErrorActionPreference = 'Stop'

$user = "$env:USERDOMAIN\$env:USERNAME"
$conhost = "$env:SystemRoot\System32\conhost.exe"
$psExe = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
$ps1 = Join-Path $PSScriptRoot 'start-on-boot.ps1'
$keep = Join-Path $PSScriptRoot 'keep-chat-proxy.ps1'
$runProxy = Join-Path $PSScriptRoot 'run-chat-proxy.cmd'
$runVite = Join-Path $PSScriptRoot 'run-vite.cmd'

$trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew

function Register-BootTask([string]$Name, [string]$Arguments, [bool]$AtLogOn) {
  $action = New-ScheduledTaskAction -Execute $conhost -Argument $Arguments
  if ($AtLogOn) {
    Register-ScheduledTask -TaskName $Name -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
  } else {
    # No trigger: on-demand task, started via `schtasks /Run` by the watchdog.
    Register-ScheduledTask -TaskName $Name -Action $action -Settings $settings -Force | Out-Null
  }
  Write-Output "registered '$Name'"
}

# Boot orchestrator: pulls up the services then TaskbarHost.
Register-BootTask '工作项目助手-开机启动' `
  "--headless `"$psExe`" -NoProfile -ExecutionPolicy Bypass -File `"$ps1`"" $true

# Watchdog: loops every 8s, re-runs the two service tasks when a port dies, and restarts the DSH web gateway (3080) if it is gone.
Register-BootTask '工作项目助手-chat-proxy巡检' `
  "--headless `"$psExe`" -NoProfile -ExecutionPolicy Bypass -File `"$keep`" -Loop" $true

# The two long-running services (plain node, no --watch at boot).
Register-BootTask '工作项目助手-chat-proxy' `
  "--headless C:\Windows\System32\cmd.exe /c `"$runProxy`"" $false
Register-BootTask '工作项目助手-vite' `
  "--headless C:\Windows\System32\cmd.exe /c `"$runVite`"" $false

if ($Test) {
  Start-ScheduledTask -TaskName '工作项目助手-开机启动'
  Write-Output 'test run dispatched; check boot-status.log'
}
