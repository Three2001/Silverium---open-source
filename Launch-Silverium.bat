@echo off
setlocal
cd /d "%~dp0"

if exist "release\win-unpacked\Silverium.exe" (
  echo [Silverium] Launching Silverium.exe...
  start "" "%~dp0release\win-unpacked\Silverium.exe"
  exit /b 0
)

if not exist "node_modules" (
  echo [Silverium] Installing dependencies...
  call npm install
  if errorlevel 1 (
    echo [Silverium] npm install failed.
    pause
    exit /b 1
  )
)

if exist "dist-electron\main.cjs" if exist "dist\index.html" (
  echo [Silverium] Launching Silverium...
  npx electron dist-electron/main.cjs
  exit /b %errorlevel%
)

echo [Silverium] Building and launching Silverium...
call npm start
if errorlevel 1 (
  echo [Silverium] Launch failed.
  pause
  exit /b 1
)
