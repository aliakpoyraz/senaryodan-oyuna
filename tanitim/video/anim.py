"""Videonun 3B kareleri.

    python anim.py ana <klasör> [--en 1280 --ornek 9 --adim 1]      # cam paneller ve kristal kol
    python anim.py otobus <klasör> [--en 1280 --ornek 10 --adim 1]  # duraktan kalkan otobüs

Kare adı = videodaki kare numarası; var olan kare atlanır, yarıda kesilirse aynı komut kaldığı yerden sürer.
`ana`, 2B katmanın (yazılar, ışık vuruşları) oturacağı izdüşümleri <klasör>/izdusum.json'a yazar.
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
K = dict(  # (kamera yeri, baktığı nokta)
    panel1=((-11.6, -16.6, -4.0), (-9.05, 0.0, -4.95)),
    kol_a=((-2.5, -29.0, 6.6), (3.9, -1.0, 4.1)),
    kol_b=((7.5, -28.5, 3.4), (4.3, -1.0, 4.1)),
    panel3=((9.27, -10.62, -4.593), (9.27, 0.0, -4.593)),
    son=((0.0, -50.4, 0.55), (0.0, 0.0, 0.55)),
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
    if n < C["kacis"][0]:
        t = yumusa(oran(n, "gir"))
        p = ara(K["kol_b"][0], K["panel3"][0], t)
        p.y -= 5 * math.sin(math.pi * t) * (1 - t)
        return p, ara(K["kol_b"][1], K["panel3"][1], min(1, t * 1.12) if t < 1 else 1)
    if n < C["slogan"][0]:
        t = yumusa(oran(n, "geri"))
        return ara(K["panel3"][0], K["son"][0], t), ara(K["panel3"][1], K["son"][1], t)
    return K["son"]


def ana(klasor, en, ornek, adim, yalniz_izdusum):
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
    (klasor / "izdusum.json").write_text(json.dumps(iz, separators=(",", ":")))
    if yalniz_izdusum:
        return
    for n in kareler:
        if n % adim and n not in (C["yaz"][0], C["slogan"][0]):
            continue
        slogan = n > C["slogan"][0]
        if slogan and (n - C["slogan"][0]) % 2:  # duran kadrajda saniyede 12 kare yeter, arası tamamlanır
            continue
        yol = klasor / f"{n:04d}.jpg"
        if yol.exists():
            continue
        ayarla(n)
        s.render.use_border = slogan  # son kadrajda yalnızca kolun çevresi değişir
        s.render.use_crop_to_border = False
        s.render.border_min_x, s.render.border_max_x, s.render.border_min_y, s.render.border_max_y = 0.50, 0.93, 0.40, 1.0
        ciz(yol, ornek, 8, False)


# ---------------------------------------------------------------- otobüs

def otobus(klasor, en, ornek, adim):
    import otobus as k

    k.yagmur = lambda kam: None  # yağmur videoda ayrı katman, akar
    k.kur(en, round(en * 9 / 16))
    s = bpy.context.scene
    for o in bpy.data.objects:
        if o.type == "MESH" and o.data.materials and o.data.materials[0] and o.data.materials[0].name.split(".")[0] in ("pus", "sprey"):
            o.hide_render = True  # hacim yerine derinlik pusu: kare başına yarı süre
    pus(s)
    arac = bpy.data.objects["otobus"]
    kam = s.camera
    bas = arac.location.copy()
    yon = Vector((-math.sin(arac.rotation_euler.z), math.cos(arac.rotation_euler.z), 0))
    duz = arac.rotation_euler.z

    def guc(ad):
        return [m.node_tree.nodes["Principled BSDF"].inputs["Emission Strength"] for m in bpy.data.materials if m.name.startswith(ad)]

    fren, sol = guc("#FF0006"), guc("#FF5A00-0.28")
    sag = guc("#FF5A00-9.6")
    ilk = [f.default_value for f in fren]
    fren_l = [o for o in bpy.data.objects if o.type == "LIGHT" and o.parent == arac and abs(o.data.color[0] - 1) < 0.01 and o.data.color[1] < 0.01]
    ilk_l = [o.data.energy for o in fren_l]
    # su yüzeyi: gürültünün 4. boyutu zamanla akar
    dalga = None
    for m in bpy.data.materials:
        if m.name.startswith("asfalt"):
            for q in m.node_tree.nodes:
                if q.type == "TEX_NOISE" and abs(q.inputs["Scale"].default_value - 9.0) < 0.01:
                    q.noise_dimensions = "4D"
                    dalga = q.inputs["W"]
    s.cycles.volume_bounces = 0

    def ayarla(n):
        t = n / FPS
        dalga.default_value = t * 1.6
        kos = n >= C["kos"][0]
        if not kos:
            u = max(0.0, (n - C["kacis"][0]) / FPS - 0.35)
            yol = 0.42 * u * u
            arac.location = bas + yon * yol
            arac.rotation_euler.z = duz * (1 - 0.8 * yumusa(yol / 9))
            el = 0.012  # elde tutulan kamera
            kam.location = (2.45 + el * math.sin(t * 1.7), -2.6 + 0.10 * u, 1.5 + el * math.sin(t * 2.3 + 1))
            hedef = Vector((1.42, 7.4, 0.86)).lerp(Vector((1.0, 16.0, 0.6)), yumusa(u / 5))
            donme = 0.004 * math.sin(t * 1.3)
            basinc = 1.0 if u <= 0 else 0.55
        else:
            u = (n - C["kos"][0]) / FPS
            T = (C["kos"][1] - C["kos"][0]) / FPS
            # otobüs frene basar, koşan yetişir
            fr = 0.75
            v0, dur = 5.0, 2.35
            yol = v0 * u if u < fr else v0 * fr + v0 * ((min(u, dur) - fr) - (min(u, dur) - fr) ** 2 / (2 * (dur - fr)))
            arac.location = (-0.35, 15.6 + yol, 0)
            arac.rotation_euler.z = math.radians(1.2)
            h = 1 - 0.55 * yumusa((u - 1.9) / 1.1)
            ko = 5.3 * u - (0.9 * max(0, u - 1.9) ** 2 * 1.5)
            adimlar = 2 * math.pi * 1.45 * u
            kam.location = (2.45 - 1.35 * yumusa(ko / 9) + 0.035 * h * math.sin(adimlar), 1.2 + ko, 1.5 + 0.055 * h * abs(math.sin(adimlar)))
            hedef = Vector((0.15, arac.location.y, 1.25))
            donme = 0.016 * h * math.sin(adimlar + 0.6)
            basinc = 0.6 + 2.6 * yumusa((u - fr) / 0.12)
        kam.rotation_euler = (hedef - kam.location).to_track_quat("-Z", "Y").to_euler()
        kam.rotation_euler.rotate_axis("Z", donme)
        bpy.context.view_layer.update()
        arka = arac.matrix_world @ Vector((0, 0, 1.2))
        kam.data.dof.focus_distance = (arka - kam.location).length
        for f, a in zip(fren, ilk):
            f.default_value = a * basinc
        for o, a in zip(fren_l, ilk_l):
            o.data.energy = a * basinc
        for f in sol:  # duraktan çıkarken sol sinyal
            f.default_value = 11.0 if (not kos and (t * 1.6) % 1 < 0.55) else 0.25
        for f in sag:
            f.default_value = 0.25
        bpy.context.view_layer.update()

    klasor.mkdir(parents=True, exist_ok=True)
    for n in range(C["kacis"][0], C["kos"][1]):
        kos = n >= C["kos"][0]
        if n % adim or (not kos and n % 2):  # kaçış 12 kare/sn, arası tamamlanır; koşu tam hız
            continue
        yol = klasor / f"{n:04d}.jpg"
        if yol.exists():
            continue
        ayarla(n)
        ciz(yol, ornek, 5, True)


def pus(s):
    """Derinliğe göre yağmur pusu (birleştiricide, ton eşlemesinden önce)."""
    s.view_layers[0].use_pass_mist = True
    s.world.mist_settings.start, s.world.mist_settings.depth, s.world.mist_settings.falloff = 3, 95, "LINEAR"
    t = bpy.data.node_groups.new("pus", "CompositorNodeTree")
    t.interface.new_socket("Image", in_out="OUTPUT", socket_type="NodeSocketColor")
    kat, us, kar, cik = t.nodes.new("CompositorNodeRLayers"), t.nodes.new("ShaderNodeMath"), t.nodes.new("ShaderNodeMix"), t.nodes.new("NodeGroupOutput")
    us.operation = "POWER"
    us.inputs[1].default_value = 0.62
    carp = t.nodes.new("ShaderNodeMath")
    carp.operation = "MULTIPLY"
    carp.inputs[1].default_value = 0.93
    kar.data_type = "RGBA"
    kar.inputs[7].default_value = (0.030, 0.026, 0.034, 1)
    t.links.new(kat.outputs["Mist"], us.inputs[0])
    t.links.new(us.outputs[0], carp.inputs[0])
    t.links.new(carp.outputs[0], kar.inputs[0])
    t.links.new(kat.outputs["Image"], kar.inputs[6])
    t.links.new(kar.outputs[2], cik.inputs[0])
    s.compositing_node_group = t
    s.render.use_compositing = True


def ciz(yol, ornek, sicrama, film):
    s = bpy.context.scene
    s.render.use_persistent_data = True
    s.render.image_settings.file_format = "JPEG"
    s.render.image_settings.quality = 97
    _ciz_ayar(s, ornek, sicrama)
    if not film:
        s.view_settings.view_transform, s.view_settings.exposure = "Standard", 0.27  # fon beyaza çıksın (afişteki parlama.py kazancı)
    else:
        s.view_settings.view_transform, s.view_settings.look, s.view_settings.exposure = "AgX", "AgX - Medium High Contrast", 0.6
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
    ap.add_argument("sahne", choices=("ana", "otobus"))
    ap.add_argument("klasor", type=Path)
    ap.add_argument("--en", type=int, default=1280)
    ap.add_argument("--ornek", type=int, default=9)
    ap.add_argument("--adim", type=int, default=1)
    ap.add_argument("--yalniz-izdusum", action="store_true")
    a = ap.parse_args()
    if a.sahne == "ana":
        ana(a.klasor, a.en, a.ornek, a.adim, a.yalniz_izdusum)
    else:
        otobus(a.klasor, a.en, a.ornek, a.adim)
