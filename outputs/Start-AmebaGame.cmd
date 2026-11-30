@echo off
setlocal
cd /d "%~dp0.." || exit /b 1
set "AMEBA_NODE=node.exe"
if exist "%ProgramFiles%\nodejs\node.exe" set "AMEBA_NODE=%ProgramFiles%\nodejs\node.exe"
"%AMEBA_NODE%" --experimental-strip-types scripts/start-local.mjs %*
if errorlevel 1 (
  echo The game server did not start. Keep the error above for troubleshooting.
  pause
)
