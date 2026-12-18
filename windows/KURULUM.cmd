@echo off
rem Senaryodan Oyuna - Windows kurulumu. Cift tiklayin. Node.js yoksa ya da eskiyse tasinabilir surum
rem indirir, bagimliliklari kurar, oynaticiyi derler ve testleri calistirir. Ayrintilar: windows\kurulum-log.txt
chcp 65001 >nul
for %%I in ("%~dp0..") do set "KOK=%%~fI"
cd /d "%KOK%"
set "LOG=%~dp0kurulum-log.txt"
echo Kurulum basladi %date% %time% > "%LOG%"
set "NODE_SURUM=v24.12.0"
if exist "%KOK%\.node\node.exe" set "PATH=%KOK%\.node;%PATH%"
where node >nul 2>nul
if errorlevel 1 goto :node_indir
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=12)||(a===20&&b>=19)?0:1)"
if not errorlevel 1 goto :node_tamam
:node_indir
echo [1/4] Node.js %NODE_SURUM% indiriliyor...
curl -L --fail -o "%KOK%\node.zip" "https://nodejs.org/dist/%NODE_SURUM%/node-%NODE_SURUM%-win-x64.zip" >> "%LOG%" 2>&1
if errorlevel 1 goto :hata
tar -xf "%KOK%\node.zip" -C "%KOK%" >> "%LOG%" 2>&1
if errorlevel 1 goto :hata
del "%KOK%\node.zip"
rename "%KOK%\node-%NODE_SURUM%-win-x64" .node
set "PATH=%KOK%\.node;%PATH%"
:node_tamam
for /f %%v in ('node -v') do set "NV=%%v"
echo [1/4] Node.js %NV% hazir.
echo [2/4] Bagimliliklar kuruluyor (birkac dakika)...
call npm ci --no-audit --no-fund >> "%LOG%" 2>&1
if errorlevel 1 goto :hata
echo [3/4] Oynatici derleniyor...
call npm run oynatici:derle >> "%LOG%" 2>&1
if errorlevel 1 goto :hata
echo [4/4] Testler calisiyor...
call npx vitest run >> "%LOG%" 2>&1
if errorlevel 1 (
  echo TESTLER BASARISIZ >> "%LOG%"
  echo [!] Bazi testler basarisiz. windows\kurulum-log.txt dosyasina bakin.
  goto :son
)
echo KURULUM TAMAM >> "%LOG%"
echo.
echo Kurulum tamam. Sirada: studio\uretim\klein-kur.cmd, studio\uretim\piper-kur.cmd, windows\CLAUDE-GIRIS.cmd
goto :son
:hata
echo KURULUM HATA >> "%LOG%"
echo.
echo [HATA] Kurulum yarida kaldi. Ayrinti: windows\kurulum-log.txt
:son
echo.
pause
