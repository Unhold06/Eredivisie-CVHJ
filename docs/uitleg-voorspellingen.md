# Hoe de voorspellingen werken

## 1. Hoe sterk is elk team?

Elk team krijgt twee getallen:

- **Aanval**: hoeveel het scoort vergeleken met een gemiddeld Eredivisie-team.
  1,30 betekent 30% meer goals dan gemiddeld.
- **Verdediging**: hoeveel het tegen krijgt vergeleken met gemiddeld. Hier is
  lager beter: 0,80 betekent 20% minder tegengoals.

Die getallen worden geschat uit alle uitslagen van dit seizoen en het vorige
seizoen (2025/26). Daarbij geldt:

- **Recente wedstrijden tellen zwaarder.** Een wedstrijd van 90 dagen geleden
  telt half zo zwaar als een wedstrijd van vandaag, een wedstrijd van 180 dagen
  geleden een kwart.
- **Niet te snel conclusies trekken.** Elk team begint met 4 "denkbeeldige"
  wedstrijden op zijn startwaarde. Eén 6-0 overwinning maakt van een
  middenmoter dus nog geen kampioenskandidaat.
- **Promovendi** (ADO Den Haag, SC Cambuur, Willem II) hebben geen Eredivisie-
  uitslagen van vorig seizoen. Zij starten op het niveau van de drie laagst
  geëindigde clubs van vorig seizoen en passen zich aan zodra ze spelen.
- **Thuisvoordeel** wordt ook geschat. Het schommelt per seizoen flink door
  toeval (dit seizoen scoren uitploegen tot nu toe zelfs meer), dus het wordt
  licht naar een langjarige waarde getrokken.

## 2. Verwachte goals per wedstrijd

Voor een wedstrijd A (thuis) tegen B (uit):

    verwachte goals A = gemiddelde × thuisvoordeel × aanval A × verdediging B
    verwachte goals B = gemiddelde × aanval B × verdediging A

Een sterke aanval tegen een zwakke verdediging geeft dus veel verwachte goals.

## 3. Van verwachte goals naar kansen

Goals in voetbal volgen goed een zogenoemde Poisson-verdeling: als een team
gemiddeld 1,5 goal maakt, weet je hoe vaak het 0, 1, 2, 3 ... goals wordt.
Zo krijgt elke uitslag (0-0, 1-0, 2-1, ...) een kans. Een kleine correctie
(Dixon-Coles) maakt lage uitslagen als 0-0 en 1-1 iets waarschijnlijker,
omdat dat in het echt vaker voorkomt.

Uit die kansen volgen:

- **Winst / gelijk / verlies**: de kansen van alle uitslagen bij elkaar opgeteld.
- **Clean sheet**: de kans dat de tegenstander niet scoort.
- **Voorspelde uitslag**: de uitslag met de grootste kans. Let op: dat is vaak
  1-1 of 2-1, ook als een team favoriet is, omdat geen enkele uitslag echt
  waarschijnlijk is (meestal 8 tot 15%).

Dit is hetzelfde als een wedstrijd heel vaak simuleren en tellen hoe vaak elke
uitslag voorkomt, maar dan exact en zonder toevalsruis.

## 4. Simulatie van de rest van het seizoen (Monte Carlo)

Voor de eindstand spelen we de rest van het seizoen 10.000 keer na. Per
wedstrijd loten we een uitslag volgens de kansen hierboven, tellen de punten op
bij de huidige stand en kijken waar elk team eindigt. Zo zie je bijvoorbeeld
de kans dat een club kampioen wordt of op de laatste plaats eindigt.

## 5. Voorspellingen van gespeelde wedstrijden

Bij gespeelde wedstrijden zie je de voorspelling zoals die **vóór die ronde**
was, dus zonder de uitslag zelf of latere wedstrijden te kennen. Zo kun je eerlijk
zien hoe goed het model het doet.

Tot nu toe (rondes 1 tot en met 14):

- Het model voorspelde de toto (winst/gelijk/verlies) in ongeveer 56% van de
  wedstrijden goed.
- Ter vergelijking: Elo doet 51%, en altijd "thuis wint" doet 33%.
- De precieze uitslag goed voorspellen lukt in ongeveer 8 tot 9% van de
  wedstrijden. Dat is normaal, ook voor professionele modellen.

De actuele cijfers staan in `data/model_toets.csv`.

## 6. Elo

Elo is een tweede, eenvoudige teamrating (1500 = gemiddeld). Na elke wedstrijd
krijgt de winnaar punten van de verliezer: meer als de winst onverwacht was of
groot. Tussen seizoenen schuift elke club een derde terug richting 1500. Elo is
makkelijk te lezen, maar de voorspellingen zelf komen uit het model hierboven,
omdat dat in de terugtoets beter scoorde.

## 7. Verwachte CVHJ-punten per speler

Per speler en per nog te spelen wedstrijd:

| Onderdeel | Hoe |
|---|---|
| Minuten | Gemiddelde van de laatste rondes, maal de kans om te spelen (blessures, schorsingen) |
| Goals | Eigen verwachte goals per 90 minuten, maal minuten, maal de **tegenstanderfactor** |
| Assists | Idem met verwachte assists |
| Winst / gelijk | Kans uit het uitslagenmodel × 3 of × 1 punt, als hij speelt |
| Clean sheet | Kans dat de tegenstander niet scoort terwijl hij op het veld staat (alleen keepers en verdedigers) |
| Reddingen | Reddingen per 90 van de keeper, meer tegen een sterke aanval; 1 punt per 5 |
| Kaarten | Eigen kaarten per 90 (naar het gemiddelde getrokken) × -3 of -8 |

De **tegenstanderfactor** is hoeveel goals zijn team in deze wedstrijd naar
verwachting maakt, gedeeld door wat zijn team tegen een gemiddelde tegenstander
maakt. Thuis tegen de zwakste verdediging is dat bijvoorbeeld 1,4: dan
verwachten we 40% meer goals en assists dan normaal.

Opgeteld per periode zie je zo welke spelers een gunstig programma hebben.

Penalty's: een benutte penalty telt in CVHJ voor 4 punten in plaats van de
goalpunten. Welke spelers penalty's benutten, leidt `scripts/cvhj_import.py`
af uit de officiële punten (`data/penalties.csv`). Bij die spelers telt het
deel van de verwachte goals dat uit penalty's komt voor 4 punten. Gemiste en
gestopte penalty's worden niet apart voorspeld.
