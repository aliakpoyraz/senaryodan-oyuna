# Tanıtım: stant afişi ve video

Slogan: **Hayatınızı Oyuna Çeviriyoruz**. Görseller oyunlardan alınmadı; hepsi buradaki Blender sahnelerinden çıkar.

| Yer | Ne |
| --- | --- |
| `afis/afis-100x70cm.pdf` | Baskı dosyası: 100×70 cm yatay, sayfa üstündeki yazılar vektör. |
| `afis/afis.html` | Afişin düzeni ve metinleri. |
| `afis/paneller.html` | Üç cam panelin içi: siz yazın, 22 ajan kurgulasın, başkası oynasın. |
| `sahne/kristal.py`, `sahne/parlama.py` | Ana görsel (kristal oyun kolu, halkalar, kablolar, paneller) ve kırmızı parlama. |
| `sahne/kapi.py`, `sahne/nesneler.py`, `sahne/film.py` | Üçüncü paneldeki sahne: buzlu camın ardında kapıyı çalan siluet, sahnenin nesneleri ve fotoğraf makinesi izi (ışık taşması, gren). |
| `sahne/otobus.py`, `afis/pano.html`, `afis/otobus.jpg` | Afişin ilk sürümündeki otobüs durağı; yeni sürümde kullanılmıyor. |
| `video/` | Videonun hareket taslağı, ilk sürümün panellerine göre; afiş onaylanınca güncellenecek. |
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
