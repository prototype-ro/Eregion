"""Shared helpers for the Kaalia terrace props: geometry, materials, baking, export, previews."""
import math
import os
import time

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

SOURCES = None
TMP = None

TEXSETS = {
    "marble": dict(folder="Marble012", col="_color", nrm="normalgl", rough="roughness", metal=None, size=0.6),
    "stone": dict(folder="sandstone_cracks", col="_diff_", nrm="nor_gl", rough="_rough_", metal=None, size=1.0),
    "gold": dict(folder="Metal048A", col="_color", nrm="normalgl", rough="roughness", metal="metalness", size=0.3),
    "wood": dict(folder="dark_wood", col="_diff_", nrm="nor_gl", rough="_rough_", metal=None, size=0.8),
    "cloth": dict(folder="velour_velvet", col="_diff_", nrm="nor_gl", rough="_rough_", metal=None, size=0.4),
}


# ---------------------------------------------------------------- scene

def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.unit_settings.system = "METRIC"
    w = bpy.data.worlds.new("World")
    sc.world = w
    return sc


def gpu_setup(scene):
    scene.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    for backend in ("OPTIX", "CUDA"):
        try:
            prefs.compute_device_type = backend
            prefs.get_devices()
            if any(d.type == backend for d in prefs.devices):
                for d in prefs.devices:
                    d.use = d.type == backend
                scene.cycles.device = "GPU"
                return backend
        except Exception:
            pass
    scene.cycles.device = "CPU"
    return "CPU"


# ---------------------------------------------------------------- geometry

def lathe(profile, segs, matrix=None, jag=None, seed=1):
    """Revolve a (r, z, material_index) profile around Z. r == 0 points become poles.
    jag: amplitude in metres; roughens the last ring and closes it with a broken cap."""
    bm = bmesh.new()
    rings = []
    for r, z, _ in profile:
        if r < 1e-7:
            rings.append([bm.verts.new((0, 0, z))])
        else:
            rings.append([bm.verts.new((r * math.cos(2 * math.pi * i / segs), r * math.sin(2 * math.pi * i / segs), z))
                          for i in range(segs)])
    for k in range(len(rings) - 1):
        a, b, mi = rings[k], rings[k + 1], profile[k][2]
        for i in range(segs):
            j = (i + 1) % segs
            if len(a) == 1 and len(b) == 1:
                continue
            if len(a) == 1:
                f = bm.faces.new((a[0], b[j], b[i]))
            elif len(b) == 1:
                f = bm.faces.new((a[i], a[j], b[0]))
            else:
                f = bm.faces.new((a[i], a[j], b[j], b[i]))
            f.material_index = mi
    if jag is not None:
        rng = np.random.default_rng(seed)
        last = rings[-1]
        phase = rng.uniform(0, 2 * math.pi, 3)
        for i, v in enumerate(last):
            t = 2 * math.pi * i / segs
            v.co.z += jag * (0.7 * math.sin(t + phase[0]) + 0.22 * math.sin(t * 3 + phase[1])
                             + 0.08 * rng.uniform(-1, 1))
        zc = sum(v.co.z for v in last) / len(last) - jag * 0.4
        c = bm.verts.new((0.01, -0.005, zc))
        for i in range(segs):
            f = bm.faces.new((last[i], last[(i + 1) % segs], c))
            f.material_index = profile[-1][2]
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if matrix is not None:
        bmesh.ops.transform(bm, matrix=matrix, verts=bm.verts)
    return bm


def box(size, center, mi, bevel=0.0, segments=2, axis_only=None):
    """Bevelled box. axis_only='X' bevels only edges running along X (keeps the ends square for tiling)."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    bmesh.ops.translate(bm, vec=Vector(center), verts=bm.verts)
    if bevel > 0:
        edges = bm.edges[:]
        if axis_only:
            ax = "XYZ".index(axis_only)
            edges = [e for e in edges if abs((e.verts[1].co - e.verts[0].co).normalized()[ax]) > 0.99]
        bmesh.ops.bevel(bm, geom=edges, offset=bevel, segments=segments, profile=0.5, affect="EDGES")
    for f in bm.faces:
        f.material_index = mi
    return bm


def merge(bms):
    out = bmesh.new()
    me = bpy.data.meshes.new("tmp")
    for b in bms:
        b.to_mesh(me)
        out.from_mesh(me)
        b.free()
    bpy.data.meshes.remove(me)
    return out


def make_object(name, bm, materials):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for m in materials:
        me.materials.append(m)
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def tile_uv(bm, grid_index=None, grid_uv=None):
    """Write the 'tile' UV layer (metres, box projection) into a bmesh. Faces whose material index is
    grid_index get grid_uv(vert) instead (the banner cloth keeps a 0..1 grid for its border pattern)."""
    layer = bm.loops.layers.uv.get("tile") or bm.loops.layers.uv.new("tile")
    bm.normal_update()
    for f in bm.faces:
        if grid_index is not None and f.material_index == grid_index:
            for l in f.loops:
                l[layer].uv = grid_uv(l.vert)
            continue
        n = f.normal
        ax = max(range(3), key=lambda i: abs(n[i]))
        a, b = [i for i in range(3) if i != ax]
        for l in f.loops:
            l[layer].uv = (l.vert.co[a], l.vert.co[b])


def smooth(ob, angle=35):
    me = ob.data
    try:
        me.shade_smooth()
        me.set_sharp_from_angle(angle=math.radians(angle))
    except Exception:
        for p in me.polygons:
            p.use_smooth = True


def tri_count(objs):
    n = 0
    for ob in objs:
        if ob.type == "MESH":
            ob.data.calc_loop_triangles()
            n += len(ob.data.loop_triangles)
    return n


# ---------------------------------------------------------------- materials

def _find(folder, key):
    d = os.path.join(SOURCES, folder)
    for f in sorted(os.listdir(d)):
        if key.lower() in f.lower() and f.lower().endswith((".jpg", ".png")):
            return os.path.join(d, f)
    raise FileNotFoundError(f"{folder}: no file matching {key}")


def _sock(sockets, ident):
    for s in sockets:
        if s.identifier == ident:
            return s
    raise KeyError(ident)


def _mix(nt, data_type, fac, a, b):
    n = nt.nodes.new("ShaderNodeMix")
    n.data_type = data_type
    suffix = "Color" if data_type == "RGBA" else "Float"
    for src, ident in ((fac, "Factor_Float"), (a, "A_" + suffix), (b, "B_" + suffix)):
        s = _sock(n.inputs, ident)
        if isinstance(src, (int, float)):
            s.default_value = src
        elif isinstance(src, tuple):
            s.default_value = src
        else:
            nt.links.new(src, s)
    return _sock(n.outputs, "Result_" + suffix)


def _math(nt, op, a, b=None):
    n = nt.nodes.new("ShaderNodeMath")
    n.operation = op
    for i, src in enumerate((a, b)):
        if src is None:
            continue
        if isinstance(src, (int, float)):
            n.inputs[i].default_value = src
        else:
            nt.links.new(src, n.inputs[i])
    return n.outputs[0]


def source_material(name, kind, tint=None, tint_mix=0.0, rough_mul=1.0, rough_add=0.0, metal=None,
                    normal_strength=0.6, banner=False, size=None):
    t = TEXSETS[kind]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    uv = nt.nodes.new("ShaderNodeUVMap")
    uv.uv_map = "tile"
    mp = nt.nodes.new("ShaderNodeMapping")
    s = 1.0 / (size or t["size"])
    mp.inputs["Scale"].default_value = (s, s, s)
    nt.links.new(uv.outputs["UV"], mp.inputs["Vector"])

    def tex(key, noncolor):
        n = nt.nodes.new("ShaderNodeTexImage")
        n.image = bpy.data.images.load(_find(t["folder"], key), check_existing=True)
        if noncolor:
            n.image.colorspace_settings.name = "Non-Color"
        nt.links.new(mp.outputs["Vector"], n.inputs["Vector"])
        return n

    col = tex(t["col"], False).outputs["Color"]
    if tint is not None and tint_mix > 0:
        col = _mix(nt, "RGBA", tint_mix, col, tuple(tint) + (1.0,))
    rough = tex(t["rough"], True).outputs["Color"]
    rough = _math(nt, "MULTIPLY_ADD", rough, rough_mul)
    rough.node.inputs[2].default_value = rough_add
    if metal is not None:
        mnode = nt.nodes.new("ShaderNodeValue")
        mnode.outputs[0].default_value = metal
        metal_out = mnode.outputs[0]
    elif t["metal"]:
        metal_out = _math(nt, "ADD", tex(t["metal"], True).outputs["Color"], 0.0)
    else:
        mnode = nt.nodes.new("ShaderNodeValue")
        mnode.outputs[0].default_value = 0.0
        metal_out = mnode.outputs[0]

    if banner:
        raw = nt.nodes.new("ShaderNodeSeparateXYZ")
        nt.links.new(uv.outputs["UV"], raw.inputs[0])
        u, v = raw.outputs["X"], raw.outputs["Y"]
        border = _math(nt, "MAXIMUM", _math(nt, "LESS_THAN", u, 0.07), _math(nt, "GREATER_THAN", u, 0.93))
        border = _math(nt, "MAXIMUM", border, _math(nt, "GREATER_THAN", v, 0.95))
        border = _math(nt, "MAXIMUM", border, _math(nt, "LESS_THAN", v, 0.05))
        du = _math(nt, "MULTIPLY", _math(nt, "SUBTRACT", u, 0.5), 0.6)
        dv = _math(nt, "SUBTRACT", v, 0.6)
        d = _math(nt, "SQRT", _math(nt, "ADD", _math(nt, "MULTIPLY", du, du), _math(nt, "MULTIPLY", dv, dv)))
        ring = _math(nt, "MULTIPLY", _math(nt, "GREATER_THAN", d, 0.115), _math(nt, "LESS_THAN", d, 0.145))
        disc = _math(nt, "LESS_THAN", d, 0.055)
        mask = _math(nt, "MAXIMUM", border, _math(nt, "MAXIMUM", ring, disc))
        col = _mix(nt, "RGBA", mask, col, (0.83, 0.58, 0.22, 1.0))
        rough = _mix(nt, "FLOAT", mask, rough, 0.35)
        metal_out = _math(nt, "MAXIMUM", metal_out, mask)

    metal_out.node.name = "METAL_SRC"
    nt.links.new(col, bsdf.inputs["Base Color"])
    nt.links.new(rough, bsdf.inputs["Roughness"])
    nt.links.new(metal_out, bsdf.inputs["Metallic"])
    nm = nt.nodes.new("ShaderNodeNormalMap")
    nm.uv_map = "tile"
    nm.inputs["Strength"].default_value = normal_strength
    nt.links.new(tex(t["nrm"], True).outputs["Color"], nm.inputs["Color"])
    nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])
    if banner:
        m.use_backface_culling = False
    return m


def _gltf_output_group():
    ng = bpy.data.node_groups.get("glTF Material Output")
    if ng is None:
        ng = bpy.data.node_groups.new("glTF Material Output", "ShaderNodeTree")
        ng.interface.new_socket("Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
    return ng


def final_material(name, col_img, nrm_img, orm_img, double_sided=False):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    uv = nt.nodes.new("ShaderNodeUVMap")
    uv.uv_map = "UVMap"

    def tex(img):
        n = nt.nodes.new("ShaderNodeTexImage")
        n.image = img
        nt.links.new(uv.outputs["UV"], n.inputs["Vector"])
        return n

    nt.links.new(tex(col_img).outputs["Color"], bsdf.inputs["Base Color"])
    nm = nt.nodes.new("ShaderNodeNormalMap")
    nm.uv_map = "UVMap"
    nt.links.new(tex(nrm_img).outputs["Color"], nm.inputs["Color"])
    nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])
    sep = nt.nodes.new("ShaderNodeSeparateColor")
    nt.links.new(tex(orm_img).outputs["Color"], sep.inputs["Color"])
    nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
    nt.links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])
    g = nt.nodes.new("ShaderNodeGroup")
    g.node_tree = _gltf_output_group()
    nt.links.new(sep.outputs["Red"], g.inputs["Occlusion"])
    m.use_backface_culling = not double_sided
    return m


# ---------------------------------------------------------------- baking

def _select_only(objs):
    for o in bpy.context.scene.objects:
        o.select_set(False)
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]


def bake_uv(ob):
    me = ob.data
    for layer in [l for l in me.uv_layers if l.name != "tile"]:
        me.uv_layers.remove(layer)
    uv = me.uv_layers.new(name="UVMap")
    me.uv_layers.active = uv
    uv.active_render = True
    _select_only([ob])
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.01, area_weight=0.0, scale_to_bounds=False)
    bpy.ops.uv.pack_islands(margin=0.006, rotate=True)
    bpy.ops.object.mode_set(mode="OBJECT")


def _new_img(name, res, noncolor):
    im = bpy.data.images.new(name, res, res, alpha=False)
    if noncolor:
        im.colorspace_settings.name = "Non-Color"
    return im


def _px(im):
    a = np.empty(im.size[0] * im.size[1] * 4, dtype=np.float32)
    im.pixels.foreach_get(a)
    return a.reshape(-1, 4)


def _save(im, path):
    im.filepath_raw = path
    im.file_format = "PNG"
    im.save()


def bake(ob, prefix, res=1024, ao_distance=0.2, ao_strength=0.35):
    sc = bpy.context.scene
    backend = gpu_setup(sc)
    sc.render.bake.margin = 8
    sc.render.bake.use_clear = True
    sc.world.light_settings.distance = ao_distance
    _select_only([ob])
    imgs = {k: _new_img(f"{prefix}_{k}", res, k != "col") for k in ("col", "nrm", "rough", "metal", "ao")}
    mats = [m for m in ob.data.materials]
    for m in mats:
        n = m.node_tree.nodes.new("ShaderNodeTexImage")
        n.name = "BAKE_TARGET"

    def target(k):
        for m in mats:
            n = m.node_tree.nodes["BAKE_TARGET"]
            n.image = imgs[k]
            m.node_tree.nodes.active = n

    def via_emission(k, input_name):
        saved = []
        for m in mats:
            nt = m.node_tree
            out = nt.nodes["Material Output"]
            bsdf = nt.nodes["Principled BSDF"]
            em = nt.nodes.new("ShaderNodeEmission")
            inp = bsdf.inputs[input_name]
            if inp.is_linked:
                nt.links.new(inp.links[0].from_socket, em.inputs["Color"])
            else:
                v = inp.default_value
                em.inputs["Color"].default_value = (v, v, v, 1) if isinstance(v, float) else tuple(v)
            saved.append((nt, out, bsdf, em))
            nt.links.new(em.outputs[0], out.inputs["Surface"])
        target(k)
        bpy.ops.object.bake(type="EMIT")
        for nt, out, bsdf, em in saved:
            nt.links.new(bsdf.outputs[0], out.inputs["Surface"])
            nt.nodes.remove(em)

    t0 = time.time()
    sc.cycles.samples = 4
    via_emission("col", "Base Color")
    via_emission("metal", "Metallic")
    target("rough")
    bpy.ops.object.bake(type="ROUGHNESS")
    target("nrm")
    bpy.ops.object.bake(type="NORMAL", normal_space="TANGENT")
    sc.cycles.samples = 128
    target("ao")
    bpy.ops.object.bake(type="AO")
    bake_s = time.time() - t0

    col, ao = _px(imgs["col"]), _px(imgs["ao"])
    rough, metal = _px(imgs["rough"]), _px(imgs["metal"])
    shade = 1.0 - ao_strength * (1.0 - ao[:, :1])
    col[:, :3] *= shade
    orm = np.stack([ao[:, 0], rough[:, 0], metal[:, 0], np.ones(len(ao))], axis=1).astype(np.float32)
    col_img = _new_img(f"{prefix}_basecolor", res, False)
    col_img.pixels.foreach_set(col.ravel())
    orm_img = _new_img(f"{prefix}_orm", res, True)
    orm_img.pixels.foreach_set(orm.ravel())
    nrm_img = imgs["nrm"]
    nrm_img.name = f"{prefix}_normal"
    for im, k in ((col_img, "basecolor"), (orm_img, "orm"), (nrm_img, "normal")):
        _save(im, os.path.join(TMP, f"{prefix}_{k}.png"))
    for k in ("col", "rough", "metal", "ao"):
        bpy.data.images.remove(imgs[k])
    return col_img, nrm_img, orm_img, bake_s, backend


def finalize(prefix, ob, cloth_index=None):
    """Bake ob, swap in one baked material (plus 'banner_cloth'), drop the tile UV. Returns objects + timings."""
    smooth(ob)
    bake_uv(ob)
    radius = max(ob.dimensions) * 0.5
    col, nrm, orm, bake_s, backend = bake(ob, prefix, ao_distance=max(0.01, radius * 0.6))
    src_index = [p.material_index for p in ob.data.polygons]
    main = final_material(f"M_{prefix}", col, nrm, orm)
    me = ob.data
    me.materials.clear()
    me.materials.append(main)
    if cloth_index is not None:
        me.materials.append(final_material("banner_cloth", col, nrm, orm, double_sided=True))
    for p, si in zip(me.polygons, src_index):
        p.material_index = 1 if (cloth_index is not None and si == cloth_index) else 0
    me.uv_layers.remove(me.uv_layers["tile"])
    objs = [ob]
    if cloth_index is not None:
        _select_only([ob])
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.mesh.separate(type="MATERIAL")
        bpy.ops.object.mode_set(mode="OBJECT")
        objs = [o for o in bpy.context.scene.objects if o.type == "MESH"]
        for o in objs:
            mat = o.data.materials[o.data.polygons[0].material_index]
            o.data.materials.clear()
            o.data.materials.append(mat)
            for p in o.data.polygons:
                p.material_index = 0
            o.name = o.data.name = "banner_cloth" if mat.name == "banner_cloth" else prefix
    return objs, bake_s, backend


def export_glb(objs, path, quality=88):
    _select_only(objs)
    for o in objs:
        for c in o.children:
            c.select_set(True)
    props = bpy.ops.export_scene.gltf.get_rna_type().properties.keys()
    kw = dict(export_format="GLB", use_selection=True, export_yup=True, export_apply=True,
              export_image_format="JPEG", export_jpeg_quality=quality, export_tangents=True,
              export_materials="EXPORT", export_cameras=False, export_lights=False, export_extras=False,
              export_animations=False)
    kw = {k: v for k, v in kw.items() if k in props}
    t0 = time.time()
    bpy.ops.export_scene.gltf(filepath=path, **kw)
    return time.time() - t0


# ---------------------------------------------------------------- previews

def light_scene(sc, ground_size):
    gpu_setup(sc)
    w = sc.world
    w.use_nodes = True
    bg = w.node_tree.nodes["Background"]
    bg.inputs["Color"].default_value = (0.42, 0.52, 0.72, 1)
    bg.inputs["Strength"].default_value = 0.55
    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
    sun.data.energy = 4.5
    sun.data.color = (1.0, 0.74, 0.5)
    sun.data.angle = math.radians(3)
    sun.rotation_euler = (math.radians(68), 0, math.radians(-125))
    sc.collection.objects.link(sun)
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=ground_size)
    g = make_object("ground", bm, [])
    gm = bpy.data.materials.new("ground")
    gm.use_nodes = True
    gm.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.32, 0.31, 0.3, 1)
    gm.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.85
    g.data.materials.append(gm)
    sc.cycles.samples = 96
    sc.cycles.use_denoising = True
    sc.view_settings.view_transform = "AgX"


def import_glb(path):
    before = set(bpy.context.scene.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    new = [o for o in bpy.context.scene.objects if o not in before]
    return new


def bounds(objs):
    pts = [o.matrix_world @ Vector(c) for o in objs if o.type == "MESH" for c in o.bound_box]
    lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    return lo, hi


def camera(sc, target, dist, az_deg, el_deg, lens=50):
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    cam.data.lens = lens
    cam.data.clip_start = max(0.0005, dist * 0.01)
    cam.data.clip_end = dist * 50
    az, el = math.radians(az_deg), math.radians(el_deg)
    cam.location = target + Vector((math.cos(el) * math.sin(az), -math.cos(el) * math.cos(az), math.sin(el))) * dist
    cam.rotation_euler = (target - cam.location).to_track_quat("-Z", "Y").to_euler()
    sc.collection.objects.link(cam)
    sc.camera = cam
    return cam


def render(sc, path, w, h):
    sc.render.resolution_x, sc.render.resolution_y = w, h
    sc.render.resolution_percentage = 100
    sc.render.image_settings.file_format = "PNG"
    sc.render.filepath = path
    t0 = time.time()
    bpy.ops.render.render(write_still=True)
    return time.time() - t0


def preview(glb, png):
    sc = reset()
    objs = import_glb(glb)
    meshes = [o for o in objs if o.type == "MESH"]
    lo, hi = bounds(meshes)
    center = (lo + hi) / 2
    radius = (hi - lo).length / 2
    light_scene(sc, radius * 40)
    dist = radius / math.sin(math.atan(18 / 50)) * 1.08
    camera(sc, center, dist, 35, 22, lens=50)
    tris = tri_count(meshes)
    return render(sc, png, 800, 800), tris
