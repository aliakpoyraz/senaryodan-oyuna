# Derleme raporu

**Kuzgun Burnu** · Babanın son kaydı, ışığın o gece bilerek söndürüldüğünü fısıldıyor ve fenerde yalnız değilsin.

10 düğüm (7 sahne, 3 son), 4 karakter, 5 mekân, tahmini 12 dk

## Kapılar (her adımın son sonucu)

- fikir tur 1: geçti (puan 1)
- dunya tur 1: geçti (puan 0)
- tretman tur 1: geçti (puan 0)
- kk1 tur 1: geçti (puan 4.4)
- onay1 tur 1: geçti (puan 4)
- yapi tur 1: geçti (puan 0)
- yonetim tur 1: geçti (puan 0)
- onay2 tur 1: ret (puan 2)
  - lamba_odasi: Her seçeneği sona açık koşullarla bağla. isigi_yak, nermin_bagi yüksekse ve seyir_defterini_buldu varsa isik_yeniden'e, değilse karanlikta_kalan'a gitsin. kaseti_ver yalnızca sessiz_pazarlik'e gitsin (baba_guveni düşükse karanlikta_kalan'a). blof ve donup_kal karanlikta_kalan'a gitsin; kaset saklıysa da bu sonun 'kaset Deniz'de' varyantına gitsin. Koşulları haritaya yaz.
  - nermin_telsiz: adlari_say seçeneğinin bedelsiz kazancını kaldır. Ya 'üç adı say ve ışığı babanın söndürdüğünü söyle' diye birleştir, ya da babayı anmadan yapılınca nermin_bagi +1 versin ve Nermin'in frekans itirafını açmasın. kaseti_cal seçeneğini 'babanın itirafını kendi sözlerinle anlat' yap, kaset Perde 3'e saklansın.
  - nermin_telsiz → bekci_evi_arama birleşmesini kır: açık kanalda babayı ele veren oyuncu, Sefer'in kanalı duyup doğrudan geldiği ayrı bir düğüme (örneğin telsiz odası kapısında Sefer, tek ve süreli seçim) gitsin; sırrı saklayan normal arama sahnesine gitsin.
  - sarnic_baba: babayi_sucla seçeneği nermin_telsiz'e değil, Kemal'in sayfanın yerini söylemediği ve Deniz'in Nermin'e ulaşmadan aramaya yakalandığı bir yola (doğrudan bekci_evi_arama) gitsin. Böylece suçlama sahne düzeyinde bir bedel taşır.
  - bekci_evi_arama: sayfayi_al seçeneğini babayi_buldu bayrağına kilitle. Bayrak yoksa yerine bekçi evinde kısa bir keşif seçeneği koy (sayfayı tesadüfen bulma şansı, daha çok zaman kaybı).
  - Serbest metin ve Perde 1 kurulumu ekle: kaset_bulunur'dan önce varış ve iz keşfi düğümü koy (soba, ekmek, izler, Sefer'in kapıda belirmesi). nermin_telsiz'de ise Deniz'in künyedeki adları ya da çağrı işaretini serbest metinle yazdığı bir an kur.
- yapi tur 2: ret (puan -1)
  - TARGET_NODES: Düğüm sayısı 11; hedef 7-10.
- yapi tur 3: geçti (puan 0)
- yonetim tur 3: geçti (puan 0)
- onay2 tur 3: ret (puan 3)
  - kayalik_enkaz / sarnic_baba: Enkaz ve baba aynı yolda görülebilsin. kunyeyi_oku da Sarnıçtaki Adam'a çıksın (izler yarı silinmiş, baba_guveni biraz düşük); kaydi_dinle yolunda da sarnıçtan sonra Kemal'in kızını künyeye gönderdiği ya da Deniz'in enkaza indiği bir geçiş eklensin. Hedef: en az bir yolda enkazi_gordu ve babayi_buldu birlikte gelsin.
  - kaydi_dinledi: Bayrak yalnızca 1. perdeye bağlı kalmasın. Tretmana uygun olarak 2. perdede (örneğin sarnic_baba'ya girerken ya da kayalik_enkaz'dan sonra kısa bir ara anda) izleri_goster yolundaki oyuncuya da kaseti sonuna kadar dinleme fırsatı verilsin, ya da isik_yeniden koşulundan bu bayrak çıkarılsın.
  - sarnic_baba: babayi_sucla da Açık Kanal'a çıksın (öfkeyle telsize koşan kız). Böylece adalet isteyen oyuncu Nermin ikilemini yaşasın ve ışık sonuna ulaşabilsin. babayi_anla'nın 'Oda Oda / Açık Kanal' ayrımı ya kaldırılsın ya da koşulu açıkça yazılsın.
  - nermin_telsiz / bekci_evi_arama: nermin_bagi eşiğine birden fazla yoldan ulaşılabilsin. adlari_say, enkazi_gordu varken +2 versin ya da adlari_oku'nun kilidi sayfayi_al'dan ayrı bir anda (örneğin lamba_odasi'na çıkmadan hemen önce) açılsın. Böylece ışık sonu tek bir dar koridora bağlı kalmasın.
  - isik_yeniden ve sessiz_pazarlik: Yeni yapıyla her iki koşullu varyantın (babayi_buldu olmadan ışık, enkazi_gordu ile pazarlık) en az bir yolla tetiklenebildiği doğrulansın; tetiklenmiyorsa bu varyantlar son metninden çıkarılsın.
- sahneler tur 1: geçti (puan 0)
- kk4 tur 1: ret (puan 3)
  - [varis_izler] ciddi: Üç yolda da seçim 'Kapıdaki Sefer'i içeri al' diye adlandırılıyor, ama düğüm metninde kapıda kimse yok ve Sefer hiç tanıtılmamış. Oyuncu henüz öğrenmediği bir kişiyi ve onun kapıda olduğunu biliyor. Çamurlu izler dalında 'kapıda biri var' denmesine rağmen kapı çalınmıyor.
  - [sarnic_baba] ciddi: kaset_bulunur sahnesi, Deniz'in sürgülü telsiz odasında, kapıda Sefer'in iki vuruşuyla bitiyor. sarnic_baba hiçbir geçiş olmadan sis düdüğü binasında başlıyor. Deniz'in Sefer'den nasıl kurtulduğu, kaseti nasıl aldığı ve izlere ne zaman çıktığı anlatılmıyor. Sefer de bu sahnede ortada yok.
  - [sarnic_baba] hafif: Kasette Kemal 'Işığı bilerek söndürdüler' diyor. Sarnıçta ise 'Işığı ben söndürdüm' diyor. Deniz bu farka tepki vermiyor, Kemal de açıklamıyor.
  - [lamba_odasi] ciddi: Yol 1'de Deniz babasına hesap sorup sırtını dönmüş, ona 'sayfa nerede' bile dememiş. Yine de bu düğümde kaseti 'Babanı kurtarmak için' veriyor. Sefer de 'Sen babanı istiyorsun' diyor. Oysa Deniz'in babayı bulduğunu Sefer'e söylediği bir yer yok.
  - [karanlikta_kalan] ciddi: Yol 1'de Deniz kaseti 'Babanı kurtarmak için' Sefer'e vermiş. Son bu pazarlığın ne olduğunu hiç anmıyor. Sefer'in sözünü tutup tutmadığı, Kemal'in akıbetinin bu takasla ilgisi belli değil. Kemal'in 'kızının arkasından gitmediği' ve bir daha görülmediği söyleniyor. Takasın karşılığı olan baba yok oluyor, bu da oraya götüren seçimle çelişiyor.
  - [karanlikta_kalan] hafif: Son 'Elinde yalnızca o gece boyunca duyduklarının ağırlığı var' diyor. Oysa lamba_odasi'nda sayfa Deniz'in kazağının altında, yani elinde yazılı bir kanıt var. Sefer'in imzası da o sayfada. Deniz'in 'kimseye söyleyemem, kimse inanmaz' demesi bu yüzden zayıf kalıyor.
  - [bekci_evi_arama] hafif: Yol 1 tepkisinde sayfa arkalıktan yere düşüyor, gürültü Sefer'i durduruyor ve sahne orada bitiyor. Deniz'in sayfayı aldığı yazılmıyor. lamba_odasi ise 'Sayfa kazağının altında, teninde' diyor.
  - [bekci_evi_arama] hafif: 'Kaset cebinde, babanın fısıltısı kulağında... Şimdi o sesi tutan adamın adımlarını dinliyorsun.' cümlesinde kaset Deniz'in cebinde. Sefer'in sesi tutan kişi gibi anılması çelişkili. Sefer'in kasetten haberi olduğu da bu noktada henüz belli değil.
- sahneler tur 2: geçti (puan 0)
- kk4 tur 2: ret (puan 3)
  - [karanlikta_kalan] ciddi: Yol 1'de oyuncu Nermin'le hiç karşılaşmadı (telsiz düğümü bu yolda yok), ama son 'kasetsiz, tanıksız ve Nermin'siz' diyor. Oyuncunun henüz öğrenmediği bir karakter anılıyor.
  - [bekci_evi_arama] ciddi: Yol 1'de sayfa yere düşüyor ve Sefer 'Orada kimse var mı?' diye sesleniyor. Deniz'in sayfayı aldığı, okuduğu ya da sakladığı hiçbir yerde yazmıyor. Sonraki düğümde (lamba_odasi) 'Sayfa kazağının altında, teninde' deniyor. Karanlikta_kalan'da da 'Sefer'in imzası gerçek' deniyor. Oysa Yol 1'de sayfanın içeriği ve imza hiç gösterilmedi.
  - [sessiz_pazarlik] ciddi: Yol 3'te Deniz açık kanalda Kemal'in yaşadığını ve ışığı onun söndürdüğünü söyledi; Nermin 'Kemal Ural. Anlaşıldı' dedi ve kanalı kasabadaki herkes dinliyor. Son düğüm bunu hiç yok sayıyor: Kemal ölü sayılmaya devam ediyor, aileler gerçeği 'hiçbir zaman' öğrenmiyor, Sefer'in önerdiği gibi 'kimse mezar kazmaz'. Sefer'in de bu itirafı duyduğu halde lamba odasına kadar hiçbir şey olmamış gibi davranması tutarsız.
  - [nermin_telsiz] hafif: Sarnıçta (dışarıda, sis düdüğü binasında, yağmurda) biten sahneden doğrudan telsiz odasına geçiliyor. Deniz'in sarnıçtan nasıl döndüğü, Kemal'in orada kalıp kalmadığı ve Sefer'in ne yaptığı anlatılmıyor.
  - [sessiz_pazarlik] hafif: Kaseti avuca bırakma anı, lamba_odasi seçiminin sonucunda zaten anlatılmıştı. Bu düğüm aynı anı ve aynı 'Akıllı kız' repliğini yeniden anlatıyor, sanki ilk kez oluyormuş gibi.
  - [varis_izler] hafif: Çamurlu izler 'içeri girmiyor, geri dönüyor' deniyor, ama aynı düğümde soba sıcak ve külde kızıl bir odun var. İçeride biri odun yakmış, ama izler eşikte kalıyor. Ayrıca yağmurda izlerin kurumaya başlaması da tuhaf.
  - [karanlikta_kalan] hafif: 'Sefer sarnıca hiç inmedi, kimse ona orayı söylememişti' deniyor. Ama Sefer lamba odasında izleri ve 'sobayı yakan ölü adamı' bildiğini söylüyor, üstelik Deniz'in izlerin peşinden sis düdüğü binasına gittiğini gördü. Kaseti de aldığı halde Kemal'e hiç ulaşmaması açıklanmıyor.
  - [kaset_bulunur] hafif: Sefer'in kıyafeti 'ceket' diye anılıyor, oysa karakter tanımında ve lamba_odasi'nda 'parka' giyiyor.
- duzelti tur 1: geçti (puan 0)
- ekler tur 1: geçti (puan 0)
- gorsel tur 1: geçti (puan 0)
- ses tur 1: geçti (puan 0)
- onay3 tur 1: ret (puan 3)
  - görsel: isik_yeniden için lamba_odasi kopyası olan sahne ayarını bırakın ve vuruşlara göre bölün. 0. vuruşta fener yanmış olmalı: lamp yüksek yoğunlukta beyaz, ışık kaynağı mercek, weather 'rain' yerine dinen fırtına ya da 'none', dağılan bulutlu gece. 1-3. vuruşlar telsiz_odasi mekânında geçmeli: tek çıplak ampulün sarı ışığı, yeşil ve turuncu kadran parıltısı. 4-7. vuruşlar şafak ve sabah ışığında olmalı: soluk gri-altın, yağmursuz. 8. vuruş derin mavi ve antrasit gece; beyaz ışık kolu yalnızca vurgu.
  - görsel: baba_kiz_yuruyus ile siluet_kayalik'i aynı akışta art arda koymayın; iki koşullu dala ayırın. babayi_buldu doğruysa 5-7. vuruşlar ve baba_kiz_yuruyus, yanlışsa 8. vuruş ve siluet_kayalik kullanılsın. Metindeki tekrarlanan 'üç ailenin adı' cümlesi de bu ayrıma göre tek yerde kalsın.
  - görsel: isik_yeniden sahnesine bir Gerilim değeri ekleyin; dönüşü ve arınmayı yansıtacak biçimde 2 öneririm.
  - görsel: varis_izler props'undaki yanan 'fire'ı kaldırın, yerine söndürülmüş 'stove' (isli döküm soba, ateşsiz) koyun. kapi_giris promptunda 'dim warm orange interior' yerine 'dark interior lit only by cold blue storm light from the doorway' yazın; sıcak turuncu ışık ancak 3. vuruşta, gaz lambası yanınca gelsin.
  - ses: varis_izler ortam sesinden 'fire'ı çıkarın; yerine dünya tarifindeki teneke kovaya damlayan su ve takırdayan pencere çerçevelerini koyun. Taze külü sezdirmek isteniyorsa, 3. vuruşta sobanın hâlâ ılık metalinden gelen hafif bir tıkırtı yeterli.
  - ses: isik_yeniden ortam sesi vuruşlara göre evrilsin. 0. vuruşta dinen rüzgâr, dalgalar ve fener mekanizmasının uğultusu; 1-3. vuruşlarda telsiz cızırtısı ve kaset çaların tıkırtısı; 4-7. vuruşlarda yağmursuz sabah, hafif dalga, martı ve uzak rüzgâr; 8. vuruşta gece dalgaları. 'storm, rain' sahne boyunca sürmesin.
  - ses: Kemal ile Sefer'i belirgin biçimde ayırın. Örnek: Kemal pitch 0.68, rate 0.8 (kısık, hırıltılı, yavaş); Sefer pitch 0.88, rate 0.98 (tok, kalın, akıcı ve babacan). Aradaki fark en az 0.15-0.2 pitch olmalı.
  - ses: Deniz'in sesini tarifine yaklaştırın: pitch yaklaşık 0.95, rate 1.0 (alçak, boğuk, yorgun). Böylece Nermin'den (1.2) açıkça ayrılır.
- gorsel tur 2: geçti (puan 0)
- ses tur 2: geçti (puan 0)
- onay3 tur 2: ret (puan 3)
  - görsel: isik_yeniden sahne yapılandırmasını lamba_odasi'ndan ayır. Mekânı dış mekân yap (kule dışı ya da Kuzgun Kayalıkları, kind 'outdoor'). weather 'none'; sky top yaklaşık #2a3442, bottom soluk gri-altın yaklaşık #b8a88a; light soluk şafak rengi yaklaşık #e6dcc4, intensity yaklaşık 1.0; fog daha seyrek (density yaklaşık 0.08, renk yaklaşık #8a929a). Yanan merceği temsil eden ışık kaynağını beyaz yap (yaklaşık #f4f6f8).
  - görsel: isik_yeniden telsiz odası anları (satır 1-3) için ayrı bir ortam ya da ışık geçişi tanımla: penceresiz, tek çıplak sarı ampul (yaklaşık #e8c060) ve yeşil-turuncu kadran parıltısı; dış fırtına ışığı yok.
  - görsel: isik_yeniden düğümüne Gerilim değeri ekle (öneri: 2).
  - görsel: baba_kiz_yuruyus (ve satır 5-7) ile siluet_kayalik'i (satır 8) babayi_buldu bayrağına bağlı iki alternatif olarak işaretle; aynı oynanışta art arda gösterilmesinler.
  - görsel: varis_izler props listesine masanın üstünde bir gaz lambası ekle (kind 'lamp', place 'near', sıcak turuncu yaklaşık #e08a3a). Satır 3'ten sonra sahne ışığı soğuk maviden sıcak turuncuya geçsin.
  - görsel: kapi_giris promptundaki sobayı 'cold ... with no fire' yerine nötr bir ifadeyle tarif et ('a sooty cast iron stove in the corner'); böylece Sefer'in sonradan söyleyeceği 'sobayı yakıyor' bilgisiyle çelişmez.
  - görsel: Kemal'in görünüşündeki top değerini 'solmuş sarı muşamba'ya uygun, daha soluk bir tona çek (yaklaşık #c8a850).
  - ses: isik_yeniden ortam sesinden storm ve rain'i çıkar; hafif wind ve uzak dalga sesi kullan. Telsiz odası satırlarında ortam 'room' ve telsiz cızırtısı olsun.
- derleme tur 1: geçti (puan 0)
- kk6 tur 1: geçti (puan 0)
- bot tur 1: geçti (puan 0)
  - 1000 oynanış, ortalama 5.8 sahne (5-6)
  - uyarı: "isik_yeniden" sonuna botların yalnızca %0.7'i ulaştı.
  - isik_yeniden: %0.7
  - sessiz_pazarlik: %11.7
  - karanlikta_kalan: %87.6

## Karar günlüğü

# Karar günlüğü · 20261206-2002-terk-edilmis-bir-deniz

- 06.12.2026 20:06:57 · dunya: 1. tur onaylandı.
- 06.12.2026 20:09:37 · tretman: 1. tur onaylandı.
- 06.12.2026 20:15:52 · Onay 2 tur 1 RET; yapi-mimari tur 2 ile yeniden çağrılıyor
- 06.12.2026 20:20:36 · Yapı tur 2 kod kapısı RET (11 düğüm, hedef 7-10); yapi-mimari tur 3 ile yeniden çağrılıyor
- 06.12.2026 20:24:18 · yapi: 3 turda onaylanmadı; kapılardan geçen en iyi tur (3) ile devam.
- 06.12.2026 20:24:21 · Onay 2 tur 3 RET; 3 tur doldu, en iyi yapı (tur 3) onaysız seçildi, içerik aşamasına devam
- 06.12.2026 20:27:40 · KK4 tur 1 RET; varis_izler, sarnic_baba, lamba_odasi, karanlikta_kalan sahne-yazari tur 2 ile yeniden yazılıyor
- 06.12.2026 20:31:59 · KK4 tur 2 RET; KK4 en çok 2 tur, kalan süreklilik sorunlarıyla Türkçe editöre devam
- 06.12.2026 20:35:18 · Görsel tur 1 biçim hatası (isik_yeniden shots > 6); gorsel-yonetmen aynı turda yeniden yazıyor. Ses kontrolü görsel dosyası yüzünden çöktü, düzeltmeden sonra yeniden çalıştırılacak
- 06.12.2026 20:37:14 · Onay 3 tur 1 RET; görsel ve ses yönetmenleri genel görev + pilot düğümlerle tur 2 yeniden çağrılıyor
- 06.12.2026 20:40:31 · Onay 3 tur 2 RET; Onay 3 en çok 2 tur, onaysız derlemeye devam

