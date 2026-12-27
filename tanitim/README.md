# Tanıtım: stant afişi ve video

Slogan: **Hayatınızı Oyuna Çeviriyoruz**. Görseller oyunlardan alınmadı; hepsi buradaki Blender sahnelerinden çıkar.

| Yer | Ne |
| --- | --- |
| `afis/afis-100x70cm.pdf` | Baskı dosyası: 100×70 cm yatay, sayfa üstündeki yazılar ve logo vektör. |
| `afis/afis.html` | Afişin düzeni ve metinleri. |
| `afis/paneller.html` | Üç cam panelin içi: siz yazın, 22 ajan kurgulasın, başkası oynasın. |
| `sahne/kristal.py`, `sahne/parlama.py` | Ana görsel (kristal oyun kolu, halkalar, kablolar, paneller) ve kırmızı parlama. |
| `sahne/kapi.py`, `sahne/nesneler.py`, `sahne/film.py` | Üçüncü paneldeki sahne: buzlu camın ardında kapıyı çalan siluet, sahnenin nesneleri ve fotoğraf makinesi izi (ışık taşması, gren). |
| `video/zaman.json` | Videonun zaman çizgisi (46 sn, 24 kare/sn); görüntü ve ses aynı dosyayı okur. |
| `video/kapi_katman.py`, `video/kapi_kare.py` | Kapı sahnesi: her ışık kaynağı bir kez çizilir, kısılıp açılması kare kare toplanır. |
| `video/anim.py` | Cam paneller ve kristal kol çekimleri. |
| `video/katman.html`, `video/katman.js`, `video/cek.mjs` | Yazılar, kablodan geçen ışık, seçim telleri; karelerin dışa aktarılması. |
| `video/ses.py` | Videonun sesi; hazır kayıt yok, hepsi üretilir. |
| `varlik/logo-acik-zemin.svg` | Logo, vektör. Üniversitenin orijinal dosyası bulunamadığı için gönderilen afişteki logoya bire bir oturtularak yeniden çizildi (yazılar Montserrat, `M` elle). |
| `varlik/logo-*.png` | Aynı logonun ilk, görselden çıkarılmış hâli; ilk afiş ve video kullanır. |
| `yazi/` | Montserrat (SIL Open Font License). |

```sh
pip install bpy pillow scikit-image          # Python 3.13
python sahne/kapi.py --cikti kapi.png --en 1600 --ornek 52
python sahne/film.py kapi.png afis/kapi.jpg
node afis/cikti.mjs paneller afis
python sahne/kristal.py --cikti ana.png --en 5000 --ornek 24
python sahne/parlama.py ana.png afis/gorsel.jpg
node afis/cikti.mjs onizleme onizleme.png
node afis/cikti.mjs baski <klasör>           # PDF ve 5000×3500 PNG
```

Paneller 3B sahnede de durur, ama `afis.html` aynı görüntüleri tam yerlerine yeniden basar; panel metni değişince ana görseli yeniden çizmek gerekmez.

## Hocanın metinleriyle iki afiş

Hocanın belirlediği başlık, alt metin ve üç adım; iki ayrı görünüşle. **Seçilen: `afis/beyaz.html`.**

| Yer | Ne |
| --- | --- |
| `afis/sinema.html`, `afis/sinema-paneller.html` | Bizim tarz: kristal kol, çevresinde film şeridi, cam paneller. |
| `afis/beyaz.html` | Hocanın düzeni: beyaz fon, çizgi ikonlar, üç kart; altta film şeridinden kristal kola akan ışık telleri. |
| `afis/kartlar.html` | Beyaz afişin kart resimleri: prototip oyunun hikâyesi, ajan ağı, karar anı. |
| `sahne/lab.py` | Prototip oyunun laboratuvarı: Deniz silinen depoyu görür; boş test masası, çay bardağı, yağlı eldiven, aralık kapı. |
| `sahne/masa.py` | `sinema.html`'in birinci paneli: gece masasında ilk cümlesini yazan biri. |
| `afis/film/` | Film şeridinin kareleri; `masa.jpg` ve `kapi.jpg` görsellerinden kesildi. |

```sh
for a in depo masa; do python sahne/lab.py $a --cikti $a.png --en 3300 --ornek 40 && python sahne/film.py $a.png afis/lab-$a.jpg; done
python sahne/masa.py --cikti masa.png --en 1700 --ornek 44 && python sahne/film.py masa.png afis/masa.jpg
node afis/cikti.mjs paneller afis
python sahne/kristal.py --cikti sinema.png --en 1500 --ornek 24 --paneller afis/sinema-{1,2,3}.png --film afis/film/{1,2,3,4}.jpg
python sahne/parlama.py sinema.png afis/gorsel-sinema.jpg
python sahne/kristal.py --cikti afis/kol.png --en 2560 --ornek 24 --yalniz-kol
node afis/cikti.mjs onizleme onizleme.png beyaz                           # ya da sinema
python afis/baski.py <klasör>                                             # baskı dosyaları
```

### Baskı

`afis/baski.py` iki dosya yazar (`apt install ghostscript colord-data poppler-utils`, `pip install pikepdf pillow`):

| Dosya | Ne |
| --- | --- |
| `afis-baski-cmyk.pdf` (depoda) | Matbaa için: 100×70 cm, 300 dpi, CMYK (FOGRA39), her yanda 3 mm kesim payı, yazılar ve logo vektör. |
| `afis-baski-rgb.jpg` | Resim isteyen yer için: 11811×8268 piksel, 300 dpi, sRGB, kesim paysız. |

Kart resimleri ve kol, afişteki boylarında en az 300 dpi olacak şekilde çizilir (kart 3300, kol 2560 piksel).

## Video

```sh
pip install opencolorio OpenEXR opencv-python-headless
PYTHON=python video/uret.sh <iş klasörü> taslak   # düşük çözünürlük, hızlı
PYTHON=python video/uret.sh <iş klasörü> tam      # 1920×1080
```

Sergi ekranında döngüde oynar: siyahtan başlar, siyahta biter. Biten kareler atlanır; yarıda kesilirse aynı komut kaldığı yerden sürer.
