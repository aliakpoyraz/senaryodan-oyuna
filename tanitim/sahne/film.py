"""Render'a fotoğraf makinesi izi: ışık taşması, hafif renk sapması, köşe kararması, gren.
python film.py <render.png> <çıktı.jpg>"""
import sys

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

gir, cik = sys.argv[1:3]
a = np.asarray(Image.open(gir).convert("RGB")).astype(np.float32) / 255
h, w = a.shape[:2]
lin = a**2.2


def bulanik(x, r):
    k = max(1, int(r // 6))
    def kanal(c):
        k_ = np.asarray(Image.fromarray(c).resize((w // k, h // k), Image.BOX))
        return np.asarray(Image.fromarray(gaussian_filter(k_, r / k)).resize((w, h), Image.BICUBIC))
    return np.stack([kanal(x[..., i]) for i in range(3)], -1)


parlak = lin * np.clip((lin.max(-1, keepdims=True) - 0.45) / 0.4, 0, 1)
for oran, guc in ((0.003, 0.20), (0.012, 0.16), (0.045, 0.12), (0.12, 0.05)):
    lin = lin + guc * bulanik(parlak, oran * w) * np.array([1.0, 0.93, 0.90], np.float32)
y, x = np.mgrid[0:h, 0:w].astype(np.float32)
u, v = (x - w / 2) / (w / 2), (y - h / 2) / (w / 2)
r2 = u * u + v * v
out = np.empty_like(lin)
for i, s in enumerate((1.0009, 1.0, 0.9991)):  # renk sapması
    g = Image.fromarray(lin[..., i]).transform((w, h), Image.AFFINE, (1 / s, 0, w / 2 * (1 - 1 / s), 0, 1 / s, h / 2 * (1 - 1 / s)), Image.BICUBIC)
    out[..., i] = np.asarray(g)
out *= (1 - 0.34 * r2)[..., None]
isik = out.mean(-1, keepdims=True)  # gölgeler hafif mavi, siyahlar derin
out = out * (1 + (np.array([0.86, 1.0, 1.24], np.float32) - 1) * np.exp(-isik * 14)) - 0.0022
out = np.clip(out, 0, None) ** (1 / 2.2)
out = np.where(out > 0.8, 0.8 + 0.2 * np.tanh((out - 0.8) / 0.2), out)
rng = np.random.default_rng(1)
gren = rng.normal(0, 1, (h, w)).astype(np.float32)
gren = gaussian_filter(gren, 0.7) * 1.7
isik = out.mean(-1)
out += (gren * 0.0125 * (0.35 + 1.3 * np.sqrt(np.clip(isik * (1 - isik), 0, 1))))[..., None]
out = out[3:-3, 3:-3]  # renk sapmasının boş bıraktığı kenar
Image.fromarray((np.clip(out, 0, 1) * 255 + 0.5).astype(np.uint8)).save(cik, quality=94, subsampling=0)
