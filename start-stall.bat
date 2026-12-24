@echo off
title Kids Stall Billing Software
cd /d "%~dp0"
echo Starting Kids Stall Billing Software...
start "" "http://127.0.0.1:3456"
node server.js
pause
