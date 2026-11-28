"""Spelregels van Coach van het Jaar (klassiek), seizoen 2026/27.

Alles wat met de CVHJ-regels te maken heeft staat hier op één plek, zodat het
makkelijk aan te passen is als de regels of onze aannames veranderen.
"""

# Posities zoals de bron (Eredivisie Fantasy) ze nummert: element_type 1..4.
POSITIES = {1: "K", 2: "V", 3: "M", 4: "A"}
POSITIE_NAAM = {"K": "Keeper", "V": "Verdediger", "M": "Middenvelder", "A": "Aanvaller"}

# Selectie
SELECTIE_GROOTTE = 15
BASIS = 11
MAX_PER_CLUB = 1
BUDGET_MLN = 32.0
# (verdedigers, middenvelders, aanvallers); altijd 1 keeper
FORMATIES = {
    "3-4-3": (3, 4, 3),
    "4-3-3": (4, 3, 3),
    "4-4-2": (4, 4, 2),
    "3-5-2": (3, 5, 2),
    "5-3-2": (5, 3, 2),
}
RESERVE_FACTOR = 0.5  # reserve die niet invalt telt voor de helft

# Periodes: periode -> (eerste ronde, laatste ronde)
PERIODES = {
    1: (1, 4),
    2: (5, 8),
    3: (9, 12),
    4: (13, 17),
    5: (18, 21),
    6: (22, 25),
    7: (26, 29),
    8: (30, 34),
}
TRANSFERS_PER_RONDE = 1
TRANSFERS_NIEUWE_PERIODE = 3

# Puntentabel per positie
PUNTEN = {
    "winst": {"K": 3, "V": 3, "M": 3, "A": 3},
    "gelijk": {"K": 1, "V": 1, "M": 1, "A": 1},
    "goal": {"K": 12, "V": 10, "M": 8, "A": 6},
    "penalty": {"K": 4, "V": 4, "M": 4, "A": 4},
    "penalty_mis": {"K": -2, "V": -2, "M": -2, "A": -2},
    "penalty_stop": {"K": 4, "V": 4, "M": 4, "A": 4},
    "assist": {"K": 5, "V": 4, "M": 3, "A": 2},
    "clean_sheet": {"K": 5, "V": 3, "M": 0, "A": 0},
    "per_5_reddingen": {"K": 1, "V": 0, "M": 0, "A": 0},
    "geel": {"K": -3, "V": -3, "M": -3, "A": -3},
    "tweede_geel": {"K": -3, "V": -3, "M": -3, "A": -3},
    "rood": {"K": -8, "V": -8, "M": -8, "A": -8},
}

# --- Aannames (de bron levert deze details niet; controleer en pas aan) ---

# Clean sheet: telt de wedstrijd van de hele ploeg (0 tegengoals in de hele
# wedstrijd), niet alleen de minuten dat de speler op het veld stond. Geijkt op
# de officiële CVHJ-punten van 528 spelers (28 nov 2026): met de hele ploeg
# kloppen 438 spelers precies, met "alleen op het veld" 362. Ook een invaller
# krijgt de clean sheet, mits hij minimaal CLEAN_SHEET_MIN_MINUTEN speelde.
CLEAN_SHEET_HELE_WEDSTRIJD = True
CLEAN_SHEET_MIN_MINUTEN = 1

# De bron registreert een 2e gele kaart als 1 geel + 1 rood. Staat er in één
# wedstrijd zowel geel als rood, dan tellen we dat als geel + 2e geel
# (in plaats van geel + rood).
GEEL_EN_ROOD_IS_TWEEDE_GEEL = True


def periode_van_ronde(ronde):
    for p, (start, eind) in PERIODES.items():
        if start <= ronde <= eind:
            return p
    return None


# --- Prijsschatting ---
# CVHJ-prijzen staan niet in de bron. Voor spelers zonder ingevoerde prijs
# schatten we die uit de Eredivisie Fantasy-startprijs. Gefit op 11 echte
# prijzen (28 nov 2026): de fout kan oplopen tot €0,50M, dus voer de prijzen
# van spelers die je echt overweegt zelf in.
PRIJS_MIN = 1.0
PRIJS_MAX = 4.5
PRIJS_STAP = 0.25
PRIJS_SCHATTING_A = 0.14
PRIJS_SCHATTING_B = 0.29


def schat_prijs(fantasy_startprijs):
    ruw = PRIJS_SCHATTING_A + PRIJS_SCHATTING_B * fantasy_startprijs
    afgerond = round(ruw / PRIJS_STAP) * PRIJS_STAP
    return min(PRIJS_MAX, max(PRIJS_MIN, afgerond))
