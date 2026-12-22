!macro customHeader
  RequestExecutionLevel admin
!macroend

!macro customCheckAppRunning
  DetailPrint "Closing running Silverium processes..."
  nsExec::ExecToLog '"$SYSDIR\taskkill.exe" /IM "${APP_EXECUTABLE_FILENAME}" /T'
  Sleep 700
  nsExec::ExecToLog '"$SYSDIR\taskkill.exe" /F /IM "${APP_EXECUTABLE_FILENAME}" /T'
  Sleep 400
!macroend

!macro customUnInstall
  ${ifNot} ${isUpdated}
    SetShellVarContext current
    StrCpy $R9 "$APPDATA\Silverium"
    ${if} $installMode == "all"
      SetShellVarContext all
    ${endif}

    nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -Command "$$ErrorActionPreference = ''SilentlyContinue''; $$appDir = ''$R9''; $$cfgPath = Join-Path $$appDir ''config.json''; $$gameRunning = Get-Process -Name ''SilverPalaceClient-Win64-Shipping'' -ErrorAction SilentlyContinue; if ((-not $$gameRunning) -and (Test-Path -LiteralPath $$cfgPath)) { $$cfg = Get-Content -LiteralPath $$cfgPath -Raw | ConvertFrom-Json; $$w64 = $$cfg.win64PluginsPath; if ($$w64 -and (Test-Path -LiteralPath $$w64)) { foreach ($$f in @(''winmm.dll'',''SilveriumRuntime.asi'',''SilveriumPatterns.json'',''SilveriumRuntime.json'',''SilveriumRuntime.log'',''OptiScaler.asi'',''OptiScaler.ini'',''OptiScaler.log'',''ReShade64.dll'',''ReShade64.asi'',''ReShade.ini'',''ReShade.log'')) { Remove-Item -LiteralPath (Join-Path $$w64 $$f) -Force -ErrorAction SilentlyContinue }; Remove-Item -LiteralPath (Join-Path $$w64 ''.silverium-runtime'') -Recurse -Force -ErrorAction SilentlyContinue; Remove-Item -LiteralPath (Join-Path $$w64 ''SilveriumMods'') -Recurse -Force -ErrorAction SilentlyContinue }; $$xxmi = $$cfg.xxmiModsPath; if ($$xxmi -and (Test-Path -LiteralPath $$xxmi)) { Get-ChildItem -LiteralPath $$xxmi -Recurse -Directory -Force -ErrorAction SilentlyContinue | Where-Object { $$_.Attributes -band [IO.FileAttributes]::ReparsePoint } | ForEach-Object { cmd /c rmdir \"$$(_.FullName)\" 2>$$null } } }; Remove-Item -LiteralPath (Join-Path $$appDir ''Temp'') -Recurse -Force -ErrorAction SilentlyContinue; Remove-Item -LiteralPath (Join-Path $$appDir ''Runtime'') -Recurse -Force -ErrorAction SilentlyContinue"'

    ${IfNot} ${Silent}
      IfFileExists "$R9\*.*" 0 +3
      MessageBox MB_YESNO|MB_ICONQUESTION "Do you also want to delete your saved mods, backups, and settings in $R9?" /SD IDNO IDNO +2
      RMDir /r "$R9"
    ${EndIf}
  ${endif}
!macroend
