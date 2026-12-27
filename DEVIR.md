# Devir notu

Son güncelleme: 27.12.2026. Projeyi devralan ekip için: nerede ne var, nasıl kurulur, hangi işler açık.

## Kısaca

Kullanıcı kısa bir senaryo fikri yazar; Claude Code'un ajan ekibi bu fikirden seçimli, dallanan, görselli (isteğe bağlı videolu ve sesli) bir oyun çıkarır. Akışı yöneten orkestratör `studio/CLAUDE.md`'dir; ajanlar `studio/.claude/agents/*.md`. Bir ajanın çıktısı geçerli mi, değil mi, buna model değil kod karar verir: `studio/bin/kitap` (kaynağı `packages/kitap`). Oyun biçimi, motor, kapılar ve oynatıcı `packages/` altında, hepsi TypeScript.

Ayrıntılı anlatım [README.md](README.md)'de. Eski plan ve tasarım gerekçeleri [PLAN.md](PLAN.md)'de; o dosya 05.12 tarihli, bazı maddeleri aşıldı (aşağıya bakın).

## Klasörler

| Yer | Ne |
| --- | --- |
| `studio/` | Orkestratör. Claude Code burada açılır. |
| `studio/CLAUDE.md` | Beş aşamalı akış: hikâye, yapı, içerik, görsel ve ses planı, üretim ve yayın. |
| `studio/.claude/agents/` | 22 ajan. Her biri koşu klasöründen okur, JSON yazar. |
| `studio/schemas/` | Ajanların çıktı sözleşmeleri. Elle düzenlenmez, `npm run semalar` üretir. |
| `studio/uretim/` | ComfyUI iş akışları, stil ve ses eşlemesi. Ayrıntı: `studio/uretim/README.md`. |
| `studio/ornek-kosular/` | Aralık başındaki dört koşu. Çıktının neye benzediğini görmek için. |
| `packages/schema` | `game.json` biçimi (Zod). |
| `packages/engine` | Oyun mantığı; tarayıcıda da çalışır. |
| `packages/gates` | Kod kapıları (KK 2, KK 3, bot testi). |
| `packages/kitap` | `kitap` komutu: koşu açar, denetler, derler, üretir, oynatır. |
| `packages/player` | Three.js oynatıcı. |
| `packages/uretim` | Görsel, video ve ses sağlayıcıları. |
| `docs/prototip/altyazi/` | Altyazı ve seçim kutusu prototipi (`python3 build.py` ile kareler gömülür). |

## Kurulum

Gerekenler: Node.js 22+, Claude Code (abonelikle giriş yapılmış), Chrome ya da Edge (arayüz kapısı ekran görüntüsü alıyor), internet (Google Fonts indiriliyor). Görsel ve video için ComfyUI.

```sh
git clone <bu repo>
cd senaryodan-oyuna
npm install
npm test                 # 172 test
npm run typecheck
```

Windows için:

- Claude Code'u **native installer** ile kurun (`claude.exe`). npm ile kurulan sürüm `.cmd` verir, `kitap` onu başlatamaz. Gerekirse `CLAUDE_BIN` ile yol verilir.
- `studio\bin\kitap.cmd` cmd ve PowerShell için; Git Bash ve Claude Code `studio/bin/kitap`'ı kullanır.
- Depo satır sonlarını `.gitattributes` ile LF tutar. Gerçek bir Windows makinesinde henüz denenmedi.

İlk açılışta `studio` klasörüne güven onayı verilmeli; verilmezse `studio/.claude/settings.json`'daki izinler yok sayılır ve her komut onay ister.

## Bir koşu

```sh
cd studio
claude                                   # fikri yazın; orkestratör ajanları sırayla çağırır
./bin/kitap durum <koşu>                 # nerede kaldı
./bin/kitap oyna <koşu>                  # yerel ağda oynat, telefon için QR
./bin/kitap uret <koşu> --gorsel comfyui --video comfyui --ses otomatik
```

Koşular `studio/runs/<koşu>/` altına yazılır ve git'e girmez. Bir koşu her aşamada `kapilar.jsonl` (kapı kararları), `gunluk.md` (orkestratörün notları) ve en sonda `rapor.md` bırakır.

Örnek koşuyu açmak için: `cp -R ornek-kosular/20261211-1747-oyun-oynamayi-cok-seven runs/` ve `./bin/kitap durum 20261211-1747-oyun-oynamayi-cok-seven`. Bu koşular eski şemayla üretildi; devam ettirilemez, yalnız incelenir.

## Bitenler

- Oyun biçimi, motor, KK 2-7 kapıları, terminal ve Three.js oynatıcı.
- Beş aşamanın tamamı: 22 ajan, orkestratör akışı, her aşamanın kod denetimi.
- Hikâye okuması: yazılmış sahneleri iki okur birlikte okur. `kk4-sureklilik` (opus) hikâyeyi bilir; çelişkiyi, karşılıksız izleği, temayı karşılamayan sonu arar. `ilk-okur` (opus) yalnızca `yollar.md`'yi görür; oyuncunun hikâyeyi nerede kaybettiğini bulur ve anladığı hikâyeyi yazar, Onay 4 bunu kullanıcının fikriyle karşılaştırır. `kitap yollar` her düğümü en az bir oynanışta gösterir. Döngü en çok 3 tur ve her düzeltmeden sonra yeniden okunur. Yazar bir düğümü editörden sonra yeniden yazarsa eski düzelti kendiliğinden kenara alınır.
- Kişiselleştirme (K1-K5): oyuncu kartı, `{ad}` yer tutucuları, serbest metindeki sözün oyunda geri dönmesi, "Hatırlananlar" sekmesi, kişisel son kartı. Gerekçe: PLAN.md "Kişiselleştirme".
- Video (24 GB): her çekimin görselinden LTX 2.5 ile 1920×1088, 24 fps, ortam sesli klip; süre çekimin ekranda kaldığı süreden (3-10 sn). Konuşanın yakın ya da orta planına düşen seslendirilmiş repliklere dudak senkronu klibi (`ltx25-a2v-distilled.json`). KK 5 her klibin üç karesine bakar. 8 GB için Wan 2.2 iş akışları duruyor. Kurulum `studio/uretim/ltx-kur.cmd`, ayrıntı `studio/uretim/README.md`.
- Görsel: FLUX.2 [klein] 9B (`COMFYUI_GORSEL=klein9b`), `stil.json` fotoğraf gerçekçi film karesi dili (objektif, ışık kaynağı, malzeme). 9B'nin lisansı ticari değil; satılacak oyunda 4B'ye geçilir.
- Oyuna özgü arayüz: siyah bar yok, altyazı görüntünün üstünde; yazılar kendiliğinden ilerler; seçim kutusunu `arayuz-tasarimci` ajanı hikâyeden bir nesneye göre tarif eder, `kitap kontrol arayuz` kontrast, SVG ve yazı tipini denetleyip ekran görüntüsü alır, `onay-arayuz` hakemi görüntüye bakarak karar verir.
- Hazırlık kontrolü: `kitap hazirlik` hattan önce bilgisayarı denetler (ComfyUI düğüm/model listesine göre iş akışları, ses, ffmpeg, tarayıcı) ve ilk seferde en uzun klibi tam boyutta üreterek belleği sınar; süreleri `--tahmin`'e işler. Windows betikleri ve orkestratör bununla başlar.
- Ses sağlayıcıları: tarayıcı TTS, macOS `say`, Piper (yerel, ücretsiz), ElevenLabs (`eleven_v4`; ses yönetmeninin İngilizce tarifinden her karaktere ve anlatıcıya `eleven_ttv_v4` ile tasarlanmış ses, seyrek söyleyiş etiketleri). `--ses otomatik`: `ELEVENLABS_API_KEY` varsa ElevenLabs, yoksa Piper.

- **Akış düzeltmeleri (27.12, yayındaki "Eşik Değeri" şikâyetleri üzerine).** Geçişler: oynatıcı planları ve sahneleri artık yüklenmiş görüntüler arasında yumuşak geçişle bağlar (`packages/player/src/stage/picture.ts`); siyaha düşme ve arkadaki 3B sahnenin görünmesi yok. Konuşma: planı belirtilmemiş replik konuşanın yakın planına geçer (`packages/schema/src/shots.ts`), her replik için konuşan klip üretilir ve sese oturtulur (`packages/uretim/src/align.ts`). Diyalog: oyuncu karakteri de konuşur; her düğümde kadro (`cast`) yazılır. Kod kapısı (`packages/gates/src/flow.ts`) konuşma payını, konuşanın ekranda olmasını, boş, donan ve tekrar eden planları sayar; aynı bulguyu iki kez geri yollar, sonra rapora bırakır. Bitmiş oyun `windows/ONAR.cmd` ya da `kitap onar` ile onarılır; ölçü için `kitap denetle <koşu | game.json>`, yayın klasörü için `kitap paket`.

## Açık işler

0. **Yerel H3 konuşan klipleri gerçek kartta denenmedi.** İş akışı ve hizalama hazır (hizalama gerçek ffmpeg ile sınandı), ama Türkçe ağız hareketinin kalitesi üretim bilgisayarında görülmeli. Kötüyse `COMFYUI_LIPSYNC_WORKFLOW=yok`.

Önem sırasıyla:

1. ~~**Güncel yapıyla hiç tam koşu yapılmadı.**~~ Yapıldı (18.12, Windows 11, RTX 4060 8 GB). "Son vapur" fikri `claude -p` ile gözetimsiz yürütüldü ve *Kandilli'ye Son Sefer* çıktı: 10 düğüm, 3 son, 46 görsel (FLUX.2 klein), 10 klip (`--hizli`), 104 Piper sesi. Arayüz ve onay-arayuz ilk turda geçti. Gözlemler:
   - KK1 tretmanı 3 turda geçirmedi, Onay 1 atlandı.
   - Onay 3, KK 5 ve Onay 4 tur sınırını doldurdu. Geri bildirimleri hep görsel ayrıntıdaydı: kıyafet ayrıntısı, Selim'in makinesi.
   - Claude Pro'nun 5 saatlik sınırı bir kez doldu.
   - Claude Code, uzun `kitap uret`'i 10 dakikada kesiyordu. `settings.json`'daki `BASH_MAX_TIMEOUT_MS` ile çözüldü.
   - Ayrıntı ve tek tıkla Windows betikleri: `windows/README.md`.
2. **Gerçek ComfyUI denemesi: 8 GB'ta yapıldı.** Örnek koşu `20261211-1747-oyun-oynamayi-cok-seven`'in tamamı RTX 4060 Laptop (8 GB) ile gerçek ComfyUI'de üretildi: 108 görsel, 103 klip, ~12,5 saat (Z-Image Turbo + Wan 2.2 I2V 14B GGUF; ayrıntı `studio/uretim/README.md` "8 GB'ta gerçek deneme"). 24 GB'lık makine şart değil. Bazı karelerde gerçek içecek markası çıkmıştı; artık `stil.json` suffix'i CFG 1'li modellere marka yasağını veriyor, görsel yönetmen ürünleri markasız tarif ediyor ve `kitap kontrol gorsel` bilinen marka adını yakalayıp düğümü geri gönderiyor. Üretim süresi için `kitap uret … --hizli` var (yalnızca önemli anlara 3 sn'lik klip; Pusula için ~13 saat yerine ~2,5 saat) ve her üretimden önce tahmini süre yazılıyor. Karakter tutarlılığı için FLUX.2 [klein] 4B eklendi (`COMFYUI_GORSEL=klein`): çekimdeki ilk iki karakterin portresi referans olarak gidiyor. Gerçek denemede yüzler ve ana kıyafetler tutarlı çıktı, görsel başına ~10 sn sürdü. Küçük nesne ve ayrıntı tutarsızlıkları kaldı; görsel yönetmen ve KK 5 artık istenmeyeni olumsuz cümleyle değil, yerine geçecek somut tarifle yazıyor (CFG 1 modeller "no X"i okumaz).
3. ~~**Oynatma anında Claude çağrısı kalmamalı.**~~ Yapıldı. `yorumcu` ve `ozet` artık derleme sırasında çalışır (3. aşama 6. adım): yorumcu her serbest metin sahnesi için 12-30 örnek cevap, tek kelimelik anahtar kelimeler ve ret örnekleri yazar (`yorum/<düğüm>.json`); ozet her son ve değişken için özet satırları yazar (`ozet.json`). `kitap kontrol yorum` tarayıcının eşleştiricisiyle bir-dışarıda sınaması yapar (örneklerin en az %80'i doğru niyete, retlerin en az %60'ı yedeğe). Oynatıcı serbest metni ve özeti tamamen tarayıcıda kurar; sunucudaki `/api/yorumla` ve `/api/ozet` uçları ve `canli.ts` kaldırıldı. Oyun artık durağan dosyadır, Netlify gibi yerlerde de birebir çalışır. `--yorumcusuz` bayrağı geriye uyumluluk için kabul edilir, etkisi yoktur.
4. **Ses.** ElevenLabs kodu hazır, gerçek anahtarla denenmedi (`--ses otomatik` ya da `--ses elevenlabs`; anahtar depoda yok, `ELEVENLABS_API_KEY` ortam değişkeniyle verilir). LTX 2.5 ve klein 9B de 24 GB'ta henüz çalıştırılmadı: iş akışları gerçek ComfyUI'nin doğrulamasından geçti, ama süre ve bellek ölçülmedi; ilk koşuda `--tahmin` oranları (`URETIM_KLIP_SN`) düzeltilmeli. Ad ya da alıntı içeren replikler bugün seslendirilmiyor; ses derlemede üretileceği için bu kural böyle kalabilir. Ücretsiz seçenek Piper (`--ses piper`) hazır: `studio/uretim/piper-kur.cmd` tek tıkla kurar; Türkçe Piper sesleri erkek olduğu için ffmpeg ile karakterin `tts.pitch`'ine göre perde değiştiriliyor (kadın sesleri için).
5. ~~**Windows'ta gerçek deneme.**~~ Yapıldı. Kurulum, testler (172/172), Piper ve ffmpeg, Claude Code ile tam koşu Windows 11'de çalıştı. `windows/` klasöründeki betikler terminal açmadan kurar ve çalıştırır.
6. **Temizlik.** `packages/pipeline` ve `npm run derle` kaldırıldı. PLAN.md'deki LangGraph, "React ya da düz JS" gibi maddeler aşıldı.

## Bilinmesi gerekenler

- Ajanlar yalnızca Read ve Write kullanır; komut çalıştırmaz. Orkestrasyon mantığını TS koduna taşımayın: yeni bir aşama = ajan `.md`'si + `CLAUDE.md`'ye bir adım + `kitap kontrol` denetimi. Motor ve kapılar TS'de kalır.
- Bir tam derleme 100'den fazla ajan çağrısı demek, abonelik kotasından düşer. Paralel sahne yazarı sayısı 3-4'ü geçmemeli.
- `studio/schemas/` elle düzenlenmez: Zod tanımı `packages/kitap/src` altında değişir, sonra `npm run semalar`.
- Jüri önünde canlı derleme kotaya ve ağa bağlı; önceden derlenmiş bir yedek oyun hazır tutulmalı.
- `kitap uret` eskiden üretim bitince `oyna`'ya düşüp sunucu açıyordu (`case "uret"` sonunda `break` yoktu); düzeltildi.
- Oynatıcı Vite 8 ile derleniyor: Node 20.19+ ya da 22.12+ gerekir. Daha eski Node'da (ör. 22.8) `kitap oyna` derlemede düşer.
- `kitap.cmd` başka bir `.cmd`'den çağrılacaksa `call` ile çağrılmalı; yoksa çağıran betik onunla birlikte biter.
