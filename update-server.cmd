@echo off
rem ITC-HOST: double-click (or run) to pull the latest from GitHub and install it on the server.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0bin\update-server.ps1" %*
echo.
pause
