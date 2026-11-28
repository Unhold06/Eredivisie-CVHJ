"""Rekenmodel van de webapp (web/model.js) controleren met Node, als die er is."""
import shutil
import subprocess
import unittest
from pathlib import Path

HIER = Path(__file__).resolve().parent


@unittest.skipUnless(shutil.which("node"), "Node.js niet geïnstalleerd")
class TestWebModel(unittest.TestCase):
    def test_model(self):
        uit = subprocess.run(["node", str(HIER / "webmodel_check.js")], capture_output=True, text=True)
        self.assertEqual(uit.returncode, 0, uit.stdout + uit.stderr)


if __name__ == "__main__":
    unittest.main()
