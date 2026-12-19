@echo off
rem Yeni oyun: windows\fikir.txt'teki fikirle Claude Code orkestratorunu basindan sonuna kadar,
rem kimse basinda olmadan calistirir. ComfyUI (Comfy Desktop) acik olmali. Once "kitap hazirlik" bu bilgisayari
rem denetler (modeller, ComfyUI, ses, tarayici); gecmezse hat hic baslamaz.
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
if "%COMFYUI_GORSEL%"=="" set "COMFYUI_GORSEL=klein9b"
if "%COMFYUI_URL%"=="" curl -s -o nul -m 3 http://127.0.0.1:8188/system_stats && set "COMFYUI_URL=http://127.0.0.1:8188"
if "%COMFYUI_URL%"=="" curl -s -o nul -m 3 http://127.0.0.1:8000/system_stats && set "COMFYUI_URL=http://127.0.0.1:8000"
rem Claude Code Windows'ta Git Bash ister; Git for Windows yoksa GitHub Desktop'in icindeki bash kullanilir.
if not exist "C:\Program Files\Git\bin\bash.exe" if "%CLAUDE_CODE_GIT_BASH_PATH%"=="" for /d %%D in ("%LOCALAPPDATA%\GitHubDesktop\app-*") do if exist "%%D\resources\app\git\usr\bin\bash.exe" set "CLAUDE_CODE_GIT_BASH_PATH=%%D\resources\app\git\usr\bin\bash.exe"
set "DURUM=%~dp0oyun-durum.txt"
echo Baslangic %date% %time%> "%DURUM%"
echo COMFYUI_URL=%COMFYUI_URL%>> "%DURUM%"
echo Hazirlik kontrolu (ilk seferde ComfyUI ile deneme uretimi yapar, 10-20 dk surebilir)...
call "%KOK%\studio\bin\kitap.cmd" hazirlik --gorsel comfyui --video comfyui --ses otomatik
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
