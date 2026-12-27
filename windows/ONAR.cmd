@echo off
rem Ayarlar bu pencerede kalmasin (ayni pencerede YENI-OYUN sonra DEVAM calisinca eski COMFYUI_GORSEL kullaniliyordu).
setlocal
rem Onarim: bitmis bir oyunu bastan uretmeden duzeltir (diyalog, sahne baglari, konusanin plani, konusan klipler).
rem Hangi oyun: windows\onar.txt'e kosu adini yazin (studio\runs altindaki klasor adi); dosya yoksa en son bitmis oyun.
rem Yarida kalirsa bu dosyayi yeniden calistirmak kaldigi yerden surdurur. Uretim yolu YENI-OYUN.cmd ile ayni secilir (URETIM).
rem Gunluk: windows\oyun-log.jsonl, windows\oyun-durum.txt, windows\oyun-hata.txt
chcp 65001 >nul
for %%I in ("%~dp0..") do set "KOK=%%~fI"
set "KOSU="
if exist "%~dp0onar.txt" set /p KOSU=<"%~dp0onar.txt"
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
echo Onarim %date% %time%> "%DURUM%"
echo URETIM=%URETIM% (%BAYRAK%)>> "%DURUM%"
echo COMFYUI_GORSEL=%COMFYUI_GORSEL% LORA_VERI_DIR=%LORA_VERI_DIR%>> "%DURUM%"
rem Onarimi bitmis oyun: pencere yanlislikla yeniden acildiysa bastan baslamasin.
call "%KOK%\studio\bin\kitap.cmd" onar %KOSU% --surdur > "%~dp0onarim-kosu.txt"
if not errorlevel 4 goto :hazirlik
type "%~dp0onarim-kosu.txt"
echo Yayin klasoru hazir: studio\runs\KOSU-ADI\yayin
choice /c EH /m "Yine de yeni bir onarim baslatilsin mi (E: evet, H: hayir)"
if errorlevel 2 goto :eof
:hazirlik
echo Hazirlik kontrolu...
call "%KOK%\studio\bin\kitap.cmd" hazirlik %BAYRAK% --ses otomatik
if errorlevel 1 (
  echo Hazirlik gecmedi %date% %time%>> "%DURUM%"
  echo.
  echo Hazirlik kontrolu gecmedi: yukaridaki HATA satirlarini giderip bu dosyayi yeniden calistirin.
  pause
  goto :eof
)
rem Onarimi acar (ya da surdurur) ve hangi oyunun onarilacagini yazar.
call "%KOK%\studio\bin\kitap.cmd" onar %KOSU% > "%~dp0onarim-kosu.txt"
if errorlevel 1 (
  type "%~dp0onarim-kosu.txt"
  echo Onarilacak oyun bulunamadi: windows\onar.txt dosyasina kosu adini yazin.
  pause
  goto :eof
)
type "%~dp0onarim-kosu.txt"
echo Oyun onariliyor. Bu pencereyi kapatmayin; kapanirsa bu dosyayi yeniden calistirin.
type nul > "%~dp0oyun-log.jsonl"
type nul > "%~dp0oyun-hata.txt"
rem Oturum onarim bitmeden kapanirsa (kullanim siniri, baglanti) 20 dakika beklenip kaldigi yerden yeni oturum acilir.
rem Ayni adimda art arda 20 deneme (~7 saat) ilerlemezse durur; adim degisince sayac sifirlanir.
rem Toplam 100 oturumdan sonra da durur.
set "DENEME=0"
set "TOPLAM=0"
:oturum
set /a TOPLAM+=1
rem Istem: uretim bayraklari, onarilacak kosu, sonra windows\istem-onar.txt.
(echo Uretim bayraklari: %BAYRAK% --ses otomatik& echo Karakter LoRA: COMFYUI_GORSEL=%COMFYUI_GORSEL%& type "%~dp0onarim-kosu.txt"& type "%~dp0istem-onar.txt") > "%~dp0istem-gecici.txt"
call claude -p --model sonnet --permission-mode acceptEdits --output-format stream-json --verbose >> "%~dp0oyun-log.jsonl" 2>> "%~dp0oyun-hata.txt" < "%~dp0istem-gecici.txt"
echo Oturum kapandi %date% %time% (kod %errorlevel%)>> "%DURUM%"
copy /y "%~dp0onarim-kosu.txt" "%~dp0onarim-onceki.txt" >nul
call "%KOK%\studio\bin\kitap.cmd" onar %KOSU% --surdur > "%~dp0onarim-kosu.txt"
if errorlevel 3 goto :bitti
if errorlevel 1 goto :durdu
fc /b "%~dp0onarim-kosu.txt" "%~dp0onarim-onceki.txt" >nul && set /a DENEME+=1 || set "DENEME=0"
if %DENEME% GEQ 20 goto :durdu
if %TOPLAM% GEQ 100 goto :durdu
echo Oturum kapandi, onarim bitmedi. 20 dakika sonra kaldigi yerden surecek...
type "%~dp0onarim-kosu.txt"
ping -n 1201 127.0.0.1 >nul
goto :oturum
:durdu
type "%~dp0onarim-kosu.txt"
echo Durdu %date% %time%>> "%DURUM%"
echo Onarim ilerlemiyor. windows\oyun-hata.txt dosyasina bakin, sonra bu dosyayi yeniden calistirin.
pause
goto :eof
:bitti
echo Bitis %date% %time%>> "%DURUM%"
echo Bitti. Yayin klasoru: studio\runs\KOSU-ADI\yayin (Netlify'a surukleyip birakin).
pause
