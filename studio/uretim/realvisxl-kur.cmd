@echo off
rem RealVisXL V5.0 (fotogercekci SDXL) modelini indirir; karakter LoRA'lari bununla egitilir. Cift tiklayin.
chcp 65001 >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0realvisxl-kur.ps1" %*
echo.
if "%1"=="" pause
