@rem SPDX-License-Identifier: AGPL-3.0-only
@echo off
setlocal
cd /d "%~dp0"
title ElectroniSafe Terrain - Demo
where node >nul 2>nul
if errorlevel 1 (
 echo Installez Node.js 22.17 ou plus recent depuis https://nodejs.org puis relancez.
 pause
 exit /b 1
)
call "%~dp0Installer.cmd"
if errorlevel 1 (
 pause
 exit /b 1
)
set "TERRAIN_DATA_DIR=%~dp0data"
set "HOST=127.0.0.1"
set "PORT=4318"
set "PUBLIC_ORIGIN="
echo ElectroniSafe Terrain - demonstration, uniquement des donnees fictives
echo Pour arreter le service, utilisez Ctrl+C.
node server.js --demo --open
if errorlevel 1 (
 echo Si le service est deja lance, ouvrez http://127.0.0.1:4318/
 pause
)
