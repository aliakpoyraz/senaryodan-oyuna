"""Render'ın üstüne kırmızı parlamayı ekler ve fonu beyaza açar: python parlama.py <render.png> <çıktı.jpg>"""
import sys

import numpy as np
from PIL import Image, ImageFilter

gir, cik = sys.argv[1:3]
im = np.asarray(Image.open(gir).convert("RGB")).astype(np.float32) / 255
h, w = im.shape[:2]
m = Image.open(gir.rsplit(".", 1)[0] + "-maske.png").convert("L")
g = np.zeros((m.height, m.width), np.float32)
for r, k in ((4, 0.8), (13, 0.95), (38, 1.25), (95, 1.2)):
    g += k * np.asarray(m.filter(ImageFilter.GaussianBlur(r))).astype(np.float32) / 255
g = np.asarray(Image.fromarray(np.clip(g, 0, 1)).resize((w, h), Image.BICUBIC))[..., None]
# fon: köşe örneklerinin ortancası 0.97'ye çıkar, koyular yerinde kalır
fon = float(np.median(im[: h // 6, : w // 3]))
im = im * (0.965 / fon)
im = np.clip(np.where(im > 0.9, 0.9 + 0.1 * np.tanh((im - 0.9) / 0.1), im), 0, 1)
isik = im.mean(-1, keepdims=True)
im = im * (1 - g * 0.8 * (1 - np.array([1.0, 0.18, 0.22], np.float32)))
im = im + g * 0.45 * np.array([1.0, 0.05, 0.08], np.float32) * (1 - isik)
Image.fromarray((np.clip(im, 0, 1) * 255 + 0.5).astype(np.uint8)).save(cik, quality=95, subsampling=0)
print("fon", round(fon, 3))
