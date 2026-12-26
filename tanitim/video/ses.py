"""Videonun sesi; hazır kayıt yok, hepsi burada üretilir: python ses.py <çıktı.wav>"""
import json
import sys
from pathlib import Path

import numpy as np
from scipy.io import wavfile
from scipy.signal import butter, fftconvolve, sosfilt

Z = json.loads((Path(__file__).resolve().parent / "zaman.json").read_text())
FPS, C, SR = Z["fps"], Z["cekim"], 48000
N = int(Z["kare"] / FPS * SR)
rng = np.random.default_rng(4)
kuru, yanki = np.zeros((N, 2)), np.zeros((N, 2))  # yanki: hole ya da stüdyoya gönderilen pay


def t(sn):
    return np.arange(int(sn * SR)) / SR


def suz(x, alt, ust, derece=2):
    if alt and ust:
        return sosfilt(butter(derece, (alt, ust), "band", fs=SR, output="sos"), x)
    return sosfilt(butter(derece, ust or alt, "low" if ust else "high", fs=SR, output="sos"), x)


def koy(kare, x, guc=1.0, yon=0.0, yank=0.25):
    a = int(kare / FPS * SR)
    if a < 0:
        x, a = x[-a:], 0
    x = x[: N - a]
    st = x[:, None] * np.array([np.cos((yon + 1) * np.pi / 4), np.sin((yon + 1) * np.pi / 4)]) * guc * 1.414
    kuru[a : a + len(x)] += st
    yanki[a : a + len(x)] += st * yank


def zarf(n, gir, cik):
    e = np.ones(n)
    g, c = int(gir * SR), int(cik * SR)
    e[:g] *= np.sin(np.linspace(0, np.pi / 2, g)) ** 2
    e[n - c :] *= np.cos(np.linspace(0, np.pi / 2, c)) ** 2
    return e


def tikla(guc=1.0):
    """Tahta kapıya yumruk: gövde, tahtanın kendi sesleri, camın zangırtısı."""
    x = t(0.7)
    y = 1.1 * np.sin(2 * np.pi * (78 * x + 5 * (1 - np.exp(-x * 30)))) * np.exp(-x * 17)
    for f, s, g in ((168, 26, 0.7), (243, 34, 0.45), (392, 48, 0.3), (710, 70, 0.16)):
        y += g * np.sin(2 * np.pi * f * x + rng.uniform(0, 6)) * np.exp(-x * s)
    y += 0.8 * suz(rng.normal(0, 1, len(x)), 300, 2600) * np.exp(-x * 130)
    cam = suz(rng.normal(0, 1, len(x)), 3400, 7800) * np.exp(-x * 24) * (0.5 + 0.5 * np.sign(np.sin(2 * np.pi * 61 * x)))
    return guc * (y + 0.10 * cam)


def ruzgar(sn, a, b, guc=1.0):
    """Geçişlerdeki hava sesi: a Hz'ten b Hz'e süzülen gürültü."""
    x = t(sn)
    g = rng.normal(0, 1, len(x))
    c, y = np.linspace(0, 1, 12), np.zeros(len(x))
    for i, m in enumerate(np.geomspace(a, b, 12)):
        y += suz(g, m * 0.8, m * 1.25) * np.exp(-(((x / sn) - c[i]) / 0.13) ** 2)
    return guc * y * np.sin(np.pi * np.minimum(1, x / sn)) ** 1.3


def ugultu(sn, notalar, guc=1.0, parlak=500):
    x = t(sn)
    y = np.zeros(len(x))
    for f in notalar:
        for d in (-0.13, 0.0, 0.17):
            faz = 2 * np.pi * (f + d) * x + rng.uniform(0, 6)
            y += np.sin(faz) + 0.4 * np.sin(2 * faz) + 0.18 * np.sin(3 * faz)
    return guc * suz(y, None, parlak) / (3 * len(notalar))


def cinlama(f, sn=1.6, guc=1.0):
    x = t(sn)
    return guc * sum(g * np.sin(2 * np.pi * f * k * x) * np.exp(-x * s) for k, g, s in ((1, 1, 3.2), (2.76, 0.4, 6), (5.4, 0.18, 11)))


def vurgu(guc=1.0):
    x = t(2.6)
    y = np.sin(2 * np.pi * (36 * x + 9 * (1 - np.exp(-x * 9)))) * np.exp(-x * 2.1)
    return guc * (y + 0.25 * suz(rng.normal(0, 1, len(x)), None, 900) * np.exp(-x * 9))


def kare(ad, i=0):
    return C[ad][i]


# ---------------------------------------------------------------- hol: gece, saat, uğultu
def hol(a, b, guc):
    sn = (b - a) / FPS
    y = ugultu(sn, (43.6, 65.4, 87.3), 1.0, 260) + 0.25 * suz(rng.normal(0, 1, int(sn * SR)), 90, 420)[: int(sn * SR)]
    koy(a, y * zarf(len(y), min(1.2, sn / 3), min(0.5, sn / 4)), guc)
    for i, k in enumerate(np.arange(a, b, FPS / 2)):  # köstekli saat
        x = t(0.05)
        tik = (suz(rng.normal(0, 1, len(x)), 2400, 6000) + 0.5 * np.sin(2 * np.pi * (3100 if i % 2 else 2650) * x)) * np.exp(-x * 160)
        koy(k, tik, 0.10, 0.45, 0.4)


def otomat(k):
    """Merdiven otomatiği: tık, floresan vızıltısı."""
    x = t(0.09)
    koy(k, suz(rng.normal(0, 1, len(x)), 900, 3500) * np.exp(-x * 90), 0.5, 0.1, 0.6)
    x = t(0.5)
    koy(k, np.sign(np.sin(2 * np.pi * 100 * x)) * np.exp(-x * 7) * (rng.random(len(x)) > 0.2), 0.035, 0.1, 0.5)


hol(kare("kapi"), kare("kapi", 1), 0.3)
otomat(kare("kapi") + 30)
for i, v in enumerate(Z["vurus"]):
    koy(v, tikla((0.85, 0.9, 1.0)[i % 3]), 0.95, 0.12, 0.45)
x = ugultu(1.1, (87.3, 130.8, 174.6), 1.0, 1800)
koy(kare("yaz") - 26, x * np.linspace(0, 1, len(x)) ** 3, 0.7)
koy(kare("yaz") - 24, ruzgar(1.4, 300, 5200), 0.5)
koy(kare("yaz"), vurgu(), 0.5)

# ---------------------------------------------------------------- stüdyo: sıcak zemin, yazma, ışık, ajanlar
def akor(a, b, notalar, guc, parlak=1100, gir=0.6, cik=0.8):
    y = ugultu((b - a) / FPS, notalar, 1.0, parlak)
    koy(a, y * zarf(len(y), gir, cik), guc, 0, 0.4)


akor(kare("yaz"), kare("kablo") + 10, (87.3, 130.8, 220.0, 261.6), 0.42, 900)
akor(kare("kablo"), kare("kol") + 10, (98.0, 146.8, 233.1, 293.7), 0.46, 1300)
akor(kare("kol"), kare("gir") + 14, (116.5, 174.6, 233.1, 349.2), 0.55, 1900)
for a, b, say in ((12, 52, 38), (58, 104, 92)):  # tuş sesleri; yazma hızı cek.mjs ile aynı
    for i in range(0, say, 1 if say < 50 else 2):
        x = t(0.045)
        koy(kare("yaz") + a + (b - a) * i / say + rng.uniform(-0.2, 0.2), (suz(rng.normal(0, 1, len(x)), 1500, 5200) * np.exp(-x * 190) + 0.5 * np.sin(2 * np.pi * rng.uniform(190, 240) * x) * np.exp(-x * 120)), rng.uniform(0.16, 0.26), -0.35, 0.15)
x = t(2.7)  # kablodan geçen akım
e = zarf(len(x), 1.6, 0.25)
akim = np.sign(np.sin(2 * np.pi * (60 + 26 * x * x / 2) * x)) * (0.6 + 0.4 * np.sin(2 * np.pi * 17 * x))
koy(kare("kablo") - 6, suz(akim, 180, 2400) * e, 0.11, -0.2)
koy(kare("kablo") - 4, ruzgar(2.7, 220, 3800), 0.42)
koy(kare("kol") - 1, vurgu(), 0.85)
for i, f in enumerate((523.3, 587.3, 698.5, 784.0, 880.0, 1046.5, 1174.7, 1396.9, 1568.0, 1760.0)):
    koy(kare("kol") + 16 + i * 5, cinlama(f, 1.3), 0.13, -0.6 + 0.13 * i, 0.7)
koy(kare("gir") - 6, ruzgar(2.3, 260, 6000), 0.62)

# ---------------------------------------------------------------- aynı kapı, üç kişi
hol(kare("cal"), kare("kardes"), 0.32)
for i in range(3):
    koy(kare("cal") + 40 + i * 3, cinlama((392, 466.2, 587.3)[i], 1.0), 0.09, (-0.6, 0, 0.6)[i], 0.7)


def sec(k, yon):
    x = t(0.35)
    koy(k, np.sin(2 * np.pi * 220 * x) * np.exp(-x * 12) + 0.5 * np.sin(2 * np.pi * 440 * x) * np.exp(-x * 16), 0.3, yon, 0.4)


sec(kare("siz"), -0.6)
x = t(0.08)
koy(kare("siz") + 14, suz(rng.normal(0, 1, len(x)), 700, 3000) * np.exp(-x * 110), 0.8, -0.3, 0.5)  # hol anahtarı
otomat(kare("siz") + 54)
otomat(kare("siz") + 63)
koy(kare("siz") + 64, vurgu(), 0.5)
x = ugultu(1.0, (92.5, 98.0, 185.0), 1.0, 900)  # boş cam: tedirgin aralık
koy(kare("siz") + 64, x * zarf(len(x), 0.05, 0.7), 0.5)

for ad in ("kardes", "arkadas"):  # geri sarma
    x = t(0.55)
    ses = np.sin(2 * np.pi * np.cumsum(500 + 1900 * (x / 0.55) + 260 * np.sign(np.sin(2 * np.pi * 23 * x))) / SR)
    koy(kare(ad) - 1, (0.35 * ses + suz(rng.normal(0, 1, len(x)), 1200, 6000)) * zarf(len(x), 0.05, 0.12), 0.24, 0, 0.15)
sec(kare("kardes") + 10, 0)
hol(kare("kardes") + 12, kare("kardes", 1), 0.3)
for i in range(7):  # emniyet zinciri
    koy(kare("kardes") + 13 + i * 0.7 + rng.uniform(0, 0.3), cinlama(rng.uniform(2600, 5200), 0.25), 0.07, 0.05, 0.4)
x = t(0.12)
koy(kare("kardes") + 21, suz(rng.normal(0, 1, len(x)), 250, 2600) * np.exp(-x * 60), 1.0, 0.0, 0.5)  # kilit dili
x = t(1.9)  # menteşe: sürtünmenin tut-bırak sesi
hz = 95 + 65 * np.sin(np.pi * x / 1.9) + 10 * np.sin(2 * np.pi * 2.3 * x)
dis = np.cumsum(hz) / SR % 1
gic = suz(np.exp(-dis * 9) - 0.11, 480, 3400)
koy(kare("kardes") + 25, gic * zarf(len(x), 0.25, 0.6), 0.5, 0.35, 0.6)
akor(kare("kardes") + 34, kare("kardes", 1) + 4, (110.0, 164.8, 220.0, 329.6, 440.0), 0.62, 2600, 1.6, 0.35)
sec(kare("arkadas") + 10, 0.6)
hol(kare("arkadas") + 12, kare("soru", 1), 0.3)
sn = (kare("soru") + 40 - kare("arkadas") - 24) / FPS  # siren: uzaktan yaklaşır, duvarın arkasında
x = t(sn)
siren = np.sin(2 * np.pi * np.cumsum(720 + 330 * np.sin(2 * np.pi * 0.42 * x - np.pi / 2)) / SR)
siren = suz(np.tanh(2.5 * siren), 400, 1700)
koy(kare("arkadas") + 24, siren * zarf(len(x), 2.2, 1.6), 0.17, 0.2, 0.9)

# ---------------------------------------------------------------- soru ve slogan
koy(kare("soru") + 12, vurgu(), 0.6)
koy(kare("soru") + 36, vurgu(), 0.45)
akor(kare("soru") + 6, kare("geri") + 10, (87.3, 130.8, 174.6), 0.4, 700, 1.0, 0.5)
koy(kare("geri") - 6, ruzgar(2.3, 5000, 260), 0.55)
akor(kare("geri"), kare("slogan") + 4, (98.0, 146.8, 196.0, 293.7), 0.5, 1500)
akor(kare("slogan") - 4, Z["kare"], (87.3, 130.8, 174.6, 220.0, 261.6, 349.2), 0.75, 2400, 0.25, 1.4)
for i, (f, g) in enumerate(((349.2, 0.8), (440.0, 0.8), (523.3, 1.0))):
    koy(kare("slogan") - 4 + i * 11, vurgu(), 0.35 * g)
    koy(kare("slogan") - 4 + i * 11, cinlama(f, 2.2), 0.2 * g, (-0.3, 0, 0.3)[i], 0.7)

# ---------------------------------------------------------------- yankı ve son düzey
x = t(1.5)
oda = np.stack([suz(rng.normal(0, 1, len(x)), 200, 5200) * np.exp(-x * 4.2) for _ in range(2)], 1)
oda /= np.sqrt((oda**2).sum(0))
isl = np.stack([fftconvolve(yanki[:, i], oda[:, i])[:N] for i in range(2)], 1)
son = suz(np.moveaxis(kuru + 0.9 * isl, 1, 0), 28, None).T
son = np.tanh(son / np.percentile(np.abs(son), 99.7) * 0.8)
son[-int(0.5 * SR) :] *= np.linspace(1, 0, int(0.5 * SR))[:, None]
wavfile.write(sys.argv[1], SR, (son / np.abs(son).max() * 0.89 * 32767).astype(np.int16))
print(f"{N / SR:.1f} sn, tepe {np.abs(son).max():.2f}, rms {np.sqrt((son**2).mean()):.3f}")
