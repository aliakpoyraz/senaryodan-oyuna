# Tanıtım: stant afişi ve video

Slogan: **Hayatınızı Oyuna Çeviriyoruz**. Görseller oyunlardan alınmadı; hepsi buradaki Blender sahnelerinden çıkar.

| Yer | Ne |
| --- | --- |
| `afis/afis-100x70cm.pdf` | Baskı dosyası: 100×70 cm yatay, sayfa üstündeki yazılar vektör. |
| `afis/afis.html` | Afişin düzeni ve metinleri. |
| `afis/paneller.html`, `afis/pano.html` | Üç cam panelin ve duraktaki ışıklı panonun içi. |
| `sahne/kristal.py`, `sahne/parlama.py` | Ana görsel (kristal oyun kolu, halkalar, kablolar, paneller) ve kırmızı parlama. |
| `sahne/otobus.py`, `sahne/film.py` | Üçüncü paneldeki yağmurlu otobüs durağı ve fotoğraf makinesi izi (ışık taşması, gren). |
| `varlik/logo-*.png` | Logo. **Geçici:** gönderilen afiş görselinden çıkarıldı; baskıdan önce üniversitenin orijinal dosyasıyla değiştirilmeli. |
| `yazi/` | Montserrat (SIL Open Font License). |

```sh
pip install bpy pillow scikit-image          # Python 3.13
node afis/cikti.mjs pano afis/pano.png
python sahne/otobus.py --cikti otobus.png --en 1500 --ornek 44
python sahne/film.py otobus.png afis/otobus.jpg
node afis/cikti.mjs paneller afis
python sahne/kristal.py --cikti ana.png --en 5000 --ornek 24
python sahne/parlama.py ana.png afis/gorsel.jpg
node afis/cikti.mjs onizleme onizleme.png
node afis/cikti.mjs baski <klasör>           # PDF ve 5000×3500 PNG
```

Paneller 3B sahnede de durur, ama `afis.html` aynı görüntüleri tam yerlerine yeniden basar; panel metni değişince ana görseli yeniden çizmek gerekmez.
