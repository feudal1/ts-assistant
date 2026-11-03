"""Version large game resources separately from source. Python standard library only."""
import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import shutil
import subprocess
import tempfile
import zipfile

REPOSITORY = "git@gitee.com:feudal_1/feudalworld-assets.git"
CHUNK_SIZE = 40 * 1024 * 1024
BUFFER_SIZE = 1024 * 1024


def digest(path):
    result = hashlib.sha256()
    with Path(path).open("rb") as stream:
        for data in iter(lambda: stream.read(BUFFER_SIZE), b""):
            result.update(data)
    return result.hexdigest()


def asset_files(root, folder):
    return sorted(
        (file for file in (root / folder).rglob("*") if file.is_file()
         and not file.is_symlink() and not any(part.startswith(".") for part in file.relative_to(root).parts)
         and not any(suffix in file.name.lower() for suffix in (".bak", ".log", ".tmp", ".pyc"))),
        key=lambda file: file.relative_to(root).as_posix(),
    )


def pack(root, output):
    root, output = Path(root).resolve(), Path(output).resolve()
    if output == root or root in output.parents:
        raise ValueError("Resource repository must be outside the source data directory")
    output.mkdir(parents=True, exist_ok=True)
    folders = ["models", "motions", "weapons", "scenes"]
    if (root / "scenes_archive").is_dir():
        folders.extend(f"scenes_archive/{item.name}" for item in sorted((root / "scenes_archive").iterdir()) if item.is_dir())
    packages = []
    for index, folder in enumerate(folders):
        files = asset_files(root, folder)
        if not files:
            continue
        package_id = f"{index + 1:02d}-{folder.split('/')[0]}"
        inventory = []
        with tempfile.TemporaryDirectory(prefix="feudalworld-pack-") as temporary:
            archive = Path(temporary) / "package.zip"
            with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6, allowZip64=True) as bundle:
                for file in files:
                    relative = file.relative_to(root).as_posix()
                    info = zipfile.ZipInfo(relative, (2026, 1, 1, 0, 0, 0))
                    info.compress_type = zipfile.ZIP_DEFLATED
                    sha = hashlib.sha256()
                    with file.open("rb") as source, bundle.open(info, "w", force_zip64=True) as dest:
                        for data in iter(lambda: source.read(BUFFER_SIZE), b""):
                            sha.update(data)
                            dest.write(data)
                    inventory.append({"path": relative, "size": file.stat().st_size, "sha256": sha.hexdigest()})
            checksum = digest(archive)
            version_dir = output / "packs" / package_id / checksum[:16]
            version_dir.mkdir(parents=True, exist_ok=True)
            parts = []
            with archive.open("rb") as source:
                number = 1
                while True:
                    data = source.read(CHUNK_SIZE)
                    if not data:
                        break
                    part = version_dir / f"package.zip.part{number:03d}"
                    part.write_bytes(data)
                    parts.append({"path": part.relative_to(output).as_posix(), "size": len(data), "sha256": hashlib.sha256(data).hexdigest()})
                    number += 1
            packages.append({"id": package_id, "folder": folder, "optional": folder.startswith("scenes_archive/"),
                             "sha256": checksum, "size": archive.stat().st_size, "parts": parts, "files": inventory})
            print(f"Packed {folder}: {len(files)} files, {archive.stat().st_size / 1048576:.2f} MiB, {len(parts)} parts", flush=True)
    manifest = {"format": "feudalworld-assets-v1", "repository": REPOSITORY, "packages": packages}
    (output / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf8")
    print(f"Total: {sum(item['size'] for item in packages) / 1048576:.2f} MiB compressed", flush=True)
    return manifest


def confined(root, relative):
    name = PurePosixPath(relative)
    if name.is_absolute() or ".." in name.parts or "\\" in relative or ":" in relative:
        raise ValueError(f"Invalid resource path: {relative}")
    target = (root / relative).resolve()
    if root not in target.parents:
        raise ValueError(f"Path outside resource root: {relative}")
    return target


def install(repository, target, all_packages=False):
    repository, target = Path(repository).resolve(), Path(target).resolve()
    manifest = json.loads((repository / "manifest.json").read_text(encoding="utf8"))
    if manifest.get("format") != "feudalworld-assets-v1":
        raise ValueError("Unsupported asset manifest")
    updated = 0
    for package in manifest["packages"]:
        if package["optional"] and not all_packages:
            continue
        needed = []
        for item in package["files"]:
            dest = confined(target, item["path"])
            if not dest.is_file() or dest.stat().st_size != item["size"] or digest(dest) != item["sha256"]:
                needed.append(item)
        if not needed:
            print(f"Already current: {package['folder']}", flush=True)
            continue
        with tempfile.TemporaryDirectory(prefix="feudalworld-install-") as temporary:
            archive = Path(temporary) / "package.zip"
            with archive.open("wb") as dest:
                for part in package["parts"]:
                    source = confined(repository, part["path"])
                    if source.stat().st_size != part["size"] or digest(source) != part["sha256"]:
                        raise ValueError(f"Damaged resource part: {part['path']}")
                    with source.open("rb") as stream:
                        shutil.copyfileobj(stream, dest, BUFFER_SIZE)
            if digest(archive) != package["sha256"]:
                raise ValueError("Resource archive checksum mismatch")
            with zipfile.ZipFile(archive) as bundle:
                for item in needed:
                    dest = confined(target, item["path"])
                    staged = Path(temporary) / "verified-file"
                    with bundle.open(item["path"]) as source, staged.open("wb") as stream:
                        shutil.copyfileobj(source, stream, BUFFER_SIZE)
                    if staged.stat().st_size != item["size"] or digest(staged) != item["sha256"]:
                        raise ValueError(f"Resource checksum mismatch: {item['path']}")
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    if dest.exists():
                        backup = target / ".asset-backups" / (item["path"] + "." + digest(dest)[:12])
                        backup.parent.mkdir(parents=True, exist_ok=True)
                        if not backup.exists():
                            shutil.copy2(dest, backup)
                    # Copy to the destination volume before atomic replacement.
                    temporary_dest = dest.with_name(dest.name + ".feudalworld-download")
                    shutil.copyfile(staged, temporary_dest)
                    os.replace(temporary_dest, dest)
                    updated += 1
            print(f"Updated {package['folder']}: {len(needed)} files", flush=True)
    print(f"Resource update complete: {updated} files changed", flush=True)
    return updated


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    package = sub.add_parser("pack")
    package.add_argument("--source", default="C:/my_data/endfield_mods")
    package.add_argument("--output", required=True)
    update = sub.add_parser("update")
    update.add_argument("--cache", default=str(Path.home() / ".cache" / "feudalworld-assets"))
    update.add_argument("--target", default="C:/my_data/endfield_mods")
    update.add_argument("--all", action="store_true", help="also install archived large scenes")
    update.add_argument("--no-pull", action="store_true", help="verify and install an already-downloaded repository")
    args = parser.parse_args()
    if args.command == "pack":
        pack(args.source, args.output)
        return
    cache = Path(args.cache)
    if not args.no_pull:
        if not (cache / ".git").is_dir():
            cache.parent.mkdir(parents=True, exist_ok=True)
            subprocess.run(["git", "clone", "--depth", "1", REPOSITORY, str(cache)], check=True)
        else:
            subprocess.run(["git", "-C", str(cache), "pull", "--ff-only"], check=True)
    install(cache, args.target, args.all)


if __name__ == "__main__":
    main()
