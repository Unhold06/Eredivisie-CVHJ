"""Terugblik: verwachte CVHJ-punten per speler per afgelopen ronde naast de
echte punten.

Gebruik:

    python scripts/terugblik.py

Twee bronnen voor "wat verwachtten we":

1. Het archief (data/voorspelling_archief.csv). Bij elke run bewaren we de
   verwachte punten voor de eerstvolgende ronde. Na de deadline verandert die
   regel niet meer, dus staat er precies wat de app toen liet zien, inclusief
   het blessurenieuws van dat moment.
2. Een nagerekende voorspelling voor rondes van vóór het archief: hetzelfde
   model, met alleen de data van vóór de ronde (wedstrijden, minuten, goals),
   maar zonder het blessurenieuws van toen (dat is niet bewaard). Die is dus
   wat optimistischer voor spelers die toen geblesseerd waren.

Schrijft data/terugblik.csv: ronde, opta_id, verw_punten, echte punten,
minuten en bron (archief of nagerekend). Leest wat scripts/verwachting.py en
scripts/voorspellen.py schrijven.
"""

import csv
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "scripts"))

from cvhj import verwachte_punten as VP  # noqa: E402
from cvhj import verwachting as V  # noqa: E402

DATA = ROOT / "data"
ARCHIEF = DATA / "voorspelling_archief.csv"
UIT = DATA / "terugblik.csv"
SCHEIDING = ";"
ARCHIEF_KOL = ["ronde", "opta_id", "verw_punten", "bewaard"]
UIT_KOL = ["ronde", "opta_id", "naam", "club", "positie", "verw_punten", "punten", "minuten", "bron", "voorlopig"]


def lees(pad):
    if not pad.exists():
        return []
    with open(pad, newline="", encoding="utf-8-sig") as f:
        return list(csv.DictReader(f, delimiter=SCHEIDING))


def schrijf(pad, kolommen, rijen):
    with open(pad, "w", newline="", encoding="utf-8-sig") as f:
        w = csv.DictWriter(f, fieldnames=kolommen, delimiter=SCHEIDING, extrasaction="ignore")
        w.writeheader()
        for r in rijen:
            w.writerow({k: (str(v).replace(".", ",") if isinstance(v, float) else v) for k, v in r.items()})
    print(f"  {pad.relative_to(ROOT)}: {len(rijen)} rijen")


def getal(x):
    return VP._getal(x)


def waar(x):
    return str(x).strip().lower() == "true"


def volgende_ronde(rondes):
    for r in rondes:
        if waar(r["volgende"]):
            return int(r["ronde"])
    return None


def gespeelde_rondes(rondes, wedstrijden):
    """Rondes om terug te blikken, en welke daarvan nog voorlopig zijn.

    Een ronde telt mee zodra de bron hem afgesloten heeft, of zodra al zijn
    wedstrijden gespeeld zijn. De bron sluit een ronde pas een dag of twee na
    de laatste wedstrijd officieel af; tot dan heet hij hier voorlopig (de
    punten kunnen dan nog net veranderen, bijvoorbeeld een kaart of assist die
    later wordt toegekend)."""
    officieel = {int(r["ronde"]) for r in rondes if waar(r["afgelopen"])}
    per_ronde = defaultdict(list)
    for w in wedstrijden:
        if not w["ronde"]:
            continue  # afgelast, nog geen nieuwe datum
        # Een afgelaste wedstrijd houdt het afsluiten van de ronde niet op.
        per_ronde[int(w["ronde"])].append(waar(w["afgelopen"]) or waar(w.get("afgelast", "")))
    gespeeld = {r for r, klaar in per_ronde.items() if klaar and all(klaar)}
    return officieel | gespeeld, gespeeld - officieel


def afgelast_zonder_wedstrijd(wedstrijden):
    """(ronde, club) waarvan de enige wedstrijd in die ronde is afgelast: daar
    hoort geen verwachting tegenover 0 punten te staan."""
    afgelast, gespeeld = set(), set()
    for w in wedstrijden:
        if not w["ronde"]:
            continue
        doel = afgelast if waar(w.get("afgelast", "")) else gespeeld
        for club in (w["thuis"], w["uit"]):
            doel.add((int(w["ronde"]), club))
    return afgelast - gespeeld


def bijwerken_archief(rondes, vp_rijen, bestaand, nu):
    """Zet de verwachting voor de eerstvolgende ronde in het archief (vervangt
    een eerdere versie van die ronde). Rondes waarvan de deadline voorbij is,
    blijven zoals ze waren."""
    r0 = volgende_ronde(rondes)
    if r0 is None or not vp_rijen:
        return bestaand
    som = defaultdict(float)
    for r in vp_rijen:
        if int(getal(r["ronde"])) == r0:
            som[r["opta_id"]] += getal(r["verw_punten"])
    if not som:
        return bestaand
    uit = [r for r in bestaand if int(r["ronde"]) != r0]
    uit += [{"ronde": r0, "opta_id": sid, "verw_punten": round(p, 2), "bewaard": nu} for sid, p in sorted(som.items())]
    uit.sort(key=lambda r: (int(r["ronde"]), str(r["opta_id"])))
    return uit


def nagerekend(ctx, voorspellingen, per_ronde, sw, carriere, rondes_nodig):
    """Verwachte punten per speler per ronde, met alleen data van vóór die ronde."""
    naam_opta = {c["naam"]: c["opta_id"] for c in ctx.clubs}
    per_wedstrijd = {w["id"]: (w, s) for w, m, mat, s in voorspellingen if w["gespeeld"]}
    uit = defaultdict(float)
    for ronde in sorted(rondes_nodig):
        if ronde < 2 or ronde not in per_ronde:
            continue
        eerder = [w for w in sw if int(w["ronde"]) < ronde]
        if not eerder:
            continue
        verw = V.bereken(eerder, carriere)
        tempo = VP.speler_tempo(eerder)
        model = per_ronde[ronde]
        for rij in sw:
            if int(rij["ronde"]) != ronde:
                continue
            ws = per_wedstrijd.get(rij["wedstrijd_id"])
            v = verw.get(str(rij["opta_id"]))
            if not ws or not v:
                continue
            w, s = ws
            club = naam_opta.get(rij["club"])
            if club is None:
                continue
            thuis = club == w["thuis"]
            tegen = w["uit"] if thuis else w["thuis"]
            v = dict(v, positie=rij["positie"], opta_id=rij["opta_id"])
            r = VP.wedstrijd_punten(
                v, tempo.get(str(rij["opta_id"]), {}),
                s["verw_goals_thuis"] if thuis else s["verw_goals_uit"], model.gemiddeld_tegen(club),
                s["verw_goals_uit"] if thuis else s["verw_goals_thuis"], model.gemiddeld_tegen(tegen),
                s["kans_thuis"] if thuis else s["kans_uit"], s["kans_gelijk"],
                s["kans_cs_thuis"] if thuis else s["kans_cs_uit"], 1.0)
            uit[(ronde, str(rij["opta_id"]))] += r["punten"]
    return uit


def maak():
    from datetime import datetime, timezone

    import voorspellen as VS

    rondes = lees(DATA / "speelrondes.csv")
    sw = lees(DATA / "speler_wedstrijden.csv")
    nu = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    archief = bijwerken_archief(rondes, lees(DATA / "verwachte_punten_wedstrijden.csv"), lees(ARCHIEF), nu)
    schrijf(ARCHIEF, ARCHIEF_KOL, archief)

    wedstrijden = lees(DATA / "wedstrijden.csv")
    afgelopen, voorlopig = gespeelde_rondes(rondes, wedstrijden)
    zonder_wedstrijd = afgelast_zonder_wedstrijd(wedstrijden)
    club_van = {str(s["opta_id"]): s["club"] for s in lees(DATA / "spelers.csv")}
    # Echte punten en minuten per speler per afgelopen ronde
    echt = {}
    info = {}
    for w in sw:
        ronde = int(w["ronde"])
        if ronde not in afgelopen:
            continue
        k = (ronde, str(w["opta_id"]))
        p, m = echt.get(k, (0, 0))
        echt[k] = (p + int(getal(w["cvhj_punten"])), m + int(getal(w["minuten"])))
        info[str(w["opta_id"])] = (w["naam"], w["club"], w["positie"])

    uit_archief = {(int(r["ronde"]), str(r["opta_id"])): getal(r["verw_punten"]) for r in archief}
    archief_rondes = {k[0] for k in uit_archief}
    zonder = afgelopen - archief_rondes
    ctx = VS.Context()
    voorspellingen, _, per_ronde = VS.voorspel_alles(ctx)
    carriere = None
    pad = DATA / "carriere" / "carriere_seizoenen.csv"
    if pad.exists():
        carriere = defaultdict(list)
        for r in lees(pad):
            carriere[str(r["opta_id"])].append(r)
    na = nagerekend(ctx, voorspellingen, per_ronde, sw, carriere, zonder)

    rijen = []
    for k in sorted(set(echt) | {k for k in uit_archief if k[0] in afgelopen}):
        ronde, sid = k
        if ronde in archief_rondes:
            verw, bron = uit_archief.get(k, 0.0), "archief"
        else:
            verw, bron = na.get(k), "nagerekend"
            if verw is None:
                continue
        p, m = echt.get(k, (0, 0))
        # Spelers zonder verwachting en zonder minuten weglaten (bespaart ruimte).
        if verw < 0.3 and m == 0 and p == 0:
            continue
        naam, club, pos = info.get(sid, ("", "", ""))
        if (ronde, club or club_van.get(sid, "")) in zonder_wedstrijd:
            continue
        rijen.append({"ronde": ronde, "opta_id": sid, "naam": naam, "club": club, "positie": pos,
                      "verw_punten": round(verw, 2), "punten": p, "minuten": m, "bron": bron,
                      "voorlopig": "True" if ronde in voorlopig else "False"})
    schrijf(UIT, UIT_KOL, rijen)


if __name__ == "__main__":
    maak()
