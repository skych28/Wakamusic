@echo off
setlocal
pushd "%~dp0app" || exit /b 1
if not exist "runtime\node.exe" (
  echo Extract the entire Wakamusic folder before starting.
  pause
  exit /b 1
)
"runtime\node.exe" server.mjs
if errorlevel 1 pause
popd
