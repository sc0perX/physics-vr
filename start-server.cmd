@echo off
title Физика VR - локальный сервер
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-server.ps1" %*
echo.
echo Сервер остановлен.
pause
