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
- **Fase 2: ritten bewaren** (nog niet op echte toestellen getest):
  - `RideStore.kt`: elk GPS-punt en elke hartslag wordt tijdens de rit meteen naar `filesDir/rides/<id>.csv` geschreven. De status (actief of gepauzeerd, verstreken tijd) staat in `<id>.json`.
  - Sluit Android de app af tijdens een rit, dan herstart `GpsService` (START_STICKY) en gaat de rit verder vanaf schijf. De timer loopt door vanaf de oorspronkelijke start. Is de rit ouder dan 6 uur, dan wordt ze afgesloten als "interrupted" en blijft ze exporteerbaar.
  - `GpxBuilder.kt`: GPX-opbouw los van de service, zodat ook de rittenlijst ze gebruikt. Namen worden nu XML-veilig gemaakt (`&`, `<`).
  - `RidesActivity.kt`: knop "My rides" in de app toont alle ritten met datum, sport, afstand, duur en gemiddelde hartslag. Tik = GPX delen (Strava, Komoot, Drive…), lang drukken = verwijderen.
  - Unit-tests in `android/app/src/test/` (`./gradlew testDebugUnitTest`): opslaan en teruglezen, hervatten na een kill (ook met een half geschreven regel), GPX met punt als decimaalteken onder `nl_BE`.
- **Kompastest** (`tools/compass-test/`): aparte watchapp "GV Kompastest" die de richting, de ijkstatus en de tijd tot ijken toont. Pijl en berekening getest op de basalt-emulator; de emery-emulator heeft geen kompas.
- **Bouwomgeving**: watch-app bouwt met `pebble build`; Android-APK bouwt lokaal met `./gradlew assembleDebug` (Android SDK in `~/Android/Sdk`, Java 17 volstaat).
- **Werkplek verhuisd (2026-12-11)**: de ontwikkeling gaat verder op de NAS in `~/claude-code/good-vibes-sports-hub` (voor Manu: `/home/manu/NAS/claude-code/good-vibes-sports-hub`), in de Claude-sessie "Good Vibes Sports HUB". De vroegere werkmap `~/pebble-apps/pebble-strava` stond op de laptop. Op de NAS staan de Pebble-CLI, OpenJDK 17 (apt) en de Android SDK (`~/Android/Sdk`: platform-tools, platform 34, build-tools 34.0.0). `./gradlew assembleDebug testDebugUnitTest` slaagt er (5/5 tests). In deze checkout wijst `gh` naar de fork (`gh repo set-default`), niet naar upstream.
- **Testversie**: pre-release [v2.1.0-beta.1](https://github.com/zegmaarmanu/good-vibes-sports-hub/releases/tag/v2.1.0-beta.1) (commit `4baae45`) met de debug-APK, de watch-app en de kompastest.

## Deels gebouwd

- De opnamekant is door Manu op zijn echte watch en telefoon getest en werkt (bevestigd 2026-12-11).
- Fase 2 en de kompastest zijn door Manu getest met pre-release v2.1.0-beta.1 en werken (2026-12-11). Ritten van vóór fase 2 staan niet in de lijst (enkel in `Downloads/`). De ijktijd van het kompas en de afwijking t.o.v. een telefoonkompas zijn niet apart gemeten.

## Ontbreekt nog om het doel te halen

Zie [ROADMAP.md](ROADMAP.md) voor de volledige fasering. Kort:

1. **Fase 3:** GPX-route importeren en volgen op de watch (richtingspijl, afstand, trillen bij afwijken), wisselen tussen statistieken en navigatie. De keuze tussen kompas en GPS-koers hangt af van de kompastest.
2. **Nieuw ontwerp:** minimalistisch, hoog contrast, makkelijk in gebruik, voor watch, app en web. Eerst richtlijnen en schetsen.
3. **Fase 6: webapp op sport.zegmaarmanu.be** met server, database en login; de app synchroniseert ritten; dashboard met ritten, hartslag en totalen; routes importeren en opvragen.
4. **Fase 4 en 5 als webpagina's** (ook in de app): route maken op een OSM-kaart met BRouter, en de knooppuntenmodus.

Open vragen voor Manu: CC-Q-194 (stack en hosting van de webapp, rood), CC-Q-195 (routeplanner één keer als webpagina), CC-Q-196 (volgorde).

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
- **Alles ook via sport.zegmaarmanu.be, en een nieuw ontwerp** (minimalistisch, hoog contrast, makkelijk in gebruik) (Manu, 2026-12-11).
- **Naam: Good Vibes Sports HUB** (Manu, 2026-12-11). Enkel de zichtbare naam is veranderd; de watch-UUID en de Android-package `re.clet.pebblestrava` blijven, zodat de nieuwe versie over de geïnstalleerde app heen installeert.

## Onzeker

- Of Core Devices `onAppClosed()` ook roept wanneer de watch de Bluetooth-verbinding verliest, en wat er dan met een lopende workout gebeurt.
- Of het hervatten na een kill in de praktijk werkt: Android moet de service via START_STICKY herstarten, en dat kan op sommige toestellen uren duren. Tot dan is er een gat in de rit (de punten van vóór de kill zijn wel veilig).
- Na een herstart weet de service de instellingen van de watch (eenheden, GPS-nauwkeurigheid) niet meer. Hij valt terug op 25 m en metrisch tot de watch opnieuw verbindt.
- Hoe de app zich gedraagt als de watch na een lange pauze opnieuw opent terwijl de telefoon net een GPX aan het opslaan is.
- Het lettertype `BITHAM_30_BLACK` is getest tot "99.99 km/h"; langere imperiale waarden zijn niet getest.
