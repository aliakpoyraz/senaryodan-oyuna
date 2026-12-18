# Piper (ücretsiz, yerel Türkçe ses) kurulumu: Windows 10/11.
# piper-kur.cmd çift tıklanınca çalışır. Yönetici izni gerekmez; her şey %LOCALAPPDATA%\piper altına kurulur.
# Yaptıkları: Python yoksa winget ile kurar, sanal ortama piper-tts kurar, iki Türkçe modeli (CC0) indirir,
# PIPER_BIN ve PIPER_MODEL_DIR'i kalıcı olarak ayarlar, ffmpeg yoksa kurmayı önerir, bir deneme cümlesi seslendirir.
$ErrorActionPreference = "Stop"
$root = Join-Path $env:LOCALAPPDATA "piper"
$venv = Join-Path $root "venv"
$models = Join-Path $root "modeller"
$piper = Join-Path $venv "Scripts\piper.exe"

function Adim($t) { Write-Host ""; Write-Host "== $t" -ForegroundColor Cyan }

Adim "Python"
$py = Get-Command py -ErrorAction SilentlyContinue
if (-not $py) { $py = Get-Command python -ErrorAction SilentlyContinue }
if (-not $py) {
  Write-Host "Python bulunamadı; winget ile Python 3.12 kuruluyor."
  winget install -e --id Python.Python.3.12 --accept-package-agreements --accept-source-agreements
  $env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [Environment]::GetEnvironmentVariable("Path", "User")
  $py = Get-Command py -ErrorAction SilentlyContinue
  if (-not $py) { $py = Get-Command python -ErrorAction SilentlyContinue }
  if (-not $py) { throw "Python kuruldu ama bulunamadı. Bu pencereyi kapatıp piper-kur.cmd'yi yeniden çalıştırın." }
}
Write-Host "Python: $($py.Source)"

Adim "piper-tts"
New-Item -ItemType Directory -Force -Path $root, $models | Out-Null
if (-not (Test-Path $piper)) {
  & $py.Source -m venv $venv
  & (Join-Path $venv "Scripts\python.exe") -m pip install --upgrade pip | Out-Null
  & (Join-Path $venv "Scripts\pip.exe") install piper-tts
}
if (-not (Test-Path $piper)) { throw "piper.exe kurulamadı: $piper" }
Write-Host "piper: $piper"

Adim "Türkçe sesler (fahrettin: anlatıcı, fettah: karakterler)"
foreach ($v in "fahrettin", "fettah") {
  $name = "tr_TR-$v-medium"
  $base = "https://huggingface.co/csukuangfj/vits-piper-$name/resolve/main/$name"
  foreach ($ext in ".onnx", ".onnx.json") {
    $out = Join-Path $models "$name$ext"
    if ((Test-Path $out) -and ((Get-Item $out).Length -gt 0)) { Write-Host "var: $name$ext"; continue }
    Write-Host "indiriliyor: $name$ext"
    curl.exe -L --fail -o $out "$base$ext"
    if ($LASTEXITCODE -ne 0) { throw "İndirilemedi: $base$ext" }
  }
}

Adim "Ortam değişkenleri"
[Environment]::SetEnvironmentVariable("PIPER_BIN", $piper, "User")
[Environment]::SetEnvironmentVariable("PIPER_MODEL_DIR", $models, "User")
$env:PIPER_BIN = $piper
$env:PIPER_MODEL_DIR = $models
Write-Host "PIPER_BIN=$piper"
Write-Host "PIPER_MODEL_DIR=$models"

Adim "ffmpeg (kadın ve çocuk sesleri için perde değiştirme, mp3)"
if (Get-Command ffmpeg -ErrorAction SilentlyContinue) {
  Write-Host "ffmpeg var."
} else {
  $c = Read-Host "ffmpeg yok. Olmadan bütün karakterler aynı erkek sesleriyle konuşur. Kurulsun mu? (E/h)"
  if ($c -eq "" -or $c -match "^[eEyY]") {
    winget install -e --id Gyan.FFmpeg --accept-package-agreements --accept-source-agreements
    Write-Host "ffmpeg kuruldu; yeni açılan pencerelerde PATH'te olur."
  }
}

Adim "Deneme"
$txt = Join-Path $root "deneme.txt"
$wav = Join-Path $root "deneme.wav"
[IO.File]::WriteAllText($txt, "Merhaba. Bu ses bilgisayarında, internetsiz üretildi.`n", (New-Object Text.UTF8Encoding $false))
& $piper -m (Join-Path $models "tr_TR-fahrettin-medium.onnx") -i $txt -f $wav
if (-not (Test-Path $wav)) { throw "Deneme sesi üretilemedi." }
Write-Host "Deneme sesi: $wav"
try { (New-Object Media.SoundPlayer $wav).PlaySync() } catch { }

Write-Host ""
Write-Host "Piper hazır. Yeni bir terminal açıp: kitap uret <koşu> --ses piper" -ForegroundColor Green
