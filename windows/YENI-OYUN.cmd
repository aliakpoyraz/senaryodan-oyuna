@echo off
rem Yeni oyun: windows\fikir.txt'teki fikirle Claude Code orkestratorunu basindan sonuna kadar,
rem kimse basinda olmadan calistirir. Gorsel ve videolar MiniMax H3 ile uretilir (windows\minimax-anahtar.txt). Once
rem "kitap hazirlik" bu bilgisayari denetler (MiniMax anahtari, ses, ffmpeg, tarayici); gecmezse hat hic baslamaz.
rem Gunluk: windows\oyun-log.jsonl (her adim), windows\oyun-durum.txt (baslangic/bitis), windows\oyun-hata.txt
chcp 65001 >nul
for %%I in ("%~dp0..") do set "KOK=%%~fI"
if not exist "%~dp0fikir.txt" (
  echo Once windows\fikir.txt dosyasina oyun fikrini tek satir olarak yazin.
  pause
  goto :eof
)
copy /y "%~dp0fikir.txt" "%KOK%\studio\fikir.txt" >nul
cd /d "%KOK%\studio"
set "PATH=%USERPROFILE%\.local\bin;%LOCALAPPDATA%\Microsoft\WinGet\Links;%PATH%"
if exist "%KOK%\.node\node.exe" set "PATH=%KOK%\.node;%PATH%"
if exist "%LOCALAPPDATA%\piper\venv\Scripts\piper.exe" set "PIPER_BIN=%LOCALAPPDATA%\piper\venv\Scripts\piper.exe"
if exist "%LOCALAPPDATA%\piper\modeller" set "PIPER_MODEL_DIR=%LOCALAPPDATA%\piper\modeller"
rem Gorsel ve videolar MiniMax H3 ile sunucuda uretilir; anahtar windows\minimax-anahtar.txt dosyasindan okunur.
if "%MINIMAX_API_KEY%"=="" if exist "%~dp0minimax-anahtar.txt" set /p MINIMAX_API_KEY=<"%~dp0minimax-anahtar.txt"
rem Claude Code Windows'ta Git Bash ister; Git for Windows yoksa GitHub Desktop'in icindeki bash kullanilir.
if not exist "C:\Program Files\Git\bin\bash.exe" if "%CLAUDE_CODE_GIT_BASH_PATH%"=="" for /d %%D in ("%LOCALAPPDATA%\GitHubDesktop\app-*") do if exist "%%D\resources\app\git\usr\bin\bash.exe" set "CLAUDE_CODE_GIT_BASH_PATH=%%D\resources\app\git\usr\bin\bash.exe"
set "DURUM=%~dp0oyun-durum.txt"
echo Baslangic %date% %time%> "%DURUM%"
echo Hazirlik kontrolu...
call "%KOK%\studio\bin\kitap.cmd" hazirlik --gorsel minimax --video minimax --ses otomatik
if errorlevel 1 (
  echo Hazirlik gecmedi %date% %time%>> "%DURUM%"
  echo.
  echo Hazirlik kontrolu gecmedi: yukaridaki HATA satirlarini giderip bu dosyayi yeniden calistirin.
  pause
  goto :eof
)
echo Yeni oyun uretiliyor. Bu pencereyi kapatmayin; kapanirsa windows\DEVAM.cmd kaldigi yerden surdurur.
claude -p --model sonnet --permission-mode acceptEdits --output-format stream-json --verbose > "%~dp0oyun-log.jsonl" 2> "%~dp0oyun-hata.txt" < "%~dp0istem-yeni.txt"
echo Bitis %date% %time% (kod %errorlevel%)>> "%DURUM%"
echo Bitti.
