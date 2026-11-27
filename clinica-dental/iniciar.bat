@echo off
chcp 65001 >nul
title Clinica Dental
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Falta instalar Node.js 22 o superior.
  echo Descargalo gratis en https://nodejs.org  ^(version LTS^) y vuelve a abrir este archivo.
  pause & exit /b
)
start "" http://localhost:3000
node --disable-warning=ExperimentalWarning server.js
pause
