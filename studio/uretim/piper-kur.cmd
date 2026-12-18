@echo off
rem Piper (ucretsiz Turkce ses) kurulumu. Cift tiklayin; yonetici izni gerekmez.
chcp 65001 >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0piper-kur.ps1"
if errorlevel 1 (
  echo.
  echo Kurulum hata verdi. Yukaridaki mesaji okuyun.
)
echo.
pause
