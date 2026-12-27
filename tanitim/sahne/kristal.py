"""Afişin ana görseli: beyaz stüdyoda kristal oyun kolu, krom halkalar, kırmızı ışık kabloları, üç cam panel.

    python kristal.py --cikti gorsel.png --en 1500 --ornek 32

Birim: afişte 1 birim = 100/3 mm; karenin ortası (0, 0), x sağa, z yukarı.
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
import temel as d  # noqa: E402
from temel import bos, kure, kutu, mat, silindir, srgb  # noqa: E402

KIRMIZI = "#E00012"
PARLAK = []  # kırmızı ışık veren nesneler (parlama katmanı için)


# ---------------------------------------------------------------- malzeme

def _yeni(ad):
    m = bpy.data.materials.new(ad)
    return m, m.node_tree, m.node_tree.nodes["Principled BSDF"]


def krom(renk="#E8EAF0", puruz=0.06):
    m, _, b = _yeni("krom")
    b.inputs["Base Color"].default_value = srgb(renk)
    b.inputs["Metallic"].default_value = 1
    b.inputs["Roughness"].default_value = puruz
    return m


def cam(renk="#FFFFFF", ior=1.45, puruz=0.0, emme=None):
    """Gölgesi ışığı geçiren cam; emme: (renk, yoğunluk) ile renkli kristal."""
    m, t, b = _yeni("cam")
    b.inputs["Base Color"].default_value = srgb(renk)
    b.inputs["Transmission Weight"].default_value = 1
    b.inputs["Roughness"].default_value = puruz
    b.inputs["IOR"].default_value = ior
    yol, say, kar = (t.nodes.new(n) for n in ("ShaderNodeLightPath", "ShaderNodeBsdfTransparent", "ShaderNodeMixShader"))
    say.inputs[0].default_value = srgb("#F4DADC" if emme else "#EEF0F4")
    cik = next(n for n in t.nodes if n.type == "OUTPUT_MATERIAL")
    t.links.new(yol.outputs["Is Shadow Ray"], kar.inputs[0])
    t.links.new(b.outputs[0], kar.inputs[1])
    t.links.new(say.outputs[0], kar.inputs[2])
    t.links.new(kar.outputs[0], cik.inputs["Surface"])
    if emme:
        v = t.nodes.new("ShaderNodeVolumeAbsorption")
        v.inputs["Color"].default_value = srgb(emme[0])
        v.inputs["Density"].default_value = emme[1]
        t.links.new(v.outputs[0], cik.inputs["Volume"])
    return m


def isik(renk=KIRMIZI, guc=5.0):
    m, _, b = _yeni("isik")
    b.inputs["Base Color"].default_value = (0, 0, 0, 1)
    b.inputs["Emission Color"].default_value = srgb(renk)
    b.inputs["Emission Strength"].default_value = guc
    return m


def ekran(yol, guc=0.9):
    m, t, b = _yeni("ekran")
    n = t.nodes.new("ShaderNodeTexImage")
    n.image = bpy.data.images.load(yol)
    b.inputs["Base Color"].default_value = (0.0, 0.0, 0.0, 1)
    b.inputs["Roughness"].default_value = 0.12
    b.inputs["Specular IOR Level"].default_value = 0.15
    t.links.new(n.outputs[0], b.inputs["Emission Color"])
    b.inputs["Emission Strength"].default_value = guc
    return m


# ---------------------------------------------------------------- geometri

def boru(noktalar, r, m, ust=None, kapali=False, parlak=False):
    c = bpy.data.curves.new("boru", "CURVE")
    c.dimensions, c.bevel_depth, c.bevel_resolution, c.use_fill_caps = "3D", r, 4, True
    s = c.splines.new("POLY")
    s.points.add(len(noktalar) - 1)
    for p, q in zip(s.points, noktalar):
        p.co = (*q, 1)
    s.use_cyclic_u = kapali
    s.use_smooth = True
    c.materials.append(m)
    o = bpy.data.objects.new("boru", c)
    bpy.context.scene.collection.objects.link(o)
    o.parent = ust
    if parlak:
        PARLAK.append(o)
    return o


def halka(ust, R, en, kalin, m, donus):
    """Krom şerit halka: yassı kesitli, köşeleri yuvarlak."""
    n, k = 220, 20
    v, f = [], []
    for i in range(n):
        a = 2 * math.pi * i / n
        for j in range(k):
            b = 2 * math.pi * j / k
            cx = math.copysign(abs(math.cos(b)) ** 0.5, math.cos(b)) * kalin / 2
            cy = math.copysign(abs(math.sin(b)) ** 0.5, math.sin(b)) * en / 2
            v.append(((R + cx) * math.cos(a), (R + cx) * math.sin(a), cy))
            f.append((i * k + j, ((i + 1) % n) * k + j, ((i + 1) % n) * k + (j + 1) % k, i * k + (j + 1) % k))
    return aga(ust, v, f, m, donus)


def film_halka(ust, R, en, resimler, donus, delik=104, dort=4):
    """Oyun kolunu saran film şeridi: iki kenarı delikli, her karesinde sahnelerden biri."""
    taban, _, b = _yeni("film")
    b.inputs["Base Color"].default_value = srgb("#0B0C12")
    b.inputs["Roughness"].default_value, b.inputs["Coat Weight"].default_value, b.inputs["Coat Roughness"].default_value = 0.22, 1, 0.04
    kare = [ekran(y, 2.1) for y in resimler]
    for m in kare:
        q = m.node_tree.nodes["Principled BSDF"]
        q.inputs["Coat Weight"].default_value, q.inputs["Coat Roughness"].default_value = 0.6, 0.04
    e = en / 2
    yuk = [-e, -e + 0.07 * en, -e + 0.165 * en, -e + 0.215 * en, e - 0.215 * en, e - 0.165 * en, e - 0.07 * en, e]
    bol = (0.0, 0.26, 0.5, 0.74)  # bir delik aralığı; delik 0.26-0.74 arası
    ac = [2 * math.pi * (i + q) / delik for i in range(delik) for q in bol]
    n, k_ = len(ac), len(yuk)
    v = [(R * math.cos(a), R * math.sin(a), z) for a in ac for z in yuk]
    f, mal, uv = [], [], []
    for i in range(n):
        for j in range(k_ - 1):
            if j in (1, 5) and i % 4 in (1, 2):
                continue
            a = i // 4
            ic = i % (4 * dort)
            f.append((i * k_ + j, ((i + 1) % n) * k_ + j, ((i + 1) % n) * k_ + j + 1, i * k_ + j + 1))
            if j == 3 and 0 < ic < 4 * dort - 1:
                q0, q1 = (ic - 1) / (4 * dort - 2), ic / (4 * dort - 2)
                mal.append(1 + (a // dort) % len(kare))
                uv.append(((q0, 0), (q1, 0), (q1, 1), (q0, 1)))
            else:
                mal.append(0)
                uv.append(((0, 0),) * 4)
    o = aga(ust, v, f, taban, donus)
    for m in kare:
        o.data.materials.append(m)
    ka = o.data.uv_layers.new(name="uv")
    for p, m, u in zip(o.data.polygons, mal, uv):
        p.material_index = m
        for l, q in zip(p.loop_indices, u):
            ka.data[l].uv = q
    md = o.modifiers.new("kalin", "SOLIDIFY")
    md.thickness, md.use_rim = 0.035, True
    return o


def aga(ust, v, f, m, donus=(0, 0, 0), konum=(0, 0, 0)):
    me = bpy.data.meshes.new("ag")
    me.from_pydata([tuple(map(float, p)) for p in v], [], [tuple(map(int, q)) for q in f])
    me.update()
    for p in me.polygons:
        p.use_smooth = True
    me.materials.append(m)
    o = bpy.data.objects.new("ag", me)
    bpy.context.scene.collection.objects.link(o)
    o.parent, o.location = ust, konum
    o.rotation_euler = [math.radians(a) for a in donus]
    return o


# ---------------------------------------------------------------- oyun kolu

def _smin(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
    return b * (1 - h) + a * h - k * h * (1 - h)


def kol_sdf(x, y, z):
    """Oyun kolunun işaretli uzaklığı. x: en (-1..1), z: yukarı, y: derinlik (ön yüz -y)."""
    ax = np.abs(x)
    ys = y / 0.82
    qx, qy, qz = ax - 0.46, np.abs(ys) - 0.03, np.abs(z - 0.13) - 0.13
    govde = np.sqrt(np.maximum(qx, 0) ** 2 + np.maximum(qy, 0) ** 2 + np.maximum(qz, 0) ** 2) + np.minimum(np.maximum(qx, np.maximum(qy, qz)), 0) - 0.2
    a, b = np.array([0.62, 0.0, 0.14]), np.array([0.85, 0.05, -0.52])
    ab = b - a
    t = np.clip(((ax - a[0]) * ab[0] + (ys - a[1]) * ab[1] + (z - a[2]) * ab[2]) / (ab @ ab), 0, 1)
    r = 0.285 - 0.115 * t
    sap = np.sqrt((ax - a[0] - ab[0] * t) ** 2 + (ys - a[1] - ab[1] * t) ** 2 + (z - a[2] - ab[2] * t) ** 2) - r
    s = _smin(govde, sap, 0.16)
    for cx, cz, cr in ((-0.6, 0.2, 0.155), (0.27, -0.1, 0.155)):  # çubuk yuvaları
        oyuk = np.maximum(np.sqrt((x - cx) ** 2 + (z - cz) ** 2) - cr, y + 0.13)
        s = -_smin(-s, oyuk, 0.04)
    return s


def kol(ust):
    from skimage.measure import marching_cubes

    n = 150
    X, Y, Z = np.meshgrid(np.linspace(-1.15, 1.15, n), np.linspace(-0.4, 0.4, n // 2), np.linspace(-0.85, 0.6, n), indexing="ij")
    v, f, _, _ = marching_cubes(kol_sdf(X, Y, Z), 0, spacing=(2.3 / (n - 1), 0.8 / (n // 2 - 1), 1.45 / (n - 1)))
    v += (-1.15, -0.4, -0.85)
    aga(ust, v, f[:, ::-1], cam("#FFFFFF", 1.3, emme=("#FF1A30", 0.85)))
    chr_, koyu = krom(), krom("#23252F", 0.16)
    # içindeki ajan ağı
    rnd = random.Random(5)
    nokta = []
    while len(nokta) < 64:
        p = (rnd.uniform(-1, 1), rnd.uniform(-0.16, 0.16), rnd.uniform(-0.65, 0.42))
        if kol_sdf(*map(np.array, p)) < -0.05 and all((Vector(p) - q).length > 0.14 for q in nokta):
            nokta.append(Vector(p))
        elif rnd.random() < 0.0004:
            break
    tel, dugum = isik("#FF2A36", 5), isik("#FFE2DE", 9)
    for i, p in enumerate(nokta):
        kure(ust, *p, 0.013 + 0.009 * (i % 5 == 0), dugum)
        for q in sorted(nokta[i + 1 :], key=lambda q: (q - p).length)[:3]:
            if (q - p).length < 0.36:
                boru([p, q], 0.0035, tel, ust)
    kure(ust, 0, 0, 0.16, 0.05, isik("#FFF4EE", 26))
    d.lamba(ust, 0, -0.05, 0.16, 30, "#FF3040", 0.1)
    # çubuklar
    for cx, cz in ((-0.6, 0.2), (0.27, -0.1)):
        silindir(ust, cx, -0.12, cz, 0.05, 0.13, chr_, donus=(90, 0, 0), pah=0.01)
        silindir(ust, cx, -0.225, cz, 0.118, 0.045, chr_, 0.128, 0.016, (90, 0, 0), 64)
        silindir(ust, cx, -0.268, cz, 0.088, 0.006, koyu, pah=0.003, donus=(90, 0, 0), n=64)
        t = [(cx + 0.158 * math.cos(a), -0.186, cz + 0.158 * math.sin(a)) for a in np.linspace(0, 2 * math.pi, 64, endpoint=False)]
        boru(t, 0.011, isik(KIRMIZI, 5), ust, True, True)
    # yön tuşu
    for a, b in ((0.25, 0.084), (0.084, 0.25)):
        kutu(ust, -0.27, -0.205, -0.1 - b / 2, a, 0.07, b, koyu, 0.018)
    # dört tuş
    for i, (dx, dz) in enumerate(((0, 0.112), (0.112, 0), (0, -0.112), (-0.112, 0))):
        silindir(ust, 0.6 + dx, -0.185, 0.2 + dz, 0.05, 0.045, krom("#E00012", 0.1) if i in (0, 2) else koyu, pah=0.014, donus=(90, 0, 0), n=48)
        boru([(0.6 + dx + 0.056 * math.cos(a), -0.2, 0.2 + dz + 0.056 * math.sin(a)) for a in np.linspace(0, 2 * math.pi, 40, endpoint=False)], 0.006, chr_, ust, True)
    # orta tuşlar ve omuzlar
    for dx in (-0.12, 0.12):
        kutu(ust, dx, -0.193, 0.235, 0.075, 0.03, 0.026, chr_, 0.012)
    for yan in (-1, 1):
        kutu(ust, 0.56 * yan, 0.02, 0.405, 0.42, 0.17, 0.075, chr_, 0.035, (0, 9 * yan, 0), 5)
    return dict(tel=tel, dugum=dugum, nokta=nokta)


# ---------------------------------------------------------------- sahne

PANEL = dict(en=8.55, boy=6.0, alt=-8.45, x=(-9.27, 0.0, 9.27))
KOL = Vector((7.7, -1.0, 4.35))


def panel(x, yol):
    p = bos("panel", (x, 0, PANEL["alt"]))
    a, b = PANEL["en"], PANEL["boy"]
    kutu(p, 0, 0.55, 0, a, 1.1, b, cam("#FDFDFF", 1.45), 0.16, dilim=4)
    e = kutu(p, 0, -0.03, 0.36, a - 0.72, 0.02, b - 0.72, mat("beyaz"), 0)
    e.hide_render = True
    v = [(-(a - 0.72) / 2, -0.035, 0.36), ((a - 0.72) / 2, -0.035, 0.36), ((a - 0.72) / 2, -0.035, b - 0.36), (-(a - 0.72) / 2, -0.035, b - 0.36)]
    o = aga(p, v, [(0, 1, 2, 3)], ekran(yol))
    uv = o.data.uv_layers.new(name="uv")
    for l, k in zip(uv.data, ((0, 0), (1, 0), (1, 1), (0, 1))):
        l.uv = k
    # iç kenarda ince kırmızı ışık
    for zz in (0.3, b - 0.3):
        boru([(-a / 2 + 0.3, 0.2, zz), (a / 2 - 0.3, 0.2, zz)], 0.02, isik(KIRMIZI, 2.4), p)


def kablo(bas, son, tel=2, yay=0.8):
    yollar = []
    for i in range(tel):
        s = (i - (tel - 1) / 2) * 0.16
        a, b = Vector(bas) + Vector((s, 0, 0)), Vector(son) + Vector((s * 0.9, 0, 0))
        orta = b.z + yay + s * 0.8
        p = [a, Vector((a.x + (b.x - a.x) * 0.04, a.y, orta + 0.1)), Vector((b.x + (a.x - b.x) * 0.10, b.y, orta - 0.1)), b]
        yollar.append([d.bezier(p, t / 80) for t in range(81)])
        boru(yollar[-1], 0.034, isik(KIRMIZI, 5), parlak=True)
    PARLAK.append(kure(None, son[0], son[1], son[2], 0.13, isik("#FF4A50", 12)))
    return yollar[tel // 2]


def serit(fn, en_fn, m, n=260, k=10):
    """fn(t) -> merkez, burulma açısı; en_fn(t) -> şerit eni."""
    v, f = [], []
    for i in range(n):
        t = i / (n - 1)
        c, b = fn(t)
        e = en_fn(t)
        for j in range(k):
            s = (j / (k - 1) - 0.5) * e
            egim = 0.12 * e * math.cos((j / (k - 1) - 0.5) * math.pi)
            v.append((c[0], c[1] + s * math.sin(b) + egim, c[2] + s * math.cos(b)))
            if i and j:
                f.append(((i - 1) * k + j - 1, i * k + j - 1, i * k + j, (i - 1) * k + j))
    o = aga(None, v, f, m)
    k_ = o.modifiers.new("kalin", "SOLIDIFY")
    k_.thickness = 0.05
    return o


def studyo():
    s = bpy.context.scene
    w = bpy.data.worlds.new("studyo")
    s.world = w
    t = w.node_tree
    for n in list(t.nodes):
        t.nodes.remove(n)
    koor, ayir, rampa, bg, cik = (t.nodes.new(n) for n in ("ShaderNodeTexCoord", "ShaderNodeSeparateXYZ", "ShaderNodeValToRGB", "ShaderNodeBackground", "ShaderNodeOutputWorld"))
    harita = t.nodes.new("ShaderNodeMapRange")
    harita.inputs[1].default_value, harita.inputs[2].default_value = -1, 1
    t.links.new(koor.outputs["Generated"], ayir.inputs[0])
    t.links.new(ayir.outputs["Z"], harita.inputs[0])
    t.links.new(harita.outputs[0], rampa.inputs[0])
    t.links.new(rampa.outputs[0], bg.inputs[0])
    t.links.new(bg.outputs[0], cik.inputs[0])
    e = rampa.color_ramp.elements  # kromun yansıtacağı açık-koyu kuşaklar
    e[0].position, e[0].color = 0.0, (0.7, 0.7, 0.72, 1)
    e[1].position, e[1].color = 1.0, (1, 1, 1, 1)
    for p, g in ((0.40, 0.75), (0.47, 0.03), (0.53, 0.05), (0.60, 1.0), (0.74, 1.0), (0.79, 0.12), (0.85, 0.95)):
        x = e.new(p)
        x.color = (g, g, g * 1.02, 1)
    bg.inputs[1].default_value = 0.62

    def alan(konum, hedef, boy, guc, renk="#FFFFFF"):
        l = bpy.data.lights.new("alan", "AREA")
        l.size, l.energy, l.color = boy, guc, srgb(renk)[:3]
        o = bpy.data.objects.new("alan", l)
        s.collection.objects.link(o)
        o.location = konum
        o.rotation_euler = (Vector(hedef) - Vector(konum)).to_track_quat("-Z", "Y").to_euler()

    alan((-14, -22, 22), (0, 6, 0), 14, 4700)
    alan((20, -16, 20), (6, 4, 0), 10, 2500)
    # sonsuz fon: zemin, yay, duvar
    prof = [(-60, 0)] + [(9 + 9 * math.sin(a), 9 - 9 * math.cos(a)) for a in np.linspace(0, math.pi / 2, 24)] + [(18, 60)]
    v = [(x, y, z + PANEL["alt"]) for y, z in prof for x in (-90, 90)]
    f = [(2 * i, 2 * i + 1, 2 * i + 3, 2 * i + 2) for i in range(len(prof) - 1)]
    m, _, b = _yeni("fon")
    b.inputs["Base Color"].default_value = (0.93, 0.93, 0.94, 1)
    b.inputs["Roughness"].default_value = 0.22
    b.inputs["Specular IOR Level"].default_value = 0.45
    aga(None, v, f, m)


def kur(paneller=(), hedefler=None, dalga_z=-0.6, yay=0.25, film=()):
    """hedefler: panel yerine başka nesneler konacaksa kabloların varacağı noktalar."""
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
    studyo()
    for x, yol in zip(PANEL["x"], paneller):
        panel(x, yol)
    g = bos("kol", KOL)
    g.scale = (4.35,) * 3
    g.rotation_euler = [math.radians(a) for a in (-16, -11, 20)]
    ag = kol(g)
    h = bos("halkalar", KOL)
    chr_, kir = krom(), krom("#C40010", 0.1)
    halkalar = [film_halka(h, 6.15, 1.75, film, (37, 9, 0)) if film else halka(h, 5.5, 0.46, 0.15, chr_, (27, 24, 0)), halka(h, 5.75, 0.5, 0.16, kir, (24, -36, 0)), halka(h, 5.3, 0.4, 0.14, chr_, (52, 80, 0))]
    yorungeler = []
    for R, don, acilar in ((6.5, (17, 8, 0), (200, 352)), (6.1, (15, -62, 0), (18, 196))):
        e = bos("yorunge", KOL)
        yorungeler.append(e)
        e.rotation_euler = [math.radians(a) for a in don]
        boru([(R * math.cos(a), R * math.sin(a), 0) for a in np.linspace(0, 2 * math.pi, 160, endpoint=False)], 0.014, isik("#FF5A60", 1.6), e, True)
        for a in acilar:
            kure(e, R * math.cos(math.radians(a)), R * math.sin(math.radians(a)), 0, 0.25, krom("#D00012", 0.08))
    ust, kablolar = PANEL["alt"] + PANEL["boy"], []
    for son, k in zip(hedefler or [(x, 0.35, ust) for x in PANEL["x"]], (-0.55, 0.0, 0.55)):
        kablolar.append(kablo((KOL.x + k, -0.9, KOL.z - 0.1), son, 3, yay))
    # krom ve kırmızı dalgalar
    def dalga(z0, faz, y0):
        def fn(t):
            x = 19 - 38 * t
            return (x, y0 + 1.2 * math.sin(2.2 * t * math.pi + faz), z0 + dalga_z + 1.5 * math.sin(1.75 * t * math.pi + faz) - 1.2 * t), 1.15 * math.sin(2.6 * t * math.pi + faz) + 0.35
        return fn
    ince = lambda a: (lambda t: 0.12 + a * (abs(2 * t - 1) ** 1.6))  # uçlarda geniş, ortada ince
    seritler = [serit(dalga(-0.9, 0.5, 5.0), ince(3.4), chr_), serit(dalga(-1.6, 0.8, 4.3), ince(2.0), kir), serit(dalga(0.1, 0.2, 6.2), ince(1.3), krom("#DfE2EA", 0.18))]
    bpy.context.view_layer.update()
    return dict(kol=g, ag=ag, halkalar=halkalar, yorungeler=yorungeler, kablolar=kablolar, seritler=seritler)


def kamera(en, boy):
    s = bpy.context.scene
    c = bpy.data.cameras.new("kamera")
    c.lens, c.clip_end = 80, 500
    o = bpy.data.objects.new("kamera", c)
    s.collection.objects.link(o)
    o.location = (0, -30 * 80 / 36, 1.5)
    c.shift_y = -1.5 / 30  # dikeyler dik kalsın
    o.rotation_euler = (math.radians(90), 0, 0)
    s.camera = o
    s.render.resolution_x, s.render.resolution_y, s.render.resolution_percentage = en, boy, 100


def ciz(yol, ornek, seffaf=False, sicrama=12, film=False):
    s = bpy.context.scene
    s.render.engine = "CYCLES"
    c = s.cycles
    c.samples, c.use_adaptive_sampling, c.adaptive_threshold = ornek, True, 0.03
    c.use_denoising, c.denoiser = True, "OPENIMAGEDENOISE"
    c.max_bounces, c.transmission_bounces, c.glossy_bounces, c.transparent_max_bounces = sicrama, sicrama, 6, 12
    c.caustics_reflective = c.caustics_refractive = False
    c.sample_clamp_indirect = 6
    s.render.film_transparent = seffaf
    s.view_settings.view_transform = "AgX" if film else "Standard"
    if film:
        s.view_settings.look = "AgX - Medium High Contrast"
        s.view_settings.exposure = 0.6
    s.render.filepath = yol
    bpy.ops.render.render(write_still=True)


def parlama_maskesi(yol):
    """Yalnızca ışıklı kablolar; öndeki nesneler siyah kalır. Parlama bundan bulanıklaştırılır."""
    siyah, _, b = _yeni("siyah")
    b.inputs["Base Color"].default_value = (0, 0, 0, 1)
    b.inputs["Specular IOR Level"].default_value = 0
    beyaz = isik("#FFFFFF", 1)
    for o in bpy.data.objects:
        if o.type in ("MESH", "CURVE", "FONT"):
            o.data.materials.clear()
            o.data.materials.append(beyaz if o in PARLAK else siyah)
        elif o.type == "LIGHT":
            o.hide_render = True
    bpy.context.scene.world = bpy.data.worlds.new("bos")
    bpy.context.scene.world.node_tree.nodes.clear()
    r = bpy.context.scene.render
    r.resolution_x, r.resolution_y = 1500, 1050
    ciz(yol, 8, sicrama=0)


def yalniz_kol(cikti, ornek, en=1400):
    """Beyaz afişteki küçük kol: kablosuz, şeritsiz; fon tam beyaz çıkar, sayfada çarpma (multiply) ile oturur."""
    r = kur()
    for o in [q for q in PARLAK if q.parent is None] + r["seritler"]:
        bpy.data.objects.remove(o)
    m = bpy.data.materials["fon"]
    t = m.node_tree
    yol, emi, kar = (t.nodes.new(q) for q in ("ShaderNodeLightPath", "ShaderNodeEmission", "ShaderNodeMixShader"))
    cik = next(q for q in t.nodes if q.type == "OUTPUT_MATERIAL")
    t.links.new(yol.outputs["Is Camera Ray"], kar.inputs[0])
    t.links.new(t.nodes["Principled BSDF"].outputs[0], kar.inputs[1])
    t.links.new(emi.outputs[0], kar.inputs[2])
    t.links.new(kar.outputs[0], cik.inputs["Surface"])
    kamera(en, en)
    c = bpy.context.scene.camera
    c.location.x, c.location.z, c.data.shift_y, c.data.lens = KOL.x, KOL.z, 0, 80 * 30 / 14.6
    ciz(cikti, ornek)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cikti", required=True)
    ap.add_argument("--en", type=int, default=1500)
    ap.add_argument("--ornek", type=int, default=32)
    ap.add_argument("--paneller", nargs=3, default=[str(d.KOK / f"afis/panel-{i}.png") for i in (1, 2, 3)])
    ap.add_argument("--film", nargs="*", default=[], help="verilirse krom halkanın yerini bu karelerden bir film şeridi alır")
    ap.add_argument("--yalniz-kol", action="store_true")
    a = ap.parse_args()
    if a.yalniz_kol:
        return yalniz_kol(a.cikti, a.ornek, a.en)
    kur(a.paneller, film=a.film)
    kamera(a.en, round(a.en * 0.7))
    ciz(a.cikti, a.ornek)
    parlama_maskesi(a.cikti.rsplit(".", 1)[0] + "-maske.png")


if __name__ == "__main__":
    main()
