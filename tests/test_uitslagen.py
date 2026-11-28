import unittest
from datetime import datetime, timedelta, timezone

from cvhj import uitslagen as U
from cvhj import verwachte_punten as VP


def wedstrijd(t, u, x, y, dag):
    return {"thuis": t, "uit": u, "thuis_goals": x, "uit_goals": y,
            "aftrap": datetime(2026, 8, 1, tzinfo=timezone.utc) + timedelta(days=dag)}


class TestUitslagen(unittest.TestCase):
    def test_kansmatrix_telt_op_tot_1(self):
        m = U.kansmatrix(1.6, 1.1, -0.05)
        self.assertAlmostEqual(sum(map(sum, m)), 1.0, places=9)
        s = U.samenvatting(m)
        self.assertAlmostEqual(s["kans_thuis"] + s["kans_gelijk"] + s["kans_uit"], 1.0, places=9)
        self.assertGreater(s["kans_thuis"], s["kans_uit"])
        # Clean sheet thuisploeg = uitploeg scoort niet, ongeveer exp(-1,1)
        self.assertLess(abs(s["kans_cs_thuis"] - 0.333), 0.03)

    def test_sterk_team_krijgt_hogere_aanval(self):
        data = []
        for i in range(20):
            data.append(wedstrijd("A", "B", 3, 0, i * 7))
            data.append(wedstrijd("B", "C", 1, 1, i * 7 + 1))
            data.append(wedstrijd("C", "A", 0, 2, i * 7 + 2))
        m = U.schat(data, datetime(2027, 1, 1, tzinfo=timezone.utc))
        self.assertGreater(m.aanval["A"], m.aanval["B"])
        self.assertLess(m.verdediging["A"], m.verdediging["B"])
        lh, la = m.lambdas("A", "B")
        self.assertGreater(lh, la)

    def test_geen_lek_uit_de_toekomst(self):
        data = [wedstrijd("A", "B", 5, 0, 0), wedstrijd("A", "B", 0, 5, 10)]
        m = U.schat(data, datetime(2026, 8, 5, tzinfo=timezone.utc))
        self.assertGreater(m.aanval["A"], m.aanval["B"])

    def test_elo_winnaar_stijgt(self):
        r = U.elo_reeks([wedstrijd("A", "B", 2, 0, 0)])
        self.assertGreater(r["A"], U.ELO_START)
        self.assertLess(r["B"], U.ELO_START)

    def test_simulatie(self):
        stand = {"A": [10, 5, 10], "B": [0, -5, 2]}
        res = U.simuleer_seizoen(stand, [("A", "B", U.kansmatrix(1.5, 1.0))], runs=500)
        self.assertEqual(sum(res["A"]["posities"]), 500)
        self.assertEqual(res["A"]["posities"][0], 500)  # B kan A niet meer inhalen


class TestVerwachtePunten(unittest.TestCase):
    def test_reddingen(self):
        self.assertEqual(VP.punten_reddingen(0), 0)
        self.assertAlmostEqual(VP.punten_reddingen(100), 20, delta=0.6)

    def test_tegenstander_telt_mee(self):
        v = {"positie": "A", "verwachte_minuten": 90, "xg90": 0.5, "xa90": 0.2}
        t = {"speelkans": 1.0, "geel90": 0.1, "rood90": 0.0}
        makkelijk = VP.wedstrijd_punten(v, t, 2.4, 1.6, 0.8, 1.6, 0.6, 0.2, 0.45, 1.0)
        moeilijk = VP.wedstrijd_punten(v, t, 1.0, 1.6, 2.2, 1.6, 0.2, 0.25, 0.1, 1.0)
        self.assertGreater(makkelijk["punten"], moeilijk["punten"])
        self.assertAlmostEqual(makkelijk["xg"], 0.5 * 2.4 / 1.6, places=6)

    def test_niet_spelen_is_nul(self):
        v = {"positie": "V", "verwachte_minuten": 90, "xg90": 0.1, "xa90": 0.1}
        r = VP.wedstrijd_punten(v, {"speelkans": 1.0}, 1.5, 1.5, 1.5, 1.5, 0.4, 0.3, 0.3, 0.0)
        self.assertEqual(r["punten"], 0)


if __name__ == "__main__":
    unittest.main()
