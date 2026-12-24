# RealVisXL V5.0'ı (SDXL'in fotoğerçekçi sürümü, karakter LoRA'ları için) ComfyUI'nin checkpoints klasörüne indirir (~7 GB).
# realvisxl-kur.cmd çift tıklanınca çalışır. Model klasörü bulunursa sormadan kullanılır (ilk parametreyle de verilebilir).
$ErrorActionPreference = "Stop"
$guesses = @(
  (Join-Path $env:USERPROFILE "ComfyUI-Shared\models"),
  (Join-Path $env:LOCALAPPDATA "Comfy-Desktop\ComfyUI-Shared\models"),
  (Join-Path $env:LOCALAPPDATA "Comfy-Desktop\ComfyUI-Installs\ComfyUI\ComfyUI\models"),
  (Join-Path $env:USERPROFILE "Documents\ComfyUI\models")
)
$found = $guesses | Where-Object { Test-Path (Join-Path $_ "loras") } | Select-Object -First 1
$models = if ($args.Count -gt 0) { $args[0].Trim('"') } elseif ($found) { $found } else { (Read-Host "ComfyUI model klasörü").Trim('"') }
Write-Host "Model klasörü: $models"
if (-not $models -or -not (Test-Path $models)) { throw "Model klasörü bulunamadı: $models" }

$name = "RealVisXL_V5.0_fp16.safetensors"
$url = "https://huggingface.co/SG161222/RealVisXL_V5.0/resolve/main/RealVisXL_V5.0_fp16.safetensors"
$dir = Join-Path $models "checkpoints"
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$out = Join-Path $dir $name
if ((Test-Path $out) -and ((Get-Item $out).Length -gt 6GB)) { Write-Host "var: checkpoints\$name" }
else {
  Write-Host "indiriliyor: checkpoints\$name (~7 GB)"
  curl.exe -L --fail -C - -o $out $url
  if ($LASTEXITCODE -ne 0) { Write-Host "İndirilemedi: $url" -ForegroundColor Yellow; exit 1 }
}
Write-Host ""
Write-Host "RealVisXL hazır. YENI-OYUN.cmd / DEVAM.cmd bunu görünce karakter LoRA'larını SDXL ile eğitir (COMFYUI_GORSEL=sdxl-lora)." -ForegroundColor Green
