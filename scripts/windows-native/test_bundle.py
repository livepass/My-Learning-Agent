import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import bundle


class SourceDelivery(unittest.TestCase):
    def test_versions_match_binary_distribution(self):
        rows = bundle.LOCK["artifacts"]
        self.assertEqual(len(rows), len({x["path"].casefold() for x in rows}))
        versions = {x["component"]: x["version"] for x in rows if "component" in x}
        self.assertEqual(len(versions), 28)
        self.assertEqual(versions, json.loads((bundle.ROOT / "node_modules" / bundle.SHARP / "versions.json").read_bytes()))
        for row in rows:
            bundle.check_name(row["path"])
            self.assertRegex(row["sha256"], "^[0-9a-f]{64}$")
            self.assertTrue(row["url"].startswith("https://"))

    def test_paths_are_confined(self):
        for bad in ("..", "sources/../bin", "/src", "src//etc", "C:/a", "dev/a\\b"):
            with self.assertRaises(ValueError):
                bundle.check_name(bad)

    def test_changed_archive_cannot_be_silently_substituted(self):
        row = bundle.LOCK["artifacts"][0]
        with tempfile.TemporaryDirectory() as tmp, patch.object(bundle, "CACHE", Path(tmp)):
            (Path(tmp) / Path(row["path"]).name).write_bytes(b"wrong")
            with self.assertRaisesRegex(ValueError, "bad cache"):
                bundle.fetch(row)

    def test_binary_mismatch_blocks_packaging(self):
        with tempfile.TemporaryDirectory() as tmp:
            lib = Path(tmp) / "app.asar.unpacked/node_modules" / bundle.SHARP / "lib"
            lib.mkdir(parents=True)
            for name in bundle.LOCK["files"]:
                (lib / name).write_bytes(b"wrong")
            with self.assertRaisesRegex(ValueError, "unexpected DLL"):
                bundle.check_binding(Path(tmp))


if __name__ == "__main__":
    unittest.main()
