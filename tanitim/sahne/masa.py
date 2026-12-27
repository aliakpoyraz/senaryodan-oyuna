"""Birinci paneldeki sahne: gece, masa lambası, dizüstünde ilk cümlesini yazan biri (arkadan).

    python masa.py --cikti masa.png --en 1600 --ornek 64

Birim: 1 birim = 1 m. Kamera -y yönünden, yazanın omzunun gerisinden bakar.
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
import kapi  # noqa: E402
import kristal as k  # noqa: E402
import nesneler as n  # noqa: E402
import temel as d  # noqa: E402
from kristal import isik, krom  # noqa: E402
from nesneler import boya, isik_alani  # noqa: E402
from temel import bos, kure, kutu, silindir, srgb  # noqa: E402

MASA = 0.74


def ekran_resmi(yol):
    """Dizüstünün ekranı: yazı uygulamasında ilk cümle, kırmızı imleç."""
    im = Image.new("RGB", (1600, 1000), "#0c0f1a")
    c = ImageDraw.Draw(im)
    f = lambda kalin, boy: ImageFont.truetype(str(d.KOK / f"yazi/Montserrat-{kalin}.ttf"), boy)
    c.rectangle((180, 70, 1420, 1000), fill="#f4f1ea")
    c.text((290, 150), "SENARYO", font=f(700, 54), fill="#c4000f")
    for i, s in enumerate(("Kayıp bir risaleyi", "bulmak için yola", "çıkan birinin")):
        c.text((290, 270 + i * 150), s, font=f(900, 112), fill="#15161c")
    c.rectangle((1100, 588, 1112, 700), fill="#e00012")
    for i, w in enumerate((900, 780)):
        c.rounded_rectangle((290, 780 + i * 60, 290 + w, 800 + i * 60), 10, fill="#cfcabd")
    im.save(yol)


def dizustu(x, y, don):
    g = bos("dizustu", (x, y, MASA))
    g.rotation_euler.z = math.radians(don)
    govde, tus = boya("#3B3E47", 0.32, metal=0.9), boya("#0C0D11", 0.5)
    kutu(g, 0, 0, 0.004, 0.335, 0.232, 0.013, govde, 0.006)
    for i in range(5):
        for j in range(14):
            kutu(g, -0.143 + j * 0.022, 0.078 - i * 0.021, 0.016, 0.0185, 0.0175, 0.003, tus, 0.002)
    kutu(g, 0, -0.072, 0.0165, 0.11, 0.066, 0.001, boya("#2C2E36", 0.25, metal=0.8), 0.0005)
    e = bos("kapak", (0, 0.114, 0.014), g)
    e.rotation_euler.x = math.radians(-17)
    kutu(e, 0, 0.004, 0, 0.335, 0.006, 0.222, govde, 0.005)
    m = n.baski("ekran", 1.1)
    m.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0, 0, 0, 1)
    n.levha(e, 0, -0.0005, 0.113, 0.318, 0.199, m)
    return g


def lamba(x, y, altin):
    """Pirinç kollu, koyu kırmızı başlıklı masa lambası; içi krem, ampul görünür."""
    dis = boya("#5E0A12", 0.28, 0.6)
    n.torna(None, [(0, 0.0), (0.085, 0.0), (0.09, 0.008), (0.08, 0.018), (0.03, 0.026), (0.012, 0.04), (0.0, 0.045)], altin, (x, y, MASA))
    k.boru(n.yumusat([(x, y, MASA + 0.03), (x - 0.004, y, MASA + 0.2), (x + 0.01, y - 0.01, MASA + 0.36), (x + 0.07, y - 0.05, MASA + 0.45), (x + 0.13, y - 0.09, MASA + 0.44)]), 0.0075, altin)
    b = bos("baslik", (x + 0.14, y - 0.1, MASA + 0.435))
    b.rotation_euler = [math.radians(a) for a in (24, -20, 0)]
    n.torna(b, [(0.018, 0.03), (0.03, 0.026), (0.045, 0.0), (0.075, -0.05), (0.098, -0.105), (0.1, -0.11)], dis)
    n.torna(b, [(0.016, 0.024), (0.028, 0.02), (0.042, -0.004), (0.072, -0.052), (0.095, -0.106), (0.1, -0.11)], boya("#F3E6CC", 0.5))
    silindir(b, 0, 0, 0.02, 0.02, 0.035, altin, pah=0.004)
    kure(b, 0, 0, -0.05, 0.027, isik("#FFD9A0", 60))
    l = bpy.data.lights.new("ampul", "SPOT")
    l.energy, l.color, l.shadow_soft_size, l.spot_size, l.spot_blend = 34, srgb("#FFB46A")[:3], 0.03, math.radians(125), 0.6
    o = bpy.data.objects.new("ampul", l)
    bpy.context.scene.collection.objects.link(o)
    o.parent, o.location = b, (0, 0, -0.085)


def bas_malzemesi():
    """Saç ve ten tek malzemede; "sac" köşe özniteliği ikisini yumuşak geçişle ayırır."""
    m = boya("#1A100C", 0.45, tumsek=0.8, olcek=75, esneme=(3.4, 3.4, 0.3))
    t, b = m.node_tree, m.node_tree.nodes["Principled BSDF"]
    oz = t.nodes.new("ShaderNodeAttribute")
    oz.attribute_name = "sac"
    r = t.nodes.new("ShaderNodeMix")
    r.data_type = "RGBA"
    r.inputs[6].default_value, r.inputs[7].default_value = srgb("#B07A58"), srgb("#1C110C")
    t.links.new(oz.outputs["Fac"], r.inputs[0])
    t.links.new(r.outputs[2], b.inputs["Base Color"])
    kab = next(q for q in t.nodes if q.type == "BUMP")
    t.links.new(oz.outputs["Fac"], kab.inputs["Strength"])
    kab.inputs["Distance"].default_value = 0.004
    return m


def yazan(x, y, don):
    """Kapıdaki siluetin aynı gövdesi, oturur boyda; arkadan görünür: saç, ense, kazak."""
    o = kapi.siluet(x, y, inis=1)
    o.location.z = -0.46
    o.rotation_euler.z = math.radians(180 + don)
    me = o.data
    me.materials.clear()
    me.materials.append(boya("#343C50", 0.92, tumsek=0.5, olcek=150, kadife=0.5, esneme=(1, 1, 0.4)))
    me.materials.append(bas_malzemesi())
    oz = me.attributes.new("sac", "FLOAT", "POINT")
    for v, q in zip(me.vertices, oz.data):
        c = v.co
        cizgi = 1.603 + 0.5 * max(0, 0.045 - c.y) + 0.004 * math.sin(c.x * 260) + 0.003 * math.sin(c.x * 611 + 1)
        kulak = abs(c.x) > 0.0855 and abs(c.y) < 0.028 and abs(c.z - 1.692) < 0.038
        q.value = 0 if kulak else min(1, max(0, (c.z - cizgi) / 0.022))
    for p in me.polygons:
        p.material_index = 1 if p.center.z > 1.542 - 0.25 * p.center.y else 0
    sac_ek(o, oz.data)
    return o


def sac_ek(o, oz):
    """Kısa, gerçek saç telleri; tepede uzun, ensede kısa. Yakın teller aynı yöne yatar."""
    me = o.data
    me.update()
    rng = np.random.default_rng(7)
    ko = np.array([v.co for v in me.vertices])
    no = np.array([v.normal for v in me.vertices])
    w = np.array([q.value for q in oz])
    yuz = np.array([p.vertices[:3] for p in me.polygons])
    A, B, C = ko[yuz[:, 0]], ko[yuz[:, 1]], ko[yuz[:, 2]]
    olas = np.linalg.norm(np.cross(B - A, C - A), axis=1) * w[yuz].mean(1)
    N, K = 42000, 6
    i = rng.choice(len(yuz), N, p=olas / olas.sum())
    r = rng.random((N, 2))
    r = np.where(r.sum(1, keepdims=True) > 1, 1 - r, r)
    kok = A[i] + (B[i] - A[i]) * r[:, :1] + (C[i] - A[i]) * r[:, 1:]
    n_ = no[yuz[i]].mean(1)
    n_ /= np.linalg.norm(n_, axis=1, keepdims=True)
    n_ *= np.sign((n_ * (kok - (0, 0, 1.70))).sum(1, keepdims=True))  # dışa baksın
    # tutam gürültüsü: konuma bağlı yavaş salınım
    f = lambda k_, faz: np.sin(kok @ k_ + faz)
    tutam = np.stack([f(np.array((90, 40, 60)), 0) + f(np.array((210, -120, 90)), 1), f(np.array((-60, 80, 70)), 2), f(np.array((50, 110, -80)), 3) + f(np.array((-190, 70, 130)), 4)], 1)
    yon = 0.62 * n_ + np.array((0.10, 0.30, -0.42)) + 0.22 * tutam + 0.16 * rng.normal(size=(N, 3))
    yon -= np.minimum(0, (yon * n_).sum(1, keepdims=True) - 0.22) * n_  # derinin içine girmesin
    yon /= np.linalg.norm(yon, axis=1, keepdims=True)
    boy = (0.010 + 0.030 * np.clip((kok[:, 2] - 1.63) / 0.15, 0, 1)) * rng.uniform(0.7, 1.15, N)
    t = np.linspace(0, 1, K)[None, :, None]
    nokta = kok[:, None] + yon[:, None] * boy[:, None, None] * t + np.array((0, 0.006, -0.010)) * t**2 * (boy[:, None, None] / 0.04)
    c = bpy.data.hair_curves.new("sac")
    c.add_curves([K] * N)
    c.attributes["position"].data.foreach_set("vector", nokta.reshape(-1).astype(np.float32))
    kal = c.attributes.get("radius") or c.attributes.new("radius", "FLOAT", "POINT")
    kal.data.foreach_set("value", np.tile(np.linspace(0.00011, 0.00003, K), N).astype(np.float32))
    m = bpy.data.materials.new("tel")
    d_ = m.node_tree
    d_.nodes.clear()
    h, cik = d_.nodes.new("ShaderNodeBsdfHairPrincipled"), d_.nodes.new("ShaderNodeOutputMaterial")
    h.parametrization = "MELANIN"
    h.inputs["Melanin"].default_value, h.inputs["Melanin Redness"].default_value = 0.82, 0.6
    h.inputs["Roughness"].default_value, h.inputs["Random Color"].default_value = 0.35, 0.3
    d_.links.new(h.outputs[0], cik.inputs["Surface"])
    c.materials.append(m)
    q = bpy.data.objects.new("sac", c)
    bpy.context.scene.collection.objects.link(q)
    q.parent = o


def kitap(x, y, z, a, b, c, don, renk, altin):
    g = bos("kitap", (x, y, z))
    g.rotation_euler.z = math.radians(don)
    kap = boya(renk, 0.72, 0.12, tumsek=0.5, olcek=700, leke=0.35)
    sayfa = boya("#D8C7A0", 0.9, tumsek=0.7, olcek=140, esneme=(0.02, 0.02, 14), leke=0.2)
    kutu(g, 0, 0.003, 0.003, a - 0.008, b - 0.007, c - 0.006, sayfa, 0.001)
    for zz in (0, c - 0.0032):
        kutu(g, 0, 0, zz, a, b, 0.0032, kap, 0.0014)
    kutu(g, 0, -b / 2 + 0.003, 0.0005, a, 0.0065, c - 0.001, kap, 0.003, dilim=6)
    for xx in (-a * 0.36, -a * 0.3, a * 0.3, a * 0.36):
        kutu(g, xx, -b / 2 - 0.0006, 0.0015, 0.0014, 0.0008, c - 0.003, altin, 0.0003)
    kutu(g, 0, -b / 2 - 0.0006, c * 0.34, a * 0.34, 0.0006, c * 0.3, altin, 0.0003)


def kalemlik(x, y):
    silindir(None, x, y, MASA, 0.036, 0.095, krom("#1B1D24", 0.3), pah=0.002)
    rnd = random.Random(4)
    for i, r in enumerate(("#C4000F", "#22252E", "#B98A3E", "#C4000F", "#3B4A6B")):
        a = i * 2 * math.pi / 5
        silindir(None, x + 0.016 * math.cos(a), y + 0.016 * math.sin(a), MASA + 0.02, 0.0036, rnd.uniform(0.13, 0.165), boya(r, 0.3, 0.5), pah=0.001, donus=(9 * math.sin(a), 9 * math.cos(a), 0), n=8)


def pencere():
    """Arkada, odak dışında: pencere kasası ve gece şehrinin ışıkları."""
    kasa = boya("#14100D", 0.5, 0.3)
    for x in (-1.05, 0.62, 2.3):
        kutu(None, x, 1.55, 0.7, 0.07, 0.08, 2.4, kasa, 0.01)
    kutu(None, 0.6, 1.5, 0.80, 5, 0.16, 0.05, kasa, 0.01)
    kutu(None, 0.6, 1.58, 0, 5, 0.06, 0.82, boya("#23262F", 0.8), 0)
    rnd = random.Random(21)
    renk = [("#FFB262", 34), ("#FF7A3C", 26), ("#FFE2B8", 26), ("#FF2B2B", 24), ("#8FB6FF", 18), ("#FFB262", 22)]
    for i in range(46):
        r, g = renk[i % len(renk)]
        y = rnd.uniform(9, 17)
        kure(None, rnd.uniform(-0.45, 0.6) * y, y, 1.32 + rnd.uniform(-0.085, 0.075) * y, rnd.uniform(0.018, 0.038), isik(r, g * rnd.uniform(0.4, 1.2)))


def kur():
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
    gecici = Path(tempfile.mkdtemp())
    ekran_resmi(gecici / "ekran.png")
    n.DOKU = gecici
    w = bpy.data.worlds.new("gece")
    bpy.context.scene.world = w
    bg = next(q for q in w.node_tree.nodes if q.type == "BACKGROUND")
    bg.inputs[0].default_value, bg.inputs[1].default_value = srgb("#141C36"), 0.5
    altin = boya("#B0843A", 0.22, metal=1, tumsek=0.04, olcek=60, leke=0.2)
    kutu(None, 0.4, 0.42, MASA - 0.035, 3.4, 0.86, 0.035, n.ahsap("#5A3620"), 0.006)
    yazan(0.0, -0.30, -14)
    dizustu(0.34, 0.24, -9)
    lamba(-0.56, 0.50, altin)
    kitap(1.06, 0.50, MASA, 0.25, 0.17, 0.036, 6, "#1F3A34", altin)
    kitap(1.05, 0.505, MASA + 0.036, 0.235, 0.16, 0.03, -5, "#5A0D14", altin)
    kitap(1.07, 0.50, MASA + 0.066, 0.21, 0.145, 0.026, 9, "#1C2540", altin)
    kalemlik(0.70, 0.52)
    n.cay(None, (0.86, 0.27, MASA), 0.036, krom("#C99A45", 0.17))
    # ekranın yüze ve omuzlara vuran soğuk ışığı, pencereden gelen gece
    isik_alani((0.32, 0.2, MASA + 0.16), (0.0, -0.4, 1.1), 0.24, 2.6, "#CFE0FF").visible_camera = False
    isik_alani((1.9, 1.3, 2.1), (0.2, 0, 0.9), 0.8, 26, "#6F92E8")
    isik_alani((-1.5, 0.9, 1.7), (0.0, -0.3, 1.1), 0.5, 22, "#FFB070")
    isik_alani((1.8, -2.2, 2.0), (0.6, 0.2, 0.8), 1.2, 12, "#FFB890")
    isik_alani((1.45, 0.75, 1.55), (0.9, 0.35, 0.78), 0.18, 5, "#FFC48A").visible_camera = False
    pencere()


def kamera(en, boy):
    s = bpy.context.scene
    c = bpy.data.cameras.new("kamera")
    c.lens, c.clip_end, c.clip_start = 50, 100, 0.05
    o = bpy.data.objects.new("kamera", c)
    s.collection.objects.link(o)
    o.location = (0.27, -2.15, 1.30)
    c.shift_y = -0.105  # dikeyler dik kalsın
    o.rotation_euler = (math.radians(90), 0, 0)
    c.dof.use_dof = True
    c.dof.focus_distance = (Vector((0.17, 0.3, 0.9)) - o.location).length
    c.dof.aperture_fstop, c.dof.aperture_blades = 2.0, 9
    s.camera = o
    s.render.resolution_x, s.render.resolution_y, s.render.resolution_percentage = en, boy, 100


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--cikti", required=True)
    ap.add_argument("--en", type=int, default=1600)
    ap.add_argument("--ornek", type=int, default=64)
    ap.add_argument("--oran", type=float, default=0.453)
    a = ap.parse_args()
    kur()
    kamera(a.en, round(a.en * a.oran))
    k.ciz(a.cikti, a.ornek, sicrama=10, film=True)
