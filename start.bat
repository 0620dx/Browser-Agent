@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
title Browser Agent Core 1.13.0
where node.exe >nul 2>nul
if errorlevel 1 (
 echo Node.js 20+ required
 pause
 exit /b 1
)
if not defined PORT set "PORT=18816"
set "REPLAY_TEST_ORIGIN=https://admin.yanquezhihong.cn"
set "OPEN_DASHBOARD=1"
echo Dashboard: http://127.0.0.1:%PORT%
node src\server.js
if errorlevel 1 pause
