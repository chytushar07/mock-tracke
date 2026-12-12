@echo off
rem Turns on Mock Tracker auto-update for this Windows user (no admin needed). Double-click once.
set "D=%~dp0"
schtasks /Create /F /SC MINUTE /MO 5 /TN "MockTracker updater" /TR "conhost.exe --headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File \"%D%update.ps1\"" >nul
if errorlevel 1 (echo Could not create the scheduled task. & pause & exit /b 1)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%D%update.ps1"
echo Mock Tracker auto-update is on: it checks for a new version every 5 minutes.
echo Log: %LOCALAPPDATA%\MockTracker\updater.log
pause
