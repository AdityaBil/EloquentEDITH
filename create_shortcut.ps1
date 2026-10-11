# create_shortcut.ps1
# ========================================================
# Generates a Desktop shortcut for the C2 Writing Assistant
# ========================================================

$ProjectRoot = $PSScriptRoot
$TargetBat = Join-Path $ProjectRoot "start.bat"

$Desktops = @(
    [Environment]::GetFolderPath("Desktop"),
    "C:\Users\adity\Desktop"
) | Select-Object -Unique

$WshShell = New-Object -ComObject WScript.Shell

foreach ($desk in $Desktops) {
    if (Test-Path $desk) {
        $ShortcutPath = Join-Path $desk "C2 Writing Assistant.lnk"
        $Shortcut = $WshShell.CreateShortcut($ShortcutPath)
        $Shortcut.TargetPath = $TargetBat
        $Shortcut.WorkingDirectory = $ProjectRoot
        $Shortcut.IconLocation = "$env:SystemRoot\System32\shell32.dll,264"
        $Shortcut.Description = "Launch C2 English Writing Assistant"
        $Shortcut.Save()
        Write-Host "Created shortcut: $ShortcutPath" -ForegroundColor Green
    }
}
