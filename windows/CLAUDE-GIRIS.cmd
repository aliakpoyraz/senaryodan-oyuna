@echo off
rem Claude Code'u kurar ve bir kez giris icin acar. Acilan pencerede: tema icin Enter, giris yontemi
rem olarak Claude hesabi, tarayicida "Authorize", klasore guven sorusuna "Yes". Sonra pencere kapatilabilir.
chcp 65001 >nul
for %%I in ("%~dp0..") do set "KOK=%%~fI"
cd /d "%KOK%\studio"
set "PATH=%USERPROFILE%\.local\bin;%PATH%"
where claude >nul 2>nul
if errorlevel 1 (
  echo Claude Code kuruluyor...
  powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://claude.ai/install.ps1 | iex"
)
echo.
echo Claude Code aciliyor. Giris yaptiktan sonra bu pencereyi kapatabilirsiniz.
claude
