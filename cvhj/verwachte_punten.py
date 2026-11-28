"""Verwachte CVHJ-punten per speler per wedstrijd, met de tegenstander erbij.

Bouwt voort op cvhj/verwachting.py (xG90, xA90, verwachte minuten) en het
uitslagenmodel (cvhj/uitslagen.py). Per speler en per nog te spelen wedstrijd:

- Minuten: verwachte minuten, voor de eerstvolgende ronde vermenigvuldigd met de
  kans om te spelen uit de bron. Voor latere rondes gaan we uit van een fitte
  speler, behalve bij een status die niet "a" (beschikbaar) is: dan geldt die
  kans ook voor latere rondes (voorzichtige aanname).
- Kans dat hij speelt: hoe vaak hij de laatste rondes minuten maakte,
  gekalibreerd met een terugtoets (zie SPEELKANS_BASIS/SPEELKANS_SCHAAL):
  wie de laatste rondes altijd speelde, speelt in de praktijk ~91% van de
  wedstrijden (blessures, schorsingen, rotatie), wie nooit speelde nog ~7%.
- Goals en assists: xG90 en xA90 maal minuten/90, maal de tegenstanderfactor.
  Die factor is: verwachte goals van zijn team in deze wedstrijd gedeeld door
  wat zijn team gemiddeld tegen een gemiddelde tegenstander maakt. Thuis tegen
  een zwakke verdediging is dus meer dan 1.
- Winst en gelijkspel: kans uit het uitslagenmodel, maal de kans dat hij speelt.
- Clean sheet: kans dat de tegenstander niet scoort, geschaald naar de minuten
  die hij op het veld staat (alleen K en V krijgen er punten voor).
- Reddingen (keeper): reddingen per 90 uit eigen historie, maal hoe sterk de
  aanval van de tegenstander is; 1 punt per 5 reddingen.
- Kaarten: gele en rode kaarten per 90 uit eigen historie (met regressie naar
  het gemiddelde), maal de punten.
- Penalty's: een benutte penalty levert in CVHJ 4 punten op in plaats van de
  goalpunten. Voor penaltynemers (afgeleid uit de officiële punten, zie
  cvhj/penalties.py) telt het deel van hun verwachte goals dat uit penalty's
  komt daarom voor 4 punten.
"""

import json
import math
from collections import defaultdict
from pathlib import Path

from . import penalties as PEN
from . import spelregels as R

# Regressie voor kaarten en reddingen (denkbeeldige minuten op het gemiddelde).
PRIOR_MINUTEN_KAARTEN = 900
PRIOR_MINUTEN_REDDINGEN = 900
SPEELKANS_RONDES = 5
# Kalibratie van de speelkans: kans = BASIS + SCHAAL × (aandeel gespeelde rondes).
# Terugtoets 28 nov 2026 (rondes 5-14, 5.476 speler-wedstrijden, alleen data van
# vóór elke ronde): 1,0 speelde echt in 91%, 0 in 6-7%.
SPEELKANS_BASIS = 0.07
SPEELKANS_SCHAAL = 0.84


def _getal(x):
    if x in (None, ""):
        return 0.0
    return float(str(x).replace(",", "."))


def speler_tempo(speler_wedstrijden):
    """Per opta_id: kaarten per 90, reddingen per 90 en kans om minuten te maken."""
    per = defaultdict(list)
    for w in speler_wedstrijden:
        per[str(w["opta_id"])].append(w)
    tot = defaultdict(float)
    for w in speler_wedstrijden:
        m = _getal(w["minuten"])
        if m <= 0:
            continue
        tot["min"] += m
        tot["geel"] += _getal(w["geel"])
        tot["rood"] += _getal(w["rood"])
        if w["positie"] == "K":
            tot["kmin"] += m
            tot["red"] += _getal(w["reddingen"])
    gem_geel = 90 * tot["geel"] / tot["min"] if tot["min"] else 0.15
    gem_rood = 90 * tot["rood"] / tot["min"] if tot["min"] else 0.01
    gem_red = 90 * tot["red"] / tot["kmin"] if tot["kmin"] else 2.5

    laatste = max((int(w["ronde"]) for w in speler_wedstrijden), default=0)
    uit = {}
    for opta, rijen in per.items():
        m = sum(_getal(w["minuten"]) for w in rijen)
        geel = sum(_getal(w["geel"]) for w in rijen)
        rood = sum(_getal(w["rood"]) for w in rijen)
        km = sum(_getal(w["minuten"]) for w in rijen if w["positie"] == "K")
        red = sum(_getal(w["reddingen"]) for w in rijen if w["positie"] == "K")
        k, kr = PRIOR_MINUTEN_KAARTEN, PRIOR_MINUTEN_REDDINGEN
        recent = defaultdict(float)
        for w in rijen:
            if int(w["ronde"]) > laatste - SPEELKANS_RONDES:
                recent[int(w["ronde"])] += _getal(w["minuten"])
        gespeeld = sum(1 for v in recent.values() if v > 0)
        uit[opta] = {
            "geel90": 90 * (geel + gem_geel * k / 90) / (m + k),
            "rood90": 90 * (rood + gem_rood * k / 90) / (m + k),
            "reddingen90": 90 * (red + gem_red * kr / 90) / (km + kr),
            "speelkans": SPEELKANS_BASIS + SPEELKANS_SCHAAL * gespeeld / len(recent) if recent else 0.0,
        }
    return uit


def punten_reddingen(verwacht):
    """Verwachte punten voor reddingen (1 per 5) bij Poisson(verwacht) reddingen."""
    if verwacht <= 0:
        return 0.0
    e, cum = 0.0, 0.0
    for n in range(0, int(verwacht * 3) + 30):
        p = math.exp(n * math.log(verwacht) - verwacht - math.lgamma(n + 1))
        e += (n // 5) * p
        cum += p
        if cum > 0.99999:
            break
    return e


IJKING = Path(__file__).resolve().parent.parent / "data" / "cvhj_ijking.json"


def assist_factor():
    """Hoeveel van de Fantasy-assists CVHJ als assist telt. Wordt bij elke
    import van de officiële spelerslijst opnieuw bepaald (scripts/cvhj_import.py
    schrijft data/cvhj_ijking.json). Zonder ijking: 1."""
    try:
        f = float(json.loads(IJKING.read_text(encoding="utf-8"))["assist_factor"])
        return min(1.0, max(0.5, f))
    except (OSError, ValueError, KeyError, TypeError):
        return 1.0


ASSIST_FACTOR = assist_factor()

# Benutte penalty's per speler: {opta_id: (penalty_goals, goals)}.
PENALTIES = PEN.lees()


def penalty_aandeel(opta_id):
    p = PENALTIES.get(str(opta_id))
    return PEN.aandeel(*p) if p else 0.0


def wedstrijd_punten(v, tempo, team_verw, team_gem, tegen_verw, tegen_gem,
                     kans_winst, kans_gelijk, kans_cs, kans_spelen):
    """Verwachte CVHJ-punten van één speler in één wedstrijd.

    v: rij uit verwachting (xg90, xa90, verwachte_minuten, positie).
    team_verw/team_gem: verwachte goals van zijn team nu / tegen een gemiddelde tegenstander.
    tegen_verw/tegen_gem: hetzelfde voor de tegenstander (voor reddingen).
    kans_spelen: 0-1, vermenigvuldigt de verwachte minuten.
    """
    P = R.PUNTEN
    pos = v["positie"]
    minuten = _getal(v["verwachte_minuten"]) * kans_spelen
    speelkans = min(1.0, tempo.get("speelkans", 1.0 if minuten else 0.0) * kans_spelen)
    if minuten <= 0 or speelkans <= 0:
        return {"minuten": 0.0, "speelkans": 0.0, "xg": 0.0, "xa": 0.0, "kans_cs": 0.0, "punten": 0.0, "opbouw": {}}
    min_per_keer = min(90.0, minuten / speelkans)
    factor = team_verw / team_gem if team_gem else 1.0
    xg = _getal(v["xg90"]) * minuten / 90 * factor
    # Assists: de bron telt ruimer dan CVHJ; geijkt op de officiële punten.
    xa = _getal(v["xa90"]) * minuten / 90 * factor * ASSIST_FACTOR
    # Clean sheet: CVHJ kijkt naar de hele wedstrijd van de ploeg (zie
    # spelregels.CLEAN_SHEET_HELE_WEDSTRIJD), dus speelkans × kans op 0 tegen.
    if R.CLEAN_SHEET_HELE_WEDSTRIJD:
        cs = speelkans * kans_cs
    else:
        lam_tegen = -math.log(max(kans_cs, 1e-9))
        cs = speelkans * math.exp(-lam_tegen * min_per_keer / 90)
    o = {
        "goals": xg * PEN.goalpunten(pos, penalty_aandeel(v.get("opta_id"))),
        "assists": xa * P["assist"][pos],
        "winst": speelkans * kans_winst * P["winst"][pos],
        "gelijk": speelkans * kans_gelijk * P["gelijk"][pos],
        "clean_sheet": cs * P["clean_sheet"][pos],
        "kaarten": minuten / 90 * (tempo.get("geel90", 0) * P["geel"][pos] + tempo.get("rood90", 0) * P["rood"][pos]),
    }
    if pos == "K":
        red = tempo.get("reddingen90", 0) * (tegen_verw / tegen_gem if tegen_gem else 1.0)
        o["reddingen"] = speelkans * punten_reddingen(red * min_per_keer / 90) * P["per_5_reddingen"][pos]
    return {
        "minuten": minuten, "speelkans": speelkans, "xg": xg, "xa": xa, "kans_cs": cs,
        "punten": sum(o.values()), "opbouw": o,
    }
