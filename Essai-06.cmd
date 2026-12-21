@echo off
REM SPDX-License-Identifier: AGPL-3.0-only
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -Command "$runtime = Get-Command node.exe -All | Where-Object { [int]$_.Version.Major -ge 24 } | Select-Object -First 1; if ($null -eq $runtime) { Write-Host 'Node.js 24 requis.'; exit 1 }; & $runtime.Source scripts/essai.js --open; exit $LASTEXITCODE"
if errorlevel 1 pause
endlocal
