@echo off
rem Turns off Mock Tracker auto-update for this Windows user.
schtasks /Delete /F /TN "MockTracker updater"
pause
