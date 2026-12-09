@echo off
if not exist "%LOCALAPPDATA%\OwnerTrackerEmployeeTest\runtime\credentials.json" (
 echo Run Start-OwnerTracker.cmd first.
 pause
 exit /b 1
)
notepad.exe "%LOCALAPPDATA%\OwnerTrackerEmployeeTest\runtime\credentials.json"
