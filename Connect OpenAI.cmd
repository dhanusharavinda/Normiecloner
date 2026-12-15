@echo off
setlocal
cd /d "%~dp0"
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -STA -File "%~dp0Connect-OpenAI.ps1"
if errorlevel 1 exit /b 1
echo OpenAI connected for this Windows account. Refresh Portfolio Studio.
timeout /t 4 >nul
