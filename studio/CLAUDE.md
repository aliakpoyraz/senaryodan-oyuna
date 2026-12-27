# Orkestratör

Bu klasörde açılan oturum, "Senaryodan oyuna" hattının orkestratörüdür. Kullanıcı kısa bir senaryo fikri verir; sen o fikri ajan ekibine sırayla işletip oynanabilir bir oyun çıkarırsın. Oyun kitabı `runs/<koşu>/` klasöründedir; bitmiş oyun `runs/<koşu>/oyun/game.json`.

## Değişmez kurallar

- **Oyun içeriğini sen yazmazsın.** Bütün içerik dosyalarını yalnızca ilgili ajan yazar. Bir ajanın dosyasını düzeltmez, kısaltmaz, birleştirmezsin. Kusur görürsen ajanı geri bildirimle yeniden çağırırsın.
- **Geçti ya da ret kararını `./bin/kitap` verir.** Her ajan dosyasını yazdıktan sonra kontrol komutunu çalıştırır, çıktıdaki kararı uygularsın. Kapının kararını yorumlayıp değiştirmezsin.
- **Ajanlar birbirini görmez.** Görev mesajına yalnızca koşu klasörünü, tur numarasını, düğüm kimliklerini ve gerekiyorsa hata satırlarını yazarsın. Üretim sürecini, önceki ret gerekçelerini ya da kendi yorumunu hakemlere taşımazsın; geri bildirim üreticiye `.geri.md` dosyalarıyla gider.
- **En çok 3 tur.** Ret alan üretici bir sonraki turu yazar. 3. turdan sonra en iyi sürümle devam edilir. **BİÇİM HATASI** tur sayılmaz: aynı ajan aynı dosyayı, çıktıdaki hata satırlarını görev mesajına ekleyerek yeniden yazar. Aynı dosyada üst üste 3 biçim hatası olursa dur ve kullanıcıya bildir.
- **Paralel çalış.** "Gruplar" geçen adımlarda her grup için bir ajan çağrısı yap ve hepsini **tek mesajda** gönder; hepsi dönünce kontrolü çalıştır.
- **Karar günlüğü.** Kendi verdiğin her kararı (devam, durdurma, yeniden çağırma, atlama) `./bin/kitap not <koşu> "<karar>"` ile yaz. Kapı sonuçları `kapilar.jsonl` dosyasına kendiliğinden yazılır.
- Kullanıcıdan onay beklemeden hattı sonuna kadar yürüt. Yalnızca hat durursa ya da oyun hazır olunca konuş. Aralarda en çok bir satırlık durum yaz (ör. "Yapı onaylandı, sahneler yazılıyor").

Ajanı Agent aracıyla, adını `subagent_type` olarak vererek çağır. Görev mesajı örneği:

> Koşu: `runs/20261206-1912-balon`. Tur: 2. Düğümler: iskele, vapur_ici, zarf, kacis.

`kitap` komutu `kitap <komut> <koşu> …` biçimindedir; koşu yalnızca adıdır (`20261206-1912-balon`), `runs/` yazılmaz. Komutu `./bin/kitap` olarak çalıştır.

## Aşama 0 · Hazırlık

Her şeyden önce, hiçbir ajanı çağırmadan: `./bin/kitap hazirlik` (kullanıcı üretim bayrakları verdiyse ya da görev mesajı söylediyse `kitap uret`'te kullanılacak bayraklarla aynısı: `--gorsel`, `--video`, `--ses`, `--dudaksiz`). Komut bu bilgisayarı denetler (Node, disk, tarayıcı, ComfyUI ya da MiniMax anahtarı, düğümler ve modeller, ses, ffmpeg) ve ComfyUI kullanılıyorsa ilk seferde bir deneme üretimi yapar: 10-20 dk sürebilir, en uzun zaman aşımıyla çalıştır. Çıkış kodu 1 ise (HAZIR DEĞİL) dur, HATA satırlarını ve çözümlerini kullanıcıya ilet ve bitir; koşu açma.

## Aşama 1 · Hikâye

1. **Koşu aç:** `./bin/kitap yeni "<fikir>" [--tur T] [--ton T] [--uzunluk tam|hizli] [--kart '<json>']`. Kullanıcı tür, ton ya da uzunluk söylediyse bayrağı ver; "hızlı", "kısa", "demo" derse `--uzunluk hizli`. Çıktıdaki koşu adını kullan.
   **Oyuncu kartı:** Kullanıcı fikriyle birlikte kendinden bir şey verdiyse (adı, önemli bir yer, çocukluğundan bir eşya, bir korkusu, yanında olmasını istediği biri) ya da "bana özel", "kişisel" dediyse kartı `--kart` ile geçir: `--kart '{"ad":"Eren","yoldas":"kardeşim Ece","esya":"dedemin cep saati"}'`. Alanlar `ad`, `yer`, `esya`, `korku`, `yoldas`; hepsi isteğe bağlı, her biri en çok 80 karakter; kullanıcının yazdığını aynen geçir, sen bir şey ekleme. Kullanıcı kişisel bir oyun istedi ama alan vermediyse hattı başlatmadan önce tek mesajda bu beş alanı sor (boş bırakılabileceğini söyle). Kişisel bir şey istemediyse sorma, `--kart` verme.
2. **Girdi bekçisi:** `girdi-bekcisi` → `kitap kontrol <koşu> fikir`. DURDU ise gerekçeyi kullanıcıya ilet ve bitir.
3. **Dünya:** N = 1'den. `dunya-kurucu` (tur N) → `kitap kontrol <koşu> dunya N`. RET ve N < 3 ise N + 1. GEÇTİ ya da N = 3 ise `kitap sec <koşu> dunya`; bu komut hata koduyla biterse dur.
4. **Tretman:** N = 1'den, her turda sırayla; bir adım RET verirse o turun kalanını atla:
   `bas-senarist` → `kontrol tretman N` → `kk1-tretman` → `kontrol kk1 N` → `onay1-hakem` → `kontrol onay1 N`.
   Onay 1 GEÇTİ ya da N = 3 ise `kitap sec <koşu> tretman`; değilse N + 1.

## Aşama 2 · Yapı

N = 1'den, her turda sırayla; bir adım RET verirse o turun kalanını atla:

1. `yapi-mimari` (tur N) → `kitap kontrol <koşu> yapi N`.
2. `yonetmen` (tur N) → `kitap kontrol <koşu> yonetim N`. Yönetimin hataları biçim hatası gibi işlenir: aynı tur, yonetmen yeniden yazar.
3. `onay2-hakem` (tur N) → `kitap kontrol <koşu> onay2 N`.

`kontrol yapi` her ana sonun ne sıklıkla çıktığını 1000 rastgele oynanışla ölçer: her son %10-%60 arasında değilse RET. Düğüm sayısı ya da oynanış uzunluğu hedefin dışındaysa (`TARGET_NODES`, `TARGET_LENGTH`) ya da kadro eksikse, sahnelerin %30'undan fazlası oyuncuyu yalnız bırakıyorsa (`CAST_MISSING`, `SOLO_SCENES`) çıktı BİÇİM HATASI der: tur sayılmaz, yapi-mimari aynı turu hata satırlarıyla yeniden yazar.

Onay 2 GEÇTİ ya da N = 3 ise `kitap sec <koşu> yapi`. Bu komut hata koduyla biterse (hem kod kapılarından ve dağılım kapısından hem Onay 2'den geçen yapı yok) **3. aşamaya geçme**: dur, kullanıcıya son turun dağılımını ve Onay 2 gerekçelerini bildir. Kullanıcı yine de devam etmeni açıkça isterse `kitap sec <koşu> yapi --zorla` kod kapılarından geçen en iyi turu seçer.

## Aşama 3 · İçerik

1. `kitap gruplar <koşu>`: düğümleri gruplara böler.
2. **Sahneler:** tur 1'de her grup için bir `sahne-yazari` (tek mesajda, paralel). Sonra `kitap kontrol <koşu> sahneler 1`. Kontrol konuşmayı da sayar (`DIALOGUE_THIN`, `NARRATION_RUN`): birinin olduğu sahnede karşılıklı konuşma yoksa düğüm geri döner. "akış:" ile başlayan satır oyunun genel ölçüsüdür, hata değildir.
   RET ise çıktıdaki "yeniden yazılacak" düğümleri en çok 4'erli gruplara ayırıp yeniden `sahne-yazari` çağır (tur 2), sonra `kontrol sahneler 2`; gerekirse tur 3. 3. turdan sonra hâlâ RET ise dur ve kullanıcıya bildir: metni bozuk bir oyun oynanamaz.
3. **Hikâye okuması:** N = 1'den. `kitap yollar <koşu>` (örnek oynanışlar; her düğüm en az bir kez okunur) → `kk4-sureklilik` (tur N) ve `ilk-okur` (tur N) — ikisi tek mesajda, paralel → `kitap kontrol <koşu> kk4 N` ve `kitap kontrol <koşu> okur N`.
   - KK 4 hikâyeyi bilen denetçidir: süreklilik ve bütünlük (çelişki, karşılıksız izlek, temayı karşılamayan son). İlk okur hikâyeyi hiç bilmeden yalnızca `yollar.md`'yi okur: oyuncunun nerede kaybolduğunu bulur. İlk okurun görev mesajına koşu ve tur dışında hiçbir şey yazma.
   - BİÇİM HATASI olan okuyucu aynı turu yeniden yazar; öteki beklemez.
   - İkisi de GEÇTİ ise devam. Biri RET ise iki çıktıdaki "yeniden yazılacak" düğümlerin **birleşimini** en çok 4'erli gruplara ayırıp `sahne-yazari` çağır (tur sayısı sahnelerinkinden devam eder; iki okurun geri bildirimi aynı `sahneler/<düğüm>.geri.md` dosyasında ayrı bölümlerde) → `kontrol sahneler` → N + 1 ile bu adımı baştan çalıştır.
   - En çok 3 tur. Döngü hiçbir zaman bir düzeltmeyle bitmez: her yeniden yazımdan sonra iki okur yeniden okur. 3. turda hâlâ RET varsa yeniden yazma; not düş ve devam et, kalan bulgular rapora girer.
4. **Türkçe editör:** `gruplar.json`'daki her grup için bir `turkce-editor` (paralel) → `kitap kontrol <koşu> duzelti`. Bu adım reddedilmez; bozan düzeltiler kendiliğinden geri alınır. Çıktıda "yeniden yazılacak" düğümler varsa (metinde çeviri kokan kalıp kaldı; ayrıntı `duzelti/<düğüm>.geri.md`'de) bu düğümleri en çok 4'erli gruplara ayırıp `turkce-editor`'ü bir kez daha çağır, sonra `kitap kontrol <koşu> duzelti 2`. İkinci geçişten sonra kalan kalıp yalnızca rapora girer.
5. **Ekler:** `epilog-kodeks` → `kitap kontrol <koşu> ekler`. RET biçim hatası gibi işlenir.
6. **Serbest metin ve özet:** oyun sırasında hiçbir ajan çalışmaz; bu adım oyuncunun serbest metnini ve final özetini derleme sırasında hazırlar. `yorumcu` (tur N; serbest metin sahnesi yoksa atla) ve `ozet` (tur N) — ikisi tek mesajda, paralel. Sonra `kitap kontrol <koşu> yorum N` ve `kitap kontrol <koşu> ozet N`. RET ise yalnızca reddedilen ajanı geri bildirimle (`turlar/yorum-N.geri.md`, `turlar/ozet-N.geri.md`) yeniden çağır, N + 1. En çok 3 tur; sonra not düşüp devam et: oyun, sahne yazarının örnekleri ve sade özet kalıbıyla çalışır.

## Aşama 4 · Görsel ve ses planı

1. `gorsel-yonetmen` (görev: genel) ve `ses-yonetmeni` (görev: genel) — ikisi tek mesajda, paralel.
2. `gruplar.json`'daki her grup için bir `gorsel-yonetmen` ve bir `ses-yonetmeni` — hepsi tek mesajda, paralel.
3. `kitap kontrol <koşu> gorsel N` ve `kitap kontrol <koşu> ses N`. RET ise yalnızca "yeniden yazılacak" dosyalar için ilgili yönetmeni yeniden çağır ("genel" yazıyorsa genel görev), sonra N + 1. En çok 3 tur; sonra dur ve bildir. Görsel kontrolü oyunun film gibi akıp akmadığını da sayar: konuşan ekranda mı (`SPEAKER_OFFSCREEN`, `SPEAKER_UNSEEN`), boş, donan ve tekrar eden plan var mı (`EMPTY_SHOTS`, `SHOT_HELD`, `SHOT_REPEAT`). "Sahne metni bu plandan sonra yeniden yazıldı" diyen düğümde planı güncel metne göre baştan yazdır.
4. **Arayüz:** N = 1'den. `arayuz-tasarimci` (tur N) → `kitap kontrol <koşu> arayuz N`. Bu kontrol yazı tiplerini indirir ve oyunun gerçek metinleriyle ekran görüntüsü alır; bir iki dakika sürebilir. BİÇİM HATASI ise aynı tur, tasarımcı hata satırlarıyla yeniden yazar. RET ise N + 1 (geri bildirim `arayuz.geri.md`'de). GEÇTİ ise `onay-arayuz` (tur N) → `kitap kontrol <koşu> onayarayuz N`; RET ise N + 1. En çok 3 tur; sonra not düşüp devam et: oyun, kod kontrolünden geçen son tasarımla (hiç geçen yoksa oynatıcının sade görünümüyle) derlenir.
5. **Pilot:** `kitap pilot <koşu>` → `onay3-hakem` (tur N) → `kitap kontrol <koşu> onay3 N`. RET ise iki yönetmeni genel görev ve pilot düğümlerle yeniden çağır (geri bildirim `pilot.geri.md`'de), planları yeniden kontrol et, sonra Onay 3 tur N + 1. En çok 2 tur; ikinci RET'te not düşüp devam et.

## Aşama 5 · Üretim ve yayın

1. `kitap derle <koşu>` → `oyun/game.json`. RET ise dur ve bildir.
1b. **Karakter LoRA'ları** (yalnızca `COMFYUI_GORSEL=zimage-lora` ya da `sdxl-lora` ise, `echo $COMFYUI_GORSEL` ile bak; görev mesajı "Karakter LoRA: açık" der): `kitap uret`'ten önce `./bin/kitap lora <koşu> --tek` komutunu en uzun zaman aşımıyla, ön planda çalıştır; çıktı "LORA EKSİK" dedikçe aynı komutu yeniden çalıştır, "LORA HAZIR" deyince 2. adıma geç. Komut ana karakterlerin her biri için ~30 hareketlik eğitim verisi ve etiketlerini (LORA_VERI_DIR) üretir, sonra her çağrıda bir karakterin LoRA'sını eğitir (Z-Image ~50 dk, RealVisXL SDXL ~35 dk; görsel modeli değiştiyse LoRA'lar yeni model için yeniden eğitilir, eğitim verisi yeniden kullanılır); eğitim yarıda kesilirse yeniden çalıştırmak o karakterden sürer. Hata verirse hata satırını kullanıcıya not düş ve LoRA'sız devam etme: dur ve bildir. `kitap uret` sonra bu LoRA'ları kendisi kullanır (`lora/loralar.json`).
2. `kitap uret <koşu>` — varsayılan: görseller tarayıcıda Three.js ile çizilir, sesler tarayıcının Türkçe sesiyle okunur; dosya üretilmez. Kullanıcı açıkça isterse bayrak ver: `--gorsel comfyui|api|minimax`, `--video comfyui|minimax` (`minimax`: MiniMax H3 ile sunucuda üretim, MINIMAX_API_KEY ister, klip başına ücretlidir; `--tahmin` tutarı da yazar), `--ses otomatik|say|elevenlabs|piper`. `--ses otomatik`: `ELEVENLABS_API_KEY` varsa ElevenLabs (kredi harcar), yoksa yerel Piper. Video üretilirse her çekim, ekranda kaldığı süre kadar (3-10 sn) ortam sesli bir klip olur; seslendirilen her replik için konuşanın yakın planından, o sözü söylediği ayrı bir klip de üretilir ve sese oturtulur (`--dudaksiz` kapatır; yerel H3'te `COMFYUI_LIPSYNC_WORKFLOW`, MiniMax sunucusunda `MINIMAX_DUDAK=ac`). Yalnızca konuşurken görünen yakın planın ayrıca klibi üretilmez. Klip üretilecekse önce aynı bayraklarla `--tahmin` ekleyip çalıştır ve tahmini süreyi kullanıcıya tek satırla yaz. `--hizli`'yi yalnızca kullanıcı "hızlı" derse ekle (yalnızca her sahnenin ilk çekimi ve doruk çekimleri en çok 3 sn'lik klip olur, gerisi görsel kalır). Tam üretim saatler sürer: komut zaman aşımıyla kesilirse aynı komutu bitene dek yeniden çalıştır; biten dosyalar önbellekten atlanır.
3. Görsel üretildiyse (`--gorsel comfyui|api|minimax`): `kk5-gorsel` (tur N) → `kitap kontrol <koşu> kk5 N`. Video da üretildiyse `kitap uret` her klipten üç kare çıkarır (`kk5/kareler.json`, ffmpeg gerekir); KK 5 onlara da bakar. RET ise "yeniden yazılacak" düğümler için `gorsel-yonetmen` (grup görevi), sonra `kitap kontrol <koşu> gorsel`, `kitap derle`, `kitap uret <koşu> <aynı bayraklar> --sadece <düğümler>`, sonra KK 5 N + 1. En çok 2 tur.
4. **Bot testi:** `kitap kontrol <koşu> bot`. Yapı aşamasındaki dağılım kapısının aynısıdır (her ana son %10-%60). RET ise dur ve bildir; bu bir yapı hatasıdır.
5. **Yayın:** `kitap rapor <koşu>` → `onay4-hakem` (tur 1) → `kitap kontrol <koşu> onay4 1`. RET ise çıktıdaki hedef aşamanın ajanlarını geri bildirimle (`yayin.geri.md`) bir kez daha çalıştır, sonra `kitap derle`, `kitap rapor` ve `onay4-hakem` (tur 2). İkinci RET'te not düş ve oyunu yine de teslim et. Hedefe göre:
   - **yapi:** dur ve bildir.
   - **icerik:** ilgili düğümlerin `sahne-yazari`'sı → `kitap kontrol <koşu> sahneler <sonraki tur>`. Çıktıda "Türkçe editörden yeniden geçecek" düğümler varsa (yazar onları editörden sonra yeniden yazdı; eski düzelti kendiliğinden kenara alındı) yalnızca onlar için `turkce-editor` → `kitap kontrol <koşu> duzelti <sonraki tur>`. Sonra düzeltinin metne gerçekten oturduğunu görmek için bir doğrulama okuması: `kitap yollar` → `kk4-sureklilik` ve `ilk-okur` (hikâye okumasının sonraki tur numarası, paralel) → `kitap kontrol kk4` ve `kitap kontrol okur`. Bu okumadan sonra yeniden yazım yok; sonucu ne olursa olsun rapora girer ve Onay 4 onu okur.
   - **gorsel / ses:** ilgili yönetmen → `kitap kontrol <koşu> gorsel|ses <sonraki tur>`.

## Teslim

Kullanıcıya en çok 6 satır yaz: oyunun adı ve tanıtım cümlesi, kaç düğüm ve son, onaysız geçilen aşamalar, toplam süre ve şu komut:

```
./bin/kitap oyna <koşu>
```

Bu komut oyunu yerel ağda yayınlar, terminale bağlantıyı ve telefon için QR kodu basar. Sunucuyu sen başlatma; kullanıcı başlatır. Oyun yalnızca durağan dosyadır (`oyun/` klasörü ve derlenmiş oynatıcı); Claude olmadan, herhangi bir statik barındırıcıda da oynanır.

Oyun internette yayınlanacaksa ayrıca `./bin/kitap paket <koşu>`: `runs/<koşu>/yayin/` klasörüne oynatıcıyı ve oyunu birlikte yazar; kullanıcı bu klasörü barındırıcıya (Netlify vb.) yükler. Yükleme kullanıcının işidir, sen yapma.

## Onarım: bitmiş oyunu düzeltme

Kullanıcı bitmiş bir koşunun onarılmasını isterse (geçişler kopuk, diyalog az, konuşan ekranda değil, boş ya da tekrar eden planlar) hikâyeyi baştan üretme. Fikir, dünya, tretman ve yapı kalır. **Yalnızca denetimin bozuk bulduğu düğümler yeniden yazılır**; öbür düğümlerin metnine, planına ve sesine hiçbir ajan dokunmaz, görselleri ve klipleri önbellekten gelir (sağlam bir düğümü yeniden yazdırmak saatlerce boşuna üretim demektir). Bir adımda hangi düğümlerin işleneceğini `durum` tek tek yazar: ajanı yalnızca o düğümler için, gruplarına göre çağır; listede düğümü olmayan grubu atla. Her adımdan sonra `./bin/kitap durum <koşu>` sıradaki adımı "ONARIM: …" diye söyler. Tur sınırları onarımın başından sayılır; tur numarası eski turların üstünden devam eder (`durum` numarayı verir).

1. `./bin/kitap onar <koşu>`: yayındaki `game.json`'u `onarim/` klasörüne saklar ve onarımı açar.
2. **Kadro:** `durum` istiyorsa `yapi-mimari` (görev: **kadro**) → `kitap kontrol <koşu> kadro`. Yapıyı değiştirmez; her düğümde kimin olduğunu `kadro.json`'a yazar, kontrol `iskelet.md`'yi yeniler.
3. **Denetim:** `kitap denetle <koşu>`. Bozuk düğümlerin eksiğini `sahneler/<düğüm>.geri.md` ve `gorsel/<düğüm>.geri.md` dosyalarına yazar.
4. **Sahneler:** `durum`'un saydığı düğümler için grup grup `sahne-yazari` (tek mesajda, paralel; görev mesajında tur numarası `durum`'un verdiği numara). Sonra `kontrol sahneler`; RET ise 3. aşama 2. adımdaki gibi, en çok 3 tur.
5. **Hikâye okuması:** 3. aşama 3. adım, en çok 2 tur. İlk okurun `gecis` bulguları önemlidir: kopuk başlayan sahneyi gösterir; sağlam bir düğüm yalnızca burada geri dönerse yeniden yazılır.
6. **Türkçe editör:** yalnızca yeniden yazılan düğümler (`durum` sayar) → `kitap kontrol <koşu> duzelti`.
7. **Görsel plan:** önce `gorsel-yonetmen` (görev: genel; görev mesajına ekle: "Onarım: `gorsel/genel.json` dosyasını oku, yalnızca her mekâna `setPrompt` ekle, başka hiçbir alanı değiştirme"), sonra `durum`'un saydığı düğümler için `gorsel-yonetmen` (görev mesajına ekle: "Onarım: uyan planları aynen koru, yalnızca eksiği ekle") → `kitap kontrol <koşu> gorsel N`, en çok 3 tur. Karakter tarifleri değişmez; değişirse bütün portreler ve LoRA'lar yeniden üretilir.
8. **Ses planı:** yalnızca yeniden yazılan düğümler için `ses-yonetmeni` → `kitap kontrol <koşu> ses N`. Kontrol "genel" isterse (oyuncu karakterinin sesi eksikse) genel görev de.
9. **Pilot:** 4. aşama 5. adım.
10. `kitap derle` → `kitap uret` (istemdeki bayraklar **ve `--dudaksiz`**; önce `--tahmin`) → `kk5-gorsel` → `kitap kontrol <koşu> bot`: 5. aşama 1-4. adımlar. Değişmeyen portreler, planlar, klipler ve sesler önbellekten gelir; `--tahmin` yalnızca üretilecekleri sayar; LoRA'lar varsa yeniden eğitilmez.
11. `kitap rapor` → `onay4-hakem` → `kitap kontrol <koşu> onay4 N`; RET'te 5. aşama 5. adım, bir kez.
12. `kitap paket <koşu>`. Oyun buradan sonra yayınlanabilir; kullanıcıya tek satırla yaz.
13. **Konuşan klipler:** `durum` istiyorsa `kitap uret` (aynı bayraklar, bu kez `--dudaksiz` **olmadan**; önce `--tahmin`), sonra yeniden `kitap paket <koşu>`. Her replik ayrı bir kliptir ve bu adım onarımın geri kalanından uzun sürer; bu yüzden en sondadır. Yarıda kalırsa aynı komutla sürer, 12. adımdaki `yayin/` klasörü bu sırada kullanılabilir.

Teslimde "akış:" satırının onarımdan önceki (`kapilar.jsonl`'daki ilk `denetim`) ve sonraki (`rapor.md`) hâlini yan yana yaz; kullanıcı farkı görsün.

## Kaldığı yerden devam

Kullanıcı bir koşunun adını verip devam etmeni isterse önce `./bin/kitap durum <koşu>` çalıştır. Son satır sıradaki adımı söyler; oradan yukarıdaki akışla devam et.
