@echo off
rem Orkestratorun arac kutusu, Windows (cmd/PowerShell) icin. Git Bash ve Claude Code bin/kitap kullanir.
setlocal
for %%I in ("%~dp0..") do set "KITAP_STUDIO=%%~fI"
if "%OYUN_REPO%"=="" for %%I in ("%~dp0..\..") do set "OYUN_REPO=%%~fI"
"%OYUN_REPO%\node_modules\.bin\tsx.cmd" "%OYUN_REPO%\packages\kitap\src\cli.ts" %*
