"""Haalt alle Eredivisie-data op en zet die om naar CSV's voor CVHJ.

Gebruik:

    python scripts/ophalen.py

Bron: https://github.com/TopMarx/eredivisie (een kopie van de officiële
Eredivisie Fantasy API, meerdere keren per dag ververst).

Resultaat in de map data/:
    clubs.csv               clubs
    speelrondes.csv         speelrondes met deadline en periode
    wedstrijden.csv         alle wedstrijden met uitslag
    spelers.csv             spelers met status, blessurenieuws, kans om te spelen en CVHJ-prijs
                            (prijs_bron: 'ingevoerd' uit prijzen.csv of 'geschat')
    speler_wedstrijden.csv  per speler per wedstrijd de statistieken en CVHJ-punten
    posities.csv            CVHJ-posities die afwijken van de bron (vul je zelf in)
    prijzen.csv             CVHJ-prijzen (vul je zelf in; nieuwe spelers worden toegevoegd)
De ruwe JSON komt in data/ruw/ (niet in git).

Alleen de standaardbibliotheek van Python is nodig.
"""

import csv
import json
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from cvhj import punten as punten_mod  # noqa: E402
from cvhj import spelregels as R  # noqa: E402

BRON = "https://raw.githubusercontent.com/TopMarx/eredivisie/main/latest"
DATA = ROOT / "data"
RUW = DATA / "ruw"
SCHEIDING = ";"  # opent direct goed in een Nederlandse Excel


def download(url, pogingen=4):
    for i in range(pogingen):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "eredivisie-cvhj"})
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            fout = e
        except urllib.error.URLError as e:
            fout = e
        time.sleep(2 ** i)
    raise RuntimeError(f"Ophalen mislukt: {url} ({fout})")


def haal_json(naam):
    inhoud = download(f"{BRON}/{naam}")
    if inhoud is None:
        return None
    (RUW / naam).write_bytes(inhoud)
    return json.loads(inhoud)


def schrijf_csv(pad, rijen, kolommen):
    with open(pad, "w", newline="", encoding="utf-8-sig") as f:
        w = csv.DictWriter(f, fieldnames=kolommen, delimiter=SCHEIDING, extrasaction="ignore")
        w.writeheader()
        w.writerows(rijen)
    print(f"  {pad.relative_to(ROOT)}: {len(rijen)} rijen")


def schrijf_bron(manifest):
    """Hoe vers is de bron? Voor de waarschuwing in de webapp en scripts/bron_check.py.
    Alleen gegevens van de bron zelf, zodat het bestand niet bij elke run verandert."""
    bron = {
        "bron": "TopMarx/eredivisie",
        "seizoen": manifest.get("season"),
        "laatste_run": manifest.get("last_run"),
        "huidige_ronde": manifest.get("current_gw"),
        "laatste_afgesloten_ronde": manifest.get("last_closed_gw"),
        "compleet": manifest.get("completed"),
        "mislukt": len(manifest.get("failed_ids") or []),
    }
    (DATA / "bron.json").write_text(json.dumps(bron, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def lees_prijs(tekst):
    tekst = (tekst or "").strip().replace("€", "").replace(",", ".")
    if not tekst:
        return None
    try:
        return float(tekst)
    except ValueError:
        return None


def lees_posities():
    """Handmatige CVHJ-posities uit data/posities.csv; die gaan voor op de bron."""
    pad = DATA / "posities.csv"
    if not pad.exists():
        schrijf_csv(pad, [], ["opta_id", "naam", "positie"])
        return {}
    uit = {}
    with open(pad, newline="", encoding="utf-8-sig") as f:
        for r in csv.DictReader(f, delimiter=SCHEIDING):
            pos = (r.get("positie") or "").strip().upper()[:1]
            if pos not in R.POSITIE_NAAM:
                print(f"  let op: onbekende positie '{r.get('positie')}' voor {r.get('naam')}, overgeslagen")
                continue
            uit[str(r["opta_id"]).strip()] = pos
    return uit


def naam_van(e):
    return e.get("known_name") or f"{e['first_name']} {e['second_name']}".strip()


def bijwerken_prijzen(spelers):
    """Houdt data/prijzen.csv bij: ingevulde prijzen blijven staan, nieuwe spelers komen erbij."""
    pad = DATA / "prijzen.csv"
    bestaand = {}
    if pad.exists():
        with open(pad, newline="", encoding="utf-8-sig") as f:
            for r in csv.DictReader(f, delimiter=SCHEIDING):
                bestaand[str(r["opta_id"]).strip()] = r.get("prijs", "")
    rijen = []
    for s in spelers:
        rijen.append({
            "opta_id": s["opta_id"],
            "naam": s["naam"],
            "club": s["club"],
            "positie": s["positie"],
            "prijs": bestaand.get(str(s["opta_id"]), ""),
        })
    # Spelers die niet meer in de bron staan maar wel een prijs hebben, bewaren we.
    huidige = {str(s["opta_id"]) for s in spelers}
    with_oud = []
    if pad.exists():
        with open(pad, newline="", encoding="utf-8-sig") as f:
            for r in csv.DictReader(f, delimiter=SCHEIDING):
                if str(r["opta_id"]).strip() not in huidige and (r.get("prijs") or "").strip():
                    with_oud.append(r)
    rijen.sort(key=lambda r: (r["club"], "KVMA".index(r["positie"]), r["naam"]))
    schrijf_csv(pad, rijen + with_oud, ["opta_id", "naam", "club", "positie", "prijs"])
    return {k: lees_prijs(v) for k, v in bestaand.items()}


def is_afgelast(fx, nu=None):
    """Afgelast of uitgesteld? De bron zegt het niet met zoveel woorden. Een
    afgelaste wedstrijd blijft daar 'begonnen' staan, met 0 minuten en zonder
    uitslag, of verliest zijn ronde (event leeg) tot er een nieuwe datum is."""
    if fx.get("finished") or fx.get("finished_provisional"):
        return False
    if fx.get("event") is None:
        return True
    if not fx.get("kickoff_time") or fx.get("minutes") or fx.get("team_h_score") is not None:
        return False
    nu = nu or datetime.now(timezone.utc)
    aftrap = datetime.fromisoformat(fx["kickoff_time"].replace("Z", "+00:00"))
    return nu - aftrap > timedelta(hours=4)


def main():
    RUW.mkdir(parents=True, exist_ok=True)
    print("Ophalen van", BRON)
    manifest = haal_json("fetch-manifest.json") or {}
    boot = haal_json("eredivisie-bootstrap.json")
    fixtures = haal_json("eredivisie-fixtures.json")
    if not boot or fixtures is None:
        raise SystemExit("Bootstrap of wedstrijden niet gevonden bij de bron.")
    print(f"  seizoen {manifest.get('season')}, laatste ophaalrun bron: {manifest.get('last_run')}")
    schrijf_bron(manifest)

    clubs = {t["id"]: t for t in boot["teams"]}

    # Clubs
    schrijf_csv(DATA / "clubs.csv", [
        {"club_id": t["id"], "opta_id": t["code"], "naam": t["name"], "afkorting": t["short_name"]}
        for t in boot["teams"]
    ], ["club_id", "opta_id", "naam", "afkorting"])

    # Speelrondes
    schrijf_csv(DATA / "speelrondes.csv", [
        {
            "ronde": ev["id"],
            "periode": R.periode_van_ronde(ev["id"]),
            "deadline": ev["deadline_time"],
            "afgelopen": ev["finished"],
            "gecontroleerd": ev["data_checked"],
            "huidig": ev["is_current"],
            "volgende": ev["is_next"],
        }
        for ev in boot["events"]
    ], ["ronde", "periode", "deadline", "afgelopen", "gecontroleerd", "huidig", "volgende"])

    # Wedstrijden
    wedstrijden = []
    for fx in sorted(fixtures, key=lambda x: (x["event"] or 99, x["kickoff_time"] or "")):
        th, ta = clubs.get(fx["team_h"], {}), clubs.get(fx["team_a"], {})
        wedstrijden.append({
            "wedstrijd_id": fx["id"],
            "ronde": fx["event"],
            "periode": R.periode_van_ronde(fx["event"]) if fx["event"] else None,
            "aftrap": fx["kickoff_time"],
            "thuis": th.get("name"),
            "uit": ta.get("name"),
            "thuis_goals": fx["team_h_score"],
            "uit_goals": fx["team_a_score"],
            "begonnen": fx["started"],
            "afgelopen": fx["finished"] or fx.get("finished_provisional"),
            "definitief": fx["finished"],
            "afgelast": is_afgelast(fx),
        })
    schrijf_csv(DATA / "wedstrijden.csv", wedstrijden, list(wedstrijden[0]))

    # Spelers
    posities = lees_posities()
    spelers = []
    for e in boot["elements"]:
        bron_pos = R.POSITIES[e["element_type"]]
        spelers.append({
            "speler_id": e["id"],
            "opta_id": e["code"],
            "naam": naam_van(e),
            "korte_naam": e["web_name"],
            "club": clubs[e["team"]]["name"],
            "positie": posities.get(str(e["code"]), bron_pos),
            "positie_fantasy": bron_pos,
            "status": e["status"],
            "kans_volgende_ronde": e["chance_of_playing_next_round"],
            "nieuws": (e.get("news") or "").replace("\n", " "),
            "minuten": e["minutes"],
            "goals": e["goals_scored"],
            "assists": e["assists"],
            "geel": e["yellow_cards"],
            "rood": e["red_cards"],
            "reddingen": e["saves"],
            "fantasy_startprijs": (e["now_cost"] - e["cost_change_start"]) / 10,
        })
    prijzen = bijwerken_prijzen(spelers)

    # Per speler per wedstrijd
    rijen = []
    totaal = {}
    per_id = {s["speler_id"]: s for s in spelers}
    for t in boot["teams"]:
        data = haal_json(f"players-{t['code']}.json")
        if not data:
            continue
        for p in data["players"]:
            s = per_id.get(p["player_id"])
            if s is None:
                continue
            for h in p["history"]:
                pnt, delen = punten_mod.bereken(s["positie"], h)
                totaal[s["speler_id"]] = totaal.get(s["speler_id"], 0) + pnt
                tegen = clubs.get(h["opponent_team"], {}).get("name")
                rijen.append({
                    "ronde": h["round"],
                    "periode": R.periode_van_ronde(h["round"]),
                    "wedstrijd_id": h["fixture"],
                    "speler_id": s["speler_id"],
                    "opta_id": s["opta_id"],
                    "naam": s["naam"],
                    "club": s["club"],
                    "positie": s["positie"],
                    "tegenstander": tegen,
                    "thuis": h["was_home"],
                    "minuten": h["minutes"],
                    "goals": h["goals_scored"],
                    "assists": h["assists"],
                    "tegengoals": h["goals_conceded"],
                    "reddingen": h["saves"],
                    "geel": h["yellow_cards"],
                    "rood": h["red_cards"],
                    "penalty_gestopt": h["penalties_saved"],
                    "penalty_gemist": h["penalties_missed"],
                    "eigen_goals": h["own_goals"],
                    "cvhj_punten": pnt,
                    "cvhj_opbouw": " ".join(f"{k}:{v}" for k, v in delen.items()),
                })
    rijen.sort(key=lambda r: (r["ronde"], r["club"], r["naam"]))
    schrijf_csv(DATA / "speler_wedstrijden.csv", rijen, list(rijen[0]) if rijen else ["ronde"])

    for s in spelers:
        ingevoerd = prijzen.get(str(s["opta_id"]))
        if ingevoerd is not None:
            s["prijs"], s["prijs_bron"] = ingevoerd, "ingevoerd"
        else:
            s["prijs"], s["prijs_bron"] = R.schat_prijs(s["fantasy_startprijs"]), "geschat"
        s["cvhj_punten"] = totaal.get(s["speler_id"], 0)
    spelers.sort(key=lambda s: -s["cvhj_punten"])
    schrijf_csv(DATA / "spelers.csv", spelers, list(spelers[0]))
    print("Klaar.")


if __name__ == "__main__":
    main()
