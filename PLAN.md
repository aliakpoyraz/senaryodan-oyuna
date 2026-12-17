# Plan ve düzeltilecekler

Son güncelleme: 05.12.2026. Yol haritası panosu: https://claude.ai/artifact/BvWdeX74gfRCFkrkALBvif

Bu dosya iki şeyi tutar: panodaki planda değişmesini önerdiğim yerler ve buradan sonra izlenecek sıra. Pano henüz güncellenmedi; aşağıdaki öneriler onaylanınca oraya işlenecek.

## Verilmiş kararlar

- Her şey TypeScript. Motor tek yerde yazılı; oynatıcı, kapılar ve botlar aynı kodu çalıştırıyor.
- Ajanların modeli, bilgisayardaki Claude aboneliği (`claude -p`). API anahtarı yok.
- Görsel ve ses yerel modellerle üretilecek (ComfyUI vb.). Donanım: MacBook M5 Pro, RTX 5070 8 GB.

## Düzeltilecekler (öneri, onay bekliyor)

### 1. Bot testi üretimden önceye alınsın
Panoda KK 7, görsel ve ses üretiminden sonra duruyor. Mantık hatası orada çıkarsa üretilmiş görsel ve sesler boşa gider.
- Yeni yeri: KK 3'ün hemen arkası, Onay 3'ten önce.
- Botlar kodla çalışsın: rastgele oynayan botlar binlerce oynanışı saniyede bitiriyor, LLM çağrısı harcamıyor. Bunun çekirdeği yazıldı (`packages/gates/src/simulate.ts`).
- LLM'li "oyuncu tipi" botlar istenirse sunum için sonradan eklenir.

### 2. LoRA yalnızca stil için
Her senaryoda karakterler sıfırdan uyduruluyor; LoRA eğitecek görsel yok, olsa bile her karakter için eğitim süresi var.
- Stil için tek bir LoRA, bir kez eğitilir.
- Karakter tutarlılığı referans görselle sağlanır: önce karakter kartı üretilir, her sahne o kartı referans alır.
- 8 GB VRAM'de "tam animasyon" planın en riskli kalemi. İlk haftadaki denemelerde önce bu sınanmalı; olmuyorsa doruk sahnelerde de hafif hareketle yetinilir.

### 3. LangGraph yerine kendi ince orkestratörümüz
Model çağrıları `claude -p` üzerinden gidince LangGraph'ın model katmanı kullanılmıyor. Önbelleği ve "tek sahne değişince yalnızca ona bağlı adımları yeniden çalıştır" mantığını her durumda biz yazacağız.
- Her adım saf bir fonksiyon: girdisinin özeti (hash) aynıysa önbellekten döner.
- Her olay bir günlüğe yazılır; canlı panel ve derleme raporu bu günlüğü okur.
- Jüri bilinen bir çatı adı görmek istiyorsa bu karar yeniden konuşulur.

### 4. Şema iki katmanda dondurulsun
Panoda "Gün 3: game.json şeması donduruldu" yazıyor. Görsel ve ses alanları, o hatlar çalışmadan doğru tasarlanamaz.
- Gün 3: mantık ve metin katmanı (düğümler, etkileşimler, koşullar, etkiler) dondurulur.
- Pilot onayına (Onay 3) kadar: `visual`, `audio`, `assets` alanları eklemeli kalır.

### 5. Aboneliğin getirdiği kısıtlar plana girsin
- Her ajan çağrısı kota penceresinden düşer. Bir tam derleme tahminen 100'den fazla çağrı.
- Paralel sahne yazarları aynı anda en çok 3-4 süreç.
- Jüri önündeki canlı hızlı mod kotaya ve ağa bağlı. Önceden derlenmiş bir yedek oyun her zaman hazır olmalı.
- QR ile telefonda oynarken telefon Claude'u çağıramaz. Yorumcu ajan ve final özeti, oyunu sunan Mac'teki küçük bir sunucuya gider; sunucuya ulaşılamazsa serbest metin yedek dala düşer.
- Doğrulanacak: `claude -p` abonelikle çalışıyor mu, `--json-schema` çıktısı nasıl dönüyor. CLI'de bayraklar var, deneme yapılmadı.

### 6. Hakemler için kötü örnek seti erkene alınsın
Panoda test seti Gün 15-17'de. Hakemlerin her şeye "geç" demediğini görmek için bozuk örnekler hakemlerle aynı anda (Gün 8-10) gerekir. Kapı testlerinde örnek oyunu bilerek bozan fonksiyonlar var; aynı yöntem hakemlere de uygulanır.

### 7. Paralel yazarlar birbirini görmeden yazıyor
Süreklilik hatası KK 4'te yakalanıyor ama o noktada ret pahalı. Yapı mimarı her düğüme tek cümlelik özet yazsın (şemada `summary` alanı var); her yazar kendi düğümünün yanında komşu düğümlerin özetlerini de alsın.

### 8. Panodaki eski kutular
Onaydan sonra güncellenecek: "Teknik kararlar" (LangGraph, "React ya da düz JS"), "Açık konular" (hangi modeller), ağaçta KK 7'nin yeri.

## Şemada panodan farklı üç karar

Şemayı onaylarken bakılacak yerler:
- Seçeneklere anlık tepki metni (`outcome`) eklendi. Sahne yazarları paralel çalıştığı için bir sonraki sahnenin yazarı önceki seçime tepki yazamıyor; tepkiyi seçimi yazan yazar veriyor.
- Değişkenler sınırlı tam sayı. KK 2 bu sayede oyuncunun ulaşabileceği her durumu tek tek tarayabiliyor.
- Grafikte döngü yasak. Geri dönüş keşif sahnesiyle ya da kontrol noktalı ara sonla yapılıyor; oynanış süresi böyle ölçülebiliyor.

## Kişiselleştirme (11.12.2026, hocanın isteği)

Hoca, oyuncunun oyunla bağ kurmasını sağlayacak kişisel öğeler istedi. Aşağıdaki beş parçanın hepsi kabul edildi (11.12). K1-K5 kodlandı (11.12). K1: kart `kitap yeni --kart '<json>'` ile verilir; `kisisel.json`'u (ad ve yoldaş yer tutucuları) `kitap sec dunya` kodla yazar.

Zaten var olanlar: seçeneklerdeki `remember` bildirimi (oynatıcıda toast), oyun sonunda `ozet` ajanının yazdığı kişisel özet ve koşullu `epilogues`. Aşağıdakiler bunların üstüne kurulur.

### K1. Oyuncu kartı (üretimden önce)
- `kitap yeni` fikirle birlikte bir kart alır: `ad`, `yer` (önemli bir yer), `esya` (çocukluktan bir eşya), `korku`, `yoldas` (yanında olmasını istediği biri). Hepsi isteğe bağlı, her biri en çok 80 karakter.
- `istek.json` içinde `kart` alanı olur. `girdi-bekcisi` uygunluğu denetler: karttaki gerçek kişiler oyuncunun kendi yakınları olabilir, ama karalama ya da hedef gösterme yine reddedilir. `fikir.json`'a kartı ve her alan için bir kullanım önerisi yazar.
- `dunya-kurucu`: yoldaşı karaktere, yeri mekâna çevirir. `bas-senarist`: eşya anahtar nesne olur, korku bir dalın teması olur.
- Tretman çıktısına `kisisel: [{ alan, nasil, sahneler[] }]` eklenir. KK1 (kod): dolu her kart alanı en az bir sahneye bağlı olmalı. KK4: bağlı sahnelerin metninde o öğe gerçekten geçmeli.
- Kısıt: kart oyunu o kişiye özel üretir ve tam derleme uzun sürer. Jüri önünde kart canlı doldurtulacaksa ya `hizli` uzunluk ya da K2 kullanılır.

### K2. Yer tutucular (oynatma anında)
- Şema: `personal.slots: [{ id, label, prompt, default, maxLength }]` (ör. `ad`, `yoldas_ad`). Metinde `{ad}` yazılır.
- Oynatıcı ilk ekranda sorar; boş bırakılırsa `default` kullanılır. Motor metni `fillText` ile doldurur. Bu değerler `stateKey`'e girmez, dolayısıyla KK2 etkilenmez.
- KK3 şunları yakalar: tanımsız yer tutucu, `maxLength` sınırının üstü.
- Türkçe ek tuzağı: "{ad}'nın" gibi bir ek, adın son ünlüsüne göre değişir. İlk sürümdeki kural: yer tutucu yalnızca yalın hâlde kullanılır (hitapta, cümle başında). Ek gerekirse sonradan ünlü uyumunu yapan küçük bir yardımcı eklenir: `{ad|in}`.
- Ses tuzağı: önceden üretilen ses adı okuyamaz. Yer tutucu geçen beat'te `voice` olmaz (KK3 kuralı); `ses-yonetmeni` bu beat'leri atlar.

### K3. Oyuncunun sözleri geri döner
- Motor `freeText` cevabını `said[nodeId]` olarak saklar. Bu değer `PlayState`'e girer ama `stateKey`'e girmez; geri sarmada geri alınır.
- Metinde `{soz.<sahne>|yedek metin}` yazılır. Cevap yoksa yedek metin gösterilir: sahne hiç görülmediyse ya da tarayıcıdaki eşleştirici cevabı kabul etmediyse (hiçbir niyete yakın değil, ret örneklerine benziyor, çok kısa ya da uzun, uygunsuz kelime içeriyor). Kabul edilmeyen metin saklanmaz; böylece oyuna yazılan küfür ya da talimat oyuncuya geri yansımaz.
- `sahne-yazari` için kural: her `freeText` sahnesinden sonra cevap en az bir yerde alıntılanır. Hangi düğümde olacağını yapı aşaması belirler. KK3: her `soz.` referansı var olan bir `freeText` düğümünü göstermeli.
- `ozet` girdisine `said` eklenir; final özeti oyuncunun kendi cümlesini anabilir.

### K4. Görünür hafıza
- Mekanik zaten var (`remember` + toast). Eksik olan bir yazım kuralı: her perdede en az bir `remember` olmalı, öncelik kart yoldaşı ve güven değişkenlerinde. Bunu KK3 sayar.
- Oynatıcıda kodekse bir "Hatırlananlar" sekmesi eklenir: o ana kadar çıkan `remember` notları.

### K5. Kişisel son kartı
- `ozet` çıktısı `{ text, profil: { baslik, cizgiler[3] } }` olur (ör. "Merhametli ama tedbirsiz").
- Oynatıcı sonda paylaşılabilir bir görsel çizer: özet, profil, ulaşılan son ve kart öğeleri. Canvas'tan PNG indirilir. Sunucuya ulaşılamazsa profil, değişkenlere göre kodla seçilen hazır kalıplardan gelir.

### Sıra önerisi
1. K2 ve K3: şema, motor, oynatıcı; `son-sefer` örnek oyununa uygulanır. Üretim hattına dokunmadan demo edilebilir.
2. K4 ve K5: yazım kuralı, oynatıcı, `ozet`.
3. K1: ajan .md'leri, `fikir` ve tretman şemaları, KK1 ve KK4. Kartın `ad` ve `yoldas` alanları K2'deki yer tutucuların varsayılanı olur; bu yüzden K2'den sonra gelir.

## Durum

Bitti (05.12):
- `packages/schema`: game.json biçimi ve ondan üretilen `game.schema.json`.
- `packages/engine`: koşullar, etkiler, seçim, geri sarma, kontrol noktası.
- `packages/gates`: KK 3, KK 2 ve bot testinin kod yarısı.
- `packages/cli`: `npm run check`, `npm run play`.
- `games/son-sefer`: elle yazılmış örnek oyun (13 düğüm, 4 ana son, 1 ara son).
- Tip denetimi temiz, 26 test geçiyor, örnek oyun iki kapıdan hatasız geçiyor. Commit atılmadı.

## Sıradaki adımlar

1. **Şema onayı (sende).** `games/son-sefer/game.json` dosyasına bak, `npm run play -- games/son-sefer/game.json` ile oyna. Eksik ya da fazla gördüğün alanı söyle.
2. **Model katmanı.** `claude -p` sarmalayıcısı: rol başına model, şemalı çıktı, şemaya uymayan yanıtta yeniden deneme, eşzamanlılık sınırı, önbellek. İlk iş, abonelikle küçük bir deneme çağrısı.
3. **Orkestratör iskeleti.** Oyun kitabı (dünya, tretman, grafik, sahneler), adım tanımı, önbellek, olay günlüğü, en çok 3 turluk ret döngüsü.
4. **Hikâye aşaması.** Girdi bekçisi, dünya kurucu, baş senarist, KK 1, Onay 1.
5. **Yapı aşaması.** Yapı mimarı ve yönetmen iskelet bir game.json üretir; KK 2 iskelet üzerinde çalışır; Onay 2.
6. **İçerik aşaması.** Paralel sahne yazarları, KK 3, bot testi, KK 4, Türkçe editör.
7. **Sade web oynatıcı.** Durum, seçim, sayaç, kilitli seçenek, serbest metin, keşif, geri sarma.

1-7 bitince panodaki "Gün 7: metinle oynanabilir oyun" hedefine varılmış olur. Sonrası panodaki sırayla: görsel ve ses yönetmeni, üretim hatları, KK 5-6, pilot ve Onay 3, canlı panel, hızlı mod, sunum hazırlığı.

## Senden beklenen kararlar

- Şema onayı.
- Yukarıdaki 8 düzeltme: hangileri kabul, hangileri değil.
- Seslendirme yerel mi olacak, ElevenLabs mı? "Görseller vb. yerel" dedin; ses için net değil.
- Jürinin ya da dersin koştuğu bir şart var mı (belirli bir çatı, açık kaynak, teslim biçimi)? Gün 1 hangi tarih?
- Onaylanan düzeltmeleri panoya işleyeyim mi?
