# Registers the LAN-IP-to-entry sync watcher as a hidden logon task.
# Idempotent. Optional -Test starts it once after registration.
param([switch]$Test)
$ErrorActionPreference = 'Stop'

$taskName = 'ts-assistant-lan-gist-watch'
$user = "$env:USERDOMAIN\$env:USERNAME"
$conhost = "$env:SystemRoot\System32\conhost.exe"
$cmd = Join-Path $PSScriptRoot 'run-lan-gist-watch.cmd'

$trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew
$action = New-ScheduledTaskAction -Execute $conhost -Argument "--headless C:\Windows\System32\cmd.exe /c `"$cmd`""

Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
Write-Output "registered '$taskName'"

if ($Test) {
  Start-ScheduledTask -TaskName $taskName
  Write-Output 'test run dispatched'
}
