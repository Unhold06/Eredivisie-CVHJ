import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import ophalen  # noqa: E402
import terugblik  # noqa: E402

NU = datetime(2026, 12, 7, 13, 0, tzinfo=timezone.utc)


def fx(**k):
    basis = {"event": 15, "kickoff_time": "2026-12-06T15:45:00Z", "started": True, "finished": False,
             "finished_provisional": False, "minutes": 0, "team_h_score": None, "team_a_score": None}
    basis.update(k)
    return basis


class TestAfgelast(unittest.TestCase):
    def test_herkennen(self):
        self.assertTrue(ophalen.is_afgelast(fx(), NU))  # aftrap ruim voorbij, 0 minuten, geen uitslag
        self.assertTrue(ophalen.is_afgelast(fx(event=None, kickoff_time=None), NU))  # nog geen nieuwe datum
        self.assertFalse(ophalen.is_afgelast(fx(finished_provisional=True, minutes=90, team_h_score=1), NU))
        self.assertFalse(ophalen.is_afgelast(fx(minutes=30, team_h_score=0), NU))  # bezig
        self.assertFalse(ophalen.is_afgelast(fx(kickoff_time="2026-12-07T12:30:00Z"), NU))  # net begonnen
        self.assertFalse(ophalen.is_afgelast(fx(kickoff_time="2026-12-20T12:30:00Z", started=False), NU))

    def test_ronde_sluit_ondanks_afgelaste_wedstrijd(self):
        rondes = [{"ronde": "15", "afgelopen": "False"}]
        w = [{"ronde": "15", "afgelopen": "True", "afgelast": "False", "thuis": "A", "uit": "B"},
             {"ronde": "15", "afgelopen": "False", "afgelast": "True", "thuis": "C", "uit": "D"},
             {"ronde": "", "afgelopen": "False", "afgelast": "True", "thuis": "E", "uit": "F"}]
        afgelopen, voorlopig = terugblik.gespeelde_rondes(rondes, w)
        self.assertEqual(afgelopen, {15})
        self.assertEqual(terugblik.afgelast_zonder_wedstrijd(w), {(15, "C"), (15, "D")})


if __name__ == "__main__":
    unittest.main()
