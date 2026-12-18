# FLUX.2 [klein] 4B modellerini ComfyUI'nin model klasörüne indirir (karakter tutarlılığı).
# klein-kur.cmd çift tıklanınca çalışır. Model klasörü bulunursa sormadan kullanılır (ilk parametreyle de verilebilir); Comfy Desktop'ta genelde:
#   %LOCALAPPDATA%\Comfy-Desktop\ComfyUI-Shared\models  ya da  <ComfyUI>\models
$ErrorActionPreference = "Stop"
$guesses = @(
  (Join-Path $env:LOCALAPPDATA "Comfy-Desktop\ComfyUI-Shared\models"),
  (Join-Path $env:LOCALAPPDATA "Comfy-Desktop\ComfyUI-Installs\ComfyUI\ComfyUI\models"),
  (Join-Path $env:USERPROFILE "Documents\ComfyUI\models")
)
$found = $guesses | Where-Object { Test-Path (Join-Path $_ "text_encoders") } | Select-Object -First 1
$models = if ($args.Count -gt 0) { $args[0].Trim('"') } elseif ($found) { $found } else { (Read-Host "ComfyUI model klasörü").Trim('"') }
Write-Host "Model klasörü: $models"
if (-not $models -or -not (Test-Path $models)) { throw "Model klasörü bulunamadı: $models" }

$files = @(
  @{ dir = "diffusion_models"; name = "flux-2-klein-4b-fp8.safetensors"; url = "https://huggingface.co/black-forest-labs/FLUX.2-klein-4b-fp8/resolve/main/flux-2-klein-4b-fp8.safetensors" },
  @{ dir = "vae"; name = "flux2-vae.safetensors"; url = "https://huggingface.co/Comfy-Org/flux2-dev/resolve/main/split_files/vae/flux2-vae.safetensors" },
  @{ dir = "text_encoders"; name = "qwen_3_4b.safetensors"; url = "https://huggingface.co/Comfy-Org/flux2-klein-4B/resolve/main/split_files/text_encoders/qwen_3_4b.safetensors" }
)
$failed = @()
foreach ($f in $files) {
  $dir = Join-Path $models $f.dir
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  $out = Join-Path $dir $f.name
  if ((Test-Path $out) -and ((Get-Item $out).Length -gt 100MB)) { Write-Host "var: $($f.dir)\$($f.name)"; continue }
  Write-Host "indiriliyor: $($f.dir)\$($f.name)"
  curl.exe -L --fail -C - -o $out $f.url
  if ($LASTEXITCODE -ne 0) { $failed += $f; Remove-Item $out -ErrorAction SilentlyContinue }
}
if ($failed.Count -gt 0) {
  Write-Host ""
  Write-Host "Şunlar indirilemedi:" -ForegroundColor Yellow
  $failed | ForEach-Object { Write-Host "  $($_.dir)\$($_.name)  <-  $($_.url)" }
  Write-Host "ComfyUI'de Templates > 'Flux.2 Klein 4B' şablonunu açın; eksik modelleri kendisi indirir."
  exit 1
}
Write-Host ""
Write-Host "Modeller hazır. ComfyUI'yi yeniden başlatın, sonra:  set COMFYUI_GORSEL=klein" -ForegroundColor Green
