import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import webdata  # noqa: E402


class TestWebdata(unittest.TestCase):
    def test_kansen_tellen_op_tot_een(self):
        w, g, v, score, p = webdata.kansen(1.6, 1.1)
        self.assertAlmostEqual(w + g + v, 1.0, places=3)
        self.assertGreater(w, v)
        self.assertEqual(len(score.split("-")), 2)

    def test_vervangend_model_kijkt_alleen_terug(self):
        wedstrijden = [
            {"wedstrijd_id": "1", "aftrap": "2026-08-01T12:00:00Z", "thuis": "A", "uit": "B",
             "thuis_goals": "5", "uit_goals": "0", "afgelopen": "True"},
            {"wedstrijd_id": "2", "aftrap": "2026-08-08T12:00:00Z", "thuis": "A", "uit": "B",
             "thuis_goals": "", "uit_goals": "", "afgelopen": "False"},
        ]
        v = webdata.voorspel_poisson(wedstrijden)
        # Eerste wedstrijd: nog geen data, dus geen voorkeur door de eigen uitslag
        self.assertAlmostEqual(v["1"]["lt"], 1.6, places=2)
        # Tweede wedstrijd: A heeft met 5-0 gewonnen, dus favoriet
        self.assertGreater(v["2"]["pt"], v["2"]["pu"])

    def test_maak(self):
        data = webdata.maak()
        self.assertTrue(data["spelers"])
        self.assertTrue(data["wedstrijden"])


if __name__ == "__main__":
    unittest.main()
