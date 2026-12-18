# Windows'ta tek tıkla oyun

Bu klasördeki dosyalar, sistemi Windows'ta **terminal açmadan** kurar ve çalıştırır. Hepsi çift tıklanarak açılır; uzaktan (Claude ile ekran paylaşımında) ya da kimse başında değilken de çalışır. 18.12.2026'da Windows 11 + RTX 4060 Laptop (8 GB) üzerinde baştan sona denendi.

## Bir kez: kurulum

1. **`KURULUM.cmd`**: Node.js yoksa ya da eskiyse taşınabilir sürümü `.node\` klasörüne indirir, `npm ci`, oynatıcı derlemesi ve testler. Günlük: `windows\kurulum-log.txt`.
2. **`studio\uretim\klein-kur.cmd`**: FLUX.2 [klein] 4B modellerini ComfyUI'nin model klasörüne indirir (~4,3 GB; Z-Image kuruluysa metin kodlayıcı zaten var).
3. **`studio\uretim\piper-kur.cmd`**: ücretsiz Türkçe ses (Piper), iki model ve ffmpeg. Yönetici izni gerekmez.
4. **`CLAUDE-GIRIS.cmd`**: Claude Code'u kurar ve bir kez açar. Giriş elle yapılır: tema için Enter, Claude hesabı, tarayıcıda Authorize, klasöre güven sorusuna Yes.

## Her oyun

1. Comfy Desktop'u aç.
2. `fikir.txt` dosyasına fikri tek satır yaz.
3. **`YENI-OYUN.cmd`**: Claude Code orkestratörü (`claude -p`) hattı baştan sona yürütür. Görseller FLUX.2 klein ile (karakter tutarlılığı), klipler hızlı modda (`--hizli`), sesler Piper ile üretilir. Pencere açık kalmalı.
   - İlerleme: `oyun-log.jsonl` (her adım), `oyun-durum.txt` (başlangıç ve bitiş).
4. Kesinti olursa **`DEVAM.cmd`**: Kullanım sınırı dolduysa sıfırlandıktan sonra, bilgisayar ya da pencere kapandıysa yeniden açınca. Claude Code aynı konuşmayı sürdürür (`--continue`). Üretim önbellekten devam eder, biten görsel, ses ve klipler yeniden yapılmaz.
5. Oyun `studio\runs\<koşu>\oyun\` klasöründe. Yerelde oynamak için `studio\bin\kitap.cmd oyna <koşu>`. Yayın için bu klasör ve derlenmiş oynatıcı, herhangi bir statik barındırıcıya (Netlify vb.) yüklenir.

## Denemeden notlar

- **Süre:** "Son vapur" (hızlı uzunluk, 5 sahnelik oynanış, 3 son) yaklaşık 2 saat Claude çalışması ve ~1,5 saat üretimle çıktı. Üretim 46 görsel, 104 ses ve 10 klipten oluşuyordu. KK 5 ve Onay 4'ün düzelttirdiği sahneler yeniden üretildi.
- **Kullanım sınırı:** Claude Pro'da bir oyun 5 saatlik kullanım sınırını doldurabilir. Sınır sıfırlanınca `DEVAM.cmd`.
- **Uzun komutlar:** `studio\.claude\settings.json` içindeki `BASH_MAX_TIMEOUT_MS` (3 saat), uzun `kitap uret` komutunun 10 dakikada kesilmesini önler. Gözetimsiz oturumlarda arka plandaki komutların süre sınırı da bu değeri izler.
