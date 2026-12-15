# Üretim katmanı: görsel ve ses dosyaları

`packages/uretim` aynı `game.json`'a gerçek dosyalar ekler. İlk testte görseller Three.js ile çizilir, sesler tarayıcı TTS'iyle okunur; burada seçilen sağlayıcı aynı oyunu dosyalı hale getirir.

| Bayrak | Değer | Ne yapar |
| --- | --- | --- |
| görsel | `threejs` | Dosya üretmez (varsayılan) |
| görsel | `comfyui` | Yerel ComfyUI (SDXL; IPAdapter varsa karakter tutarlılığı) |
| görsel | `api` | OpenAI images uyumlu HTTP API |
| video | `yok` | Klip üretmez, oynatıcı görseli kendisi hareketlendirir (varsayılan) |
| video | `comfyui` | Her çekimin görselini ilk kare alıp 5 sn'lik klip üretir (Wan 2.2, aynı ComfyUI) |
| ses | `browser` | Dosya üretmez (varsayılan) |
| ses | `say` | macOS `say`, Türkçe ses (Yelda), m4a; ücretsiz |
| ses | `elevenlabs` | ElevenLabs, `eleven_multilingual_v2`, mp3 |
| ses | `piper` | Yerel Piper TTS (Windows/macOS/Linux), wav; ffmpeg PATH'teyse mp3; ücretsiz |

Dosyalar `<oyun>/assets/img/…` ve `<oyun>/assets/voice/…` altına, `game.assets`'e göreli yol, `hash` ve sesler için `durationMs` ile yazılır. `assets/uretim.json` önbellektir: aynı istek (metin, ses, model, iş akışı, tohum, referans) ikinci kez gönderilmez.

Metninde `{…}` yer tutucu olan replikler (`{ad}`, `{soz.d3|…}`) hiçbir sağlayıcıda seslendirilmez: oyuncunun adını önceden kaydedilmiş dosya söyleyemez, bu satırları oynatıcı okur. KK 6 bu replikler için "seslendirilmemiş" demez; daha önce üretilmiş eski ses varsa replikten ayrılır (`kitap uret` sonrası budama dosyayı siler).

## Bu klasör

- `stil.json`: her isteme eklenen ortak stil (`suffix`), olumsuz istem, boyutlar, portre şablonu (`{name}`, `{appearance}`, `{role}`), çekim ölçeği karşılıkları ve `seed`. `seed`'i değiştirmek bütün görselleri yeniden çizdirir.
- `sesler.json`: anlatıcı sesi ve profil → ses eşlemesi. `profiles` anahtarı karakter kimliği ya da `voice.profile` metninin aynısıdır. ElevenLabs için öncelik: karakterin `voice.providerVoice`'u, sonra bu eşleme, sonra `elevenlabs.defaultVoice`. Piper için: `narrator.piper` / `profiles.<kimlik>.piper` / `profiles.<profil>.piper`, sonra `piper.defaultModel`.
- `comfyui/sdxl-txt2img.json`: metinden görsel (portreler, kapak, karaktersiz çekimler).
- `comfyui/sdxl-ipadapter.json`: aynısı + karakter portresi referansı (karakterli çekimler).

## Ortam değişkenleri

| Değişken | Varsayılan | |
| --- | --- | --- |
| `KITAP_STUDIO` | `<repo>/studio` | Bu klasörün (`uretim/`) bulunduğu studio kökü; `produce({ configDir })` ile de verilebilir |
| `COMFYUI_URL` | `http://127.0.0.1:8188` | Başka makinedeki ComfyUI için `http://<ip>:8188` |
| `COMFYUI_WORKFLOW` | `comfyui/sdxl-txt2img.json` | |
| `COMFYUI_WORKFLOW_REF` | `comfyui/sdxl-ipadapter.json` | Boş ya da `yok` verilirse referans kapanır |
| `COMFYUI_VIDEO_WORKFLOW` | `comfyui/wan22-ti2v-5b.json` | Son çıktı için `comfyui/wan22-i2v-14b.json` |
| `COMFYUI_VIDEO_TIMEOUT_MS` | `1800000` | Bir klip için kuyruk dahil bekleme |
| `COMFYUI_TIMEOUT_MS` | `600000` | Bir görsel için kuyruk dahil bekleme; aşılırsa iş kuyruktan silinir |
| `IMAGE_API_URL` | | `https://api.openai.com/v1` gibi taban ya da tam `/images/generations` |
| `IMAGE_API_KEY` | | `Authorization: Bearer` |
| `IMAGE_API_MODEL` | | ör. `gpt-image-1` |
| `IMAGE_API_SIZE_MODE` | openai.com için `openai`, diğerleri `exact` | `openai`: 1024x1024 / 1536x1024 / 1024x1536'ya yuvarlar |
| `ELEVENLABS_API_KEY` | | |
| `ELEVENLABS_API_URL` | `https://api.elevenlabs.io` | |
| `PIPER_BIN` | `piper` | piper çalıştırılabilir dosyası; Windows'ta `piper.exe` PATH'teyse ad yeter, değilse tam yol (`C:\piper\venv\Scripts\piper.exe`) |
| `PIPER_MODEL_DIR` | `sesler.json` `piper.modelDir`, o da yoksa bu klasör | `.onnx` + `.onnx.json` modellerinin klasörü |

## ComfyUI kurulumu (RTX 5070 8 GB)

1. ComfyUI'yi kurun (Comfy Desktop ya da portable). Başka makinede çalışıyorsa `--listen 0.0.0.0` ile başlatın ve `COMFYUI_URL`'i o adrese verin.
2. Checkpoint: `models/checkpoints/` içine bir SDXL modeli koyun. İş akışları `sd_xl_base_1.0.safetensors` bekler; başka model (Juggernaut XL, RealVisXL vb.) kullanıyorsanız iki dosyadaki `"4".inputs.ckpt_name`'i değiştirin. 8 GB'ta SDXL fp16 1344x768 rahat çalışır; bellek yetmezse ComfyUI'yi `--lowvram` ile açın.
3. Karakter tutarlılığı için **ComfyUI_IPAdapter_plus** (cubiq) özel düğümünü ComfyUI Manager'dan kurun. `PLUS (high strength)` hazır ayarı şu dosyaları ister:
   - `models/ipadapter/ip-adapter-plus_sdxl_vit-h.safetensors`
   - `models/clip_vision/CLIP-ViT-H-14-laion2B-s32B-b79K.safetensors`
   Düğüm adları sürüme göre değişebilir; `curl $COMFYUI_URL/object_info/IPAdapterAdvanced` ile girişleri denetleyin. IPAdapter kurmak istemezseniz `COMFYUI_WORKFLOW_REF=` verin; çekimler referanssız üretilir.
4. Kendi iş akışınızı kullanmak için ComfyUI'de "Save (API)" ile dışa aktarın, metin/tohum/boyut/referans alanlarına `"{{prompt}}"`, `"{{negative}}"`, `"{{seed}}"`, `"{{width}}"`, `"{{height}}"`, `"{{reference}}"` yazın. Tek başına duran yer tutucu sayıya dönüşür (`"{{seed}}"` → `1234`). Çıktıyı bir `SaveImage` düğümü vermeli.

## Video (görselden klip)

`kitap uret <koşu> --gorsel comfyui --video comfyui`: önce görseller, sonra her çekimin görseli ilk kare olarak ComfyUI'ye yüklenir ve 5 saniyelik klip üretilir. Klip `assets/vid/shot/<düğüm>/<çekim>.<hash>.mp4` olur, çekimin `video` alanına yazılır; oynatıcı görselin yerine onu döngüde oynatır (hareket azaltma açıksa görsel kalır). Görseller daha önce üretildiyse `--gorsel threejs --video comfyui` yalnız klipleri üretir.

Hareketin tarifi çekimin `motionPrompt`'u (görsel yönetmen yazar). Yoksa `motion` alanından (`static`/`subtle`/`full`) ve görsel promptundan türetilir.

İş akışının `_defaults` anahtarı klip boyutunu, kare sayısını (Wan için 4n+1) ve fps'i verir; iş akışı dosyası değişince bunlar da değişir. Yer tutucular: `{{image}}` (LoadImage), `{{prompt}}`, `{{negative}}`, `{{seed}}`, `{{width}}`, `{{height}}`, `{{frames}}`, `{{fps}}`. Çıktıyı `SaveVideo` (ya da mp4/webm yazan başka bir düğüm) vermeli.

| Dosya | Model | VRAM | Klip |
| --- | --- | --- | --- |
| `wan22-ti2v-5b.json` (varsayılan) | Wan 2.2 TI2V 5B | 8 GB (ComfyUI kendi boşaltmasıyla) | 1280x704, 121 kare, 24 fps |
| `wan22-i2v-14b.json` | Wan 2.2 I2V 14B (yüksek + düşük gürültü) | 24 GB | 1280x720, 81 kare, 16 fps |

Model dosyaları (Hugging Face `Comfy-Org/Wan_2.2_ComfyUI_Repackaged`, metin kodlayıcı `Comfy-Org/Wan_2.1_ComfyUI_repackaged`, `split_files/` altında):

- 5B: `diffusion_models/wan2.2_ti2v_5B_fp16.safetensors`, `text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors`, `vae/wan2.2_vae.safetensors`
- 14B: `diffusion_models/wan2.2_i2v_high_noise_14B_fp8_scaled.safetensors`, `diffusion_models/wan2.2_i2v_low_noise_14B_fp8_scaled.safetensors`, aynı metin kodlayıcı, `vae/wan_2.1_vae.safetensors`

ComfyUI'de Templates > Video > "Wan 2.2 5B" şablonunu açmak eksik modelleri indirmeyi önerir; bu da aynı dosyaları kurar.

## ElevenLabs kurulumu

1. `ELEVENLABS_API_KEY`'i ortama verin (dosyaya yazmayın).
2. Türkçe okuyabilen sesleri seçip kimliklerini `sesler.json`'a yazın: anlatıcı için `narrator.elevenlabs`, karakterler için `profiles.<karakter_id>.elevenlabs` (ya da agent'ların yazdığı `voice.providerVoice`). Hiçbiri yoksa `elevenlabs.defaultVoice` kullanılır; o da yoksa üretim o replikte hata verir.
3. Model `eleven_multilingual_v2` (Türkçe destekli). Karakterin `voice.tts.rate`'i 1 değilse `voice_settings.speed` olarak gönderilir (0.7-1.2 arasına sıkıştırılır).

## macOS `say`

Türkçe ses `say -v '?' | grep tr_TR` ile görünmeli. Yoksa Sistem Ayarları > Erişilebilirlik > Seslendirilmiş İçerik > Sistem sesi > Sesleri Yönet'ten Yelda'yı indirin. Hız `voice.tts.rate × say.baseRate` (dakikada kelime).

## Piper (yerel, ücretsiz; Windows dahil)

[Piper](https://github.com/OHF-Voice/piper1-gpl) (`pip install piper-tts`, eski depo rhasspy/piper) ONNX tabanlı yerel TTS'tir; CPU'da da gerçek zamandan hızlıdır. Çıktı wav'dır; süre WAV başlığından okunur. `piper.output` `"auto"` iken ffmpeg PATH'teyse mp3'e (64 kbps) çevrilir, `"wav"` hep wav, `"mp3"` ffmpeg ister. Önbellek anahtarı model, konuşmacı, hız ve biçimi içerir; ffmpeg sonradan kurulursa sesler mp3 olarak yeniden üretilir.

Türkçe modeller (hepsi tek konuşmacılı, erkek sesi, 22 kHz, ~63 MB):

| Model | Lisans | Kaynak |
| --- | --- | --- |
| `tr_TR-fahrettin-medium` | CC0 | `huggingface.co/csukuangfj/vits-piper-tr_TR-fahrettin-medium` |
| `tr_TR-fettah-medium` | CC0 | `huggingface.co/csukuangfj/vits-piper-tr_TR-fettah-medium` |
| `tr_TR-dfki-medium` | CC BY-NC-SA 4.0 (ticari değil) | resmi liste `rhasspy/piper-voices`; `python -m piper.download_voices` ile iner |

Resmi listede (11.12.2026) yalnız `dfki` var; `fahrettin` ve `fettah` aynı dosya adlarıyla yukarıdaki aynalarda duruyor. `sesler.json` varsayılanı: anlatıcı `fahrettin`, diğer herkes `fettah`. Karaktere ayrı ses vermek için `profiles.<kimlik>.piper`; çok konuşmacılı bir model için `{"model": "ad", "speaker": 3}`. Hız: karakterin `voice.tts.rate`'i (yoksa eşlemedeki `rate`) `--length_scale = 1 / rate` olarak gider; 1 ise modelin kendi değeri kalır.

### Windows kurulumu

1. Python 3.10+ kurun (python.org; "Add python.exe to PATH" işaretli).
2. PowerShell'de sanal ortam ve piper:
   ```powershell
   py -m venv C:\piper\venv
   C:\piper\venv\Scripts\pip install piper-tts
   C:\piper\venv\Scripts\piper.exe --help
   ```
3. Türkçe modelleri indirin:
   ```powershell
   mkdir C:\piper\modeller; cd C:\piper\modeller
   foreach ($v in "fahrettin","fettah") {
     $b = "https://huggingface.co/csukuangfj/vits-piper-tr_TR-$v-medium/resolve/main/tr_TR-$v-medium"
     curl.exe -L -o "tr_TR-$v-medium.onnx" "$b.onnx"
     curl.exe -L -o "tr_TR-$v-medium.onnx.json" "$b.onnx.json"
   }
   # isteğe bağlı, ticari olmayan: C:\piper\venv\Scripts\python -m piper.download_voices tr_TR-dfki-medium --download-dir C:\piper\modeller
   ```
4. Ortam değişkenleri (kalıcı; yeni terminal açın):
   ```powershell
   setx PIPER_BIN C:\piper\venv\Scripts\piper.exe
   setx PIPER_MODEL_DIR C:\piper\modeller
   ```
5. Deneme: `"Merhaba dünya." | Out-File -Encoding utf8 t.txt; & $env:PIPER_BIN -m "$env:PIPER_MODEL_DIR\tr_TR-fahrettin-medium.onnx" -i t.txt -f t.wav`
6. İsteğe bağlı mp3: `winget install Gyan.FFmpeg` (ffmpeg PATH'e girer). Yoksa wav üretilir; oynatıcı ikisini de çalar.
7. GPU (RTX): CPU yeterince hızlıdır. Yine de isterseniz aynı ortama `pip install onnxruntime-gpu` (CUDA 12 + cuDNN gerekir) kurup `sesler.json`'da `piper.cuda: true` verin.

### macOS / Linux

```sh
python3 -m venv ~/piper-venv && ~/piper-venv/bin/pip install piper-tts
export PIPER_BIN=~/piper-venv/bin/piper PIPER_MODEL_DIR=~/piper-modeller
```
Modeller Windows'taki adreslerden `curl -L -O` ile iner. Sonra `kitap uret <koşu> --ses piper`.
