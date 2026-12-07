"""Zet de CSV's in data/ om naar één bestand voor de webapp: web/data.js.

Gebruik:

    python scripts/webdata.py

De webapp (map web/) leest alleen dit bestand. De verwachte CVHJ-punten, de
spelersrating en de optimalisatie van de opstelling rekent de webapp zelf uit,
zodat je in de app met formatie, horizon en budget kunt spelen.

Wedstrijdvoorspellingen komen uit data/voorspellingen.csv (het uitslagenmodel).
Ontbreekt dat bestand, dan gebruikt dit script een eenvoudig Poisson-model als
vervanger (zie voorspel_poisson).
"""

import csv
import json
import math
import re
import sys
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from statistics import median

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from cvhj import spelregels as R  # noqa: E402
from cvhj import verwachting as V  # noqa: E402
from cvhj import verwachte_punten as VP  # noqa: E402

DATA = ROOT / "data"
UIT = ROOT / "web" / "data.js"


def veilige_url(u):
    """Alleen https-adressen doorgeven aan de webapp (geen javascript: of data:)."""
    u = (u or "").strip()
    return u if re.match(r"^https://[^\s\"'<>]+$", u) else None

# --- Parameters vervangend uitslagenmodel ---
# Denkbeeldige wedstrijden op het competitiegemiddelde (regressie).
POISSON_PRIOR_WEDSTRIJDEN = 6
MAX_GOALS = 10

# --- Parameters spelers ---
LAATSTE_RONDES = 5          # voor speelkans en vorm
KAARTEN_PRIOR_MINUTEN = 900  # regressie van kaarten per 90 naar positiegemiddelde
REDDINGEN_PRIOR_MINUTEN = 900


def lees(naam):
    pad = DATA / naam
    if not pad.exists():
        return []
    with open(pad, encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f, delimiter=";"))


def getal(x, standaard=0.0):
    if x is None:
        return standaard
    x = str(x).strip().replace(",", ".")
    if x == "":
        return standaard
    try:
        return float(x)
    except ValueError:
        return standaard


def waar(x):
    return str(x).strip().lower() in ("true", "1", "ja")


# --- Wedstrijdvoorspellingen ---

def poisson(k, lam):
    return math.exp(-lam) * lam ** k / math.factorial(k)


def kansen(lt, lu):
    """Kansen op thuiswinst, gelijk, uitwinst en de meest waarschijnlijke uitslag."""
    pt = [poisson(k, lt) for k in range(MAX_GOALS + 1)]
    pu = [poisson(k, lu) for k in range(MAX_GOALS + 1)]
    w = g = v = 0.0
    beste = {}
    for i, a in enumerate(pt):
        for j, b in enumerate(pu):
            p = a * b
            uitkomst = "T" if i > j else ("G" if i == j else "U")
            if uitkomst == "T":
                w += p
            elif uitkomst == "G":
                g += p
            else:
                v += p
            if p > beste.get(uitkomst, (0, None))[0]:
                beste[uitkomst] = (p, f"{i}-{j}")
    meest = max((w, "T"), (g, "G"), (v, "U"))[1]
    return w, g, v, beste[meest][1], beste[meest][0]


def voorspel_poisson(wedstrijden):
    """Eenvoudig vervangend model: aanval- en verdedigingssterkte per club.

    Voor elke wedstrijd tellen alleen wedstrijden die vóór de aftrap gespeeld
    zijn, zodat gespeelde wedstrijden een eerlijke voorspelling vooraf hebben.
    Sterktes worden naar het gemiddelde getrokken met POISSON_PRIOR_WEDSTRIJDEN.
    """
    gespeeld = sorted(
        (w for w in wedstrijden if waar(w["afgelopen"]) and w["thuis_goals"] != ""),
        key=lambda w: w["aftrap"],
    )
    uit = {}
    k = POISSON_PRIOR_WEDSTRIJDEN
    for w in wedstrijden:
        eerder = [x for x in gespeeld if x["aftrap"] < w["aftrap"]]
        n = len(eerder)
        if n:
            gem_t = sum(getal(x["thuis_goals"]) for x in eerder) / n
            gem_u = sum(getal(x["uit_goals"]) for x in eerder) / n
        else:
            gem_t, gem_u = 1.6, 1.3
        gem = (gem_t + gem_u) / 2
        voor = defaultdict(float)
        tegen = defaultdict(float)
        aantal = defaultdict(int)
        for x in eerder:
            voor[x["thuis"]] += getal(x["thuis_goals"])
            tegen[x["thuis"]] += getal(x["uit_goals"])
            voor[x["uit"]] += getal(x["uit_goals"])
            tegen[x["uit"]] += getal(x["thuis_goals"])
            aantal[x["thuis"]] += 1
            aantal[x["uit"]] += 1

        def sterkte(club):
            n_c = aantal[club]
            aanval = (voor[club] + k * gem) / ((n_c + k) * gem)
            verdediging = (tegen[club] + k * gem) / ((n_c + k) * gem)
            return aanval, verdediging

        at, vt = sterkte(w["thuis"])
        au, vu = sterkte(w["uit"])
        lt = gem_t * at * vu
        lu = gem_u * au * vt
        pw, pg, pv, score, pscore = kansen(lt, lu)
        uit[w["wedstrijd_id"]] = {
            "lt": round(lt, 3), "lu": round(lu, 3),
            "pt": round(pw, 3), "pg": round(pg, 3), "pu": round(pv, 3),
            "cst": round(math.exp(-lu), 3), "csu": round(math.exp(-lt), 3),
            "score": score, "pscore": round(pscore, 3),
        }
    return uit


def voorspellingen_uit_bestand(rijen):
    uit = {}
    for r in rijen:
        lt = getal(r.get("verw_goals_thuis"))
        lu = getal(r.get("verw_goals_uit"))
        v = {
            "lt": round(lt, 3), "lu": round(lu, 3),
            "pt": round(getal(r.get("kans_thuis")), 3),
            "pg": round(getal(r.get("kans_gelijk")), 3),
            "pu": round(getal(r.get("kans_uit")), 3),
            "cst": round(getal(r.get("kans_cs_thuis"), math.exp(-lu)), 3),
            "csu": round(getal(r.get("kans_cs_uit"), math.exp(-lt)), 3),
            "score": (r.get("uitslag_voorspeld") or "").strip(),
        }
        if r.get("kans_uitslag_voorspeld"):
            v["pscore"] = round(getal(r["kans_uitslag_voorspeld"]), 3)
        # Meest waarschijnlijke uitslagen en met welke data voorspeld (voor de uitleg)
        top = []
        for deel in (r.get("top_uitslagen") or "").split("|"):
            if ":" in deel:
                sc, kans_ = deel.split(":", 1)
                top.append([sc.strip(), round(getal(kans_), 3)])
        if top:
            v["top"] = top
        if r.get("voorspeld_met_data_tot"):
            v["met"] = r["voorspeld_met_data_tot"].strip()
        if not v["score"]:
            v["score"] = kansen(lt, lu)[3]
        uit[str(r["wedstrijd_id"]).strip()] = v
    return uit


def model_uitleg(voorspellingen, ratings, historie):
    """Gemiddelde (mu) en thuisvoordeel (H) van het uitslagenmodel, plus de
    ratings per ronde, zodat de app per wedstrijd kan uitleggen hoe de
    verwachte goals tot stand komen:
        thuis = mu * H * aanval(thuis) * verdediging(uit)
        uit   = mu * aanval(uit) * verdediging(thuis)
    mu en H staan niet in de bestanden; we halen ze terug uit de voorspellingen
    (mediaan, per ronde voor gespeelde wedstrijden, met de ratings van toen)."""
    if not voorspellingen or not ratings:
        return None
    nu = {r["club"]: r for r in ratings}
    hist = {(int(r["ronde"]), r["club"]): r for r in historie}

    def schat(rijen, rating_van):
        muh, mu = [], []
        for r in rijen:
            t, u = rating_van(r, r["thuis"]), rating_van(r, r["uit"])
            if not t or not u:
                continue
            at, dt, au, du = (getal(t["aanval"]), getal(t["verdediging"]), getal(u["aanval"]), getal(u["verdediging"]))
            if min(at, dt, au, du) <= 0:
                continue
            muh.append(getal(r["verw_goals_thuis"]) / (at * du))
            mu.append(getal(r["verw_goals_uit"]) / (au * dt))
        if not mu:
            return None
        m, mh = median(mu), median(muh)
        return {"mu": round(m, 3), "H": round(mh / m, 3)}

    open_ = [r for r in voorspellingen if not waar(r.get("gespeeld"))]
    uit = {"nu": schat(open_, lambda r, c: nu.get(c)), "perRonde": {}, "historie": defaultdict(list)}
    gespeeld = defaultdict(list)
    for r in voorspellingen:
        if waar(r.get("gespeeld")):
            gespeeld[int(r["ronde"])].append(r)
    for ronde, rijen in sorted(gespeeld.items()):
        x = schat(rijen, lambda r, c: hist.get((int(r["ronde"]), c)))
        if x:
            uit["perRonde"][ronde] = x
    for (ronde, club), r in sorted(hist.items()):
        uit["historie"][club].append([ronde, round(getal(r["elo"])), round(getal(r["aanval"]), 3), round(getal(r["verdediging"]), 3)])
    uit["historie"] = dict(uit["historie"])
    return uit


def bron_peildatum():
    """Nieuwste marktwaarde in de Transfermarkt-dump (uit data/carriere/bron.txt)."""
    pad = DATA / "carriere" / "bron.txt"
    if not pad.exists():
        return None
    for regel in pad.read_text(encoding="utf-8").splitlines():
        if regel.startswith("Nieuwste marktwaarde in dump:"):
            d = regel.split(":", 1)[1].strip()
            return d if d and d != "?" else None
    return None


# --- Spelers ---

def spelers_info(spelers, speler_wedstrijden, verwachting):
    verw = {r["opta_id"]: r for r in verwachting}
    per_speler = defaultdict(list)
    for w in speler_wedstrijden:
        per_speler[w["opta_id"]].append(w)
    laatste = max((int(w["ronde"]) for w in speler_wedstrijden), default=0)
    # Een ronde die nog loopt telt niet mee voor speelkans en vorm.
    afgelopen_rondes = {int(r["ronde"]) for r in lees("speelrondes.csv") if waar(r["afgelopen"])}
    laatste_af = max(afgelopen_rondes, default=laatste)

    # Positiegemiddelden voor kaarten en reddingen
    tot = defaultdict(lambda: defaultdict(float))
    for w in speler_wedstrijden:
        p = w["positie"]
        tot[p]["min"] += getal(w["minuten"])
        tot[p]["geel"] += getal(w["geel"])
        tot[p]["rood"] += getal(w["rood"])
        tot[p]["red"] += getal(w["reddingen"])

    def per90(p, veld):
        return 90 * tot[p][veld] / tot[p]["min"] if tot[p]["min"] else 0.0

    uit = []
    for s in spelers:
        rijen = sorted(per_speler.get(s["opta_id"], []), key=lambda w: int(w["ronde"]))
        p = s["positie"]
        minuten = getal(s["minuten"])
        # Speelkans en minuten als hij speelt, over de laatste afgelopen rondes
        recent = [w for w in rijen if laatste_af - LAATSTE_RONDES < int(w["ronde"]) <= laatste_af]
        per_ronde = defaultdict(float)
        for w in recent:
            per_ronde[int(w["ronde"])] += getal(w["minuten"])
        n_r = len(per_ronde)
        gespeeld = [m for m in per_ronde.values() if m > 0]
        kans_spelen = len(gespeeld) / n_r if n_r else 0.0
        min_als_speelt = sum(min(90, m) for m in gespeeld) / len(gespeeld) if gespeeld else 0.0
        basis = sum(1 for m in per_ronde.values() if m >= 60)
        # Vorm: CVHJ-punten per ronde (laatste rondes, inclusief lopende)
        vorm = defaultdict(int)
        for w in rijen:
            if int(w["ronde"]) > laatste - LAATSTE_RONDES:
                vorm[int(w["ronde"])] += int(getal(w["cvhj_punten"]))
        geel = getal(s["geel"])
        rood = getal(s["rood"])
        km = KAARTEN_PRIOR_MINUTEN
        geel90 = 90 * (geel + per90(p, "geel") * km / 90) / (minuten + km)
        rood90 = 90 * (rood + per90(p, "rood") * km / 90) / (minuten + km)
        red90 = 0.0
        if p == "K":
            rm = REDDINGEN_PRIOR_MINUTEN
            red90 = 90 * (getal(s["reddingen"]) + per90("K", "red") * rm / 90) / (minuten + rm)
        v = verw.get(s["opta_id"], {})
        kans = s["kans_volgende_ronde"]
        uit.append({
            "id": s["opta_id"],
            "naam": s["naam"],
            "kort": s["korte_naam"] or s["naam"],
            "club": s["club"],
            "pos": p,
            "posF": s["positie_fantasy"],
            "status": s["status"],
            "kans": None if kans == "" else int(getal(kans)),
            "nieuws": s["nieuws"],
            "prijs": getal(s["prijs"]) or None,
            "prijsBron": s["prijs_bron"],
            "min": int(minuten),
            "g": int(getal(s["goals"])),
            "a": int(getal(s["assists"])),
            "geel": int(geel),
            "rood": int(rood),
            "red": int(getal(s["reddingen"])),
            "pts": int(getal(s["cvhj_punten"])),
            "wedstr": sum(1 for w in rijen if getal(w["minuten"]) > 0),
            "xg90": getal(v.get("xg90")),
            "xa90": getal(v.get("xa90")),
            "zeker": getal(v.get("zekerheid")),
            # Waar het goalcijfer op steunt en wat het zonder vorige seizoenen was.
            "aVorig": getal(v.get("aandeel_vorig")),
            "aNu": getal(v.get("aandeel_dit_seizoen")),
            "carF": getal(v.get("carriere_factor")),
            "xg90k": getal(v.get("xg90_zonder_carriere")),
            "xa90k": getal(v.get("xa90_zonder_carriere")),
            "pSpeel": round(kans_spelen, 3),
            "minSpeel": round(min_als_speelt, 1),
            "rondesGeteld": n_r,
            "basis": basis,
            "geel90": round(geel90, 4),
            "rood90": round(rood90, 4),
            "red90": round(red90, 3),
            "vorm": [[r, vorm[r]] for r in sorted(vorm)],
        })
    return uit


def verwachte_punten(rijen, rondes):
    """Per speler de verwachte punten per wedstrijd uit het uitslagenmodel
    (data/verwachte_punten_wedstrijden.csv), alleen voor de gegeven rondes."""
    uit = defaultdict(list)
    for r in rijen:
        ronde = int(getal(r["ronde"]))
        if ronde not in rondes:
            continue
        uit[r["opta_id"]].append([
            ronde, str(r["wedstrijd_id"]).strip(), 1 if waar(r["thuis"]) else 0, r["tegenstander"],
            round(getal(r["verw_minuten"]), 1), round(getal(r["speelkans"]), 3),
            round(getal(r["xg"]), 3), round(getal(r["xa"]), 3),
            round(getal(r["kans_winst"]), 3), round(getal(r["kans_gelijk"]), 3), round(getal(r["kans_cs"]), 3),
            round(getal(r["verw_punten"]), 2),
            round(getal(r["p_resultaat"]), 2), round(getal(r["p_goals"]), 2), round(getal(r["p_assists"]), 2),
            round(getal(r["p_clean_sheet"]), 2), round(getal(r["p_reddingen"]), 2), round(getal(r["p_kaarten"]), 2),
        ])
    return uit


def punten_per_ronde(rijen, vanaf):
    """Per speler de verwachte punten per ronde (dubbele rondes opgeteld) voor
    alle rondes vanaf `vanaf`, compact: [[ronde, punten], ...]. Gebruikt door de
    transferplanner en het programmaschema, die verder vooruitkijken dan de
    gedetailleerde opbouw."""
    som = defaultdict(lambda: defaultdict(float))
    for r in rijen:
        ronde = int(getal(r["ronde"]))
        if ronde >= vanaf:
            som[r["opta_id"]][ronde] += getal(r["verw_punten"])
    return {sid: [[ronde, round(p, 2)] for ronde, p in sorted(per.items())] for sid, per in som.items()}


COMPETITIE_TYPE = {"domestic_league": "L", "domestic_cup": "B", "international_cup": "E",
                   "national_team_competition": "I"}


def competitie_naam(slug):
    """'uefa-europa-league' -> 'Uefa Europa League', 'eredivisie' -> 'Eredivisie'."""
    s = (slug or "").replace("-", " ").strip()
    s = s[:1].upper() + s[1:] if s else "Onbekend"
    return s.replace("Uefa ", "UEFA ").replace("Knvb ", "KNVB ")


def carriere(speler_ids):
    """Carrièredata (Transfermarkt-dump in data/carriere/) compact voor de app.

    Per speler: rijen [seizoen, competitie-index, club-index, wedstrijden,
    minuten, goals, assists, geel, rood], nieuwste seizoen eerst, en de
    koppeling (geboortedatum, marktwaarde, link). Competities en clubs staan
    één keer in een opzoeklijst, zodat data.js klein blijft."""
    rijen = lees("carriere/carriere_seizoenen.csv")
    if not rijen:
        return None, {}
    comps, comp_idx, clubs, club_idx = [], {}, [], {}
    per = defaultdict(list)
    for r in rijen:
        sid = r["opta_id"]
        if sid not in speler_ids:
            continue
        ck = r["competitie_id"]
        if ck not in comp_idx:
            comp_idx[ck] = len(comps)
            type_ = COMPETITIE_TYPE.get(r["type"], "E" if "uefa" in r["competitie"] else "O")
            comps.append({"id": ck, "naam": competitie_naam(r["competitie"]), "land": r["land"], "type": type_,
                          "factor": V.COMPETITIE_FACTOR.get(ck, V.COMPETITIE_FACTOR_STANDAARD)})
        if r["club"] not in club_idx:
            club_idx[r["club"]] = len(clubs)
            clubs.append(r["club"])
        per[sid].append([r["seizoen"], comp_idx[ck], club_idx[r["club"]], int(getal(r["wedstrijden"])),
                         int(getal(r["minuten"])), int(getal(r["goals"])), int(getal(r["assists"])),
                         int(getal(r["geel"])), int(getal(r["rood"]))])
    for sid in per:
        # Nieuwste seizoen eerst, binnen een seizoen de competitie vóór bekers.
        per[sid].sort(key=lambda x: (x[0], comps[x[1]]["type"] == "L", x[4]), reverse=True)
    koppeling = {}
    for r in lees("carriere/koppeling.csv"):
        if r["opta_id"] in speler_ids and r.get("tm_speler_id"):
            koppeling[r["opta_id"]] = {
                "geb": r.get("geboortedatum") or None,
                "mw": int(getal(r.get("marktwaarde_eur"))) or None,
                "mwMax": int(getal(r.get("hoogste_marktwaarde_eur"))) or None,
                "mwDatum": (r.get("marktwaarde_datum") or "").strip() or None,
                "url": veilige_url(r.get("tm_url")),
                "zeker": not ("controleren" in (r.get("methode") or "")),
            }
    info = {
        "competities": comps, "clubs": clubs,
        "huidigSeizoen": V.HUIDIG_SEIZOEN, "gewichten": V.SEIZOEN_GEWICHT,
        "peildatum": bron_peildatum(),
        "maxMinuten": V.MAX_CARRIERE_MINUTEN,
        "afnameMinuten": V.CARRIERE_AFNAME_MINUTEN,
    }
    uit = {sid: {"s": per.get(sid, []), "k": koppeling.get(sid)} for sid in speler_ids
           if per.get(sid) or koppeling.get(sid)}
    return info, uit


def lees_bron():
    """Versheid van de bron (data/bron.json, geschreven door ophalen.py)."""
    try:
        return json.loads((ROOT / "data" / "bron.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def terugblik(rijen):
    """Per speler [[ronde, verwacht, punten, minuten], ...] en per ronde de bron
    (archief = voorspelling van toen, nagerekend = later nagerekend)."""
    per = defaultdict(list)
    bron = {}
    voorlopig = set()
    for r in rijen:
        ronde = int(getal(r["ronde"]))
        per[r["opta_id"]].append([ronde, round(getal(r["verw_punten"]), 1), int(getal(r["punten"])),
                                  int(getal(r["minuten"]))])
        bron[ronde] = r["bron"]
        if waar(r.get("voorlopig", "")):
            voorlopig.add(ronde)
    return dict(per), {str(k): bron[k] for k in sorted(bron)}, sorted(voorlopig)


def start_ronde(rondes):
    """Eerste ronde waarvoor je je CVHJ-team nog kunt aanpassen."""
    for r in rondes:
        if waar(r["volgende"]):
            return int(r["ronde"])
    open_ = [int(r["ronde"]) for r in rondes if not waar(r["afgelopen"]) and not waar(r["huidig"])]
    return min(open_) if open_ else max(int(r["ronde"]) for r in rondes)


def maak():
    clubs = lees("clubs.csv")
    rondes = lees("speelrondes.csv")
    wedstrijden = lees("wedstrijden.csv")
    spelers = lees("spelers.csv")
    sw = lees("speler_wedstrijden.csv")
    verwachting = lees("verwachting.csv")
    bestand = lees("voorspellingen.csv")

    if bestand:
        voorspellingen = voorspellingen_uit_bestand(bestand)
        model = "uitslagenmodel"
    else:
        voorspellingen = voorspel_poisson(wedstrijden)
        model = "poisson"
    # Ontbreekt een wedstrijd in het bestand, vul aan met het vervangende model.
    if bestand:
        reserve = None
        for w in wedstrijden:
            if w["wedstrijd_id"] not in voorspellingen:
                reserve = reserve or voorspel_poisson(wedstrijden)
                voorspellingen[w["wedstrijd_id"]] = reserve[w["wedstrijd_id"]]

    rating_uitleg = model_uitleg(bestand, lees("team_ratings.csv"), lees("team_ratings_historie.csv"))

    team_ratings = {r["club"]: {"elo": round(getal(r.get("elo"))), "aanval": getal(r.get("aanval")),
                                "verdediging": getal(r.get("verdediging"))}
                    for r in lees("team_ratings.csv")}

    # Verwachte punten per wedstrijd uit het uitslagenmodel, voor de rondes die
    # de app als horizon kan kiezen (rest van de periode of 5 rondes vooruit).
    start = start_ronde(rondes)
    periode = R.periode_van_ronde(start)
    eind = max(R.PERIODES[periode][1] if periode else start, start + 4)
    vp_rijen = lees("verwachte_punten_wedstrijden.csv")
    vp = verwachte_punten(vp_rijen, set(range(start, eind + 1))) if vp_rijen else {}

    data = {
        "bijgewerkt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "bron": lees_bron(),
        "model": model,
        "puntenBron": "uitslagenmodel" if vp_rijen else "app",
        "spelregels": {
            "punten": R.PUNTEN,
            "formaties": R.FORMATIES,
            "budget": R.BUDGET_MLN,
            "reserveFactor": R.RESERVE_FACTOR,
            "periodes": R.PERIODES,
        },
        "clubs": [{"naam": c["naam"], "afk": c["afkorting"]} for c in clubs],
        "teamRatings": team_ratings,
        "ratingUitleg": rating_uitleg,
        "rondes": [{
            "ronde": int(r["ronde"]), "periode": int(r["periode"]), "deadline": r["deadline"],
            "afgelopen": waar(r["afgelopen"]), "huidig": waar(r["huidig"]), "volgende": waar(r["volgende"]),
        } for r in rondes],
        "wedstrijden": [{
            "id": w["wedstrijd_id"], "ronde": int(w["ronde"]) if w["ronde"] else None, "aftrap": w["aftrap"] or None,
            "afgelast": waar(w.get("afgelast", "")),
            "thuis": w["thuis"], "uit": w["uit"],
            "tg": None if w["thuis_goals"] == "" else int(getal(w["thuis_goals"])),
            "ug": None if w["uit_goals"] == "" else int(getal(w["uit_goals"])),
            "begonnen": waar(w["begonnen"]), "afgelopen": waar(w["afgelopen"]),
            "v": voorspellingen.get(w["wedstrijd_id"]),
        } for w in wedstrijden],
        "spelers": spelers_info(spelers, sw, verwachting),
        "modelToets": [{
            "model": r["model"], "wedstrijden": int(getal(r["wedstrijden"])),
            "toto": getal(r["toto_goed"]), "exact": getal(r["uitslag_goed"]),
        } for r in lees("model_toets.csv")],
    }
    # Officiële CVHJ-spelerslijst (scripts/cvhj_import.py): officiële punten,
    # % coaches, en wie er niet in staat (dan niet te kiezen in CVHJ).
    cvhj = {r["opta_id"]: r for r in lees("cvhj_import.csv") if r.get("status") == "gekoppeld"}
    if len(cvhj) >= 300:  # alleen bij een (vrijwel) volledige export
        data["cvhjLijst"] = len(cvhj)
        data["assistFactor"] = VP.ASSIST_FACTOR
        for sp in data["spelers"]:
            r = cvhj.get(sp["id"])
            sp["inCvhj"] = r is not None
            if r:
                if r.get("cvhj_punten") not in (None, ""):
                    sp["ptsCvhj"] = int(getal(r["cvhj_punten"]))
                if r.get("pct_coaches") not in (None, ""):
                    sp["pctCoaches"] = getal(r["pct_coaches"])
    car_info, car = carriere({sp["id"] for sp in data["spelers"]})
    if car_info:
        data["carriere"] = car_info
        for sp in data["spelers"]:
            if sp["id"] in car:
                sp["car"] = car[sp["id"]]["s"]
                if car[sp["id"]]["k"]:
                    sp["tm"] = car[sp["id"]]["k"]
    if vp_rijen:
        vpk = punten_per_ronde(vp_rijen, start)
        data["vpBereik"] = [start, eind]
        for sp in data["spelers"]:
            sp["vp"] = vp.get(sp["id"], [])
            sp["vpk"] = vpk.get(sp["id"], [])
    # Terugblik (scripts/terugblik.py): per afgelopen ronde verwacht naast echt.
    tb, tb_bron, tb_voorlopig = terugblik(lees("terugblik.csv"))
    if tb:
        data["terugblik"] = tb_bron
        data["terugblikVoorlopig"] = tb_voorlopig
        for sp in data["spelers"]:
            if sp["id"] in tb:
                sp["tb"] = tb[sp["id"]]
    UIT.parent.mkdir(parents=True, exist_ok=True)
    # Als JavaScript-bestand, zodat de app ook werkt door index.html
    # gewoon te openen (dubbelklik), zonder webserver.
    with open(UIT, "w", encoding="utf-8") as f:
        f.write("window.CVHJ_DATA = ")
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
        f.write(";\n")
    return data


def main():
    data = maak()
    print(f"{UIT.relative_to(ROOT)}: {len(data['wedstrijden'])} wedstrijden, "
          f"{len(data['spelers'])} spelers, voorspellingen uit {data['model']}")


if __name__ == "__main__":
    main()
