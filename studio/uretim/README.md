# Üretim katmanı: görsel ve ses dosyaları

`packages/uretim` aynı `game.json`'a gerçek dosyalar ekler. İlk testte görseller Three.js ile çizilir, sesler tarayıcı TTS'iyle okunur; burada seçilen sağlayıcı aynı oyunu dosyalı hale getirir.

| Bayrak | Değer | Ne yapar |
| --- | --- | --- |
| görsel | `threejs` | Dosya üretmez (varsayılan) |
| görsel | `comfyui` | Yerel ComfyUI. `COMFYUI_GORSEL` ile model: `klein9b` (FLUX.2 [klein] 9B, fotoğraf gerçekçi, iki karaktere kadar referanslı; 24 GB için önerilen), `klein` (aynısının 4B'si, 8 GB), `zimage`, `sdxl` (varsayılan, IPAdapter ile) |
| görsel | `api` | OpenAI images uyumlu HTTP API |
| görsel | `minimax` | MiniMax-H3-Image (MiniMax API, sunucuda). Karakterli çekimlerde portreler referans gider (`/v1/images/edits`), diğerleri `/v1/images/generations` |
| video | `yok` | Klip üretmez, oynatıcı görseli kendisi hareketlendirir (varsayılan) |
| video | `comfyui` + `COMFYUI_VIDEO_WORKFLOW=...\comfyui\minimax-h3-i2v.json` | MiniMax H3 yerel ComfyUI'de (0.49+, `MiniMaxH3ImageToVideo`): görsel ilk kare, ortam sesli klip; kare sayısı 17n+5, en az 124 (~5 sn), en çok 362. 24 GB kartta 5 sn ~6 dk. Konuşan klipler: `COMFYUI_LIPSYNC_WORKFLOW=...\comfyui\minimax-h3-konusma.json` (aşağıda "Konuşan klipler") |
| video | `minimax` | MiniMax-H3 (MiniMax API, sunucuda): çekimin görseli ilk kare, 4-15 sn ortam sesli klip; 4 sn'den kısa istenenler ffmpeg ile kısaltılır. Dudak senkronu deneysel, `MINIMAX_DUDAK=ac` ile |
| video | `comfyui` | Her çekimin görselini ilk kare alıp çekimin ekranda kaldığı kadar (3-10 sn) ortam sesli klip üretir; seslendirilen repliklere dudak senkronu klibi (LTX 2.5, aynı ComfyUI) |
| ses | `browser` | Dosya üretmez (varsayılan) |
| ses | `otomatik` | `ELEVENLABS_API_KEY` varsa `elevenlabs` (kredi harcar), yoksa `piper` |
| ses | `say` | macOS `say`, Türkçe ses (Yelda), m4a; ücretsiz |
| ses | `elevenlabs` | ElevenLabs `eleven_v4`, her karaktere ve anlatıcıya tasarlanmış ses, ses etiketleri, mp3 |
| ses | `piper` | Yerel Piper TTS (Windows/macOS/Linux), wav; ffmpeg PATH'teyse mp3; ücretsiz |

Dosyalar `<oyun>/assets/img/…` ve `<oyun>/assets/voice/…` altına, `game.assets`'e göreli yol, `hash` ve sesler için `durationMs` ile yazılır. `assets/uretim.json` önbellektir: aynı istek (metin, ses, model, iş akışı, tohum, referans) ikinci kez gönderilmez.

Metninde `{…}` yer tutucu olan replikler (`{ad}`, `{soz.d3|…}`) hiçbir sağlayıcıda seslendirilmez: oyuncunun adını önceden kaydedilmiş dosya söyleyemez, bu satırları oynatıcı okur. KK 6 bu replikler için "seslendirilmemiş" demez; daha önce üretilmiş eski ses varsa replikten ayrılır (`kitap uret` sonrası budama dosyayı siler).

## Hazırlık kontrolü

`./bin/kitap hazirlik` (`kitap uret`'in bayraklarıyla: `--gorsel comfyui --video comfyui --ses otomatik`) üretime başlamadan bu bilgisayarı denetler ve hata varsa 1 ile çıkar. Orkestratör hattı bununla açar, `windows\YENI-OYUN.cmd` ve `DEVAM.cmd` Claude'u çağırmadan önce çalıştırır; geçmezse hat başlamaz.

- Node, boş disk, Chrome/Edge (arayüz hakemi için), Claude Code
- ComfyUI'ye erişim, sürüm, ekran kartı, VRAM ve RAM, kuyrukta bekleyen iş
- Kullanılacak her iş akışının düğümleri ve model dosyaları, ComfyUI'nin kendi listesine göre (`/object_info`): eksik model adıyla ve hangi betiğin indirdiğiyle, alt klasöre konmuş model, tanınmayan düğüm (eski ComfyUI)
- ffmpeg; Piper ve ses modelleri; ElevenLabs anahtarı, kalan kredi ve boş ses yeri
- **Deneme üretimi** (ComfyUI kullanılıyorsa): bir portre, referanslı çekimler, tam boyutta **en uzun** klip (10 sn, belleğin en zorlandığı durum) ve bir dudak senkronu klibi. Ölçülen süreler `--tahmin`'e işlenir. ComfyUI, ekran kartı ya da iş akışları değişmedikçe tekrarlanmaz (`studio/runs/.hazirlik.json`); `--yeniden` zorlar, `--denemesiz` atlar.

`kitap uret` de başlarken aynı denetimin hızlı yarısını (deneme üretimi olmadan) yapar.

## Bu klasör

- `stil.json`: her isteme eklenen ortak stil (`suffix`), olumsuz istem, boyutlar, portre şablonu (`{name}`, `{appearance}`, `{role}`), çekim ölçeği karşılıkları ve `seed`. `seed`'i değiştirmek bütün görselleri yeniden çizdirir.
- `sesler.json`: anlatıcı sesi ve profil → ses eşlemesi. `profiles` anahtarı karakter kimliği ya da `voice.profile` metninin aynısıdır. ElevenLabs için öncelik: karakterin `voice.providerVoice`'u, sonra bu eşleme, sonra `elevenlabs.defaultVoice`. Piper için: `narrator.piper` / `profiles.<kimlik>.piper` / `profiles.<profil>.piper`, sonra `piper.defaultModel`.
- `comfyui/flux2-klein9b-txt2img.json`, `flux2-klein9b-ref.json`, `flux2-klein9b-ref2.json`: FLUX.2 [klein] 9B ile metinden görsel, bir ve iki karakter portresi referanslı görsel (`COMFYUI_GORSEL=klein9b`).
- `comfyui/flux2-klein-txt2img.json`, `flux2-klein-ref.json`, `flux2-klein-ref2.json`: aynıları 4B ile (`COMFYUI_GORSEL=klein`).
- `comfyui/ltx25-i2v-distilled.json`: LTX 2.5 ile görselden sesli klip (video varsayılanı). `comfyui/ltx25-a2v-distilled.json`: replik sesinden dudak senkronlu klip.
- `ltx-kur.cmd`: LTX 2.5 ve klein 9B modellerini indirir (Windows). `klein-kur.cmd`: klein 4B.
- `comfyui/sdxl-txt2img.json`: metinden görsel (portreler, kapak, karaktersiz çekimler).
- `comfyui/sdxl-ipadapter.json`: aynısı + karakter portresi referansı (karakterli çekimler).

## Ortam değişkenleri

| Değişken | Varsayılan | |
| --- | --- | --- |
| `KITAP_STUDIO` | `<repo>/studio` | Bu klasörün (`uretim/`) bulunduğu studio kökü; `produce({ configDir })` ile de verilebilir |
| `COMFYUI_URL` | `http://127.0.0.1:8188` | Başka makinedeki ComfyUI için `http://<ip>:8188` |
| `COMFYUI_GORSEL` | `sdxl` | Hazır iş akışı takımı: `klein9b`, `klein`, `zimage`, `sdxl`. Aşağıdaki üç değişken tek tek ezer. `windows\YENI-OYUN.cmd` `klein9b` verir |
| `COMFYUI_WORKFLOW` | takımın metinden görsel dosyası | |
| `COMFYUI_WORKFLOW_REF` | takımın tek referanslı dosyası | Boş ya da `yok` verilirse referans kapanır |
| `COMFYUI_WORKFLOW_REF2` | takımın iki referanslı dosyası (`klein9b`, `klein`) | `{{reference}}` ve `{{reference2}}` okur; `yok` iki karakterli çekimleri tek referansa indirir |
| `COMFYUI_VIDEO_WORKFLOW` | `comfyui/ltx25-i2v-distilled.json` | 8 GB'ta `comfyui/wan22-i2v-14b-gguf.json` |
| `COMFYUI_LIPSYNC_WORKFLOW` | `comfyui/ltx25-a2v-distilled.json` | `yok` dudak senkronunu kapatır (`--dudaksiz` ile aynı) |
| `COMFYUI_VIDEO_TIMEOUT_MS` | `1800000` | Bir klip için kuyruk dahil bekleme |
| `COMFYUI_VIDEO_FRAMES` | çekimin süresinden | Verilirse bütün klipler bu uzunlukta (kare); LTX için 8n+1 (73 = 3 sn, 121 = 5 sn, 24 fps), Wan için 4n+1 |
| `URETIM_GORSEL_SN`, `URETIM_KLIP_SN` | görsel `30` (`klein` 12, `klein9b` 20); klip iş akışının `_defaults.clipSeconds`'ı (LTX 360), yoksa `420` | `--tahmin` için görsel başına ve iş akışının varsayılan uzunluğundaki (LTX'te 5 sn) klip başına saniye |
| `FFMPEG_BIN` | `ffmpeg` | KK 5 için kliplerden kare çıkarır; Piper wav'ını mp3'e çevirir |
| `COMFYUI_TIMEOUT_MS` | `600000` | Bir görsel için kuyruk dahil bekleme; aşılırsa iş kuyruktan silinir |
| `IMAGE_API_URL` | | `https://api.openai.com/v1` gibi taban ya da tam `/images/generations` |
| `IMAGE_API_KEY` | | `Authorization: Bearer` |
| `IMAGE_API_MODEL` | | ör. `gpt-image-1` |
| `IMAGE_API_SIZE_MODE` | openai.com için `openai`, diğerleri `exact` | `openai`: 1024x1024 / 1536x1024 / 1024x1536'ya yuvarlar |
| `ELEVENLABS_API_KEY` | | |
| `ELEVENLABS_API_URL` | `https://api.elevenlabs.io` | |
| `PIPER_BIN` | `piper` | piper çalıştırılabilir dosyası; Windows'ta `piper.exe` PATH'teyse ad yeter, değilse tam yol (`C:\piper\venv\Scripts\piper.exe`) |
| `PIPER_MODEL_DIR` | `sesler.json` `piper.modelDir`, o da yoksa bu klasör | `.onnx` + `.onnx.json` modellerinin klasörü |

## Karakter LoRA'ları (Z-Image Turbo + AI Toolkit)

`COMFYUI_GORSEL=zimage-lora` ile görseller Z-Image Turbo'da, sahnedeki (en çok iki) karakterin LoRA'sı zincirlenerek ve tetik kelimeleri istemin başına yazılarak üretilir; portre resmi referans olarak gitmez. LoRA'ları `kitap lora <koşu> --tek` hazırlar (orkestratör 5. aşama 1b'de, "LORA HAZIR" diyene dek tekrarlar):

1. En çok çekimde görünen ana karakterler (`LORA_EN_COK`, varsayılan 6).
2. Her biri için `LORA_VERI_DIR/<karakter>/` (Windows: `C:\oyunork\egitim`): `ana.png` (yoksa FLUX.2 klein karakterin görünüşünden çizer; ChatGPT görseli kullanmak için buraya koyup veri görsellerini silin), sonra ondan 30 hareketli görsel (`LORA_GORSEL`; el sallama, yürüme, oturma, telefon, koşma... 6 farklı ortamda) ve her birine `<tetik>, <hareket>, <ortam>` etiketi (`.txt`).
3. AI Toolkit (`AI_TOOLKIT_DIR`, hocanın `D:\ai-toolkit`'i) ile Z-Image Turbo LoRA'sı: film-orkestrasyon'daki iş dosyasının aynısı (2000 adım `LORA_ADIM`, 512 px `LORA_COZUNURLUK`, rank 16, eğitim adaptörü v2, qfloat8). RTX 3090'da ~49 dk/karakter. Eğitimden önce ComfyUI'nin modelleri bellekten atılır (`/free`), ComfyUI açık kalır.
4. Çıktı `COMFY_LORA_DIR`'e kopyalanır ve `lora/loralar.json`'a yazılır; `kitap uret` bunu kendisi okur (`LORA_KAYIT`). LoRA gücü 0,8 (`LORA_GUC`, iki karakterde `LORA_GUC2`).

### Fotoğerçekçi SDXL (RealVisXL V5.0)

`COMFYUI_GORSEL=sdxl-lora` (Windows betikleri, AI Toolkit ve `models\checkpoints\RealVisXL_V5.0_fp16.safetensors` varsa kendisi seçer): LoRA'lar Z-Image yerine RealVisXL V5.0 üzerinde, 1024 px'te, rank 32 ile eğitilir (~35 dk/karakter); ana görsel de RealVisXL ile çizilir, 30 hareketlik veri yine klein ile. Görseller `realvisxl-txt2img/lora1/lora2.json` ile (30 adım, CFG 4.5, dpmpp_2m_sde karras, gerçekçilik olumsuz istemi; ardından 1,5 kat ayrıntı geçişi, denoise 0,4, ve istenen boyuta küçültme). Modeli `studio\uretim\realvisxl-kur.cmd` indirir (~7 GB). LoRA dosyaları `<tetik>-sdxl.safetensors`; Z-Image'dan geçen bir koşuda `kitap lora` eksik SDXL LoRA'larını eğitir, eğitim verisini yeniden kullanır.

## Konuşan klipler

Seslendirilen her replik için, konuşanın `close` ya da `medium` planından ayrı bir klip üretilir ve replik boyunca o oynar. İki tür iş akışı var:

- **Sesle sürüklenen** (`{{audio}}`; `ltx25-a2v-distilled.json`): model gerçek ses dosyasını dinler, dudaklar sese göre oynar.
- **Kendisi konuşan** (`{{line}}`; `minimax-h3-konusma.json`, MiniMax sunucusunda `MINIMAX_DUDAK=ac`): model sözleri kendisi söyler. H3'ün belgelenmiş bir "bu sese göre konuş" kipi yok; sözler `<d>[Turkish] …</d>` biçiminde verilir. Hat klipteki konuşmanın başını ve sonunu ffmpeg ile bulur, klibi keser ve hızını (0,7-1,45 kat) ayarlayarak gerçek sesin üstüne oturtur; klibin kendi sesi oyunda çalınmaz. Ham klipler `oyun/assets/ham/` altında kalır: ses yeniden üretilirse klip yeniden üretilmez, yalnızca yeniden oturtulur.

Bir yakın plan yalnızca konuşurken görünüyorsa onun ayrıca klibi üretilmez. 0,6 saniyeden kısa ve en uzun klipten uzun replikler konuşan klipsiz kalır.

**Ölçülmedi:** yerel H3'ün Türkçe ağız hareketinin kalitesi. `kitap hazirlik` deneme üretiminde bir konuşan klip yapar ve konuşma duyulup duyulmadığını yazar. H3'te en kısa klip 5,2 sn olduğu için kısa bir replik de ~6 dk sürer; toplamı `kitap uret … --tahmin` yazar.

Bir mekânın `setPrompt` tarifi (görsel yönetmenin `gorsel/genel.json` dosyası) o mekândaki her planın istemine eklenir; oda plandan plana aynı kalır.

## MiniMax H3

Görsel ve video MiniMax'in sunucusunda üretilir: ComfyUI, model dosyası ve güçlü ekran kartı gerekmez, her başarılı görsel ve her klip saniyesi hesaptan düşer. Kurulum: platform.minimax.io'da hesap, bakiye, **API Keys**'ten anahtar; Windows'ta `windows\minimax-anahtar.txt` (YENI-OYUN.cmd ve DEVAM.cmd okur), başka yerde `MINIMAX_API_KEY`.

| Değişken | Varsayılan | Ne |
|---|---|---|
| `MINIMAX_API_KEY` | (zorunlu) | API anahtarı |
| `MINIMAX_API_URL` | `https://api.minimax.io` | Çin hesapları: `https://api.minimaxi.com` |
| `MINIMAX_GORSEL_MODEL` | `MiniMax-H3-Image` | `MiniMax-H3-Image-Highspeed` daha hızlı |
| `MINIMAX_REFERANS` | `3` | Bir çekime referans giden en çok portre (API 16'ya kadar alır) |
| `MINIMAX_VIDEO_MODEL` | `MiniMax-H3` | 2K'yı yalnız `MiniMax-H3` (ve `MiniMax-H3-MG`) üretir; `MiniMax-H3-Max-Turbo` (ucuz, en çok 1080P, en az 5 sn) ya da `MiniMax-H3-Lite` için `MINIMAX_COZUNURLUK`'u da düşürün |
| `MINIMAX_COZUNURLUK` | `2K` | `480P`, `768P`, `1080P` (yalnız Max modelleri), `2K` (yalnız MiniMax-H3 ve H3-MG); model desteklemiyorsa üretim başlamadan hata verir |
| `MINIMAX_DUDAK` | kapalı | `ac`: konuşan yakın planlara dudak senkronu (deneysel; H3 sesi referans alıp konuşmayı kendisi üretir, oyun gerçek sesi çalar, klip sessiz oynar) |
| `MINIMAX_TIMEOUT_MS`, `MINIMAX_VIDEO_TIMEOUT_MS` | 10 dk, 30 dk | Görsel ve klip bekleme süresi |

Fiyat (liste, Aralık 2026): MiniMax-H3 2K saniyesi $0,13 (varsayılan), 768P $0,08; en az 4 sn faturalanır, 3 sn istenen klip 4 sn üretilip kısaltılır. `kitap uret ... --tahmin` kliplerin en çok tutarını yazar (önbellektekiler ücretsiz). Klipler aynı anda 2 tane üretilir. Olumsuz istem gönderilmez: model "no X"i X diye okur, görsel yönetmen istenmeyeni yerine geçecek somut tarifle yazar.

## ComfyUI kurulumu (RTX 5070 8 GB)

1. ComfyUI'yi kurun (Comfy Desktop ya da portable). Başka makinede çalışıyorsa `--listen 0.0.0.0` ile başlatın ve `COMFYUI_URL`'i o adrese verin.
2. Checkpoint: `models/checkpoints/` içine bir SDXL modeli koyun. İş akışları `sd_xl_base_1.0.safetensors` bekler; başka model (Juggernaut XL, RealVisXL vb.) kullanıyorsanız iki dosyadaki `"4".inputs.ckpt_name`'i değiştirin. 8 GB'ta SDXL fp16 1344x768 rahat çalışır; bellek yetmezse ComfyUI'yi `--lowvram` ile açın.
3. Karakter tutarlılığı için **ComfyUI_IPAdapter_plus** (cubiq) özel düğümünü ComfyUI Manager'dan kurun. `PLUS (high strength)` hazır ayarı şu dosyaları ister:
   - `models/ipadapter/ip-adapter-plus_sdxl_vit-h.safetensors`
   - `models/clip_vision/CLIP-ViT-H-14-laion2B-s32B-b79K.safetensors`
   Düğüm adları sürüme göre değişebilir; `curl $COMFYUI_URL/object_info/IPAdapterAdvanced` ile girişleri denetleyin. IPAdapter kurmak istemezseniz `COMFYUI_WORKFLOW_REF=` verin; çekimler referanssız üretilir.
4. Kendi iş akışınızı kullanmak için ComfyUI'de "Save (API)" ile dışa aktarın, metin/tohum/boyut/referans alanlarına `"{{prompt}}"`, `"{{negative}}"`, `"{{seed}}"`, `"{{width}}"`, `"{{height}}"`, `"{{reference}}"` yazın. Tek başına duran yer tutucu sayıya dönüşür (`"{{seed}}"` → `1234`). Çıktıyı bir `SaveImage` düğümü vermeli.

## Video (görselden klip)

`kitap uret <koşu> --gorsel comfyui --video comfyui`: önce görseller, sonra her çekimin görseli ilk kare olarak ComfyUI'ye yüklenir ve klip üretilir. Klip `assets/vid/shot/<düğüm>/<çekim>.<hash>.mp4` olur, çekimin `video` alanına yazılır; oynatıcı görselin yerine onu oynatır (hareket azaltma açıksa görsel kalır). Görseller daha önce üretildiyse `--gorsel threejs --video comfyui` yalnız klipleri üretir.

**Klip süresi metinden gelir.** Bir çekim, kendisine bağlı parçaların okunma süresi kadar ekranda kalır (Türkçe ~13 harf/sn, parça arası 0,6 sn; seçenek sonuçları ve keşif noktaları kendi çekimlerinin süresine eklenir, en uzun dal sayılır). Klip bu süreye yuvarlanır, en az 3, en çok 10 sn. Ses dosyası değil metin ölçüldüğü için ses sağlayıcısını değiştirmek klipleri yeniden ürettirmez. Daha uzun çekimde oynatıcı klibin son karesinde durur.

**Ortam sesi.** LTX 2.5 görüntüyle birlikte ses de üretir. İstem konuşma ve müziği yasaklar, `motionPrompt`'un son cümlesindeki ortam sesini (yağmur, uzak vapur düdüğü) ister. Oynatıcı bu sesi anlatımın altında kısık çalar (%35); ses kapalıysa ya da tarayıcı sesli oynatmayı reddederse klip sessiz oynar.

**Dudak senkronu.** Ses dosyası üretildiyse (`--ses` tarayıcı dışında) ve bir replik, konuşanın listede olduğu `close` ya da `medium` çekimine düşüyorsa, o çekimin görseli ve repliğin sesiyle ayrı bir klip üretilir (`ltx25-a2v-distilled.json`): ses modele "donmuş" verilir, model yalnızca dudakları ve yüzü ona göre oynatır; klip süresi sesin süresidir (KK 6 400 ms'ten fazla sapmayı hata sayar). Klip `vid/lip/<düğüm>/<parça>` olur, replik ekrandayken çekim klibinin yerine sessiz oynar (konuşmayı replik dosyası verir). Yalnız sesi duyulan karakterler, `{ad}` gibi yer tutuculu replikler ve 1 sn'den kısa ya da 10 sn'den uzun sesler atlanır. `--dudaksiz` kapatır.

**KK 5 kareleri.** Klip üretildiyse `kitap uret` her klibin başından, ortasından ve sonundan birer kare çıkarır (`kk5/kareler.json`, ffmpeg gerekir); KK 5 yüz kayması, eriyen el ve nesneleri bunlarda arar.

**Hızlı üretim:** `--hizli` (ya da `--video-kapsam onemli`) yalnızca her düğümün ilk çekimine ve `motion: "full"` çekimlere klip üretir; diğer çekimler görsel kalır ve oynatıcı onları kendisi yavaşça hareketlendirir. `--hizli` ayrıca klipleri en çok 3 sn'ye indirir. `--tahmin` yalnızca tahmini yazar, üretmez. Örnek koşularla tahmin (`klein9b` + LTX 2.5, Piper seslerle dudak senkronu dahil; **24 GB'ta ölçülmedi**, oranlar tahmin):

| Örnek | Tam | `--hizli` |
| --- | --- | --- |
| 10 düğüm (`terk-edilmis-bir-deniz`) | 52 görsel, 47 klip + 10 dudak, 8,5 dk video: ~9 sa 50 dk | 12 klip + 10 dudak: ~2 sa |
| 25 düğüm (`oyun-oynamayi-cok-seven`) | 108 görsel, 103 klip + 12 dudak, 17 dk video: ~19 sa 45 dk | 26 klip + 12 dudak: ~3 sa 5 dk |

İlk koşuda bir kaç klibin gerçek süresine bakıp `URETIM_KLIP_SN`'yi düzeltin (5 sn'lik 1920×1088 klip başına saniye).

Hareketin tarifi çekimin `motionPrompt`'u (görsel yönetmen yazar: kamera, sırayla olanlar, ortam sesi). Yoksa `motion` alanından (`static`/`subtle`/`full`) ve görsel promptundan türetilir.

İş akışının `_defaults` anahtarı klip boyutunu, varsayılan kare sayısını, kare adımını (`frameStep`; LTX 8, Wan 4), en çok kareyi (`maxFrames`), fps'i, ses üretip üretmediğini (`audio`) ve tahmin oranını (`clipSeconds`) verir. Yer tutucular: `{{image}}` (LoadImage), `{{prompt}}`, `{{negative}}`, `{{seed}}`, `{{width}}`, `{{height}}`, `{{base_width}}`, `{{base_height}}` (iki aşamalı akışta ilk aşamanın yarı boyutu), `{{frames}}`, `{{fps}}`; dudak senkronu akışında ayrıca `{{audio}}` (LoadAudio) ve `{{duration}}` (sn). Çıktıyı `SaveVideo` (ya da mp4/webm yazan başka bir düğüm) vermeli.

### LTX 2.5 (24 GB, varsayılan)

Resmi iki aşamalı damıtılmış şablonun (Lightricks/ComfyUI-LTXVideo `example_workflows/2.5`) API biçimi: 960×544'te 8 adım, gizli uzayda 2× büyütme, 1920×1088'de 3 adım; CFG 1, olumsuz istem kullanılmaz. 24 fps, klip en çok 241 kare (10 sn). ComfyUI'nin LTX 2.5 düğümlerini (`LTXVLatentUpsampler`, `LTXVAudioVAEDecode`, `LTXVImgToVideoInplace`) taşıyan güncel bir sürümü gerekir; eklenti gerekmez.

Kurulum: Hugging Face'te iki lisansı onaylayın (LTX-2.5 ve FLUX.2-klein-9b-fp8 sayfalarında "Agree"), bir "Read" token alın, `studio\uretim\ltx-kur.cmd`'yi çift tıklayın. Betik model klasörünü bulur, token'ı sorar (ya da `HF_TOKEN`), eksik ve yarım dosyaları indirir, ComfyUI'nin LTX 2.5 düğümlerini tanıyıp tanımadığını söyler.

| Dosya (model klasöründe) | Kaynak | Boyut |
| --- | --- | --- |
| `diffusion_models/ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors` | Lightricks/LTX-2.5 | 21,5 GB |
| `text_encoders/gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors` | Lightricks/LTX-2.5 | 15,4 GB |
| `vae/ltx-2.5-video-vae-bf16.safetensors` | Lightricks/LTX-2.5 | 1,5 GB |
| `vae/ltx-2.5-audio-vae-bf16.safetensors` | Lightricks/LTX-2.5 | 0,4 GB |
| `latent_upscale_models/ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors` | Lightricks/LTX-2.5 | 1,0 GB |
| `diffusion_models/flux-2-klein-9b-fp8.safetensors` | black-forest-labs/FLUX.2-klein-9b-fp8 | 9,4 GB |
| `text_encoders/qwen_3_8b_fp8mixed.safetensors` | Comfy-Org/Flux-2-Klein-9B | 8,7 GB |
| `vae/flux2-vae.safetensors` | Comfy-Org/Flux-2-Klein-9B | 0,3 GB |

Toplam ~58 GB disk. Bellek: dönüştürücü (21,5 GB) ve metin kodlayıcı (15,4 GB) kartta aynı anda durmaz; ComfyUI metni kodlayıp kodlayıcıyı RAM'e alır, sonra dönüştürücüyü yükler. Bu yüzden sistem belleği en az 48 GB, tercihen 64 GB olmalı (tahmin). Bellek yetmezse (out of memory) ComfyUI'yi `--reserve-vram 2` ile başlatın; o da yetmezse `COMFYUI_VIDEO_FRAMES=121` ile klipleri 5 sn'ye sabitleyin.

Lisanslar: LTX-2.x Community License (yıllık geliri 10 milyon doları bulan kuruluşlar ticari kullanım için ayrıca lisans almalı; altındakiler için serbest, ayrıntı `github.com/Lightricks/LTX-2/blob/main/LICENSE-2_x`). FLUX.2 [klein] 9B **FLUX Non-Commercial License**: bu modelle üretilen görselleri içeren oyun ticari olarak satılacaksa 4B'ye (`COMFYUI_GORSEL=klein`, Apache 2.0) geçin ya da BFL'den lisans alın.

### Wan 2.2 (8 GB, eski)

| Dosya | Model | VRAM | Klip |
| --- | --- | --- | --- |
| `wan22-ti2v-5b.json` | Wan 2.2 TI2V 5B | 8 GB (ComfyUI kendi boşaltmasıyla) | 1280x704, 121 kare, 24 fps |
| `wan22-i2v-14b.json` | Wan 2.2 I2V 14B (yüksek + düşük gürültü) | 24 GB | 1280x720, 81 kare, 16 fps |
| `wan22-i2v-14b-gguf.json` | Wan 2.2 I2V 14B GGUF Q4_K_M + lightx2v 4 adım LoRA | 8 GB (denendi) | 832x480, 81 kare, 16 fps |

Wan ses üretmez ve dudak senkronu iş akışı yoktur: `COMFYUI_LIPSYNC_WORKFLOW=yok` verin. Model dosyaları (Hugging Face `Comfy-Org/Wan_2.2_ComfyUI_Repackaged`, metin kodlayıcı `Comfy-Org/Wan_2.1_ComfyUI_repackaged`, `split_files/` altında):

- 5B: `diffusion_models/wan2.2_ti2v_5B_fp16.safetensors`, `text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors`, `vae/wan2.2_vae.safetensors`
- 14B: `diffusion_models/wan2.2_i2v_high_noise_14B_fp8_scaled.safetensors`, `diffusion_models/wan2.2_i2v_low_noise_14B_fp8_scaled.safetensors`, aynı metin kodlayıcı, `vae/wan_2.1_vae.safetensors`

ComfyUI'de Templates > Video > "Wan 2.2 5B" şablonunu açmak eksik modelleri indirmeyi önerir; bu da aynı dosyaları kurar.

## Karakter tutarlılığı (FLUX.2 [klein])

24 GB'ta 9B (`COMFYUI_GORSEL=klein9b`, `ltx-kur.cmd` indirir; ten, kumaş ve ışıkta 4B'den belirgin gerçekçi), 8 GB'ta 4B (`COMFYUI_GORSEL=klein`). İş akışları aynı; yalnız model ve metin kodlayıcı dosyaları değişir (9B: `qwen_3_8b_fp8mixed`, 4B: `qwen_3_4b`). Aşağıdaki kurulum notları 4B içindir.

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

`--ses otomatik` (Windows betiklerinin varsayılanı) `ELEVENLABS_API_KEY` tanımlıysa ElevenLabs'ı, değilse yerel Piper'ı kullanır: anahtarı eklemek kredi harcamaya başlatır, silmek ücretsiz yerel sese döndürür. Üretilen sesler önbellekte kalır; sağlayıcı değişince replikler yeniden seslendirilir, klipler değişmez (dudak senkronu klipleri yeni sese göre yeniden üretilir).

1. `ELEVENLABS_API_KEY`'i ortama verin (dosyaya yazmayın).
2. **Ses tasarımı (varsayılan):** ses yönetmeni her karakter ve anlatıcı için İngilizce bir ses tarifi yazar (`voice.design`, `meta.narratorVoice.design`). Üretimin başında, elle ses kimliği verilmemiş her konuşan için tarif `eleven_ttv_v4` ile sese çevrilir (örnek metin karakterin kendi replikleri; tohum karakterden gelir, aynı tarif aynı sesi verir) ve hesabınıza `<koşu>-<karakter>` adıyla kaydedilir. Kimlikler `assets/elevenlabs-sesler.json`'da durur; tarif değişmedikçe yeniden tasarlanmaz. Anlatıcının tarifi yoksa `sesler.json` `elevenlabs.narratorDesign` kullanılır. Tasarımı kapatmak için `elevenlabs.design: false`.
3. Elle ses seçmek isterseniz kimliği `sesler.json`'a yazın: anlatıcı için `narrator.elevenlabs`, karakterler için `profiles.<karakter_id>.elevenlabs` (ya da `voice.providerVoice`). Elle verilen kimlik tasarımdan önce gelir. Hiçbiri yoksa `elevenlabs.defaultVoice`, o da yoksa üretim o replikte hata verir.
4. Model `eleven_v4` (Türkçe destekli). Ses yönetmeni seyrek de olsa repliklere söyleyiş etiketi koyabilir (`[whispers]`, `[sighs]`); etiket metnin önüne eklenip okunur, ekranda görünmez. Karakterin `voice.tts.rate`'i 1 değilse `voice_settings.speed` olarak gönderilir (0.7-1.2 arasına sıkıştırılır).

Kredi okunan harf sayısıyla harcanır; etiketler de metne dahildir. Ses tasarımı karakter başına bir kez önizleme üretir ve o da kredi harcar. Harf başı fiyat modele göre değişir; ElevenLabs'ın fiyat sayfasına bakın.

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

**Tek tıkla:** `studio\uretim\piper-kur.cmd` dosyasına çift tıklayın. Yönetici izni gerekmez. Python yoksa kurar, `%LOCALAPPDATA%\piper` altına piper-tts'i ve iki Türkçe modeli indirir, `PIPER_BIN` ve `PIPER_MODEL_DIR`'i ayarlar, ffmpeg yoksa kurar ve bir deneme cümlesi seslendirir. Sonra yeni bir terminalde `kitap uret <koşu> --ses piper`.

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
