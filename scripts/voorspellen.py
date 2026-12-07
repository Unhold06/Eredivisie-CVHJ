"""Voorspelt Eredivisie-uitslagen, simuleert de rest van het seizoen en rekent
verwachte CVHJ-punten per speler uit (met de tegenstander erbij).

Gebruik:

    python scripts/voorspellen.py           schrijft de bestanden hieronder
    python scripts/voorspellen.py --toets   terugtoets: hoe goed voorspelt het model?

Leest data/wedstrijden.csv, data/clubs.csv, data/speler_wedstrijden.csv,
data/spelers.csv en data/verwachting.csv. Vorig seizoen (2025/26) komt uit
data/vorig_seizoen/wedstrijden.csv; staat dat er niet, dan halen we het op bij
TopMarx/eredivisie.

Schrijft in data/:
    voorspellingen.csv              per wedstrijd: verwachte goals, kansen, voorspelde uitslag.
                                    Gespeelde wedstrijden met de voorspelling van vóór die ronde.
    team_ratings.csv                per club: Elo, aanval, verdediging (nu)
    team_ratings_historie.csv       per club per ronde: rating vóór die ronde
    eindstand_simulatie.csv         Monte Carlo: kans per eindpositie
    verwachte_punten_wedstrijden.csv  per speler per nog te spelen wedstrijd
    verwachte_punten.csv            per speler: volgende ronde, rest van de periode, per periode
    model_toets.csv                 hoe goed het model het tot nu toe deed
Uitleg van het model staat in cvhj/uitslagen.py en cvhj/verwachte_punten.py.
"""

import argparse
import csv
import math
import sys
import urllib.request
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from cvhj import spelregels as R  # noqa: E402
from cvhj import uitslagen as U  # noqa: E402
from cvhj import verwachte_punten as VP  # noqa: E402

DATA = ROOT / "data"
VORIG = DATA / "vorig_seizoen" / "wedstrijden.csv"
VORIG_BRON = "https://raw.githubusercontent.com/TopMarx/eredivisie/main/data/2025/csv/fixtures.csv"
SCHEIDING = ";"
RUNS = 10000


def lees(pad, scheiding=SCHEIDING):
    with open(pad, newline="", encoding="utf-8-sig") as f:
        return list(csv.DictReader(f, delimiter=scheiding))


def nl(x):
    return str(x).replace(".", ",") if isinstance(x, float) else x


def schrijf(pad, kolommen, rijen, komma=True):
    with open(pad, "w", newline="", encoding="utf-8-sig") as f:
        w = csv.DictWriter(f, fieldnames=kolommen, delimiter=SCHEIDING, extrasaction="ignore")
        w.writeheader()
        for r in rijen:
            w.writerow({k: (nl(v) if komma else v) for k, v in r.items()})
    print(f"  {pad.relative_to(ROOT)}: {len(rijen)} rijen")


def waar(x):
    return str(x).strip().lower() == "true"


# --- Data laden ---

def vorig_seizoen():
    """Uitslagen 2025/26 als lijst dicts (thuis/uit = opta_id)."""
    if not VORIG.exists():
        print("Vorig seizoen ophalen:", VORIG_BRON)
        VORIG.parent.mkdir(parents=True, exist_ok=True)
        req = urllib.request.Request(VORIG_BRON, headers={"User-Agent": "eredivisie-cvhj"})
        with urllib.request.urlopen(req, timeout=60) as r:
            ruw = r.read().decode("utf-8-sig")
        rijen = list(csv.DictReader(ruw.splitlines()))
        with open(VORIG, "w", newline="", encoding="utf-8-sig") as f:
            w = csv.writer(f, delimiter=SCHEIDING)
            w.writerow(["ronde", "aftrap", "thuis_opta", "thuis", "uit_opta", "uit", "thuis_goals", "uit_goals"])
            for r in rijen:
                if waar(r["finished"]):
                    w.writerow([r["gameweek"], r["kickoff_time"], r["team_h_opta_id"], r["team_h_name"],
                                r["team_a_opta_id"], r["team_a_name"], r["team_h_score"], r["team_a_score"]])
    uit = []
    for r in lees(VORIG):
        uit.append({"thuis": r["thuis_opta"], "uit": r["uit_opta"], "thuis_goals": int(r["thuis_goals"]),
                    "uit_goals": int(r["uit_goals"]), "aftrap": U.datum(r["aftrap"]), "ronde": int(r["ronde"])})
    return uit


def laad():
    clubs = lees(DATA / "clubs.csv")
    naam_opta = {c["naam"]: c["opta_id"] for c in clubs}
    opta_naam = {c["opta_id"]: c["naam"] for c in clubs}
    alle = []
    for r in lees(DATA / "wedstrijden.csv"):
        gespeeld = waar(r["afgelopen"]) and r["thuis_goals"] != ""
        alle.append({
            "id": r["wedstrijd_id"], "ronde": int(r["ronde"]) if r["ronde"] else None,
            "periode": r["periode"], "aftrap_tekst": r["aftrap"],
            "aftrap": U.datum(r["aftrap"]) if r["aftrap"] else None,
            "thuis_naam": r["thuis"], "uit_naam": r["uit"],
            "thuis": naam_opta[r["thuis"]], "uit": naam_opta[r["uit"]],
            "gespeeld": gespeeld,
            "afgelast": waar(r.get("afgelast", "")),
            "thuis_goals": int(r["thuis_goals"]) if gespeeld else None,
            "uit_goals": int(r["uit_goals"]) if gespeeld else None,
        })
    rondes = {int(r["ronde"]): r for r in lees(DATA / "speelrondes.csv")}
    return clubs, opta_naam, alle, rondes


def promovendus_prior(vorig_model, vorig_stand_onder):
    """Startwaarde voor promovendi: gemiddelde van de laagst geëindigde clubs vorig seizoen."""
    a = [vorig_model.aanval[t] for t in vorig_stand_onder]
    d = [vorig_model.verdediging[t] for t in vorig_stand_onder]
    return (math.exp(sum(map(math.log, a)) / len(a)), math.exp(sum(map(math.log, d)) / len(d)))


def stand(wedstrijden, teams):
    s = {t: [0, 0, 0] for t in teams}
    for w in wedstrijden:
        x, y, t, u = w["thuis_goals"], w["uit_goals"], w["thuis"], w["uit"]
        s.setdefault(t, [0, 0, 0])
        s.setdefault(u, [0, 0, 0])
        s[t][1] += x - y
        s[u][1] += y - x
        s[t][2] += x
        s[u][2] += y
        if x > y:
            s[t][0] += 3
        elif x == y:
            s[t][0] += 1
            s[u][0] += 1
        else:
            s[u][0] += 3
    return s


class Context:
    """Alles wat nodig is om op een willekeurig moment een model te schatten."""

    def __init__(self, halfwaarde=None, prior_wedstrijden=None):
        self.clubs, self.opta_naam, self.alle, self.rondes = laad()
        self.teams = [c["opta_id"] for c in self.clubs]
        self.vorig = vorig_seizoen()
        self.halfwaarde = halfwaarde
        self.prior_wedstrijden = prior_wedstrijden
        # Vorig seizoen los schatten om de promovendi een startwaarde te geven.
        einde_vorig = max(w["aftrap"] for w in self.vorig)
        vm = U.schat(self.vorig, einde_vorig, halfwaarde=10000, prior_wedstrijden=1)
        sv = stand(self.vorig, [])
        onder = sorted(sv, key=lambda t: (sv[t][0], sv[t][1]))[:3]
        self.promovendus = promovendus_prior(vm, onder)
        vorige_teams = {w["thuis"] for w in self.vorig}
        self.prior = {t: (1.0, 1.0) if t in vorige_teams else self.promovendus for t in self.teams}
        # Elo: vorig seizoen doorlopen, dan terug naar het gemiddelde.
        self.elo_start = U.elo_nieuw_seizoen(U.elo_reeks(self.vorig), self.teams)

    def gespeeld(self):
        return [w for w in self.alle if w["gespeeld"]]

    def model(self, op_datum):
        data = self.vorig + self.gespeeld()
        return U.schat(data, op_datum, prior=self.prior, halfwaarde=self.halfwaarde,
                       prior_wedstrijden=self.prior_wedstrijden)

    def elo(self, op_datum):
        return U.elo_reeks([w for w in self.gespeeld() if w["aftrap"] < op_datum], self.elo_start)

    def ronde_start(self, ronde):
        """Moment waarop een ronde begint: de deadline, of anders de eerste aftrap."""
        r = self.rondes.get(ronde)
        if r and r.get("deadline"):
            return U.datum(r["deadline"])
        return min(w["aftrap"] for w in self.alle if w["ronde"] == ronde)


def voorspel_alles(ctx):
    """Voorspelling per wedstrijd. Gespeeld: model van vóór de ronde. Niet gespeeld: model van nu."""
    nu_datum = max([w["aftrap"] for w in ctx.gespeeld()] + [ctx.ronde_start(1)])
    from datetime import timedelta
    nu_model = ctx.model(nu_datum + timedelta(seconds=1))
    per_ronde = {}
    uit = []
    for w in ctx.alle:
        if w["gespeeld"]:
            if w["ronde"] not in per_ronde:
                per_ronde[w["ronde"]] = ctx.model(ctx.ronde_start(w["ronde"]))
            m = per_ronde[w["ronde"]]
        else:
            m = nu_model
        lh, la = m.lambdas(w["thuis"], w["uit"])
        mat = U.kansmatrix(lh, la, m.rho)
        uit.append((w, m, mat, U.samenvatting(mat)))
    return uit, nu_model, per_ronde


def logloss_rps(s, w):
    """Log-loss en Ranked Probability Score van één 1X2-voorspelling (lager is beter)."""
    p = [s["kans_thuis"], s["kans_gelijk"], s["kans_uit"]]
    x, y = w["thuis_goals"], w["uit_goals"]
    i = 0 if x > y else 1 if x == y else 2
    echt = [1.0 if j == i else 0.0 for j in range(3)]
    ll = -math.log(max(p[i], 1e-12))
    c1 = p[0] - echt[0]
    c2 = p[0] + p[1] - echt[0] - echt[1]
    return ll, (c1 * c1 + c2 * c2) / 2, i


def toets_scores(voorspellingen, elo_per_ronde=None):
    n = ll = rps = goed = uitslag_goed = 0.0
    for w, m, mat, s in voorspellingen:
        if not w["gespeeld"]:
            continue
        a, b, i = logloss_rps(s, w)
        ll += a
        rps += b
        n += 1
        p = [s["kans_thuis"], s["kans_gelijk"], s["kans_uit"]]
        goed += p.index(max(p)) == i
        uitslag_goed += s["top"][0][0] == f"{w['thuis_goals']}-{w['uit_goals']}"
    return {"wedstrijden": int(n), "logloss": ll / n, "rps": rps / n,
            "toto_goed": goed / n, "uitslag_goed": uitslag_goed / n}


def baseline_scores(ctx):
    """Vergelijking: altijd de verdeling thuis/gelijk/uit van vorig seizoen."""
    v = ctx.vorig
    th = sum(w["thuis_goals"] > w["uit_goals"] for w in v) / len(v)
    gl = sum(w["thuis_goals"] == w["uit_goals"] for w in v) / len(v)
    s = {"kans_thuis": th, "kans_gelijk": gl, "kans_uit": 1 - th - gl, "top": [("1-1", 0)]}
    return toets_scores([(w, None, None, s) for w in ctx.gespeeld()])


def elo_scores(ctx):
    """Elo met een vaste gelijkspelkans als vergelijking."""
    gl = sum(w["thuis_goals"] == w["uit_goals"] for w in ctx.vorig) / len(ctx.vorig)
    rijen = []
    for w in ctx.gespeeld():
        r = ctx.elo(ctx.ronde_start(w["ronde"]))
        e = U.elo_verwacht(r[w["thuis"]], r[w["uit"]])
        th = max(0.02, e - gl / 2)
        s = {"kans_thuis": th, "kans_gelijk": gl, "kans_uit": max(0.02, 1 - th - gl), "top": [("1-1", 0)]}
        rijen.append((w, None, None, s))
    return toets_scores(rijen)


# --- Schrijven ---

def schrijf_voorspellingen(ctx, voorspellingen):
    kol = ["wedstrijd_id", "ronde", "periode", "aftrap", "thuis", "uit", "gespeeld", "uitslag",
           "verw_goals_thuis", "verw_goals_uit", "kans_thuis", "kans_gelijk", "kans_uit",
           "kans_cs_thuis", "kans_cs_uit", "uitslag_voorspeld", "kans_uitslag_voorspeld",
           "top_uitslagen", "voorspeld_met_data_tot"]
    rijen = []
    for w, m, mat, s in voorspellingen:
        rijen.append({
            "wedstrijd_id": w["id"], "ronde": w["ronde"], "periode": w["periode"],
            "aftrap": w["aftrap_tekst"], "thuis": w["thuis_naam"], "uit": w["uit_naam"],
            "gespeeld": int(w["gespeeld"]),
            "uitslag": f"{w['thuis_goals']}-{w['uit_goals']}" if w["gespeeld"] else "",
            "verw_goals_thuis": round(s["verw_goals_thuis"], 2), "verw_goals_uit": round(s["verw_goals_uit"], 2),
            "kans_thuis": round(s["kans_thuis"], 3), "kans_gelijk": round(s["kans_gelijk"], 3),
            "kans_uit": round(s["kans_uit"], 3), "kans_cs_thuis": round(s["kans_cs_thuis"], 3),
            "kans_cs_uit": round(s["kans_cs_uit"], 3),
            "uitslag_voorspeld": s["top"][0][0], "kans_uitslag_voorspeld": round(s["top"][0][1], 3),
            "top_uitslagen": "|".join(f"{u}:{p:.3f}" for u, p in s["top"]),
            "voorspeld_met_data_tot": (f"ronde {w['ronde'] - 1}" if w["ronde"] > 1 else "vorig seizoen") if w["gespeeld"] else "nu",
        })
    # Kansen met een punt: de webapp leest ze direct als getal.
    schrijf(DATA / "voorspellingen.csv", kol, rijen, komma=False)


def schrijf_ratings(ctx, nu_model, per_ronde, nu_elo):
    kol = ["club", "afkorting", "elo", "aanval", "verdediging", "verw_goals_voor", "verw_goals_tegen"]
    afk = {c["opta_id"]: c["afkorting"] for c in ctx.clubs}
    rijen = []
    for t in ctx.teams:
        a, d = nu_model.aanval.get(t, 1), nu_model.verdediging.get(t, 1)
        g = nu_model.gemiddelde * math.sqrt(nu_model.thuis)
        rijen.append({"club": ctx.opta_naam[t], "afkorting": afk[t], "elo": round(nu_elo[t]),
                      "aanval": round(a, 3), "verdediging": round(d, 3),
                      "verw_goals_voor": round(g * a, 2), "verw_goals_tegen": round(g * d, 2)})
    rijen.sort(key=lambda r: -r["elo"])
    schrijf(DATA / "team_ratings.csv", kol, rijen, komma=False)

    hist = []
    for ronde in sorted(per_ronde):
        m = per_ronde[ronde]
        elo = ctx.elo(ctx.ronde_start(ronde))
        for t in ctx.teams:
            hist.append({"ronde": ronde, "club": ctx.opta_naam[t], "elo": round(elo.get(t, U.ELO_START)),
                         "aanval": round(m.aanval.get(t, 1), 3), "verdediging": round(m.verdediging.get(t, 1), 3)})
    schrijf(DATA / "team_ratings_historie.csv", ["ronde", "club", "elo", "aanval", "verdediging"], hist, komma=False)


def schrijf_simulatie(ctx, voorspellingen):
    huidig = stand(ctx.gespeeld(), ctx.teams)
    resterend = [(w["thuis"], w["uit"], mat) for w, m, mat, s in voorspellingen if not w["gespeeld"]]
    sim = U.simuleer_seizoen(huidig, resterend, runs=RUNS)
    n = len(ctx.teams)
    kol = ["club", "punten_nu", "doelsaldo_nu", "verw_punten", "gem_positie", "kans_kampioen",
           "kans_top2", "kans_top4", "kans_plek_16", "kans_plek_17_18"] + [f"kans_pos_{i}" for i in range(1, n + 1)]
    rijen = []
    for t in ctx.teams:
        p = [c / RUNS for c in sim[t]["posities"]]
        r = {"club": ctx.opta_naam[t], "punten_nu": huidig[t][0], "doelsaldo_nu": huidig[t][1],
             "verw_punten": round(sim[t]["punten"], 1),
             "gem_positie": round(sum((i + 1) * q for i, q in enumerate(p)), 2),
             "kans_kampioen": round(p[0], 4), "kans_top2": round(sum(p[:2]), 4),
             "kans_top4": round(sum(p[:4]), 4), "kans_plek_16": round(p[15], 4),
             "kans_plek_17_18": round(sum(p[16:]), 4)}
        for i, q in enumerate(p):
            r[f"kans_pos_{i + 1}"] = round(q, 4)
        rijen.append(r)
    rijen.sort(key=lambda r: r["gem_positie"])
    schrijf(DATA / "eindstand_simulatie.csv", kol, rijen, komma=False)


def schrijf_spelerpunten(ctx, voorspellingen, nu_model):
    verwachting = lees(DATA / "verwachting.csv")
    spelers = {s["opta_id"]: s for s in lees(DATA / "spelers.csv")}
    tempo = VP.speler_tempo(lees(DATA / "speler_wedstrijden.csv"))
    naam_opta = {c["naam"]: c["opta_id"] for c in ctx.clubs}
    # Afgelaste wedstrijden en wedstrijden zonder ronde (nog geen nieuwe datum)
    # leveren nu geen punten op; met een nieuwe datum tellen ze vanzelf weer mee.
    open_ = [(w, s) for w, m, mat, s in voorspellingen
             if not w["gespeeld"] and not w["afgelast"] and w["ronde"] is not None]
    if not open_:
        return
    eerste_ronde = min(w["ronde"] for w, _ in open_)
    huidige_periode = R.periode_van_ronde(eerste_ronde)

    per_club = defaultdict(list)
    for w, s in open_:
        per_club[w["thuis"]].append((w, s, True))
        per_club[w["uit"]].append((w, s, False))

    kol_w = ["opta_id", "naam", "club", "positie", "ronde", "periode", "wedstrijd_id", "tegenstander", "thuis",
             "verw_minuten", "speelkans", "xg", "xa", "kans_winst", "kans_gelijk", "kans_cs", "verw_punten",
             "p_goals", "p_assists", "p_resultaat", "p_clean_sheet", "p_reddingen", "p_kaarten"]
    rijen_w, rijen_s = [], []
    for v in verwachting:
        club = naam_opta.get(v["club"])
        if club is None:
            continue
        s_info = spelers.get(v["opta_id"], {})
        kans = v.get("kans_volgende_ronde")
        kans_volgende = VP._getal(kans) / 100 if kans not in (None, "") else 1.0
        kans_later = 1.0 if s_info.get("status", "a") in ("a", "") else kans_volgende
        t = tempo.get(v["opta_id"], {})
        per_periode = defaultdict(float)
        volgende = 0.0
        for w, s, thuis in sorted(per_club[club], key=lambda x: x[0]["aftrap"]):
            tegen = w["uit"] if thuis else w["thuis"]
            kans_spelen = kans_volgende if w["ronde"] == eerste_ronde else kans_later
            team_verw = s["verw_goals_thuis"] if thuis else s["verw_goals_uit"]
            tegen_verw = s["verw_goals_uit"] if thuis else s["verw_goals_thuis"]
            r = VP.wedstrijd_punten(
                v, t, team_verw, nu_model.gemiddeld_tegen(club), tegen_verw, nu_model.gemiddeld_tegen(tegen),
                s["kans_thuis"] if thuis else s["kans_uit"], s["kans_gelijk"],
                s["kans_cs_thuis"] if thuis else s["kans_cs_uit"], kans_spelen)
            o = r["opbouw"]
            rijen_w.append({
                "opta_id": v["opta_id"], "naam": v["naam"], "club": v["club"], "positie": v["positie"],
                "ronde": w["ronde"], "periode": R.periode_van_ronde(w["ronde"]), "wedstrijd_id": w["id"],
                "tegenstander": ctx.opta_naam[tegen], "thuis": int(thuis),
                "verw_minuten": round(r["minuten"]), "speelkans": round(r["speelkans"], 2),
                "xg": round(r["xg"], 3), "xa": round(r["xa"], 3),
                "kans_winst": round(s["kans_thuis"] if thuis else s["kans_uit"], 3),
                "kans_gelijk": round(s["kans_gelijk"], 3), "kans_cs": round(r["kans_cs"], 3),
                "verw_punten": round(r["punten"], 2),
                "p_goals": round(o.get("goals", 0), 2), "p_assists": round(o.get("assists", 0), 2),
                "p_resultaat": round(o.get("winst", 0) + o.get("gelijk", 0), 2),
                "p_clean_sheet": round(o.get("clean_sheet", 0), 2), "p_reddingen": round(o.get("reddingen", 0), 2),
                "p_kaarten": round(o.get("kaarten", 0), 2),
            })
            per_periode[R.periode_van_ronde(w["ronde"])] += r["punten"]
            if w["ronde"] == eerste_ronde:
                volgende += r["punten"]
        rij = {"opta_id": v["opta_id"], "naam": v["naam"], "club": v["club"], "positie": v["positie"],
               "volgende_ronde": eerste_ronde, "punten_volgende_ronde": round(volgende, 2),
               "punten_rest_periode": round(per_periode.get(huidige_periode, 0.0), 2),
               "punten_rest_seizoen": round(sum(per_periode.values()), 2)}
        for p in R.PERIODES:
            rij[f"punten_periode_{p}"] = round(per_periode.get(p, 0.0), 2)
        rijen_s.append(rij)
    rijen_s.sort(key=lambda r: -r["punten_volgende_ronde"])
    kol_s = ["opta_id", "naam", "club", "positie", "volgende_ronde", "punten_volgende_ronde",
             "punten_rest_periode", "punten_rest_seizoen"] + [f"punten_periode_{p}" for p in R.PERIODES]
    schrijf(DATA / "verwachte_punten.csv", kol_s, rijen_s)
    schrijf(DATA / "verwachte_punten_wedstrijden.csv", kol_w, rijen_w)


def schrijf_toets(ctx, voorspellingen):
    rijen = []
    for naam, sc in [("Uitslagenmodel (Poisson, Dixon-Coles)", toets_scores(voorspellingen)),
                     ("Elo", elo_scores(ctx)),
                     ("Altijd gemiddelde thuis/gelijk/uit", baseline_scores(ctx))]:
        rijen.append({"model": naam, **{k: round(v, 4) if isinstance(v, float) else v for k, v in sc.items()}})
    schrijf(DATA / "model_toets.csv", ["model", "wedstrijden", "logloss", "rps", "toto_goed", "uitslag_goed"],
            rijen, komma=False)
    for r in rijen:
        print(f"    {r['model']:40} logloss {r['logloss']:.4f}  rps {r['rps']:.4f}  toto goed {r['toto_goed']:.0%}")


def maak():
    ctx = Context()
    voorspellingen, nu_model, per_ronde = voorspel_alles(ctx)
    from datetime import timedelta
    nu_elo = ctx.elo(max(w["aftrap"] for w in ctx.alle if w["aftrap"]) + timedelta(days=1))
    print(f"Model nu: gemiddelde {nu_model.gemiddelde:.2f}, thuisvoordeel {nu_model.thuis:.2f}, rho {nu_model.rho:.2f}")
    schrijf_voorspellingen(ctx, voorspellingen)
    schrijf_ratings(ctx, nu_model, per_ronde, nu_elo)
    schrijf_simulatie(ctx, voorspellingen)
    schrijf_spelerpunten(ctx, voorspellingen, nu_model)
    schrijf_toets(ctx, voorspellingen)


def toets():
    """Probeert parameters en toont welke het best voorspelt (alleen gespeelde wedstrijden)."""
    print(f"{'halfwaarde':>10} {'prior':>6} {'logloss':>8} {'rps':>7} {'toto':>6}")
    for h in (60, 90, 120, 180, 270, 365):
        for k in (1, 2, 4, 8):
            ctx = Context(halfwaarde=h, prior_wedstrijden=k)
            v, _, _ = voorspel_alles(ctx)
            s = toets_scores(v)
            print(f"{h:>10} {k:>6} {s['logloss']:8.4f} {s['rps']:7.4f} {s['toto_goed']:6.0%}")
    ctx = Context()
    print("Elo:", elo_scores(ctx))
    print("Gemiddelde:", baseline_scores(ctx))


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--toets", action="store_true", help="parameters terugtoetsen in plaats van bestanden schrijven")
    a = p.parse_args()
    if a.toets:
        toets()
    else:
        maak()


if __name__ == "__main__":
    main()
