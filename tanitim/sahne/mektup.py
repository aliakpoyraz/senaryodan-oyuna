"""Üçüncü paneldeki gerçekçi sahne: gece, çalışma masası, gönderilmemiş mum mühürlü mektup.

    python mektup.py --cikti mektup.png --en 1500 --ornek 64

Birim: 1 birim = 2 cm. Kamera -y yönünden bakar.
"""
import argparse
import math
import random
import sys
from pathlib import Path

import bpy
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
import kristal as k  # noqa: E402
import nesneler as n  # noqa: E402
import temel as d  # noqa: E402
from kristal import aga, isik, krom  # noqa: E402
from nesneler import boya  # noqa: E402
from temel import bos, kure, kutu, srgb  # noqa: E402


def isik_alani(konum, hedef, boy, guc, renk):
    l = bpy.data.lights.new("alan", "AREA")
    l.size, l.energy, l.color = boy, guc, srgb(renk)[:3]
    o = bpy.data.objects.new("alan", l)
    bpy.context.scene.collection.objects.link(o)
    o.location = konum
    o.rotation_euler = (Vector(hedef) - Vector(konum)).to_track_quat("-Z", "Y").to_euler()
    return o


def masa_ahsabi():
    """Koyu ceviz: damar, gözenek, yer yer aşınmış cila."""
    m, t, b = k._yeni("ceviz")
    koor, har = t.nodes.new("ShaderNodeTexCoord"), t.nodes.new("ShaderNodeMapping")
    har.inputs["Scale"].default_value = (0.09, 1.0, 1.0)
    t.links.new(koor.outputs["Object"], har.inputs[0])
    damar, ince = t.nodes.new("ShaderNodeTexNoise"), t.nodes.new("ShaderNodeTexNoise")
    damar.inputs["Scale"].default_value, damar.inputs["Detail"].default_value, damar.inputs["Distortion"].default_value = 1.1, 10, 1.4
    ince.inputs["Scale"].default_value, ince.inputs["Detail"].default_value = 14, 6
    r = t.nodes.new("ShaderNodeValToRGB")
    r.color_ramp.elements[0].position, r.color_ramp.elements[0].color = 0.34, srgb("#1E0F08")
    r.color_ramp.elements[1].position, r.color_ramp.elements[1].color = 0.68, srgb("#6E4022")
    asin = t.nodes.new("ShaderNodeTexNoise")
    asin.inputs["Scale"].default_value, asin.inputs["Detail"].default_value = 0.5, 8
    pr = t.nodes.new("ShaderNodeMapRange")
    pr.inputs[1].default_value, pr.inputs[2].default_value, pr.inputs[3].default_value, pr.inputs[4].default_value = 0.35, 0.7, 0.2, 0.42
    kab = t.nodes.new("ShaderNodeBump")
    kab.inputs["Strength"].default_value, kab.inputs["Distance"].default_value = 0.16, 0.03
    for q in (damar, ince):
        t.links.new(har.outputs[0], q.inputs["Vector"])
    t.links.new(koor.outputs["Object"], asin.inputs["Vector"])
    t.links.new(damar.outputs[0], r.inputs[0])
    t.links.new(r.outputs[0], b.inputs["Base Color"])
    t.links.new(asin.outputs[0], pr.inputs[0])
    t.links.new(pr.outputs[0], b.inputs["Roughness"])
    t.links.new(ince.outputs[0], kab.inputs["Height"])
    t.links.new(kab.outputs[0], b.inputs["Normal"])
    return m


def kagit(renk="#E4D3B0"):
    m = boya(renk, 0.85, tumsek=0.22, olcek=9, leke=0.10)
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Subsurface Weight"].default_value = 0.08
    b.inputs["Subsurface Radius"].default_value = (0.2, 0.12, 0.06)
    return m


def yaprak(ust, kose, y, m, sis=0.0, kalin=0.035):
    """Köşeleri verilen kâğıt parçası: ince, kenarı hafif kalkık, yüzü dalgalı."""
    P = [Vector((a, 0, c)) for a, c in kose]
    merkez = sum(P, Vector()) / len(P)
    halkalar, bol = 14, 26
    v, f = [tuple(merkez + Vector((0, y - sis, 0)))], []
    kenar = [P[i].lerp(P[(i + 1) % len(P)], j / bol) for i in range(len(P)) for j in range(bol)]
    N = len(kenar)
    for h in range(1, halkalar + 1):
        t = h / halkalar
        for q in kenar:
            c = merkez.lerp(q, t)
            dal = 0.022 * math.sin(c.x * 1.3 + c.z * 0.7) + 0.014 * math.sin(c.z * 2.1 - c.x)
            v.append((c.x, y - sis * (1 - t * t) + dal, c.z))
    f += [(0, 1 + i, 1 + (i + 1) % N) for i in range(N)]
    f += [(1 + (h - 1) * N + i, 1 + h * N + i, 1 + h * N + (i + 1) % N, 1 + (h - 1) * N + (i + 1) % N) for h in range(1, halkalar) for i in range(N)]
    o = aga(ust, v, f, m)
    md = o.modifiers.new("kalin", "SOLIDIFY")
    md.thickness = kalin
    return o


def zarf():
    g = bos("zarf", (-0.35, 0.55, 0.02))
    g.rotation_euler = [math.radians(a) for a in (-17, 0, -7)]
    en, boy = 9.2, 6.3
    a, b = en / 2, boy
    m, ic = kagit(), kagit("#D9C7A2")
    yaprak(g, [(-a, 0), (a, 0), (a, b), (-a, b)], 0.0, m, 0.10, 0.09)
    yaprak(g, [(-a + 0.02, 0.06), (-a + 0.02, b - 0.06), (-0.55, b * 0.47)], -0.13, ic, 0.02)
    yaprak(g, [(a - 0.02, b - 0.06), (a - 0.02, 0.06), (0.55, b * 0.47)], -0.13, ic, 0.02)
    yaprak(g, [(-a + 0.03, 0.02), (a - 0.03, 0.02), (0.42, b * 0.52), (-0.42, b * 0.52)], -0.19, m, 0.03)
    yaprak(g, [(a, b), (-a, b), (-0.5, b * 0.415), (0.5, b * 0.415)], -0.27, m, 0.05)  # üst kapak
    # mum mühür: akmış kenar, bastırılmış yüz, ortasında yön tuşu
    mum = boya("#8E0410", 0.24, 0.5, tumsek=0.10, olcek=5)
    b_ = mum.node_tree.nodes["Principled BSDF"]
    b_.inputs["Subsurface Weight"].default_value = 0.15
    b_.inputs["Subsurface Radius"].default_value = (0.35, 0.05, 0.04)
    rnd = random.Random(3)
    faz = [(q, rnd.uniform(0.012, 0.05), rnd.uniform(0, 6.28)) for q in (2, 3, 5, 7)]
    prof = [(0.0, 0.10), (0.35, 0.10), (0.66, 0.10), (0.74, 0.13), (0.80, 0.21), (0.90, 0.24), (1.0, 0.2), (1.06, 0.1), (1.05, 0.0)]
    s = n.torna(g, prof, mum, (0, -0.32, b * 0.46), (90, 0, 0), 120)
    for p in s.data.vertices:
        r, ac = math.hypot(p.co.x, p.co.y), math.atan2(p.co.y, p.co.x)
        if r > 0.76:
            c = 1 + (r - 0.76) / 0.3 * sum(g_ * math.sin(q * ac + f_) for q, g_, f_ in faz) * 0.75
            p.co.x, p.co.y = p.co.x * c, p.co.y * c
    for x, z in ((0.86, 0.27), (0.27, 0.86)):
        kutu(g, 0, -0.41, b * 0.46 - z / 2, x, 0.13, z, mum, 0.05, dilim=4)
    return g


def kitap(x, y, z, a, b, c, don, renk, altin):
    g = bos("kitap", (x, y, z))
    g.rotation_euler.z = math.radians(don)
    kap = boya(renk, 0.72, 0.12, tumsek=0.5, olcek=16, leke=0.35)
    sayfa = boya("#D8C7A0", 0.9, tumsek=0.7, olcek=3.0, esneme=(0.02, 0.02, 14), leke=0.2)
    kutu(g, 0, 0.12, 0.12, a - 0.35, b - 0.3, c - 0.24, sayfa, 0.03)
    for zz in (0, c - 0.13):
        kutu(g, 0, 0, zz, a, b, 0.13, kap, 0.05)
    kutu(g, 0, -b / 2 + 0.1, 0.02, a, 0.26, c - 0.04, kap, 0.12, dilim=6)  # sırt
    for xx in (-a * 0.34, -a * 0.28, a * 0.28, a * 0.34):
        kutu(g, xx, -b / 2 - 0.022, 0.06, 0.05, 0.03, c - 0.12, altin, 0.01)
    kutu(g, 0, -b / 2 - 0.022, c * 0.36, a * 0.34, 0.02, c * 0.26, altin, 0.01)


def pencere():
    """Arkada, odak dışında: pencere kasası, camda damlalar, gece şehrinin ışıkları."""
    kasa = boya("#1A1410", 0.5, 0.3)
    for x in (-9.5, 3.4, 16.5):
        kutu(None, x, 11.5, 0.6, 0.75, 0.7, 22, kasa, 0.08)
    kutu(None, 3, 11.3, 0.2, 40, 1.2, 0.8, kasa, 0.1)
    rnd = random.Random(8)
    renk = [("#FFB262", 34), ("#FF7A3C", 26), ("#FFE2B8", 30), ("#FF2B2B", 26), ("#FF2B2B", 22), ("#8FB6FF", 16)]
    for i in range(64):
        r, g = renk[i % len(renk)]
        kure(None, rnd.uniform(-26, 30), rnd.uniform(44, 74), rnd.uniform(-3, 19), rnd.uniform(0.16, 0.34), isik(r, g * rnd.uniform(0.5, 1.5)))
    su = k.cam("#FFFFFF", 1.33)
    for _ in range(170):
        r = rnd.uniform(0.04, 0.13)
        kure(None, rnd.uniform(-13, 16), 12.4, rnd.uniform(1.5, 13), r, su, (1, 0.45, rnd.uniform(1, 1.5)))


def kur():
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
    n.DOKU = d.KOK / "varlik"
    w = bpy.data.worlds.new("gece")
    bpy.context.scene.world = w
    bg = next(q for q in w.node_tree.nodes if q.type == "BACKGROUND")
    bg.inputs[0].default_value, bg.inputs[1].default_value = srgb("#141C36"), 0.35
    pirinc = boya("#A87B32", 0.3, metal=1, tumsek=0.05, olcek=6, leke=0.25)
    kutu(None, 0, -9, -1.0, 70, 40, 1.0, masa_ahsabi(), 0.1)
    kitap(0.4, 5.7, 0.0, 12.4, 7.6, 1.75, 3, "#1F3A34", pirinc)
    kitap(-0.3, 5.9, 1.75, 11.6, 7.2, 1.45, -4, "#5A0D14", pirinc)
    kitap(0.6, 6.0, 3.2, 10.6, 6.8, 1.2, 2, "#1C2540", pirinc)
    zarf()
    altin = krom("#C99A45", 0.17)
    e = n.saat(None, (7.1, -0.65, 1.32), (62, 0, -16), 0.94, altin)
    bpy.context.view_layer.update()
    ust = e.matrix_world @ Vector((0, 2.36, 0.04))
    n.zincir(None, n.yumusat([ust, ust + Vector((0.5, 0.1, -0.3)), Vector((8.9, 0.4, 0.5)), Vector((9.6, -0.6, 0.07)), Vector((8.8, -2.0, 0.07)), Vector((6.6, -2.6, 0.07)), Vector((4.9, -2.1, 0.07)), Vector((3.6, -2.7, 0.07))], 16), altin)
    n.cay(None, (-7.6, 0.6, 0.0), 1.75, altin)
    # solda masa lambasının sıcak ışığı, arkadan pencerenin soğuğu
    isik_alani((-13, -7, 13), (0, 0, 2.5), 3.2, 5200, "#FFB875")
    isik_alani((13, 9.5, 12), (3, 0, 2), 6, 1500, "#6F92E8")
    isik_alani((3, -20, 9), (0, 0, 2), 9, 520, "#FFD2A8")
    pencere()


def kamera(en, boy):
    s = bpy.context.scene
    c = bpy.data.cameras.new("kamera")
    c.lens, c.clip_end = 58, 400
    o = bpy.data.objects.new("kamera", c)
    s.collection.objects.link(o)
    o.location = (0.7, -37.0, 8.4)
    o.rotation_euler = (Vector((0.45, 0, 1.05)) - o.location).to_track_quat("-Z", "Y").to_euler()
    c.dof.use_dof = True
    c.dof.focus_distance = (Vector((-0.35, 0.1, 3.0)) - o.location).length
    c.dof.aperture_fstop = 0.042  # birim 2 cm: gerçekte ~f/2,5
    c.dof.aperture_blades = 9
    s.camera = o
    s.render.resolution_x, s.render.resolution_y, s.render.resolution_percentage = en, boy, 100


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--cikti", required=True)
    ap.add_argument("--en", type=int, default=1500)
    ap.add_argument("--ornek", type=int, default=64)
    a = ap.parse_args()
    kur()
    kamera(a.en, round(a.en * 0.486))
    k.ciz(a.cikti, a.ornek, sicrama=10, film=True)
