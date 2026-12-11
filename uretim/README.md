# Üretim katmanı: görsel ve ses dosyaları

`packages/uretim` aynı `game.json`'a gerçek dosyalar ekler. İlk testte görseller Three.js ile çizilir, sesler tarayıcı TTS'iyle okunur; burada seçilen sağlayıcı aynı oyunu dosyalı hale getirir.

| Bayrak | Değer | Ne yapar |
| --- | --- | --- |
| görsel | `threejs` | Dosya üretmez (varsayılan) |
| görsel | `comfyui` | Yerel ComfyUI (SDXL; IPAdapter varsa karakter tutarlılığı) |
| görsel | `api` | OpenAI images uyumlu HTTP API |
| ses | `browser` | Dosya üretmez (varsayılan) |
| ses | `say` | macOS `say`, Türkçe ses (Yelda), m4a; ücretsiz |
| ses | `elevenlabs` | ElevenLabs, `eleven_multilingual_v2`, mp3 |

Dosyalar `<oyun>/assets/img/…` ve `<oyun>/assets/voice/…` altına, `game.assets`'e göreli yol, `hash` ve sesler için `durationMs` ile yazılır. `assets/uretim.json` önbellektir: aynı istek (metin, ses, model, iş akışı, tohum, referans) ikinci kez gönderilmez.

## Bu klasör

- `stil.json`: her isteme eklenen ortak stil (`suffix`), olumsuz istem, boyutlar, portre şablonu (`{name}`, `{appearance}`, `{role}`), çekim ölçeği karşılıkları ve `seed`. `seed`'i değiştirmek bütün görselleri yeniden çizdirir.
- `sesler.json`: anlatıcı sesi ve profil → ses eşlemesi. `profiles` anahtarı karakter kimliği ya da `voice.profile` metninin aynısıdır. ElevenLabs için öncelik: karakterin `voice.providerVoice`'u, sonra bu eşleme, sonra `elevenlabs.defaultVoice`.
- `comfyui/sdxl-txt2img.json`: metinden görsel (portreler, kapak, karaktersiz çekimler).
- `comfyui/sdxl-ipadapter.json`: aynısı + karakter portresi referansı (karakterli çekimler).

## Ortam değişkenleri

| Değişken | Varsayılan | |
| --- | --- | --- |
| `KITAP_STUDIO` | `<repo>/studio` | Bu klasörün (`uretim/`) bulunduğu studio kökü; `produce({ configDir })` ile de verilebilir |
| `COMFYUI_URL` | `http://127.0.0.1:8188` | Başka makinedeki ComfyUI için `http://<ip>:8188` |
| `COMFYUI_WORKFLOW` | `comfyui/sdxl-txt2img.json` | |
| `COMFYUI_WORKFLOW_REF` | `comfyui/sdxl-ipadapter.json` | Boş verilirse referans kapanır |
| `COMFYUI_TIMEOUT_MS` | `600000` | Bir görsel için kuyruk dahil bekleme; aşılırsa iş kuyruktan silinir |
| `IMAGE_API_URL` | | `https://api.openai.com/v1` gibi taban ya da tam `/images/generations` |
| `IMAGE_API_KEY` | | `Authorization: Bearer` |
| `IMAGE_API_MODEL` | | ör. `gpt-image-1` |
| `IMAGE_API_SIZE_MODE` | openai.com için `openai`, diğerleri `exact` | `openai`: 1024x1024 / 1536x1024 / 1024x1536'ya yuvarlar |
| `ELEVENLABS_API_KEY` | | |
| `ELEVENLABS_API_URL` | `https://api.elevenlabs.io` | |

## ComfyUI kurulumu (RTX 5070 8 GB)

1. ComfyUI'yi kurun (Comfy Desktop ya da portable). Başka makinede çalışıyorsa `--listen 0.0.0.0` ile başlatın ve `COMFYUI_URL`'i o adrese verin.
2. Checkpoint: `models/checkpoints/` içine bir SDXL modeli koyun. İş akışları `sd_xl_base_1.0.safetensors` bekler; başka model (Juggernaut XL, RealVisXL vb.) kullanıyorsanız iki dosyadaki `"4".inputs.ckpt_name`'i değiştirin. 8 GB'ta SDXL fp16 1344x768 rahat çalışır; bellek yetmezse ComfyUI'yi `--lowvram` ile açın.
3. Karakter tutarlılığı için **ComfyUI_IPAdapter_plus** (cubiq) özel düğümünü ComfyUI Manager'dan kurun. `PLUS (high strength)` hazır ayarı şu dosyaları ister:
   - `models/ipadapter/ip-adapter-plus_sdxl_vit-h.safetensors`
   - `models/clip_vision/CLIP-ViT-H-14-laion2B-s32B-b79K.safetensors`
   Düğüm adları sürüme göre değişebilir; `curl $COMFYUI_URL/object_info/IPAdapterAdvanced` ile girişleri denetleyin. IPAdapter kurmak istemezseniz `COMFYUI_WORKFLOW_REF=` verin; çekimler referanssız üretilir.
4. Kendi iş akışınızı kullanmak için ComfyUI'de "Save (API)" ile dışa aktarın, metin/tohum/boyut/referans alanlarına `"{{prompt}}"`, `"{{negative}}"`, `"{{seed}}"`, `"{{width}}"`, `"{{height}}"`, `"{{reference}}"` yazın. Tek başına duran yer tutucu sayıya dönüşür (`"{{seed}}"` → `1234`). Çıktıyı bir `SaveImage` düğümü vermeli.

## ElevenLabs kurulumu

1. `ELEVENLABS_API_KEY`'i ortama verin (dosyaya yazmayın).
2. Türkçe okuyabilen sesleri seçip kimliklerini `sesler.json`'a yazın: anlatıcı için `narrator.elevenlabs`, karakterler için `profiles.<karakter_id>.elevenlabs` (ya da agent'ların yazdığı `voice.providerVoice`). Hiçbiri yoksa `elevenlabs.defaultVoice` kullanılır; o da yoksa üretim o replikte hata verir.
3. Model `eleven_multilingual_v2` (Türkçe destekli). Karakterin `voice.tts.rate`'i 1 değilse `voice_settings.speed` olarak gönderilir (0.7-1.2 arasına sıkıştırılır).

## macOS `say`

Türkçe ses `say -v '?' | grep tr_TR` ile görünmeli. Yoksa Sistem Ayarları > Erişilebilirlik > Seslendirilmiş İçerik > Sistem sesi > Sesleri Yönet'ten Yelda'yı indirin. Hız `voice.tts.rate × say.baseRate` (dakikada kelime).
