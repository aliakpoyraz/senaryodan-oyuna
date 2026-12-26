"""Kapı sahnesinin kareleri: ışık katmanlarını kare kare toplar, film görüntüsüne çevirir.

    python kapi_kare.py <katman klasörü> <çıktı klasörü> [--en 1920] [--kareler 444-804] [--panel panel.png]
"""
import argparse
import glob
import json
import math
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from importlib.util import find_spec
from pathlib import Path

import cv2
import numpy as np
import OpenEXR
import PyOpenColorIO as ocio

BU = Path(__file__).resolve().parent
Z = json.loads((BU / "zaman.json").read_text())
C, VURUS = Z["cekim"], Z["vurus"]
KIRMIZI, HOL = np.array((1.0, 0.0103, 0.0130), np.float32), np.ones(3, np.float32)
P_KIRMIZI, P_MAVI = np.array((1.0, 0.02, 0.03), np.float32), np.array((0.03, 0.12, 1.0), np.float32)
ACILIS = 48


def yum(t):
    t = min(max(t, 0.0), 1.0)
    return t * t * (3 - 2 * t)


def ara(n, a, b):
    return yum((n - a) / (b - a))


@lru_cache(maxsize=26)
def oku(yol):
    while not yol.exists() and yol.stem.startswith("ac"):  # seyrek taslakta en yakın önceki kare
        yol = yol.with_name(f"ac{int(yol.stem[2:]) - 1:02d}.exr")
    k = OpenEXR.File(str(yol)).channels()
    a = next(iter(k.values())).pixels
    return np.asarray(a[..., :3], np.float32)


# ---------------------------------------------------------------- hangi karede hangi ışık

def poz(n):
    """Siluetin o karedeki duruşu."""
    uz = min(abs(n - v) for v in VURUS)
    return f"vur{(0, 5, 11, 18)[min(uz, 3)]:02d}"


def titre(n, bas):
    """Merdiven otomatiği: yanarken bir iki kez kırpışır."""
    return (0, 0.7, 0.9, 0.15, 0.1, 0.75, 1.0)[min(max(n - bas, 0), 6)]


def sars(n):
    """Her vuruşta cam zangırdar."""
    return sum(0.22 * math.exp(-(n - v) / 2.2) for v in VURUS if n >= v)


def isiklar(n):
    """[(katman, renk), ...], yakınlık"""
    a = C["kapi"][0]
    if n < C["kapi"][1]:
        hol, kir = 0.66 * ara(n, a, a + 44), titre(n, a + 30)
        k = kir * (1 + sars(n)) * (1 + 1.6 * ara(n, a + 92, a + 108) ** 2)
        return [("hol", hol * HOL), ("vuran", k * KIRMIZI), (poz(n), k)], 1.06 + 0.17 * ara(n, a, C["kapi"][1])
    if n < C["cal"][1]:
        k = 1 + sars(n)
        return [("hol", 0.85 * HOL), ("vuran", k * KIRMIZI), (poz(n), k)], YAKIN + 0.012 * (n - C["cal"][0]) / 72
    if n < C["siz"][1]:
        u = n - C["siz"][0]
        hol = 0.85 - 0.77 * (u >= 14)
        if u < 34:
            p = "vur18"
        else:
            p = ("inis018", "inis042", "inis070", "inis100")[min((u - 34) // 3, 3)]
        k = 1.0 if u < 54 else (0.0 if u < 63 else titre(u, 63) * 0.9)
        if u >= 58:
            p = "bos"
        return [("hol", hol * HOL), ("vuran", k * KIRMIZI), (p, k)], YAKIN + 0.012 + 0.03 * ara(u, 0, 84)
    if n < C["kardes"][1]:
        u = n - C["kardes"][0]
        if u < 12:  # geri sarma: aynı an baştan
            return isiklar(int(C["siz"][1] - 1 - u * 6.5))[0], YAKIN + 0.04 - 0.04 * u / 12
        if u < 22:
            p = ("vur18", "vur18", "inis018", "inis018", "inis042", "inis042", "inis070", "inis100", "inis100", "inis100")[u - 12]
            x = ara(u, 16, 22)
            l = [("hol", 0.85 * HOL * (1 - x)), ("vuran", KIRMIZI * (1 - x)), (p, 1 - x)]
            return l + ([("ac00", x * AC)] if x else []), YAKIN
        i = min(u - 22, ACILIS)
        x = ara(u, 70, 108)
        return [(f"ac{i:02d}", AC * (1 + 0.5 * x))], YAKIN + 0.05 * ara(u, 22, 108)
    if n < C["arkadas"][1]:
        u = n - C["arkadas"][0]
        if u < 12:
            return [(f"ac{max(0, 44 - u * 4):02d}", AC)], YAKIN + 0.05 * (1 - u / 12)
        hol = 0.85 - 0.50 * ara(u, 20, 30)
        l = [("hol", hol * HOL)]
        g = ara(u, 26, 34)
        k = 1 - 0.80 * g
        l += [("vuran", k * KIRMIZI), ("vur18" if u < 28 else ("inis018", "inis042", "inis070", "inis100")[min((u - 28) // 3, 3)], k)]
        return l + polis(u, g), YAKIN + 0.03 * ara(u, 12, 96)
    if n < C["soru"][1]:
        u = n - C["soru"][0]
        s = 1 - 0.80 * ara(u, 0, 14)
        g = ara(u, 78, 96)  # panele dönerken ilk hâline gelir
        l, y = isiklar(C["arkadas"][1] - 1)
        t = u + C["arkadas"][1] - C["arkadas"][0]
        l = [q for q in l if not q[0].startswith("polis")] + polis(t, 1 - ara(u, 0, 40))
        l = [(a_, b_ * s * (1 - g)) for a_, b_ in l]
        return l + [("hol", 0.85 * HOL * g), ("vuran", KIRMIZI * g), ("vur18", g)], y + (YAKIN - y) * yum(u / 95)
    return isiklar(C["cal"][1] - 1)[0], YAKIN


def polis(u, g):
    """Dönen tepe lambası: kırmızı soldan, mavi sağdan. Işığa duyarlılar için saniyede 3 çakışın altında kalır."""
    f = (u / 24 * 1.15) % 1

    def cak(o):
        return math.exp(-(((f - o + 0.5) % 1 - 0.5) / 0.10) ** 2)
    a, b = 2.6 * g * cak(0.20), 4.4 * g * cak(0.70)
    return [("polis_a", a * P_KIRMIZI), ("polis_b", b * P_MAVI), ("vuran", 0.7 * a * P_KIRMIZI + 0.9 * b * P_MAVI)] if g > 0.01 else []


YAKIN, AC = 1.22, 1.0

# ---------------------------------------------------------------- film

_y = ocio.Config.CreateFromFile(glob.glob(str(Path(find_spec("bpy").origin).parent / "*/datafiles/colormanagement/config.ocio"))[0])
_g = ocio.GroupTransform()
_g.appendTransform(ocio.LookTransform("Linear Rec.709", "Linear Rec.709", "AgX - Medium High Contrast"))
_g.appendTransform(ocio.DisplayViewTransform("Linear Rec.709", "sRGB", "AgX", looksBypass=True))
TON = _y.getProcessor(_g).getDefaultCPUProcessor()


def film(a, tohum):
    h, w = a.shape[:2]
    a = a * 2**0.6
    kucuk = cv2.resize(a, (w // 4, h // 4), interpolation=cv2.INTER_AREA)
    isik = kucuk.max(-1, keepdims=True)
    parlak = np.minimum(kucuk, 6) * np.clip((isik - 0.55) / 0.8, 0, 1)
    for oran, guc in ((0.004, 0.07), (0.014, 0.06), (0.05, 0.05), (0.13, 0.03)):
        a = a + guc * cv2.resize(cv2.GaussianBlur(parlak, (0, 0), oran * w / 4), (w, h), interpolation=cv2.INTER_CUBIC)
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    r2 = ((x - w / 2) ** 2 + (y - h / 2) ** 2) / (w / 2) ** 2
    a = np.ascontiguousarray(np.clip(a * (1 - 0.30 * r2)[..., None], 0, None).astype(np.float32))
    TON.applyRGB(a)
    # gölgeler hafif mavi, siyahlar derin (afişteki film.py ile aynı)
    lin = np.clip(a, 0, 1) ** 2.2
    lin = lin * (1 + (np.array([0.86, 1.0, 1.24], np.float32) - 1) * np.exp(-lin.mean(-1, keepdims=True) * 14)) - 0.0014
    a = np.ascontiguousarray(np.clip(lin, 0, None) ** (1 / 2.2))
    for i, s in ((0, 1.0008), (2, 0.9992)):  # renk sapması
        a[..., i] = cv2.warpAffine(a[..., i], np.float32([[s, 0, w / 2 * (1 - s)], [0, s, h / 2 * (1 - s)]]), (w, h), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    lum = a.mean(-1)
    gren = cv2.GaussianBlur(np.random.default_rng(tohum).normal(0, 1, (h, w)).astype(np.float32), (0, 0), 0.7 * w / 1920 + 0.15) * 1.7
    return a + (gren * 0.012 * (0.35 + 1.3 * np.sqrt(np.clip(lum * (1 - lum), 0, 1))))[..., None]


def topla(klasor, liste, yakin, en, boy, genis=1.0):
    """Katmanları toplar, kadrajı keser. genis: aynı yükseklikte daha geniş kadraj (panel görseli)."""
    top = None
    for ad, g in liste:
        if np.max(g) < 1e-4:
            continue
        k = cv2.resize(oku(klasor / f"{ad}.exr"), BOYUT, interpolation=cv2.INTER_CUBIC) if BOYUT != oku(klasor / f"{ad}.exr").shape[1::-1] else oku(klasor / f"{ad}.exr")
        top = k * np.asarray(g, np.float32) if top is None else top + k * np.asarray(g, np.float32)
    if top is None:
        return np.zeros((boy, en, 3), np.float32)
    H, W = top.shape[:2]
    h = H / yakin
    w = h * 16 / 9 * genis
    ox, oy = W * 0.5, H * 0.5
    o = en / w
    return cv2.warpAffine(np.maximum(top, 0), np.float32([[o, 0, en / 2 - o * ox], [0, boy / h, boy / 2 - boy / h * oy]]), (en, boy), flags=cv2.INTER_LINEAR if o > 0.8 else cv2.INTER_AREA, borderMode=cv2.BORDER_REPLICATE)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("klasor", type=Path)
    ap.add_argument("cikti", type=Path)
    ap.add_argument("--en", type=int, default=1920)
    ap.add_argument("--kareler", default="")
    ap.add_argument("--panel", type=Path, help="üçüncü panelin içine girecek 2349×1137 görsel")
    a = ap.parse_args()
    BOYUT = oku(a.klasor / "hol.exr").shape[1::-1]

    def yaz(yol, im):
        cv2.imwrite(str(yol), (np.clip(im[..., ::-1], 0, 1) * 255 + 0.5).astype(np.uint8), [cv2.IMWRITE_JPEG_QUALITY, 96])

    if a.panel:
        l, y = isiklar(C["cal"][0])
        yaz(a.panel, film(topla(a.klasor, l, y, 2349, 1137, 2349 / 1137 * 9 / 16), 1))
    a.cikti.mkdir(parents=True, exist_ok=True)
    if a.kareler:
        kareler = [k for q in a.kareler.split(",") for k in (range(int(q.split("-")[0]), int(q.split("-")[1])) if "-" in q else [int(q)])]
    else:
        kareler = [*range(*C["kapi"]), *range(C["cal"][0], C["soru"][1])]

    def is_(n):
        l, y = isiklar(n)
        yaz(a.cikti / f"{n:04d}.jpg", film(topla(a.klasor, l, y, a.en, round(a.en * 9 / 16)), n))

    with ThreadPoolExecutor(3) as h:
        list(h.map(is_, kareler))
    print(len(kareler), "kare")
