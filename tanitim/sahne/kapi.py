"""Üçüncü paneldeki gerçekçi sahne: gece, karanlık hol, buzlu camın ardında kapıyı çalan siluet.

    python kapi.py --cikti kapi.png --en 1600 --ornek 64

Birim: 1 birim = 1 m. Kapı y = 0 düzleminde, kamera içeride (-y), siluet dışarıda (+y).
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
import kristal as k  # noqa: E402
import nesneler as n  # noqa: E402
import temel as d  # noqa: E402
from kristal import aga, boru, krom  # noqa: E402
from nesneler import boya, isik_alani  # noqa: E402
from temel import bos, kure, kutu, silindir, srgb  # noqa: E402


# ---------------------------------------------------------------- malzeme

def boyali_ahsap(renk, olcek=1.0):
    """Yıllarca üst üste boyanmış ahşap: fırça izi, ufak çukurlar, kenarda kirlenme."""
    m, t, b = k._yeni("kapi-boya")
    koor, har = t.nodes.new("ShaderNodeTexCoord"), t.nodes.new("ShaderNodeMapping")
    har.inputs["Scale"].default_value = (9, 9, 0.7)
    t.links.new(koor.outputs["Object"], har.inputs[0])
    firca, leke = t.nodes.new("ShaderNodeTexNoise"), t.nodes.new("ShaderNodeTexNoise")
    firca.inputs["Scale"].default_value, firca.inputs["Detail"].default_value = 9 * olcek, 8
    leke.inputs["Scale"].default_value, leke.inputs["Detail"].default_value = 3.2, 10
    t.links.new(har.outputs[0], firca.inputs["Vector"])
    t.links.new(koor.outputs["Object"], leke.inputs["Vector"])
    r = t.nodes.new("ShaderNodeMix")
    r.data_type = "RGBA"
    c = srgb(renk)
    r.inputs[6].default_value, r.inputs[7].default_value = tuple(x * 0.55 for x in c[:3]) + (1,), c
    t.links.new(leke.outputs[0], r.inputs[0])
    t.links.new(r.outputs[2], b.inputs["Base Color"])
    pr = t.nodes.new("ShaderNodeMapRange")
    pr.inputs[3].default_value, pr.inputs[4].default_value = 0.22, 0.55
    t.links.new(leke.outputs[0], pr.inputs[0])
    t.links.new(pr.outputs[0], b.inputs["Roughness"])
    kab = t.nodes.new("ShaderNodeBump")
    kab.inputs["Strength"].default_value, kab.inputs["Distance"].default_value = 0.35, 0.002
    t.links.new(firca.outputs[0], kab.inputs["Height"])
    t.links.new(kab.outputs[0], b.inputs["Normal"])
    return m


def siva(renk):
    m, t, b = k._yeni("siva")
    koor = t.nodes.new("ShaderNodeTexCoord")
    iri, ince = t.nodes.new("ShaderNodeTexNoise"), t.nodes.new("ShaderNodeTexNoise")
    iri.inputs["Scale"].default_value, iri.inputs["Detail"].default_value = 1.4, 10
    ince.inputs["Scale"].default_value, ince.inputs["Detail"].default_value = 60, 4
    for q in (iri, ince):
        t.links.new(koor.outputs["Object"], q.inputs["Vector"])
    r = t.nodes.new("ShaderNodeMix")
    r.data_type = "RGBA"
    c = srgb(renk)
    r.inputs[6].default_value, r.inputs[7].default_value = tuple(x * 0.6 for x in c[:3]) + (1,), c
    t.links.new(iri.outputs[0], r.inputs[0])
    t.links.new(r.outputs[2], b.inputs["Base Color"])
    b.inputs["Roughness"].default_value = 0.75
    kab = t.nodes.new("ShaderNodeBump")
    kab.inputs["Strength"].default_value, kab.inputs["Distance"].default_value = 0.4, 0.003
    t.links.new(ince.outputs[0], kab.inputs["Height"])
    t.links.new(kab.outputs[0], b.inputs["Normal"])
    return m


def buzlu_cam():
    """Eski apartman camı: buzlu, yüzü dalgalı; arkadaki şekli dağıtır."""
    m, t, b = k._yeni("buzlu")
    b.inputs["Transmission Weight"].default_value = 1
    b.inputs["Roughness"].default_value = 0.17
    b.inputs["IOR"].default_value = 1.35
    b.inputs["Base Color"].default_value = (0.93, 0.95, 0.95, 1)
    koor = t.nodes.new("ShaderNodeTexCoord")
    v = t.nodes.new("ShaderNodeTexVoronoi")
    v.feature, v.inputs["Scale"].default_value = "SMOOTH_F1", 46
    t.links.new(koor.outputs["Object"], v.inputs["Vector"])
    kab = t.nodes.new("ShaderNodeBump")
    kab.inputs["Strength"].default_value, kab.inputs["Distance"].default_value = 0.75, 0.004
    t.links.new(v.outputs[0], kab.inputs["Height"])
    t.links.new(kab.outputs[0], b.inputs["Normal"])
    return m


# ---------------------------------------------------------------- siluet

def kapsul(P, a, b, r1, r2):
    a, b = np.array(a), np.array(b)
    ab = b - a
    t = np.clip(((P - a) @ ab) / (ab @ ab), 0, 1)[..., None]
    return np.linalg.norm(P - a - ab * t, axis=-1) - (r1 + (r2 - r1) * t[..., 0])


def smin(a, b, kk):
    h = np.clip(0.5 + 0.5 * (b - a) / kk, 0, 1)
    return b * (1 - h) + a * h - kk * h * (1 - h)


def siluet(x0, y0, vurus=0.0, inis=0.0):
    """Paltolu biri, sağ yumruğu cama değmek üzere. Yüz yok; buzlu camın ardında yalnızca karaltı.

    vurus: yumruğun camdan geri çekilme açısı (derece); inis: 0 kol havada, 1 kol yanda.
    """
    from skimage.measure import marching_cubes

    nx, ny, nz = 150, 115, 330
    X, Y, Z = np.meshgrid(np.linspace(-0.55, 0.6, nx), np.linspace(-0.62, 0.36, ny), np.linspace(-0.055, 1.95, nz), indexing="ij")
    P = np.stack([X, Y, Z], -1)
    bas = np.linalg.norm((P - (0.0, -0.02, 1.70)) / (0.078, 0.098, 0.118), axis=-1) * 0.09 - 0.09
    sac = np.linalg.norm((P - (0.0, 0.008, 1.735)) / (0.092, 0.108, 0.105), axis=-1) * 0.1 - 0.1
    s = smin(bas, sac, 0.02)
    for yan in (-1, 1):  # kulaklar
        s = smin(s, np.linalg.norm((P - (yan * 0.084, 0.0, 1.692)) / (0.012, 0.022, 0.034), axis=-1) * 0.018 - 0.018, 0.008)
    s = smin(s, kapsul(P, (0, 0.0, 1.46), (0, -0.01, 1.62), 0.068, 0.060), 0.045)
    omuz = kapsul(P, (-0.165, 0.01, 1.415), (0.165, 0.01, 1.415), 0.075, 0.075)
    govde = np.maximum(kapsul(P * (1, 1.45, 1), (0, 0, 1.30), (0, 0, 0.5), 0.205, 0.27), 0.52 - Z)
    s = smin(s, smin(omuz, govde, 0.09), 0.045)
    yaka = np.maximum(kapsul(P, (-0.075, -0.03, 1.47), (0.075, -0.03, 1.47), 0.062, 0.062), -kapsul(P, (0, -0.05, 1.5), (0, -0.05, 1.9), 0.06, 0.09))
    s = smin(s, yaka, 0.02)
    s = smin(s, smin(kapsul(P, (-0.215, 0.01, 1.40), (-0.265, 0.0, 1.10), 0.07, 0.058), kapsul(P, (-0.265, 0.0, 1.10), (-0.25, -0.05, 0.82), 0.058, 0.046), 0.03), 0.04)
    for yan in (-1, 1):  # bacaklar ve ayakkabılar
        s = np.minimum(s, kapsul(P, (yan * 0.095, 0.01, 0.75), (yan * 0.115, 0.03, 0.05), 0.088, 0.060))
        s = np.minimum(s, np.maximum(kapsul(P, (yan * 0.118, 0.05, 0.0), (yan * 0.135, -0.12, -0.012), 0.050, 0.042), -0.046 - Z))
    # sağ kol: önkol ve yumruk dirseğin çevresinde döner
    dirsek, dirsek1 = np.array((0.30, -0.17, 1.19)), np.array((0.285, 0.0, 1.10))
    don = math.radians(vurus - 128 * inis)
    Q = P - (dirsek + (dirsek1 - dirsek) * inis)
    y, z = Q[..., 1].copy(), Q[..., 2].copy()
    Q[..., 1], Q[..., 2] = y * math.cos(don) - z * math.sin(don), y * math.sin(don) + z * math.cos(don)
    Q = Q + dirsek
    kol = smin(kapsul(P, (0.215, 0.0, 1.40), dirsek + (dirsek1 - dirsek) * inis, 0.072, 0.06), kapsul(Q, dirsek, (0.235, -0.40, 1.405), 0.06, 0.044), 0.03)
    s = smin(s, kol, 0.04)
    # yumruk: bileğe göre hafif yatık, parmak boğumları yay çizer
    C, u, w = np.array((0.226, -0.468, 1.476)), np.array((0.94, 0, 0.34)), np.array((-0.34, 0, 0.94))
    el = kapsul(Q, (0.234, -0.405, 1.41), C - 0.02 * w + (0, 0.02, 0), 0.031, 0.034)
    for q, boy, r in ((-1.45, 0.019, 0.0135), (-0.5, 0.026, 0.0150), (0.5, 0.024, 0.0148), (1.4, 0.014, 0.0128)):
        m = C + 0.0225 * q * u + (0, -0.018, 0)
        el = smin(el, kapsul(Q, m + boy * w, m - 0.018 * w, r, r * 0.9), 0.009)
    el = smin(el, kapsul(Q, C - 0.040 * u - 0.012 * w, C - 0.012 * u - 0.030 * w + (0, -0.03, 0), 0.0135, 0.012), 0.010)
    s = smin(s, el, 0.012)
    v, f, _, _ = marching_cubes(s, 0, spacing=(1.15 / (nx - 1), 0.98 / (ny - 1), 2.005 / (nz - 1)))
    v += (-0.55, -0.62, -0.055)
    return aga(None, v, f[:, ::-1], boya("#08070A", 0.9, kadife=0.3), konum=(x0, y0, 0.05))


# ---------------------------------------------------------------- kapı ve hol

def kanat(x0, x1, tahta, camm, pirinc, kol_yani):
    """Üstü camlı, altı aynalı tek kanat; x0..x1 arası."""
    en, ox = x1 - x0, (x0 + x1) / 2
    kay, cam_alt, cam_ust, H, K = 0.105, 0.80, 2.02, 2.14, 0.045
    for x in (x0 + kay / 2, x1 - kay / 2):
        kutu(None, x, 0, 0.01, kay, K, H, tahta, 0.004)
    for z, h in ((0.01, 0.2), (cam_alt - 0.13, 0.13), (cam_ust, H - cam_ust + 0.01)):
        kutu(None, ox, 0, z, en - 2 * kay + 0.002, K, h, tahta, 0.004)
    ic = en - 2 * kay
    kutu(None, ox, 0, 0.2, ic, 0.018, cam_alt - 0.33, tahta, 0.002)
    kutu(None, ox, -0.004, 0.26, ic - 0.12, 0.034, cam_alt - 0.45, tahta, 0.014, dilim=4)
    duz(kutu(None, ox, 0, cam_alt, ic, 0.006, cam_ust - cam_alt, camm, 0))
    # cam çıtaları
    for s in (-1, 1):
        for yy in (-1, 1):
            kutu(None, ox + s * (ic / 2 - 0.009), yy * 0.014, cam_alt, 0.018, 0.02, cam_ust - cam_alt, tahta, 0.007)
            kutu(None, ox, yy * 0.014, cam_alt if s < 0 else cam_ust - 0.018, ic, 0.02, 0.018, tahta, 0.007)
    if kol_yani:
        x = x0 + kay / 2 if kol_yani < 0 else x1 - kay / 2
        kutu(None, x, -K / 2 - 0.002, 0.93, 0.042, 0.007, 0.235, pirinc, 0.003)
        silindir(None, x, -K / 2 - 0.004, 1.10, 0.0125, 0.045, pirinc, donus=(90, 0, 0), pah=0.002)
        boru(n.yumusat([(x, -0.068, 1.10), (x - kol_yani * 0.02, -0.072, 1.10), (x - kol_yani * 0.07, -0.071, 1.101), (x - kol_yani * 0.118, -0.066, 1.093)]), 0.0092, pirinc)
        silindir(None, x, -K / 2 - 0.005, 1.0, 0.009, 0.004, boya("#050505"), donus=(90, 0, 0), pah=0.001)
        kutu(None, x, -K / 2 - 0.006, 0.977, 0.006, 0.003, 0.02, boya("#050505"), 0)


def kur(kol="sol"):
    """kol: kapı kolunun durduğu ve videoda açılan kanat. Döndürülenler videonun oynattığı parçalardır."""
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
    n.DOKU = d.KOK / "varlik"
    w = bpy.data.worlds.new("gece")
    bpy.context.scene.world = w
    bg = next(q for q in w.node_tree.nodes if q.type == "BACKGROUND")
    bg.inputs[0].default_value, bg.inputs[1].default_value = srgb("#26325A"), 0.45
    tahta, camm = boyali_ahsap("#3A201A"), buzlu_cam()
    pirinc = boya("#B0843A", 0.2, metal=1, tumsek=0.04, olcek=30, leke=0.25)
    duvar = siva("#5E6A66")
    # duvar: kapı boşluğunun iki yanı ve üstü
    G = 0.96
    for s in (-1, 1):
        kutu(None, s * (G + 2.0), 0.10, 0, 4.0, 0.24, 3.4, duvar, 0)
    kutu(None, 0, 0.10, 2.2, 2 * G, 0.24, 1.2, duvar, 0)
    # kasa ve pervaz
    for s in (-1, 1):
        kutu(None, s * (G - 0.025), 0.05, 0, 0.05, 0.2, 2.2, tahta, 0.004)
        kutu(None, s * (G + 0.05), -0.035, 0, 0.125, 0.035, 2.29, tahta, 0.012, dilim=4)
        kutu(None, s * (G + 0.09), -0.052, 0, 0.035, 0.03, 2.31, tahta, 0.011, dilim=4)
    kutu(None, 0, 0.05, 2.155, 2 * G, 0.2, 0.05, tahta, 0.004)
    kutu(None, 0, -0.035, 2.17, 2 * G + 0.23, 0.035, 0.125, tahta, 0.012, dilim=4)
    kanat(-G + 0.05, -0.002, tahta, camm, pirinc, 1 if kol == "sol" else 0)
    once = set(bpy.data.objects)
    kanat(0.002, G - 0.05, tahta, camm, pirinc, 0 if kol == "sol" else -1)
    kutu(None, 0.012, -0.03, 0.01, 0.045, 0.018, 2.13, tahta, 0.006)
    sag = [o for o in bpy.data.objects if o not in once]
    once = set(bpy.data.objects)
    # zincirli emniyet: takılı, hafif sarkık
    kutu(None, 0.055, -0.03, 1.285, 0.075, 0.012, 0.026, pirinc, 0.003)
    kutu(None, -0.052, -0.03, 1.275, 0.036, 0.012, 0.046, pirinc, 0.003)
    e = bos("zincir", (0, 0, 0))
    e.scale = (0.062,) * 3
    yol = [Vector(q) / 0.062 for q in ((-0.052, -0.044, 1.29), (-0.028, -0.05, 1.262), (0.0, -0.052, 1.252), (0.03, -0.05, 1.268), (0.055, -0.044, 1.297))]
    n.zincir(e, n.yumusat(yol, 14), pirinc)
    emniyet = [o for o in bpy.data.objects if o not in once]
    # sağda askılık: şemsiye değil, dedenin saati ve anahtarlar
    kutu(None, 1.32, -0.035, 1.62, 0.36, 0.026, 0.10, n.ahsap("#4A2A18"), 0.008)
    for x in (1.22, 1.42):
        boru(n.yumusat([(x, -0.045, 1.675), (x, -0.095, 1.668), (x, -0.112, 1.69), (x, -0.105, 1.715)]), 0.0055, pirinc)
        kure(None, x, -0.105, 1.717, 0.0095, pirinc)
    altin = krom("#C99A45", 0.17)
    n.saat(None, (1.22, -0.075, 1.408), (84, 0, 4), 0.044, altin)
    e = bos("kostek", (0, 0, 0))
    e.scale = (0.034,) * 3
    n.zincir(e, n.yumusat([Vector(q) / 0.034 for q in ((1.219, -0.085, 1.514), (1.212, -0.092, 1.60), (1.22, -0.108, 1.692), (1.234, -0.092, 1.61), (1.262, -0.082, 1.52), (1.285, -0.08, 1.45))], 12), altin)
    # solda çerçeveler
    rnd = random.Random(2)
    for x, z, a, b in ((-1.30, 1.72, 0.22, 0.29), (-1.34, 1.34, 0.28, 0.21)):
        cer = n.ahsap("#24140C")
        for s in (-1, 1):
            kutu(None, x + s * a / 2, -0.035, z - b / 2 - 0.011, 0.024, 0.026, b + 0.022, cer, 0.006)
            kutu(None, x, -0.035, z + s * b / 2 - 0.011, a, 0.026, 0.022, cer, 0.006)
        kutu(None, x, -0.026, z - b / 2, a, 0.006, b, boya("#CFC6B4", 0.8), 0)
        kutu(None, x, -0.031, z - b * 0.33, a * 0.66, 0.004, b * 0.66, boya(rnd.choice(("#8A7458", "#7A6A54", "#94805F")), 0.9, leke=0.75, olcek=26), 0)
    # zemin
    kutu(None, 0, -3, -0.05, 9, 6.4, 0.05, n.ahsap("#5A3620"), 0)
    # dışarısı: kırmızı ışık, ortası akkor
    m, t, b = k._yeni("sahanlik")
    koor, harf, ram = t.nodes.new("ShaderNodeTexCoord"), t.nodes.new("ShaderNodeVectorMath"), t.nodes.new("ShaderNodeValToRGB")
    harf.operation = "DISTANCE"
    harf.inputs[1].default_value = (0.42, 2.6, 1.98)
    t.links.new(koor.outputs["Object"], harf.inputs[0])
    t.links.new(harf.outputs["Value"], ram.inputs[0])
    el = ram.color_ramp.elements
    el[0].position, el[0].color = 0.03, (4.2, 2.3, 1.5, 1)
    el[1].position, el[1].color = 1.0, (0.020, 0.0003, 0.0012, 1)
    for p, c in ((0.10, (2.4, 0.42, 0.24, 1)), (0.24, (0.85, 0.045, 0.035, 1)), (0.45, (0.33, 0.006, 0.010, 1)), (0.70, (0.11, 0.0015, 0.004, 1))):
        el.new(p).color = c
    b.inputs["Base Color"].default_value = (0, 0, 0, 1)
    t.links.new(ram.outputs[0], b.inputs["Emission Color"])
    b.inputs["Emission Strength"].default_value = 3.0
    fon = aga(None, [(-3, 2.6, -0.5), (3, 2.6, -0.5), (3, 2.6, 3.4), (-3, 2.6, 3.4)], [(0, 1, 2, 3)], m)
    adam = siluet(0.40, 0.585)
    # camdan hole vuran kırmızı ışık (buzlu camdan kendisi zor geçer, elle verilir)
    vuran = []
    for x in (-0.47, 0.47):
        o = isik_alani((x, -0.06, 1.42), (x * 1.3, -2.5, 0.9), 0.7, 26, "#FF1A1E")
        o.visible_glossy = o.visible_camera = False
        o.visible_transmission = False
        vuran.append(o)
    hol = [isik_alani((-2.6, -2.6, 2.5), (-0.6, 0, 1.3), 0.9, 120, "#FFC48A"), isik_alani((2.4, -3.0, 2.4), (1.2, 0, 1.4), 1.2, 60, "#8FA8E8")]
    return dict(sag=sag, mentese=(G - 0.05, 0.0, 0.0), emniyet=emniyet, fon=fon, adam=adam, vuran=vuran, hol=hol, gok=bg, tahta=tahta, duvar=duvar)


def duz(o):
    """Düz cam: yumuşak gölgeleme kutuyu mercek gibi gösterir."""
    for p in o.data.polygons:
        p.use_smooth = False
    return o


def kamera(en, boy):
    s = bpy.context.scene
    c = bpy.data.cameras.new("kamera")
    c.lens, c.clip_end, c.clip_start = 49, 60, 0.05
    o = bpy.data.objects.new("kamera", c)
    s.collection.objects.link(o)
    o.location = (0.10, -4.35, 1.30)
    c.shift_y = 0.004  # dikeyler dik kalsın, alt taraf seçeneklere kalsın
    o.rotation_euler = (math.radians(90), 0, 0)
    c.dof.use_dof = True
    c.dof.focus_distance = 4.32
    c.dof.aperture_fstop = 1.6
    s.camera = o
    s.render.resolution_x, s.render.resolution_y, s.render.resolution_percentage = en, boy, 100


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--cikti", required=True)
    ap.add_argument("--en", type=int, default=1600)
    ap.add_argument("--ornek", type=int, default=64)
    ap.add_argument("--oran", type=float, default=0.486)
    a = ap.parse_args()
    kur()
    kamera(a.en, round(a.en * a.oran))
    k.ciz(a.cikti, a.ornek, sicrama=10, film=True)
