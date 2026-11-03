"""Round-trip, backup and integrity checks for downloadable resource packs."""
import importlib.util
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("assets", Path(__file__).resolve().parents[1] / "scripts/feudalworld-assets.py")
assets = importlib.util.module_from_spec(spec)
spec.loader.exec_module(assets)


class AssetsTest(unittest.TestCase):
    def test_round_trip_and_local_backup(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source, repository, target = root / "source", root / "repository", root / "target"
            (source / "models/角色").mkdir(parents=True)
            (source / "scenes_archive/大场景").mkdir(parents=True)
            content = b"model\x00" * 200
            (source / "models/角色/model.pmx").write_bytes(content)
            (source / "models/角色/model.pmx.bak").write_bytes(b"excluded")
            (source / "scenes_archive/大场景/scene.glb").write_bytes(b"scene")
            manifest = assets.pack(source, repository)
            self.assertEqual(sum(len(package["files"]) for package in manifest["packages"]), 2)
            self.assertEqual(assets.install(repository, target), 1)
            model = target / "models/角色/model.pmx"
            self.assertEqual(model.read_bytes(), content)
            self.assertFalse((target / "scenes_archive").exists())
            self.assertEqual(assets.install(repository, target, True), 1)
            model.write_bytes(b"local edit")
            self.assertEqual(assets.install(repository, target, True), 1)
            self.assertEqual(model.read_bytes(), content)
            self.assertEqual(next((target / ".asset-backups").rglob("model.pmx.*")).read_bytes(), b"local edit")
            self.assertEqual(assets.install(repository, target, True), 0)

    def test_corrupt_download_does_not_replace_local_file(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source, repository, target = root / "source", root / "repository", root / "target"
            (source / "models").mkdir(parents=True)
            (source / "models/test.pmx").write_bytes(b"remote version")
            manifest = assets.pack(source, repository)
            part = repository / manifest["packages"][0]["parts"][0]["path"]
            data = bytearray(part.read_bytes())
            data[0] ^= 1
            part.write_bytes(data)
            (target / "models").mkdir(parents=True)
            model = target / "models/test.pmx"
            model.write_bytes(b"local version")
            with self.assertRaisesRegex(ValueError, "Damaged resource part"):
                assets.install(repository, target)
            self.assertEqual(model.read_bytes(), b"local version")

    def test_paths_cannot_escape_destination(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            for relative in ("../escape", "/absolute", "C:/absolute", "folder\\escape", "."):
                with self.subTest(relative=relative), self.assertRaises(ValueError):
                    assets.confined(root, relative)


if __name__ == "__main__":
    unittest.main()
