@echo off
setlocal
title Silverium — Silver Palace Mod Hub (by 3)
cd /d "%~dp0"

REM If running from the source repo (package.json exists), always build & run fresh source!
if exist "package.json" (
  where node >nul 2>nul
  if errorlevel 1 (
    echo [Silverium] Node.js 18+ is not installed or not in PATH.
    echo Download Node.js LTS from https://nodejs.org/ and re-run Launch-Silverium.bat.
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

  echo [Silverium] Building latest v1.2.0 TypeScript ^& Renderer bundle...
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

  echo [Silverium] Launching Silverium...
  start "" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0."
  exit /b 0
)

REM End-user fallback if distributed alongside win-unpacked without source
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