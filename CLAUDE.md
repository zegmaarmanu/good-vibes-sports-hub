# Good Vibes Sports HUB

Pebble Time 2-app (platform `emery`, 200×228) voor sport: ritten opnemen als GPX voor Strava, en later routes genereren en volgen. Watch-app in C (`src/c/pebble-strava.c`), Android-companion in Kotlin (`android/`).

## Bouwen

- Watch: `pebble build`, testen met `pebble install --emulator emery`
- Na een wijziging in `messageKeys` (package.json): `pebble clean && pebble build`, en `Constants.kt` mee aanpassen
- Android: `cd android && ./gradlew assembleDebug` (Android SDK in `~/Android/Sdk`, Java 17 volstaat); tests: `./gradlew testDebugUnitTest`
- Web (sport.zegmaarmanu.be): map `web/`, zie `web/README.md`. Tests: `npm test` met `TEST_DATABASE_URL` naar een wegwerp-PostgreSQL in Docker
- Ontwerp: volg `DESIGN.md` (minimalistisch, hoog contrast) voor watch, app en web

<!-- BEGIN Cockpit protocol (generic) -->
## Cockpit protocol (generic)

Manu volgt dit project in zijn Notion-cockpit: projectrij "Good Vibes Sports HUB" (https://app.notion.com/p/43360adf164381718d36df65431f4a0c) in de Projects-database van de Claude Code Cockpit.

- **Begin van elke sessie**: lees `STATUS.md` en kijk de Status van het project in de cockpit na. Staat die op Paused of Done, zeg het aan Manu en ga niet verder tot hij dat zegt.
- **Einde van elke sessie**: werk `STATUS.md` bij, werk de taken in de cockpit bij, en vul op de projectrij Last session, Last session summary en Current focus in.
<!-- END Cockpit protocol (generic) -->
