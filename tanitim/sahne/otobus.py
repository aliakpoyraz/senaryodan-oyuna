"""3. panelin karesi: yağmurlu gecede duraktan kalkan şehir otobüsü. Ölçüler metre.

    python otobus.py --cikti otobus.png --en 1400 --ornek 96
"""
import argparse
import math
import random
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
from temel import KOK, bos, kure, kutu, lamba, mat, silindir, srgb, yazi  # noqa: E402
from kristal import _yeni, aga, boru, ciz, krom  # noqa: E402

rnd = random.Random(11)


# ---------------------------------------------------------------- malzeme

def dugum(t, tur, **k):
    n = t.nodes.new(tur)
    for a, b in k.items():
        n.inputs[a.replace("_", " ")].default_value = b
    return n


def damlali(renk, metal=0.0, puruz=0.28, kat=1.0, guc=0.25):
    """Islak, üstünde yağmur damlaları olan boya."""
    m, t, b = _yeni("boya")
    b.inputs["Base Color"].default_value = srgb(renk)
    b.inputs["Metallic"].default_value = metal
    b.inputs["Roughness"].default_value = puruz
    b.inputs["Coat Weight"].default_value = kat
    b.inputs["Coat Roughness"].default_value = 0.04
    k = t.nodes.new("ShaderNodeTexCoord")
    v = dugum(t, "ShaderNodeTexVoronoi", Scale=34.0)
    r = dugum(t, "ShaderNodeMapRange")
    r.inputs[1].default_value, r.inputs[2].default_value, r.inputs[3].default_value, r.inputs[4].default_value = 0.0, 0.32, 1.0, 0.0
    bmp = dugum(t, "ShaderNodeBump", Strength=guc, Distance=0.01)
    t.links.new(k.outputs["Object"], v.inputs["Vector"])
    t.links.new(v.outputs["Distance"], r.inputs[0])
    t.links.new(r.outputs[0], bmp.inputs["Height"])
    t.links.new(bmp.outputs[0], b.inputs["Normal"])
    t.links.new(bmp.outputs[0], b.inputs["Coat Normal"])
    return m


def pencere(ton=(0.62, 0.68, 0.72), damla=True):
    """Filmli araç camı: içi görünür, dışarıyı da yansıtır."""
    m, t, b = _yeni("pencere")
    t.nodes.remove(b)
    say = t.nodes.new("ShaderNodeBsdfTransparent")
    say.inputs[0].default_value = (*ton, 1)
    par = t.nodes.new("ShaderNodeBsdfGlossy")
    par.inputs["Roughness"].default_value = 0.03
    fr = dugum(t, "ShaderNodeFresnel", IOR=1.5)
    kar = t.nodes.new("ShaderNodeMixShader")
    cik = next(n for n in t.nodes if n.type == "OUTPUT_MATERIAL")
    t.links.new(fr.outputs[0], kar.inputs[0])
    t.links.new(say.outputs[0], kar.inputs[1])
    t.links.new(par.outputs[0], kar.inputs[2])
    t.links.new(kar.outputs[0], cik.inputs["Surface"])
    if damla:
        k = t.nodes.new("ShaderNodeTexCoord")
        v = dugum(t, "ShaderNodeTexVoronoi", Scale=26.0)
        bmp = dugum(t, "ShaderNodeBump", Strength=0.35, Distance=0.02)
        t.links.new(k.outputs["Object"], v.inputs["Vector"])
        t.links.new(v.outputs["Distance"], bmp.inputs["Height"])
        t.links.new(bmp.outputs[0], par.inputs["Normal"])
        t.links.new(bmp.outputs[0], fr.inputs["Normal"])
    return m


def parla(renk, guc):
    return mat(renk, 0.4, isik=guc)


def asfalt():
    m, t, b = _yeni("asfalt")
    k = t.nodes.new("ShaderNodeTexCoord")
    ince = dugum(t, "ShaderNodeTexNoise", Scale=95.0, Detail=5.0, Roughness=0.7)
    buyuk = dugum(t, "ShaderNodeTexNoise", Scale=0.62, Detail=4.0, Roughness=0.55)
    dalga = dugum(t, "ShaderNodeTexNoise", Scale=9.0, Detail=2.0)
    su = dugum(t, "ShaderNodeMapRange")  # 1: su birikintisi
    su.interpolation_type = "SMOOTHSTEP"
    su.inputs[1].default_value, su.inputs[2].default_value = 0.46, 0.57
    pr = dugum(t, "ShaderNodeMapRange")
    pr.inputs[3].default_value, pr.inputs[4].default_value = 0.30, 0.025
    renk = t.nodes.new("ShaderNodeMix")
    renk.data_type = "RGBA"
    renk.inputs[6].default_value, renk.inputs[7].default_value = (0.030, 0.031, 0.035, 1), (0.008, 0.009, 0.011, 1)
    guc = dugum(t, "ShaderNodeMapRange")
    guc.inputs[3].default_value, guc.inputs[4].default_value = 0.55, 0.0
    b1 = dugum(t, "ShaderNodeBump", Distance=0.012)
    b2 = dugum(t, "ShaderNodeBump", Strength=0.10, Distance=0.02)
    for n in (ince, buyuk, dalga):
        t.links.new(k.outputs["Object"], n.inputs["Vector"])
    t.links.new(buyuk.outputs[0], su.inputs[0])
    for n in (pr, guc):
        t.links.new(su.outputs[0], n.inputs[0])
    t.links.new(su.outputs[0], renk.inputs[0])
    t.links.new(renk.outputs[2], b.inputs["Base Color"])
    t.links.new(pr.outputs[0], b.inputs["Roughness"])
    t.links.new(guc.outputs[0], b1.inputs["Strength"])
    t.links.new(ince.outputs[0], b1.inputs["Height"])
    t.links.new(dalga.outputs[0], b2.inputs["Height"])
    t.links.new(b1.outputs[0], b2.inputs["Normal"])
    t.links.new(b2.outputs[0], b.inputs["Normal"])
    return m


def parke():
    m, t, b = _yeni("parke")
    k = t.nodes.new("ShaderNodeTexCoord")
    br = dugum(t, "ShaderNodeTexBrick", Scale=1.0, Mortar_Size=0.006)
    br.inputs["Color1"].default_value, br.inputs["Color2"].default_value, br.inputs["Mortar"].default_value = (0.085, 0.082, 0.08, 1), (0.055, 0.054, 0.056, 1), (0.012, 0.012, 0.013, 1)
    br.inputs["Brick Width"].default_value, br.inputs["Row Height"].default_value = 0.4, 0.2
    n = dugum(t, "ShaderNodeTexNoise", Scale=1.7, Detail=5.0)
    r = dugum(t, "ShaderNodeMapRange")
    r.inputs[1].default_value, r.inputs[2].default_value, r.inputs[3].default_value, r.inputs[4].default_value = 0.4, 0.62, 0.38, 0.07
    bmp = dugum(t, "ShaderNodeBump", Strength=0.6, Distance=0.01)
    t.links.new(k.outputs["Object"], br.inputs["Vector"])
    t.links.new(k.outputs["Object"], n.inputs["Vector"])
    t.links.new(br.outputs["Color"], b.inputs["Base Color"])
    t.links.new(n.outputs[0], r.inputs[0])
    t.links.new(r.outputs[0], b.inputs["Roughness"])
    t.links.new(br.outputs["Fac"], bmp.inputs["Height"])
    bmp.invert = True
    t.links.new(bmp.outputs[0], b.inputs["Normal"])
    return m


def cephe(tohum):
    """Pencereleri kimisi ışıklı, perdeli apartman cephesi (doku olarak çizilir)."""
    r = np.random.default_rng(tohum)
    kat, sut, p = 9, 8, 96
    im = np.zeros((kat * p, sut * p, 4), np.float32)
    im[..., :3] = np.array([[0.030, 0.026, 0.026], [0.022, 0.026, 0.036], [0.034, 0.030, 0.026]][tohum % 3])
    im[..., 3] = 1
    em = np.zeros_like(im)
    em[..., 3] = 1
    y = np.linspace(0, 1, 58)[:, None]
    for i in range(kat):
        im[i * p : i * p + 7, :, :3] *= 1.9  # kat silmesi
        for j in range(sut):
            a, b = i * p + 20, j * p + (12 if j % 2 else 22)
            g = 62 if j % 2 == 0 else 44
            im[a - 3 : a + 61, b - 3 : b + g + 3, :3] = 0.075
            im[a : a + 58, b : b + g, :3] = 0.008
            if r.random() < 0.36:
                c = np.array([[1.0, 0.62, 0.28], [1.0, 0.74, 0.44], [0.85, 0.88, 1.0], [1.0, 0.52, 0.2]][r.integers(4)])
                isi = r.uniform(0.25, 1.0) * (0.55 + 0.45 * y) * np.ones((58, g))
                if r.random() < 0.6:  # perde
                    w = int(g * r.uniform(0.15, 0.4))
                    isi[:, :w] *= 0.35
                    isi[:, -w:] *= 0.35
                isi[:, g // 2 - 1 : g // 2 + 1] *= 0.15
                em[a : a + 58, b : b + g, :3] = isi[..., None] * c
    m, t, bs = _yeni("cephe")
    for ad, dizi, giris in (("renk", im, "Base Color"), ("isik", em, "Emission Color")):
        res = bpy.data.images.new(f"{ad}{tohum}", dizi.shape[1], dizi.shape[0], float_buffer=True)
        res.colorspace_settings.name = "Non-Color"
        res.pixels.foreach_set(dizi.ravel())
        res.update()
        n = t.nodes.new("ShaderNodeTexImage")
        n.image = res
        t.links.new(n.outputs[0], bs.inputs[giris])
    bs.inputs["Emission Strength"].default_value = 1.5
    bs.inputs["Roughness"].default_value = 0.55
    return m


_vitrin = {}


def vitrin(tohum, acik):
    """Raflı, içi ışıklı dükkân camı dokusu."""
    if (tohum, acik) in _vitrin:
        return _vitrin[tohum, acik]
    r = np.random.default_rng(100 + tohum)
    h, w = 160, 320
    y, x = np.mgrid[0:h, 0:w]
    c = np.array([[1.0, 0.72, 0.42], [1.0, 0.86, 0.66], [0.9, 0.95, 1.0]][tohum % 3])
    isi = (0.25 + 0.75 * (y / h) ** 1.6) * (0.75 + 0.25 * np.sin(x / w * np.pi * 5) ** 2)
    im = np.ones((h, w, 4), np.float32)
    im[..., :3] = isi[..., None] * c
    for ry in range(12, 110, 24):  # raflardaki eşyalar
        q = 4
        while q < w - 14:
            g, b = int(r.integers(5, 16)), int(r.integers(8, 20))
            if r.random() < 0.85:
                im[ry : ry + b, q : q + g, :3] *= r.uniform(0.15, 1.0, 3)
            q += g + 2
        im[ry - 3 : ry, :, :3] *= 0.3
    for _ in range(int(r.integers(0, 3))):  # içerideki insanlar
        q = int(r.integers(30, w - 40))
        im[0:92, q : q + 26, :3] *= 0.12
        im[90:108, q + 7 : q + 19, :3] *= 0.15
    if not acik:
        im[..., :3] *= 0.05
    m, t, b = _yeni("vitrin")
    res = bpy.data.images.new(f"vitrin{tohum}{acik}", w, h, float_buffer=True)
    res.colorspace_settings.name = "Non-Color"
    res.pixels.foreach_set(im.ravel())
    res.update()
    n = t.nodes.new("ShaderNodeTexImage")
    n.image = res
    b.inputs["Base Color"].default_value = (0.01, 0.01, 0.01, 1)
    b.inputs["Roughness"].default_value = 0.05
    t.links.new(n.outputs[0], b.inputs["Emission Color"])
    b.inputs["Emission Strength"].default_value = 3.0
    _vitrin[tohum, acik] = m
    return m


def duvar(p0, p1, h, m, z=0.0):
    o = aga(None, [(*p0, z), (*p1, z), (*p1, z + h), (*p0, z + h)], [(0, 1, 2, 3)], m)
    uv = o.data.uv_layers.new(name="uv")
    for l, k in zip(uv.data, ((0, 0), (1, 0), (1, 1), (0, 1))):
        l.uv = k
    return o


# ---------------------------------------------------------------- otobüs

def yolcu(e, x, y, z, oturan=False):
    c = mat(rnd.choice(("#1C2233", "#2B2B30", "#3A2530", "#26343A")), 0.9)
    t = z + (0.35 if oturan else 0.0)
    if not oturan:
        silindir(e, x, y, z, 0.13, 0.85, mat("#14161E", 0.9), 0.15, 0.03)
        t = z + 0.8
    kure(e, x, y, t + 0.36, 0.23, c, (0.98, 0.62, 1.45))
    silindir(e, x, y, t + 0.6, 0.06, 0.14, mat("#B98A6A", 0.7), pah=0.01)
    kure(e, x, y, t + 0.84, 0.105, mat("#C0906F", 0.7), (0.9, 1, 1.2))
    kure(e, x, y - 0.015, t + 0.875, 0.112, mat(rnd.choice(("#120D0B", "#2A1A12", "#0C0C0E")), 0.9), (0.95, 1, 1.12))


G, U = 2.55, 11.9  # en, boy; arka yüz y=0, ön yüz y=U
KOSE = 0.25


def govde_boyasi():
    """Kırmızı boya: aşağıda çamur, dikey su izleri, damlalar. İç yüzü açık gri kaplama."""
    m, t, b = _yeni("govde")
    bag = t.links.new
    k, ay = t.nodes.new("ShaderNodeTexCoord"), t.nodes.new("ShaderNodeSeparateXYZ")
    bag(k.outputs["Object"], ay.inputs[0])
    alt = dugum(t, "ShaderNodeMapRange")
    alt.inputs[1].default_value, alt.inputs[2].default_value, alt.inputs[3].default_value, alt.inputs[4].default_value = 0.35, 1.45, 0.85, 0.10
    bag(ay.outputs[2], alt.inputs[0])
    ol = t.nodes.new("ShaderNodeMapping")
    ol.inputs["Scale"].default_value = (9, 9, 0.55)
    bag(k.outputs["Object"], ol.inputs[0])
    iz, leke = dugum(t, "ShaderNodeTexNoise", Scale=2.2, Detail=6.0, Roughness=0.62), dugum(t, "ShaderNodeTexNoise", Scale=3.1, Detail=8.0, Roughness=0.7)
    bag(ol.outputs[0], iz.inputs["Vector"])
    bag(k.outputs["Object"], leke.inputs["Vector"])

    def islem(tur, a, c):
        n = t.nodes.new("ShaderNodeMath")
        n.operation = tur
        for g, d_ in zip(n.inputs, (a, c)):
            if isinstance(d_, (int, float)):
                g.default_value = d_
            else:
                bag(d_, g)
        return n.outputs[0]

    kirli = islem("MULTIPLY", alt.outputs[0], islem("MULTIPLY", islem("ADD", iz.outputs[0], leke.outputs[0]), 1.05))
    kirli = islem("MINIMUM", islem("MAXIMUM", islem("SUBTRACT", kirli, 0.12), 0.0), 0.88)
    renk = t.nodes.new("ShaderNodeMix")
    renk.data_type = "RGBA"
    renk.inputs[6].default_value, renk.inputs[7].default_value = srgb("#A8000C"), srgb("#2B211C")
    bag(kirli, renk.inputs[0])
    bag(renk.outputs[2], b.inputs["Base Color"])
    bag(islem("ADD", islem("MULTIPLY", kirli, 0.5), 0.3), b.inputs["Roughness"])
    bag(islem("SUBTRACT", 1.0, islem("MULTIPLY", kirli, 0.75)), b.inputs["Coat Weight"])
    b.inputs["Coat Roughness"].default_value = 0.05
    damla = None
    for olcek, guc in ((70.0, 0.30), (31.0, 0.22)):
        v, r = dugum(t, "ShaderNodeTexVoronoi", Scale=olcek), dugum(t, "ShaderNodeMapRange")
        r.inputs[1].default_value, r.inputs[2].default_value, r.inputs[3].default_value, r.inputs[4].default_value = 0.0, 0.26, 1.0, 0.0
        n = dugum(t, "ShaderNodeBump", Strength=guc, Distance=0.006)
        bag(k.outputs["Object"], v.inputs["Vector"])
        bag(v.outputs["Distance"], r.inputs[0])
        bag(r.outputs[0], n.inputs["Height"])
        if damla:
            bag(damla.outputs[0], n.inputs["Normal"])
        damla = n
    dalga = dugum(t, "ShaderNodeTexNoise", Scale=1.1, Detail=1.0)  # sac dalgası
    n = dugum(t, "ShaderNodeBump", Strength=0.10, Distance=0.05)
    bag(k.outputs["Object"], dalga.inputs["Vector"])
    bag(dalga.outputs[0], n.inputs["Height"])
    bag(n.outputs[0], b.inputs["Normal"])
    bag(damla.outputs[0], b.inputs["Coat Normal"])
    # iç yüz
    ic, geo, kar = t.nodes.new("ShaderNodeBsdfDiffuse"), t.nodes.new("ShaderNodeNewGeometry"), t.nodes.new("ShaderNodeMixShader")
    ic.inputs[0].default_value = (0.35, 0.35, 0.37, 1)
    cik = next(q for q in t.nodes if q.type == "OUTPUT_MATERIAL")
    bag(geo.outputs["Backfacing"], kar.inputs[0])
    bag(b.outputs[0], kar.inputs[1])
    bag(ic.outputs[0], kar.inputs[2])
    bag(kar.outputs[0], cik.inputs["Surface"])
    return m


def kesit(z):
    """Yükseklikte gövdenin içe çekilmesi: etek, bel, camlarda daralma, tavan kavisi."""
    return float(np.interp(z, (0.28, 0.34, 0.46, 1.25, 2.42, 2.60, 2.74, 2.85, 2.93, 2.98), (0.07, 0.02, 0, 0, 0.05, 0.075, 0.13, 0.23, 0.40, 0.66)))


def yuzey(x, z):
    """Arka yüzün y'si (x'e ve yüksekliğe göre): hafif bombeli, köşelerde yuvarlak."""
    a = G / 2 - kesit(z)
    r = KOSE
    y0 = kesit(z) * 1.25 + max(0, z - 1.5) * 0.045
    ax = abs(x)
    bombe = 0.055 * (min(ax, a) / a) ** 2
    if ax <= a - r:
        return y0 + bombe
    d_ = min(ax - (a - r), r * 0.9999)
    return y0 + bombe + r - math.sqrt(r * r - d_ * d_)


def kabuk(e):
    zz = sorted({round(float(q), 4) for q in [*np.linspace(0.28, 2.98, 70), 0.52, 0.80, 1.50, 1.30, 1.50, 1.56, 2.34, 2.40, 2.36]})
    xx = [*np.linspace(-1.025, 1.025, 42), -0.98, 0.98, -0.92, 0.92]
    aci = np.linspace(0, math.pi / 2, 12)[1:]
    kapi = [(3.86, 5.22), (9.7, 11.06)]
    direk_y = np.arange(0.62, U, 1.42)
    yy = sorted({round(float(q), 4) for q in [*np.linspace(KOSE + 0.06, U, 80), *(direk_y - 0.045), *(direk_y + 0.045), *[q for k in kapi for q in k]]})
    v, f, mi = [], [], []
    sol = None
    for z in zz:
        a = G / 2 - kesit(z)
        hat = []
        for y in reversed(yy):
            hat.append((-a, max(y, yuzey(a, z)), z, "yan"))
        for q in reversed(aci):
            x = a - KOSE + KOSE * math.sin(q)
            hat.append((-x, yuzey(x, z), z, "kose"))
        for x in sorted(set(xx)):
            q = x * (a - KOSE) / 1.025
            hat.append((q, yuzey(q, z), z, "arka"))
        for q in aci:
            x = a - KOSE + KOSE * math.sin(q)
            hat.append((x, yuzey(x, z), z, "kose"))
        for y in yy:
            hat.append((a, max(y, yuzey(a, z)), z, "yan"))
        n = len(hat)
        bas = len(v)
        v += [h[:3] for h in hat]
        if sol is not None:
            for i in range(n - 1):
                x, y = (hat[i][0] + hat[i + 1][0]) / 2, (hat[i][1] + hat[i + 1][1]) / 2
                zo = (z + onceki) / 2
                yan = hat[i][3] == "yan" and hat[i + 1][3] == "yan"
                w = 0
                if yan and y > 0.45:
                    kp = x > 0 and any(a_ < y < b_ for a_, b_ in kapi)
                    if kp and zo > 0.42 and zo < 2.40:
                        w = 3
                    elif 1.30 < zo < 2.40:
                        w = 2 if (zo < 1.36 or zo > 2.34 or np.abs(direk_y - y).min() < 0.045) else 1
                elif not yan:
                    if abs(x) < 1.0 and 1.50 < zo < 2.40:
                        w = 1 if abs(x) < 0.93 and 1.56 < zo < 2.36 else 2
                    elif 0.99 < abs(x) < 1.24 and 0.80 < zo < 1.50:
                        w = 2
                if zo < 0.52 and w == 0:
                    w = 4
                f.append((sol + i, sol + i + 1, bas + i + 1, bas + i))
                mi.append(w)
        sol, onceki = bas, z
    m = [govde_boyasi(), pencere((0.50, 0.55, 0.58)), damlali("#050608", puruz=0.12, guc=0.12), pencere((0.72, 0.77, 0.80)), damlali("#101114", puruz=0.5, kat=0.35)]
    o = aga(e, v, f, m[0])
    for q in m[1:]:
        o.data.materials.append(q)
    for p, w in zip(o.data.polygons, mi):
        p.material_index = w
    kutu(e, 0, U / 2 + 0.3, 2.955, 1.5, U - 1.0, 0.02, m[0], 0)


def cizgi(e, noktalar, r=0.0045, m=None):
    """Gövde yüzeyini izleyen ince derz: noktalar (x, z)."""
    boru([(x, yuzey(x, z) + 0.0005, z) for x, z in noktalar], r, m or mat("#040405", 0.7), e)


def dortgen(x0, x1, z0, z1, n=26):
    ust = [(x, z1) for x in np.linspace(x0, x1, n)]
    sag = [(x1, z) for z in np.linspace(z1, z0, 12)]
    return ust + sag + [(x, z0) for x in np.linspace(x1, x0, n)] + [(x0, z) for z in np.linspace(z0, z1, 12)]


def otobus(konum, donus):
    e = bos("otobus", konum)
    e.rotation_euler = (0, 0, math.radians(donus))
    kabuk(e)
    plastik, siyah = mat("#0A0B0E", 0.6), damlali("#07080B", puruz=0.2)
    # derzler: motor kapağı, tampon, tavan, yan paneller
    cizgi(e, dortgen(-0.90, 0.90, 0.60, 1.44))
    for z in (0.535, 2.47):
        cizgi(e, [(x, z) for x in np.linspace(-1.2, 1.2, 40)])
    for x in (-1, 1):
        for y in (1.95, 3.6, 5.5, 7.2, 8.3, 10.0):
            boru([(x * G / 2, y, 0.5), (x * G / 2, y, 1.27)], 0.004, mat("#040405", 0.7), e)
        boru([(x * (G / 2 + 0.002), 0.35, 0.74), (x * (G / 2 + 0.002), U - 0.3, 0.74)], 0.012, plastik, e)
    for x in (-0.62, 0.62):  # menteşe ve kilitler
        kutu(e, x, yuzey(x, 1.44) - 0.006, 1.425, 0.12, 0.018, 0.035, plastik, 0.006)
        silindir(e, x, yuzey(x, 0.68), 0.68, 0.022, 0.008, krom("#777A80", 0.35), donus=(90, 0, 0), pah=0.002)
    # havalandırma ızgarası
    kutu(e, -0.02, yuzey(0, 0.95) + 0.004, 0.76, 1.12, 0.02, 0.40, mat("#030304", 0.9), 0.02)
    for i in range(13):
        kutu(e, -0.02, yuzey(0, 0.95) - 0.008, 0.775 + i * 0.029, 1.10, 0.022, 0.006, mat("#1A1B1F", 0.45), 0.002, (32, 0, 0))
    for x in (-0.39, -0.02, 0.35):
        kutu(e, x, yuzey(0, 0.95) - 0.012, 0.765, 0.012, 0.02, 0.39, mat("#15161A", 0.5), 0.003)
    # tampon, plaka, reflektör, yazılar
    boru([(x, yuzey(x, 0.44) - 0.028, 0.44) for x in np.linspace(-1.2, 1.2, 40)], 0.055, mat("#131417", 0.55), e)
    y = yuzey(0, 0.6)
    kutu(e, 0, y - 0.012, 0.572, 0.56, 0.02, 0.14, plastik, 0.008)
    kutu(e, 0, y - 0.024, 0.586, 0.52, 0.008, 0.112, mat("#C9CCD0", 0.45), 0.006)
    kutu(e, -0.238, y - 0.029, 0.588, 0.042, 0.003, 0.108, mat("#0A3AA8", 0.4), 0.002)
    yazi(e, 0.022, y - 0.029, 0.641, "06 OTU 26", 0.084, mat("#08080A", 0.5), (90, 0, 0))
    for x in (-0.1, 0.1):
        kure(e, x, y - 0.03, 0.725, 0.014, parla("#FFF3DC", 12))
    lamba(e, 0, y - 0.10, 0.73, 0.5, "#FFF3DC", 0.03)
    yazi(e, 0.72, yuzey(0.72, 1.34) - 0.004, 1.345, "26-014", 0.085, mat("#D9D9DC", 0.5), (90, 0, 0))
    yazi(e, -0.66, yuzey(0.66, 1.34) - 0.004, 1.345, "OSTİM", 0.085, mat("#D9D9DC", 0.5), (90, 0, 0))
    # arka lambalar: siyah yuvada LED halkalar
    for x in (-1, 1):
        for i, (r, g) in enumerate((("#FF0006", 7), ("#FF0006", 3.2), ("#FF5A00", 4 if x > 0 else 0.12))):
            z, cx = 0.92 + i * 0.225, 1.105
            yk = yuzey(cx, z)
            egim = 24 * x
            silindir(e, x * cx, yk - 0.002, z, 0.098, 0.02, krom("#3A3B40", 0.25), donus=(90, 0, egim), pah=0.006, n=48)
            silindir(e, x * cx, yk - 0.018, z, 0.088, 0.012, mat("#3A0004" if i < 2 else "#3A1600", 0.12, kat=1), donus=(90, 0, egim), pah=0.005, n=48)
            for rr, adet in ((0.066, 16), (0.036, 9), (0.0, 1)):
                for q in range(adet):
                    w = 2 * math.pi * q / adet
                    dx = rr * math.cos(w)
                    kure(e, x * cx + dx * math.cos(math.radians(egim)), yk - 0.033 + dx * math.sin(math.radians(egim)), z + rr * math.sin(w), 0.0105, parla(r, g * 2.4))
        kutu(e, x * 0.97, yuzey(0.97, 2.55) - 0.006, 2.53, 0.13, 0.02, 0.035, parla("#FF0006", 6), 0.01)
        lamba(e, x * 1.1, -0.75, 0.8, 16, "#FF0A10", 0.2).visible_glossy = False  # boyada yuvarlak yansıma yapmasın
        kutu(e, x * 0.8, yuzey(0.8, 0.52) - 0.01, 0.50, 0.17, 0.01, 0.045, mat("#7A0008", 0.2), 0.004)
    # camın arkasında güzergâh tabelası ve silecek
    kutu(e, 0, 0.20, 2.07, 1.30, 0.06, 0.27, mat("#030304", 0.7), 0.01)
    yazi(e, 0.0, 0.165, 2.205, "OSTİM", 0.225, parla("#FF7A08", 6.5), (90, 0, 0))
    boru([(0.0, yuzey(0, 1.56) - 0.02, 1.56), (0.30, yuzey(0.3, 1.75) - 0.02, 1.78), (0.55, yuzey(0.55, 2.0) - 0.018, 1.96)], 0.009, plastik, e)
    # tekerlekler
    for x in (-1, 1):
        for y in (2.75, 9.1):
            silindir(e, x * (G / 2) - (0.026 if x > 0 else 0.008), y, 0.5, 0.60, 0.034, mat("#030304", 0.95), donus=(0, 90, 0), pah=0.01, n=64)
            silindir(e, x * (G / 2 - 0.13) - 0.14, y, 0.49, 0.49, 0.28, mat("#0A0A0B", 0.6), donus=(0, 90, 0), pah=0.05, n=64)
            silindir(e, x * (G / 2 + 0.0) - 0.02, y, 0.49, 0.29, 0.045, krom("#6E7178", 0.45), donus=(0, 90, 0), pah=0.02, n=48)
            for q in range(10):
                w = q * 0.6283
                kure(e, x * (G / 2 + 0.026), y + 0.19 * math.cos(w), 0.49 + 0.19 * math.sin(w), 0.018, krom("#8E9299", 0.4))
    for y0 in (3.86, 9.7):  # kapı kanatları
        for y in (y0, y0 + 0.68, y0 + 1.36):
            kutu(e, G / 2 - 0.005, y, 0.44, 0.03, 0.055, 1.94, siyah, 0.008)
        for dy in (0.56, 0.80):
            boru([(G / 2 - 0.06, y0 + dy, 0.9), (G / 2 - 0.06, y0 + dy, 1.9)], 0.015, mat("#D9A400", 0.35), e)
    for x in (-1, 1):
        for y in np.arange(1.3, U, 2.2):
            kutu(e, x * (G / 2 + 0.002), y, 0.66, 0.012, 0.1, 0.03, parla("#FF7A10", 3), 0.004)
    beyaz = damlali("#9A9DA3", puruz=0.5, kat=0.4)
    kutu(e, 0, 3.4, 2.95, 1.7, 2.6, 0.24, beyaz, 0.09, dilim=5)
    kutu(e, 0, 8.4, 2.95, 1.6, 1.9, 0.18, beyaz, 0.08, dilim=5)
    # içi
    kutu(e, 0, U / 2 + 0.2, 0.62, G - 0.14, U - 0.5, 0.05, mat("#2A2D34", 0.7), 0)
    kutu(e, 0, U / 2 + 0.3, 2.42, G - 0.3, U - 0.7, 0.03, mat("#9FA2A8", 0.7), 0)
    kutu(e, 0, 0.42, 0.66, G - 0.3, 0.6, 0.82, mat("#2A2D34", 0.8), 0.03)  # arka koltuk altı
    for x in (-0.62, 0.62):
        kutu(e, x, U / 2 + 0.3, 2.395, 0.10, U - 1.4, 0.02, parla("#FFE9CC", 6), 0)
        boru([(x * 0.7, 0.6, 2.12), (x * 0.7, U - 1, 2.12)], 0.017, mat("#D9A400", 0.35), e)
    for y in np.arange(1.0, U - 2, 0.85):
        for x in (-0.95, -0.52, 0.52, 0.95):
            if x > 0 and (3.7 < y < 5.4):
                continue
            kutu(e, x, y, 0.95, 0.41, 0.1, 0.78, mat("#23386E", 0.85), 0.045)
            kutu(e, x, y + 0.2, 0.95, 0.41, 0.42, 0.1, mat("#23386E", 0.85), 0.04)
            if rnd.random() < 0.55:
                yolcu(e, x, y + 0.2, 0.78, True)
    for x in (-0.9, -0.42, 0.08, 0.86):
        yolcu(e, x, 0.62, 1.10, True)
    for x, y in ((-0.18, 1.35), (0.24, 1.9), (-0.1, 2.9), (0.55, 4.3), (0.85, 5.0), (0.1, 5.9), (-0.2, 7.0)):
        yolcu(e, x, y, 0.67)
        silindir(e, x + 0.22, y + 0.1, 0.67, 0.017, 1.74, mat("#D9A400", 0.35), pah=0.002)
    # tekerleklerin kaldırdığı su sisi
    m, t, b = _yeni("sprey")
    t.nodes.remove(b)
    v = t.nodes.new("ShaderNodeVolumePrincipled")
    k, g, r = t.nodes.new("ShaderNodeTexCoord"), dugum(t, "ShaderNodeTexNoise", Scale=1.3, Detail=5.0, Roughness=0.62), dugum(t, "ShaderNodeMapRange")
    r.inputs[1].default_value, r.inputs[2].default_value, r.inputs[3].default_value, r.inputs[4].default_value = 0.47, 0.78, 0.0, 1.0
    ay, yk, car, c2 = t.nodes.new("ShaderNodeSeparateXYZ"), dugum(t, "ShaderNodeMapRange"), t.nodes.new("ShaderNodeMath"), t.nodes.new("ShaderNodeMath")
    yk.inputs[1].default_value, yk.inputs[2].default_value, yk.inputs[3].default_value, yk.inputs[4].default_value = 0.0, 1.0, 1.0, 0.0
    car.operation = c2.operation = "MULTIPLY"
    c2.inputs[1].default_value = 0.42
    v.inputs["Color"].default_value = (0.9, 0.93, 1, 1)
    v.inputs["Anisotropy"].default_value = 0.4
    for a_, b_ in ((k.outputs["Object"], g.inputs["Vector"]), (g.outputs[0], r.inputs[0]), (k.outputs["Object"], ay.inputs[0]), (ay.outputs[2], yk.inputs[0]), (r.outputs[0], car.inputs[0]), (yk.outputs[0], car.inputs[1]), (car.outputs[0], c2.inputs[0]), (c2.outputs[0], v.inputs["Density"])):
        t.links.new(a_, b_)
    t.links.new(v.outputs[0], next(q for q in t.nodes if q.type == "OUTPUT_MATERIAL").inputs["Volume"])
    kutu(e, 0, -0.9, 0.01, 3.9, 5.2, 1.0, m, 0)
    return e


# ---------------------------------------------------------------- durak ve sokak

def durak(x, y):
    e = bos("durak", (x, y, 0.15))
    celik = krom("#5B6068", 0.32)
    w, u = 1.45, 4.0
    for dy in (0.05, u / 2, u - 0.05):
        kutu(e, w / 2, dy, 0, 0.09, 0.09, 2.42, celik, 0.012)
        kutu(e, 0.05, dy, 2.36, w, 0.07, 0.08, celik, 0.01)
    kutu(e, -0.08, u / 2, 2.43, w + 0.42, u + 0.4, 0.07, mat("#1A1C22", 0.3, kat=1), 0.02)
    kutu(e, -0.79, u / 2, 2.36, 0.05, u + 0.4, 0.2, damlali("#B3000E"), 0.012)
    yazi(e, -0.825, u / 2, 2.462, "DURAK  ·  OSTİM", 0.13, parla("#FFFFFF", 2.2), (90, 0, -90))
    c = pencere((0.86, 0.9, 0.9))
    for k in (0, 1):
        kutu(e, w / 2, u * (k + 0.5) / 2, 0.22, 0.012, u / 2 - 0.16, 2.0, c, 0)
    for dx in (0.0,):
        kutu(e, dx, u / 2, 2.405, 0.12, u - 0.6, 0.025, parla("#FFF2E0", 9), 0)
    lamba(e, -0.1, u / 2, 2.2, 55, "#FFE6C8", 0.5)
    for i in range(3):
        kutu(e, w / 2 - 0.45 + i * 0.12, u / 2 - 0.3, 0.45, 0.095, 2.2, 0.035, mat("#6B4526", 0.35, kat=0.6), 0.008)
    for dy in (-1.1, 0.5):
        kutu(e, w / 2 - 0.33, u / 2 + dy, 0, 0.3, 0.05, 0.45, celik, 0.008)
    # ışıklı reklam panosu: kendi sloganımız
    kutu(e, 0.02, u + 0.06, 0.12, 1.28, 0.16, 2.02, mat("#101116", 0.35), 0.03)
    m, t, b = _yeni("pano")
    n = t.nodes.new("ShaderNodeTexImage")
    n.image = bpy.data.images.load(str(KOK / "afis/pano.png"))
    b.inputs["Base Color"].default_value = (0, 0, 0, 1)
    b.inputs["Roughness"].default_value = 0.08
    t.links.new(n.outputs[0], b.inputs["Emission Color"])
    b.inputs["Emission Strength"].default_value = 0.85
    p = aga(e, [(-0.54, u - 0.03, 0.2), (0.58, u - 0.03, 0.2), (0.58, u - 0.03, 2.06), (-0.54, u - 0.03, 2.06)], [(0, 1, 2, 3)], m)
    uv = p.data.uv_layers.new(name="uv")
    for l, k in zip(uv.data, ((0, 0), (1, 0), (1, 1), (0, 1))):
        l.uv = k
    lamba(e, 0.02, u - 0.7, 1.2, 14, "#FFF4F0", 0.4)


def direk(x, y, yon):
    silindir(None, x, y, 0, 0.075, 7.2, mat("#15171C", 0.4), 0.05, 0.004)
    boru([(x, y, 7.15), (x + yon * 0.5, y, 7.4), (x + yon * 1.5, y, 7.5)], 0.035, mat("#15171C", 0.4))
    kutu(None, x + yon * 1.6, y, 7.44, 0.6, 0.24, 0.07, mat("#15171C", 0.4), 0.02)
    kutu(None, x + yon * 1.6, y, 7.425, 0.5, 0.18, 0.015, parla("#FFC27A", 60), 0)
    l = bpy.data.lights.new("spot", "SPOT")
    l.energy, l.color, l.spot_size, l.spot_blend, l.shadow_soft_size = 1500, srgb("#FFB86A")[:3], math.radians(125), 0.6, 0.12
    o = bpy.data.objects.new("spot", l)
    bpy.context.scene.collection.objects.link(o)
    o.location = (x + yon * 1.6, y, 7.38)


def sokak():
    aga(None, [(-9, -12, 0), (1.75, -12, 0), (1.75, 160, 0), (-9, 160, 0)], [(0, 1, 2, 3)], asfalt())
    p = parke()
    for x0, x1 in ((1.9, 9), (-16, -9.15)):
        aga(None, [(x0, -12, 0.15), (x1, -12, 0.15), (x1, 160, 0.15), (x0, 160, 0.15)], [(0, 1, 2, 3)], p)
    bord = damlali("#5E6066", puruz=0.45, kat=0.5)
    for y in np.arange(-6, 70, 1.0):  # bordür taşları
        kutu(None, 1.825, y, 0, 0.15, 0.985, 0.155, bord, 0.018)
        kutu(None, -9.07, y, 0, 0.15, 0.985, 0.155, bord, 0.018)
    boya = mat("#B9BBBF", 0.35)
    for y in np.arange(-6, 90, 4.5):
        kutu(None, -1.85, y, 0, 0.13, 2.2, 0.004, boya, 0)
        kutu(None, -5.4, y, 0, 0.13, 2.2, 0.004, boya, 0)
    kutu(None, 1.35, 40, 0, 0.12, 110, 0.004, mat("#C79A1A", 0.35), 0)
    # apartmanlar ve dükkânlar
    for yan, x in ((1, 7.6), (-1, -13.2)):
        y, i = 3.0, 0
        while y < 120:
            g, h = rnd.uniform(11, 16), rnd.uniform(17, 27)
            m = cephe(i * 2 + (yan > 0))
            dx = rnd.uniform(-0.4, 0.4)
            duvar((x + dx, y + g) if yan > 0 else (x + dx, y), (x + dx, y) if yan > 0 else (x + dx, y + g), h, m, 3.4)
            duvar((x + dx, y), (x + dx + yan * 9, y), h, m, 3.4)
            kutu(None, x + dx + yan * 4.5, y + g / 2, 0, 9, g, 3.4, mat("#0D0E12", 0.6), 0)
            for k in range(3):  # vitrin
                w, yo = g / 3 - 0.5, y + (k + 0.5) * g / 3
                acik = rnd.random() < 0.7
                xx = x + dx - yan * 0.03
                duvar(*(((xx, yo + w / 2), (xx, yo - w / 2)) if yan > 0 else ((xx, yo - w / 2), (xx, yo + w / 2))), 2.1, vitrin(rnd.randrange(6), acik), 0.4)
                for q in (-0.5, -0.17, 0.17, 0.5):
                    kutu(None, xx - yan * 0.03, yo + q * w, 0.4, 0.05, 0.05, 2.1, mat("#0A0B0E", 0.4), 0)
                kutu(None, x + dx - yan * 0.12, yo, 2.62, 0.14, w, 0.52, mat("#101218", 0.5), 0.02)
                yazi(None, x + dx - yan * 0.21, yo, 2.88, rnd.choice(("ECZANE", "KİTABEVİ", "MARKET", "BÜFE", "FIRIN", "KIRTASİYE", "ÇİÇEKÇİ")), 0.36, parla(rnd.choice(("#FF1A20", "#FFFFFF", "#FFB040", "#38B6FF", "#28E08A")), 5 if acik else 0.6), (90, 0, -90 if yan > 0 else 90))
            y += g + (0.2 if i % 3 else 5)
            i += 1
    for i in range(7):
        direk(2.3, 13.5 + i * 17, -1)
        direk(-9.6, 4 + i * 17, 1)
    # ileride trafik
    for x, y, on in ((-3.6, 31, 0), (-0.1, 44, 0), (-3.7, 57, 0), (-7.2, 26, 1), (-7.3, 41, 1), (-7.1, 66, 1), (-0.2, 72, 0)):
        kutu(None, x, y + 2.1, 0.35, 1.75, 4.2, 0.65, damlali(rnd.choice(("#15171C", "#8A8D93", "#30323A"))), 0.2, dilim=5)
        kutu(None, x, y + 2.2, 0.95, 1.5, 2.2, 0.55, mat("#050608", 0.1, kat=1), 0.22, dilim=5)
        for s in (-0.66, 0.66):
            kutu(None, x + s, y - 0.01, 0.68, 0.3, 0.05, 0.14, parla("#FFF1DC", 90) if on else parla("#FF0A12", 22), 0.03)
        if on:
            lamba(None, x, y - 0.8, 0.6, 160, "#FFF1DC", 0.2)
    kutu(None, 2.35, 63, 0, 0.12, 0.12, 5.2, mat("#15171C"), 0)
    for i, (r, g) in enumerate((("#0B2A14", 0.1), ("#2C1F05", 0.1), ("#FF1018", 90))):
        kure(None, 1.9, 62.8, 4.3 + i * 0.36, 0.14, parla(r, g))


def yagmur(kam):
    """Obtüratör süresi kadar uzamış damlalar: ince, yarı saydam çizgiler."""
    m, t, b = _yeni("yagmur")
    b.inputs["Base Color"].default_value = (0.8, 0.86, 1, 1)
    b.inputs["Roughness"].default_value = 0.2
    b.inputs["Alpha"].default_value = 0.16
    b.inputs["Emission Color"].default_value = (0.75, 0.83, 1, 1)
    b.inputs["Emission Strength"].default_value = 0.10
    v, f = [], []
    for _ in range(5200):
        y = 1.2 + 24 * rnd.random() ** 1.4
        x, z = kam.x + rnd.uniform(-1, 1) * (0.9 * y + 0.6), rnd.uniform(-0.2, 1.0) * (0.75 * y + 0.8) + 1.2
        if z < 0.05:
            continue
        L, w = rnd.uniform(0.16, 0.34), rnd.uniform(0.0011, 0.0021) * (0.65 + 0.07 * y)
        n = len(v)
        k = 0.10 * L
        v += [(x - w, kam.y + y, z), (x + w, kam.y + y, z), (x + w + k, kam.y + y, z + L), (x - w + k, kam.y + y, z + L)]
        f.append((n, n + 1, n + 2, n + 3))
    o = aga(None, v, f, m)
    o.visible_shadow = False
    # yerde sıçrayan damlalar
    s, _, b = _yeni("sicrama")
    b.inputs["Base Color"].default_value = (0.9, 0.93, 1, 1)
    b.inputs["Alpha"].default_value = 0.5
    b.inputs["Roughness"].default_value = 0.1
    v, f = [], []
    for _ in range(900):
        y = 1.6 + 13 * rnd.random() ** 1.5
        x = kam.x + rnd.uniform(-1, 0.75) * (0.8 * y)
        z = 0.15 if x > 1.75 else 0.0
        for _ in range(5):
            a, h, r = rnd.uniform(0, 6.28), rnd.uniform(0.008, 0.06), rnd.uniform(0.002, 0.0045)
            px, py = x + 0.035 * math.cos(a), kam.y + y + 0.035 * math.sin(a)
            n = len(v)
            v += [(px - r, py, z + h - r), (px + r, py, z + h - r), (px, py, z + h + r * 1.4)]
            f.append((n, n + 1, n + 2))
    aga(None, v, f, s)


def kur(en, boy):
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
    s = bpy.context.scene
    w = bpy.data.worlds.new("gece")
    s.world = w
    bg = w.node_tree.nodes.get("Background")
    bg.inputs[0].default_value, bg.inputs[1].default_value = srgb("#24407E"), 0.2
    sokak()
    otobus((0.05, 7.4, 0.0), 6.5)
    durak(3.75, 4.4)
    kam = Vector((2.45, -2.6, 1.5))
    yagmur(kam)
    # yağmurun ışıkta görünen pusu
    m, t, b = _yeni("pus")
    t.nodes.remove(b)
    v = t.nodes.new("ShaderNodeVolumePrincipled")
    v.inputs["Density"].default_value, v.inputs["Anisotropy"].default_value = 0.010, 0.55
    v.inputs["Color"].default_value = (0.8, 0.86, 1, 1)
    t.links.new(v.outputs[0], next(n for n in t.nodes if n.type == "OUTPUT_MATERIAL").inputs["Volume"])
    kutu(None, 0, 70, -1, 60, 170, 34, m, 0)
    c = bpy.data.cameras.new("k")
    c.lens = 42
    c.dof.use_dof, c.dof.focus_distance, c.dof.aperture_fstop = True, 10.1, 1.4
    c.dof.aperture_blades = 7
    o = bpy.data.objects.new("k", c)
    s.collection.objects.link(o)
    o.location = kam
    o.rotation_euler = (Vector((1.42, 7.4, 0.72)) - kam).to_track_quat("-Z", "Y").to_euler()
    s.camera = o
    s.render.resolution_x, s.render.resolution_y, s.render.resolution_percentage = en, boy, 100


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cikti", required=True)
    ap.add_argument("--en", type=int, default=1400)
    ap.add_argument("--ornek", type=int, default=96)
    a = ap.parse_args()
    kur(a.en, round(a.en * 1370 / 2350))
    bpy.context.scene.cycles.volume_bounces = 0
    ciz(a.cikti, a.ornek, sicrama=8, film=True)


if __name__ == "__main__":
    main()
