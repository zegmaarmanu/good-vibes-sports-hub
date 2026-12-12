# Voorstel: cafés als tussenstop in de routeplanner

_Opgesteld 2026-12-12. Enkel onderzoek, er is nog niets gebouwd. Keuzes voor Manu staan onderaan._

> **Besluit (Manu, 2026-12-12):** de aanbeveling volgen. Eigen kopie uit OpenStreetMap (1A), drie lagen Cafés, Koffie en Eten, in de knooppuntenmodus via het dichtste knooppunt met een uitstapje, en de watch-aankondiging als laatste stap. Daarmee is ook de nieuwe tabel `pois` en later de kolom `routes.stops` goedgekeurd. De migratie op productie wordt nog getoond vóór ze draait. Cockpit: CC-Q-203, CC-DEC-239, CC-TASK-363.

**Wat we willen:** in de planner op sport.zegmaarmanu.be plekken op de kaart zien, per categorie aan of uit te zetten (eerst **Cafés** en **Eten**, later eventueel meer), er één of meer aantikken als tussenstop, en de route laten berekenen via die plekken, in elke modus. Overal waar hieronder "café" staat, geldt hetzelfde voor een eetplek.

**Kort advies:** een eigen kopie van cafés en eetplekken uit OpenStreetMap, als lagen die je apart aan- en uitzet op de kaart, gemaakt uit dezelfde Geofabrik-bestanden en in dezelfde maandelijkse cron als de knooppunten. Geen nieuwe externe dienst, geen kosten, wel één nieuwe tabel (datamodel, dus rood). Bouwen in vier stappen; de watch-aankondiging pas als laatste.

---

## 1. Bron van de punten

### Welke OpenStreetMap-tags

In België volgt OpenStreetMap een eigen afspraak: een Belgisch **café** (bruin café, kroeg, staminee) heet `amenity=pub`. `amenity=cafe` is een koffiebar, tearoom of lunchzaak. Voor ons zijn dat dus twee verschillende dingen.

| Tag | Wat het in BE/NL meestal is | Tonen als |
|---|---|---|
| `amenity=pub` | café, kroeg, herberg, estaminet, bruin café | **Café** (standaard aan) |
| `amenity=bar` | cocktail-/nachtbar, soms ook gewone cafés | **Café** (standaard aan) |
| `amenity=biergarten` | biertuin, terras bij een brouwerij | **Café** (standaard aan) |
| `amenity=cafe` | koffiebar, tearoom, fietscafé, lunch | **Koffie** |

### Categorieën (lagen op de kaart)

Elke categorie is een groepje tags. De kaart toont alleen de categorieën die aan staan. Nieuwe categorieën toevoegen is daarna enkel een regel in het importscript en een knop erbij; het datamodel blijft hetzelfde (een kolom `kind`).

| Categorie | Tags | Standaard |
|---|---|---|
| **Cafés** | `amenity=pub`, `bar`, `biergarten` | aan in v1 |
| **Koffie** | `amenity=cafe` | in v1, uit |
| **Eten** | `amenity=restaurant`, `fast_food`, `ice_cream` | in v1, uit |
| _Later, nuttig onderweg_ | `shop=bakery` (bakker), `amenity=drinking_water` (drinkwater), `amenity=toilets`, `amenity=bicycle_repair_station` en `shop=bicycle` (fietsherstel), picknickplaatsen | nog niet |

Een plek zit in één categorie. Is iets zowel café als eetplek (`amenity=pub` met `food=yes`), dan blijft het een café, met "eten" erbij in de info.

### Hoeveel er zijn (geteld op 2026-12-12 in de Geofabrik-bestanden op de NAS)

| | België | Nederland |
|---|---|---|
| `pub` | 5.604 | 3.128 |
| `bar` | 1.635 | 1.401 |
| `biergarten` | 49 | 42 |
| **Cafés samen** | **7.288** | **4.571** |
| `cafe` (**Koffie**) | 3.951 | 6.245 |
| `restaurant` | 13.587 | niet geteld |
| `fast_food` (frituur, snack) | 6.946 | niet geteld |
| `ice_cream` | 654 | niet geteld |
| **Eten samen** | **21.187** | ongeveer even veel |
| _ter info:_ bakker · drinkwater · toilet · fietsherstel (station + winkel) · picknick | 3.367 · 1.104 · 2.430 · 1.939 · 12.421 | niet geteld |

Opvallend:
- In **Nederland** staat een gewoon café vaker als `amenity=cafe` dan als `pub` (6.245 tegen 3.128). Daar mengt "Koffie" dus koffiebars en bruine cafés. Het onderscheid Café/Koffie werkt goed in België, minder in Nederland.
- **Openingsuren** zijn er maar bij ~15 % van de Belgische cafés en ~30 % van de koffiezaken. We kunnen "nu open" dus niet betrouwbaar tonen.
- Er bestaat een tag voor **fietscafés**: `pub=cycling` of `theme=cycling` (een tiental in België), en "fietscafé"/"wielercafé" in de naam (~25). Klein, maar leuk om als sterretje te tonen.
- ~2.500 Belgische cafés zijn als gebouw getekend in plaats van als punt; het importscript neemt dan het midden van het gebouw.

### Volkscafés herkennen

Er is geen tag voor een volkscafé. Wat wel kan, als benadering:

- **Naam.** Woorden als _herberg, estaminet, staminee, taverne, volkscafé, bruin café, kroeg_ in de naam.
- **Geen keten en geen restaurant.** Geen `brand=*` (ketens zoals Starbucks of Café Costa vallen weg) en geen `cuisine=*` of `food=yes`. Een `amenity=pub` zonder keuken en zonder merk is in Vlaanderen bijna altijd een gewoon dorpscafé.
- **Zelf aanduiden.** Een café dat Manu goed vindt een ster geven (eigen lijstje). Dat is het enige dat echt "volkscafé" betekent, maar het vraagt een kleine eigen tabel.

Voorstel: geen aparte categorie volkscafé in v1. De knop **Café** toont `pub`/`bar`/`biergarten` zonder merk; volkscafés vallen daar vanzelf in. Het sterretje is een latere uitbreiding.

### Ophalen: eigen kopie of live Overpass

| | **A. Eigen kopie** (aanbevolen) | **B. Live via Overpass** | C. Overture Maps places |
|---|---|---|---|
| Hoe | Nieuw script `web/scripts/import-pois.py` (pyosmium, zelfde aanpak als `import-nodes.py`), draait mee in `refresh-nodes.sh` op de NAS en stuurt de punten naar een nieuwe tabel `pois` | Server vraagt per kaartvak aan overpass-api.de, met cache zoals de knooppunten vroeger | Open bedrijvenlijst (Meta, Microsoft…), meer cafés dan OSM |
| Snelheid | Altijd snel, eigen PostgreSQL | Traag, vaak time-outs ("overbelast" bleek eerder) | Snel na import |
| Extra download | Geen: de `.osm.pbf`-bestanden staan al op de NAS | Geen | Enkele GB Parquet, apart proces |
| Externe dienst | Geen nieuwe | Ja, nieuwe afhankelijkheid (gratis, fair use) | Nee, maar nieuw bronformaat |
| Verversing | Maandelijks, samen met de knooppunten | Altijd actueel | Maandelijks, apart |
| Opslag | Zie grootte hieronder, enkele MB | Geen | Groter |
| Licentie | ODbL, zoals de knooppunten: "© OpenStreetMap-bijdragers" staat al op de kaart | ODbL | CDLA/ODbL gemengd |

**Grootte van de eigen kopie:** Cafés + Koffie samen ~22.000 plekken voor BE+NL; met Eten erbij ~60.000 à 70.000. Per plek een id, categorie, naam, lat/lon en openingsuren: ~150 bytes met index, dus **10 à 15 MB** in PostgreSQL, ook met alle categorieën. Het importscript leest de `.osm.pbf`-bestanden die de cron al downloadt, één extra leesbeurt van ~10 minuten per maand.

**Licentie:** de kaart vermeldt OpenStreetMap al. Een eigen kopie voor eigen gebruik is toegestaan; de deelplicht van de ODbL geldt pas als we de database zelf publiek verspreiden. Dat doen we niet.

---

## 2. Tonen op de kaart (`web/public/plan.js`)

- **Eén knop op de kaart**, naast het zoekveld: een lagen-icoon. Een tik opent een klein lijstje met schakelaars per categorie: **Cafés · Koffie · Eten** (later meer). Staat er minstens één aan, dan is de knop gevuld. De keuze wordt onthouden in de browser. Zo blijft de planner op één scherm: er komt geen extra paneel bij, en een nieuwe categorie is gewoon een regel extra in dat lijstje.
- **Elke categorie een eigen vorm of letter**, want kleur alleen mag geen betekenis dragen (`DESIGN.md`): bv. een vierkantje met een kopje voor café, een bord voor eten, een boon voor koffie. Knooppunten blijven ronde stippen.
- **Vanaf zoom 14.** Daaronder zijn het er te veel (een stadscentrum heeft er honderden). Is de knop aan en zoom je verder uit, dan staat er "Zoom in voor cafés", zoals bij de knooppunten.
- **Geen clustering-bibliotheek nodig.** De server geeft per kaartbeeld hooguit ~250 cafés terug. Zijn het er meer, dan kiest hij er één per vakje van ~150 m (een eenvoudige uitdunning op de server). Getekend als kleine vierkante markers op dezelfde canvaslaag als de knooppunten, zodat het ook op een trage telefoon vlot blijft. `Leaflet.markercluster` kan ook (gratis, MIT), maar is een extra bibliotheek voor iets dat de uitdunning al oplost.
- **Kleuren volgens het nieuwe ontwerp:** een café is een klein wit vierkant met zwarte rand (ronde knooppunten blijven rond, zo zie je het verschil zonder kleur). Een gekozen café wordt **lila**, net als andere gekozen punten. **Limoen** blijft voor de volgende stap (de knop Plan).
- **Aantikken:** een tik op een café opent onderaan een balk van één regel: naam, soort, openingsuren als die bekend zijn, en één grote knop **Tussenstop** (56 px). Tik je hem aan, dan wordt het café lila en plant de route opnieuw. Nog eens tikken op een gekozen café: **Weg**.
- **In de planner-balk:** de regel met de keuze toont de stops kort, bv. "Via ☕ De Zwaan, ☕ 't Hoekske". Hooguit 3 cafés per route; dat volstaat en houdt de regel kort.
- **Extra, goedkoop en handig:** na het plannen ook de cafés **langs de route** (binnen 150 m) tonen, ook als je er geen koos. Dat is dezelfde zoekopdracht langs de lijn.

---

## 3. Meenemen in de route

Een café is altijd een punt dat de route **moet** aandoen. Per modus:

### Naar punt
Het café wordt een tussenpunt voor openrouteservice. **Volgorde:** het café komt op de plek in de lijst waar het de kleinste omweg geeft (niet zomaar achteraan), en het eindpunt blijft het eindpunt. Weinig werk: `planRoute` kan al tot 50 punten.

### Rondrit over gewone wegen (`planDirectedLoop`)
De `round_trip` van openrouteservice kan geen tussenpunten aan, maar `planDirectedLoop` werkt al met zelfgekozen punten op een cirkel. Met cafés:
1. Volgorde van de cafés: rond het vertrekpunt, op hoek gesorteerd (met de klok mee), zodat de lus geen achtjes maakt.
2. Eerst de kortste lus vertrek → cafés → vertrek berekenen.
   - Is die al **langer** dan gevraagd: toon die lus met "Minstens 34 km met deze cafés".
   - Is ze **korter**: vul aan met 1 à 2 extra punten aan de kant waar de lus het minst uitsteekt (of in de gekozen richting als het kompas is ingesteld), en schaal die zoals nu tot de lengte binnen ±15 % zit.
3. De richting (kompas) telt alleen nog voor die aanvulpunten; de cafés liggen vast.

### Knooppunten: rondrit (`planNetworkLoop`) en gekozen knooppunten (`planOnNetwork`)
Een café ligt bijna nooit op een knooppunt. Twee mogelijkheden:

- **a. Via het dichtste knooppunt, met een uitstapje (aanbevolen).** Het knooppunt het dichtst bij het café wordt een verplichte keuze in de lus. Vandaar een kort stuk over gewone wegen naar het café en terug (de bestaande `connector`). Op de watch blijft het knooppuntennummer kloppen; het uitstapje is een zijsprong. Ligt het café verder dan ~1 km van het netwerk, dan zegt de planner dat en stelt hij voor om over gewone wegen te gaan.
- **b. Het café als gewoon tussenpunt.** Het netwerk wordt verlaten naar het café en verderop terug opgepikt. Korter, maar de route volgt dan stukken buiten de bordjes, wat de knooppuntenmodus net wil vermijden.

Voor `planOnNetwork` (zelf gekozen knooppunten) wordt het café op dezelfde manier ingevoegd na het knooppunt waar het het dichtst bij ligt. Vandaag valt die functie terug op gewone wegen als een stop meer dan 300 m van het netwerk ligt; voor cafés komt er een uitzondering.

### Lengte
Het getal op de schuif blijft de **totale** lengte, cafés en uitstapjes inbegrepen. Kan het niet (de cafés liggen te ver), dan toont de planner de kortst mogelijke lengte in plaats van een fout.

### Wat extra aanroepen kosten
Een rondrit met cafés vraagt 1 tot 3 extra routeberekeningen aan openrouteservice (aanvullen, uitstapjes). Het gratis plan geeft 2000 per dag en 40 per minuut; voor één gebruiker ruim genoeg.

---

## 4. Op de watch

Ja, een tussenstop aankondigen is nuttig ("waar was dat café nu?"), maar het is de laatste stap:

- Een bewaarde route moet weten **welke** cafés gekozen zijn. Dat kan niet uit de lijn worden afgeleid (anders zou elk café onderweg meetellen), dus komt er bij de route een lijstje stops bij: naam, lat, lon, afstand langs de route. Dat is een nieuwe kolom `routes.stops` (datamodel, rood).
- De Android-app gebruikt hetzelfde mechanisme als `NodeTracker` voor knooppunten: de volgende stop met afstand langs de route.
- Watch: op ~500 m één trilling met een limoen balk "CAFÉ 500 m" en de naam (afgekapt op ~16 tekens), en "ARRIVED" bij het café. Een eigen vak **Volgende stop** bij Watch-schermen.
- Vraagt nieuwe `messageKeys`, dus een nieuwe watch-app én APK.

---

## 5. Kosten en risico's

| | Eigen kopie (A) | Overpass live (B) |
|---|---|---|
| Nieuwe externe dienst | Nee | **Ja** (rood) |
| Kosten | Geen | Geen, maar geen garantie op beschikbaarheid |
| Datamodel | **Nieuwe tabel `pois`** (rood); later kolom `routes.stops` (rood) | Enkel `routes.stops` als de watch het moet weten |
| Opslag | Enkele MB in PostgreSQL; geen extra bestanden op de NAS | Geen |
| Werk op de NAS | Cron duurt een paar minuten langer | Geen |

Risico's die voor beide gelden:
- **Gesloten cafés** blijven in OpenStreetMap staan tot iemand ze weghaalt; openingsuren zijn vaak onbekend. In de balk staat "volgens OpenStreetMap", en wat Manu tegenkomt kan hij zelf op openstreetmap.org verbeteren.
- **Volkscafé** blijft een benadering (zie hoger).
- **Lussen met cafés** kunnen langer uitvallen dan gevraagd; de planner moet dat eerlijk tonen.

---

## Aanbeveling en stappen

**Optie A (eigen kopie)**, in vier stappen die elk apart te testen zijn:

1. **Plekken op de kaart:** `import-pois.py`, tabel `pois` (met kolom `kind` per categorie), endpoint `/plannen/plekken?kinds=cafe,food&bbox`, lagenknop op de kaart met Cafés, Koffie en Eten, tikken = info. _Rood: nieuwe tabel._
2. **Tussenstop in Naar punt en Rondrit (gewone wegen)**, plus "cafés langs de route".
3. **Tussenstop in de knooppuntmodi** (dichtste knooppunt + uitstapje).
4. **Op de watch:** `routes.stops`, Android `NodeTracker`-variant, watch-vak en melding. _Rood: nieuwe kolom._

Stap 2 en 3 raken `plan.js`, `planner.js` en `netplan.js`, waar nu aan het nieuwe ontwerp wordt gewerkt: pas beginnen als dat werk geland is.

## Te kiezen door Manu

1. **Bron:** A. eigen kopie (aanbevolen) · B. live Overpass · C. eerst niets, idee parkeren.
2. **Welke categorieën in v1:** Cafés, Koffie en Eten als aparte lagen (aanbevolen) · enkel Cafés en Eten (koffiebars bij Cafés) · ook al bakker, drinkwater, toilet en fietsherstel.
3. **Knooppunten:** a. via het dichtste knooppunt met uitstapje (aanbevolen) · b. café als gewoon tussenpunt.
4. **Watch-aankondiging:** ja, als stap 4 (aanbevolen) · nee, enkel op de kaart.
