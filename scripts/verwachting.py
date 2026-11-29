"""Berekent eigen verwachte goals (xG90) en assists (xA90) per speler.

Gebruik:

    python scripts/verwachting.py           schrijft data/verwachting.csv
    python scripts/verwachting.py --toets   terugtoets: hoe goed voorspelt het model?

Leest data/speler_wedstrijden.csv en data/spelers.csv (van scripts/ophalen.py)
en, als die er is, data/carriere/carriere_seizoenen.csv (vorige seizoenen).
Uitleg van het model staat in cvhj/verwachting.py.
"""

import argparse
import csv
import math
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from cvhj import verwachting as V  # noqa: E402

DATA = ROOT / "data"
CARRIERE = DATA / "carriere" / "carriere_seizoenen.csv"
SCHEIDING = ";"

KOLOMMEN = [
    "opta_id", "naam", "club", "positie", "minuten", "goals", "assists",
    "goals_per_90", "assists_per_90", "carriere_minuten", "xg90", "xa90",
    "zekerheid", "aandeel_vorig", "aandeel_dit_seizoen", "carriere_factor",
    "xg90_zonder_carriere", "xa90_zonder_carriere", "verwachte_minuten", "basis_laatste", "kans_volgende_ronde",
    "xg_wedstrijd", "xa_wedstrijd", "verwachte_aanvalspunten",
]


def lees(pad):
    with open(pad, newline="", encoding="utf-8-sig") as f:
        return list(csv.DictReader(f, delimiter=SCHEIDING))


def lees_carriere():
    if not CARRIERE.exists():
        return None
    per = defaultdict(list)
    for r in lees(CARRIERE):
        per[str(r["opta_id"])].append(r)
    return per


def nl(x):
    """Komma als decimaalteken, zodat Excel het als getal leest."""
    return str(x).replace(".", ",") if isinstance(x, float) else x


def schrijf(pad, rijen):
    with open(pad, "w", newline="", encoding="utf-8-sig") as f:
        w = csv.DictWriter(f, fieldnames=KOLOMMEN, delimiter=SCHEIDING, extrasaction="ignore")
        w.writeheader()
        for r in rijen:
            w.writerow({k: nl(v) for k, v in r.items()})
    print(f"  {pad.relative_to(ROOT)}: {len(rijen)} rijen")


def maak():
    wedstrijden = lees(DATA / "speler_wedstrijden.csv")
    spelers = {str(s["opta_id"]): s for s in lees(DATA / "spelers.csv")}
    carriere = lees_carriere()
    print("Carrièredata:", "gebruikt" if carriere else f"niet gevonden ({CARRIERE.relative_to(ROOT)}), alleen dit seizoen")
    uit = V.bereken(wedstrijden, carriere)
    rijen = []
    for opta, v in uit.items():
        s = spelers.get(opta)
        if s is None:  # niet meer bij een Eredivisieclub
            continue
        v["club"], v["positie"] = s["club"], s["positie"]
        kans = s.get("kans_volgende_ronde")
        if s.get("status") not in (None, "", "a") and kans in (None, ""):
            kans = 0  # geblesseerd/geschorst zonder percentage
        v["kans_volgende_ronde"] = kans
        v["xg_wedstrijd"], v["xa_wedstrijd"], v["verwachte_aanvalspunten"] = V.per_wedstrijd(v, kans)
        rijen.append(v)
    rijen.sort(key=lambda r: -r["verwachte_aanvalspunten"])
    schrijf(DATA / "verwachting.csv", rijen)


# --- Terugtoets ---

def poisson_verlies(verwacht, echt):
    """Negatieve log-likelihood van een Poisson-verdeling (lager is beter)."""
    verwacht = max(verwacht, 1e-6)
    return verwacht - echt * math.log(verwacht) + math.lgamma(echt + 1)


def toets_score(wedstrijden, voorspel, tot_ronde, eind_ronde, sleutel):
    """Gemiddeld Poisson-verlies op de wedstrijden na tot_ronde.

    We vermenigvuldigen het voorspelde tempo per 90 met de minuten die de speler
    echt speelde, zodat we alleen het tempo toetsen en niet de speeltijd.
    """
    totaal, n = 0.0, 0
    for w in wedstrijden:
        r = int(w["ronde"])
        m = V._getal(w["minuten"])
        if not (tot_ronde < r <= eind_ronde) or m <= 0:
            continue
        tempo = voorspel(str(w["opta_id"]), w["positie"])
        totaal += poisson_verlies(tempo * m / 90, V._getal(w[sleutel]))
        n += 1
    return totaal / n if n else float("nan")


def toets(tot_ronde, eind_ronde):
    wedstrijden = lees(DATA / "speler_wedstrijden.csv")
    carriere = lees_carriere()
    gem = V.positie_gemiddelden([w for w in wedstrijden if int(w["ronde"]) <= tot_ronde])
    print(f"Voorspellen met rondes 1-{tot_ronde}, toetsen op rondes {tot_ronde + 1}-{eind_ronde}.")
    print("Poisson-verlies per speler per wedstrijd, lager is beter.\n")

    def model(**kw):
        uit = V.bereken(wedstrijden, tot_ronde=tot_ronde, **kw)
        return lambda sleutel: (lambda o, p: uit[o]["xg90" if sleutel == "goals" else "xa90"]
                                if o in uit else gem.get(p, {}).get(sleutel, 0))

    ruw = V.bereken(wedstrijden, tot_ronde=tot_ronde, halfwaarde=1e9, prior_minuten={"goals": 1e-9, "assists": 1e-9})
    varianten = [
        ("Positiegemiddelde", lambda s: lambda o, p: gem.get(p, {}).get(s, 0)),
        ("Goals/assists per 90 dit seizoen", lambda s: lambda o, p: ruw[o]["xg90" if s == "goals" else "xa90"] if o in ruw else gem.get(p, {}).get(s, 0)),
        ("Model, alleen dit seizoen", model()),
    ]
    if carriere:
        varianten.append(("Model met carrièredata", model(carriere=carriere)))
        varianten.append(("Carrière zonder afname", model(carriere=carriere, afname_minuten=0)))
    print(f"{'':36} {'goals':>8} {'assists':>8}")
    for naam, f in varianten:
        print(f"{naam:36} {toets_score(wedstrijden, f('goals'), tot_ronde, eind_ronde, 'goals'):8.4f}"
              f" {toets_score(wedstrijden, f('assists'), tot_ronde, eind_ronde, 'assists'):8.4f}")


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--toets", action="store_true", help="terugtoets in plaats van data/verwachting.csv schrijven")
    p.add_argument("--tot", type=int, default=7, help="terugtoets: voorspellen met rondes t/m deze ronde (standaard 7)")
    p.add_argument("--eind", type=int, default=13, help="terugtoets: toetsen t/m deze ronde (standaard 13)")
    a = p.parse_args()
    if a.toets:
        toets(a.tot, a.eind)
    else:
        maak()


if __name__ == "__main__":
    main()
