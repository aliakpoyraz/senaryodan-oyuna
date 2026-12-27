"""Gerçekçi nesne sahnelerinin ortak parçaları: dokulu yüzeyler, torna, zincir, köstekli saat, alan ışığı."""
import math
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

import kristal as k
from kristal import aga, boru, cam, isik, krom
from temel import bos, kutu, silindir, srgb  # noqa: F401

DOKU = Path(".")  # PNG dokuların klasörü; kullanan sahne ayarlar


def boya(renk, puruz=0.35, kat=0.0, metal=0.0, tumsek=0.0, olcek=8.0, kadife=0.0, tur="NOISE", esneme=(1, 1, 1), leke=0.0):
    """Gerçek yüzey: renk, pürüz, vernik; isteğe bağlı doku kabartısı ve hafif renk oynaması."""
    m, t, b = k._yeni("boya")
    b.inputs["Base Color"].default_value = srgb(renk)
    b.inputs["Roughness"].default_value = puruz
    b.inputs["Metallic"].default_value = metal
    b.inputs["Coat Weight"].default_value = kat
    b.inputs["Coat Roughness"].default_value = 0.05
    b.inputs["Sheen Weight"].default_value = kadife
    b.inputs["Sheen Roughness"].default_value = 0.4
    if not (tumsek or leke):
        return m
    koor, har = t.nodes.new("ShaderNodeTexCoord"), t.nodes.new("ShaderNodeMapping")
    har.inputs["Scale"].default_value = esneme
    t.links.new(koor.outputs["Object"], har.inputs[0])
    if tumsek:
        n = t.nodes.new("ShaderNodeTexNoise" if tur == "NOISE" else "ShaderNodeTexVoronoi")
        n.inputs["Scale"].default_value = olcek
        t.links.new(har.outputs[0], n.inputs["Vector"])
        kab = t.nodes.new("ShaderNodeBump")
        kab.inputs["Strength"].default_value = tumsek
        kab.inputs["Distance"].default_value = 0.05
        t.links.new(n.outputs[0], kab.inputs["Height"])
        t.links.new(kab.outputs[0], b.inputs["Normal"])
    if leke:
        n = t.nodes.new("ShaderNodeTexNoise")
        n.inputs["Scale"].default_value, n.inputs["Detail"].default_value = olcek * 0.3, 8
        t.links.new(har.outputs[0], n.inputs["Vector"])
        r = t.nodes.new("ShaderNodeMix")
        r.data_type = "RGBA"
        c = srgb(renk)
        r.inputs[6].default_value = tuple(x * (1 - leke) for x in c[:3]) + (1,)
        r.inputs[7].default_value = tuple(min(1, x * (1 + leke)) for x in c[:3]) + (1,)
        t.links.new(n.outputs[0], r.inputs[0])
        t.links.new(r.outputs[2], b.inputs["Base Color"])
    return m


def ahsap(renk="#8A5A34"):
    return boya(renk, 0.38, 0.35, tumsek=0.12, olcek=5, esneme=(1, 9, 9), leke=0.45)


def baski(ad, isikli=0.0):
    """PNG dokulu yüzey; isikli > 0 ise arkadan aydınlatmalı."""
    m, t, b = k._yeni("baski")
    n = t.nodes.new("ShaderNodeTexImage")
    n.image = bpy.data.images.load(str(DOKU / f"{ad}.png"), check_existing=True)
    t.links.new(n.outputs[0], b.inputs["Base Color"])
    b.inputs["Roughness"].default_value = 0.4
    if isikli:
        t.links.new(n.outputs[0], b.inputs["Emission Color"])
        b.inputs["Emission Strength"].default_value = isikli
    return m


def baski_saydam(ad):
    m = baski(ad)
    t = m.node_tree
    n = next(q for q in t.nodes if q.type == "TEX_IMAGE")
    t.links.new(n.outputs["Alpha"], t.nodes["Principled BSDF"].inputs["Alpha"])
    return m


def levha(ust, x, y, z, a, b, m, donus=(0, 0, 0)):
    """-y'ye bakan a×b dokulu yüzey; (x, y, z) ortası."""
    o = aga(ust, [(-a / 2, 0, -b / 2), (a / 2, 0, -b / 2), (a / 2, 0, b / 2), (-a / 2, 0, b / 2)], [(0, 1, 2, 3)], m, donus, (x, y, z))
    uv = o.data.uv_layers.new(name="uv")
    for l, q in zip(uv.data, ((0, 0), (1, 0), (1, 1), (0, 1))):
        l.uv = q
    return o


def torna(ust, profil, m, konum=(0, 0, 0), donus=(0, 0, 0), n=96):
    """(yarıçap, yükseklik) profilini z ekseni çevresinde döndürür; köşeler Catmull-Rom ile yumuşar."""
    p = [Vector((*q, 0)) for q in profil]
    q = []
    for i in range(len(p) - 1):
        a, b, c, e = p[max(i - 1, 0)], p[i], p[i + 1], p[min(i + 2, len(p) - 1)]
        for t in np.linspace(0, 1, 8, endpoint=False):
            q.append(0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - e) * t * t + (3 * b - a - 3 * c + e) * t**3))
    q.append(p[-1])
    v = [(max(r.x, 0.0005) * math.cos(a), max(r.x, 0.0005) * math.sin(a), r.y) for r in q for a in np.linspace(0, 2 * math.pi, n, endpoint=False)]
    f = [(i * n + j, i * n + (j + 1) % n, (i + 1) * n + (j + 1) % n, (i + 1) * n + j) for i in range(len(q) - 1) for j in range(n)]
    return aga(ust, v, f, m, donus, konum)


def yumusat(p, n=8):
    p = [Vector(q) for q in p]
    q = []
    for i in range(len(p) - 1):
        a, b, c, e = p[max(i - 1, 0)], p[i], p[i + 1], p[min(i + 2, len(p) - 1)]
        q += [0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - e) * t * t + (3 * b - a - 3 * c + e) * t**3) for t in np.linspace(0, 1, n, endpoint=False)]
    return q + [p[-1]]


def zincir(ust, yol, m):
    boy = [0.0]
    for a, b in zip(yol, yol[1:]):
        boy.append(boy[-1] + (b - a).length)
    n = int(boy[-1] / 0.17)
    for i in range(n):
        s = boy[-1] * i / n
        j = max(1, next((q for q, t in enumerate(boy) if t >= s), len(boy) - 1))
        o = (s - boy[j - 1]) / max(boy[j] - boy[j - 1], 1e-6)
        c, t = yol[j - 1].lerp(yol[j], o), (yol[j] - yol[j - 1]).normalized()
        u = t.cross(Vector((0.3, 1, 0.2))).normalized()
        w = t.cross(u)
        if i % 2:
            u = w
        boru([c + t * 0.125 * math.cos(a) + u * 0.07 * math.sin(a) for a in np.linspace(0, 2 * math.pi, 18, endpoint=False)], 0.024, m, ust, True)


def saat(ust, konum, donus, olcek, altin):
    """Köstekli saat; yüzü +z'ye bakar, kurma kolu +y'dedir."""
    e = bos("saat", konum, ust)
    e.rotation_euler, e.scale = [math.radians(a) for a in donus], (olcek,) * 3
    torna(e, [(0, -0.34), (0.8, -0.33), (1.3, -0.2), (1.5, 0.0), (1.52, 0.1), (1.46, 0.2), (1.34, 0.24), (1.28, 0.16)], altin)
    silindir(e, 0, 0, 0.1, 1.3, 0.03, boya("#FBF8EF", 0.35), pah=0)
    kad = levha(e, 0, 0, 0.14, 2.54, 2.54, baski_saydam("saat"), (-90, 0, 0))
    kad.location.z = 0.14
    for uz, ac, r in ((0.62, -52, 0.034), (0.95, 62, 0.024)):
        a = math.radians(90 - ac)
        boru([(-0.16 * math.cos(a), -0.16 * math.sin(a), 0.18), (uz * math.cos(a), uz * math.sin(a), 0.18)], r, boya("#101014", 0.2, 1), e)
    boru([(0, 0.18, 0.2), (0, -0.9, 0.2)], 0.011, isik(k.KIRMIZI, 5), e, parlak=True)
    silindir(e, 0, 0, 0.16, 0.06, 0.06, altin)
    silindir(e, 0, 1.46, 0.04, 0.16, 0.42, altin, donus=(-90, 0, 0), pah=0.04)
    boru([(0.3 * math.cos(t), 2.05 + 0.3 * math.sin(t), 0.04) for t in np.linspace(0, 2 * math.pi, 40, endpoint=False)], 0.05, altin, e, True)
    return e


def cember(r, z=0, n=72):
    return [(r * math.cos(a), r * math.sin(a), z) for a in np.linspace(0, 2 * math.pi, n, endpoint=False)]


def cay(ust, konum, olcek, altin):
    """İnce belli bardakta çay, tabağıyla."""
    e = bos("cay", konum, ust)
    e.scale = (olcek,) * 3
    torna(e, [(0, 0.05), (0.55, 0.05), (0.85, 0.12), (1.0, 0.24), (1.02, 0.27), (0.98, 0.27), (0.82, 0.17), (0.5, 0.11), (0, 0.11)], boya("#FFFFFF", 0.1, 1))
    boru([(q[0] * 0.985, q[1] * 0.985, 0.275) for q in cember(1.0)], 0.02, krom("#C40010", 0.1), e, True)
    ic = [(0.5, 0.28), (0.62, 0.55), (0.6, 0.95), (0.47, 1.4), (0.45, 1.7), (0.55, 2.1), (0.64, 2.4)]
    dis = [(0, 0.13), (0.5, 0.13), (0.58, 0.2), (0.68, 0.5), (0.66, 0.97), (0.52, 1.42), (0.5, 1.7), (0.6, 2.1), (0.685, 2.42), (0.665, 2.45)]
    torna(e, dis + [(0.64, 2.42)] + ic[::-1][1:] + [(0, 0.27)], cam("#FFFFFF", 1.45))
    torna(e, [(0, 0.262)] + [(r + 0.012, z) for r, z in ic[:-2]] + [(0.53, 1.98), (0.5, 2.0), (0, 2.0)], cam("#FFFFFF", 1.33, emme=("#D0260A", 3.2)))
    boru([q for q in cember(0.665, 2.44)], 0.012, altin, e, True)
    return e


def isik_alani(konum, hedef, boy, guc, renk):
    l = bpy.data.lights.new("alan", "AREA")
    l.size, l.energy, l.color = boy, guc, srgb(renk)[:3]
    o = bpy.data.objects.new("alan", l)
    bpy.context.scene.collection.objects.link(o)
    o.location = konum
    o.rotation_euler = (Vector(hedef) - Vector(konum)).to_track_quat("-Z", "Y").to_euler()
    return o
