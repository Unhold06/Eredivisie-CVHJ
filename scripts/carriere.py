"""Haalt de carrièrestatistieken op van alle spelers die nu in de Eredivisie spelen.

Gebruik:

    python scripts/carriere.py

Bronnen:
- Spelers van dit seizoen: https://github.com/TopMarx/eredivisie (kopie van de
  Eredivisie Fantasy API).
- Carrière: https://github.com/dcaribou/transfermarkt-datasets, een gratis
  dump van Transfermarkt met per speler per wedstrijd minuten, goals,
  assists en kaarten, over 65 competities (topcompetities, bekers, Europese
  toernooien en interlands). Let op: die dump wordt sinds juli 2026 niet meer
  bijgewerkt en loopt tot eind juni 2026. Het lopende seizoen komt uit
  TopMarx. De data is van Transfermarkt afkomstig: alleen voor eigen gebruik.

Resultaat in data/carriere/ (puntkomma-gescheiden, opent direct in Excel):
    koppeling.csv            welke Transfermarkt-speler bij welke TopMarx-speler hoort
    niet_gekoppeld.csv       spelers zonder (zekere) koppeling, met kandidaten
    carriere_seizoenen.csv   per speler per seizoen per competitie de statistieken
    koppeling_handmatig.csv  door jou in te vullen: opta_id;tm_speler_id
                             (overschrijft de automatische koppeling; tm_speler_id
                             staat in de Transfermarkt-URL, .../spieler/<id>)

Alleen de standaardbibliotheek van Python is nodig. De download is groot
(~100 MB), daarom draait dit via GitHub Actions en niet bij elke ophaalrun.
"""

import csv
import gzip
import io
import json
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.request
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
UIT = ROOT / "data" / "carriere"
RUW = ROOT / "data" / "ruw" / "transfermarkt"
SCHEIDING = ";"

TOPMARX = "https://raw.githubusercontent.com/TopMarx/eredivisie/main/latest/eredivisie-bootstrap.json"
TM = "https://pub-e682421888d945d684bcae8890b0ec20.r2.dev/data/{}.csv.gz"
POSITIES = {1: "K", 2: "V", 3: "M", 4: "A"}

# Clubnaam in TopMarx -> woorden die in de Transfermarkt-clubnaam moeten staan.
CLUB_ALIAS = {
    "ajax": ["ajax"],
    "az": ["az", "alkmaar"],
    "nec": ["nec", "nijmegen"],
    "psv": ["psv"],
    "scheerenveen": ["heerenveen"],
    "fcgroningen": ["groningen"],
    "fctwente": ["twente"],
    "fcutrecht": ["utrecht"],
    "feyenoord": ["feyenoord"],
    "fortunasittard": ["fortuna", "sittard"],
    "goaheadeagles": ["go", "ahead", "eagles"],
    "peczwolle": ["zwolle"],
    "spartarotterdam": ["sparta"],
    "telstar": ["telstar"],
    "excelsior": ["excelsior"],
    "adodenhaag": ["ado"],
    "sccambuur": ["cambuur"],
    "willemii": ["willem", "ii"],
}


# ---------------------------------------------------------------- hulpjes

def download(url, pogingen=4):
    fout = None
    for i in range(pogingen):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "eredivisie-cvhj"})
            with urllib.request.urlopen(req, timeout=300) as r:
                return r.read()
        except (urllib.error.URLError, TimeoutError) as e:
            fout = e
            time.sleep(2 ** i)
    raise RuntimeError(f"Ophalen mislukt: {url} ({fout})")


def tm_tabel(naam):
    """Leest een Transfermarkt-tabel; bewaart de download in data/ruw (niet in git)."""
    RUW.mkdir(parents=True, exist_ok=True)
    pad = RUW / f"{naam}.csv.gz"
    if not pad.exists():
        print(f"Download {naam} ...", flush=True)
        pad.write_bytes(download(TM.format(naam)))
    with gzip.open(pad, "rt", encoding="utf-8", newline="") as f:
        yield from csv.DictReader(f)


_VERVANG = str.maketrans({"ø": "o", "Ø": "o", "æ": "ae", "Æ": "ae", "ß": "ss",
                          "ı": "i", "ł": "l", "Ł": "l", "đ": "d", "Đ": "d", "þ": "th"})


def norm(tekst):
    """'Søren  Tengstedt-Ü' -> 'soren tengstedt u'."""
    tekst = (tekst or "").translate(_VERVANG)
    tekst = unicodedata.normalize("NFKD", tekst)
    tekst = "".join(c for c in tekst if not unicodedata.combining(c)).lower()
    return " ".join(re.sub(r"[^a-z0-9]+", " ", tekst).split())


def schrijf(pad, kolommen, rijen):
    pad.parent.mkdir(parents=True, exist_ok=True)
    with open(pad, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=kolommen, delimiter=SCHEIDING, extrasaction="ignore")
        w.writeheader()
        w.writerows(rijen)


def seizoen(datum):
    """'2025-03-01' -> '2024/25' (seizoen begint in juli)."""
    j, m = int(datum[:4]), int(datum[5:7])
    start = j if m >= 7 else j - 1
    return f"{start}/{str(start + 1)[2:]}"


def getal(x):
    try:
        return int(float(x))
    except (TypeError, ValueError):
        return 0


# ---------------------------------------------------------------- koppelen

def club_past(tm_clubnaam, topmarx_club):
    woorden = CLUB_ALIAS.get(norm(topmarx_club).replace(" ", ""), norm(topmarx_club).split())
    tm = norm(tm_clubnaam).split()
    return all(w in tm for w in woorden)


def naam_score(speler, tm):
    """3 = volledige naam gelijk, 2 = alle woorden van de een in de ander,
    1 = achternaam gelijk en zelfde eerste letter voornaam, 0 = geen match."""
    vol = norm(f"{speler['first_name']} {speler['second_name']}")
    varianten = {vol, norm(speler.get("known_name")), norm(f"{speler['first_name']} {speler['web_name']}")} - {""}
    if len(norm(speler.get("web_name")).split()) >= 2:  # bv. 'Marcos Leonardo'
        varianten.add(norm(speler["web_name"]))
    tm_vol = norm(tm["name"])
    if tm_vol in varianten:
        return 3
    tm_w = set(tm_vol.split())
    voornaam = norm(speler["first_name"]).split()[:1]
    for v in {vol, norm(speler.get("known_name"))} - {""}:
        w = set(v.split())
        if voornaam and voornaam[0] not in tm_w:
            continue  # deelmatch alleen met dezelfde voornaam ('Wiebe' is geen 'Arjen')
        if len(w) >= 2 and len(tm_w) >= 2 and (w <= tm_w or tm_w <= w):
            return 2
    achter = norm(speler["second_name"])
    voor = norm(speler["first_name"])
    if achter and achter == norm(tm["last_name"]) and voor[:1] == norm(tm["first_name"])[:1]:
        return 1
    if norm(speler.get("web_name")) and norm(speler["web_name"]) == tm_vol:  # spelers met één naam
        return 2
    return 0


def koppel(speler, clubnaam, index, tm_clubs):
    """Geeft (beste_tm_speler, methode, kandidaten)."""
    sleutels = {norm(speler["second_name"]).split()[-1:][0] if norm(speler["second_name"]) else "",
                norm(speler["web_name"]).split()[-1:][0] if norm(speler["web_name"]) else ""} - {""}
    kandidaten = []
    gezien = set()
    for s in sleutels:
        for tm in index.get(s, []):
            if tm["player_id"] in gezien:
                continue
            gezien.add(tm["player_id"])
            ns = naam_score(speler, tm)
            if not ns:
                continue
            club_ok = club_past(tm_clubs.get(tm["current_club_id"], tm.get("current_club_name", "")), clubnaam)
            recent = getal(tm.get("last_season")) >= 2024
            kandidaten.append((ns * 10 + club_ok * 5 + recent, ns, club_ok, tm))
    if not kandidaten:
        return None, "geen", []
    kandidaten.sort(key=lambda k: -k[0])
    beste = kandidaten[0]
    gelijk = [k for k in kandidaten if k[0] == beste[0]]
    if len(gelijk) > 1:
        return None, "twijfel", kandidaten
    _, ns, club_ok, tm = beste
    zelfde_naam = [k for k in kandidaten if k[1] >= ns]
    if club_ok and ns >= 1:
        methode = "naam+club"
    elif ns == 3 and len(zelfde_naam) == 1:
        methode = "naam (andere club)"  # vaak een zomertransfer na de laatste update
    elif ns == 2 and len(zelfde_naam) == 1 and getal(tm.get("last_season")) >= 2024:
        methode = "naam deels (andere club), controleren"
    else:
        return None, "twijfel", kandidaten
    return tm, methode, kandidaten


# ---------------------------------------------------------------- hoofdprogramma

def main():
    boot = json.loads(download(TOPMARX))
    clubs = {t["id"]: t["name"] for t in boot["teams"]}
    spelers = [p for p in boot["elements"] if not p.get("removed")]
    print(f"{len(spelers)} spelers uit TopMarx")

    tm_clubs = {c["club_id"]: c["name"] for c in tm_tabel("clubs")}
    competities = {c["competition_id"]: c for c in tm_tabel("competitions")}
    tm_spelers = {}
    index = defaultdict(list)
    for p in tm_tabel("players"):
        tm_spelers[p["player_id"]] = p
        for w in set(norm(p["name"]).split()[-1:] + norm(p["last_name"]).split()[-1:]):
            index[w].append(p)
    print(f"{len(tm_spelers)} spelers uit Transfermarkt")

    handmatig_pad = UIT / "koppeling_handmatig.csv"
    handmatig = {}
    if handmatig_pad.exists():
        with open(handmatig_pad, encoding="utf-8-sig", newline="") as f:
            for r in csv.DictReader(f, delimiter=SCHEIDING):
                if (r.get("opta_id") or "").strip() and (r.get("tm_speler_id") or "").strip():
                    handmatig[r["opta_id"].strip()] = r["tm_speler_id"].strip()
    else:
        schrijf(handmatig_pad, ["opta_id", "naam", "tm_speler_id"], [])

    koppelingen, niet = [], []
    for p in spelers:
        opta = (p.get("opta_code") or "").lstrip("p")
        naam = f"{p['first_name']} {p['second_name']}".strip()
        club = clubs.get(p["team"], "")
        basis = {"opta_id": opta, "naam": naam, "club": club,
                 "positie": POSITIES.get(p["element_type"], "")}
        if opta in handmatig and handmatig[opta] in tm_spelers:
            tm, methode = tm_spelers[handmatig[opta]], "handmatig"
            kand = []
        else:
            tm, methode, kand = koppel(p, club, index, tm_clubs)
        if tm is None:
            niet.append({**basis, "reden": methode, "kandidaten": " | ".join(
                f"{k[3]['player_id']} {k[3]['name']} ({tm_clubs.get(k[3]['current_club_id'], '?')}, "
                f"{k[3].get('date_of_birth', '')[:10]})" for k in kand[:5])})
            continue
        koppelingen.append({**basis, "tm_speler_id": tm["player_id"], "tm_naam": tm["name"],
                            "tm_club": tm_clubs.get(tm["current_club_id"], tm.get("current_club_name", "")),
                            "methode": methode, "geboortedatum": (tm.get("date_of_birth") or "")[:10],
                            "tm_positie": tm.get("position", ""), "tm_subpositie": tm.get("sub_position", ""),
                            "marktwaarde_eur": tm.get("market_value_in_eur", ""),
                            "hoogste_marktwaarde_eur": tm.get("highest_market_value_in_eur", ""),
                            "tm_url": tm.get("url", "")})
    print(f"{len(koppelingen)} gekoppeld, {len(niet)} niet gekoppeld")

    # Peildatum van de marktwaarde: de laatste waardering in de dump. Die loopt
    # achter op de website van Transfermarkt; zo is zichtbaar hoe oud hij is.
    gekoppeld = {k["tm_speler_id"] for k in koppelingen}
    peil = {}
    nieuwste = ""
    try:
        for v in tm_tabel("player_valuations"):
            pid, d = v.get("player_id"), (v.get("date") or "")[:10]
            nieuwste = max(nieuwste, d)
            if pid in gekoppeld and d > peil.get(pid, ""):
                peil[pid] = d
    except Exception as e:  # zonder waarderingen werkt de rest gewoon
        print(f"Marktwaarde-datums niet gelezen: {e}")
    for k in koppelingen:
        k["marktwaarde_datum"] = peil.get(k["tm_speler_id"], "")

    per_tm = {k["tm_speler_id"]: k for k in koppelingen}
    totaal = defaultdict(lambda: defaultdict(int))
    for a in tm_tabel("appearances"):
        k = per_tm.get(a["player_id"])
        if not k or not a.get("date"):
            continue
        sleutel = (k["opta_id"], seizoen(a["date"]), a["competition_id"], a.get("player_club_id", ""))
        t = totaal[sleutel]
        t["wedstrijden"] += 1
        t["minuten"] += getal(a.get("minutes_played"))
        t["goals"] += getal(a.get("goals"))
        t["assists"] += getal(a.get("assists"))
        t["geel"] += getal(a.get("yellow_cards"))
        t["rood"] += getal(a.get("red_cards"))

    namen = {k["opta_id"]: k["naam"] for k in koppelingen}
    rijen = []
    for (opta, sz, comp, club_id), t in totaal.items():
        c = competities.get(comp, {})
        per90 = 90 / t["minuten"] if t["minuten"] else 0
        rijen.append({"opta_id": opta, "naam": namen[opta], "seizoen": sz, "competitie_id": comp,
                      "competitie": c.get("name", comp), "land": c.get("country_name", ""),
                      "type": c.get("type", ""), "club": tm_clubs.get(club_id, club_id), **t,
                      "goals_per_90": f"{t['goals'] * per90:.2f}".replace(".", ","),
                      "assists_per_90": f"{t['assists'] * per90:.2f}".replace(".", ",")})
    rijen.sort(key=lambda r: (r["naam"], r["seizoen"], r["competitie"]))

    schrijf(UIT / "koppeling.csv", ["opta_id", "naam", "club", "positie", "tm_speler_id", "tm_naam",
                                    "tm_club", "methode", "geboortedatum", "tm_positie", "tm_subpositie",
                                    "marktwaarde_eur", "hoogste_marktwaarde_eur", "marktwaarde_datum", "tm_url"],
            sorted(koppelingen, key=lambda r: (r["club"], r["naam"])))
    schrijf(UIT / "niet_gekoppeld.csv", ["opta_id", "naam", "club", "positie", "reden", "kandidaten"],
            sorted(niet, key=lambda r: (r["club"], r["naam"])))
    schrijf(UIT / "carriere_seizoenen.csv",
            ["opta_id", "naam", "seizoen", "competitie_id", "competitie", "land", "type", "club",
             "wedstrijden", "minuten", "goals", "assists", "geel", "rood", "goals_per_90", "assists_per_90"],
            rijen)
    laatste = max((r["seizoen"] for r in rijen), default="?")
    (UIT / "bron.txt").write_text(
        f"Opgehaald: {datetime.now(timezone.utc):%Y-%m-%d %H:%M} UTC\n"
        f"Laatste seizoen in Transfermarkt-dump: {laatste}\n"
        f"Nieuwste marktwaarde in dump: {nieuwste or '?'}\n"
        f"Gekoppeld: {len(koppelingen)} van {len(spelers)} spelers\n", encoding="utf-8")
    print(f"{len(rijen)} seizoensregels geschreven naar {UIT}")


if __name__ == "__main__":
    main()
