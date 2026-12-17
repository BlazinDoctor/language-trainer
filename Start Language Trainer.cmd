@echo off
title Language Trainer
cd /d "%~dp0"
set "PYTHONUTF8=1"
py -3 --version >nul 2>&1 && (py -3 engine\server.py & goto done)
python --version >nul 2>&1 && (python engine\server.py & goto done)
echo Python isn't installed, so the Computer tab won't be available.
echo Opening the app on its own.
start "" "dist\language-trainer.html"
:done
if errorlevel 1 pause
