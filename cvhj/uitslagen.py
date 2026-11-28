"""Uitslagenmodel: verwachte goals per team, kansen per uitslag en simulaties.

Hoe het werkt, in het kort:

1. Teamsterkte (Poisson-model, "Dixon-Coles"). Elk team krijgt een
   aanvalsfactor en een verdedigingsfactor, allebei rond 1,0:

       verwachte goals thuisploeg = gemiddelde * thuisvoordeel
                                    * aanval(thuis) * verdediging(uit)
       verwachte goals uitploeg   = gemiddelde * aanval(uit) * verdediging(thuis)

   Aanval 1,3 = scoort 30% meer dan een gemiddeld team. Verdediging 0,8 =
   krijgt 20% minder goals tegen dan gemiddeld (lager is beter).

2. De factoren worden geschat uit alle uitslagen van dit seizoen en het vorige
   seizoen. Recente wedstrijden wegen zwaarder (halfwaardetijd HALFWAARDE_DAGEN)
   en elk team begint met PRIOR_WEDSTRIJDEN "denkbeeldige" wedstrijden op zijn
   startwaarde, zodat één uitschieter niet alles bepaalt. Promovendi zonder
   Eredivisie-historie starten op de sterkte van de degradanten van vorig jaar.

3. Uit de twee verwachte goals volgt per uitslag (0-0, 1-0, ...) een kans:
   twee Poisson-verdelingen, met de Dixon-Coles correctie die 0-0, 1-0, 0-1
   en 1-1 iets bijstuurt (in het echt komen gelijke spelen vaker voor dan twee
   losse Poisson-verdelingen zeggen). Daaruit volgen winst/gelijk/verlies,
   clean sheet en de meest waarschijnlijke uitslag. Dit is precies wat je na
   oneindig veel simulaties van één wedstrijd zou krijgen, zonder toevalsruis.

4. Monte Carlo: om de rest van het seizoen te simuleren trekken we per
   wedstrijd een uitslag uit die kansen, tellen de stand op en herhalen dat
   duizenden keren. Zo krijg je per club de kans op elke eindpositie.

5. Elo: een losse teamrating (1500 = gemiddeld) die na elke wedstrijd
   bijwerkt, als makkelijk leesbare maat. De voorspellingen komen uit het
   Poisson-model; de terugtoets laat zien welke van de twee beter is.
"""

import math
import random
from collections import defaultdict
from datetime import datetime

# --- Parameters (gekozen met de terugtoets, zie scripts/voorspellen.py --toets) ---

HALFWAARDE_DAGEN = 90
PRIOR_WEDSTRIJDEN = 4.0
MAX_GOALS = 10  # hoger dan dit komt in de kansmatrix niet voor

# Thuisvoordeel schommelt per seizoen flink door toeval (in 2026/27 scoren
# uitploegen tot nu toe zelfs meer). We trekken het daarom naar een langjarige
# waarde: THUIS_PRIOR_WEDSTRIJDEN denkbeeldige wedstrijden op THUIS_PRIOR.
THUIS_PRIOR = 1.25
THUIS_PRIOR_WEDSTRIJDEN = 50

# Elo
ELO_START = 1500.0
ELO_K = 20.0
ELO_THUIS = 60.0
ELO_TERUG_NAAR_GEMIDDELDE = 1 / 3  # tussen seizoenen
ELO_PROMOVENDUS = 1400.0


def datum(s):
    return datetime.fromisoformat(str(s).replace("Z", "+00:00"))


def poisson(k, lam):
    return math.exp(-lam) * lam ** k / math.factorial(k)


def dc_tau(x, y, lh, la, rho):
    """Dixon-Coles correctie voor lage uitslagen."""
    if x == 0 and y == 0:
        return 1 - lh * la * rho
    if x == 0 and y == 1:
        return 1 + lh * rho
    if x == 1 and y == 0:
        return 1 + la * rho
    if x == 1 and y == 1:
        return 1 - rho
    return 1.0


def kansmatrix(lh, la, rho=0.0, max_goals=MAX_GOALS):
    """matrix[x][y] = kans dat het x-y wordt (thuis-uit)."""
    ph = [poisson(k, lh) for k in range(max_goals + 1)]
    pa = [poisson(k, la) for k in range(max_goals + 1)]
    m = [[ph[x] * pa[y] * dc_tau(x, y, lh, la, rho) for y in range(max_goals + 1)]
         for x in range(max_goals + 1)]
    tot = sum(map(sum, m))
    return [[v / tot for v in rij] for rij in m]


def samenvatting(m):
    """Kansen winst/gelijk/verlies, clean sheets en meest waarschijnlijke uitslagen."""
    n = len(m)
    thuis = sum(m[x][y] for x in range(n) for y in range(n) if x > y)
    gelijk = sum(m[x][x] for x in range(n))
    uit = 1 - thuis - gelijk
    cs_thuis = sum(m[x][0] for x in range(n))  # uitploeg scoort niet
    cs_uit = sum(m[0][y] for y in range(n))
    uitslagen = sorted(((m[x][y], x, y) for x in range(n) for y in range(n)), reverse=True)
    eg_thuis = sum(x * m[x][y] for x in range(n) for y in range(n))
    eg_uit = sum(y * m[x][y] for x in range(n) for y in range(n))
    return {
        "kans_thuis": thuis, "kans_gelijk": gelijk, "kans_uit": uit,
        "kans_cs_thuis": cs_thuis, "kans_cs_uit": cs_uit,
        "verw_goals_thuis": eg_thuis, "verw_goals_uit": eg_uit,
        "top": [(f"{x}-{y}", p) for p, x, y in uitslagen[:5]],
    }


class Model:
    """Geschatte teamsterktes. Teams worden aangeduid met een sleutel (opta_id)."""

    def __init__(self, gemiddelde, thuis, aanval, verdediging, rho, standaard=(1.0, 1.0)):
        self.gemiddelde = gemiddelde
        self.thuis = thuis
        self.aanval = aanval
        self.verdediging = verdediging
        self.rho = rho
        self.standaard = standaard

    def lambdas(self, thuis, uit):
        a0, d0 = self.standaard
        lh = self.gemiddelde * self.thuis * self.aanval.get(thuis, a0) * self.verdediging.get(uit, d0)
        la = self.gemiddelde * self.aanval.get(uit, a0) * self.verdediging.get(thuis, d0)
        return lh, la

    def voorspel(self, thuis, uit):
        lh, la = self.lambdas(thuis, uit)
        return kansmatrix(lh, la, self.rho)

    def gemiddeld_tegen(self, team):
        """Verwachte goals van dit team tegen een gemiddelde tegenstander, half thuis half uit."""
        a0, _ = self.standaard
        return self.gemiddelde * math.sqrt(self.thuis) * self.aanval.get(team, a0)


def schat(wedstrijden, op_datum, prior=None, halfwaarde=None, prior_wedstrijden=None,
          iteraties=200, rho=None, thuis_prior_wedstrijden=None):
    """Schat het model uit wedstrijden die vóór op_datum gespeeld zijn.

    wedstrijden: dicts met thuis, uit (sleutels), thuis_goals, uit_goals, aftrap (datetime).
    prior: {team: (aanval, verdediging)} startwaarden; onbekend team = (1, 1).
    rho: vaste Dixon-Coles rho; None = schatten.
    """
    halfwaarde = halfwaarde or HALFWAARDE_DAGEN
    k = PRIOR_WEDSTRIJDEN if prior_wedstrijden is None else prior_wedstrijden
    kh = THUIS_PRIOR_WEDSTRIJDEN if thuis_prior_wedstrijden is None else thuis_prior_wedstrijden
    prior = prior or {}
    data = []
    for w in wedstrijden:
        if w["aftrap"] >= op_datum:
            continue
        dagen = (op_datum - w["aftrap"]).total_seconds() / 86400
        data.append((w["thuis"], w["uit"], w["thuis_goals"], w["uit_goals"], 0.5 ** (dagen / halfwaarde)))
    teams = set(prior)
    for t, u, *_ in data:
        teams.update((t, u))
    if not data:
        return Model(1.4, THUIS_PRIOR, {t: prior.get(t, (1, 1))[0] for t in teams},
                     {t: prior.get(t, (1, 1))[1] for t in teams}, -0.05)

    A = {t: prior.get(t, (1.0, 1.0))[0] for t in teams}
    D = {t: prior.get(t, (1.0, 1.0))[1] for t in teams}
    W = sum(d[4] for d in data)
    mu = sum(d[4] * (d[2] + d[3]) for d in data) / (2 * W)
    H = 1.2
    for _ in range(iteraties):
        # Gemiddelde en thuisvoordeel
        gh = sum(w * g for _, _, g, _, w in data)
        ga = sum(w * g for _, _, _, g, w in data)
        eh = sum(w * A[t] * D[u] for t, u, _, _, w in data)
        ea = sum(w * A[u] * D[t] for t, u, _, _, w in data)
        mu = (gh + ga) / (H * eh + ea)
        H = (gh + kh * mu * THUIS_PRIOR) / (mu * eh + kh * mu)
        # Aanval: goals gescoord / verwacht, met prior als k denkbeeldige wedstrijden
        # tegen een gemiddelde tegenstander (exposure mu per wedstrijd).
        g_voor = defaultdict(float)
        bloot_a = defaultdict(float)
        for t, u, x, y, w in data:
            g_voor[t] += w * x
            bloot_a[t] += w * mu * H * D[u]
            g_voor[u] += w * y
            bloot_a[u] += w * mu * D[t]
        for t in teams:
            p = prior.get(t, (1.0, 1.0))[0]
            A[t] = (g_voor[t] + k * mu * p) / (bloot_a[t] + k * mu)
        g_tegen = defaultdict(float)
        bloot_d = defaultdict(float)
        for t, u, x, y, w in data:
            g_tegen[u] += w * x
            bloot_d[u] += w * mu * H * A[t]
            g_tegen[t] += w * y
            bloot_d[t] += w * mu * A[u]
        for t in teams:
            p = prior.get(t, (1.0, 1.0))[1]
            D[t] = (g_tegen[t] + k * mu * p) / (bloot_d[t] + k * mu)
        # Normaliseren: gemiddeld (geometrisch) 1,0
        ga_ = math.exp(sum(math.log(v) for v in A.values()) / len(A))
        gd_ = math.exp(sum(math.log(v) for v in D.values()) / len(D))
        for t in teams:
            A[t] /= ga_
            D[t] /= gd_
        mu *= ga_ * gd_

    if rho is None:
        rho = schat_rho(data, mu, H, A, D)
    return Model(mu, H, A, D, rho)


def schat_rho(data, mu, H, A, D):
    beste, beste_ll = 0.0, -1e18
    for i in range(-25, 11):
        r = i / 100
        ll = 0.0
        for t, u, x, y, w in data:
            if x > 1 or y > 1:
                continue
            lh, la = mu * H * A[t] * D[u], mu * A[u] * D[t]
            tau = dc_tau(x, y, lh, la, r)
            if tau <= 0:
                ll = -1e18
                break
            ll += w * math.log(tau)
        if ll > beste_ll:
            beste, beste_ll = r, ll
    return beste


# --- Elo ---

def elo_verwacht(r_thuis, r_uit, thuis=ELO_THUIS):
    return 1 / (1 + 10 ** ((r_uit - r_thuis - thuis) / 400))


def elo_reeks(wedstrijden, start=None, k=ELO_K):
    """Werkt Elo bij over wedstrijden (gesorteerd op aftrap). Geeft de nieuwe ratings terug."""
    r = dict(start or {})
    for w in sorted(wedstrijden, key=lambda w: w["aftrap"]):
        t, u = w["thuis"], w["uit"]
        rt, ru = r.setdefault(t, ELO_START), r.setdefault(u, ELO_START)
        verschil = w["thuis_goals"] - w["uit_goals"]
        s = 1.0 if verschil > 0 else 0.5 if verschil == 0 else 0.0
        e = elo_verwacht(rt, ru)
        marge = math.log(abs(verschil) + 1) + 1 if verschil else 1.0
        d = k * marge * (s - e)
        r[t], r[u] = rt + d, ru - d
    return r


def elo_nieuw_seizoen(ratings, teams, promovendus=ELO_PROMOVENDUS):
    """Terug naar het gemiddelde tussen seizoenen; nieuwe teams starten als promovendus."""
    uit = {}
    for t in teams:
        if t in ratings:
            uit[t] = ratings[t] + (ELO_START - ratings[t]) * ELO_TERUG_NAAR_GEMIDDELDE
        else:
            uit[t] = promovendus
    return uit


# --- Monte Carlo seizoenssimulatie ---

def trek(matrix_cum, rnd):
    """Trekt een uitslag uit een cumulatieve lijst [(cum_kans, x, y)]."""
    u = rnd.random()
    lo, hi = 0, len(matrix_cum) - 1
    while lo < hi:
        mid = (lo + hi) // 2
        if matrix_cum[mid][0] < u:
            lo = mid + 1
        else:
            hi = mid
    return matrix_cum[lo][1], matrix_cum[lo][2]


def cumulatief(m):
    uit, c = [], 0.0
    for x, rij in enumerate(m):
        for y, p in enumerate(rij):
            if p < 1e-7:
                continue
            c += p
            uit.append((c, x, y))
    uit[-1] = (1.0, uit[-1][1], uit[-1][2])
    return uit


def simuleer_seizoen(stand, resterend, runs=10000, seed=1):
    """stand: {team: [punten, doelsaldo, goals_voor]}; resterend: [(thuis, uit, matrix)].

    Geeft {team: {"posities": [aantal per eindpositie], "punten": som}} terug.
    """
    rnd = random.Random(seed)
    teams = list(stand)
    cum = [(t, u, cumulatief(m)) for t, u, m in resterend]
    pos_telling = {t: [0] * len(teams) for t in teams}
    punten_som = defaultdict(float)
    for _ in range(runs):
        s = {t: list(v) for t, v in stand.items()}
        for t, u, c in cum:
            x, y = trek(c, rnd)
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
        # Gelijke stand: doelsaldo, dan goals voor, dan loting.
        volgorde = sorted(teams, key=lambda t: (-s[t][0], -s[t][1], -s[t][2], rnd.random()))
        for i, t in enumerate(volgorde):
            pos_telling[t][i] += 1
            punten_som[t] += s[t][0]
    return {t: {"posities": pos_telling[t], "punten": punten_som[t] / runs} for t in teams}
