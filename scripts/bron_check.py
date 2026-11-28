"""Controleert of de databron (TopMarx/eredivisie) nog wordt bijgewerkt.

Gebruik:  python scripts/bron_check.py

Faalt (exitcode 1) als de laatste ophaalrun van de bron ouder is dan
MAX_UUR uur of niet compleet was. De workflow "Data ophalen" draait dit als
laatste stap: een mislukte run levert een e-mail van GitHub op, zodat een
vastgelopen bron opvalt. De data zelf is dan al opgeslagen.
"""

import json
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BRON = ROOT / "data" / "bron.json"

# De bron draait elke nacht (ca. 02:30 UTC) en na elke speelronde.
MAX_UUR = 48


def problemen(bron, nu=None):
    """Lijst met problemen (lege lijst = in orde)."""
    nu = nu or datetime.now(timezone.utc)
    if not bron or not bron.get("laatste_run"):
        return ["Onbekend wanneer de bron voor het laatst is bijgewerkt (data/bron.json ontbreekt of is leeg)."]
    uit = []
    try:
        laatste = datetime.fromisoformat(str(bron["laatste_run"]).replace("Z", "+00:00"))
    except ValueError:
        return [f"Onleesbare datum in data/bron.json: {bron['laatste_run']}"]
    if laatste.tzinfo is None:
        laatste = laatste.replace(tzinfo=timezone.utc)
    uur = (nu - laatste).total_seconds() / 3600
    if uur > MAX_UUR:
        uit.append(f"De bron is al {uur / 24:.1f} dagen niet bijgewerkt (laatste run {bron['laatste_run']}).")
    if bron.get("compleet") is False or (bron.get("mislukt") or 0) > 0:
        uit.append(f"De laatste run van de bron was niet compleet ({bron.get('mislukt') or 0} bestanden mislukt).")
    return uit


def main():
    try:
        bron = json.loads(BRON.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        bron = None
    p = problemen(bron)
    if p:
        for x in p:
            print("PROBLEEM:", x)
        sys.exit(1)
    print("Bron is actueel:", bron["laatste_run"])


if __name__ == "__main__":
    main()
