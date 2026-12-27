"""Prototip oyunun iki anı, F Blok'un bodrumundaki laboratuvarda, gece.

    python lab.py depo  --cikti depo.png  --en 1700 --ornek 44    # Deniz ekranda silinen depoyu görür (arkadan)
    python lab.py masa  --cikti masa.png  --en 1700 --ornek 44    # boş test masası: çay bardağı, yağlı eldiven, aralık kapı

Birim: 1 birim = 1 m. Kamera -y yönünden bakar.
"""
import argparse
import math
import random
import sys
import tempfile
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector
from PIL import Image, ImageDraw, ImageFont

sys.path.insert(0, str(Path(__file__).resolve().parent))
import kristal as k  # noqa: E402
import masa as ms  # noqa: E402
import nesneler as n  # noqa: E402
import temel as d  # noqa: E402
from kapi import kapsul, siva, smin  # noqa: E402
from kristal import aga, boru, isik, krom  # noqa: E402
from nesneler import boya, isik_alani  # noqa: E402
from temel import bos, kure, kutu, silindir, srgb  # noqa: E402

M = ms.MASA


# ---------------------------------------------------------------- ekranlar ve etiketler

def _yazi(kalin, boy):
    return ImageFont.truetype(str(d.KOK / f"yazi/Montserrat-{kalin}.ttf"), boy)


def resimler(kl):
    im = Image.new("RGB", (1600, 1000), "#0d111b")  # dizüstü: silinmiş kod deposu
    c = ImageDraw.Draw(im)
    c.rectangle((0, 0, 1600, 92), fill="#171d2c")
    for i, r in enumerate(("#ff4a55", "#5a657c", "#5a657c")):
        c.ellipse((44 + i * 48, 32, 72 + i * 48, 60), fill=r)
    c.text((250, 22), "bitirme-projesi", font=_yazi(700, 40), fill="#aab4c8")
    c.rounded_rectangle((110, 190, 1490, 640), 26, fill="#3a0a12", outline="#ff2a38", width=7)
    c.text((180, 240), "Depo silindi", font=_yazi(900, 168), fill="#ffffff")
    c.text((184, 462), "19 dakika önce", font=_yazi(700, 100), fill="#ff8a90")
    c.text((130, 720), "Silen hesap:", font=_yazi(500, 82), fill="#aab4c8")
    c.text((700, 712), "deniz", font=_yazi(900, 94), fill="#ffffff")
    c.rounded_rectangle((130, 880, 820, 900), 9, fill="#2a3246")
    im.save(kl / "depo.png")

    im = Image.new("RGB", (900, 640), "#03110f")  # osiloskop
    c = ImageDraw.Draw(im)
    for i in range(1, 10):
        c.line((i * 90, 0, i * 90, 640), fill="#0d3a36", width=2)
    for i in range(1, 8):
        c.line((0, i * 80, 900, i * 80), fill="#0d3a36", width=2)
    c.line([(x, 320 + 4 * math.sin(x * 0.7)) for x in range(900)], fill="#5fffe0", width=8)
    im.save(kl / "osiloskop.png")

    im = Image.new("RGB", (600, 240), "#120203")  # güç kaynağı: gerilim var, akım yok
    c = ImageDraw.Draw(im)
    c.text((40, 40), "12.0", font=_yazi(700, 140), fill="#ff2a22")
    c.text((385, 95), "0.00", font=_yazi(700, 74), fill="#ff2a22")
    im.save(kl / "guc.png")

    im = Image.new("RGB", (1000, 420), "#f3eee2")  # boş kalan yerin etiketi
    c = ImageDraw.Draw(im)
    c.rectangle((0, 0, 1000, 92), fill="#c4000f")
    c.text((44, 16), "AR-GE PROJE PAZARI", font=_yazi(700, 50), fill="#ffffff")
    c.text((44, 130), "KONTROL KARTI", font=_yazi(900, 104), fill="#15161c")
    c.text((48, 284), "Deniz  /  sergiye hazır", font=_yazi(500, 64), fill="#3a3d48")
    im.save(kl / "etiket.png")


# ---------------------------------------------------------------- nesneler

def ekranli(ad, guc):
    m = n.baski(ad, guc)
    t = m.node_tree
    b = t.nodes["Principled BSDF"]
    for l in list(b.inputs["Base Color"].links):
        t.links.remove(l)
    b.inputs["Base Color"].default_value = (0, 0, 0, 1)
    b.inputs["Roughness"].default_value = 0.2
    return m


def dizustu(x, y, don, guc=1.5, yat=-17):
    once = set(bpy.data.objects)
    g = ms.dizustu(x, y, don)
    for o in set(bpy.data.objects) - once:  # yazı ekranının yerine silinen depo
        if o.type == "MESH" and o.data.materials[0].name.startswith("baski"):
            o.data.materials.clear()
            o.data.materials.append(ekranli("depo", guc))
        if o.name.startswith("kapak"):
            o.rotation_euler.x = math.radians(yat)
    return g


def eldiven(konum, don, kaldir=0.0):
    """Örgü iş eldiveni: parmakları ve avcu kauçuk kaplı, yer yer makine yağı; boş bileği kameraya açık. Birim: cm."""
    from skimage.measure import marching_cubes

    ad = 0.1
    X, Y, Z = np.meshgrid(np.arange(-9.5, 6.4, ad), np.arange(-8.6, 20.4, ad), np.arange(-0.4, 5.0, ad), indexing="ij")
    P = np.stack([X, Y, Z], -1).astype(np.float32)
    yas = P * np.array((1, 1, 1.28), np.float32)  # yassı
    q = np.maximum(np.abs(P - (0.0, 5.0, 1.35)) - (3.1, 3.9, 0.35), 0)
    s = np.linalg.norm(q * (1, 1, 1.15), axis=-1) - 1.05
    parmak = [(-3.05, 9.0, -11, 7.0, 1.5), (-1.02, 9.6, -3, 8.2, 2.3), (1.05, 9.4, 5, 7.6, 1.9), (2.95, 8.4, 15, 5.9, 1.2)]
    for x, y, a, boy, kalk in parmak:
        r = math.radians(a)
        yon = np.array((math.sin(r), math.cos(r), 0))
        a0, a1, a2, a3 = (np.array((x, y, 1.4)) + yon * boy * t + (0, 0, h) for t, h in ((0, 0), (0.38, kalk * 0.62), (0.72, kalk * 0.5), (1.0, -0.25)))
        f = smin(kapsul(yas, a0 * (1, 1, 1.28), a1 * (1, 1, 1.28), 1.08, 1.02), kapsul(yas, a1 * (1, 1, 1.28), a2 * (1, 1, 1.28), 1.02, 0.97), 0.35)
        s = smin(s, smin(f, kapsul(yas, a2 * (1, 1, 1.28), a3 * (1, 1, 1.28), 0.97, 0.86), 0.35), 0.5)
    bas = smin(kapsul(yas, (-2.6, 2.4, 1.8), (-5.4, 5.6, 2.3), 1.35, 1.12), kapsul(yas, (-5.4, 5.6, 2.3), (-6.7, 9.0, 1.45), 1.12, 0.92), 0.4)
    s = smin(s, bas, 0.9)
    # bilek: yarı çökmüş, içi boş konç
    t = np.clip((-Y + 1.5) / 9, 0, 1)
    ex, ez, mz = 3.6 + 1.5 * t, 1.3 + 1.25 * t, 1.45 + 1.05 * t
    e = np.sqrt((X / ex) ** 2 + ((Z - mz) / ez) ** 2 + 1e-6)
    konc = np.maximum((e - 1) * np.minimum(ex, ez), np.maximum(Y - 1.5, -6.2 - Y))
    s = smin(s, konc, 0.7)
    s = np.maximum(s, -np.maximum((e - 1) * np.minimum(ex, ez) + 0.24, Y + 0.6))
    # kırışık, örgü lastiği, zemine oturma
    ac = np.arctan2(Z - mz, X)
    s = s + 0.055 * np.sin(ac * 34) * np.clip(-Y - 0.3, 0, 1)
    s = s + 0.09 * np.sin(1.5 * Y + 1.2 * np.sin(0.9 * X) + 0.6 * Z) * np.exp(-((Y - 1.6) / 2.6) ** 2)
    s = s + 0.07 * np.sin(2.3 * X - 1.1 * Y + 2 * np.sin(0.5 * Y)) * np.exp(-((Y - 6.5) / 3.5) ** 2)
    s = np.maximum(s, -Z)
    v, f, _, _ = marching_cubes(s, 0, spacing=(ad,) * 3)
    v += (-9.5, -8.6, -0.4)
    m, t_, b = k._yeni("eldiven")
    N = t_.nodes.new
    kap = N("ShaderNodeAttribute")
    kap.attribute_name = "kaplama"
    koor = N("ShaderNodeTexCoord")
    yag, orgu, ince = N("ShaderNodeTexNoise"), N("ShaderNodeTexWave"), N("ShaderNodeTexNoise")
    yag.inputs["Scale"].default_value, yag.inputs["Detail"].default_value, yag.inputs["Roughness"].default_value = 0.34, 9, 0.66
    orgu.inputs["Scale"].default_value, orgu.inputs["Distortion"].default_value, orgu.inputs["Detail"].default_value = 3.2, 1.2, 1
    ince.inputs["Scale"].default_value = 4.5
    for q_ in (yag, orgu, ince):
        t_.links.new(koor.outputs["Object"], q_.inputs["Vector"])
    r = N("ShaderNodeValToRGB")
    r.color_ramp.elements[0].position, r.color_ramp.elements[1].position = 0.52, 0.64

    def kar(a, b_, fac):
        x = N("ShaderNodeMix")
        x.data_type = "RGBA"
        for i, q_ in ((6, a), (7, b_)):
            if isinstance(q_, tuple):
                x.inputs[i].default_value = q_
            else:
                t_.links.new(q_, x.inputs[i])
        t_.links.new(fac, x.inputs[0])
        return x.outputs[2]

    t_.links.new(yag.outputs[0], r.inputs[0])
    govde = kar(srgb("#D9D0B8"), srgb("#2C5FA8"), kap.outputs["Fac"])
    t_.links.new(kar(govde, srgb("#1A130C"), r.outputs[0]), b.inputs["Base Color"])
    pur = kar((0.92,) * 3 + (1,), (0.42,) * 3 + (1,), kap.outputs["Fac"])
    t_.links.new(kar(pur, (0.2,) * 3 + (1,), r.outputs[0]), b.inputs["Roughness"])
    kab = N("ShaderNodeBump")
    kab.inputs["Distance"].default_value = 0.08
    kab.inputs["Strength"].default_value = 0.55
    t_.links.new(kar(orgu.outputs[0], ince.outputs[0], kap.outputs["Fac"]), kab.inputs["Height"])
    t_.links.new(kab.outputs[0], b.inputs["Normal"])
    o = aga(None, v, f[:, ::-1], m, donus=(0, 0, don), konum=konum)
    o.scale = (0.0112,) * 3
    o.rotation_euler.x = math.radians(kaldir)
    oz = o.data.attributes.new("kaplama", "FLOAT", "POINT")
    for w, q_ in zip(o.data.vertices, oz.data):
        c = w.co
        sinir = 7.4 + 0.5 * math.sin(c.x * 1.3) + 0.22 * math.sin(c.x * 4.1 + 1) + 1.5 * (c.z - 1.6)
        basp = c.x < -4.2
        serit = 1 if -6.1 < c.y < -5.3 else 0
        q_.value = max(serit, min(1, max(0, ((c.y - (4.4 if basp else sinir)) / 0.25))), 1 if c.z < 0.8 and c.y > 0 else 0)
    return o


def osiloskop(x, y, z, don):
    g = bos("osiloskop", (x, y, z))
    g.rotation_euler.z = math.radians(don)
    kutu(g, 0, 0, 0.01, 0.33, 0.14, 0.17, boya("#C8CACF", 0.45), 0.012)
    kutu(g, 0, -0.071, 0.018, 0.316, 0.006, 0.154, boya("#23262E", 0.4), 0.006)
    n.levha(g, -0.055, -0.0752, 0.102, 0.18, 0.126, ekranli("osiloskop", 1.6))
    for i in range(3):
        for j in range(2):
            silindir(g, 0.066 + i * 0.034, -0.074, 0.07 + j * 0.055, 0.0105, 0.014, boya("#8F939C", 0.35), donus=(90, 0, 0), pah=0.002)
    for i in range(4):
        silindir(g, -0.12 + i * 0.05, -0.074, 0.03, 0.0065, 0.016, krom("#C9A24A", 0.25), donus=(90, 0, 0), pah=0.001)


def guc_kaynagi(x, y, z, don):
    g = bos("guc", (x, y, z))
    g.rotation_euler.z = math.radians(don)
    kutu(g, 0, 0, 0.006, 0.20, 0.24, 0.15, boya("#3A3E49", 0.5), 0.006)
    n.levha(g, 0, -0.1212, 0.118, 0.15, 0.06, ekranli("guc", 3.2))
    for i in (-1, 0, 1):
        silindir(g, i * 0.05, -0.12, 0.062, 0.012, 0.016, boya("#14151A", 0.3), donus=(90, 0, 0), pah=0.002)
        silindir(g, i * 0.05, -0.12, 0.027, 0.0075, 0.018, boya(("#C4000F", "#1E8A4A", "#111217")[i + 1], 0.3), donus=(90, 0, 0), pah=0.002)


def cekmeceler(x, y, z, a, b, sut, sat, tohum=3):
    """Parça kutuları: yarı saydam küçük çekmeceler."""
    rnd = random.Random(tohum)
    kutu(None, x, y, z, a, 0.15, b, boya("#1B2130", 0.5), 0.006)
    e, h = a / sut, b / sat
    renk = [boya(r, 0.25, 0.4) for r in ("#6B7486", "#8A93A5", "#5A6275", "#7A2A30", "#A2A9B8")]
    for i in range(sut):
        for j in range(sat):
            kutu(None, x - a / 2 + (i + 0.5) * e, y - 0.078, z + j * h + h * 0.08, e * 0.9, 0.012, h * 0.84, rnd.choice(renk), 0.004)
            kutu(None, x - a / 2 + (i + 0.5) * e, y - 0.088, z + j * h + h * 0.2, e * 0.36, 0.012, h * 0.14, boya("#C9CEDA", 0.4), 0.003)


def kablo(yol, renk, r=0.0024, uc=None):
    p = n.yumusat(yol, 12)
    boru(p, r, boya(renk, 0.38, 0.2))
    if uc:
        kutu(None, *p[-1][:2], p[-1][2] - 0.004, 0.024, 0.012, 0.009, boya(uc, 0.4), 0.0015, (0, 0, math.degrees(math.atan2((p[-1] - p[-2]).y, (p[-1] - p[-2]).x))))


def bos_yer(x, y, don):
    """Antistatik örtü; kartın durduğu yer bantla çizili ama boş, vidaları ve kabloları ortada."""
    g = bos("ortu", (x, y, M))
    g.rotation_euler.z = math.radians(don)
    kutu(g, 0, 0, 0, 0.62, 0.40, 0.003, boya("#1D3A4C", 0.62, tumsek=0.12, olcek=300), 0.0015)
    bant, pir = boya("#E9E6DC", 0.6), krom("#C9A24A", 0.24)
    a, b = 0.235, 0.165
    for s in (-1, 1):
        kutu(g, 0, s * b / 2, 0.003, a + 0.012, 0.0075, 0.0005, bant, 0)
        kutu(g, s * a / 2, 0, 0.003, 0.0075, b + 0.012, 0.0005, bant, 0)
        for q in (-1, 1):
            silindir(g, s * (a / 2 - 0.022), q * (b / 2 - 0.022), 0.003, 0.0042, 0.013, pir, pah=0.0006, n=6)
    e = bos("etiket", (0.005, 0.128, 0.003), g)
    e.rotation_euler = [math.radians(q) for q in (-22, 0, 3)]
    n.levha(e, 0, 0, 0.033, 0.155, 0.065, n.baski("etiket")).rotation_euler.x = 0
    kutu(e, 0, 0.0012, 0.0, 0.157, 0.002, 0.067, boya("#D8D2C2", 0.8), 0.0005)
    return g


def cay(konum, olcek, altin):
    """Yarım bırakılmış çay."""
    e = n.cay(None, konum, olcek, altin)
    for o in e.children:  # çay sütununu yarıya indir
        m = o.data.materials[0].node_tree
        if any(q.type == "VOLUME_ABSORPTION" for q in m.nodes):
            for q in m.nodes:  # yoğunluk dünya biriminde ölçülür, bardak küçük
                if q.type == "VOLUME_ABSORPTION":
                    q.inputs["Density"].default_value = 3.4 / olcek
            for v in o.data.vertices:
                v.co.z = 0.262 + (v.co.z - 0.262) * 0.56 if v.co.z > 0.262 else v.co.z
            for v in o.data.vertices:  # bardağın iç duvarına yaslan
                r = math.hypot(v.co.x, v.co.y)
                if r > 0.3:
                    z = v.co.z
                    ic = np.interp(z, (0.28, 0.55, 0.95, 1.4), (0.5, 0.62, 0.6, 0.47)) + 0.012
                    v.co.x, v.co.y = v.co.x * ic / r, v.co.y * ic / r
    return e


def raf(y):
    """Tezgâhın üstünde raflar ve aletler; odak dışında kalır."""
    ahs = boya("#2A2D36", 0.5)
    for z in (1.30, 1.66):
        kutu(None, 0.35, y - 0.12, z, 3.2, 0.26, 0.025, ahs, 0.004)
    cekmeceler(-0.52, y - 0.12, 1.325, 0.62, 0.27, 6, 5)
    rnd = random.Random(5)
    x = 0.0
    while x < 0.8:  # klasörler
        w = rnd.uniform(0.03, 0.06)
        kutu(None, x + w / 2, y - 0.12, 1.325, w * 0.94, 0.2, rnd.uniform(0.22, 0.29), boya(rnd.choice(("#5A0D14", "#1F2B45", "#2B2F3A", "#7A7F8C", "#8E1420")), 0.6), 0.003)
        x += w
    renk = (("#FF2B2B", 16), ("#FFB262", 13), ("#3DFFB0", 8), ("#FF2B2B", 16), ("#8FB6FF", 11))
    for i in range(26):  # aletlerin ışıkları
        r, g = renk[i % 5]
        kure(None, rnd.uniform(-1.1, 1.9), y - 0.262, rnd.choice((1.30, 1.66)) + rnd.uniform(0.02, 0.27), rnd.uniform(0.0022, 0.0042), isik(r, g * rnd.uniform(0.5, 1.6)))


def basla():
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
    kl = Path(tempfile.mkdtemp())
    resimler(kl)
    ms.ekran_resmi(kl / "ekran.png")
    n.DOKU = kl
    w = bpy.data.worlds.new("gece")
    bpy.context.scene.world = w
    bg = next(q for q in w.node_tree.nodes if q.type == "BACKGROUND")
    bg.inputs[0].default_value, bg.inputs[1].default_value = srgb("#1A2238"), 0.28
    return krom("#C99A45", 0.17)


def tezgah(y0, y1, en):
    ust = boya("#5E636E", 0.5, 0.0, leke=0.12, olcek=9)
    kutu(None, 0.3, (y0 + y1) / 2, M - 0.03, en, y1 - y0, 0.03, ust, 0.004)
    kutu(None, 0.3, y0 + 0.004, M - 0.032, en, 0.012, 0.034, boya("#15171D", 0.5), 0.003)


def gizli(o):
    o.visible_camera = o.visible_glossy = False
    return o


# ---------------------------------------------------------------- iki an

def depo():
    altin = basla()
    kutu(None, 0.3, 1.12, 0, 6, 0.1, 3.2, siva("#39404F"), 0)
    tezgah(-0.02, 1.07, 3.6)
    raf(1.07)
    ms.yazan(0.0, -0.30, -14)
    dizustu(0.41, 0.24, -11, 1.35)
    ms.lamba(-0.56, 0.50, altin)
    osiloskop(1.02, 0.78, M, -12)
    cay((0.86, 0.27, M), 0.036, altin)
    eldiven((1.13, 0.22, M), 38, 0)
    isik_alani((0.32, 0.2, M + 0.16), (0.0, -0.4, 1.1), 0.24, 2.2, "#FFC9CC").visible_camera = False
    isik_alani((-1.5, 0.7, 1.75), (0.0, -0.3, 1.1), 0.5, 26, "#FFB070")
    gizli(isik_alani((-0.2, 0.1, 2.5), (0.3, 1.07, 1.25), 0.7, 16, "#7F97D8"))
    gizli(isik_alani((2.3, -0.6, 1.9), (0.9, 0.5, 0.8), 0.7, 13, "#FF5A50"))
    gizli(isik_alani((1.45, 0.1, 1.55), (0.95, 0.4, 0.78), 0.2, 6, "#FFD8B0"))


def aralik_kapi(x0, y, en=0.92, ac=25):
    """Arka duvarda aralık kapı; koridorun kırmızı acil ışığı içeri vurur."""
    duvar, kasa = siva("#3A4150"), boya("#1C2029", 0.45, 0.2)
    kutu(None, x0 - 3, y, 0, 6, 0.14, 3.0, duvar, 0)
    kutu(None, x0 + en + 3, y, 0, 6, 0.14, 3.0, duvar, 0)
    kutu(None, x0 + en / 2, y, 2.08, en, 0.14, 0.92, duvar, 0)
    for x in (x0 - 0.02, x0 + en + 0.02):
        kutu(None, x, y - 0.05, 0, 0.07, 0.12, 2.12, kasa, 0.006)
    kutu(None, x0 + en / 2, y - 0.05, 2.06, en + 0.11, 0.12, 0.07, kasa, 0.006)
    g = bos("kanat", (x0 + en, y - 0.05, 0))
    g.rotation_euler.z = math.radians(ac)
    yuz = boya("#5B6373", 0.42, 0.2)
    kutu(g, -en / 2, 0, 0.01, en, 0.045, 2.04, yuz, 0.004)
    silindir(g, -en + 0.07, -0.02, 1.02, 0.011, 0.05, krom("#D8DAE0", 0.2), donus=(90, 0, 0), pah=0.002)
    kutu(g, -en + 0.12, -0.075, 1.01, 0.13, 0.014, 0.02, krom("#D8DAE0", 0.2), 0.005)
    # koridor: karşı duvar kırmızı, tepede ışık kaynağı
    kutu(None, x0 + en / 2, y + 2.0, 0, 6, 0.1, 3, boya("#6A2024", 0.6), 0)
    isik_alani((x0 + 0.35, y + 1.1, 2.6), (x0 + 0.45, y + 1.5, 0.8), 0.5, 210, "#FF2A22")
    isik_alani((x0 + 0.33, y + 1.6, 2.1), (x0 - 0.4, y - 3.0, 0.7), 0.22, 300, "#FF2A22")


def masa():
    altin = basla()
    kutu(None, 0, 1, -0.05, 12, 12, 0.05, boya("#2A2E38", 0.22, 0.3, tumsek=0.03, olcek=6), 0)
    aralik_kapi(0.62, 3.0)
    tezgah(-0.62, 0.52, 3.4)
    bos_yer(0.10, 0.02, -4)
    dizustu(-0.335, 0.17, 25, 1.2, -20)
    cay((0.44, -0.10, M), 0.037, altin)
    kutu(None, 0.565, 0.22, M, 0.17, 0.11, 0.075, boya("#343A47", 0.5), 0.01, (0, 0, 14))  # alet kutusu; eldiven üstüne atılmış
    eldiven((0.625, 0.04, M + 0.001), 17, 31)
    guc_kaynagi(-0.03, 0.44, M, 5)
    for yol, r, u in (([(-0.07, 0.32, M + 0.03), (-0.10, 0.24, M + 0.02), (-0.06, 0.12, M + 0.004), (0.03, 0.05, M + 0.006), (0.055, 0.01, M + 0.008)], "#B0101A", "#E9E6DC"),
                      ([(-0.02, 0.32, M + 0.03), (-0.045, 0.24, M + 0.014), (0.0, 0.13, M + 0.004), (0.11, 0.055, M + 0.007), (0.14, 0.01, M + 0.008)], "#15161B", "#15161B"),
                      ([(-0.20, 0.10, M + 0.012), (-0.15, 0.0, M + 0.004), (-0.07, -0.05, M + 0.004), (0.04, -0.03, M + 0.010), (0.09, -0.05, M + 0.008)], "#D8DAE0", "#2A6FB0")):
        kablo(yol, r, uc=u)
    for i, (x, y) in enumerate(((0.27, -0.12), (0.305, -0.09), (0.29, -0.145))):  # sökülmüş vidalar
        silindir(None, x, y, M + 0.003, 0.0032, 0.009, krom("#C9CCD4", 0.2), donus=(90, 0, 40 * i), pah=0.0004, n=12)
    rnd = random.Random(9)  # arkadaki dolap ve ışıklar
    kutu(None, -1.35, 2.75, 0, 1.9, 0.4, 1.95, boya("#1F2430", 0.5), 0.01)
    for i in range(20):
        kure(None, rnd.uniform(-2.2, -0.45), 2.53, rnd.uniform(1.0, 1.85), rnd.uniform(0.005, 0.009), isik(("#FF2B2B", "#FFB262", "#8FB6FF", "#FF2B2B")[i % 4], rnd.uniform(8, 26)))
    gizli(isik_alani((1.35, -0.35, 1.7), (0.5, 0.05, M), 0.3, 13, "#FFCB98"))
    gizli(isik_alani((-0.9, -1.2, 2.0), (0.0, 0.1, M), 0.9, 9, "#AFC4FF"))
    gizli(isik_alani((-0.6, 0.9, 2.6), (1.2, 3.0, 1.0), 0.8, 55, "#8FA6DC"))
    isik_alani((-0.44, 0.10, M + 0.14), (0.0, -0.1, M), 0.22, 1.2, "#FFC9CC").visible_camera = False


def kamera(en, boy, an):
    if an == "depo":
        ms.kamera(en, boy)
        return
    s = bpy.context.scene
    c = bpy.data.cameras.new("kamera")
    c.lens, c.clip_end, c.clip_start = 40, 100, 0.05
    o = bpy.data.objects.new("kamera", c)
    s.collection.objects.link(o)
    o.location = (0.15, -1.36, 1.27)
    o.rotation_euler = (math.radians(74), 0, 0)
    c.shift_y = -0.05
    c.dof.use_dof = True
    c.dof.focus_distance = (Vector((0.45, 0.0, M + 0.04)) - o.location).length
    c.dof.aperture_fstop, c.dof.aperture_blades = 3.2, 9
    s.camera = o
    s.render.resolution_x, s.render.resolution_y, s.render.resolution_percentage = en, boy, 100


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("an", choices=("depo", "masa"))
    ap.add_argument("--cikti", required=True)
    ap.add_argument("--en", type=int, default=1700)
    ap.add_argument("--ornek", type=int, default=44)
    ap.add_argument("--oran", type=float, default=0.61)
    a = ap.parse_args()
    {"depo": depo, "masa": masa}[a.an]()
    kamera(a.en, round(a.en * a.oran), a.an)
    k.ciz(a.cikti, a.ornek, sicrama=10, film=True)
