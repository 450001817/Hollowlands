# Builds Hollowlands.exe with the C# compiler that ships with Windows, installs it to
# %LOCALAPPDATA%\Hollowlands and puts a shortcut on the desktop.
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
node build-icon.mjs
$csc = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
& $csc /nologo /target:winexe /optimize+ /win32icon:hollowlands.ico /out:Hollowlands.exe Launcher.cs
if ($LASTEXITCODE) { throw 'compile failed' }
$dest = Join-Path $env:LOCALAPPDATA 'Hollowlands'
New-Item -ItemType Directory -Force $dest | Out-Null
Copy-Item Hollowlands.exe, hollowlands.ico $dest -Force
$desktop = [Environment]::GetFolderPath('Desktop')
$lnk = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $desktop 'Hollowlands.lnk'))
$lnk.TargetPath = Join-Path $dest 'Hollowlands.exe'
$lnk.WorkingDirectory = $dest
$lnk.IconLocation = (Join-Path $dest 'hollowlands.ico') + ',0'
$lnk.Description = 'Play Hollowlands'
$lnk.Save()
"Installed to $dest; shortcut at $(Join-Path $desktop 'Hollowlands.lnk')"
