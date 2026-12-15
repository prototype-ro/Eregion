"""Download the CC0 texture sets used by build.py.

Usage (any Python 3, including Blender's):
    python fetch_textures.py <sources_dir>
Files that already exist are skipped.
"""
import io
import json
import os
import sys
import urllib.request
import zipfile

UA = {"User-Agent": "arena-asset-fetch/1.0"}

POLYHAVEN = ["sandstone_cracks", "dark_wood", "velour_velvet"]
POLYHAVEN_MAPS = ["Diffuse", "nor_gl", "Rough", "AO"]
AMBIENTCG = ["Marble012", "Metal048A"]


def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120) as r:
        return r.read()


def fetch_polyhaven(root, asset):
    d = os.path.join(root, asset)
    os.makedirs(d, exist_ok=True)
    files = json.loads(get(f"https://api.polyhaven.com/files/{asset}"))
    for m in POLYHAVEN_MAPS:
        entry = files[m]["2k"].get("jpg") or files[m]["2k"]["png"]
        dest = os.path.join(d, entry["url"].rsplit("/", 1)[1])
        if not os.path.exists(dest):
            with open(dest, "wb") as f:
                f.write(get(entry["url"]))
        print("ok", dest)


def fetch_ambientcg(root, asset):
    d = os.path.join(root, asset)
    os.makedirs(d, exist_ok=True)
    if any(n.endswith("_Color.jpg") for n in os.listdir(d)):
        print("ok", d, "(present)")
        return
    data = get(f"https://ambientcg.com/get?file={asset}_2K-JPG.zip")
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        for name in z.namelist():
            leaf = os.path.basename(name)
            if leaf.lower().endswith(".jpg") and "NormalDX" not in leaf and "Displacement" not in leaf:
                with open(os.path.join(d, leaf), "wb") as f:
                    f.write(z.read(name))
                print("ok", os.path.join(d, leaf))


if __name__ == "__main__":
    args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else sys.argv[1:]
    root = args[0]
    for a in POLYHAVEN:
        fetch_polyhaven(root, a)
    for a in AMBIENTCG:
        fetch_ambientcg(root, a)
