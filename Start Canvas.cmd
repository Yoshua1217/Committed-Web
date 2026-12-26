@echo off
setlocal
cd /d "%~dp0"
if not exist "node_modules\next\dist\bin\next" (
  echo Open Committed-Web in a terminal and run npm ci with Node 24 first.
  pause
  exit /b 1
)
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts\academics\main.mts live --start
if errorlevel 1 pause
