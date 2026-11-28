"""Benutte penalty's afleiden uit de officiële CVHJ-punten.

In CVHJ levert een benutte penalty 4 punten op IN PLAATS VAN de goalpunten
(bevestigd met de puntenopbouw van Weghorst in de CVHJ-app: 6 goals × 6 en
3 penaltygoals × 4, waar onze bron 9 goals telt). Onze bron (Eredivisie
Fantasy) telt een benutte penalty als gewone goal en zegt niet welke goals
penalty's waren.

Uit de export van de CVHJ-spelerslijst weten we per speler het officiële
totaal. Het verschil met onze eigen telling komt vrijwel altijd van:
- benutte penalty's: per penalty (goalpunten − 4) te veel bij ons
  (K 8, V 6, M 4, A 2), en
- assists die CVHJ (dataleverancier Gracenote) niet telt en onze bron (Opta)
  wel: per assist de assistpunten te veel bij ons.

Per speler zoeken we het aantal penalty's p (≤ goals) en niet-getelde assists
q (≤ assists) dat het verschil precies verklaart. Zijn er meer oplossingen (bij
aanvallers kosten een penalty en een assist allebei 2 punten), dan kiezen we
de aannemelijkste: weinig niet-getelde assists, en penalty's bij voorkeur bij
de vaste penaltynemer van de club (wie een penalty miste, of bij wie het
verschil alleen met penalty's te verklaren is).

Het resultaat (data/penalties.csv) gebruiken de verwachte punten: het deel van
de verwachte goals van een penaltynemer dat uit penalty's komt, levert 4
punten op in plaats van de goalpunten.
"""

import csv
from pathlib import Path

from . import spelregels as R

PAD = Path(__file__).resolve().parent.parent / "data" / "penalties.csv"
KOLOMMEN = ["opta_id", "naam", "club", "positie", "goals", "penalty_goals", "assists", "assists_niet_geteld",
            "verschil_punten", "verklaard"]

# Verwacht aandeel assists dat CVHJ niet telt (alleen voor de keuze tussen oplossingen).
ASSIST_NIET_GETELD = 0.2
# Kosten van een penalty toeschrijven: vaste nemer van de club, onbekend, of
# terwijl de club al een andere nemer heeft.
KOSTEN_NEMER, KOSTEN_ONBEKEND, KOSTEN_ANDER = 0.2, 1.0, 2.0


def winst_per_penalty(positie):
    """Hoeveel punten onze telling per benutte penalty te hoog is."""
    return R.PUNTEN["goal"][positie] - R.PUNTEN["penalty"][positie]


def oplossingen(verschil, positie, goals, assists):
    """Alle (penalty's, niet-getelde assists) die het verschil precies verklaren.
    verschil = officiële punten − eigen punten."""
    pp, pa = winst_per_penalty(positie), R.PUNTEN["assist"][positie]
    return [(p, q) for p in range(goals + 1) for q in range(assists + 1) if -(p * pp + q * pa) == verschil]


def kies(opl, assists, kosten_pen):
    def kosten(o):
        p, q = o
        e = ASSIST_NIET_GETELD * assists
        return (q - e) ** 2 / (e + 0.5) + kosten_pen * p
    return min(opl, key=lambda o: (kosten(o), o[0])) if opl else None


def afleiden(spelers):
    """spelers: dicts met opta_id, club, positie, goals, assists, gemist (penalty's gemist)
    en verschil (officieel − eigen, of None). Geeft {opta_id: rij voor penalties.csv}."""
    # Eerste ronde: wie is zeker de nemer van zijn club?
    nemer = {}
    for s in spelers:
        if s.get("verschil") is None:
            continue
        opl = oplossingen(s["verschil"], s["positie"], s["goals"], s["assists"])
        zeker_pen = opl and all(p > 0 for p, _ in opl)
        if s.get("gemist", 0) > 0 or zeker_pen:
            nemer.setdefault(s["club"], set()).add(s["opta_id"])
    uit = {}
    for s in spelers:
        if s.get("verschil") is None:
            continue
        opl = oplossingen(s["verschil"], s["positie"], s["goals"], s["assists"])
        club = nemer.get(s["club"], set())
        k = KOSTEN_NEMER if s["opta_id"] in club else KOSTEN_ANDER if club else KOSTEN_ONBEKEND
        keuze = kies(opl, s["assists"], k)
        p, q = keuze if keuze else (0, 0)
        uit[s["opta_id"]] = {
            "opta_id": s["opta_id"], "naam": s.get("naam", ""), "club": s["club"], "positie": s["positie"],
            "goals": s["goals"], "penalty_goals": p, "assists": s["assists"], "assists_niet_geteld": q,
            "verschil_punten": s["verschil"], "verklaard": "ja" if keuze else "nee",
        }
    return uit


def schrijf(rijen, pad=PAD):
    with open(pad, "w", newline="", encoding="utf-8-sig") as f:
        w = csv.DictWriter(f, fieldnames=KOLOMMEN, delimiter=";", extrasaction="ignore")
        w.writeheader()
        for r in sorted(rijen, key=lambda r: (r["club"], r["naam"])):
            w.writerow(r)


def lees(pad=PAD):
    """{opta_id: (penalty_goals, goals)} voor spelers met minstens één benutte penalty."""
    try:
        with open(pad, newline="", encoding="utf-8-sig") as f:
            rijen = list(csv.DictReader(f, delimiter=";"))
    except OSError:
        return {}
    uit = {}
    for r in rijen:
        try:
            p, g = int(r["penalty_goals"]), int(r["goals"])
        except (KeyError, ValueError):
            continue
        if p > 0:
            uit[str(r["opta_id"])] = (p, g)
    return uit


def aandeel(penalty_goals, goals):
    """Deel van de toekomstige goals dat uit penalty's komt (iets voorzichtig:
    één extra gewone goal erbij, zodat een kleine steekproef niet doorslaat)."""
    return penalty_goals / (goals + 1) if goals >= 0 else 0.0


def goalpunten(positie, aandeel_pen):
    """Gemiddelde punten per verwachte goal, met penalty's à 4 punten."""
    P = R.PUNTEN
    return (1 - aandeel_pen) * P["goal"][positie] + aandeel_pen * P["penalty"][positie]
