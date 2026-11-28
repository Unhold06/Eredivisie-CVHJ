"""Inlezen van de CVHJ-spelerslijst (HTML-export) met een nagemaakte pagina."""
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import cvhj_import as I  # noqa: E402

RIJ = ('<tr><td><div><img alt="{club}"><span>{afk}</span></div><div><span>{naam}</span>'
       '<div><span>{pos}</span><span>In team</span></div></div></td>'
       '<td><span>{prijs}</span></td><td><span>{pts}</span></td><td>AZ</td></tr>')
PAGINA = ("<html><body><table><thead><tr><th>Spelers</th></tr></thead><tbody>"
          + RIJ.format(club="PSV", afk="PSV", naam="Til", pos="M", prijs="€4M", pts="85")
          + RIJ.format(club="Go Ahead Eagles", afk="GAE", naam="Tengstedt", pos="A", prijs="€1.75M", pts="72")
          + "</tbody></table><script>var x = '<tr><td>nep</td></tr>';</script></body></html>")


class TestCvhjImport(unittest.TestCase):
    def test_pagina(self):
        with tempfile.TemporaryDirectory() as d:
            pad = Path(d) / "p.htm"
            pad.write_text(PAGINA, encoding="utf-8")
            rijen = I.lees_pagina(pad)
        self.assertEqual([(r["afk"], r["naam"], r["pos"], r["prijs"], r["punten"]) for r in rijen],
                         [("PSV", "Til", "M", 4.0, 85), ("GAE", "Tengstedt", "A", 1.75, 72)])

    def test_koppelen(self):
        spelers = [
            {"opta_id": "1", "naam": "Guus Til", "korte_naam": "Til", "club": "PSV", "positie": "M", "positie_fantasy": "M"},
            {"opta_id": "2", "naam": "Søren Tengstedt", "korte_naam": "S. Tengstedt", "club": "Go Ahead Eagles",
             "positie": "M", "positie_fantasy": "M"},
        ]
        afk = {"PSV": "PSV", "GAE": "Go Ahead Eagles"}
        sp, _ = I.koppel({"afk": "PSV", "club": "PSV", "naam": "Til", "pos": "M"}, spelers, afk)
        self.assertEqual(sp["opta_id"], "1")
        sp, _ = I.koppel({"afk": "GAE", "club": "", "naam": "Tengstedt", "pos": "A"}, spelers, afk)
        self.assertEqual(sp["opta_id"], "2")
        sp, reden = I.koppel({"afk": "PSV", "club": "", "naam": "Onbekend", "pos": "A"}, spelers, afk)
        self.assertIsNone(sp)

    def test_teamcode(self):
        self.assertEqual(I.team_code(["463414", "231765"], "3-4-3"), "1.343.9xkm.4ytx")


if __name__ == "__main__":
    unittest.main()
