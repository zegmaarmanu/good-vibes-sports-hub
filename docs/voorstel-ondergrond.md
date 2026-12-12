# Voorstel: ondergrond als percentage, en een schuif "hoeveel onverhard"

_2026-12-12, op vraag van Manu: bij het plannen zien hoeveel van de route verhard of onverhard is, en met een schuif
bijvoorbeeld naar 80 % offroad kunnen gaan, waarna de route zich aanpast._

## Wat er nu al kan (gebouwd)

- Routes over **gewone wegen** (Naar punt, Rondrit over gewone wegen, en knooppunten-rondritten die openrouteservice
  gebruiken) tonen nu in de balk het percentage onverhard: `30,2 km · ↑ 85 m · 16% onverhard`.
- **Hoe dat berekend wordt:** openrouteservice geeft per stuk de ondergrond uit OpenStreetMap. Bij een derde tot
  de helft van de wegen staat die niet in OpenStreetMap.
  - Weg, straat of fietspad zonder ondergrond telt als verhard.
  - Veldweg, pad of voetweg zonder ondergrond telt als onverhard.
  - Getest rond Denderleeuw: geen enkel stuk bleef onbekend.

## Wat we leerden

Proef: rondrit van 30 km vanaf Denderleeuw, richting zuid.

| Profiel (= onze keuze Ondergrond) | Onverhard |
|---|---|
| Verhard (racefiets) | 5 % |
| Gemengd (gewone fiets) | 16 % |
| Offroad (mountainbike) | 24 % |

- **openrouteservice kan niet op een percentage sturen.** Het kiest enkel een profiel. Zelfs "mountainbike" komt in
  Vlaanderen zelden boven 25–30 %.
- **Knooppuntenroutes kennen hun ondergrond nog niet.** Ze lopen over onze eigen kopie van het netwerk, en daarin
  staat geen ondergrond. Juist die routes gebruik je het meest (de planner opent op Rondrit over fietsknooppunten).

## Mogelijkheden voor de schuif

### A. Ondergrond in onze eigen knooppuntenkopie (aanbevolen)

- **Wat:** bij de maandelijkse import (`web/scripts/import-nodes.py`) per verbinding ook de meters verhard en
  onverhard bewaren, uit de OpenStreetMap-tags `surface` en `highway`.
- **Datamodel:** twee kolommen in `network_links`. Dat is een datamodelwijziging, dus **rood**: jouw akkoord nodig.
  Daarna één import, op de NAS zoals nu.
- **Resultaat:**
  - Elke knooppuntenroute toont haar percentage.
  - De rondrit kan **sturen**: met de schuif op 80 % onverhard tellen onverharde verbindingen "korter" bij het
    zoeken, verharde "langer".
  - De route volgt de schuif zo goed als het netwerk het toelaat. De balk toont wat het werkelijk werd, zodat je
    ziet als 80 % niet haalbaar is.
- **Kost:** geen externe dienst en geen extra kosten.

### B. Gewone wegen: kiezen uit kandidaten

- **Wat:** bij een schuifwaarde plant de planner 2–3 kandidaten (profiel racefiets, fiets of mountainbike, en een
  tweede variant) en toont die met het percentage dat het dichtst bij de schuif ligt.
- **Beperking:** haalt in Vlaanderen hoogstens 25–30 %.
- **Kost:** 2–3 keer zoveel oproepen naar openrouteservice. Het gratis plan heeft 2 000 routes per dag; voor jou
  alleen volstaat dat ruim.

### C. Eigen routeplanner (BRouter) voor gewone wegen

- **Wat:** BRouter (open source) laat eigen profielen toe, met een echte voorkeur voor onverhard ("gravel").
- **Hoe:** zelf hosten op Coolify of de NAS, met de kaartdata van de Benelux (enkele honderden MB).
- **Kost en risico:** een nieuwe dienst om te onderhouden, dus **rood**. Pas zinvol als B te weinig blijkt.

## Hoe het eruit zou zien

- De drie knoppen Verhard / Gemengd / Offroad worden één schuif **Onverhard: 0–100 %**. De schuif staat in Opties,
  of vooraan als je hem vaak gebruikt.
- In de balk komt het percentage dat de route echt haalt.
- Op de kaart krijgen de onverharde stukken een gestippelde lijn, zodat je ziet waar ze liggen.

## Aanbeveling

**A**, daarna B voor gewone wegen. C alleen als blijkt dat je vaak op gewone wegen offroad wil rijden.
