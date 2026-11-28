import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import bron_check as B  # noqa: E402

NU = datetime(2026, 11, 28, 18, 0, tzinfo=timezone.utc)


class TestBronCheck(unittest.TestCase):
    def test_actueel(self):
        bron = {"laatste_run": "2026-11-28T02:32:20.353641+00:00", "compleet": True, "mislukt": 0}
        self.assertEqual(B.problemen(bron, NU), [])

    def test_te_oud(self):
        bron = {"laatste_run": "2026-11-25T02:32:20+00:00", "compleet": True, "mislukt": 0}
        self.assertEqual(len(B.problemen(bron, NU)), 1)

    def test_niet_compleet(self):
        bron = {"laatste_run": "2026-11-28T02:32:20+00:00", "compleet": False, "mislukt": 3}
        self.assertEqual(len(B.problemen(bron, NU)), 1)

    def test_ontbreekt(self):
        self.assertEqual(len(B.problemen(None, NU)), 1)


if __name__ == "__main__":
    unittest.main()
