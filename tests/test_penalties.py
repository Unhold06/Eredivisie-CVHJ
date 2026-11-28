import unittest

from cvhj import penalties as PEN


class TestPenalties(unittest.TestCase):
    def test_weghorst(self):
        # Officieel 71, eigen 77: 9 goals in de bron, waarvan 3 penalty's (A: 2 punten per penalty).
        s = {"opta_id": "1", "naam": "Weghorst", "club": "TWE", "positie": "A", "goals": 9, "assists": 2,
             "gemist": 1, "verschil": -6}
        self.assertEqual(PEN.afleiden([s])["1"]["penalty_goals"], 3)

    def test_middenvelder_uniek(self):
        # M: penalty 4 punten te veel, assist 3: −12 met 4 goals en 2 assists kan alleen 3 penalty's zijn.
        self.assertEqual(PEN.oplossingen(-12, "M", 4, 2), [(3, 0)])

    def test_assist_bij_geen_goals(self):
        s = {"opta_id": "2", "club": "X", "positie": "A", "goals": 0, "assists": 3, "verschil": -2}
        r = PEN.afleiden([s])["2"]
        self.assertEqual((r["penalty_goals"], r["assists_niet_geteld"]), (0, 1))

    def test_onverklaard(self):
        s = {"opta_id": "3", "club": "X", "positie": "M", "goals": 9, "assists": 4, "verschil": -1}
        r = PEN.afleiden([s])["3"]
        self.assertEqual((r["penalty_goals"], r["verklaard"]), (0, "nee"))

    def test_goalpunten(self):
        self.assertEqual(PEN.goalpunten("A", 0.0), 6)
        self.assertAlmostEqual(PEN.goalpunten("A", 0.3), 0.7 * 6 + 0.3 * 4)
        self.assertAlmostEqual(PEN.aandeel(3, 9), 0.3)


if __name__ == "__main__":
    unittest.main()
