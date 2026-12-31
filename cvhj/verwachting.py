"""Eigen "verwachte goals" en "verwachte assists" per speler, zonder schotdata.

Echte xG (Opta, Sportmonks) geeft elk schot een kans op een goal op basis van
afstand, hoek en type kans. Die schotdata is niet gratis. Dit model schat
daarom de *onderliggende* scorings- en assistkans per 90 minuten uit wat we
wel hebben: goals, assists en minuten.

Hoe het werkt, per speler:

1. Lopend seizoen: goals, assists en minuten per wedstrijd, waarbij recente
   wedstrijden zwaarder wegen (halfwaardetijd HALFWAARDE_RONDES).
2. Vorige seizoenen (als data/carriere/carriere_seizoenen.csv er is): alleen
   nationale competities, met een lager gewicht per seizoen terug in de tijd
   (SEIZOEN_GEWICHT) en gecorrigeerd voor de sterkte van de competitie
   (COMPETITIE_FACTOR). Hoe meer minuten een speler dit seizoen maakt, hoe
   minder vorige seizoenen meetellen (CARRIERE_AFNAME_MINUTEN).
3. Regressie naar het gemiddelde van de positie: we tellen PRIOR_MINUTEN
   "denkbeeldige" minuten op het positiegemiddelde erbij. Wie weinig speelt,
   blijft dicht bij het gemiddelde; wie veel speelt, krijgt vooral zijn eigen
   cijfer. Zo krijgt een verdediger met 1 goal in 90 minuten geen 1,0 per 90.

   xG90 = (gewogen goals + prior per 90 * PRIOR_MINUTEN / 90)
          / (gewogen minuten + PRIOR_MINUTEN) * 90

Goals zijn inclusief penalty's: de bron maakt geen onderscheid. Eigen goals
tellen niet mee.

De parameters zijn gekozen met een terugtoets (scripts/verwachting.py --toets):
voorspellen met rondes 1-7 en 1-10, controleren op de rondes daarna (28 nov
2026). Uitkomst: veel regressie werkt het best, en vorige seizoenen helpen het
meest. De competitiefactoren maakten in die toets bijna geen verschil, omdat
weinig spelers uit het buitenland komen; ze zijn dus een ruwe aanname.
"""

from collections import defaultdict

from . import spelregels as R

# --- Parameters (aannames, aan te passen) ---

# Na hoeveel speelrondes telt een wedstrijd nog maar half mee.
# 40 (was 10): terugtoets 31 dec 2026 (rondes 6-17). Met 10 kromp dit seizoen
# zo snel dat vorige seizoenen zwaarder telden dan het lopende seizoen.
HALFWAARDE_RONDES = 40

# Hoeveel minuten op het positiegemiddelde we bij elke speler optellen.
# Goals zijn zeldzamer dan het lijkt, dus flink wat regressie.
PRIOR_MINUTEN = {"goals": 1000, "assists": 1700}

# Gewicht van een minuut uit een vorig seizoen ten opzichte van een minuut uit
# het lopende seizoen. Index 0 = vorig seizoen, 1 = twee seizoenen terug, enz.
SEIZOEN_GEWICHT = [1.0, 0.5, 0.25]

# Maximaal aantal (gewogen) minuten dat vorige seizoenen mogen inbrengen, zodat
# een oud topseizoen het lopende seizoen niet overstemt.
MAX_CARRIERE_MINUTEN = 3000

# Vorige seizoenen tellen minder mee naarmate een speler dit seizoen meer
# minuten maakt: factor = K / (K + minuten dit seizoen). Na K minuten (zo'n 10
# volle wedstrijden) telt de carrière nog half. Terugtoets 31 dec 2026 (rondes
# 6-17, samen met halfwaarde 40 en minder regressie): iets beter dan 1800.
CARRIERE_AFNAME_MINUTEN = 900

# Competitiesterkte: een goal per 90 in deze competitie is ongeveer zoveel
# waard in de Eredivisie. Ruwe schatting (aanname), gebaseerd op de
# gebruikelijke rangorde van competities. Onbekende competities: STANDAARD.
COMPETITIE_FACTOR = {
    "NL1": 1.0,   # Eredivisie
    "GB1": 1.35,  # Premier League
    "ES1": 1.3,   # LaLiga
    "L1": 1.3,    # Bundesliga
    "IT1": 1.3,   # Serie A
    "FR1": 1.2,   # Ligue 1
    "PO1": 1.05,  # Liga Portugal
    "BE1": 0.95,  # Jupiler Pro League
    "TR1": 0.95,  # Süper Lig
    "SC1": 0.85,  # Scottish Premiership
    "DK1": 0.85,  # Superliga
    "GR1": 0.85,  # Super League Griekenland
    "UKR1": 0.8,
    "RU1": 0.9,
}
COMPETITIE_FACTOR_STANDAARD = 0.75

HUIDIG_SEIZOEN = "2026/27"

# Verwachte minuten: gewogen gemiddelde van de laatste rondes.
MINUTEN_LAATSTE_RONDES = 5
MINUTEN_HALFWAARDE = 2

# Vanaf hoeveel minuten een wedstrijd als "basisplaats" telt (de bron levert
# geen basisopstelling).
BASIS_MINUTEN = 60


def _getal(x):
    if x in (None, ""):
        return 0.0
    return float(str(x).replace(",", "."))


def recentheid(ronde, laatste_ronde, halfwaarde=None):
    h = halfwaarde or HALFWAARDE_RONDES
    return 0.5 ** (max(0, laatste_ronde - ronde) / h)


def positie_gemiddelden(wedstrijden):
    """Goals en assists per 90 per positie over alle wedstrijden (ongewogen)."""
    som = defaultdict(lambda: [0.0, 0.0, 0.0])
    for w in wedstrijden:
        m = _getal(w["minuten"])
        if m <= 0:
            continue
        s = som[w["positie"]]
        s[0] += _getal(w["goals"])
        s[1] += _getal(w["assists"])
        s[2] += m
    uit = {}
    for pos, (g, a, m) in som.items():
        uit[pos] = {"goals": 90 * g / m, "assists": 90 * a / m} if m else {"goals": 0, "assists": 0}
    return uit


def carriere_afname(minuten_dit_seizoen, k=None):
    """Factor (0-1) waarmee de carrière meetelt bij zoveel minuten dit seizoen."""
    k = CARRIERE_AFNAME_MINUTEN if k is None else k
    if k is None or k <= 0:
        return 1.0
    return k / (k + max(0.0, minuten_dit_seizoen))


def carriere_bijdrage(seizoenen, huidig_seizoen=HUIDIG_SEIZOEN, gewichten=None, max_minuten=None):
    """Gewogen (goals, assists, minuten) uit vorige seizoenen van één speler.

    seizoenen: rijen uit carriere_seizoenen.csv voor deze speler.
    Alleen nationale competities; bekers en Europees voetbal laten we weg,
    omdat de tegenstand daar te wisselend is.
    """
    gewichten = gewichten if gewichten is not None else SEIZOEN_GEWICHT
    g = a = m = 0.0
    for r in seizoenen:
        if r.get("type") != "domestic_league" or r["seizoen"] == huidig_seizoen:
            continue
        # Terugtellen vanaf het huidige seizoen: wie een jaar niet speelde,
        # krijgt voor oudere seizoenen minder gewicht.
        idx = _seizoen_index(r["seizoen"], huidig_seizoen)
        if idx is None or idx < 0 or idx >= len(gewichten):
            continue
        w = gewichten[idx]
        f = COMPETITIE_FACTOR.get(r["competitie_id"], COMPETITIE_FACTOR_STANDAARD)
        g += w * f * _getal(r["goals"])
        a += w * f * _getal(r["assists"])
        m += w * _getal(r["minuten"])
    grens = MAX_CARRIERE_MINUTEN if max_minuten is None else max_minuten
    if m > grens:
        schaal = grens / m
        g, a, m = g * schaal, a * schaal, grens
    return g, a, m


def _seizoen_index(seizoen, huidig_seizoen):
    """0 voor het seizoen vóór het huidige, 1 daarvoor, enz."""
    try:
        return int(huidig_seizoen[:4]) - int(seizoen[:4]) - 1
    except (TypeError, ValueError):
        return None


def bereken(wedstrijden, carriere=None, tot_ronde=None, huidig_seizoen=HUIDIG_SEIZOEN,
            halfwaarde=None, prior_minuten=None, seizoen_gewicht=None, afname_minuten=None):
    """Berekent per speler xG90 en xA90.

    wedstrijden: rijen uit speler_wedstrijden.csv.
    carriere: {opta_id: [rijen uit carriere_seizoenen.csv]} of None.
    tot_ronde: alleen rondes t/m deze ronde gebruiken (voor de terugtoets).
    Geeft {opta_id: dict} terug.
    """
    prior_minuten = prior_minuten or PRIOR_MINUTEN
    if tot_ronde is not None:
        wedstrijden = [w for w in wedstrijden if int(w["ronde"]) <= tot_ronde]
    if not wedstrijden:
        return {}
    laatste = max(int(w["ronde"]) for w in wedstrijden)
    gem = positie_gemiddelden(wedstrijden)

    per_speler = defaultdict(list)
    for w in wedstrijden:
        per_speler[str(w["opta_id"])].append(w)

    uit = {}
    for opta, rijen in per_speler.items():
        pos = rijen[-1]["positie"]
        g = a = m = 0.0
        g_ruw = a_ruw = m_ruw = 0.0
        for w in rijen:
            mm = _getal(w["minuten"])
            if mm <= 0:
                continue
            r = recentheid(int(w["ronde"]), laatste, halfwaarde)
            g += r * _getal(w["goals"])
            a += r * _getal(w["assists"])
            m += r * mm
            g_ruw += _getal(w["goals"])
            a_ruw += _getal(w["assists"])
            m_ruw += mm
        cg = ca = cm = 0.0
        car_factor = 0.0  # gewicht van een carrièreminuut (cap × afname)
        if carriere and opta in carriere:
            cg, ca, cm = carriere_bijdrage(carriere[opta], huidig_seizoen, seizoen_gewicht)
            _, _, cm_vol = carriere_bijdrage(carriere[opta], huidig_seizoen, seizoen_gewicht,
                                             max_minuten=float("inf"))
            f = carriere_afname(m_ruw, afname_minuten)
            cg, ca, cm = cg * f, ca * f, cm * f
            car_factor = cm / cm_vol if cm_vol else 0.0
        pg = gem.get(pos, {"goals": 0, "assists": 0})
        kg, ka = prior_minuten["goals"], prior_minuten["assists"]
        tot_m = m + cm
        xg90 = 90 * (g + cg + pg["goals"] * kg / 90) / (tot_m + kg)
        xa90 = 90 * (a + ca + pg["assists"] * ka / 90) / (tot_m + ka)
        # Hetzelfde zonder vorige seizoenen, om in de app te laten zien wat de
        # carrière doet.
        xg90_kaal = 90 * (g + pg["goals"] * kg / 90) / (m + kg)
        xa90_kaal = 90 * (a + pg["assists"] * ka / 90) / (m + ka)

        verw_min, basis = verwachte_minuten(rijen, laatste)
        uit[opta] = {
            "opta_id": opta,
            "naam": rijen[-1]["naam"],
            "club": rijen[-1]["club"],
            "positie": pos,
            "minuten": int(m_ruw),
            "goals": int(g_ruw),
            "assists": int(a_ruw),
            "goals_per_90": round(90 * g_ruw / m_ruw, 2) if m_ruw else 0.0,
            "assists_per_90": round(90 * a_ruw / m_ruw, 2) if m_ruw else 0.0,
            "carriere_minuten": int(cm),
            "xg90": round(xg90, 3),
            "xa90": round(xa90, 3),
            # Hoeveel van het cijfer uit eigen data komt (0 = alleen positiegemiddelde).
            "zekerheid": round(tot_m / (tot_m + kg), 2),
            # Waar het goalcijfer op steunt (samen 1): vorige seizoenen, dit
            # seizoen en het positiegemiddelde.
            "aandeel_vorig": round(cm / (tot_m + kg), 2),
            "aandeel_dit_seizoen": round(m / (tot_m + kg), 2),
            "carriere_factor": round(car_factor, 3),
            "xg90_zonder_carriere": round(xg90_kaal, 3),
            "xa90_zonder_carriere": round(xa90_kaal, 3),
            "verwachte_minuten": round(verw_min),
            "basis_laatste": basis,
        }
    return uit


def verwachte_minuten(rijen, laatste_ronde):
    """Gewogen gemiddelde minuten over de laatste rondes, plus aantal keer basis."""
    per_ronde = defaultdict(float)
    for w in rijen:
        per_ronde[int(w["ronde"])] += _getal(w["minuten"])
    tw = som = 0.0
    basis = 0
    for r in range(laatste_ronde - MINUTEN_LAATSTE_RONDES + 1, laatste_ronde + 1):
        # Ontbreekt een ronde, dan zat de speler nog niet bij de club: overslaan.
        if r not in per_ronde:
            continue
        gw = recentheid(r, laatste_ronde, MINUTEN_HALFWAARDE)
        mm = min(90.0, per_ronde.get(r, 0.0))
        som += gw * mm
        tw += gw
        if mm >= BASIS_MINUTEN:
            basis += 1
    return (som / tw if tw else 0.0), basis


def per_wedstrijd(v, kans_spelen=None):
    """Verwachte goals, assists en aanvalspunten voor de volgende wedstrijd.

    kans_spelen: chance_of_playing_next_round uit de bron (0-100) of None.
    """
    minuten = v["verwachte_minuten"]
    if kans_spelen not in (None, ""):
        minuten *= _getal(kans_spelen) / 100
    xg = v["xg90"] * minuten / 90
    xa = v["xa90"] * minuten / 90
    P = R.PUNTEN
    punten = xg * P["goal"][v["positie"]] + xa * P["assist"][v["positie"]]
    return round(xg, 3), round(xa, 3), round(punten, 2)
