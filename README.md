# Senaryodan oyuna

Kısa bir senaryo fikrini, ajanlardan oluşan bir ekibin kendi başına seçimli, dallanan, sesli ve görselli bir oyuna çevirdiği hat.

Devralan ekip için durum, kurulum ve açık işler: [DEVIR.md](DEVIR.md).

## Şu an ne var

Hattın LLM gerektirmeyen çekirdeği: çıktı biçimi, onu oynatan motor ve onu denetleyen kod kapıları.

| Paket | İş |
| --- | --- |
| `packages/schema` | `game.json` biçimi (Zod). `npm run schema` bundan `game.schema.json` üretir. |
| `packages/engine` | Saf oyun mantığı: koşullar, etkiler, seçim, geri sarma, kontrol noktası. Tarayıcıda da çalışır. |
| `packages/gates` | KK 3 (şema ve mantık), KK 2 (grafik) ve bot testinin kod yarısı. |
| `packages/cli` | Terminalden denetleme ve oynama. |
| `games/son-sefer` | Elle yazılmış örnek oyun; şemadaki her mekaniği kullanır, testlerin dayanağıdır. |

Motor tek yerde yazılıdır; oynatıcı, kapılar ve botlar aynı kodu çalıştırır. Kapının doğruladığı şey, oyuncunun karşılaştığı şeyin aynısıdır.

## Komutlar

```sh
npm install
npm run check -- games/son-sefer/game.json            # KK 3, KK 2, bot testi
npm run check -- <game.json> --hedef tam              # 25-30 düğüm, 12-15 sahne, 3-4 ana son
npm run play -- games/son-sefer/game.json             # terminalde oyna (g: geri sar, k: kodeks, d: durum)
npm test
npm run typecheck
```

## Orkestratör: `studio/`

Hat, Claude Code'un kendi ajan sistemiyle çalışır. Orkestratör `studio/` klasöründe açılan Claude Code oturumudur; repo kökünde açılan oturum orkestratör değildir. Kod repoda kalır; `studio/bin/kitap` onu bir üst klasörden (ya da `OYUN_REPO`'dan) çalıştırır.

- `CLAUDE.md`: orkestratör talimatı. Beş aşama (hikâye, yapı, içerik, görsel ve ses planı, üretim ve yayın), tur sınırları, paralel çağrılar, durma kuralları.
- `.claude/agents/`: 22 ajan. Her biri girdisini koşu klasöründen okur, JSON dosyası yazar. `yorumcu` ve `ozet` de derleme sırasında çalışır: serbest metin için örnek cevapları ve özet satırlarını yazarlar. Oyun oynanırken hiçbir ajan çalışmaz.
- `bin/kitap`: geçti ya da ret kararını veren kod (`packages/kitap`). Koşu açar, ajan çıktısını şemaya ve kapılara (KK 1-7) göre denetler, katmanları `oyun/game.json`'da birleştirir, oyunu üretir ve oynatır.
- `runs/<koşu>/`: oyun kitabı; `kapilar.jsonl`, `gunluk.md`, `rapor.md`, bitmiş oyun `oyun/`. Git'e girmez.
- `ornek-kosular/`: Aralık başındaki dört koşunun kitabı (yalnız metin ve JSON). İncelemek ya da oynamak için `runs/`'a kopyalanır; yeni şemayla devam ettirilemez.
- `schemas/`: ajanların çıktı sözleşmeleri; `npm run semalar` ile buradan üretilir.
- `uretim/`: görsel ve ses sağlayıcılarının ayarları (ComfyUI iş akışları, ses eşlemesi, stil).

```sh
cd studio && claude                                  # fikri yaz; ilk açılışta klasöre güven
./bin/kitap durum <koşu>                             # kaldığı yer
./bin/kitap oyna <koşu>                              # yerel ağda oynat, telefon için QR
./bin/kitap paket <koşu>                             # oynatıcı + oyun tek klasörde (yayin/), Netlify vb. için
./bin/kitap denetle <koşu | game.json>               # diyalog payı, konuşan ekranda mı, boş ve donan planlar
./bin/kitap onar <koşu>                              # bitmiş oyunu baştan üretmeden düzeltmeye başla
./bin/kitap uret <koşu> --gorsel comfyui --ses say   # gerçek görsel ve ses dosyaları
```

## game.json'da bilinmesi gerekenler

- Bir düğüm ya sahnedir ya son. Sahnenin etkileşimi dört türden biridir: `choice` (2-4 seçenek, isteğe bağlı süre), `freeText` (serbest metin, hazır niyetlere eşlenir), `explore` (keşif noktaları) ve `continue`.
- Koşullar ve etkiler düz JSON'dur, metin olarak yazılıp çalıştırılmaz. Değişkenler tam sayıdır ve tanımlı aralığa sıkıştırılır.
- Bir adımın sırası: seçimin etkileri, sonra yönlendirme (koşullu çıkış yeni değerleri görür), sonra hedef düğümün `onEnter` etkileri.
- Grafikte döngü yoktur. Geri dönüş gereken yerde keşif sahnesi ya da kontrol noktalı ara son kullanılır; oynanış süresi böyle ölçülebilir kalır.
- Kişisel metin: `personal.slots` oyuncunun ilk ekranda verdiği değerlerdir, metinde yalın hâlde `{ad}` diye geçer. `{soz.<sahne>|yedek metin}` oyuncunun o serbest metin sahnesinde yazdığı ve tarayıcıdaki eşleştiricinin kabul ettiği cümleyi tırnak içinde geri getirir; cümle yoksa yedek metin görünür. Bu değerler durumu değiştirmez, KK 2'yi etkilemez. Yapı aşaması alıntının yerini düğümün `quotes` alanıyla belirler.
- `visual`, `audio` ve `assets` alanları pilot onayına kadar geçicidir; mantık ve metin katmanı önce dondurulur.
- `meta.ui`: oyunun kendi arayüzü. `arayuz-tasarimci` ajanı altyazının görünüşünü (palet, yazı tipleri, `sinema`/`kayit`/`anlati`, yazının gelişi, doku) ve seçim kutusunu hikâyedeki bir nesneden bir **tarif** olarak yazar (`box`: yüzey, renkler, desen, kenar, ekler, köşe işaretleri, kendi çizdiği küçük SVG süs). CSS yazmaz; oynatıcı tarifi çizer. `kitap kontrol arayuz` kontrastı ölçer, SVG'yi temizler, Google Fonts'tan Türkçe harfli yazı tiplerini `oyun/fonts/`'a indirir ve oyunun gerçek metinleriyle ekran görüntüsü alır (`arayuz/onizleme/`, Chrome ya da Edge gerekir; başka tarayıcı için `KITAP_TARAYICI=<yol>`). `onay-arayuz` hakemi görüntülere bakıp karar verir. Örnek tarifler: `packages/schema/examples/ui-*.json`. `meta.ui` yoksa oynatıcı sade görünümle açılır.
- Planın `captionAlign` alanı (`sol`, `orta`, `sag`): o plan ekrandayken altyazının alt kenarda duracağı yer; görsel yönetmen özneden uzağa koyar.

## Oynatıcı

- Bar yok: görüntü ekranı kaplar, altyazı altta görüntünün üstünde, kendi karartmasıyla durur. Uzun parça cümle sonlarından sayfalara bölünür (geniş ekranda 2, telefonda 3 satır).
- Yazılar kendiliğinden ilerler: sayfa okunacak kadar (son sayfada seslendirme bitene kadar) bekler, dokunuş beklemeyi atlar. Sağ üstteki düğme, `A` tuşu ve Ayarlar'daki "Otomatik ilerleme" kapatır.
- Seçimde soru altyazının yerine geçer, seçenekler oyunun kutularıyla altında açılır: bilgisayarda yan yana, telefonda alt alta.
- `onizleme.html?an=altyazi|secim|yazma&dugum=<id>`: oyunun arayüzünden tek bir kare; kitap ekran görüntülerini bununla alır.
