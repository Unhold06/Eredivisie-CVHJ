import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import carriere as C  # noqa: E402


def tm(pid, name, first, last, club, last_season="2025"):
    return {"player_id": pid, "name": name, "first_name": first, "last_name": last,
            "current_club_id": club, "last_season": last_season}


def tm_index(spelers):
    index = {}
    for p in spelers:
        for w in set(C.norm(p["name"]).split()[-1:] + C.norm(p["last_name"]).split()[-1:]):
            index.setdefault(w, []).append(p)
    return index


def speler(first, second, web, known=""):
    return {"first_name": first, "second_name": second, "web_name": web, "known_name": known}


class TestCarriere(unittest.TestCase):
    clubs = {"1": "Go Ahead Eagles", "2": "Feyenoord Rotterdam", "3": "Brøndby IF", "4": "SC Heerenveen"}

    def test_norm(self):
        self.assertEqual(C.norm("Søren  Tengstedt"), "soren tengstedt")
        self.assertEqual(C.norm("Mateo Chávez"), "mateo chavez")

    def test_seizoen(self):
        self.assertEqual(C.seizoen("2025-03-01"), "2024/25")
        self.assertEqual(C.seizoen("2025-08-10"), "2025/26")

    def test_club_alias(self):
        self.assertTrue(C.club_past("Go Ahead Eagles", "Go Ahead Eagles"))
        self.assertTrue(C.club_past("SC Heerenveen", "sc Heerenveen"))
        self.assertTrue(C.club_past("NEC Nijmegen", "N.E.C."))
        self.assertFalse(C.club_past("Feyenoord Rotterdam", "Go Ahead Eagles"))

    def test_twee_tengstedts(self):
        alle = [tm("10", "Casper Tengstedt", "Casper", "Tengstedt", "2"),
                tm("11", "Søren Tengstedt", "Søren", "Tengstedt", "1")]
        idx = tm_index(alle)
        g, methode, _ = C.koppel(speler("Søren", "Tengstedt", "Tengstedt"), "Go Ahead Eagles", idx, self.clubs)
        self.assertEqual((g["player_id"], methode), ("11", "naam+club"))
        g, _, _ = C.koppel(speler("Casper", "Tengstedt", "Tengstedt"), "Feyenoord", idx, self.clubs)
        self.assertEqual(g["player_id"], "10")

    def test_zomertransfer(self):
        idx = tm_index([tm("20", "Jacob Trenskow", "Jacob", "Trenskow", "3")])
        g, methode, _ = C.koppel(speler("Jacob", "Trenskow", "Trenskow"), "sc Heerenveen", idx, self.clubs)
        self.assertEqual(methode, "naam (andere club)")

    def test_twijfel_zonder_club(self):
        idx = tm_index([tm("30", "Jan de Jong", "Jan", "de Jong", "3"),
                        tm("31", "Jan de Jong", "Jan", "de Jong", "3")])
        g, methode, kand = C.koppel(speler("Jan", "de Jong", "De Jong"), "Ajax", idx, self.clubs)
        self.assertIsNone(g)
        self.assertEqual((methode, len(kand)), ("twijfel", 2))

    def test_zelfde_naam_andere_club_met_naamgenoten(self):
        idx = tm_index([tm("40", "Sekou Sylla", "Sekou", "Sylla", "3"),
                        tm("41", "Salimo Sylla", "Salimo", "Sylla", "3")])
        g, methode, _ = C.koppel(speler("Sékou", "Sylla", "Sylla"), "ADO Den Haag", idx, self.clubs)
        self.assertEqual((g["player_id"], methode), ("40", "naam (andere club)"))

    def test_web_name_als_volledige_naam(self):
        idx = tm_index([tm("50", "Marcos Leonardo", "Marcos", "Leonardo", "3")])
        g, methode, _ = C.koppel(speler("Marcos Leonardo", "Santos Almeida", "Marcos Leonardo"), "Ajax", idx, self.clubs)
        self.assertEqual(g["player_id"], "50")

    def test_andere_voornaam_geen_deelmatch(self):
        idx = tm_index([tm("60", "Arjen van der Heide", "Arjen", "van der Heide", "3")])
        g, _, _ = C.koppel(speler("Wiebe", "van der Heide", "Van der Heide"), "SC Cambuur", idx, self.clubs)
        self.assertIsNone(g)

    def test_deelmatch_met_extra_voornaam(self):
        idx = tm_index([tm("70", "Marc-André ter Stegen", "Marc-André", "ter Stegen", "3")])
        g, methode, _ = C.koppel(speler("Marc", "ter Stegen", "Ter Stegen"), "Ajax", idx, self.clubs)
        self.assertEqual(methode, "naam deels (andere club), controleren")


if __name__ == "__main__":
    unittest.main()
