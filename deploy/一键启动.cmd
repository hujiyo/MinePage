@echo off
rem MinePage one-click start (Windows).
rem Double-click this file. It just calls deploy.ps1 in this folder.
chcp 65001 >nul
setlocal
cd /d "%~dp0.."
echo.
echo   MinePage - one-click start
echo   (Docker Desktop must be running. First run may take a few minutes.)
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0deploy.ps1"
echo.
pause
