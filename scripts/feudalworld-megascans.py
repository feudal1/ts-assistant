# -*- coding: utf-8 -*-
"""Download curated Quixel Megascans texture-sets for the Riverbend village.

Reuses the Fab session and download helpers from the bulk downloader in
H:\\QuixelMegascans (fab_download_all.py / fab-session.json). For each surface
it fetches the `texture-set` format zip, extracts the Albedo + Displacement
maps, downsizes them to <=1024px and writes them to
`src/feudalworld/megascans/<surface>_{albedo,height}.jpg` plus manifest.json.

The megascans folder is gitignored: the textures stay local (Fab license,
and they are binary media anyway). Run this on any machine that needs the
Megascan look:

    python scripts/feudalworld-megascans.py            # 2k source zips
    python scripts/feudalworld-megascans.py --quality 1k --size 512

Requires the Fab login session from the bulk download (fab-session.json).
"""
from __future__ import annotations

import argparse
import io
import json
import sys
import time
import zipfile
from pathlib import Path

from PIL import Image

MEGASCANS_ROOT = Path(r"H:\QuixelMegascans")
OUT_DIR = Path(__file__).resolve().parent.parent / "src" / "feudalworld" / "megascans"

# surface id -> (uid prefix in catalog.json, texture tile size in village units)
SURFACES = {
    "stone": ("a61497e0", 0.45),    # Roman Cobblestone Wall
    "plaster": ("e4513a33", 0.45),  # Plaster Wall
    "wood": ("2f3201b4", 0.55),     # Wood Planks
    "roof": ("92cabbd6", 0.65),     # Roof Tiles
    "grass": ("2f4c8d27", 0.32),    # Grass
    "terrain": ("43a3a283", 0.12),  # Layered Rock
    "leaf": ("fef3e778", 0.60),     # Assorted Leaves
}

ALBEDO_KEYS = ("albedo", "diffuse", "basecolor", "base_color")
HEIGHT_KEYS = ("displacement", "height")


def pick_map(names: list[str], keys: tuple[str, ...]) -> str | None:
    for key in keys:
        for name in names:
            low = name.lower().rsplit("/", 1)[-1]
            if key in low and low.rsplit(".", 1)[-1] in ("jpg", "jpeg", "png", "tga", "tif", "tiff", "bmp"):
                return name
    return None


def save_map(data: bytes, dest: Path, size: int, gray: bool) -> dict:
    img = Image.open(io.BytesIO(data))
    if max(img.size) > size:
        img.thumbnail((size, size), Image.LANCZOS)
    img = img.convert("L") if gray else img.convert("RGB")
    img.save(dest, "JPEG", quality=88)
    px = img.convert("RGB").resize((8, 8), Image.BOX)
    data8 = list(px.getdata())
    avg = [sum(p[i] for p in data8) / 64 / 255 for i in range(3)]
    return {"size": img.size, "avg": [round(a, 4) for a in avg]}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", default=str(MEGASCANS_ROOT), help="bulk-download dir holding fab-session.json")
    ap.add_argument("--quality", default="2k", choices=["1k", "2k", "4k"], help="texture-set resolution to fetch")
    ap.add_argument("--size", type=int, default=1024, help="max exported pixels per map")
    ap.add_argument("--only", nargs="*", default=None, help="limit to these surface ids")
    args = ap.parse_args()

    root = Path(args.root)
    sys.path.insert(0, str(root))
    import fab_download_all as fab  # noqa: E402

    catalog = json.loads((root / "catalog.json").read_text(encoding="utf-8"))
    by_uid = {i["uid"]: i for i in catalog["listings"]}
    session = fab.load_cookies()
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    manifest_path = OUT_DIR / "manifest.json"
    existing = json.loads(manifest_path.read_text(encoding="utf-8")) if manifest_path.exists() else {}
    manifest = {"generated": time.strftime("%Y-%m-%d %H:%M:%S"), "source": "Quixel Megascans (Fab texture-set)",
                "surfaces": dict((existing or {}).get("surfaces") or {})}
    credits = []
    targets = {k: v for k, v in SURFACES.items() if not args.only or k in args.only}
    for surface, (prefix, scale) in targets.items():
        uid = next((u for u in by_uid if u.startswith(prefix)), None)
        if not uid:
            print(f"[{surface}] uid prefix {prefix} not in catalog, skipped", flush=True)
            continue
        title = by_uid[uid].get("title") or surface
        formats = fab.get_formats(session, uid)
        tset = next((f for f in formats if (f.get("assetFormatType") or {}).get("code") == "texture-set"), None)
        if not tset:
            print(f"[{surface}] {title}: no texture-set format, skipped", flush=True)
            continue
        order = [args.quality] + [q for q in ("2k", "1k", "4k") if q != args.quality]
        file_info = next((f for q in order for f in tset.get("files", []) if f"_{q}." in (f.get("name") or "").lower()), None)
        if not file_info:
            print(f"[{surface}] {title}: no {order} file, skipped", flush=True)
            continue
        print(f"[{surface}] {title}: {file_info['name']} ({file_info.get('fileSize', 0) / 1e6:.1f} MB)", flush=True)
        url = fab.get_signed_url(session, uid, "texture-set", file_info["uid"])
        import requests
        with requests.get(url, stream=True, timeout=300) as r:
            r.raise_for_status()
            blob = r.content
        archive = zipfile.ZipFile(io.BytesIO(blob))
        names = archive.namelist()
        albedo_name, height_name = pick_map(names, ALBEDO_KEYS), pick_map(names, HEIGHT_KEYS)
        if not albedo_name:
            print(f"[{surface}] no albedo map in zip: {names[:8]}", flush=True)
            continue
        entry = {"title": title, "uid": uid, "scale": scale, "maps": {}}
        info = save_map(archive.read(albedo_name), OUT_DIR / f"{surface}_albedo.jpg", args.size, gray=False)
        entry["avg"] = info["avg"]
        entry["maps"]["albedo"] = f"{surface}_albedo.jpg"
        if height_name:
            save_map(archive.read(height_name), OUT_DIR / f"{surface}_height.jpg", args.size, gray=True)
            entry["maps"]["height"] = f"{surface}_height.jpg"
        manifest["surfaces"][surface] = entry
        credits.append(f"{surface:8s}  {title}  https://www.fab.com/listings/{uid}  (Quixel Megascans, Fab Standard License)")
        print(f"           -> {', '.join(entry['maps'].values())} avg={info['avg']}", flush=True)

    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    (OUT_DIR / "CREDITS.txt").write_text("Riverbend Megascans texture sets\n\n" + "\n".join(credits) + "\n", encoding="utf-8")
    print(f"done: {len(manifest['surfaces'])} surfaces -> {OUT_DIR}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
