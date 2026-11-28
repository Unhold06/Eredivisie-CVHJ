import unittest

from cvhj.punten import bereken


def wedstrijd(**kw):
    basis = dict(minutes=90, goals_scored=0, assists=0, goals_conceded=0, saves=0,
                 yellow_cards=0, red_cards=0, penalties_saved=0, penalties_missed=0,
                 was_home=True, team_h_score=2, team_a_score=0)
    basis.update(kw)
    return basis


class TestPunten(unittest.TestCase):
    def test_keeper_winst_clean_sheet_reddingen(self):
        totaal, delen = bereken("K", wedstrijd(saves=11))
        self.assertEqual(delen, {"winst": 3, "clean_sheet": 5, "reddingen": 2})
        self.assertEqual(totaal, 10)

    def test_aanvaller_uit_gelijk_goal_assist(self):
        w = wedstrijd(was_home=False, team_h_score=1, team_a_score=1,
                      goals_conceded=1, goals_scored=1, assists=1)
        self.assertEqual(bereken("A", w)[0], 1 + 6 + 2)

    def test_tweede_geel(self):
        _, delen = bereken("V", wedstrijd(yellow_cards=1, red_cards=1, goals_conceded=1, team_a_score=1))
        self.assertEqual(delen, {"geel": -3, "tweede_geel": -3, "winst": 3})

    def test_bankzitter_alleen_kaart(self):
        totaal, delen = bereken("M", wedstrijd(minutes=0, yellow_cards=1))
        self.assertEqual(totaal, -3)
        self.assertEqual(delen, {"geel": -3})

    def test_clean_sheet_telt_hele_wedstrijd(self):
        # Invaller na de tegengoal: geen clean sheet (ploeg kreeg een goal).
        _, delen = bereken("V", wedstrijd(minutes=20, goals_conceded=0, team_a_score=1))
        self.assertNotIn("clean_sheet", delen)
        # Invaller bij 0 tegengoals in de hele wedstrijd: wel clean sheet.
        _, delen = bereken("V", wedstrijd(minutes=20, goals_conceded=0))
        self.assertEqual(delen.get("clean_sheet"), 3)

    def test_verlies_geen_punten(self):
        w = wedstrijd(was_home=True, team_h_score=0, team_a_score=1, goals_conceded=1)
        self.assertEqual(bereken("V", w)[0], 0)


if __name__ == "__main__":
    unittest.main()
