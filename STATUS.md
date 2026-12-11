# STATUS — Pebble Strava GPX (fork)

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

- Alle wijzigingen zijn gebouwd en de watch-kant is in de emulator getest, maar **niets is end-to-end getest op de echte watch en telefoon**. De nieuwe `.pbw` en APK staan nog niet op Manu's toestellen.
- De regressietest voor de GPX-kommafix is een losse Java-controle (niet in de repo); er is geen testinfrastructuur in het project.

## Ontbreekt nog om het doel te halen

1. Nieuwe APK (`android/app/build/outputs/apk/debug/app-debug.apk`) en `.pbw` (`build/pebble-strava.pbw`) installeren op telefoon en watch.
2. Echte testrit: starten, naar de wijzerplaat, later terug openen, stoppen met UP×2, en de GPX importeren in Strava.
3. Nagaan of Android de achtergrondservice tijdens een lange rit niet afsluit (batterij-optimalisatie moet uit staan).
4. Routes genereren: de Android-app maakt een route, de watch toont en volgt ze. Nog niets van gebouwd; routeplanner en weergave op de watch nog te kiezen.

## Genomen beslissingen

- **Fork in plaats van eigen app**: de upstream-app deed al bijna alles; enkel de levenscyclus moest anders.
- **Telefoon is de bron van waarheid**: een watchapp kan op Pebble niet in de achtergrond draaien, dus de workout-status leeft in `GpsService` en de watch vraagt die op bij het openen.
- **BACK-gebaren** (door Manu goedgekeurd): kort = wegnavigeren en doorlopen, lang ingedrukt = annuleren. Vervangt het oude "2× BACK = annuleren".
- **Eigen companion-APK nodig**: de APK van de originele ontwikkelaar kent `CMD_STATUS` en `CMD_CANCEL` niet.
- **`Locale.US` voor alle getallen in de GPX**, ongeacht de taalinstelling van de telefoon.
- **Licht thema met oranje accent**: oranje (`GColorOrange`, RGB 255/85/0) blijft goed leesbaar op wit, dus het accent is niet aangepast.
- **Elapsed time-font niet vergroot**: `BITHAM_42_BOLD` was al het grootste element.

## Onzeker

- Of Core Devices `onAppClosed()` ook roept wanneer de watch de Bluetooth-verbinding verliest, en wat er dan met een lopende workout gebeurt.
- Of Android bij weinig geheugen het hele proces afsluit; dan zijn de trackpoints in het geheugen weg (ze worden pas bij stoppen naar schijf geschreven).
- Hoe de app zich gedraagt als de watch na een lange pauze opnieuw opent terwijl de telefoon net een GPX aan het opslaan is.
- Het lettertype `BITHAM_30_BLACK` is getest tot "99.99 km/h"; langere imperiale waarden zijn niet getest.
