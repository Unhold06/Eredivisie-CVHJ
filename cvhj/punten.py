"""Berekent CVHJ-punten voor één speler in één wedstrijd."""

from . import spelregels as R


def resultaat(goals_voor, goals_tegen):
    if goals_voor > goals_tegen:
        return "winst"
    if goals_voor == goals_tegen:
        return "gelijk"
    return "verlies"


def bereken(positie, w):
    """Geeft (totaal, onderdelen) terug.

    positie: "K", "V", "M" of "A"
    w: dict met de wedstrijdstatistieken uit de bron (minutes, goals_scored,
       assists, goals_conceded, penalties_saved, penalties_missed,
       yellow_cards, red_cards, saves, was_home, team_h_score, team_a_score).
    """
    P = R.PUNTEN
    o = {}
    minuten = int(w.get("minutes") or 0)
    gespeeld = minuten > 0

    # Kaarten tellen ook voor bankzitters.
    geel = int(w.get("yellow_cards") or 0)
    rood = int(w.get("red_cards") or 0)
    if geel and rood and R.GEEL_EN_ROOD_IS_TWEEDE_GEEL:
        o["geel"] = P["geel"][positie]
        o["tweede_geel"] = P["tweede_geel"][positie]
    else:
        if geel:
            o["geel"] = geel * P["geel"][positie]
        if rood:
            o["rood"] = rood * P["rood"][positie]

    if gespeeld:
        h, a = w.get("team_h_score"), w.get("team_a_score")
        if h is not None and a is not None:
            voor, tegen = (h, a) if w.get("was_home") else (a, h)
            res = resultaat(int(voor), int(tegen))
            if res in ("winst", "gelijk"):
                o[res] = P[res][positie]

        goals = int(w.get("goals_scored") or 0)
        if goals:
            # Benutte penalty's zitten in de bron in goals_scored en zijn niet
            # apart te herkennen; de penaltybonus wordt daarom niet berekend.
            o["goal"] = goals * P["goal"][positie]
        assists = int(w.get("assists") or 0)
        if assists:
            o["assist"] = assists * P["assist"][positie]
        tegen_ploeg = None
        h, a = w.get("team_h_score"), w.get("team_a_score")
        if h is not None and a is not None:
            tegen_ploeg = int(a) if w.get("was_home") else int(h)
        if R.CLEAN_SHEET_HELE_WEDSTRIJD and tegen_ploeg is not None:
            tegen = tegen_ploeg
        else:
            tegen = int(w.get("goals_conceded") or 0)
        if (
            tegen == 0
            and minuten >= R.CLEAN_SHEET_MIN_MINUTEN
            and P["clean_sheet"][positie]
        ):
            o["clean_sheet"] = P["clean_sheet"][positie]
        reddingen = int(w.get("saves") or 0)
        if reddingen >= 5 and P["per_5_reddingen"][positie]:
            o["reddingen"] = (reddingen // 5) * P["per_5_reddingen"][positie]
        pen_mis = int(w.get("penalties_missed") or 0)
        if pen_mis:
            o["penalty_mis"] = pen_mis * P["penalty_mis"][positie]
        pen_stop = int(w.get("penalties_saved") or 0)
        if pen_stop:
            o["penalty_stop"] = pen_stop * P["penalty_stop"][positie]

    return sum(o.values()), o
