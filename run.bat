@echo off
title Cognify Launcher
echo ========================================================
echo               Starting Cognify ...
echo ========================================================
echo.

set "SCRIPT_DIR=%~dp0"
if exist "%SCRIPT_DIR%Causify-main\frontend" (
    set "PROJECT_ROOT=%SCRIPT_DIR%Causify-main"
) else (
    set "PROJECT_ROOT=%SCRIPT_DIR%"
)

set "JRE_DIR=%PROJECT_ROOT%\frontend\resources\jre"
set "BACKEND_JAR=%PROJECT_ROOT%\backend\target\debugsync-backend-1.0.0.jar"
set "FRONTEND_DIR=%PROJECT_ROOT%\frontend"

echo [1/3] Checking Java backend...
netstat -ano | findstr :8080 >nul 2>&1
if %ERRORLEVEL% equ 0 (
    echo     Backend is already running on port 8080.
) else (
    if exist "%BACKEND_JAR%" (
        echo     Launching Spring Boot backend in background...
        start "Cognify Backend" /min "%JRE_DIR%\bin\java.exe" -jar "%BACKEND_JAR%"
        timeout /t 4 /nobreak >nul
    ) else (
        echo     Backend jar not found, will rely on dev launcher.
    )
)

echo [2/3] Opening browser at http://localhost:5173 ...
start http://localhost:5173

echo [3/3] Starting Cognify Desktop App (Vite + Electron)...
cd /d "%FRONTEND_DIR%"
npm run electron:dev
