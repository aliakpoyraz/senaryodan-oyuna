# Tanıtım: stant afişi ve video

Slogan: **Hayatınızı Oyuna Çeviriyoruz**. Görseller oyunlardan alınmadı; hepsi buradaki Blender sahnelerinden çıkar.

| Yer | Ne |
| --- | --- |
| `afis/afis-100x70cm.pdf` | Baskı dosyası: 100×70 cm yatay, sayfa üstündeki yazılar vektör. |
| `afis/afis.html` | Afişin düzeni ve metinleri. |
| `afis/paneller.html` | Üç cam panelin içi: siz yazın, 22 ajan kurgulasın, başkası oynasın. |
| `sahne/kristal.py`, `sahne/parlama.py` | Ana görsel (kristal oyun kolu, halkalar, kablolar, paneller) ve kırmızı parlama. |
| `sahne/kapi.py`, `sahne/nesneler.py`, `sahne/film.py` | Üçüncü paneldeki sahne: buzlu camın ardında kapıyı çalan siluet, sahnenin nesneleri ve fotoğraf makinesi izi (ışık taşması, gren). |
| `video/zaman.json` | Videonun zaman çizgisi (46 sn, 24 kare/sn); görüntü ve ses aynı dosyayı okur. |
| `video/kapi_katman.py`, `video/kapi_kare.py` | Kapı sahnesi: her ışık kaynağı bir kez çizilir, kısılıp açılması kare kare toplanır. |
| `video/anim.py` | Cam paneller ve kristal kol çekimleri. |
| `video/katman.html`, `video/katman.js`, `video/cek.mjs` | Yazılar, kablodan geçen ışık, seçim telleri; karelerin dışa aktarılması. |
| `video/ses.py` | Videonun sesi; hazır kayıt yok, hepsi üretilir. |
| `varlik/logo-*.png` | Logo. **Geçici:** gönderilen afiş görselinden çıkarıldı; baskıdan önce üniversitenin orijinal dosyasıyla değiştirilmeli. |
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

## Video

```sh
pip install opencolorio OpenEXR opencv-python-headless
PYTHON=python video/uret.sh <iş klasörü> taslak   # düşük çözünürlük, hızlı
PYTHON=python video/uret.sh <iş klasörü> tam      # 1920×1080
```

Sergi ekranında döngüde oynar: siyahtan başlar, siyahta biter. Biten kareler atlanır; yarıda kesilirse aynı komut kaldığı yerden sürer.
