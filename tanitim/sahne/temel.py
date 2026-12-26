"""Sahnelerin ortak yardımcıları: renk, malzeme, kutu, silindir, küre, yazı, lamba."""
import math
from pathlib import Path

import bpy  # bmesh'ten önce: bpy modülü onu yola ekler
import bmesh
from mathutils import Matrix, Vector

KOK = Path(__file__).resolve().parent.parent

# ---------------------------------------------------------------- renkler

def srgb(h):
    h = h.lstrip("#")
    c = [int(h[i : i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c) + (1,)


RENK = dict(
    zemin="#1E2743", taban="#2B3870", taban2="#1F2A58", krem="#F2E7D5", krem2="#D9CBB4", kirmizi="#F0101A", bordo="#A00A16", tugla="#8E3B2E",
    yol="#3A4266", seritler="#E9E2D2", duvar="#5A74B8", duvar2="#4A62A3", ahsap="#C98A55", ahsap2="#8A5A3A", yesil="#3A7F78",
    yesil2="#2C5F66", siyah="#1A1D2B", gri="#9AA3BD", ten="#F0B893", sac="#3A2420", mavi="#3F6BD8", beyaz="#FBF7EF", bina="#E9DAC3",
    metal="#C4CBDD", sari="#FFC65C",
)
_mat = {}


def mat(ad, puruz=0.62, isik=0.0, cam=False, kat=0.0):
    k = (ad, puruz, isik, cam, kat)
    if k in _mat:
        return _mat[k]
    m = bpy.data.materials.new(f"{ad}-{isik}")
    b = m.node_tree.nodes["Principled BSDF"]
    renk = srgb(RENK.get(ad, ad))
    b.inputs["Base Color"].default_value = renk
    b.inputs["Roughness"].default_value = puruz
    b.inputs["Coat Weight"].default_value = kat
    if isik:
        b.inputs["Emission Color"].default_value = renk
        b.inputs["Emission Strength"].default_value = isik
    if cam:
        b.inputs["Transmission Weight"].default_value = 0.9
        b.inputs["Roughness"].default_value = 0.05
        b.inputs["IOR"].default_value = 1.05
    _mat[k] = m
    return m


# ---------------------------------------------------------------- ilkel şekiller

def _nesne(ad, bm, m, ust, konum, donus=(0, 0, 0), pah=0.0, dilim=3, puruzsuz=True):
    me = bpy.data.meshes.new(ad)
    bm.to_mesh(me)
    bm.free()
    if puruzsuz:
        for p in me.polygons:
            p.use_smooth = True
    me.materials.append(m)
    o = bpy.data.objects.new(ad, me)
    bpy.context.scene.collection.objects.link(o)
    o.parent = ust
    o.location = konum
    o.rotation_euler = [math.radians(a) for a in donus]
    if pah:
        md = o.modifiers.new("pah", "BEVEL")
        md.width = pah
        md.segments = dilim
        md.limit_method = "ANGLE"
        md.angle_limit = math.radians(40)
        md.harden_normals = True
    return o


def kutu(ust, x, y, z, a, b, c, m, pah=0.04, donus=(0, 0, 0), dilim=3):
    """Tabanının ortası (x, y, z) olan a×b×c kutu."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    bmesh.ops.transform(bm, matrix=Matrix.Translation((0, 0, c / 2)) @ Matrix.Diagonal((a, b, c, 1)), verts=bm.verts)
    return _nesne("kutu", bm, m, ust, (x, y, z), donus, min(pah, a / 2.01, b / 2.01, c / 2.01), dilim)


def silindir(ust, x, y, z, r, h, m, r2=None, pah=0.02, donus=(0, 0, 0), n=40):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=n, radius1=r, radius2=r if r2 is None else r2, depth=h)
    bmesh.ops.translate(bm, verts=bm.verts, vec=(0, 0, h / 2))
    return _nesne("silindir", bm, m, ust, (x, y, z), donus, pah or 0.004)


def kure(ust, x, y, z, r, m, olcek=(1, 1, 1), donus=(0, 0, 0)):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=40, v_segments=24, radius=r)
    bmesh.ops.transform(bm, matrix=Matrix.Diagonal((*olcek, 1)), verts=bm.verts)
    return _nesne("kure", bm, m, ust, (x, y, z), donus)


def yazi(ust, x, y, z, metin, boy, m, donus):
    c = bpy.data.curves.new("yazi", "FONT")
    c.body, c.size, c.extrude, c.align_x, c.align_y = metin, boy, 0.008, "CENTER", "CENTER"
    c.font = bpy.data.fonts.load(str(KOK / "yazi/Montserrat-900.ttf"), check_existing=True)
    c.materials.append(m)
    o = bpy.data.objects.new("yazi", c)
    bpy.context.scene.collection.objects.link(o)
    o.parent, o.location = ust, (x, y, z)
    o.rotation_euler = [math.radians(a) for a in donus]
    return o


def bos(ad, konum, ust=None):
    e = bpy.data.objects.new(ad, None)
    bpy.context.scene.collection.objects.link(e)
    e.location = konum
    e.parent = ust
    return e


def lamba(ust, x, y, z, guc, renk="sari", r=0.15):
    l = bpy.data.lights.new("lamba", "POINT")
    l.energy = guc
    l.color = srgb(RENK.get(renk, renk))[:3]
    l.shadow_soft_size = r
    o = bpy.data.objects.new("lamba", l)
    bpy.context.scene.collection.objects.link(o)
    o.parent = ust
    o.location = (x, y, z)
    return o


def bezier(p, t):
    a, b, c, d = (Vector(q) for q in p)
    return (1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b + 3 * (1 - t) * t * t * c + t**3 * d
