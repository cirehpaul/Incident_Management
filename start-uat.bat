@echo off
setlocal
cd /d "%~dp0"

REM Set UAT environment variables
REM CORE_STORAGE defaults to .env.local (mariadb or file)
set SMAC_UAT=true
set SMAC_DATA_DIR=%CD%\.uat-runtime\qa-lan-data
set SMAC_SECURE_COOKIES=false
set NEXT_TELEMETRY_DISABLED=1

REM Verify Node.js
where node >nul 2>nul
if %errorlevel% neq 0 (
    echo [ERROR] Node.js is not installed or not in PATH!
    echo Please install Node.js LTS from https://nodejs.org/
    pause
    exit /b 1
)

for /f "delims=" %%I in ('node -p "require('./package.json').name.toUpperCase()"') do set "coreAppName=%%I"
if not defined coreAppName exit /b 1
title %coreAppName% - UAT Server
echo Starting %coreAppName% in UAT Mode
echo.

REM Check if node_modules exists
if not exist "node_modules\" (
    echo [INFO] Installing project dependencies...
    call npm install
)

REM Check if production build exists
if not exist ".next\" (
    echo [INFO] Building production application for UAT...
    call npm run build
)

REM Ensure UAT data directory exists
if not exist ".uat-runtime\qa-lan-data\users\" (
    echo [INFO] Initializing UAT data directory...
    mkdir ".uat-runtime\qa-lan-data\users" 2>nul
)

echo.
echo =====================================================================
echo   UAT DASHBOARD IS READY (OFFICE NETWORK - NO VPN NEEDED)
echo =====================================================================
echo.
powershell -NoProfile -Command "Write-Host 'Available UAT Addresses:'; (Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.InterfaceAlias -notlike '*Loopback*' -and $_.IPAddress -notlike '169.254*' }).IPAddress | ForEach-Object { Write-Host '  --> Guest Dashboard: http://' $_ ':3307/public-dashboard' -ForegroundColor Green; Write-Host '  --> Admin Sign-in:   http://' $_ ':3307/' -ForegroundColor Cyan; Write-Host '' }"
echo Default QA Credentials:
echo   Username: qa-admin
echo   Password: (Use your assigned QA password)
echo.
echo Press Ctrl+C in this window to stop the UAT server.
echo =====================================================================
echo.

npx next start -H 0.0.0.0 -p 3307
pause
