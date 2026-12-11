# Roadmap: Good Vibes Sports HUB

_Opgesteld 2026-12-11. De opnamekant (achtergrond-tracking, GPX, hartslag) werkt en is door Manu op echte toestellen getest._

## Wat we bouwen

Eén app, twee delen:

- **Telefoon (Android-companion, uitgebreid vanuit deze fork):** ritten bewaren en exporteren, routes importeren of plannen (ook via knooppunten), en routes naar de watch sturen.
- **Watch:** opnemen zoals nu, plus een navigatiescherm. Met één knop wissel je tussen statistieken en route.

## Vastgelegde keuzes

| Keuze | Waarom |
|---|---|
| Eigen Android-companion, geen GPS via de Pebble-app (PebbleKit JS) | PebbleKit JS stopt zodra de watchapp sluit, en de GPS daarin was op Android onbetrouwbaar (zie upstream commits `9554efd`, `405608b`). Achtergrond-tracking, kaart en geschiedenis vragen een eigen app. |
| De Strava-companion uitbreiden, niet de Brein-app | GPS-service, hartslag, GPX en de watchverbinding werken hier al. Eén app per domein. |
| Online plannen, offline volgen | Een route plannen gebeurt thuis of vooraf met internet. Eens gepland staat ze op telefoon en watch, en navigeren werkt zonder bereik. Geen kaartdata van honderden MB nodig. |

## Fases

### Fase 2: ritten bewaren — gebouwd 2026-12-11, nog te testen op echte toestellen
- Trackpoints tijdens de rit naar schijf schrijven (nu staan ze enkel in het geheugen tot het stoppen; als Android de app afsluit, is de rit weg).
- Lijst met alle ritten in de app: datum, sport, afstand, duur, gemiddelde hartslag.
- Per rit: GPX opnieuw exporteren en delen (Strava, Komoot, bestanden).

### Fase 3: route volgen
- Telefoon: GPX-route importeren (via "Delen naar" of bestandskiezer), vereenvoudigen (Douglas-Peucker, ~200–500 punten) en in stukken naar de watch sturen.
- Watch: nieuw navigatiescherm met
  - richtingspijl naar het volgende routepunt (kompas + GPS-koers),
  - afstand tot de volgende afslag en tot het einde,
  - trillen bij afwijken van de route (drempel instelbaar, bv. 30 m).
- Watch: met DOWN wisselen tussen statistieken en navigatie; UP/SELECT houden hun huidige rol.
- Eerst nagaan: heeft de PT2 een bruikbaar kompas (`compass_service`)? Testapp: `tools/compass-test/`. Zo niet, enkel GPS-koers gebruiken (werkt alleen in beweging).

### Fase 4: route maken
- Kaart in de app met OpenStreetMap-data.
- Tikken op de kaart zet punten; de routeplanner (BRouter online, profielen voor wandelen en fietsen) berekent de route ertussen.
- Opslaan als route, en exporteren als GPX.

### Fase 5: knooppuntenmodus
- Schakelaar wandelen/fietsen. Knooppunten komen uit OpenStreetMap: `rwn_ref` (wandelnetwerk) en `rcn_ref` (fietsnetwerk), opgehaald via Overpass.
- Knooppunten aantikken op de kaart of nummers intypen (bv. 12 → 34 → 56); BRouter routeert tussen opeenvolgende knooppunten en verkiest het netwerk.
- Watch toont tijdens het volgen het volgende knooppuntnummer groot in beeld.

## Uitbreiding 2026-12-11: webapp en nieuw ontwerp

Manu, 2026-12-11: alles moet ook bereikbaar zijn via **sport.zegmaarmanu.be**: routes maken, opvragen en importeren, en alle gegevens bekijken (ritten, sportactiviteiten, hartslag…). Daarnaast krijgt de app een nieuwe look: **minimalistisch, hoog contrast, heel bruikbaar en makkelijk in gebruik**.

### Hoe het in elkaar past (voorstel)

```
Watch (C)  ⇄ Bluetooth ⇄  Android-app  ⇄ internet ⇄  sport.zegmaarmanu.be
opnemen, navigeren         GPS, opslag, sync           webapp + API + database
```

- **De server wordt de centrale opslag.** De telefoon blijft tijdens een rit de bron (werkt zonder bereik, zoals nu) en synchroniseert na de rit: punten, hartslag, sport, duur. Routes leven op de server; de telefoon haalt ze op en bewaart ze offline voor de watch.
- **De routeplanner bouwen we één keer, als webpagina.** De Android-app toont dezelfde planner (WebView, ingelogd). Zo bestaan fase 4 en 5 niet twee keer (Kotlin én web) en zien app en site er hetzelfde uit. Opnemen, ritten bewaren en de watch-verbinding blijven native in de app.
- **Privé.** Ritten tonen waar Manu woont en traint: alles achter een login, gehost in de EU (Hetzner/Coolify, zoals de andere projecten). De telefoon praat met de API via een eigen token.

### Fase 6: webapp en sync (nieuw)
- Server: API + database op Coolify, domein sport.zegmaarmanu.be, login.
- Android: ritten na afloop uploaden (ook de ritten die al op de telefoon staan), opnieuw proberen als er geen bereik is.
- Web: overzicht van alle ritten; per rit kaart, hoogteprofiel, snelheid en hartslag over tijd, hartslagzones; totalen per week/maand en per sport. GPX downloaden.
- Web: routes importeren (GPX) en opvragen; de telefoon haalt routes op voor de watch.

### Fase 4 en 5 verschuiven naar de webapp
Route maken op de OSM-kaart (BRouter) en de knooppuntenmodus worden webpagina's op sport.zegmaarmanu.be, die ook in de Android-app openen.

### Ontwerp: minimalistisch en hoog contrast
- Eén ontwerptaal voor watch, app en site: zwart op wit (of omgekeerd), één accentkleur, grote cijfers, weinig tekst, grote tikvlakken.
- Watch: maximaal 3 waarden per scherm, leesbaar in volle zon en tijdens het fietsen; knoppen hebben op elk scherm dezelfde rol.
- App en site: één duidelijke hoofdactie per scherm (bv. "Start", "Plan route"), geen menu's in menu's.
- Eerst ontwerprichtlijnen en schermschetsen ter goedkeuring door Manu, daarna bouwen.

### Voorgestelde volgorde
1. Fase 3: route volgen op de watch (GPX-import op de telefoon, zoals gepland). Die is onafhankelijk van de server.
2. Ontwerprichtlijnen + schetsen (watch, app, web), goedkeuring door Manu.
3. Fase 6: server, sync en het web-dashboard voor ritten, meteen in het nieuwe ontwerp.
4. Routeplanner (fase 4) en knooppunten (fase 5) als webpagina's, ook in de app.
5. Watch en Android-app herstijlen volgens de richtlijnen.

## Risico's en open punten
- **Publieke servers:** brouter.de, Overpass en OSM-kaarttegels hebben een fair-use-beleid. Voor persoonlijk gebruik volstaat dat; bij intensief gebruik een eigen BRouter-instantie of een betaalde tegelprovider.
- **Geheugen op de watch:** ~120 KB vrij. Een route van 500 punten is ~4 KB; dat past ruim.
- **Kompas:** ijken en betrouwbaarheid op de PT2 nog onbekend.
- **Strava rechtstreeks uploaden:** de README van upstream zegt dat de Strava-upload-API een betaald abonnement vraagt. Niet nagekeken; voorlopig blijft het GPX delen.
