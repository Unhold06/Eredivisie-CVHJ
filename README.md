# Eredivisie CVHJ

Hulpmiddel voor **Coach van het Jaar** (klassieke variant): Eredivisie-data
ophalen, CVHJ-punten per speler per wedstrijd berekenen en later de beste
opstelling per periode kiezen.

## Snel starten

Je hebt alleen Python 3.10 of nieuwer nodig, geen extra pakketten.

```
python scripts/ophalen.py
```

Dit vervangt het oude PowerShell-script. De bestanden komen in `data/`
(puntkomma-gescheiden, opent direct in Excel):

| Bestand | Inhoud |
|---|---|
| `clubs.csv` | De 18 clubs |
| `speelrondes.csv` | Rondes met deadline en CVHJ-periode |
| `wedstrijden.csv` | Programma en uitslagen |
| `spelers.csv` | Spelers met status, blessurenieuws, kans om te spelen, CVHJ-prijs en CVHJ-punten |
| `speler_wedstrijden.csv` | Per speler per wedstrijd: minuten, goals, assists, reddingen, kaarten en CVHJ-punten met opbouw |
| `posities.csv` | CVHJ-posities die afwijken van de bron, door jou in te vullen |
| `prijzen.csv` | CVHJ-prijzen, door jou in te vullen |

GitHub Actions haalt de data twee keer per dag automatisch op en zet die in de
repository (`.github/workflows/ophalen.yml`). Handmatig starten kan via
*Actions → Data ophalen → Run workflow*.

## Prijzen invullen

Open `data/prijzen.csv` en vul in de kolom `prijs` de CVHJ-prijs in miljoenen
in, bijvoorbeeld `1,5` of `1.5`. Beide werken. De koppeling gaat via
`opta_id`, die blijft gelijk bij transfers en over seizoenen heen. Bij een
nieuwe ophaalrun blijven je ingevulde prijzen staan en komen nieuwe spelers
erbij.

Voor spelers zonder ingevoerde prijs schat de tool een prijs uit de Eredivisie
Fantasy-startprijs: *0,14 + 0,29 × startprijs*, afgerond op €0,25M. In
`spelers.csv` geeft de kolom `prijs_bron` aan of de prijs `ingevoerd` of
`geschat` is. De schatting kan er tot €0,50M naast zitten, dus voer de prijzen
in van spelers die je echt overweegt.

## Posities aanpassen

De bron (Eredivisie Fantasy) geeft spelers soms een andere positie dan CVHJ.
Zet de CVHJ-positie in `data/posities.csv`, met één regel per speler:

```
opta_id;naam;positie
515937;Jacob Trenskow;A
```

Gebruik `K`, `V`, `M` of `A`. Het `opta_id` vind je in `spelers.csv`. Deze
positie gaat voor op de bron en wordt gebruikt voor de puntenberekening. In
`spelers.csv` zie je beide posities: `positie` (CVHJ) en `positie_fantasy`.

## Bron

[TopMarx/eredivisie](https://github.com/TopMarx/eredivisie): een kopie van de
officiële Eredivisie Fantasy API, meerdere keren per dag ververst.

## Aannames in de puntenberekening

De bron levert niet alles wat CVHJ gebruikt. Zie `cvhj/spelregels.py`:

- **Benutte penalty's (+4)** zijn niet apart te herkennen en worden niet meegeteld.
- **2e gele kaart:** de bron registreert die als geel + rood. Geel en rood in
  dezelfde wedstrijd tellen we als geel + 2e geel (-6), alleen rood als -8.
- **Clean sheet:** geen tegendoelpunten terwijl de speler op het veld stond,
  vanaf 1 speelminuut (`CLEAN_SHEET_MIN_MINUTEN`).
- **Winst/gelijk:** alleen als de speler heeft meegespeeld.
- Kaarten tellen ook voor bankzitters.

Vergelijk een paar spelers met de punten in de CVHJ-app om deze aannames te
controleren.

## Tests

```
python -m unittest -v
```
