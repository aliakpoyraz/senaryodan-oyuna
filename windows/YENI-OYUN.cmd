@echo off
rem Ayarlar bu pencerede kalmasin (ayni pencerede YENI-OYUN sonra DEVAM calisinca eski COMFYUI_GORSEL kullaniliyordu).
setlocal
rem Yeni oyun: windows\fikir.txt'teki fikirle Claude Code orkestratorunu basindan sonuna kadar,
rem kimse basinda olmadan calistirir. Gorsel ve videolar MiniMax H3 ile uretilir (asagida URETIM). Once
rem "kitap hazirlik" bu bilgisayari denetler (ComfyUI ve modeller ya da MiniMax anahtari, ses, ffmpeg, tarayici); gecmezse hat hic baslamaz.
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
rem Uretim yolu (URETIM): windows\minimax-anahtar.txt varsa "minimax" (MiniMax H3, sunucuda, ucretli),
rem yoksa "yerel" (bu bilgisayardaki ComfyUI: MiniMax H3 video + FLUX.2 klein 4B gorsel; 24 GB kart, ucretsiz).
if "%URETIM%"=="" if exist "%~dp0minimax-anahtar.txt" set "URETIM=minimax"
if "%URETIM%"=="" set "URETIM=yerel"
rem Ses: windows\elevenlabs-anahtar.txt varsa ElevenLabs (--ses otomatik), yoksa Piper.
if "%ELEVENLABS_API_KEY%"=="" if exist "%~dp0elevenlabs-anahtar.txt" set /p ELEVENLABS_API_KEY=<"%~dp0elevenlabs-anahtar.txt"
if /i "%URETIM%"=="minimax" goto :minimax
rem Karakter LoRA'lari: AI Toolkit varsa (hocanin film-orkestrasyon kurulumu) gorseller karakter LoRA'lariyla.
if "%AI_TOOLKIT_DIR%"=="" if exist "D:\ai-toolkit\venv\Scripts\python.exe" set "AI_TOOLKIT_DIR=D:\ai-toolkit"
rem RealVisXL (fotogercekci SDXL, studio\uretim\realvisxl-kur.cmd) varsa LoRA'lar SDXL ile, yoksa Z-Image Turbo ile.
if "%COMFYUI_GORSEL%"=="" if not "%AI_TOOLKIT_DIR%"=="" if exist "%USERPROFILE%\ComfyUI-Shared\models\checkpoints\RealVisXL_V5.0_fp16.safetensors" set "COMFYUI_GORSEL=sdxl-lora"
if "%COMFYUI_GORSEL%"=="" if not "%AI_TOOLKIT_DIR%"=="" set "COMFYUI_GORSEL=zimage-lora"
if "%COMFYUI_GORSEL%"=="" set "COMFYUI_GORSEL=klein"
if "%COMFY_LORA_DIR%"=="" if exist "%USERPROFILE%\ComfyUI-Shared\models\loras" set "COMFY_LORA_DIR=%USERPROFILE%\ComfyUI-Shared\models\loras"
if "%LORA_VERI_DIR%"=="" if exist "C:\oyunork" set "LORA_VERI_DIR=C:\oyunork\egitim"
if "%LORA_CIKTI_DIR%"=="" if exist "D:\lora_cikti" set "LORA_CIKTI_DIR=D:\lora_cikti"
if "%COMFYUI_VIDEO_TIMEOUT_MS%"=="" set "COMFYUI_VIDEO_TIMEOUT_MS=3600000"
if "%COMFYUI_VIDEO_WORKFLOW%"=="" set "COMFYUI_VIDEO_WORKFLOW=%KOK%\studio\uretim\comfyui\minimax-h3-i2v.json"
rem Konusan klipler: her replikte konusanin yakin plani H3 ile konusur (kapatmak icin COMFYUI_LIPSYNC_WORKFLOW=yok).
if "%COMFYUI_LIPSYNC_WORKFLOW%"=="" set "COMFYUI_LIPSYNC_WORKFLOW=%KOK%\studio\uretim\comfyui\minimax-h3-konusma.json"
if "%COMFYUI_URL%"=="" curl -s -o nul -m 3 http://127.0.0.1:8188/system_stats && set "COMFYUI_URL=http://127.0.0.1:8188"
if "%COMFYUI_URL%"=="" curl -s -o nul -m 3 http://127.0.0.1:8000/system_stats && set "COMFYUI_URL=http://127.0.0.1:8000"
set "BAYRAK=--gorsel comfyui --video comfyui"
goto :yol
:minimax
if "%MINIMAX_API_KEY%"=="" set /p MINIMAX_API_KEY=<"%~dp0minimax-anahtar.txt"
set "BAYRAK=--gorsel minimax --video minimax"
:yol
rem Claude Code Windows'ta Git Bash ister; Git for Windows yoksa GitHub Desktop'in icindeki bash kullanilir.
if not exist "C:\Program Files\Git\bin\bash.exe" if "%CLAUDE_CODE_GIT_BASH_PATH%"=="" for /d %%D in ("%LOCALAPPDATA%\GitHubDesktop\app-*") do if exist "%%D\resources\app\git\usr\bin\bash.exe" set "CLAUDE_CODE_GIT_BASH_PATH=%%D\resources\app\git\usr\bin\bash.exe"
set "DURUM=%~dp0oyun-durum.txt"
echo Baslangic %date% %time%> "%DURUM%"
echo URETIM=%URETIM% (%BAYRAK%)>> "%DURUM%"
echo COMFYUI_GORSEL=%COMFYUI_GORSEL% LORA_VERI_DIR=%LORA_VERI_DIR%>> "%DURUM%"
echo Hazirlik kontrolu...
call "%KOK%\studio\bin\kitap.cmd" hazirlik %BAYRAK% --ses otomatik
if errorlevel 1 (
  echo Hazirlik gecmedi %date% %time%>> "%DURUM%"
  echo.
  echo Hazirlik kontrolu gecmedi: yukaridaki HATA satirlarini giderip bu dosyayi yeniden calistirin.
  pause
  goto :eof
)
echo Yeni oyun uretiliyor. Bu pencereyi kapatmayin; kapanirsa windows\DEVAM.cmd kaldigi yerden surdurur.
rem Istem: ilk satir uretim bayraklari, sonra windows\istem-yeni.txt.
(echo Uretim bayraklari: %BAYRAK% --ses otomatik& echo Karakter LoRA: COMFYUI_GORSEL=%COMFYUI_GORSEL%& type "%~dp0istem-yeni.txt") > "%~dp0istem-gecici.txt"
call claude -p --model sonnet --permission-mode acceptEdits --output-format stream-json --verbose > "%~dp0oyun-log.jsonl" 2> "%~dp0oyun-hata.txt" < "%~dp0istem-gecici.txt"
echo Bitis %date% %time% (kod %errorlevel%)>> "%DURUM%"
echo Bitti.
