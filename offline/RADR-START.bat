@echo off
rem RADR local server - this PC only (no internet needed)
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0server.ps1" %*
pause
