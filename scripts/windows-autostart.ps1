# Starts the GJ House dev server automatically when you log in to Windows,
# hidden in the background. It stops when Windows shuts down.
#
#   Install:    powershell -ExecutionPolicy Bypass -File scripts\windows-autostart.ps1
#   Uninstall:  powershell -ExecutionPolicy Bypass -File scripts\windows-autostart.ps1 -Remove
#
# Log file: %LOCALAPPDATA%\gj-house\dev.log

param([switch]$Remove)

$TaskName = 'GJ House Dev Server'

if ($Remove) {
    Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
    Write-Host "Removed '$TaskName'."
    return
}

$ProjectDir = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$Npm = (Get-Command npm.cmd -ErrorAction SilentlyContinue).Source
if (-not $Npm) { throw 'npm not found. Install Node.js LTS first, then open a new terminal.' }

$LogDir = Join-Path $env:LOCALAPPDATA 'gj-house'
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
$Log = Join-Path $LogDir 'dev.log'

$Cmd = "/c cd /d `"$ProjectDir`" && `"$Npm`" run dev -- --host 127.0.0.1 --strictPort > `"$Log`" 2>&1"
$Action    = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument $Cmd -WorkingDirectory $ProjectDir
$Trigger   = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
# S4U = runs as you, without a visible window.
$Principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType S4U -RunLevel Limited
$Settings  = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) `
    -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable

Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Trigger `
    -Principal $Principal -Settings $Settings -Force | Out-Null
Start-ScheduledTask -TaskName $TaskName

Write-Host "Installed '$TaskName'. It is starting now and will start at every login."
Write-Host "Open http://localhost:5173  (log: $Log)"
