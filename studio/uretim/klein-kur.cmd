@echo off
rem FLUX.2 klein 4B modellerini indirir (karakter tutarliligi). Cift tiklayin.
chcp 65001 >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0klein-kur.ps1" %*
echo.
pause
