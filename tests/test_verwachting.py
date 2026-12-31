import unittest

from cvhj import verwachting as V


def wedstrijd(opta, ronde, minuten, goals=0, assists=0, positie="A"):
    return {"opta_id": opta, "naam": f"Speler {opta}", "club": "Club", "positie": positie,
            "ronde": str(ronde), "minuten": str(minuten), "goals": str(goals), "assists": str(assists)}


def seizoen(seizoen, minuten, goals, competitie="NL1", type_="domestic_league"):
    return {"seizoen": seizoen, "competitie_id": competitie, "type": type_,
            "minuten": str(minuten), "goals": str(goals), "assists": "0"}


class TestVerwachting(unittest.TestCase):
    def setUp(self):
        # Veel spelers op 0,3 goals per 90 als positiegemiddelde.
        self.basis = []
        for i in range(30):
            for r in range(1, 11):
                self.basis.append(wedstrijd(f"b{i}", r, 90, goals=1 if (i * 10 + r) % 10 < 3 else 0))

    def test_weinig_minuten_blijft_bij_gemiddelde(self):
        data = self.basis + [wedstrijd("x", 10, 90, goals=1)]
        uit = V.bereken(data)
        gem = V.positie_gemiddelden(data)["A"]["goals"]
        # 1 goal in 90 min schuift hoogstens een paar honderdsten (bij 1000 minuten regressie ~0,06).
        self.assertLess(abs(uit["x"]["xg90"] - gem), 0.08)
        self.assertLess(uit["x"]["zekerheid"], 0.1)

    def test_veel_goals_hoger_dan_gemiddelde(self):
        data = self.basis + [wedstrijd("x", r, 90, goals=1) for r in range(1, 11)]
        uit = V.bereken(data)
        gem = V.positie_gemiddelden(data)["A"]["goals"]
        self.assertGreater(uit["x"]["xg90"], gem + 0.2)
        self.assertLess(uit["x"]["xg90"], 1.0)

    def test_recente_vorm_weegt_zwaarder(self):
        vroeg = [wedstrijd("vroeg", r, 90, goals=1 if r <= 5 else 0) for r in range(1, 11)]
        laat = [wedstrijd("laat", r, 90, goals=1 if r > 5 else 0) for r in range(1, 11)]
        uit = V.bereken(self.basis + vroeg + laat)
        self.assertGreater(uit["laat"]["xg90"], uit["vroeg"]["xg90"])

    def test_carriere_trekt_omhoog(self):
        data = self.basis + [wedstrijd("x", 10, 90)]
        zonder = V.bereken(data)["x"]["xg90"]
        carriere = {"x": [seizoen("2025/26", 2700, 20)]}
        met = V.bereken(data, carriere)["x"]["xg90"]
        self.assertGreater(met, zonder + 0.2)

    def test_carriere_telt_minder_bij_meer_minuten(self):
        carriere = {"x": [seizoen("2025/26", 2700, 20)], "y": [seizoen("2025/26", 2700, 20)]}
        data = (self.basis + [wedstrijd("x", 10, 90)]
                + [wedstrijd("y", r, 90) for r in range(1, 11)])
        uit = V.bereken(data, carriere)
        # Meer minuten dit seizoen: lagere carrièrefactor en kleiner aandeel.
        self.assertLess(uit["y"]["carriere_factor"], uit["x"]["carriere_factor"])
        self.assertAlmostEqual(uit["x"]["carriere_factor"], V.carriere_afname(90), places=3)
        self.assertLess(uit["y"]["aandeel_vorig"], uit["x"]["aandeel_vorig"])
        # Zonder afname weegt de carrière zwaarder.
        zonder_afname = V.bereken(data, carriere, afname_minuten=0)["y"]
        self.assertGreater(zonder_afname["xg90"], uit["y"]["xg90"])

    def test_aandelen_en_cijfer_zonder_carriere(self):
        data = self.basis + [wedstrijd("x", r, 90, goals=1) for r in range(1, 6)]
        kaal = V.bereken(data)["x"]
        met = V.bereken(data, {"x": [seizoen("2025/26", 2700, 0)]})["x"]
        self.assertEqual(kaal["aandeel_vorig"], 0)
        self.assertAlmostEqual(met["xg90_zonder_carriere"], kaal["xg90"], places=3)
        self.assertLess(met["xg90"], met["xg90_zonder_carriere"])
        self.assertLessEqual(met["aandeel_vorig"] + met["aandeel_dit_seizoen"], 1.0)

    def test_carriere_bekers_en_huidig_seizoen_tellen_niet(self):
        rijen = [seizoen("2025/26", 900, 5, "NLP", "domestic_cup"), seizoen("2026/27", 900, 5)]
        self.assertEqual(V.carriere_bijdrage(rijen), (0.0, 0.0, 0.0))

    def test_carriere_competitiefactor_en_seizoensgewicht(self):
        g, _, m = V.carriere_bijdrage([seizoen("2024/25", 1000, 10, "GB1")])
        self.assertAlmostEqual(m, 1000 * V.SEIZOEN_GEWICHT[1])
        self.assertAlmostEqual(g, 10 * V.SEIZOEN_GEWICHT[1] * V.COMPETITIE_FACTOR["GB1"])

    def test_tot_ronde(self):
        data = self.basis + [wedstrijd("x", 11, 90, goals=3)]
        self.assertNotIn("x", V.bereken(data, tot_ronde=10))

    def test_verwachte_minuten_en_per_wedstrijd(self):
        rijen = [wedstrijd("x", r, 90 if r >= 8 else 0) for r in range(1, 11)]
        minuten, basis = V.verwachte_minuten(rijen, 10)
        self.assertGreater(minuten, 60)
        self.assertEqual(basis, 3)
        v = {"verwachte_minuten": 90, "xg90": 0.5, "xa90": 0.2, "positie": "A"}
        xg, xa, punten = V.per_wedstrijd(v, 50)
        self.assertAlmostEqual(xg, 0.25)
        self.assertAlmostEqual(punten, 0.25 * 6 + 0.1 * 2)


if __name__ == "__main__":
    unittest.main()
