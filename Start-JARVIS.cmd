@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 22 or newer is required to run from source.
  echo Alternatively, use the portable Windows executable from the GitHub build artifacts.
  pause
  exit /b 1
)
if not exist "node_modules\electron\dist\electron.exe" (
  echo First run: installing the project's locked dependencies from npm.
  call npm ci
  if errorlevel 1 goto :failed
)
call npm run build:speech
if errorlevel 1 goto :failed
call npm run build
if errorlevel 1 goto :failed
call node_modules\.bin\electron.cmd .
if errorlevel 1 goto :failed
exit /b 0
:failed
echo JARVIS could not start. Review the error above.
pause
exit /b 1
