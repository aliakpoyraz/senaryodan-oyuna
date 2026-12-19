# LTX 2.5 (görselden video, dudak senkronu) ve FLUX.2 [klein] 9B (gerçekçi görsel) modellerini
# ComfyUI'nin model klasörüne indirir: 24 GB ekran kartı için. ltx-kur.cmd çift tıklanınca çalışır.
# Toplam ~58 GB. Yarım kalan dosya kaldığı yerden sürer; tam olan atlanır.
#
# İki model Hugging Face'te lisans onayı ister (bir kez, tarayıcıda):
#   https://huggingface.co/Lightricks/LTX-2.5                      (LTX-2 Community License)
#   https://huggingface.co/black-forest-labs/FLUX.2-klein-9b-fp8   (FLUX Non-Commercial License)
# Onaydan sonra https://huggingface.co/settings/tokens adresinden "Read" token alın; betik sorar
# (ya da HF_TOKEN ortam değişkeni). Model klasörü ilk parametreyle de verilebilir.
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

$token = $env:HF_TOKEN
if (-not $token) {
  Write-Host ""
  Write-Host "Hugging Face token gerekli (LTX 2.5 ve klein 9B lisans onayı ister). Lisansları onayladıktan sonra" -ForegroundColor Yellow
  Write-Host "https://huggingface.co/settings/tokens adresinden 'Read' token alıp buraya yapıştırın."
  $token = (Read-Host "HF token").Trim()
}
if (-not $token) { throw "Token yok; indirme yapılmadı." }

$ltx = "https://huggingface.co/Lightricks/LTX-2.5/resolve/main"
$files = @(
  @{ dir = "diffusion_models"; name = "ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors"; size = 21504034224; url = "$ltx/diffusion_models/ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors"; auth = $true },
  @{ dir = "text_encoders"; name = "gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors"; size = 15372969374; url = "$ltx/text_encoders/gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors"; auth = $true },
  @{ dir = "vae"; name = "ltx-2.5-video-vae-bf16.safetensors"; size = 1472223346; url = "$ltx/vae/ltx-2.5-video-vae-bf16.safetensors"; auth = $true },
  @{ dir = "vae"; name = "ltx-2.5-audio-vae-bf16.safetensors"; size = 364866540; url = "$ltx/vae/ltx-2.5-audio-vae-bf16.safetensors"; auth = $true },
  @{ dir = "latent_upscale_models"; name = "ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors"; size = 995778752; url = "$ltx/latent_upscale_models/ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors"; auth = $true },
  @{ dir = "diffusion_models"; name = "flux-2-klein-9b-fp8.safetensors"; size = 9433061528; url = "https://huggingface.co/black-forest-labs/FLUX.2-klein-9b-fp8/resolve/main/flux-2-klein-9b-fp8.safetensors"; auth = $true },
  @{ dir = "text_encoders"; name = "qwen_3_8b_fp8mixed.safetensors"; size = 8664848742; url = "https://huggingface.co/Comfy-Org/Flux-2-Klein-9B/resolve/main/split_files/text_encoders/qwen_3_8b_fp8mixed.safetensors"; auth = $false },
  @{ dir = "vae"; name = "flux2-vae.safetensors"; size = 336211292; url = "https://huggingface.co/Comfy-Org/Flux-2-Klein-9B/resolve/main/split_files/vae/flux2-vae.safetensors"; auth = $false }
)

# Bytes still to download (a half-done file counts what is left).
[int64]$need = 0
foreach ($f in $files) {
  $out = Join-Path (Join-Path $models $f.dir) $f.name
  $have = if (Test-Path $out) { (Get-Item $out).Length } else { 0 }
  if ($have -lt $f.size) { $need += $f.size - $have }
}
if ($need -gt 0) {
  $drive = (Get-Item $models).PSDrive
  $freeGB = [math]::Round($drive.Free / 1GB, 1)
  $needGB = [math]::Round($need / 1GB, 1)
  Write-Host "İndirilecek: $needGB GB, diskte boş: $freeGB GB"
  if ($drive.Free -lt $need + 2GB) { throw "Diskte yer yok: $needGB GB gerekiyor, $freeGB GB boş." }
}

$failed = @()
foreach ($f in $files) {
  $dir = Join-Path $models $f.dir
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  $out = Join-Path $dir $f.name
  if ((Test-Path $out) -and ((Get-Item $out).Length -eq $f.size)) { Write-Host "var: $($f.dir)\$($f.name)"; continue }
  Write-Host "indiriliyor: $($f.dir)\$($f.name) ($([math]::Round($f.size / 1GB, 1)) GB)"
  $curlArgs = @("-L", "--fail", "--retry", "5", "--retry-delay", "10", "-C", "-", "-o", $out)
  if ($f.auth) { $curlArgs += @("-H", "Authorization: Bearer $token") }
  curl.exe @curlArgs $f.url
  $size = if (Test-Path $out) { (Get-Item $out).Length } else { 0 }
  if ($LASTEXITCODE -ne 0 -or $size -ne $f.size) { $failed += $f }
}

# The graphs use ComfyUI's own LTX 2.5 nodes: an older ComfyUI rejects them.
$url = if ($env:COMFYUI_URL) { $env:COMFYUI_URL } else { "http://127.0.0.1:8188" }
foreach ($u in @($url, "http://127.0.0.1:8000")) {
  try {
    $info = Invoke-RestMethod -Uri "$u/object_info/LTXVLatentUpsampler" -TimeoutSec 5
    if ($info.PSObject.Properties.Name -contains "LTXVLatentUpsampler") { Write-Host "ComfyUI ($u) LTX 2.5 düğümlerini tanıyor." -ForegroundColor Green }
    else { Write-Host "ComfyUI ($u) LTX 2.5 düğümlerini tanımıyor: ComfyUI'yi güncelleyin (Comfy Desktop: Ayarlar > Güncelle)." -ForegroundColor Yellow }
    break
  } catch { }
}

if ($failed.Count -gt 0) {
  Write-Host ""
  Write-Host "Şunlar indirilemedi ya da eksik indi (betiği yeniden çalıştırmak kaldığı yerden sürdürür):" -ForegroundColor Yellow
  $failed | ForEach-Object { Write-Host "  $($_.dir)\$($_.name)  <-  $($_.url)" }
  Write-Host "HTTP 401/403: lisansı onaylamamış ya da token yanlış olabilir (dosyanın sayfasını açıp 'Agree' deyin)."
  exit 1
}
Write-Host ""
Write-Host "Modeller hazır. ComfyUI'yi yeniden başlatın. windows\YENI-OYUN.cmd bunları kendiliğinden kullanır" -ForegroundColor Green
Write-Host "(COMFYUI_GORSEL=klein9b; video: ltx25-i2v-distilled.json, dudak senkronu: ltx25-a2v-distilled.json)."
Write-Host "Bellek yetmezse (out of memory) ComfyUI'yi --reserve-vram 2 ile başlatın (Comfy Desktop: Ayarlar > Server Config)."
