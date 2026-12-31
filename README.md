# Eredivisie CVHJ

Hulpmiddel voor **Coach van het Jaar** (klassieke variant): Eredivisie-data
ophalen, CVHJ-punten per speler per wedstrijd berekenen en later de beste
opstelling per periode kiezen.

## Snel starten

Je hebt alleen Python 3.10 of nieuwer nodig, geen extra pakketten.

```
python scripts/ophalen.py
```

De bestanden komen in `data/`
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
| `verwachting.csv` | Eigen verwachte goals en assists per speler (zie hieronder) |
| `terugblik.csv` | Per afgelopen ronde per speler: verwachte en echte CVHJ-punten (`scripts/terugblik.py`) |
| `voorspelling_archief.csv` | Verwachte punten zoals de app ze vóór elke deadline gaf (bewaard voor de terugblik) |

GitHub Actions haalt de data twee keer per dag automatisch op en zet die in de
repository (`.github/workflows/ophalen.yml`). Handmatig starten kan via
*Actions → Data ophalen → Run workflow*.

De ophaalrun schrijft ook `data/bron.json`: wanneer de bron (TopMarx) voor het
laatst is bijgewerkt. Is dat meer dan 2 dagen geleden of was die run
onvolledig, dan faalt de laatste stap (`scripts/bron_check.py`), zodat GitHub
je een e-mail stuurt, en toont de webapp bovenaan een waarschuwing.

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

### Prijzen en posities overnemen uit de CVHJ-site

Op de site van Coach van het Jaar kun je de spelerslijst opslaan als
HTML-pagina's (20 spelers per pagina). `scripts/cvhj_import.py` leest die
pagina's, koppelt elke speler op club en naam aan onze spelers en zet prijs en
positie in `prijzen.csv` en `posities.csv`:

```
python scripts/cvhj_import.py invoer/
python scripts/cvhj_import.py export.zip
```

Een ZIP van de opgeslagen pagina's werkt ook direct. Het script ijkt daarbij
ook onze telling op de officiële punten: hoeveel van de assists uit de bron
CVHJ meetelt (`data/cvhj_ijking.json`, nu ongeveer 75%). De verwachte assists
gebruiken die factor. Na een import rekent GitHub alles vanzelf opnieuw door.

De pagina's zelf horen niet in de (openbare) repository: zet ze in de map
`invoer/`, die git negeert. Het overzicht `data/cvhj_import.csv` toont wat
gekoppeld is, wat niet, en het verschil tussen de officiële punten en onze
eigen berekening. Staat je eigen team op de pagina, dan geeft het script ook
een deellink om dat team in de webapp te openen.

### Wanneer zie je het in de webapp?

Sla je een wijziging in `data/prijzen.csv` of `data/posities.csv` op in GitHub
(op `main`), dan start *Data ophalen* vanzelf: data ophalen, verwachtingen en
voorspellingen opnieuw berekenen en daarna de webapp opnieuw publiceren. Dat
duurt samen ongeveer 3 tot 5 minuten. Volg het onder *Actions*. Ververs daarna
de webapp; helpt dat niet, ververs dan nog eens zonder cache (Ctrl+F5, of op
de telefoon de pagina sluiten en opnieuw openen).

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

- **Benutte penalty's** zijn in de bron niet apart te herkennen. CVHJ geeft er 4
  punten voor in plaats van de goalpunten. `scripts/cvhj_import.py` leidt per
  speler de benutte penalty's af uit het verschil met de officiële punten
  (`data/penalties.csv`); de verwachte punten gebruiken dat voor penaltynemers.
  De eigen punten per wedstrijd tellen een penalty nog als gewone goal.
- **2e gele kaart:** de bron registreert die als geel + rood. Geel en rood in
  dezelfde wedstrijd tellen we als geel + 2e geel (-6), alleen rood als -8.
- **Clean sheet:** geen tegendoelpunten terwijl de speler op het veld stond,
  vanaf 1 speelminuut (`CLEAN_SHEET_MIN_MINUTEN`).
- **Winst/gelijk:** alleen als de speler heeft meegespeeld.
- Kaarten tellen ook voor bankzitters.

Vergelijk een paar spelers met de punten in de CVHJ-app om deze aannames te
controleren.

## Verwachte goals en assists

```
python scripts/verwachting.py           # schrijft data/verwachting.csv
python scripts/verwachting.py --toets   # hoe goed voorspelt het model?
```

Echte xG heeft schotcoördinaten nodig en die zijn niet gratis. Dit is een
eenvoudiger eigen versie: het geschatte onderliggende tempo van goals en
assists per 90 minuten, uit goals, assists en minuten.

- **Recente vorm weegt zwaarder:** een wedstrijd van 40 rondes geleden telt half,
  dus binnen dit seizoen telt bijna elke wedstrijd even zwaar.
- **Vorige seizoenen tellen mee** als `data/carriere/carriere_seizoenen.csv` er
  is: vorig seizoen volledig, twee seizoenen terug half, drie terug een kwart.
  Alleen nationale competities, gecorrigeerd voor competitiesterkte, samen
  hoogstens 3000 minuten. Hoe meer een speler dit seizoen speelt, hoe minder
  ze tellen: factor 900 / (900 + minuten dit seizoen).
- **Regressie naar het positiegemiddelde:** elke speler krijgt 1000 (goals) en
  1700 (assists) extra minuten op het gemiddelde van zijn positie. Eén goal in
  een invalbeurt maakt van een verdediger dus geen spits.

Kolommen in `verwachting.csv`:

| Kolom | Betekenis |
|---|---|
| `goals_per_90`, `assists_per_90` | Ruw cijfer dit seizoen, ter vergelijking |
| `xg90`, `xa90` | Verwachte goals en assists per 90 minuten |
| `zekerheid` | 0 = alleen positiegemiddelde, richting 1 = vooral eigen data |
| `aandeel_vorig`, `aandeel_dit_seizoen` | Waar het goalcijfer op steunt (de rest is positiegemiddelde) |
| `carriere_factor` | Hoe zwaar een carrièreminuut nog telt (maximum en afname samen) |
| `xg90_zonder_carriere`, `xa90_zonder_carriere` | Hetzelfde cijfer zonder vorige seizoenen |
| `verwachte_minuten` | Gewogen gemiddelde van de laatste 5 rondes |
| `basis_laatste` | Hoe vaak 60+ minuten in de laatste 5 rondes |
| `xg_wedstrijd`, `xa_wedstrijd` | Verwacht voor de volgende wedstrijd, met speelkans |
| `verwachte_aanvalspunten` | CVHJ-punten uit goals en assists in de volgende wedstrijd |

De tegenstander zit in `verwachte_punten.csv` (zie hieronder). Nog niet
meegenomen: penalty's apart, en de Eerste Divisie voor gepromoveerde spelers.
Alle parameters staan bovenin `cvhj/verwachting.py`.

## Uitslagen voorspellen en verwachte CVHJ-punten

```
python scripts/voorspellen.py           # schrijft de bestanden hieronder
python scripts/voorspellen.py --toets   # welke instellingen voorspellen het best?
```

Een uitgebreide uitleg in gewone taal staat in
[`docs/uitleg-voorspellingen.md`](docs/uitleg-voorspellingen.md).

| Bestand | Inhoud |
|---|---|
| `voorspellingen.csv` | Per wedstrijd: verwachte goals, kans thuis/gelijk/uit, clean sheet, voorspelde uitslag. Gespeelde wedstrijden met de voorspelling van vóór die ronde, naast de echte uitslag |
| `team_ratings.csv` | Per club: Elo, aanvalsfactor, verdedigingsfactor (1,0 = gemiddeld) |
| `team_ratings_historie.csv` | Dezelfde ratings per ronde, voor een grafiek |
| `eindstand_simulatie.csv` | 10.000 gesimuleerde seizoenen: verwachte punten en kans per eindpositie |
| `verwachte_punten.csv` | Per speler: verwachte CVHJ-punten volgende ronde, rest van de periode, rest van het seizoen en per periode |
| `verwachte_punten_wedstrijden.csv` | Per speler per nog te spelen wedstrijd, met de opbouw (goals, assists, resultaat, clean sheet, reddingen, kaarten) |
| `model_toets.csv` | Hoe goed het model tot nu toe voorspelde, vergeleken met Elo en "altijd gemiddeld" |
| `vorig_seizoen/wedstrijden.csv` | Uitslagen 2025/26, eenmalig opgehaald |

In deze bestanden staan kansen met een decimale punt (voor de webapp); in
`verwachte_punten*.csv` met een komma, zoals in de andere spelersbestanden.

## Webapp

De webapp staat in `web/`. Vier tabbladen: wedstrijden (voorspeld en echt,
filter op ploeg), opstelling (beste CVHJ-selectie per formatie, max 1 per club,
optioneel €32 mln, zelf bewerken), spelers (rating en opbouw) en uitleg.

**Online (ook op je telefoon):** https://unhold06.github.io/Eredivisie-CVHJ/

**Openen op je eigen computer:** dubbelklik op `Webapp openen.bat` (Windows) of
open `web/index.html` in je browser. Er is geen Python of server nodig: alle
data zit in `web/data.js`, dat GitHub Actions twee keer per dag bijwerkt.

- `scripts/webdata.py` zet de CSV's om naar `web/data.js`.
- `web/model.js` rekent rating, status en de optimalisatie van de opstelling.
- `.github/workflows/webapp.yml` publiceert de app op GitHub Pages na elke push
  naar `main` en na elke data-update: **https://unhold06.github.io/Eredivisie-CVHJ/**

## Tests

```
python -m unittest -v
```
