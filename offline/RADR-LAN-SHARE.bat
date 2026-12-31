@echo off
rem RADR local server - share on the internal network. Run as administrator (right click).
cd /d "%~dp0"
net session >nul 2>&1
if errorlevel 1 (
  echo.
  echo  [!] Right-click this file and choose "Run as administrator".
  echo.
  pause
  exit /b 1
)
set PORT=8080
netsh http add urlacl url=http://+:%PORT%/ sddl=D:(A;;GX;;;WD) >nul 2>&1
netsh advfirewall firewall delete rule name="RADR %PORT%" >nul 2>&1
netsh advfirewall firewall add rule name="RADR %PORT%" dir=in action=allow protocol=TCP localport=%PORT% profile=any >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0server.ps1" -Lan -Port %PORT% %*
pause
