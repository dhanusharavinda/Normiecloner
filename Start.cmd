@echo off
setlocal
cd /d "%~dp0"
if not exist "work" mkdir "work"
set "TMP=%CD%\work"
set "TEMP=%TMP%"
set "npm_config_cache=%CD%\work\npm-cache"
set "NEXT_TELEMETRY_DISABLED=1"
set "LOCAL_QA_TEST=0"
setlocal
set "OPENAI_API_KEY="
curl.exe -fsS http://127.0.0.1:4177/normie.svg >nul 2>nul
if not errorlevel 1 (
  start "" http://127.0.0.1:4177/
  exit /b 0
)
if not exist "node_modules\pdfjs-dist\build\pdf.min.mjs" (
  call npm.cmd ci --no-audit --no-fund
  if errorlevel 1 goto fail
)
node setup.mjs
if errorlevel 1 goto fail
start "" /min cmd /c "timeout /t 2 >nul & start http://127.0.0.1:4177/"
endlocal
node server.mjs
if errorlevel 1 goto fail
exit /b 0
:fail
echo Could not start Normie. Check the message above and verify that Node.js 22 or newer is installed.
pause
exit /b 1
