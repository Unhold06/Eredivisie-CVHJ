# Carrièredata

Gemaakt door `scripts/carriere.py`. GitHub Actions draait het elke maandag
(*Actions → Carrièredata ophalen → Run workflow* voor handmatig).

| Bestand | Inhoud |
|---|---|
| `carriere_seizoenen.csv` | Per speler per seizoen per competitie: wedstrijden, minuten, goals, assists, kaarten, goals en assists per 90 minuten |
| `koppeling.csv` | Welke Transfermarkt-speler bij welke TopMarx-speler hoort, met geboortedatum, Transfermarkt-positie en marktwaarde |
| `niet_gekoppeld.csv` | Spelers zonder koppeling, met mogelijke kandidaten |
| `koppeling_handmatig.csv` | Door jou in te vullen: `opta_id;naam;tm_speler_id` |

## Bron en beperkingen

- Bron: [transfermarkt-datasets](https://github.com/dcaribou/transfermarkt-datasets),
  een gratis dump van Transfermarkt. Alleen voor eigen gebruik.
- De dump wordt sinds juli 2026 niet meer bijgewerkt en loopt tot en met
  seizoen 2025/26. Het lopende seizoen komt uit TopMarx (`speler_wedstrijden.csv`).
- De Eerste Divisie en kleinere competities zitten er niet in. Spelers van
  gepromoveerde clubs en jeugdspelers ontbreken daardoor vaak.
- Geen xG. Daarvoor is een betaalde bron nodig (bijvoorbeeld Sportmonks).

## Koppeling controleren

De kolom `methode` zegt hoe zeker de koppeling is:

- `naam+club`: naam en huidige club komen overeen. Zeker.
- `naam (andere club)`: precies dezelfde naam, maar een andere club. Meestal
  een zomertransfer na de laatste update van de dump.
- `naam deels (andere club), controleren`: naam lijkt, bijvoorbeeld een extra
  voornaam. Even nakijken.
- `handmatig`: door jou ingevuld.

Klopt een koppeling niet, of ontbreekt een speler? Zet de `opta_id` en het
Transfermarkt-nummer (het getal na `/spieler/` in de Transfermarkt-URL) in
`koppeling_handmatig.csv`. Die gaat altijd voor.
