# Registers the logon Scheduled Task that replaced the old shell:startup
# shortcut ('工作项目助手-开机启动.lnk'): Explorer throttles Startup-folder
# items, which delayed boot autostart by ~3 minutes on busy logons.
# Idempotent (re-register overwrites). Optional -Test fires the task once
# right away to verify the chain (opens the app in the browser).
# File must stay UTF-8 with BOM (Chinese task name, Windows PowerShell 5.1).
param([switch]$Test)
$ErrorActionPreference = 'Stop'

$taskName = '工作项目助手-开机启动'
$user = "$env:USERDOMAIN\$env:USERNAME"
$ps1 = Join-Path $PSScriptRoot 'start-on-boot.ps1'

$action = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" `
  -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$ps1`""
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew

Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
Write-Output "registered '$taskName' (at logon, user $user)"

if ($Test) {
  Start-ScheduledTask -TaskName $taskName
  Write-Output "test run dispatched; check boot-status.log and the opened browser"
}
