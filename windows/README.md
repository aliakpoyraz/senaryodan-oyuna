# Windows'ta tek tıkla oyun

Bu klasördeki dosyalar, sistemi Windows'ta **terminal açmadan** kurar ve çalıştırır. Hepsi çift tıklanarak açılır; uzaktan (Claude ile ekran paylaşımında) ya da kimse başında değilken de çalışır. 18.12.2026'da Windows 11 + RTX 4060 Laptop (8 GB) üzerinde baştan sona denendi.

## Bir kez: kurulum

1. **`KURULUM.cmd`**: Node.js yoksa ya da eskiyse taşınabilir sürümü `.node\` klasörüne indirir, `npm ci`, oynatıcı derlemesi ve testler. Günlük: `windows\kurulum-log.txt`.
2. **Üretim yolu** (`YENI-OYUN.cmd` kendisi seçer, `URETIM` ortam değişkeniyle de seçilir):
   - **yerel** (`minimax-anahtar.txt` yoksa): bu bilgisayardaki ComfyUI. Video **MiniMax H3** (`studio\uretim\comfyui\minimax-h3-i2v.json`; ComfyUI 0.49+ ve H3 modelleri, ~42 GB, 24 GB kart), görsel FLUX.2 klein 4B (`studio\uretim\klein-kur.cmd`, ~4,3 GB). Ücretsiz; RTX 3090'da 5 sn'lik klip ~6 dk. Her replik için konuşanın o sözü söylediği ayrı bir klip de üretilir (`minimax-h3-konusma.json`, aynı modeller; ffmpeg gerekir; kapatmak için `COMFYUI_LIPSYNC_WORKFLOW=yok`). Comfy Desktop açık olmalı.
   - **minimax** (`minimax-anahtar.txt` varsa): MiniMax'in sunucusu, aşağıda.
   - **Karakter LoRA'ları:** `D:\ai-toolkit` varsa yerel yolda görseller Z-Image Turbo + karakter LoRA'larıyla üretilir (`COMFYUI_GORSEL=zimage-lora`). Hat hikâyeden sonra her ana karakter için 30 etiketli görseli `C:\oyunork\egitim\<karakter>` klasörüne yazar ve LoRA'yı eğitir (~50 dk/karakter). Ayrıntı: `studio\uretim\README.md`.
   - **ElevenLabs:** `elevenlabs-anahtar.txt` (tek satır anahtar) varsa sesler ElevenLabs'ten gelir, yoksa Piper.
   **MiniMax anahtarı:** görseller ve klipler MiniMax H3 ile MiniMax'in sunucusunda üretilir; ComfyUI, model indirme ve güçlü ekran kartı gerekmez. platform.minimax.io'da hesap açın, bakiye yükleyin, **API Keys**'ten anahtar alın ve bu klasörde **`minimax-anahtar.txt`** adlı bir dosyaya tek satır olarak yapıştırın (dosya git'e gitmez). Klipler 2K üretilir. Ücret: klip saniyesi ~$0,13 (en az 4 sn), görseller ayrıca; bir oyunun tutarını `kitap uret ... --tahmin` yazar. Ayarlar (isteğe bağlı ortam değişkenleri): `MINIMAX_COZUNURLUK` (480P, 768P, 1080P, 2K; varsayılan 2K), `MINIMAX_VIDEO_MODEL` (varsayılan MiniMax-H3; daha ucuzu MiniMax-H3-Max-Turbo, 2K üretmez), `MINIMAX_DUDAK=ac` (dudak senkronu, deneysel).
   - ComfyUI ile yerelde üretmek isterseniz (eski yol): **`studio\uretim\ltx-kur.cmd`** (24 GB kart): LTX 2.5 (sesli klip, dudak senkronu) ve FLUX.2 [klein] 9B (gerçekçi görsel) modellerini ComfyUI'nin model klasörüne indirir (~58 GB). Önce Hugging Face'te iki lisansı onaylayıp bir token alın; betik sorar. Ayrıntı: `studio\uretim\README.md` "LTX 2.5". 8 GB kartta bunun yerine `klein-kur.cmd` (4B, ~4,3 GB) ve `YENI-OYUN.cmd`'den önce `set COMFYUI_GORSEL=klein`, `set COMFYUI_VIDEO_WORKFLOW=...\wan22-i2v-14b-gguf.json`, `set COMFYUI_LIPSYNC_WORKFLOW=yok`.
3. **`studio\uretim\piper-kur.cmd`**: ücretsiz Türkçe ses (Piper), iki model ve ffmpeg. Yönetici izni gerekmez. ElevenLabs kullanılacaksa ayrıca `ELEVENLABS_API_KEY` kullanıcı ortam değişkeni olarak tanımlanır; tanımlıysa ses ElevenLabs'tan gelir (kredi harcar), değilse Piper okur.
4. **`CLAUDE-GIRIS.cmd`**: Claude Code'u kurar ve bir kez açar. Giriş elle yapılır: tema için Enter, Claude hesabı, tarayıcıda Authorize, klasöre güven sorusuna Yes.

## Her oyun

1. `fikir.txt` dosyasına fikri tek satır yaz.
2. **`YENI-OYUN.cmd`**: önce `kitap hazirlik` bu bilgisayarı denetler (MiniMax anahtarı, ses, ffmpeg, tarayıcı). Bir şey eksikse hat hiç başlamaz, pencerede HATA satırı ve çözümü yazar. Geçerse Claude Code orkestratörü (`claude -p`) hattı baştan sona yürütür. Görseller MiniMax-H3-Image ile (her çekime içindeki karakterlerin portreleri referans olarak gider, yüzler ve kıyafetler tutarlı kalır), her çekime MiniMax-H3 ile ortam sesli klip, sesler `--ses otomatik` ile (anahtar varsa ElevenLabs, yoksa Piper) üretilir. Acele ya da bütçe kısıtı varsa `fikir.txt`'ye "hızlı" yazın: yalnızca önemli çekimler klip olur. Pencere açık kalmalı.
   - İlerleme: `oyun-log.jsonl` (her adım), `oyun-durum.txt` (başlangıç ve bitiş).
3. Kesinti olursa **`DEVAM.cmd`**: Kullanım sınırı dolduysa sıfırlandıktan sonra, bilgisayar ya da pencere kapandıysa yeniden açınca. Claude Code aynı konuşmayı sürdürür (`--continue`). Üretim önbellekten devam eder, biten görsel, ses ve klipler yeniden yapılmaz.
4. Oyun `studio\runs\<koşu>\oyun\` klasöründe. Yerelde oynamak için `studio\bin\kitap.cmd oyna <koşu>`. Yayın için `studio\bin\kitap.cmd paket <koşu>`: `studio\runs\<koşu>\yayin\` klasörüne oynatıcıyı ve oyunu birlikte yazar; bu klasörün tamamını Netlify'da **Deploys** sekmesine sürükleyip bırakın. Oynatıcı değiştiyse (ör. geçiş düzeltmeleri) komut onu kendiliğinden yeniden derler.

## Yayındaki oyunu onarma: `ONAR.cmd`

Bitmiş bir oyunda geçişler kopuk, diyalog az, konuşan ekranda değil ya da boş planlar tekrar ediyorsa oyunu baştan üretmeyin:

1. Depoyu güncelleyin (GitHub Desktop: **Pull origin**).
2. **`ONAR.cmd`**. En son bitmiş oyunu onarır; başka bir oyun için `windows\onar.txt` dosyasına koşu adını (`studio\runs` altındaki klasör adı) yazın.
3. Hikâye ve yapı kalır. Yalnızca bozuk sahneler yeniden yazılır; değişmeyen planların görseli ve klibi yeniden üretilmez. Üretim iki aşamalıdır: önce bozuk sahnelerin eksik planları üretilir ve `yayin\` klasörü hazır olur; sonra her replik için konuşan klip üretilir (klip başına ~6-9 dk, toplamda ilk aşamadan çok daha uzun) ve `yayin\` yenilenir. İkinci aşamayı istemiyorsanız `ONAR.cmd`'den önce `COMFYUI_LIPSYNC_WORKFLOW=yok` ayarlayın. Her aşama başlamadan süresi yazılır. Başında durmanız gerekmez: Claude kullanım sınırı dolarsa pencere 20 dakikada bir yeniden dener ve kaldığı yerden sürer. Bilgisayarın uyku modunu kapatın. Bilgisayar yeniden başlarsa ya da pencere kapanırsa aynı dosyayı yeniden çalıştırın: `kitap durum` hangi adımda kaldığını bilir, biten görsel ve klipler önbellekten gelir.
4. Sonuç `studio\runs\<koşu>\yayin\`. Önceki oyunun `game.json`'u `onarim\` klasöründe durur.

**İlk seferde bir replikle deneyin.** Yerel H3'ün Türkçe konuşması bu projede henüz ölçülmedi. `kitap hazirlik` kısa bir konuşan klip üretip klipte konuşma duyulup duyulmadığını yazar; ağız hareketi kötüyse `set COMFYUI_LIPSYNC_WORKFLOW=yok` ile konuşan klipleri kapatıp onarımı öyle sürdürün: planlar yine konuşanın yüzünü gösterir.

Yalnızca oynatıcıyı (yumuşak geçişler) güncellemek isterseniz üretim gerekmez: `studio\bin\kitap.cmd paket <koşu>` ve klasörü yeniden yükleyin.

## Denemeden notlar

- **Süre:** "Son vapur" (hızlı uzunluk, 5 sahnelik oynanış, 3 son) yaklaşık 2 saat Claude çalışması ve ~1,5 saat üretimle çıktı. Üretim 46 görsel, 104 ses ve 10 klipten oluşuyordu. KK 5 ve Onay 4'ün düzelttirdiği sahneler yeniden üretildi.
- **Kullanım sınırı:** Claude Pro'da bir oyun 5 saatlik kullanım sınırını doldurabilir. Sınır sıfırlanınca `DEVAM.cmd`.
- **Uzun komutlar:** `studio\.claude\settings.json` içindeki `BASH_MAX_TIMEOUT_MS` (3 saat), uzun `kitap uret` komutunun 10 dakikada kesilmesini önler. Gözetimsiz oturumlarda arka plandaki komutların süre sınırı da bu değeri izler.
