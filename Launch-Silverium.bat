@echo off
setlocal
title Silverium — Silver Palace Mod Hub (by 3)
cd /d "%~dp0"

REM Request Administrator once at launch so ~mods, Win64, Overlay & F10 work with 0 popups
net session >nul 2>&1
if %errorlevel% neq 0 (
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -WorkingDirectory '%~dp0' -Verb RunAs"
  exit /b 0
)

if exist "package.json" (
  where node >nul 2>nul
  if errorlevel 1 (
    echo [Silverium] Node.js 18+ is not installed or not in PATH.
    pause
    exit /b 1
  )

  if not exist "node_modules\electron\dist\electron.exe" (
    echo [Silverium] Installing dependencies...
    call npm install
    if errorlevel 1 (
      echo [Silverium] npm install failed.
      pause
      exit /b 1
    )
  )

  echo [Silverium] Building latest v1.2.0 TypeScript, Pak Runtime ^& Renderer bundle...
  call npm run typecheck
  if errorlevel 1 (
    echo [Silverium] TypeScript check reported errors! Fix the errors above before launching.
    pause
    exit /b 1
  )

  call npm run build
  if errorlevel 1 (
    echo [Silverium] Build failed.
    pause
    exit /b 1
  )

  echo [Silverium] Launching Silverium ^(Administrator^)...
  start "" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0."
  exit /b 0
)

if exist "Silverium.exe" (
  start "" "%~dp0Silverium.exe"
  exit /b 0
)
if exist "release\win-unpacked\Silverium.exe" (
  start "" "%~dp0release\win-unpacked\Silverium.exe"
  exit /b 0
)

echo [Silverium] Could not find package.json or Silverium.exe.
pause
exit /b 1