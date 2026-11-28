import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import webdata  # noqa: E402


class TestWebdata(unittest.TestCase):
    def test_alleen_https_links(self):
        self.assertEqual(webdata.veilige_url(" https://www.transfermarkt.nl/a/profil/spieler/1 "),
                         "https://www.transfermarkt.nl/a/profil/spieler/1")
        for slecht in ["javascript:alert(1)", "data:text/html,x", "http://x.nl", "https://a.nl/\"><script>", "", None]:
            self.assertIsNone(webdata.veilige_url(slecht))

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

    def test_model_uitleg_haalt_gemiddelde_en_thuisvoordeel_terug(self):
        mu, H = 1.5, 1.2
        ratings = [{"club": "A", "aanval": "1.2", "verdediging": "0.9", "elo": "1550"},
                   {"club": "B", "aanval": "0.8", "verdediging": "1.1", "elo": "1450"}]
        v = [
            {"thuis": "A", "uit": "B", "gespeeld": "0", "ronde": "5",
             "verw_goals_thuis": str(mu * H * 1.2 * 1.1), "verw_goals_uit": str(mu * 0.8 * 0.9)},
            {"thuis": "B", "uit": "A", "gespeeld": "0", "ronde": "6",
             "verw_goals_thuis": str(mu * H * 0.8 * 0.9), "verw_goals_uit": str(mu * 1.2 * 1.1)},
        ]
        hist = [{"ronde": "4", "club": "A", "elo": "1540", "aanval": "1.1", "verdediging": "1.0"}]
        u = webdata.model_uitleg(v, ratings, hist)
        self.assertAlmostEqual(u["nu"]["mu"], mu, places=2)
        self.assertAlmostEqual(u["nu"]["H"], H, places=2)
        self.assertEqual(u["historie"]["A"], [[4, 1540, 1.1, 1.0]])

    def test_maak(self):
        data = webdata.maak()
        self.assertTrue(data["spelers"])
        self.assertTrue(data["wedstrijden"])


if __name__ == "__main__":
    unittest.main()
