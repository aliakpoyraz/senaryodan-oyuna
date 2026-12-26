"""Videonun cam paneller ve kristal kol çekimleri.

    python anim.py <klasör> [--en 1920 --ornek 9 --adim 1] [--kareler 288-396] [--yalniz-izdusum]

Kare adı = videodaki kare numarası; var olan kare atlanır, yarıda kesilirse aynı komut kaldığı yerden sürer.
2B katmanın (yazılar, ışık vuruşları) oturacağı izdüşümleri <klasör>/izdusum.js dosyasına yazar.
"""
import argparse
import json
import math
import sys
from pathlib import Path

import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector

BU = Path(__file__).resolve().parent
sys.path.insert(0, str(BU.parent / "sahne"))
ZAMAN = json.loads((BU / "zaman.json").read_text())
FPS, C = ZAMAN["fps"], ZAMAN["cekim"]


def yumusa(t):
    t = min(max(t, 0.0), 1.0)
    return t * t * t * (t * (6 * t - 15) + 10)


def ara(a, b, t):
    return Vector(a).lerp(Vector(b), t)


def oran(n, ad):
    a, b = C[ad]
    return (n - a) / (b - a)


# ---------------------------------------------------------------- cam paneller ve kol

LENS = 50.0
PANEL_YUK = 5.28 * 1137 / 1584  # üçüncü paneldeki görselin yüksekliği ve ortası
PANEL_ORTA = -8.45 + 6.0 - 0.36 - PANEL_YUK / 2
K = dict(  # (kamera yeri, baktığı nokta)
    panel1=((-11.6, -16.6, -4.0), (-9.05, 0.0, -4.95)),
    kol_a=((-2.5, -29.0, 6.6), (3.9, -1.0, 4.1)),
    kol_b=((7.5, -28.5, 3.4), (4.3, -1.0, 4.1)),
    panel3=((9.27, -(PANEL_YUK * 16 / 9 / 0.72) - 0.036, PANEL_ORTA), (9.27, 0.0, PANEL_ORTA)),  # görsel kareyi tam doldurur
    son=((0.0, -52.4, 0.12), (0.0, 0.0, 0.12)),
)


def ana_kamera(n):
    if n < C["kablo"][0]:
        return K["panel1"]
    if n < C["kol"][0]:
        t = yumusa(oran(n, "kablo"))
        p, h = ara(K["panel1"][0], K["kol_a"][0], t), ara(K["panel1"][1], K["kol_a"][1], t)
        p.y -= 7 * math.sin(math.pi * t)  # ışığı geriden izle
        return p, h
    if n < C["gir"][0]:
        t = oran(n, "kol")
        return ara(K["kol_a"][0], K["kol_b"][0], 0.5 - 0.5 * math.cos(math.pi * t)), ara(K["kol_a"][1], K["kol_b"][1], t)
    if n < C["gir"][1]:
        t = yumusa(oran(n, "gir"))
        p = ara(K["kol_b"][0], K["panel3"][0], t)
        p.y -= 5 * math.sin(math.pi * t) * (1 - t)
        return p, ara(K["kol_b"][1], K["panel3"][1], min(1, t * 1.12) if t < 1 else 1)
    if n < C["slogan"][0]:
        t = yumusa(oran(n, "geri"))
        return ara(K["panel3"][0], K["son"][0], t), ara(K["panel3"][1], K["son"][1], t)
    return K["son"]


def ana(klasor, en, ornek, adim, yalniz_izdusum, secilen=None):
    import kristal as k

    r = k.kur([str(k.d.KOK / f"afis/panel-{i}.png") for i in (1, 2, 3)])
    s = bpy.context.scene
    for o in r["seritler"]:
        o.scale.x = 1.5  # geniş kadrajda uçları görünmesin
    c = bpy.data.cameras.new("kamera")
    c.lens, c.clip_end, c.clip_start = LENS, 500, 0.5
    kam = bpy.data.objects.new("kamera", c)
    s.collection.objects.link(kam)
    s.camera = kam
    s.render.resolution_x, s.render.resolution_y, s.render.resolution_percentage = en, round(en * 9 / 16), 100
    ilk_h = [tuple(o.rotation_euler) for o in r["halkalar"]]
    ilk_k = tuple(r["kol"].rotation_euler)
    for e in r["yorungeler"]:
        a = tuple(e.rotation_euler)
        e.rotation_mode = "ZXY"  # önce kendi düzleminde dön, sonra eğil
        e.rotation_euler = a
    tel = r["ag"]["tel"].node_tree.nodes["Principled BSDF"].inputs["Emission Strength"]
    dugum = r["ag"]["dugum"].node_tree.nodes["Principled BSDF"].inputs["Emission Strength"]

    def ayarla(n):
        t = n / FPS
        yer, hedef = ana_kamera(n)
        kam.location = yer
        kam.rotation_euler = (Vector(hedef) - Vector(yer)).to_track_quat("-Z", "Y").to_euler()
        for o, a, hiz in zip(r["halkalar"], ilk_h, (0.30, -0.24, 0.20)):
            o.rotation_euler = (a[0] + 0.10 * math.sin(t * 0.7 + hiz * 9), a[1], a[2] + hiz * t)
        for e, hiz in zip(r["yorungeler"], (0.75, -0.6)):
            e.rotation_euler.z = hiz * t
        r["kol"].rotation_euler = (ilk_k[0] + 0.05 * math.sin(t * 0.9), ilk_k[1] + 0.045 * math.sin(t * 0.7 + 1), ilk_k[2] + 0.10 * math.sin(t * 0.55))
        r["kol"].location.z = k.KOL.z + 0.14 * math.sin(t * 1.1)
        uyan = yumusa((n - (C["kol"][0] - 8)) / 14)  # ışık kola varınca ağ uyanır
        vurus = 0.5 + 0.5 * math.sin(t * 5.2)
        tel.default_value = 0.5 + uyan * (4.2 + 1.8 * vurus)
        dugum.default_value = 1.1 + uyan * (7 + 4 * vurus)
        bpy.context.view_layer.update()

    a, b, alt = k.PANEL["en"], k.PANEL["boy"], k.PANEL["alt"]
    koseler = [[(x + sx * (a - 0.72) / 2, -0.036, alt + z) for sx, z in ((-1, b - 0.36), (1, b - 0.36), (1, 0.36), (-1, 0.36))] for x in k.PANEL["x"]]
    etiket_i = (3, 8, 14, 21, 27, 33, 40, 46, 52, 58)

    def izd(p):
        v = world_to_camera_view(s, kam, Vector(p))
        return [round(v.x, 5), round(1 - v.y, 5), round(v.z, 2)]

    kareler = [n for q in ("kablo", "kol", "gir", "geri", "slogan") for n in range(*C[q])]
    kareler = [C["yaz"][0]] + kareler
    iz = {}
    for n in kareler:
        ayarla(n)
        m = r["kol"].matrix_world
        nk = r["ag"]["nokta"]
        iz[n] = dict(
            panel=[[izd(p) for p in q] for q in koseler],
            kablo=[[izd(p) for p in q[::4]] for q in r["kablolar"]],
            dugum=[izd(m @ nk[i % len(nk)]) for i in etiket_i],
            kol=izd(m @ Vector((0, 0, 0.1))),
        )
    klasor.mkdir(parents=True, exist_ok=True)
    (klasor / "izdusum.js").write_text("window.IZ=" + json.dumps(iz, separators=(",", ":")))
    if yalniz_izdusum:
        return
    for n in kareler:
        if secilen and n not in secilen:
            continue
        if n % adim and n not in (C["yaz"][0], C["slogan"][0]):
            continue
        slogan = n > C["slogan"][0]
        yol = klasor / f"{n:04d}.jpg"
        if yol.exists():
            continue
        ayarla(n)
        s.render.use_border = slogan  # son kadrajda yalnızca kolun çevresi değişir
        s.render.use_crop_to_border = False
        s.render.border_min_x, s.render.border_max_x, s.render.border_min_y, s.render.border_max_y = 0.50, 0.93, 0.36, 1.0
        ciz(yol, ornek, 8)


def ciz(yol, ornek, sicrama):
    s = bpy.context.scene
    s.render.use_persistent_data = True
    s.render.image_settings.file_format = "JPEG"
    s.render.image_settings.quality = 97
    _ciz_ayar(s, ornek, sicrama)
    s.view_settings.view_transform, s.view_settings.exposure = "Standard", 0.27  # fon beyaza çıksın (afişteki parlama.py kazancı)
    gecici = yol.with_name("_" + yol.name)
    s.render.filepath = str(gecici)
    bpy.ops.render.render(write_still=True)
    gecici.rename(yol)
    print("KARE", yol.stem, flush=True)


def _ciz_ayar(s, ornek, sicrama):
    s.render.engine = "CYCLES"
    c = s.cycles
    c.samples, c.use_adaptive_sampling, c.adaptive_threshold = ornek, True, 0.04
    c.use_denoising, c.denoiser = True, "OPENIMAGEDENOISE"
    c.max_bounces, c.transmission_bounces, c.glossy_bounces, c.transparent_max_bounces = sicrama, sicrama, 5, 12
    c.caustics_reflective = c.caustics_refractive = False
    c.sample_clamp_indirect = 6


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("klasor", type=Path)
    ap.add_argument("--en", type=int, default=1280)
    ap.add_argument("--ornek", type=int, default=9)
    ap.add_argument("--adim", type=int, default=1)
    ap.add_argument("--yalniz-izdusum", action="store_true")
    ap.add_argument("--kareler", default="")
    a = ap.parse_args()
    secilen = {n for q in a.kareler.split(",") for n in (range(*map(int, q.split("-"))) if "-" in q else [int(q)])} if a.kareler else None
    ana(a.klasor, a.en, a.ornek, a.adim, a.yalniz_izdusum, secilen)
