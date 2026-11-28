"""CVHJ-posities en -prijzen overnemen uit een HTML-export van de officiële
Coach van het Jaar-site (de spelerslijst, 20 spelers per pagina).

Gebruik:
    python scripts/cvhj_import.py pagina1.htm pagina2.htm ...
    python scripts/cvhj_import.py map/met/htm-bestanden
    python scripts/cvhj_import.py export.zip
    python scripts/cvhj_import.py --penalties   alleen penalty's en ijking opnieuw
                                                (uit data/cvhj_import.csv)

Wat het doet:
- Leest per speler club, naam, positie, prijs en CVHJ-punten uit de tabel.
- Koppelt elke speler aan onze spelers (data/spelers.csv) op club + naam.
- Zet de prijs in data/prijzen.csv en, als de CVHJ-positie afwijkt van de
  bron, de positie in data/posities.csv.
- Schrijft een overzicht naar data/cvhj_import.csv (alleen afgeleide waarden),
  inclusief spelers die niet gekoppeld konden worden en het verschil tussen
  de officiële punten en onze eigen berekening.
- Leidt uit dat verschil per speler de benutte penalty's af (CVHJ geeft voor
  een benutte penalty 4 punten in plaats van de goalpunten; onze bron ziet een
  penalty als gewone goal) en schrijft die naar data/penalties.csv. Zie
  cvhj/penalties.py.
- IJkt daarna de assistfactor op het verschil dat overblijft.

De HTML-bestanden zelf horen NIET in de repository: zet ze buiten de repo
of in de map invoer/ (die negeert git).
"""

import csv
import difflib
import json
import html
import re
import sys
import unicodedata
import zipfile
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
SCHEIDING = ";"
POSITIES = {"K", "V", "M", "A"}


class SpelerTabel(HTMLParser):
    """Haalt de rijen van de spelerstabel eruit: per <tr> de tekst per <td>,
    plus de alt-tekst van het clublogo (volledige clubnaam)."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.rijen = []
        self._rij = None
        self._cel = None
        self._diepte = 0

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style"):
            self._diepte += 1
        if tag == "tr":
            self._rij = {"cellen": [], "alt": []}
        elif tag == "td" and self._rij is not None:
            self._cel = []
        elif tag == "img" and self._rij is not None:
            alt = dict(attrs).get("alt")
            if alt:
                self._rij["alt"].append(alt)

    def handle_endtag(self, tag):
        if tag in ("script", "style"):
            self._diepte = max(0, self._diepte - 1)
        if tag == "td" and self._rij is not None and self._cel is not None:
            self._rij["cellen"].append(self._cel)
            self._cel = None
        elif tag == "tr" and self._rij is not None:
            self.rijen.append(self._rij)
            self._rij = None

    def handle_data(self, data):
        if self._diepte or self._cel is None:
            return
        t = data.strip()
        if t:
            self._cel.append(t)


def _tekst(pad):
    if isinstance(pad, ZipPagina):
        return pad.read_text()
    return Path(pad).read_text(encoding="utf-8", errors="replace")


def prijs_getal(tekst):
    m = re.fullmatch(r"€\s*([\d.,]+)\s*M", tekst.strip())
    return float(m.group(1).replace(",", ".")) if m else None


def lees_pagina(pad):
    """Spelers uit één HTML-pagina: dicts met afk, club, naam, pos, prijs, punten."""
    p = SpelerTabel()
    p.feed(_tekst(pad))
    uit = []
    for r in p.rijen:
        c = r["cellen"]
        if len(c) < 3 or len(c[0]) < 3:
            continue
        afk, naam, pos = c[0][0], c[0][1], c[0][2]
        prijs = prijs_getal(c[1][0]) if c[1] else None
        if pos not in POSITIES or prijs is None:
            continue
        punten = int(c[2][0]) if c[2] and re.fullmatch(r"-?\d+", c[2][0]) else None
        pct = next((float(x[0][:-1]) for x in c[3:] if x and re.fullmatch(r"[\d.]+%", x[0])), None)
        uit.append({"afk": afk, "club": r["alt"][0] if r["alt"] else "", "naam": naam,
                    "pos": pos, "prijs": prijs, "punten": punten, "pct": pct})
    return uit


def lees_eigen_team(pad):
    """Het eigen team staat ook op de pagina (blok "Wedstrijden" met per
    wedstrijd club, positie en naam van je spelers) plus de formatie."""
    tekst = _tekst(pad)
    tekst = re.sub(r"<(script|style)[^>]*>.*?</\1>", "", tekst, flags=re.S)
    regels = [x.strip() for x in re.sub(r"<[^>]+>", "\n", tekst).split("\n") if x.strip()]
    regels = [html.unescape(x) for x in regels]
    formatie = next((x for x in regels if re.fullmatch(r"[345]-[345]-[123]", x)), None)
    try:
        a, b = regels.index("Wedstrijden"), regels.index("Eregalerij")
    except ValueError:
        return formatie, []
    deel = regels[a:b]
    team = []
    for i in range(len(deel) - 2):
        if deel[i + 1] in POSITIES and not re.match(r"\d", deel[i]) and deel[i] not in POSITIES:
            team.append({"club": deel[i], "pos": deel[i + 1], "naam": deel[i + 2]})
    return formatie, team


def team_code(ids, formatie):
    def b36(n):
        n, t = int(n), ""
        while True:
            n, r = divmod(n, 36)
            t = "0123456789abcdefghijklmnopqrstuvwxyz"[r] + t
            if n == 0:
                return t
    return ".".join(["1", formatie.replace("-", "")] + [b36(i) for i in ids])


def norm(s):
    s = unicodedata.normalize("NFKD", s or "")
    s = "".join(ch for ch in s if not unicodedata.combining(ch))
    return re.sub(r"[^a-z0-9 ]", "", s.lower().replace("-", " ")).strip()


def lees_csv(pad):
    if not pad.exists():
        return []
    with open(pad, newline="", encoding="utf-8-sig") as f:
        return list(csv.DictReader(f, delimiter=SCHEIDING))


def schrijf_csv(pad, rijen, kolommen):
    with open(pad, "w", newline="", encoding="utf-8-sig") as f:
        w = csv.DictWriter(f, fieldnames=kolommen, delimiter=SCHEIDING, extrasaction="ignore")
        w.writeheader()
        w.writerows(rijen)


def koppel(cvhj, spelers, afk_naar_club):
    """Zoek onze speler bij een CVHJ-regel. Geeft (speler, methode) of (None, reden)."""
    club = afk_naar_club.get(cvhj["afk"]) or cvhj["club"]
    kandidaten = [s for s in spelers if s["club"] == club]
    if not kandidaten:
        return None, f"club onbekend ({cvhj['afk']})"
    n = norm(cvhj["naam"])
    stappen = [
        ("korte naam", lambda s: norm(s["korte_naam"]) == n),
        ("volledige naam", lambda s: norm(s["naam"]) == n),
        ("achternaam", lambda s: norm(s["naam"]).endswith(" " + n)),
        ("deel van naam", lambda s: n and (n in norm(s["naam"]) or norm(s["korte_naam"]) in n)),
        # Andere spelling of transliteratie (Tsyhankov / Tsygankov)
        ("lijkt op naam", lambda s: difflib.SequenceMatcher(None, n, norm(s["korte_naam"])).ratio() >= 0.8
         or difflib.SequenceMatcher(None, n, norm(s["naam"]).split(" ")[-1]).ratio() >= 0.8),
    ]
    for methode, f in stappen:
        gevonden = [s for s in kandidaten if f(s)]
        if len(gevonden) == 1:
            return gevonden[0], methode
        if len(gevonden) > 1:
            # Meerdere: kies op positie als dat er één overlaat.
            op_pos = [s for s in gevonden if cvhj["pos"] in (s["positie"], s["positie_fantasy"])]
            if len(op_pos) == 1:
                return op_pos[0], methode + " + positie"
            return None, "meerdere spelers met deze naam: " + ", ".join(s["naam"] for s in gevonden)
    return None, "niet gevonden bij " + club


def penalties_en_ijking(rapport, spelers):
    """Benutte penalty's per speler afleiden (data/penalties.csv) en daarna de
    assistfactor ijken op het verschil dat overblijft (data/cvhj_ijking.json)."""
    sys.path.insert(0, str(ROOT))
    from cvhj import penalties as PEN
    gemist = {}
    pad = DATA / "speler_wedstrijden.csv"
    if pad.exists():
        for w in lees_csv(pad):
            gemist[w["opta_id"]] = gemist.get(w["opta_id"], 0) + int(float(w.get("penalty_gemist") or 0))
    per_id = {s["opta_id"]: s for s in spelers}
    invoer = []
    for r in rapport:
        s = per_id.get(r.get("opta_id"))
        if r.get("status") != "gekoppeld" or not s or r.get("cvhj_punten") in ("", None):
            continue
        invoer.append({"opta_id": s["opta_id"], "naam": s["naam"], "club": s["club"], "positie": s["positie"],
                       "goals": int(float(s.get("goals") or 0)), "assists": int(float(s.get("assists") or 0)),
                       "gemist": gemist.get(s["opta_id"], 0),
                       "verschil": int(r["cvhj_punten"]) - int(float(s.get("cvhj_punten") or 0))})
    pen = PEN.afleiden(invoer)
    PEN.schrijf(pen.values())
    n_pen = sum(r["penalty_goals"] for r in pen.values())
    print(f"Penalty's: {n_pen} benutte penalty's afgeleid bij {sum(1 for r in pen.values() if r['penalty_goals'])} spelers "
          f"(data/penalties.csv).")
    ijk = ijk_assists(rapport, spelers, pen)
    if ijk:
        (DATA / "cvhj_ijking.json").write_text(json.dumps(ijk, indent=2) + "\n", encoding="utf-8")
        print(f"IJking: CVHJ telt {ijk['assist_factor']:.0%} van de Fantasy-assists "
              f"({ijk['spelers']} spelers; {ijk['exact']} hebben exact dezelfde punten).")
    return pen, ijk


def ijk_assists(rapport, spelers, penalties=None):
    """Factor waarmee onze assists (uit de Fantasy-bron) naar CVHJ-assists gaan.

    Na de clean-sheet- en penaltycorrectie zit het verschil tussen officiële en
    eigen punten vooral in assists. Kleinste kwadraten: verschil ≈ (f - 1) ×
    eigen assistpunten, over alle gekoppelde spelers."""
    sys.path.insert(0, str(ROOT))
    from cvhj import spelregels as R
    from cvhj import penalties as PEN
    penalties = penalties or {}
    per_id = {s["opta_id"]: s for s in spelers}
    teller = noemer = exact = n = 0
    for r in rapport:
        s = per_id.get(r.get("opta_id"))
        if r.get("status") != "gekoppeld" or not s or r.get("cvhj_punten") in ("", None):
            continue
        verschil = int(r["cvhj_punten"]) - int(float(s.get("cvhj_punten") or 0))
        exact += verschil == 0
        p = penalties.get(s["opta_id"], {}).get("penalty_goals", 0)
        verschil += p * PEN.winst_per_penalty(s["positie"])
        a = int(float(s.get("assists") or 0)) * R.PUNTEN["assist"][s["positie"]]
        teller += verschil * a
        noemer += a * a
        n += 1
    if n < 300 or not noemer:
        return None
    f = round(min(1.0, max(0.5, 1 + teller / noemer)), 2)
    return {"assist_factor": f, "spelers": n, "exact": exact}


def bestanden(args):
    """HTML-bestanden uit losse bestanden, mappen of een ZIP (zoals de export
    uit de browser: pagina's met een _files-map). Uit een ZIP lezen we alleen
    de .htm/.html-bestanden, zonder iets uit te pakken."""
    uit = []
    for a in args:
        p = Path(a)
        if p.is_dir():
            uit += sorted(x for x in p.rglob("*") if x.suffix.lower() in (".htm", ".html"))
        elif p.suffix.lower() == ".zip":
            with zipfile.ZipFile(p) as z:
                for info in z.infolist():
                    if info.filename.lower().endswith((".htm", ".html")):
                        uit.append(ZipPagina(Path(info.filename).name, z.read(info).decode("utf-8", "replace")))
        else:
            uit.append(p)
    return uit


class ZipPagina:
    """Een HTML-pagina uit een ZIP, met dezelfde vorm als een Path."""

    def __init__(self, name, tekst):
        self.name, self._tekst = name, tekst

    def read_text(self, encoding="utf-8", errors="replace"):
        return self._tekst


def main(args):
    if args == ["--penalties"]:
        penalties_en_ijking(lees_csv(DATA / "cvhj_import.csv"), lees_csv(DATA / "spelers.csv"))
        return 0
    paden = bestanden(args)
    if not paden:
        print(__doc__)
        return 1
    clubs = lees_csv(DATA / "clubs.csv")
    afk_naar_club = {c["afkorting"]: c["naam"] for c in clubs}
    spelers = lees_csv(DATA / "spelers.csv")

    gelezen = {}
    for pad in paden:
        rijen = lees_pagina(pad)
        print(f"{pad.name}: {len(rijen)} spelers")
        for r in rijen:
            gelezen[(r["afk"], r["naam"])] = r  # dubbele pagina's tellen één keer

    prijzen = lees_csv(DATA / "prijzen.csv")
    prijs_rij = {r["opta_id"]: r for r in prijzen}
    posities = lees_csv(DATA / "posities.csv")
    pos_rij = {r["opta_id"]: r for r in posities}

    rapport, n_prijs, n_pos, gebruikt = [], 0, 0, {}
    for r in gelezen.values():
        sp, methode = koppel(r, spelers, afk_naar_club)
        regel = {"cvhj_club": r["afk"], "cvhj_naam": r["naam"], "cvhj_positie": r["pos"],
                 "cvhj_prijs": f"{r['prijs']:.2f}", "cvhj_punten": "" if r["punten"] is None else r["punten"],
                 "pct_coaches": "" if r.get("pct") is None else r["pct"]}
        if sp is None:
            regel.update({"status": "niet gekoppeld", "toelichting": methode})
            rapport.append(regel)
            continue
        sid = sp["opta_id"]
        if sid in gebruikt:
            regel.update({"status": "niet gekoppeld", "toelichting": f"{sp['naam']} al gekoppeld aan {gebruikt[sid]}"})
            rapport.append(regel)
            continue
        gebruikt[sid] = r["naam"]
        regel.update({"status": "gekoppeld", "toelichting": methode, "opta_id": sid, "naam": sp["naam"],
                      "eigen_punten": sp.get("cvhj_punten", ""),
                      "verschil_punten": "" if r["punten"] is None or not sp.get("cvhj_punten")
                      else r["punten"] - int(float(sp["cvhj_punten"]))})
        # Prijs
        pr = prijs_rij.get(sid)
        if pr is None:
            pr = {"opta_id": sid, "naam": sp["naam"], "club": sp["club"], "positie": sp["positie"], "prijs": ""}
            prijzen.append(pr)
            prijs_rij[sid] = pr
        oud_prijs = (pr.get("prijs") or "").strip().replace(",", ".")
        if not oud_prijs or abs(float(oud_prijs) - r["prijs"]) > 1e-9:
            n_prijs += 1
        pr["prijs"] = f"{r['prijs']:.2f}"
        # Positie: alleen vastleggen als CVHJ afwijkt van de bron (Fantasy)
        if r["pos"] != sp["positie_fantasy"]:
            if pos_rij.get(sid, {}).get("positie") != r["pos"]:
                n_pos += 1
            pos_rij[sid] = {"opta_id": sid, "naam": sp["naam"], "positie": r["pos"]}
        elif sid in pos_rij:
            del pos_rij[sid]  # handmatige afwijking klopt niet meer met CVHJ
            n_pos += 1
        regel["positie_aangepast"] = "ja" if r["pos"] != sp["positie_fantasy"] else ""
        rapport.append(regel)

    schrijf_csv(DATA / "prijzen.csv", prijzen, ["opta_id", "naam", "club", "positie", "prijs"])
    schrijf_csv(DATA / "posities.csv", sorted(pos_rij.values(), key=lambda r: r["naam"]), ["opta_id", "naam", "positie"])
    # Overzicht samenvoegen met eerdere imports (andere pagina's blijven staan)
    oud = {(r["cvhj_club"], r["cvhj_naam"]): r for r in lees_csv(DATA / "cvhj_import.csv")}
    for r in rapport:
        oud[(r["cvhj_club"], r["cvhj_naam"])] = r
    kol = ["status", "cvhj_club", "cvhj_naam", "cvhj_positie", "cvhj_prijs", "cvhj_punten", "pct_coaches", "opta_id", "naam",
           "positie_aangepast", "eigen_punten", "verschil_punten", "toelichting"]
    schrijf_csv(DATA / "cvhj_import.csv", sorted(oud.values(), key=lambda r: (r["status"] != "niet gekoppeld", r["cvhj_club"], r["cvhj_naam"])), kol)

    # Eigen team (uit de eerste pagina waarop het staat) als deellink
    naam_club = {c["naam"]: c["afkorting"] for c in clubs}
    for pad in paden:
        formatie, team = lees_eigen_team(pad)
        if formatie and len(team) == 15:
            ids = []
            for t in team:
                sp, _ = koppel({"afk": naam_club.get(t["club"], ""), "club": t["club"], "naam": t["naam"], "pos": t["pos"]},
                               spelers, afk_naar_club)
                if sp:
                    ids.append(sp["opta_id"])
                else:
                    print(f"  eigen team: {t['naam']} ({t['club']}) niet gekoppeld")
            print(f"Eigen team ({formatie}, {len(ids)} spelers), open in de webapp:")
            print(f"  https://unhold06.github.io/Eredivisie-CVHJ/#team={team_code(ids, formatie)}")
            break

    penalties_en_ijking(list(oud.values()), spelers)

    niet = [r for r in rapport if r["status"] != "gekoppeld"]
    print(f"Gekoppeld: {len(rapport) - len(niet)} van {len(rapport)}. Prijzen gewijzigd: {n_prijs}. Posities gewijzigd: {n_pos}.")
    for r in niet:
        print(f"  niet gekoppeld: {r['cvhj_club']} {r['cvhj_naam']} ({r['toelichting']})")
    print("Overzicht: data/cvhj_import.csv")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
