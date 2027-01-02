# sport.zegmaarmanu.be

Webapp van Good Vibes Sports HUB: ritten met kaart, hoogte, snelheid en hartslag, totalen per week/maand/jaar, routes importeren en naar de telefoon sturen. Eén gebruiker (Manu).

- Node 22, [Hono](https://hono.dev), PostgreSQL ([postgres.js](https://github.com/porsager/postgres)), Leaflet + OpenStreetMap.
- Pagina's worden op de server opgebouwd; grafieken zijn SVG. Stijl volgens [DESIGN.md](../DESIGN.md).
- Schema in `src/db.js` (migraties lopen bij het opstarten).

## Omgevingsvariabelen

| Naam | Wat |
|---|---|
| `DATABASE_URL` | PostgreSQL-verbinding |
| `ADMIN_PASSWORD` | wachtwoord om in te loggen |
| `SESSION_SECRET` | minstens 32 willekeurige tekens, ondertekent de login-cookie |
| `PUBLIC_URL` | `https://sport.zegmaarmanu.be` (komt in de koppellink voor de telefoon) |
| `ORS_API_KEY` | sleutel van openrouteservice voor de routeplanner (zonder: plannen staat uit) |
| `ANTHROPIC_API_KEY` | sleutel van Anthropic voor de geschreven gezondheidsanalyse (zonder: alleen de berekende analyse) |
| `ORS_URL`, `OVERPASS_URL` | optioneel, andere server voor openrouteservice of Overpass (knooppunten) |
| `ORS_PER_MIN` | optioneel, hoeveel aanvragen per minuut naar openrouteservice gaan (standaard 38) |
- `NOMINATIM_URL` (optioneel): adres zoeken, standaard `https://nominatim.openstreetmap.org`.

## Lokaal

```bash
docker run -d --rm --name gvs-pg -e POSTGRES_USER=gvs -e POSTGRES_PASSWORD=gvs -e POSTGRES_DB=gvs -p 127.0.0.1:55432:5432 postgres:16-alpine
npm install
DATABASE_URL=postgres://gvs:gvs@127.0.0.1:55432/gvs SESSION_SECRET=$(head -c 32 /dev/urandom | base64) ADMIN_PASSWORD=test PORT=3999 npm start
TEST_DATABASE_URL=postgres://gvs:gvs@127.0.0.1:55432/gvs npm test   # wist de database!
```

## API voor de telefoon (Bearer-token, aangemaakt op /koppel)

- `GET /api/ping`
- `POST /api/activities` `{clientId, sport, name, points: [[tMs, lat, lon, ele]], hr: [[tMs, bpm]], interrupted}` — dezelfde `clientId` opnieuw sturen overschrijft.
  Met `source: 'garmin'` (en optioneel `ascentM`) komt ze uit een export; ze wordt overgeslagen als een andere bron al een activiteit heeft die binnen twee minuten start.
- `POST /api/health` `{minutes, days, sessions, source}` — gezondheid van de watch (`source` weglaten) of uit een export (`garmin`).
- `GET /api/routes`, `GET /api/routes/:id` → `{id, name, points: [[lat, lon, ele]]}`
- `POST /api/pois` `{kind, pois: [[osmId, amenity, name, lat, lon, hours, brand, cuisine, cycling, food]]}` — vervangt alle plekken van één laag (`cafe`, `coffee`, `food`); gestuurd door `scripts/import-pois.py`.

## Geschiedenis uit Garmin, Google Fit en Strava

`scripts/import-garmin.py` leest de zip van Garmin Connect ("Exporteer je gegevens") en stuurt dagtotalen, slaap en activiteiten (GPS-spoor en hartslag uit de FIT-bestanden) naar de API, met bron `garmin`. Opnieuw sturen verandert niets. De export bevat persoonlijke gegevens: hou hem buiten de repo (staat in `~/claude-code/sports-hub-import/garmin/`).

```
uv run --with fitdecode web/scripts/import-garmin.py --zip "Garmin export.zip" --url https://sport.zegmaarmanu.be --token-file <token>
```

`scripts/import-googlefit.py` doet hetzelfde voor de Google Fit-export (Takeout, Nederlandse mapnamen), met bron `googlefit`: dagtotalen, gemeten nachten, en alleen activiteiten met een echt GPS-spoor (geen losse punten, geen autoritten). Per dag toont de site één bron: eerst de watch, dan Garmin, dan Google Fit.

```
python3 web/scripts/import-googlefit.py --zip "Google Fit export.zip" --url https://sport.zegmaarmanu.be --token-file <token>
```

`scripts/import-strava.py` doet het voor de Strava-export (bron `strava`): ritten, loopjes en wandelingen met hun spoor (`.fit.gz`, `.gpx`, `.tcx.gz`). Een naam die je in Strava zelf koos, gaat naar de activiteit; automatische namen ("Morning Ride") niet, dan geeft de site haar eigen Nederlandse naam.

Stappen en hartslag per minuut: `--only minutes` bij `import-garmin.py` (de monitoring-bestanden, september 2019 – 2026, ±1,6 miljoen minuten, 4 à 5 minuten werk) en bij `import-googlefit.py` (Google's samengevoegde stappen 2015–2023 en hartslag 2016–2019, ±0,5 miljoen minuten). Een gewone run laat ze weg. Heeft een dag minuten uit meer bronnen, dan toont de dagpagina die van één bron (watch, dan Garmin, dan Google Fit); het dagtotaal aan stappen en de rusthartslag komen uit de dagcijfers van het toestel als die er zijn.

Geen dubbels: de API slaat een geïmporteerde activiteit over als er al een is (uit eender welke bron, ook dezelfde export) die minstens 60% van de kortste overlapt en een gelijkaardige afstand heeft (±30%) of binnen 5 minuten start. Volgorde: Garmin, Google Fit, Strava (opnieuw Garmin sturen zet de Garmin-namen terug).

## Plekken op de kaart (cafés, koffie, eten)

Eigen kopie uit OpenStreetMap (België + Nederland), maandelijks ververst door `scripts/refresh-nodes.sh` (cron op de NAS) samen met de knooppunten. `GET /plannen/plekken?kinds=cafe,coffee,food&s=&w=&n=&e=` geeft de plekken in een kaartbeeld (hooguit ~250, anders uitgedund per rastervak) of "Zoom verder in". Zie [het voorstel](../docs/voorstel-cafes-tussenstops.md).

## Koppelen

Op de telefoon: inloggen op /koppel → "Koppel deze telefoon" → de link `gvsports://pair?server=…&token=…` opent de app, die de sleutel bewaart.
