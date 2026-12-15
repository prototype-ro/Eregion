"""Build, bake, export and preview the Kaalia terrace props.

blender --background --factory-startup --python scripts/build.py -- --sources <textures dir> [--props brazier,column,...]
Outputs go to ../glb, ../previews and ../build_report.json (relative to this script).
"""
import argparse
import json
import math
import os
import sys
import tempfile
import time

import bmesh
import bpy
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import kt_common as kt  # noqa: E402

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GLB = os.path.join(HERE, "glb")
PREV = os.path.join(HERE, "previews")
TRI_BUDGET = 3000
SIZE_BUDGET = 1.5 * 1024 * 1024


def mats(*specs):
    return [kt.source_material(*s[:2], **(s[2] if len(s) > 2 else {})) for s in specs]


MARBLE = ("marble", "marble", dict(tint=(0.95, 0.93, 0.9), tint_mix=0.4, size=1.0, rough_mul=0.8,
                                   rough_add=0.12, normal_strength=0.3))
DIE_MARBLE = ("marble", "marble", dict(tint=(0.95, 0.93, 0.9), tint_mix=0.5, size=0.12, rough_mul=0.6,
                                       rough_add=0.1, normal_strength=0.2))
STONE = ("stone", "stone", dict(tint=(0.72, 0.66, 0.58), tint_mix=0.35, rough_add=0.05))
GOLD = ("gold", "gold", dict(rough_mul=0.8, rough_add=0.16, normal_strength=0.3))
BRASS = ("brass", "gold", dict(tint=(0.78, 0.55, 0.28), tint_mix=0.35, rough_add=0.2, normal_strength=0.3))
WOOD = ("wood", "wood", dict(normal_strength=0.5))
COAL = ("coal", "stone", dict(tint=(0.035, 0.03, 0.028), tint_mix=0.9, rough_add=0.3))
CLOTH = ("cloth", "cloth", dict(banner=True, normal_strength=0.4))


def build(name, bms, materials, grid_index=None, grid_uv=None):
    bm = kt.merge(bms)
    kt.tile_uv(bm, grid_index, grid_uv)
    return kt.make_object(name, bm, materials)


# ------------------------------------------------------------------ props

def brazier():
    m = mats(STONE, GOLD, COAL)
    p = [(0, 0, 0), (0.12, 0, 0), (0.126, 0.006, 0), (0.126, 0.024, 0), (0.119, 0.031, 0),
         (0.096, 0.035, 0), (0.09, 0.05, 0), (0.062, 0.06, 0), (0.047, 0.075, 0), (0.04, 0.16, 0),
         (0.05, 0.171, 0), (0.07, 0.18, 0), (0.07, 0.196, 0),
         (0.06, 0.201, 1), (0.078, 0.218, 1), (0.12, 0.258, 1), (0.148, 0.305, 1), (0.158, 0.333, 1),
         (0.16, 0.35, 1), (0.146, 0.35, 1), (0.14, 0.338, 1), (0.124, 0.31, 2), (0, 0.3, 2)]
    ob = build("brazier", [kt.lathe(p, 24)], m)
    objs, bake_s, backend = kt.finalize("brazier", ob)
    flame = bpy.data.objects.new("flame", None)
    flame.empty_display_type = "SPHERE"
    flame.empty_display_size = 0.05
    flame.location = (0, 0, 0.31)
    bpy.context.scene.collection.objects.link(flame)
    flame.parent = objs[0]
    return objs, bake_s, backend


COLUMN_BASE = [(0, 0.08, 0), (0.19, 0.08, 0), (0.196, 0.09, 0), (0.19, 0.11, 0), (0.172, 0.118, 0),
               (0.176, 0.134, 0), (0.166, 0.15, 0), (0.152, 0.16, 0)]


def column():
    m = mats(MARBLE, GOLD)
    plinth = kt.box((0.42, 0.42, 0.08), (0, 0, 0.04), 0, bevel=0.008)
    p = COLUMN_BASE + [(0.152, 0.4, 0), (0.148, 0.7, 0), (0.14, 0.975, 0),
                       (0.15, 0.98, 1), (0.154, 0.99, 1), (0.154, 1.012, 1), (0.146, 1.02, 0),
                       (0.144, 1.03, 0), (0.17, 1.058, 0), (0.198, 1.085, 0), (0.206, 1.092, 1),
                       (0.21, 1.1, 1), (0.21, 1.118, 1), (0, 1.118, 1)]
    abacus = kt.box((0.44, 0.44, 0.082), (0, 0, 1.159), 0, bevel=0.008)
    ob = build("column", [plinth, kt.lathe(p, 28), abacus], m)
    return kt.finalize("column", ob)


def column_broken():
    m = mats(MARBLE, GOLD)
    plinth = kt.box((0.42, 0.42, 0.08), (0, 0, 0.04), 0, bevel=0.008)
    p = COLUMN_BASE + [(0.152, 0.4, 0), (0.15, 0.62, 0)]
    ob = build("column_broken", [plinth, kt.lathe(p, 28, jag=0.07, seed=7)], m)
    return kt.finalize("column_broken", ob)


def balustrade():
    m = mats(MARBLE)
    parts = [kt.box((1.0, 0.18, 0.12), (0, 0, 0.06), 0, bevel=0.012, axis_only="X"),
             kt.box((1.0, 0.15, 0.06), (0, 0, 0.87), 0, bevel=0.008, axis_only="X"),
             kt.box((1.0, 0.19, 0.05), (0, 0, 0.925), 0, bevel=0.012, axis_only="X")]
    p = [(0, 0.12, 0), (0.05, 0.12, 0), (0.05, 0.148, 0), (0.036, 0.168, 0), (0.042, 0.2, 0),
         (0.06, 0.29, 0), (0.063, 0.35, 0), (0.052, 0.43, 0), (0.032, 0.55, 0), (0.029, 0.63, 0),
         (0.036, 0.69, 0), (0.046, 0.73, 0), (0.046, 0.78, 0), (0.052, 0.795, 0), (0.052, 0.84, 0), (0, 0.84, 0)]
    for x in (-0.4, -0.2, 0.0, 0.2, 0.4):
        parts.append(kt.lathe(p, 12, matrix=Matrix.Translation((x, 0, 0))))
    ob = build("balustrade", parts, m)
    return kt.finalize("balustrade", ob)


def banner():
    m = mats(WOOD, GOLD, STONE, CLOTH)
    foot = kt.lathe([(0, 0, 2), (0.14, 0, 2), (0.142, 0.03, 2), (0.11, 0.05, 2), (0.06, 0.075, 2),
                     (0.05, 0.1, 2), (0, 0.1, 2)], 16)
    pole = kt.lathe([(0, 0.095, 0), (0.024, 0.095, 0), (0.022, 1.86, 0), (0.026, 1.865, 1),
                     (0.026, 1.935, 1), (0.022, 1.94, 0), (0.021, 2.0, 1), (0.032, 2.0, 1),
                     (0.036, 2.02, 1), (0.02, 2.045, 1), (0.04, 2.085, 1), (0.044, 2.105, 1),
                     (0.02, 2.145, 1), (0, 2.175, 1)], 12)
    rot = Matrix.Translation((0, -0.03, 1.9)) @ Matrix.Rotation(math.radians(90), 4, "Y")
    bar = kt.lathe([(0, -0.37, 1), (0.02, -0.37, 1), (0.024, -0.35, 1), (0.013, -0.33, 0),
                    (0.013, 0.33, 1), (0.024, 0.35, 1), (0.02, 0.37, 1), (0, 0.37, 1)], 10, matrix=rot)
    nx, nz, w, h, top, notch = 10, 16, 0.6, 1.0, 1.885, 0.16
    cloth = bmesh.new()
    keyed = {}
    grid = []
    for j in range(nz + 1):
        row = []
        for i in range(nx + 1):
            u, v = i / nx, j / nz
            x = -w / 2 + u * w
            z = top - h + v * h
            if j == 0:
                z += notch * (1 - abs(2 * u - 1))
            keyed[(round(x, 5), round(z, 5))] = (u, v)
            row.append(cloth.verts.new((x, -0.034, z)))
        grid.append(row)
    for j in range(nz):
        for i in range(nx):
            f = cloth.faces.new((grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]))
            f.material_index = 3
    ob = build("banner", [foot, pole, bar, cloth], m,
               grid_index=3, grid_uv=lambda v: keyed[(round(v.co.x, 5), round(v.co.z, 5))])
    return kt.finalize("banner", ob, cloth_index=3)


def _numeral(text, size):
    cu = bpy.data.curves.new("num", "FONT")
    cu.body = text
    cu.size = size
    cu.align_x = "CENTER"
    cu.align_y = "CENTER"
    cu.resolution_u = 2
    ob = bpy.data.objects.new("num", cu)
    bpy.context.scene.collection.objects.link(ob)
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    bm = bmesh.new()
    bm.from_mesh(me)
    bpy.data.objects.remove(ob)
    bpy.data.curves.remove(cu)
    bpy.data.meshes.remove(me)
    return bm


def _spin_down_order(faces):
    """Order the 20 faces so consecutive numbers sit on adjacent faces (spin-down layout)."""
    adj = {f.index: [g.index for e in f.edges for g in e.link_faces if g is not f] for f in faces}
    path, used = [0], {0}

    def dfs():
        if len(path) == len(faces):
            return True
        for nb in adj[path[-1]]:
            if nb not in used:
                path.append(nb)
                used.add(nb)
                if dfs():
                    return True
                path.pop()
                used.discard(nb)
        return False

    dfs()
    return path


def life_d20():
    m = mats(DIE_MARBLE, GOLD)
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=1, radius=0.0165)
    bm.normal_update()
    bm.faces.ensure_lookup_table()
    q = bm.faces[0].normal.rotation_difference(Vector((0, 0, -1)))
    bmesh.ops.rotate(bm, verts=bm.verts, cent=(0, 0, 0), matrix=q.to_matrix())
    bm.normal_update()
    bm.faces.ensure_lookup_table()
    order = _spin_down_order(bm.faces)
    plates = []
    for number, fi in enumerate(order, start=1):
        f = bm.faces[fi]
        c = f.calc_center_median()
        n = f.normal.normalized()
        up = (f.verts[0].co - c).normalized()
        x = up.cross(n).normalized()
        rot = Matrix((x, up, n)).transposed().to_4x4()
        text = f"{number}." if number in (6, 9) else str(number)
        nb = _numeral(text, 0.0072)
        bmesh.ops.transform(nb, matrix=Matrix.Translation(c + n * 0.00025) @ rot, verts=nb.verts)
        for nf in nb.faces:
            nf.material_index = 1
        plates.append(nb)
    bmesh.ops.bevel(bm, geom=bm.edges[:], offset=0.0014, segments=2, profile=0.5, affect="EDGES")
    die = kt.merge([bm] + plates)
    zmin = min(v.co.z for v in die.verts)
    bmesh.ops.translate(die, vec=(0, 0, -zmin), verts=die.verts)
    ob = build("life_d20", [die], m)
    return kt.finalize("life_d20", ob)


def life_dial():
    m = mats(BRASS, WOOD)
    base = kt.lathe([(0, 0, 0), (0.045, 0, 0), (0.046, 0.004, 0), (0.046, 0.009, 0), (0.043, 0.012, 0),
                     (0.037, 0.012, 0), (0.035, 0.009, 1), (0.012, 0.009, 1), (0.011, 0.012, 0),
                     (0.009, 0.019, 0), (0.006, 0.022, 0), (0, 0.022, 0)], 32)
    pointer = kt.box((0.006, 0.014, 0.004), (0, -0.04, 0.0135), 0, bevel=0.0012)
    ob = build("life_dial", [base, pointer], m)
    return kt.finalize("life_dial", ob)


def deck_box():
    m = mats(WOOD, GOLD)
    parts = [kt.box((0.068, 0.068, 0.068), (0, 0, 0.034), 0, bevel=0.003),
             kt.box((0.071, 0.071, 0.034), (0, 0, 0.083), 0, bevel=0.004),
             kt.box((0.0725, 0.0725, 0.006), (0, 0, 0.068), 1, bevel=0.0012),
             kt.box((0.016, 0.006, 0.022), (0, -0.036, 0.068), 1, bevel=0.0015)]
    ob = build("deck_box", parts, m)
    return kt.finalize("deck_box", ob)


PROPS = dict(brazier=brazier, column=column, column_broken=column_broken, balustrade=balustrade,
             banner=banner, life_d20=life_d20, life_dial=life_dial, deck_box=deck_box)


# ------------------------------------------------------------------ group shot

LAYOUT = {
    "deck_box": (-0.42, 0.06, 0), "life_d20": (0.4, 0.12, 0), "life_dial": (0.42, -0.06, 0),
    "brazier": (0.85, 0.55, 0), "column": (-1.3, 1.3, 0), "column_broken": (1.25, 1.3, 0),
    "banner": (-0.7, 0.75, 0), "balustrade": [(-0.5, 1.75, 0), (0.5, 1.75, 0)],
}


def rect(name, w, d, z, color):
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=0.5)
    bmesh.ops.scale(bm, vec=(w, d, 1), verts=bm.verts)
    bmesh.ops.translate(bm, vec=(0, 0, z), verts=bm.verts)
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    mat.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = color
    mat.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.6
    return kt.make_object(name, bm, [mat])


def group_shot(path):
    sc = kt.reset()
    for name, where in LAYOUT.items():
        for loc in (where if isinstance(where, list) else [where]):
            objs = kt.import_glb(os.path.join(GLB, f"{name}.glb"))
            for o in objs:
                if o.parent is None:
                    o.location = Vector(loc) + o.location
    rect("playmat", 0.61, 0.356, 0.0008, (0.06, 0.07, 0.12, 1))
    card = rect("card", 0.063, 0.088, 0.0016, (0.86, 0.82, 0.72, 1))
    card.location = (0.12, -0.02, 0)
    kt.light_scene(sc, 30)
    kt.camera(sc, Vector((0, 0.8, 0.75)), 4.6, 8, 20, lens=32)
    return kt.render(sc, path, 1600, 900)


# ------------------------------------------------------------------ main

def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    ap = argparse.ArgumentParser()
    ap.add_argument("--sources", required=True)
    ap.add_argument("--props", default="all")
    ap.add_argument("--no-group", action="store_true")
    a = ap.parse_args(argv)
    kt.SOURCES = a.sources
    kt.TMP = tempfile.mkdtemp(prefix="kt_bake_")
    os.makedirs(GLB, exist_ok=True)
    os.makedirs(PREV, exist_ok=True)
    names = list(PROPS) if a.props == "all" else a.props.split(",")
    report_path = os.path.join(HERE, "build_report.json")
    report = json.load(open(report_path)) if os.path.exists(report_path) else {}
    for name in names:
        t0 = time.time()
        kt.reset()
        objs, bake_s, backend = PROPS[name]()
        tris_src = kt.tri_count(objs)
        path = os.path.join(GLB, f"{name}.glb")
        quality, export_s = 88, 0.0
        while True:
            export_s += kt.export_glb(objs, path, quality)
            if os.path.getsize(path) <= SIZE_BUDGET or quality <= 60:
                break
            quality -= 10
        render_s, tris = kt.preview(path, os.path.join(PREV, f"{name}.png"))
        report[name] = dict(triangles=tris, triangles_before_export=tris_src, glb_bytes=os.path.getsize(path),
                            jpeg_quality=quality, bake_seconds=round(bake_s, 1), export_seconds=round(export_s, 1),
                            preview_seconds=round(render_s, 1), total_seconds=round(time.time() - t0, 1),
                            bake_device=backend, within_tri_budget=tris <= TRI_BUDGET,
                            within_size_budget=os.path.getsize(path) <= SIZE_BUDGET)
        print("PROP", name, json.dumps(report[name]))
        with open(report_path, "w") as f:
            json.dump(report, f, indent=2)
    if not a.no_group and all(os.path.exists(os.path.join(GLB, f"{n}.glb")) for n in PROPS):
        s = group_shot(os.path.join(PREV, "group.png"))
        print("GROUP", round(s, 1))
    report["_blender"] = bpy.app.version_string
    with open(report_path, "w") as f:
        json.dump(report, f, indent=2)


main()
