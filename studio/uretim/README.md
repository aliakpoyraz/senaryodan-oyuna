# Üretim katmanı: görsel ve ses dosyaları

`packages/uretim` aynı `game.json`'a gerçek dosyalar ekler. İlk testte görseller Three.js ile çizilir, sesler tarayıcı TTS'iyle okunur; burada seçilen sağlayıcı aynı oyunu dosyalı hale getirir.

| Bayrak | Değer | Ne yapar |
| --- | --- | --- |
| görsel | `threejs` | Dosya üretmez (varsayılan) |
| görsel | `comfyui` | Yerel ComfyUI. `COMFYUI_GORSEL` ile model: `klein` (FLUX.2 [klein] 4B, iki karaktere kadar referanslı; önerilen), `zimage`, `sdxl` (varsayılan, IPAdapter ile) |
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
- `comfyui/flux2-klein-txt2img.json`, `flux2-klein-ref.json`, `flux2-klein-ref2.json`: FLUX.2 [klein] 4B ile metinden görsel, bir ve iki karakter portresi referanslı görsel (`COMFYUI_GORSEL=klein`).
- `comfyui/sdxl-txt2img.json`: metinden görsel (portreler, kapak, karaktersiz çekimler).
- `comfyui/sdxl-ipadapter.json`: aynısı + karakter portresi referansı (karakterli çekimler).

## Ortam değişkenleri

| Değişken | Varsayılan | |
| --- | --- | --- |
| `KITAP_STUDIO` | `<repo>/studio` | Bu klasörün (`uretim/`) bulunduğu studio kökü; `produce({ configDir })` ile de verilebilir |
| `COMFYUI_URL` | `http://127.0.0.1:8188` | Başka makinedeki ComfyUI için `http://<ip>:8188` |
| `COMFYUI_GORSEL` | `sdxl` | Hazır iş akışı takımı: `klein`, `zimage`, `sdxl`. Aşağıdaki üç değişken tek tek ezer |
| `COMFYUI_WORKFLOW` | takımın metinden görsel dosyası | |
| `COMFYUI_WORKFLOW_REF` | takımın tek referanslı dosyası | Boş ya da `yok` verilirse referans kapanır |
| `COMFYUI_WORKFLOW_REF2` | takımın iki referanslı dosyası (`klein`) | `{{reference}}` ve `{{reference2}}` okur; `yok` iki karakterli çekimleri tek referansa indirir |
| `COMFYUI_VIDEO_WORKFLOW` | `comfyui/wan22-ti2v-5b.json` | Son çıktı için `comfyui/wan22-i2v-14b.json` |
| `COMFYUI_VIDEO_TIMEOUT_MS` | `1800000` | Bir klip için kuyruk dahil bekleme |
| `COMFYUI_VIDEO_FRAMES` | iş akışının `_defaults.frames`'i | Klip uzunluğu (kare); Wan için 4n+1 (49 = 3 sn, 81 = 5 sn, 16 fps) |
| `URETIM_GORSEL_SN`, `URETIM_KLIP_SN` | `30`, `420` | `--tahmin` için görsel ve 5 sn'lik klip başına saniye |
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

**Hızlı üretim:** `--hizli` (ya da `--video-kapsam onemli`) yalnızca her düğümün ilk çekimine ve `motion: "full"` çekimlere klip üretir; diğer çekimler görsel kalır ve oynatıcı onları kendisi yavaşça hareketlendirir. `--hizli` ayrıca klipleri 3 saniyeye indirir (`COMFYUI_VIDEO_FRAMES=49`; ortamda bir değer varsa ona dokunmaz). Pusula örneğinde 103 klip yerine 26 klip: tahmini süre 12 sa 55 dk'dan 2 sa 39 dk'ya iner. `--tahmin` yalnızca tahmini yazar, üretmez. Tahmin 8 GB'taki ölçümlere dayanır (görsel ~30 sn, 5 sn'lik klip ~7 dk); `URETIM_GORSEL_SN` ve `URETIM_KLIP_SN` ile değiştirilebilir.

`kitap uret <koşu> --gorsel comfyui --video comfyui`: önce görseller, sonra her çekimin görseli ilk kare olarak ComfyUI'ye yüklenir ve 5 saniyelik klip üretilir. Klip `assets/vid/shot/<düğüm>/<çekim>.<hash>.mp4` olur, çekimin `video` alanına yazılır; oynatıcı görselin yerine onu döngüde oynatır (hareket azaltma açıksa görsel kalır). Görseller daha önce üretildiyse `--gorsel threejs --video comfyui` yalnız klipleri üretir.

Hareketin tarifi çekimin `motionPrompt`'u (görsel yönetmen yazar). Yoksa `motion` alanından (`static`/`subtle`/`full`) ve görsel promptundan türetilir.

İş akışının `_defaults` anahtarı klip boyutunu, kare sayısını (Wan için 4n+1) ve fps'i verir; iş akışı dosyası değişince bunlar da değişir. Yer tutucular: `{{image}}` (LoadImage), `{{prompt}}`, `{{negative}}`, `{{seed}}`, `{{width}}`, `{{height}}`, `{{frames}}`, `{{fps}}`. Çıktıyı `SaveVideo` (ya da mp4/webm yazan başka bir düğüm) vermeli.

| Dosya | Model | VRAM | Klip |
| --- | --- | --- | --- |
| `wan22-ti2v-5b.json` (varsayılan) | Wan 2.2 TI2V 5B | 8 GB (ComfyUI kendi boşaltmasıyla) | 1280x704, 121 kare, 24 fps |
| `wan22-i2v-14b.json` | Wan 2.2 I2V 14B (yüksek + düşük gürültü) | 24 GB | 1280x720, 81 kare, 16 fps |
| `wan22-i2v-14b-gguf.json` | Wan 2.2 I2V 14B GGUF Q4_K_M + lightx2v 4 adım LoRA | 8 GB (denendi) | 832x480, 81 kare, 16 fps |

Model dosyaları (Hugging Face `Comfy-Org/Wan_2.2_ComfyUI_Repackaged`, metin kodlayıcı `Comfy-Org/Wan_2.1_ComfyUI_repackaged`, `split_files/` altında):

- 5B: `diffusion_models/wan2.2_ti2v_5B_fp16.safetensors`, `text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors`, `vae/wan2.2_vae.safetensors`
- 14B: `diffusion_models/wan2.2_i2v_high_noise_14B_fp8_scaled.safetensors`, `diffusion_models/wan2.2_i2v_low_noise_14B_fp8_scaled.safetensors`, aynı metin kodlayıcı, `vae/wan_2.1_vae.safetensors`

ComfyUI'de Templates > Video > "Wan 2.2 5B" şablonunu açmak eksik modelleri indirmeyi önerir; bu da aynı dosyaları kurar.

## Karakter tutarlılığı (FLUX.2 [klein] 4B, 8 GB)

Aynı karakterin her çekimde aynı yüzle görünmesi için önerilen kurulum. Hat önce her karakterin tam boy portresini üretir (`stil.json` `portrait`; yüz, saç ve kıyafet birlikte görünür), sonra her çekime, çekimde listelenen **ilk iki** karakterin portresini referans olarak verir. İstemin başına "The person from image 1 (Berk)…" gibi bir satır eklenir (`stil.json` `reference.one` / `reference.two`; `{1}`, `{2}` karakter adları). Karaktersiz çekimler ve kapak aynı modelle referanssız çizilir, böylece bütün görseller aynı elden çıkmış gibi durur. Klipler bu görselleri ilk kare aldığı için tutarlılık videoya da geçer.

```bat
set COMFYUI_GORSEL=klein
```

Modeller: `studio\uretim\klein-kur.cmd` çift tıklanınca ComfyUI'nin model klasörünü bulup eksikleri indirir. Elle (Z-Image kuruluysa metin kodlayıcı zaten var):

- `diffusion_models/flux-2-klein-4b-fp8.safetensors` (~4 GB): black-forest-labs/FLUX.2-klein-4b-fp8
- `text_encoders/qwen_3_4b.safetensors`: Comfy-Org/flux2-klein-4B (Z-Image ile aynı dosya)
- `vae/flux2-vae.safetensors`: Comfy-Org/flux2-dev, `split_files/vae/`

ComfyUI'nin FLUX.2 düğümlerini (`EmptyFlux2LatentImage`, `Flux2Scheduler`, `ReferenceLatent`) taşıyan bir sürümü gerekir; ComfyUI Templates'te "Flux.2 Klein 4B" görünüyorsa sürüm yeterlidir. 4 adım, CFG 1; olumsuz istem kullanılmaz (marka ve yazı yasağı `suffix`'te durmalı). Lisans Apache 2.0. Her referans ~0,6 MP'ye küçültülür; 8 GB'ta iki referanslı çekim tek referanslıdan biraz yavaştır.

Görsel yönetmeni çekimin `characters` listesine yalnızca yüzü görünen karakterleri, en önemlisini başa yazar; üçüncü ve sonraki karakterler referanssız kalır.

## 8 GB'ta gerçek deneme (RTX 4060 Laptop, 32 GB RAM, Windows)

Aralık ortasında bir oyunun tamamı (103 çekim) gerçek ComfyUI'de bu kurulumla üretildi: 108 görsel ve 103 klip, toplam yaklaşık 12,5 saat.

| İş | İş akışı | Süre |
| --- | --- | --- |
| Görsel (portre, kapak, çekim) | `comfyui/zimage-txt2img.json` (Z-Image Turbo, 8 adım) | ~27 sn |
| Klip (5 sn) | `comfyui/wan22-i2v-14b-gguf.json` | ~6,5-7 dk |

```bat
set COMFYUI_WORKFLOW=C:\yol\senaryodan-oyuna\studio\uretim\comfyui\zimage-txt2img.json
set COMFYUI_WORKFLOW_REF=yok
set COMFYUI_VIDEO_WORKFLOW=C:\yol\senaryodan-oyuna\studio\uretim\comfyui\wan22-i2v-14b-gguf.json
```

Yollar tam yazılmalı: değişkendeki göreli yol `studio/uretim`'e değil, komutun çalıştığı klasöre göre çözülür. Z-Image iş akışının referans girişi yok; `COMFYUI_WORKFLOW_REF=yok` verilmezse karakterli çekimler SDXL + IPAdapter iş akışına gider.

Gerekenler:

- Eklentiler: **ComfyUI-GGUF** (city96) ve **ComfyUI-VideoHelperSuite** (klip `VHS_VideoCombine` ile mp4 yazılır). Comfy Desktop'ta GGUF eklentisi `gguf` Python paketi olmadan yüklenmiyor: `<ComfyUI>\.venv\Scripts\python.exe -m pip install "gguf>=0.13.0"`.
- Görsel: `diffusion_models/z_image_turbo_bf16.safetensors`, `text_encoders/qwen_3_4b.safetensors`, `vae/ae.safetensors` (ComfyUI Templates > "Z-Image-Turbo" eksikleri indirir).
- Klip: `unet/Wan2.2-I2V-A14B-HighNoise-Q4_K_M.gguf` ve `LowNoise` (QuantStack/Wan2.2-I2V-A14B-GGUF), `loras/wan2.2_i2v_A14b_{high,low}_noise_lora_rank64_lightx2v_4step_1022.safetensors` (lightx2v/Wan2.2-Distill-Loras), `text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors`, `vae/wan_2.1_vae.safetensors`.
- Comfy Desktop şablondan indirilen modelleri `ComfyUI-Shared/models`'a koyabiliyor; ComfyUI onları görmüyorsa ComfyUI klasörüne o yolu gösteren bir `extra_model_paths.yaml` gerekir.

Notlar:

- Görsellerden kliplere geçerken görsel modeli ekran kartında kalırsa klip çok yavaşlıyor. Görseller ve klipler iki ayrı komutla üretilip araya bellek boşaltma konabilir: `kitap uret <koşu> --gorsel comfyui`, sonra `curl -X POST %COMFYUI_URL%/free -H "Content-Type: application/json" -d "{\"unload_models\":true,\"free_memory\":true}"`, sonra `kitap uret <koşu> --gorsel threejs --video comfyui`.
- Klipte modelin yalnız ~400 MB'ı kartta duruyor, gerisi RAM'den akıyor; güç modu ve fan hızı süreyi değiştirmiyor (ölçüldü, %1-3).
- Windows'ta "Animasyon efektleri" kapalıysa tarayıcı `prefers-reduced-motion` bildirir ve oynatıcı klipleri hiç oynatmaz, görsel kalır.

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

**Kadın ve çocuk sesleri:** Türkçe Piper seslerinin hepsi erkek. ffmpeg kuruluysa her replik karakterin `voice.tts.pitch`'ine (ya da `sesler.json`'daki `profiles.<kimlik>.pitch`'e) göre inceltilir ya da kalınlaştırılır, süre değişmez: 1.25 sesi yaklaşık dört yarım ton inceltir, bir kadın ya da çocuk karakteri ayırmaya yeter. Değer 0.75-1.35 arasına sıkıştırılır. ffmpeg yoksa perde değişmez.

Resmi listede (11.12.2026) yalnız `dfki` var; `fahrettin` ve `fettah` aynı dosya adlarıyla yukarıdaki aynalarda duruyor. `sesler.json` varsayılanı: anlatıcı `fahrettin`, diğer herkes `fettah`. Karaktere ayrı ses vermek için `profiles.<kimlik>.piper`; çok konuşmacılı bir model için `{"model": "ad", "speaker": 3}`. Hız: karakterin `voice.tts.rate`'i (yoksa eşlemedeki `rate`) `--length_scale = 1 / rate` olarak gider; 1 ise modelin kendi değeri kalır.

### Windows kurulumu

**Tek tıkla:** `studio\uretim\piper-kur.cmd` dosyasına çift tıklayın. Yönetici izni gerekmez. Python yoksa kurar, `%LOCALAPPDATA%\piper` altına piper-tts'i ve iki Türkçe modeli indirir, `PIPER_BIN` ve `PIPER_MODEL_DIR`'i ayarlar, ffmpeg yoksa kurmayı sorar ve bir deneme cümlesi seslendirir. Sonra yeni bir terminalde `kitap uret <koşu> --ses piper`.

Elle kurmak isterseniz:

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
