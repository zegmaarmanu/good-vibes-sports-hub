# STATUS — Good Vibes Sports HUB

_Laatst bijgewerkt: 2026-12-11_

## Doel

Eén Pebble Time 2-app (emery) voor sport: routes genereren in de Android-app en ze volgen op de watch, en fiets-, loop- en wandelritten opnemen (GPS via de Android-companion, hartslag via de watch) als geldige GPX voor Strava. Vertrekt van een fork van `cletqui/pebble-strava`, aangepast zodat de tracking in de achtergrond doorloopt terwijl de wijzerplaat zichtbaar is.

Op 2026-12-11 besliste Manu dat dit project samengaat met het cockpitproject "Pebble-app voor sport" (routes maken).

## Gebouwd en werkend

- **Basis-app (upstream, v2.0.0)**: sportkeuze, workout-scherm (tijd, afstand, snelheid/pace, hartslag), GPS via de Android-companion (`GpsService`), GPX opslaan in `Downloads/`, optioneel e-mail via een Cloudflare Worker.
- **Achtergrond-tracking** (commit `51fab40`):
  - Kort op BACK drukken tijdens een workout gaat naar de wijzerplaat; de tracking loopt door op de telefoon.
  - BACK 2 s ingedrukt houden annuleert de workout (nieuw commando `CMD_CANCEL`).
  - `PebbleListenerService.onAppClosed()` stopt `GpsService` enkel nog als er geen workout actief of gepauzeerd is.
  - Bij het openen vraagt de watch de status op (`CMD_STATUS`); loopt er een workout, dan toont het workout-scherm meteen sport, tijd, afstand, snelheid en hartslag.
  - `GpsService` houdt de verstreken actieve tijd zelf bij (starttijd plus pauzes).
- **Fix GPX-decimaalteken**: lat/lon/ele (en de getallen in `<desc>`) werden met een komma geschreven op toestellen met een Nederlandse of Belgische taalinstelling. Dat maakte de GPX ongeldig. Nu altijd `Locale.US` (`GpsService.kt`).
- **Leesbaarheid**: licht thema (witte achtergrond, donkere tekst) op beide schermen; afstand, snelheid en hartslag in een groter, vetter lettertype (`BITHAM_30_BLACK`).
- **Bouwomgeving**: watch-app bouwt met `pebble build`; Android-APK bouwt lokaal met `./gradlew assembleDebug` (Android SDK in `~/Android/Sdk`, Java 17 volstaat).

## Deels gebouwd

- De opnamekant is door Manu op zijn echte watch en telefoon getest en werkt (bevestigd 2026-12-11).
- De regressietest voor de GPX-kommafix is een losse Java-controle (niet in de repo); er is geen testinfrastructuur in het project.

## Ontbreekt nog om het doel te halen

Zie [ROADMAP.md](ROADMAP.md) voor de volledige fasering. Kort:

1. **Fase 2:** ritten tijdens de rit op schijf bewaren, lijst van ritten, GPX opnieuw exporteren.
2. **Fase 3:** GPX-route importeren en volgen op de watch (richtingspijl, afstand, trillen bij afwijken), wisselen tussen statistieken en navigatie. Eerst nagaan of het kompas van de PT2 bruikbaar is.
3. **Fase 4:** route maken op een OSM-kaart met BRouter (online plannen).
4. **Fase 5:** knooppuntenmodus voor wandelen en fietsen (OSM `rwn_ref`/`rcn_ref`).

## Genomen beslissingen

- **Fork in plaats van eigen app**: de upstream-app deed al bijna alles; enkel de levenscyclus moest anders.
- **Telefoon is de bron van waarheid**: een watchapp kan op Pebble niet in de achtergrond draaien, dus de workout-status leeft in `GpsService` en de watch vraagt die op bij het openen.
- **BACK-gebaren** (door Manu goedgekeurd): kort = wegnavigeren en doorlopen, lang ingedrukt = annuleren. Vervangt het oude "2× BACK = annuleren".
- **Eigen companion-APK nodig**: de APK van de originele ontwikkelaar kent `CMD_STATUS` en `CMD_CANCEL` niet.
- **`Locale.US` voor alle getallen in de GPX**, ongeacht de taalinstelling van de telefoon.
- **Licht thema met oranje accent**: oranje (`GColorOrange`, RGB 255/85/0) blijft goed leesbaar op wit, dus het accent is niet aangepast.
- **Elapsed time-font niet vergroot**: `BITHAM_42_BOLD` was al het grootste element.
- **Geen GPS via de Pebble-app (PebbleKit JS)**: die stopt als de watchapp sluit, en upstream vond de GPS daarin onbetrouwbaar op Android (commits `9554efd`, `405608b`).
- **De Strava-companion uitbreiden** tot de sport-app, niet de Brein-app (Manu, 2026-12-11).
- **Online plannen, offline volgen** voor routes en knooppunten (Manu, 2026-12-11).
- **Naam: Good Vibes Sports HUB** (Manu, 2026-12-11). Enkel de zichtbare naam is veranderd; de watch-UUID en de Android-package `re.clet.pebblestrava` blijven, zodat de nieuwe versie over de geïnstalleerde app heen installeert.

## Onzeker

- Of Core Devices `onAppClosed()` ook roept wanneer de watch de Bluetooth-verbinding verliest, en wat er dan met een lopende workout gebeurt.
- Of Android bij weinig geheugen het hele proces afsluit; dan zijn de trackpoints in het geheugen weg (ze worden pas bij stoppen naar schijf geschreven).
- Hoe de app zich gedraagt als de watch na een lange pauze opnieuw opent terwijl de telefoon net een GPX aan het opslaan is.
- Het lettertype `BITHAM_30_BLACK` is getest tot "99.99 km/h"; langere imperiale waarden zijn niet getest.
