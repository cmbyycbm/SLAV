@echo off
start "" http://localhost:8790/
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0server.ps1"
