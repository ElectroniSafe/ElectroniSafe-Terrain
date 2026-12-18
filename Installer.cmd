@rem SPDX-License-Identifier: AGPL-3.0-only
@echo off
setlocal
pushd "%~dp0"
node -e "require('pdfkit'); require('nodemailer'); new (require('better-sqlite3-multiple-ciphers'))(':memory:').close()" >nul 2>nul
if errorlevel 1 (
 echo Installation locale des modules Terrain via npm...
 call npm ci --include=optional --ignore-scripts --no-fund --no-audit
 if errorlevel 1 goto failed
 node -e "require('pdfkit'); require('nodemailer'); new (require('better-sqlite3-multiple-ciphers'))(':memory:').close()"
 if errorlevel 1 goto failed
)
popd
exit /b 0
:failed
echo Installation incomplete. Verifiez Node.js 24 et la connexion internet.
popd
exit /b 1
