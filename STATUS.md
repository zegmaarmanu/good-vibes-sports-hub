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
- **Fase 3: route volgen** (commit `a2ee006`, nog niet op echte toestellen getest): de telefoon rekent de begeleiding uit (`Navigator.kt`: vereenvoudigen, afslagen vanaf 35°, van de route af boven 40 m, terug onder 25 m, finish binnen 25 m) en stuurt enkel richting en afstanden naar de watch. Routes in `RouteStore.kt` (GPX importeren, delen vanuit andere apps, ophalen van de webapp). Op de watch: DOWN tijdens een rit opent een navigatiescherm met grote pijl (kompas, anders GPS-koers), afstand tot de afslag en tot het einde, trillen bij afwijken en 60 m voor een afslag. 8 unit-tests, schermen gecontroleerd in de emulator.
- **Nieuwe look in de Android-app**: wit, zwart, één oranje accent, grote knoppen, Nederlands, volgens [DESIGN.md](DESIGN.md). Startscherm met status (watch, locatie, batterij, online, route) en knoppen Ritten en Routes.
- **Webapp sport.zegmaarmanu.be** (map `web/`, commit `6d0a0bf`): Node 22 + Hono + PostgreSQL. Overzicht per week, maand en jaar, ritten met kaart, hoogte, snelheid, hartslag en hartslagzones, GPX-import en -export, routes importeren, telefoon koppelen (`gvsports://pair`), instellingen. De app stuurt ritten na afloop automatisch door. 9 tests (ook tegen echte PostgreSQL), schermen gecontroleerd op telefoon- en desktopbreedte.
- **Online op Coolify** (2026-12-11): project "Good Vibes Sports HUB" met PostgreSQL `sports-hub-db` en app `sports-hub-web` (Dockerfile uit `/web`). Live op https://sport.zegmaarmanu.be (DNS bij Hostinger, Let's Encrypt-certificaat). Wachtwoorden staan alleen in Coolify en in `~/claude-code/.secrets/sports-hub/` op de NAS.
- **Routekaartje en nieuwe kleuren** (commit `93cc837`, v2.3.0-beta.1, nog niet op de watch getest): de telefoon stuurt het routestuk rond de rijder mee (`NAV_PATH`, tot 40 punten van 120 m achter tot 500 m voor je). De watch tekent het als dikke limoen lijn, gedraaid met de kijkrichting, met een wit driehoekje voor jou en een klein kompas naar het noorden. Watch, app en site zijn nu zwart, wit en limoengroen (`#AAFF00`); geen rood of oranje meer.
- **Schuif Onverhard 0–100 %** (2026-12-12, CC-Q-202 = A, daarna B): ondergrond per knooppuntverbinding in de import (kolommen `paved_m`/`unpaved_m` in `network_links`, migratie 4); knooppuntenroutes sturen op de schuif (verkeerde ondergrond telt tot 4× langer, rondrit probeert 5 richtingen), gewone wegen kiezen tussen twee openrouteservice-profielen. Fietsnetwerk BE is 93 % verhard, wandelnetwerk 43 % onverhard: de schuif haalt wat het netwerk toelaat, de balk toont het werkelijke percentage. Knooppunten naast de route grijs en klein; knooppunten laden met marge en zonder verouderde antwoorden.
- **Ondergrond in procenten** (2026-12-12): routes via openrouteservice tonen "x% onverhard" in de planner (oppervlak uit OSM, anders afgeleid uit het wegtype). Knooppuntenroutes nog niet: voorstel met schuif in [voorstel-ondergrond.md](https://github.com/zegmaarmanu/good-vibes-sports-hub/blob/main/docs/voorstel-ondergrond.md), wacht op Manu (datamodel = rood).
- **Neo-brutaal en vertrekpunt** (2026-12-12): knoppen met inktlijn en harde schaduw (zoals Nudgo); limoen alleen voor de volgende stap, lila en ingedrukt voor wat gekozen is (ook in de Android-app: Donker/Licht, Uit/Aan, tabbalk), rood voor fouten. Planner: vertrek als vaste keuze onder de modus (mijn locatie / ander vertrekpunt), zoekveld op de kaart enkel waar het iets doet. Lokaal getest op 390 px en desktop; Android gebouwd, niet op het toestel bekeken.
- **Richting, omdraaien en kompas** (2026-12-12): pijltjes op de routelijn (planner, route- en ritpagina), route omdraaien (in de planner met ⇄, op de routepagina met "Route omdraaien"; knooppuntnummers in de naam draaien mee), vertrekrichting van een rondrit met een kompasje naast de lengte-slider in plaats van negen knoppen. Planner op de telefoon past op één scherm zonder scrollen. Fix: na een snelle wissel naar Knooppunten zoomde een late rondrit-respons de kaart weer uit. Lokaal getest op 390 px; niet op Manu's telefoon.
- **Mobile first, één volgende stap per scherm** (2026-12-11): tabbalk onderaan op de telefoon, "Route plannen" groot bovenaan op Overzicht en Routes, GPX importeren onderaan, "Start op de watch" vast onderaan een route in de app, koppelen bovenaan Instellingen zolang er geen telefoon is. Fix: geïmporteerde ritten met een punt per 10–60 s (Garmin/Strava) kwamen binnen als 0 km.
- **v2.9.0-beta.1** (2026-12-11): **Rijden op knooppunten** op de watch. Schakelaar in de app (⚙ › Watch-schermen indelen): bij een knooppuntenroute geen tril voor elke afslag, het scherm "Volgend knooppunt" komt vooraan bij de start en bij afwijken. Gebouwd en unit-tests groen; niet getest in de emulator of op de watch.
- **Planner op mobiel** (commit `3085d74`, live): kaart blijft bovenaan, keuzes als tikvlakken, km-slider, vertrekrichting met windroos, elke wijziging plant meteen opnieuw.
- **Knooppuntenroutes over de officiële verbindingen** (2026-12-11, CC-Q-200 goedgekeurd): tabel `network_links` (migratie 3), import uitgebreid, planner routeert over het netwerk, netwerk zichtbaar op de kaart. Nog geen hoogtemeters voor netwerkroutes.
- **v2.8.1-beta.1** (commit `f7e338c`): Good Vibes-logo als app-icoon, watch-menu-icoon, favicon en logo op de site; alles uit `resources/make-icons.py`.
- **Knooppunten live (2026-12-11)**: 20.940 fiets- en 51.741 wandelknooppunten (BE+NL) in `network_nodes`; maandelijkse verversing via cron op de NAS (de 3e om 04:17, log in `~/.cache/gvs-osm/refresh.log`, sleutel "NAS knooppunten-import" in `.secrets/sports-hub/nodes-token.txt`).
- **Usability-nazicht met impeccable** (2026-12-11): planner met voorbeeld vóór bewaren, betere routenamen, BACK-houden vraagt eerst bevestiging, eigen trilpatroon voor finish en weggooien, bevestiging na "Start op de watch", tikdoelen en contrast op de site. Open uit het nazicht: tikken in de native lijsten doet per scherm iets anders, statusregel op de watch is 14 px, plannersport zet de watch-sport niet. BACK houden niet te testen in de emulator.
- **v2.8.0-beta.1** (commit `916951f`): offroad-keuze in de planner (sport + ondergrond), eigen kopie van de knooppunten (tabel `network_nodes`, BE+NL uit Geofabrik via `web/scripts/import-nodes.py`, maandelijks via `web/scripts/refresh-nodes.sh` op de NAS), knooppunten langs elke route op de routepagina en in `/api/routes/:id`, en op de watch het vak "Volgend knooppunt" (NodeTracker op de telefoon, automatisch door naar het volgende, trilt bij elk knooppunt). Emulator en unit-tests groen; nog niet buiten getest.
- **Route als lijst en knooppuntenstrip** (2026-12-12): lijstweergave in de planner (stops slepen, toevoegen, weghalen; volgorde blijft), `GET /routes/:id/strip` als afdrukbare strip (stuurstrip + lijst), knop op de routepagina. Rondritten verliezen heen-en-terugstukjes (`removeSpurs`), Start/Eindpunt/Tussenstop-knoppen met kaarticonen.
- **Kaartlagen en tussenstops live** (commits `5589b2a`, `1d9348a`, 2026-12-12, ja van Manu): planner met lagenknop (cafés, koffie, eten), eigen stop met naam, route via de stops, kolom `routes.stops` (migratie 6), `/api/routes/:id` geeft de stops. Telefoon en watch: vak Volgende stop, lime balk met trilling op 500 m en bij aankomst, automatisch pauzeren na 1 min binnen 50 m van een stop, hervatten na 40 m wegrijden; messageKeys NAV_STOP* (10036-10039). Tests: web 23/23, Android 41/41, watch in de emery-emulator. Uitgebracht als pre-release [v2.10.0-beta.1](https://github.com/zegmaarmanu/good-vibes-sports-hub/releases/tag/v2.10.0-beta.1) (2.10.0, versionCode 26, commit `f91fc89`). **Open:** test door Manu op telefoon en watch.
- **Cafés, koffie en eten: eigen kopie live, stap 1** (commit `40560c4`, 2026-12-12): besluit Manu CC-Q-203/CC-DEC-239, voorstel in [docs/voorstel-cafes-tussenstops.md](docs/voorstel-cafes-tussenstops.md). `web/scripts/import-pois.py` haalt pub/bar/biergarten, cafe en restaurant/fast_food/ice_cream uit de Geofabrik-extracten; tabel `pois` (migratie 5), `POST /api/pois`, `GET /plannen/plekken` (hooguit ~250 per kaartbeeld, uitgedund, `plain` = benadering volkscafé). Maandelijks mee in `refresh-nodes.sh`. Eerste import op 2026-12-12: 11.824 cafés, 10.175 koffie, 48.776 eten (BE+NL); live nagekeken voor Gent en Amsterdam. Nog niet zichtbaar: de lagenknop in `plan.js` en de tussenstops (stap 2-4) komen na het ontwerpwerk.
- **Routeplanner live met openrouteservice** (commit `2bddc12`, 2026-12-11): sleutel van Manu staat als `ORS_API_KEY` in Coolify en in `.secrets` op de NAS. openrouteservice verhuisde op 2026-11-24 naar `https://api.heigit.org/openrouteservice` (oude adres geeft 410); dat is nu de standaard. Live nagekeken: planner aan, adres zoeken werkt; punt-naar-punt en rondrit getest tegen de API. Knooppunten werken niet: de gratis Overpass-servers zijn overbelast of weigeren ons (open vraag CC-Q-198: eigen kopie van de knooppunten in de databank).
- **v2.7.0-beta.1**: routes kiezen op de watch. De telefoon stuurt de bewaarde routes (max. 10, actieve eerst) mee in het statusantwoord (`ROUTES`, zie `WatchRoutes.kt`) en haalt nieuwe routes van de site op zodra de watch-app opent. SELECT op het sportscherm opent het menu "ROUTE" (Geen route, dan de routes met km of "Target"); de keuze gaat met CMD_START mee (`ROUTE_PICK`) en wordt de actieve route. Sportscherm toont de gekozen route. Getest in de emulator met een nagebootst telefoonbericht en 6 nieuwe unit-tests; nog niet op echte toestellen.
- **v2.6.1-beta.1** (commit `63ffbf9`): UX-nazicht met ui-ux-pro-max. Planner met modus-tegels en kaart bovenaan, tikdoelen ≥ 44 px, Android-ripple en TalkBack-namen, bevestiging bij scherm verwijderen. Site gedeployd. Open: taal op de watch (Engels) versus app en site (Nederlands).
- **v2.6.0-beta.1** (commit `a40674e`): doel zonder route (planner-modus Doel, route met één punt, TargetNavigator, kompaspijl op de watch) en adres zoeken via Nominatim. Site gedeployd. Adres zoeken live nog niet zelf getest (achter login); lokaal met nagebootste Nominatim wel.
- **v2.5.5-beta.1**: alle schermen altijd zichtbaar; zonder route tonen route-vakken een doorgestreept route-icoontje (wens van Manu).
- **v2.5.4-beta.1**: schermen mee in het statusantwoord (CMD_STATUS) en bij CMD_START via GpsService; in v2.5.3 bleef de watch op één scherm. Watchkant getest in de emulator met een nagebootst telefoonbericht.
- **v2.5.3-beta.1**: schermen opnieuw gestuurd bij CMD_STATUS en CMD_START (bij onAppOpened gingen ze verloren); scherm alleen verborgen als alles erop een route nodig heeft. Manu meldde: meerdere schermen ingesteld, watch toonde er maar één.
- **v2.5.2-beta.1** (commit `15b212f`): komma in getallen zichtbaar (27.6 las als 276), standaard drie schermen zodat DOWN wisselt, snelheid op de telefoon met terugval en afvlakking. Manu meldde: wisselen werkte niet en snelheid klopte niet.
- **v2.5.1-beta.1** (commit `e64a562`, alleen de watch): opent tijdens een rit meteen op het laatst getoonde scherm (ook via snelknop). Site: **Rondrit** over fietsknooppunten, wandelknooppunten of gewone wegen, met lengte, vanaf locatie, punt of knooppunt (getest met nagebootste diensten).
- **v2.5.0-beta.1** (commit `1b9eb77`, nog niet getest op watch en telefoon):
  - **Routes plannen** op de site en in de app (Routes › Route plannen): naar een punt, rondje van X km, knooppunten (fiets/wandel). Zes soorten route. openrouteservice (sleutel `ORS_API_KEY` op de server, **nog niet ingesteld**) en Overpass voor de knooppunten.
  - **Start op de watch** op een routepagina in de app: route ophalen, actief zetten, app op de watch openen.
  - **Watch-schermen zelf indelen** (app: ⚙ › Watch-schermen indelen): tot 5 schermen, 7 indelingen, 11 waarden, donker/licht. Vervangt de voorstellen A–D en het aparte navigatievenster; DOWN = volgend scherm.
- **App = dezelfde schermen als de site** (commit `62d7380`, v2.4.0-beta.1, nog niet op de telefoon getest): tabs Overzicht, Ritten, Routes tonen sport.zegmaarmanu.be in de app (WebView, inloggen met de sleutel van de telefoon via `/app-login`, zonder webmenu). ⚙ = native instellingen met de vroegere startpagina, Weergave en de ritten/routes op de telefoon. Op een routepagina: **Volg op de watch** (`gvsports://follow`).
- **Licht/donker** in app en site: Donker (standaard), Licht, Zoals het toestel; ◐ in het webmenu.
- **Voorstellen cijferscherm watch** (A snelheid groot, B vier vakken, C rijen, D één focuswaarde; donker en licht) naar Manu gestuurd, wacht op zijn keuze.
- **Getest door Manu (2026-12-11):** app geïnstalleerd, telefoon gekoppeld met sport.zegmaarmanu.be, ritten komen online, kompas werkt.
- **Testversie**: pre-release [v2.3.0-beta.1](https://github.com/zegmaarmanu/good-vibes-sports-hub/releases/tag/v2.3.0-beta.1). Nieuwste: [v2.4.0-beta.1](https://github.com/zegmaarmanu/good-vibes-sports-hub/releases/tag/v2.4.0-beta.1) (alleen de APK). Eerder: [v2.2.0-beta.1](https://github.com/zegmaarmanu/good-vibes-sports-hub/releases/tag/v2.2.0-beta.1) met APK en watch-app (route volgen). Eerder: pre-release [v2.1.0-beta.1](https://github.com/zegmaarmanu/good-vibes-sports-hub/releases/tag/v2.1.0-beta.1) (commit `4baae45`) met de debug-APK, de watch-app en de kompastest.

## Deels gebouwd

- De opnamekant is door Manu op zijn echte watch en telefoon getest en werkt (bevestigd 2026-12-11).
- Fase 2 en de kompastest zijn door Manu getest met pre-release v2.1.0-beta.1 en werken (2026-12-11). Ritten van vóór fase 2 staan niet in de lijst (enkel in `Downloads/`). De ijktijd van het kompas en de afwijking t.o.v. een telefoonkompas zijn niet apart gemeten.

## Ontbreekt nog om het doel te halen

Zie [ROADMAP.md](ROADMAP.md). Kort:

1. **Sleutel openrouteservice** (Manu maakt ze aan), daarna `ORS_API_KEY` in Coolify zetten.
2. **Testen** v2.5.0 op watch en telefoon: watch-schermen, plannen, Start op de watch.
3. **Fase 4 en 5 als webpagina's**: route maken op een OSM-kaart met BRouter, en de knooppuntenmodus.

## Genomen beslissingen

- **Eén vaste ondertekeningssleutel voor de APK** (2026-12-11): v2.1.0 (laptop) en v2.2.0 (NAS) hadden een andere sleutel, waardoor Android de update weigerde; Manu heeft de app opnieuw geïnstalleerd. Vanaf nu tekent `android/app/build.gradle` met de sleutel uit `GVS_KEYSTORE` of `~/claude-code/.secrets/sports-hub/signing.keystore` op de NAS (SHA-256 `81d1fa9e…`). Niet in de repo. Bouwen op een andere machine: die sleutel eerst kopiëren.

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
- **Navigatie op de telefoon berekenen**; de watch krijgt alleen getallen plus een klein routestuk rond de rijder (voor het kaartje), nooit de hele route: weinig geheugen en Bluetooth op de watch, en dezelfde code werkt voor elke route.
- **App toont de site voor Overzicht, Ritten en Routes** (WebView) in plaats van die schermen native na te bouwen: één code, altijd gelijk; opnemen en route volgen blijven native en werken offline.
- **Eigen webapp + PostgreSQL op Coolify** (Hetzner) in plaats van een SaaS-backend; één gebruiker, inloggen met wachtwoord, de telefoon met een eigen sleutel.
- **Naam: Good Vibes Sports HUB** (Manu, 2026-12-11). Enkel de zichtbare naam is veranderd; de watch-UUID en de Android-package `re.clet.pebblestrava` blijven, zodat de nieuwe versie over de geïnstalleerde app heen installeert.

## Onzeker

- Of Core Devices `onAppClosed()` ook roept wanneer de watch de Bluetooth-verbinding verliest, en wat er dan met een lopende workout gebeurt.
- Of het hervatten na een kill in de praktijk werkt: Android moet de service via START_STICKY herstarten, en dat kan op sommige toestellen uren duren. Tot dan is er een gat in de rit (de punten van vóór de kill zijn wel veilig).
- Na een herstart weet de service de instellingen van de watch (eenheden, GPS-nauwkeurigheid) niet meer. Hij valt terug op 25 m en metrisch tot de watch opnieuw verbindt.
- Hoe de app zich gedraagt als de watch na een lange pauze opnieuw opent terwijl de telefoon net een GPX aan het opslaan is.
- Het lettertype `BITHAM_30_BLACK` is getest tot "99.99 km/h"; langere imperiale waarden zijn niet getest.
