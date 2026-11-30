import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import terugblik  # noqa: E402


class TestTerugblik(unittest.TestCase):
    def test_archief_bewaart_alleen_de_volgende_ronde(self):
        rondes = [{"ronde": "14", "volgende": "False"}, {"ronde": "15", "volgende": "True"}]
        vp = [{"ronde": "15", "opta_id": "1", "verw_punten": "2,5"},
              {"ronde": "15", "opta_id": "1", "verw_punten": "1,5"},  # dubbele ronde: opgeteld
              {"ronde": "16", "opta_id": "1", "verw_punten": "9"}]
        bestaand = [{"ronde": "14", "opta_id": "1", "verw_punten": "3", "bewaard": "x"},
                    {"ronde": "15", "opta_id": "1", "verw_punten": "1", "bewaard": "x"}]
        uit = terugblik.bijwerken_archief(rondes, vp, bestaand, "nu")
        self.assertEqual(len(uit), 2)
        self.assertEqual(uit[0]["verw_punten"], "3")  # ronde 14 blijft zoals hij was
        self.assertEqual(uit[1]["ronde"], 15)
        self.assertAlmostEqual(uit[1]["verw_punten"], 4.0)

    def test_zonder_volgende_ronde_niets_veranderen(self):
        bestaand = [{"ronde": "3", "opta_id": "1", "verw_punten": "3", "bewaard": "x"}]
        self.assertEqual(terugblik.bijwerken_archief([{"ronde": "34", "volgende": "False"}], [], bestaand, "nu"), bestaand)

    def test_ronde_telt_mee_als_alle_wedstrijden_gespeeld_zijn(self):
        rondes = [{"ronde": "13", "afgelopen": "True"}, {"ronde": "14", "afgelopen": "False"},
                  {"ronde": "15", "afgelopen": "False"}]
        wedstrijden = [{"ronde": "13", "afgelopen": "True"},
                       {"ronde": "14", "afgelopen": "True"}, {"ronde": "14", "afgelopen": "True"},
                       {"ronde": "15", "afgelopen": "True"}, {"ronde": "15", "afgelopen": "False"}]
        afgelopen, voorlopig = terugblik.gespeelde_rondes(rondes, wedstrijden)
        self.assertEqual(afgelopen, {13, 14})
        self.assertEqual(voorlopig, {14})


if __name__ == "__main__":
    unittest.main()
