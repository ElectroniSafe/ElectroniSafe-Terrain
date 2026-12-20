@rem SPDX-License-Identifier: AGPL-3.0-only
@echo off
setlocal
pushd "%~dp0"
title ElectroniSafe Terrain - installation
node -e "require('pdfkit'); require('nodemailer'); new (require('better-sqlite3-multiple-ciphers'))(':memory:').close()" >nul 2>nul
if not errorlevel 1 goto ready
echo Installation locale des modules Terrain via npm...
rem npm renomme la fenetre en "npm ci" : scripts\titre-fenetre.js garde le titre de l installation.
set "TERRAIN_TITRE_FENETRE=ElectroniSafe Terrain - installation"
set "NODE_OPTIONS=--require ./scripts/titre-fenetre.js %NODE_OPTIONS%"
call npm ci --omit=dev --include=optional --ignore-scripts --no-fund --no-audit
if errorlevel 1 goto failed
node -e "require('pdfkit'); require('nodemailer'); new (require('better-sqlite3-multiple-ciphers'))(':memory:').close()"
if errorlevel 1 goto failed
:ready
popd
exit /b 0
:failed
echo Installation incomplete. Verifiez Node.js 24 ou plus recent et la connexion internet.
popd
exit /b 1
