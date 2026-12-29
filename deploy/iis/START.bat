@echo off
setlocal
pushd "%~dp0" || exit /b 1

where node >nul 2>nul
if errorlevel 1 (
    echo Node.js must be installed and available in PATH.
    popd
    pause
    exit /b 1
)

for /f "delims=" %%I in ('node -p "require('./package.json').name.toUpperCase()"') do set "coreAppName=%%I"
if not defined coreAppName (
    popd
    exit /b 1
)
title %coreAppName% - Production Server
echo Starting %coreAppName%. Open /core on the Node URL shown below for admin sign-in.
node server.js
set "exitCode=%errorlevel%"
popd

if not "%exitCode%"=="0" (
    echo %coreAppName% exited with code %exitCode%. Review the error above.
    pause
)
exit /b %exitCode%
