@echo off
rem LTX 2.5 ve FLUX.2 klein 9B modellerini indirir (24 GB ekran karti, ~58 GB). Cift tiklayin.
rem Once Hugging Face'te iki lisansi onaylayin; ayrinti ltx-kur.ps1'in basinda.
chcp 65001 >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0ltx-kur.ps1" %*
echo.
pause
