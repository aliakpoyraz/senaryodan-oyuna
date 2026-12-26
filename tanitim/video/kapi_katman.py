"""Videodaki kapı sahnesinin ışık katmanları ve kapının açılışı (doğrusal EXR).

    python kapi_katman.py katman <klasör> [--en 2560 --ornek 40]   # ışık kaynağı başına bir kare
    python kapi_katman.py ac <klasör> [--en 1280 --ornek 12]       # kardeş kapıyı açar

Işık toplanabilir olduğu için her kaynak bir kez, yüksek kalitede çizilir; kısılıp açılmasını kapi_kare.py yapar.
Var olan kare atlanır, yarıda kesilirse aynı komut kaldığı yerden sürer.
"""
import argparse
import math
import sys
from pathlib import Path

import bpy

BU = Path(__file__).resolve().parent
sys.path.insert(0, str(BU.parent / "sahne"))
import kapi as kp  # noqa: E402
import nesneler as n  # noqa: E402
from temel import kutu  # noqa: E402

HOL = 0.85  # hol lambasının düzeyi; kapi_kare.py ile aynı
ACILIS = 48  # kare; kapi_kare.py ile aynı
CEKIC = (0, 5, 11, 18)  # yumruğun camdan uzaklığı (derece)
INIS = (0.18, 0.42, 0.7, 1.0)


def kur():
    r = kp.kur(kol="sag")
    s = bpy.context.scene
    G = 0.96
    # geniş kadrajda görünen yerler: süpürgelik, paspas, sahanlığın zemini ve yanları
    for yan in (-1, 1):
        kutu(None, yan * (G + 0.12 + 1.5), -0.03, 0, 3.0, 0.022, 0.11, r["tahta"], 0.006)
    kutu(None, 0.0, -0.52, 0, 1.15, 0.62, 0.014, n.boya("#2A2220", 0.95, kadife=0.4, tumsek=0.6, olcek=60, leke=0.4), 0.006)
    kutu(None, 0, 1.55, -0.05, 6, 2.7, 0.05, n.boya("#2B2426", 0.22, tumsek=0.05, olcek=6, leke=0.4), 0)
    for yan in (-1, 1):
        kutu(None, yan * 1.75, 1.5, 0, 0.2, 2.4, 3.2, r["duvar"], 0)
    m = bpy.data.objects.new("mentese", None)
    s.collection.objects.link(m)
    m.location = r["mentese"]
    bpy.context.view_layer.update()
    for o in r["sag"]:
        o.parent = m
        o.matrix_parent_inverse = m.matrix_world.inverted()
    r["kanat"] = m
    r["fon_guc"] = r["fon"].data.materials[0].node_tree.nodes["Principled BSDF"].inputs["Emission Strength"]
    # arkadaki ışığın geçişi yumuşasın: kapı açılınca halka halka görünmesin
    next(q for q in r["fon"].data.materials[0].node_tree.nodes if q.type == "VALTORGB").color_ramp.interpolation = "B_SPLINE"
    r["fon_yer"] = next(q for q in r["fon"].data.materials[0].node_tree.nodes if q.type == "VECT_MATH").inputs[1]
    return r


def kamera(en):
    s = bpy.context.scene
    c = bpy.data.cameras.new("kamera")
    c.lens, c.clip_end, c.clip_start = 40, 60, 0.05
    o = bpy.data.objects.new("kamera", c)
    s.collection.objects.link(o)
    o.location = (0.10, -4.35, 1.28)
    c.shift_y = -0.005
    o.rotation_euler = (math.radians(90), 0, 0)
    c.dof.use_dof, c.dof.focus_distance, c.dof.aperture_fstop = True, 4.32, 2.0
    s.camera = o
    s.render.resolution_x, s.render.resolution_y, s.render.resolution_percentage = en, round(en * 9 / 16), 100
    return o


def ciz(yol, ornek, bolge=None):
    """bolge: (x0, x1, z0, z1) metre, kapı düzleminde; yalnızca orası çizilir."""
    if yol.exists():
        return
    s = bpy.context.scene
    r = s.render
    r.engine, r.use_persistent_data = "CYCLES", True
    c = s.cycles
    c.samples, c.use_adaptive_sampling, c.adaptive_threshold = ornek, True, 0.02
    c.use_denoising, c.denoiser = True, "OPENIMAGEDENOISE"
    c.max_bounces = c.transmission_bounces = 10
    c.glossy_bounces, c.caustics_reflective, c.caustics_refractive, c.sample_clamp_indirect = 6, False, False, 6
    r.use_border = bolge is not None
    if bolge:
        w = 4.35 * 36 / s.camera.data.lens
        h = w * 9 / 16
        x0, x1, z0, z1 = bolge
        ox, oz = s.camera.location.x, s.camera.location.z + s.camera.data.shift_y * w
        r.border_min_x, r.border_max_x = (x0 - ox) / w + 0.5, (x1 - ox) / w + 0.5
        r.border_min_y, r.border_max_y = (z0 - oz) / h + 0.5, (z1 - oz) / h + 0.5
    r.image_settings.file_format, r.image_settings.color_depth = "OPEN_EXR", "16"
    gecici = yol.with_name("_" + yol.name)
    r.filepath = str(gecici)
    bpy.ops.render.render(write_still=True)
    gecici.rename(yol)
    print("KARE", yol.stem, flush=True)


CAM = (-0.88, 0.88, 0.74, 2.08)


def katman(r, klasor, ornek):
    def yak(hol=False, vuran=False, fon=False):
        for o in r["hol"]:
            o.hide_render = not hol
        r["gok"].inputs[1].default_value = 0.45 if hol else 0.0
        for o in r["vuran"]:
            o.hide_render = not vuran
            o.data.color = (1, 1, 1)
        r["fon_guc"].default_value = 3.0 if fon else 0.0  # gizlenmez: camın arkası karanlık kalsın

    yak(hol=True)
    ciz(klasor / "hol.exr", ornek)
    yak(vuran=True)
    ciz(klasor / "vuran.exr", ornek)
    yak(fon=True)

    def adam(ad, **poz):
        if (klasor / f"{ad}.exr").exists():
            return
        if r["adam"]:
            bpy.data.objects.remove(r["adam"])
        r["adam"] = kp.siluet(0.40, 0.585, **poz) if poz else None
        ciz(klasor / f"{ad}.exr", ornek, CAM)

    for a in CEKIC:
        adam(f"vur{a:02d}", vurus=a)
    for q in INIS:
        adam(f"inis{round(q * 100):03d}", inis=q)
    adam("bos")
    # polis ışığı: beyaz çizilir, rengi kapi_kare.py verir
    ram = next(q for q in r["fon"].data.materials[0].node_tree.nodes if q.type == "VALTORGB").color_ramp
    for e in ram.elements:
        g = max(e.color[:3])
        e.color = (g, g, g, 1)
    for ad, yer in (("polis_a", (-0.95, 2.6, 1.55)), ("polis_b", (1.35, 2.6, 1.35))):
        r["fon_yer"].default_value = yer
        adam(ad, inis=1.0)


def ac(r, klasor, ornek, adim):
    """Zincir çözülmüş, kapı içeri doğru açılıyor; ışık hole dökülüyor."""
    for o in r["emniyet"]:
        o.hide_render = True
    for o in r["hol"]:
        o.data.energy *= HOL
    r["gok"].inputs[1].default_value *= HOL
    if r["adam"]:
        bpy.data.objects.remove(r["adam"])
    kp.siluet(0.40, 0.75, inis=1.0)
    m = r["kanat"]
    for i in range(-1, ACILIS + 2):
        t = min(max(i / ACILIS, 0), 1)
        # önce aralanır, sonra kendi ağırlığıyla açılır
        a = 82 * (0.10 * min(t / 0.25, 1) ** 2 * (3 - 2 * min(t / 0.25, 1)) + 0.90 * (lambda u: u * u * (3 - 2 * u))(max(0, (t - 0.16) / 0.84)))
        m.rotation_euler.z = math.radians(a)
        m.keyframe_insert("rotation_euler", frame=i + 10)
    s = bpy.context.scene
    s.render.use_motion_blur, s.render.motion_blur_shutter = True, 0.5
    # camdan vuran sahte ışık, sağ kanat açıldıkça yerini gerçeğine bırakır
    for i in range(0, ACILIS + 1, adim):
        s.frame_set(i + 10)
        t = i / ACILIS
        r["vuran"][1].data.energy = 26 * max(0, 1 - 2.2 * t)
        ciz(klasor / f"ac{i:02d}.exr", ornek if i < ACILIS else ornek * 3)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("is_", choices=("katman", "ac"))
    ap.add_argument("klasor", type=Path)
    ap.add_argument("--en", type=int, default=2560)
    ap.add_argument("--ornek", type=int, default=40)
    ap.add_argument("--adim", type=int, default=1)
    a = ap.parse_args()
    a.klasor.mkdir(parents=True, exist_ok=True)
    r = kur()
    kamera(a.en)
    katman(r, a.klasor, a.ornek) if a.is_ == "katman" else ac(r, a.klasor, a.ornek, a.adim)
