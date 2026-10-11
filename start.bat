@echo off
setlocal enabledelayedexpansion
title C2 English Writing Assistant

echo =======================================================
echo         C2 English Writing Assistant Launcher
echo =======================================================
echo.

cd /d "%~dp0"

:: 1. Check if virtual environment exists
if not exist ".venv\Scripts\python.exe" (
    echo [INFO] Creating virtual environment...
    python -m venv .venv
    if errorlevel 1 (
        echo [ERROR] Failed to create virtual environment. Ensure Python is installed.
        pause
        exit /b 1
    )
    echo [INFO] Installing dependencies...
    ".venv\Scripts\python.exe" -m pip install -r requirements.txt --quiet
)

:: 2. Check if .env exists
if not exist ".env" (
    if exist ".env.example" (
        echo [INFO] Creating .env from .env.example...
        copy .env.example .env >nul
    )
)

:: 3. Clear any lingering process on port 8501
echo [INFO] Checking port 8501...
powershell -NoProfile -Command "try { Get-NetTCPConnection -LocalPort 8501 -State Listen -ErrorAction Stop | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force } } catch { }; exit 0" >nul 2>&1

:: 4. Schedule browser to open once the server spins up (in 2 seconds)
echo [INFO] Opening http://localhost:8501 in your browser...
start "" /b cmd /c "timeout /t 2 /nobreak >nul & start http://localhost:8501"

:: 5. Start the Streamlit application
echo.
echo Application is running! Keep this window open while using the app.
echo Close this window or press Ctrl+C to stop.
echo.

".venv\Scripts\python.exe" -m streamlit run app.py --server.port 8501

if errorlevel 1 (
    echo.
    echo [ERROR] Streamlit server stopped unexpectedly.
    pause
)
