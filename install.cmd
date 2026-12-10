@echo off
setlocal
cd /d "%~dp0"
title Vivaldi AI Panel installer

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 20+ is required. Install Node.js, then run this again.
  pause
  exit /b 1
)

echo Starting the local bridge...
start "Vivaldi AI Panel Bridge" /min cmd /c "node bridge\server.js"

echo Allowing the bridge through Windows Firewall for mobile MCP access...
netsh advfirewall firewall show rule name="Vivaldi AI Panel Bridge" >nul 2>nul
if errorlevel 1 (
  netsh advfirewall firewall add rule name="Vivaldi AI Panel Bridge" dir=in action=allow protocol=TCP localport=47832 >nul 2>nul
  if errorlevel 1 (
    echo   Skipped - run this file as Administrator once to open port 47832 for phone access.
  ) else (
    echo   Port 47832 opened for LAN devices.
  )
) else (
  echo   Firewall rule already present.
)

echo Copying the stable Web Panel URL to your clipboard...
echo chrome-extension://cimoohehieeoabocnihoplboagcejpnj/panel.html|clip

set "VIVALDI=%LOCALAPPDATA%\Vivaldi\Application\vivaldi.exe"
if exist "%VIVALDI%" (
  start "" "%VIVALDI%" vivaldi://extensions
) else (
  start "" "vivaldi://extensions"
)

echo.
echo In the Vivaldi extensions page:
echo   1. Enable Developer mode at the top-right.
echo   2. Click Load unpacked.
echo   3. Select this folder: %CD%
echo   4. If the panel was already loaded, click Reload instead.
echo   5. Press F4 in Vivaldi.
echo.
echo If no AI Panel icon appears, click + / Add Web Panel and paste the URL
echo already copied to your clipboard:
echo   chrome-extension://cimoohehieeoabocnihoplboagcejpnj/panel.html
echo.
pause
