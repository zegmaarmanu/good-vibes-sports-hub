# Ontwerprichtlijnen — Good Vibes Sports HUB

_Opgesteld 2026-12-11; 2026-12-12 neo-brutaal; wat gekozen is eerst lila, dezelfde dag wit (op vraag van Manu). Geldt voor de watch, de Android-app en sport.zegmaarmanu.be._

Doel: **minimalistisch, hoog contrast, heel bruikbaar en makkelijk in gebruik**, ook tijdens het fietsen, in volle zon en met handschoenen.

## Principes

1. **Eén ding per scherm.** Elk scherm heeft één hoofdactie of één hoofdgegeven. Geen menu's in menu's.
2. **Cijfers eerst.** Waarden zijn groot en vet; labels zijn klein of weg als de eenheid al zegt wat het is (`24.3 km/h`, `142 bpm`).
3. **Contrast boven kleur.** Wit op zwart; **licht** keert dat om (zwart op wit). De Android-app volgt standaard het toestel (sinds 2027-01-02, v2.13.0-beta.19), de site start donker, te kiezen in de instellingen van app en site (Donker / Licht / Zoals het toestel) en met ◐ in het webmenu. Kleur draagt nooit alleen betekenis.
4. **Zwart en wit, plus kleuren met één betekenis.** Limoen `#AAFF00` is **de volgende stap** (één gevulde knop per scherm), de route en het kerngegeven. Wit (in het lichte thema zwart) is **wat gekozen of aan staat** (modus, optie, tab, ⇄, richting): een vol vlak dat ingedrukt blijft, zodat een keuze nooit op een volgende stap lijkt. Fouten en gevaar krijgen hun eigen rood (web en app; op de watch blijft het route-alarm een limoen balk plus trillen, en rood toont wat niet werkt: hartslag, GPS of uploadserver). Grijs enkel voor hulptekst.
5. **Groot aantikken.** Tikvlakken minstens 56 px hoog in app en web; knoppen over de volle breedte op de telefoon.
6. **Neo-brutaal (web en app, 2026-12-12, zoals Nudgo D-106).** Wat je kan aantikken staat recht: 2 px inktlijn, harde schaduw zonder vervaging (4 px knoppen en kaarten, 3 px keuzes), hoek 6 px. Indrukken = de schaduw verdwijnt en de knop zakt mee. **Gekozen** = blijft ingedrukt en wit. Tekstlinks en icoontjes in het menu blijven plat. Geen verlopen of decoratie; dunne lijnen (1 px) om lijsten te scheiden.
8. **Eén scherm, niet scrollen (2026-12-16).** Elke pagina toont het belangrijkste meteen, zonder te scrollen, op telefoon en desktop. Meer zie je met een tik: **tabs** die één vlak tegelijk tonen (grafieken, zones, knooppunten, tussenstops, periodes, instellingen), geen lange stapel. Tabs zien eruit als de ritfilter; de gekozen tab blijft ingedrukt (`on`) en wordt onthouden tijdens het bezoek. Een link naar iets in een tab (`#thuis`) opent die tab. Enkel lange lijsten (ritten, routes) scrollen. Op brede schermen (≥ 960 px) is de pagina tot 1280 px breed: rit- en routepagina met de kaart links over de volle hoogte en de gegevens rechts; het overzicht in twee kolommen; instellingen als vier vakken naast elkaar zonder tabs.
7. **Gewone taal.** Korte woorden, geen jargon. Nederlands in app en web; op de watch korte Engelse of neutrale labels waar ruimte schaars is.

## Kleuren

| Token | Waarde | Gebruik |
|---|---|---|
| `ink` | `#FFFFFF` | tekst, cijfers, iconen |
| `paper` | `#000000` | achtergrond |
| `muted` | `#A8A8A8` | labels, hulptekst |
| `line` | `#333333` | scheidingslijnen |
| `accent` | `#AAFF00` | vlakken: de volgende stap, kerngegeven, route (tekst erop zwart) |
| `on` | `#FFFFFF` donker / `#000000` licht | vlak achter wat gekozen of aan staat, altijd ingedrukt (tekst erop in `paper`) |
| `alarm` | `#FF7B7B` donker / `#C0262D` licht | fouten en gevaar (verwijderen) |
| `accent-ink` | `#AAFF00` donker / `#000000` licht | accent als tekst of lijn (limoen op wit is onleesbaar) |

Licht: `ink` `#000`, `paper` `#FFF`, `muted` `#555`, `line` `#D4D4D4`; het accent blijft een limoen **vlak** met zwarte tekst.

Watch (64 kleuren): `GColorBlack` (achtergrond), `GColorWhite` (cijfers), `GColorSpringBud` (limoen accent), `GColorLightGray` (labels, knophints), `GColorDarkGray` (uitgeschakeld), `GColorRed` / in licht `GColorDarkCandyAppleRed` (wat niet werkt).

**Eigen look (2026-12-27):** het accent is instelbaar op de site (Instellingen › Weergave) en geldt voor site, app en watch samen. Standaard blijft de Good Vibes-limoen `#AAFF00`. Keuze uit tien geteste accenten (Lime, Groen, Mint, Cyaan, Blauw, Lila, Roze, Rood, Oranje, Geel) of een eigen kleur uit de 64 kleuren van de watch (elk kanaal 00, 55, AA of FF), zodat alle drie exact dezelfde kleur tonen. Alleen kleuren met contrast ≥ 4,5 tegen zwart (zwarte tekst erop, lijn op zwart) zijn kiesbaar; de rest staat grijs. Opgeslagen in de bestaande tabel `settings` (sleutel `look`); de app haalt het op met elke ping en stuurt de watch THEME (r, g, b, cijferletter). Zwart, wit en de grijzen veranderen niet; het rode alarm ook niet, ook niet als het accent rood is.

## Typografie

- **Web en app:** systeemlettertype (`system-ui`), tenzij er op de site een Google Font gekozen is (Instellingen › Weergave, 2026-12-27). De site haalt het font één keer bij Google en serveert het zelf (`/font/…`), zodat browsers en telefoon niet met Google praten. De app laadt de TrueType-bestanden (400 en 700) van de site en zet ze op alle tekst in zijn eigen schermen. De watch kan geen fonts laden: zijn cijfers komen in het dichtstbijzijnde ingebouwde font (Roboto, Roboto Slab, Roboto Mono of Oswald, volgens de categorie bij Google; smalle letters zoals Bebas Neue naar Oswald). Labels op de watch blijven Gothic. Cijfers met `font-variant-numeric: tabular-nums`, zodat ze niet verspringen.
- **Schaal:** 14 (label) · 16 (tekst) · 20 (titel) · 32 (waarde) · 56 (hoofdwaarde).
- **Watch:** `BITHAM_42_BOLD` voor de hoofdwaarde, `BITHAM_30_BLACK` voor andere waarden, `GOTHIC_18_BOLD` voor labels. Nooit kleiner dan 18 voor iets dat je onderweg moet lezen.

## Watch (Pebble Time 2, 200×228)

- **Ritschermen zijn instelbaar** in de app (Instellingen › Watch-schermen): tot 5 schermen, elk met een indeling (1 groot vak, 2 of 3 of 4 rijen, 4 vakken, groot + 2) en per vak een waarde: snelheid, gem. snelheid, tempo, afstand, tijd, klok, hartslag, tot het einde, volgende afslag, kompas of routekaart. Standaard: 4 vakken (snelheid, afstand, tijd, hartslag), 3 rijen (gem. snelheid, klok, tempo) en een routescherm (kaart, afslag, tot het einde). Is er maar één scherm, dan zegt de watch dat bij DOWN.
- **Sinds 2026-12-20:** tot 10 schermen; indeling "Groot midden, vier rond" (vak 1 groot in het midden 200 × 102, twee kleine vakken erboven en twee eronder, elk 100 × 52; in kleine vakken staat het label boven het getal); veld 18 "Afstand tot knooppunt" (label TO 42, het getal als gewoon getalvak). **Kaartzoom:** lang SELECT op een scherm met de routekaart wisselt 125 m, 250 m, 500 m, 1 km (afstand tot de bovenrand), de stap staat linksonder op de kaart en blijft bewaard; op een scherm zonder kaart doet lang SELECT hetzelfde als kort (pauze). De telefoon stuurt de route van 200 m achter tot 1500 m voor je (max. 60 punten). Instellingen gaan als versie 1 (4 vakken) naar de watch zolang dat volstaat, anders versie 2 (5 vakken).
- **Gezondheid (2026-12-16):** de watch stuurt bij elke start van de app wat hij van Pebble Health nog bewaart en de telefoon nog niet heeft: per minuut stappen, hartslag, beweging en licht (de watch bewaart dat ongeveer een week), dagtotalen van de laatste 30 dagen en de slaap, wandelingen en loopjes die hij zelf herkende. De telefoon bewaart het tot de site het heeft. Elke nacht rond 3:30 opent de telefoon de app op de watch even om alles op te halen (uit te zetten bij Instellingen › Gezondheid); na drie dagen zonder ophalen komt er een melding. Op de site: tab **Gezondheid** (Vandaag of een dag met ‹ ›, 30 dagen, Jaar) en een regel "Vandaag" bovenaan het Overzicht. Alles blijft bewaard; `source` per rij laat later ook andere bronnen toe.
- **Lopen (2026-12-16):** vakken **Tempo laatste km** (LAST KM: de tijd van de laatste volle km, rustiger dan het tempo van het moment), **Gem. tempo** (AVG /km), **Hartslagzone** (ZONE 1–5 met de hartslag ernaast; zones zoals op de site: 50–60 % van je max. hartslag = 1 … 90 %+ = 5; de app haalt de max. hartslag van de site) en **Tempocoach** (AHEAD of BEHIND: seconden voor of achter op je doeltempo, dat je kiest bij Watch-schermen). Bij elke volle km (mijl) trilt de watch twee keer kort en toont hij 5 s een limoen balk "KM 5 · 6:06"; uit te zetten bij Watch-schermen.
- Decimalen: het cijfer na de komma in **hetzelfde lettertype**, twee maten kleiner, op dezelfde basislijn, achter een eigen vierkante punt (de punt van de cijferfonts is onzichtbaar).
- De watch onthoudt het laatst getoonde scherm. Open je de app opnieuw tijdens een rit (ook via een snelknop), dan kom je meteen op dat scherm.
- In een vak: label + eenheid klein linksboven, het getal zo groot als past, altijd in **Roboto Bold** (49 tot 20 px; ook de tijd, de klok en de knooppuntnummers). Rijen: label links, getal rechts. Dunne lijnen tussen de vakken.
- Alle schermen zijn er altijd. Zonder route tonen route-vakken (kaart, afslag, tot het einde) een doorgestreept route-icoontje. Van de route af: de watch springt naar een scherm met kaart of afslag.
- Statusregel onderaan: niets als alles werkt; een rood icoontje enkel voor wat niet werkt (hartje = geen hartslag, speld = geen GPS, pijl omhoog = uploadserver), of een limoen balk bij pauze en "nog eens UP om te stoppen"; rechts bolletjes voor het aantal schermen.
- Donker of licht, ook in te stellen bij Watch-schermen.
- **Schermsets (2026-12-27):** benoemde sets schermen ("Fietsen", "Lopen training"), elk met een sport (of alle sporten), tot 8. Bij de start kiest de telefoon de eerste set van die sport. Wisselen tijdens een activiteit: in de app (Live, knop "Schermset") of op de watch (hoofdscherm, onderste knop: menu SCREENS met eventueel "Other route" bovenaan; de set in gebruik heeft "In use"). Donker of licht geldt voor alle sets. Eerste keer: drie sets Fietsen, Lopen, Wandelen, elk een kopie van de schermen die er waren.
- **Live op de gsm (2026-12-27):** tijdens een activiteit een lime balk bovenaan de app ("Opname loopt · live bekijken") en de melding openen het live scherm: dezelfde schermen als de watch met dezelfde cijfers, groot, in de kleuren van de watch. Vegen of ‹ › voor een ander scherm, tik een vak om het veld te kiezen (de watch past meteen mee aan). Ook via Instellingen › Live scherm, dan zonder cijfers als voorbeeld.
- **Kaart tijdens de opname (2026-12-31):** het live scherm heeft bovenaan Kaart | Waarden (de keuze blijft bewaard, eerst Kaart). Kaart zonder scrollen: route in de accentkleur, gereden stuk wit, positie als pijl in een zwarte schijf met witte rand (stip bij stilstand), noorden boven. Knoppen rechtsonder: + , −, Hele route en, na verslepen, Volg mij. Eronder één regel ("Op de route: 12,40 km van 35,20 km"; accentvlak bij "Naast de route" of geen GPS) en drie cijfers.
- **Knoppen hebben overal dezelfde rol:**
  - SELECT: hoofdactie (start, pauze, verder).
  - UP: stoppen (2× drukken).
  - DOWN: volgend scherm.
  - BACK kort: naar het hoofdscherm, opname loopt door (nog eens BACK: naar de wijzerplaat). BACK lang: annuleren.
  - DOWN lang: licht of donker, op elk scherm.
- **Sportkeuze:** onderaan "Open companion app" zolang de telefoon niet antwoordt, daarna enkel de rode icoontjes voor wat niet werkt.
- **Hoofdscherm tijdens een rit:** bovenaan een vlak in de kleur van wat aan staat (wit, in licht zwart) met ACTIVE of PAUSED en de sport, de tijd groot, de afstand en de route; onderaan dezelfde rode icoontjes als er iets niet werkt. SELECT opent de rit weer, UP 2× stopt (eerst de limoen vraag "Press UP again to stop"), DOWN ("OTHER ROUTE") opent de routelijst (kop "SWITCH ROUTE") om een andere route te volgen: de opname loopt gewoon door, alleen de navigatie wisselt. Zonder routes op de telefoon wisselt DOWN licht en donker; lang DOWN doet dat altijd. Een wissel op de watch geldt meteen op alle schermen en gaat naar de telefoon, zodat die hem niet terugzet.
- Alarm (van de route af): limoen balk bovenaan met zwarte tekst + trillen, één keer per afwijking.
- **Navigatiescherm:** kaartje met de route als dikke limoen lijn, jij als wit driehoekje (of een stip als de richting onbekend is). De kijkrichting staat boven (kompas, anders GPS-koers); rechtsboven een klein kompas met een limoen naald naar het noorden. Bovenkant kaart = 250 m vooruit. Daaronder de afstand tot de volgende afslag, groot.

## Android-app

- Dezelfde schermen als de site: onderaan tabs **Overzicht · Activiteiten · Routes · ⚙**. De drie eerste tonen sport.zegmaarmanu.be in de app (zonder webmenu), zodat app en web altijd gelijk zijn. Op een routepagina staat in de app een knop **Volg op de watch**.
- ⚙ Instellingen (native, één scherm): statuslijst (watch, locatie, batterij, online, route) met ✓ of een actie, Weergave (drie knoppen naast elkaar) en "Op deze telefoon" (Activiteiten · Routes naast elkaar): ritten en routes die ook zonder internet werken.
- Geen internet: een melding met knoppen naar de ritten en routes op de telefoon.
- Lijsten: één regel per item met datum, sport en de twee belangrijkste cijfers. Tik = openen, lang drukken = verwijderen (met bevestiging).

- **Route plannen** gebeurt op de site (Routes › Route plannen), ook in de app: naar een punt (via extra punten), een **rondrit** van X km (over fietsknooppunten, wandelknooppunten of gewone wegen; vanaf je locatie, een getikt punt of een getikt knooppunt) of via zelf gekozen knooppunten (fiets of wandel), per soort route (fiets, racefiets, MTB, e-bike, wandelen, trektocht). Daarna **Start op de watch**: de app haalt de route op, zet ze klaar en opent de app op de watch.

## Web (sport.zegmaarmanu.be)

- Maximaal 960 px breed, één kolom op de telefoon.
- Bovenaan een eenvoudige navigatie: **Overzicht · Activiteiten · Routes**.
- **Route plannen** is de vaste limoen knop in de kop, op elke pagina (behalve in de planner zelf); in de app, zonder webkop, blijft hij onderaan onder de duim.
- **GPX importeren** is één vak: sleep bestanden erop (of ergens op de pagina) of klik/tik om te kiezen, en de import start meteen. Bij activiteiten leest de pagina eerst de sport uit het bestand (`<type>`); alleen als die ontbreekt, verschijnen drie knoppen Fietsen · Lopen · Wandelen. Activiteiten en Routes op desktop: links titel, filter en importvak, rechts de lijst.
- Op de routekaart staan de tussenstops als witte vierkantjes met hun nummer (zelfde nummer als in de lijst, naam bij aanwijzen).
- Activiteitpagina: titel, kaart, de kerncijfers in drie kolommen, dan tabs **Hoogte · Snelheid · Hartslag · Zones** (één grafiek tegelijk) en een rij kleine knoppen (GPX, verwijderen). Routepagina idem met tabs **Knooppunten · Tussenstops · Hoogte** en knoppen Omdraaien · Aanpassen · strip/pdf · GPX · Verwijderen.
- Overzicht: tabs **Deze week · Deze maand · Dit jaar**, de laatste ritten (3 op de telefoon, 6 op desktop) en de weekgrafiek. Routelijst: één regel per route; GPX en strip staan op de routepagina.
- Grafieken: één lijnkleur (`ink`), het accent enkel voor de geselecteerde waarde; hartslagzones als grijstinten met een label.
- Kaarten: OpenStreetMap in zwart-wit (omgekeerd), route in `accent` met 5 px dikte op een zwarte rand.

## Doel zonder route (kompas)

- In de planner: modus "Doel". Tik op de kaart of zoek een adres (OpenStreetMap Nominatim, via de server, max. 1 per seconde, 24 u bewaard).
- Bewaard als route met één punt. Op de telefoon volgt `TargetNavigator` het doel: richting en afstand in vogelvlucht, `turnDir = 2` zegt de watch dat het een doel is.
- Watch: het kompasvak toont een lime pijl naar het doel en de afstand erboven; zonder kompas noord-boven ("N UP"). Vakken heten TARGET / TO TARGET, bij aankomst ARRIVED.
- Adres zoeken werkt in alle modi: in "Naar punt" voegt het een punt toe, in "Rondrit" zet het het vertrekpunt.

## UX-nazicht (december 2026)

- Planner: vier modus-tegels (2 × 2 op de gsm) met een korte uitleg; daaronder zoeken, de kaart, en pas dan de opties.
- Alles wat je aantikt is minstens 44 px hoog (terug-links, filters, "Wissen", uitklapvakken, kaartzoom).
- Uitklapvakken krijgen een eigen pijltje dat draait; geen beweging bij "minder beweging".
- Android: tandwiel als vectoricoon met de naam "Instellingen" voor schermlezers; tikfeedback (ripple) op alle knoppen en rijen; actieve tab gemeld als geselecteerd; scherm verwijderen vraagt bevestiging; namen in het schermvoorbeeld krimpen tot ze passen; met een schermlezer vraagt het voorbeeld welk vak je wilt wijzigen.

## Routes kiezen op de watch

- Sportscherm: UP/DOWN kiest de sport, onder de sport staat in grijs de route die de rit volgt.
- SELECT opent de lijst "ROUTES" als de telefoon bewaarde routes heeft: eerst "No route", dan de routes (naam; km met het aantal knooppunten, "loop", of "Target - compass"; tijdens een rit "now" bij de route die je volgt). De laatst gekozen route staat geselecteerd; geselecteerde rij limoen met zwarte tekst. "No route" start meteen; SELECT op een route opent eerst haar fiche, lang SELECT start meteen.
- **Fiche van een route:** bovenaan een vlak met het soort (JUNCTIONS, JUNCTION LOOP, ROUTE, LOOP, TARGET) en "2/4"; de naam groot (twee regels); de afstand in het cijferlettertype; hoogtemeters en stops in grijs; de knooppunten in volgorde als limoen bordjes (twee rijen van vijf, het laatste "+n" als er meer zijn). Naast de SELECT-knop een limoen knop START (tijdens een rit FOLLOW; bij de route die je al volgt een omlijnde NOW die je gewoon terugbrengt naar de rit). UP en DOWN bladeren door de andere routes zonder terug naar de lijst; BACK gaat terug naar de lijst, en nog eens BACK naar het hoofdscherm. Zo kies je tijdens een rit een andere route zonder de opname te stoppen.
- **Kaartje op de fiche (2026-12-27):** een route zonder knooppunten toont onderaan haar vorm, noorden boven: een lime lijn (in licht met zwarte rand), een gevulde stip bij de start en een ring bij het einde (geen ring bij een rondrit). De telefoon stuurt de vorm mee als negende veld in ROUTES: tot 32 punten, vereenvoudigd met Douglas-Peucker, op een raster van 64 x 64. Is er te weinig plaats in het bericht, dan gaat de route mee zonder kaartje.
- Zonder bewaarde routes (of als de telefoon nog niet antwoordde) start SELECT meteen, zoals vroeger.

## Volgend knooppunt (watch-vak 12)

- Limoen bordje met het nummer van het volgende knooppunt (zoals de paaltjes langs de weg), de afstand erboven en het knooppunt erna rechtsboven als kleiner, **omlijnd** bordje met "THEN" ervoor (2026-12-27; vroeger grijze tekst "then 56"). Omlijnd zodat het volgende knooppunt het enige gevulde bordje blijft. In een brede rij staat het omlijnde bordje rechts, zonder woord; in een smal vak blijft het bij tekst. Ook op de kaart "Knooppunt bereikt".
- **Leesbaar tijdens het rijden (2026-12-31, vervangt het omlijnde bordje hierboven):** het nummer in de schijf is zo groot als erin past. Het knooppunt erna is een groot, los nummer zonder ring (25 tot 42 px), met "THEN" ervoor of een driehoekje waar het woord niet past. In een krappe rij valt de eenheid van de afstand weg (1.24 = km, 850 = m).
- Breed vak: bordje links, grote pijl rechts (draait mee met kompas of GPS-koers). Smal vak: bordje in het midden met een pijltje op de rand. Rij: bordje, pijl, afstand.
- Afstand langs de route als je erop zit, anders in vogelvlucht. 20 m voor het knooppunt springt het vak naar het volgende en trilt de watch drie keer kort.
- Zonder route: doorgestreept route-icoon. Route zonder knooppunten: "NO NODES". Alles gehad: "ALL PASSED".

- **Tussenstop ertussen (2027-01-02, v2.13.0-beta.22):** komt een gekozen tussenstop vóór het volgende knooppunt, dan toont dit vak (en "afstand tot knooppunt", met label "TO STOP") de tussenstop: naam, afstand en pijl, zoals het vak Volgende stop. Is de stop voorbij, dan staat het knooppunt er weer. Alleen op een route met knooppunten.

## Route als lijst en knooppuntenstrip

- **Lijstknop** op de kaart (rechtsonder, boven de vergroot- en lagenknop): de route als lijst op de plaats van de kaart. Start, knooppunten en tussenstops in rijvolgorde, met de km ertussen en de km-stand rechts; **Kaart** gaat terug. Op de telefoon verbergt de lijst de keuzes van het paneel en houdt alleen naam, resultaat en knoppen.
- **Stops ordenen:** sleep een stop aan ≡ (of pijltjestoetsen op ≡) naar een andere plek; ✕ haalt hem weg. De planner houdt die volgorde aan (Ergens naartoe, gewone wegen en knooppunten). In een rondrit volgen de stops de lus.
- **+ Tussenstop** in de lijst: zoek een adres, café of plaats, of duid de plek aan op de kaart.
- **Bewaren en afdrukken:** bewaart de route en opent de knooppuntenstrip (A4 of PDF): een stuurstrip om uit te knippen (nummers met de km ertussen) en de volledige lijst. Ook via **Knooppuntenstrip afdrukken** op de routepagina. Altijd zwart op wit.
- **Start, Eindpunt en Tussenstop** hebben op elke knop hetzelfde icoon als op de kaart: driehoek, finishvlag, vlag.
- **Rondritten zonder heen-en-terug:** stukjes waar de route een straat in en weer uit rijdt (tot 1,5 km), worden eruit gehaald, tenzij er een tussenstop van jou ligt; de lengte wordt daarna opnieuw bijgestuurd.

## Ondergrond in de planner

- **Hoogteverschil** (Opties, standaard "Maakt niet uit"): "Zo vlak mogelijk" vergelijkt enkele routes en neemt de vlakste. De resultaatregel zegt waarmee vergeleken is ("Vlakste van 5 (tot ↑ 505 m)"); een geschatte hoogte krijgt ±.
- **Schuif Onverhard 0–100 %** (Opties, standaard 25 %): hoeveel van de route over grind, aarde of bospaden mag lopen. De balk toont wat de route werkelijk haalt ("· 18% onverhard"), zodat je ziet wanneer de wens niet haalbaar is.
- **Knooppunten** (eigen netwerkkopie): elke verbinding kent haar meters verhard en onverhard (uit OSM `surface`, anders `tracktype`, anders het soort weg). De planner laat de verkeerde ondergrond tot 4× "langer" tellen en kiest lus-knooppunten bij verbindingen met de gewenste ondergrond; de lengte blijft de echte lengte.
- **Gewone wegen** (openrouteservice, kan niet op een percentage sturen): de schuif kiest het profiel (onder 10 % racefiets, tot 21 % gewone fiets, daarboven mountainbike; wandelen of trektocht) en plant ook met het buurprofiel in de richting van de wens; de route die het dichtst bij de wens komt wint. In Vlaanderen haalt dat hoogstens 25–30 %.

## Trillingen op de watch (elk event een eigen patroon)

| Event | Patroon |
|---|---|
| Pauze, hervatten, terug op de route | 1 korte tik |
| Afslag binnen 60 m | 2 korte tikken |
| Knooppunt bereikt | 3 korte tikken |
| Van de route af | 2 lange (400-150-400 ms) |
| Finish | 3 lange (500 ms) |
| Rit stoppen (UP twee keer) | 1 lange |
| BACK ingedrukt houden: "weggooien?" | 1 lange, plus balk "Hold BACK again: discard" |
| Rit weggegooid (tweede keer houden) | 1 heel lange (900 ms) |

Een kort BACK na de vraag houdt de rit; na 5 s verdwijnt de vraag vanzelf.

## Usability-nazicht (impeccable, december 2026)

- Planner toont de route eerst (lijn op de kaart, km, stijgen, knooppunten) en bewaart pas na "Route bewaren"; opnieuw plannen voegt geen routes meer toe.
- Routenamen beginnen met wat ze onderscheidt (knooppunten, km), omdat het routemenu op de watch maar ~20 tekens toont.
- Na "Start op de watch" opent de app de routepagina met de balk "Staat klaar op je telefoon".
- Tikdoelen ≥ 44 px ook voor het thema-icoon, het tandwiel, kaartzoom, "Vertrek vanaf mijn locatie" en Ontkoppelen; knooppunten op de kaart groter (34 px, cijfer 14 px).


## Logo en iconen

- Bron: [Good Vibes Logo.png](https://github.com/zegmaarmanu/good-vibes-sports-hub/blob/main/resources/images/Good%20Vibes%20Logo.png) (sticker: lime-naar-geel verloop, de OO zijn twee fietswielen).
- Kleine iconen gebruiken alleen het beeldmerk, de twee wielen; het volledige logo is te breed. Alle iconen komen uit `python3 resources/make-icons.py`: nooit met de hand bijwerken.
- Watch-menu-icoon: zwart op transparant, 25×25. Het Pebble-menu kleurt het zelf (zwart, wit op de geselecteerde rij).
- Het logo op de site volgt de accentkleur: het groen van de letters en wielen is een uitsparing (`logo-ink.png`) waar de accentkleur doorheen komt, bijgesneden op de omtrek van de sticker (`logo-shape.png`). Zwart en de witte rand blijven. De iconen (favicon, app-icoon) zijn vaste bestanden en blijven lime.
- Android-app: een smalle balk bovenaan het hoofdscherm (44 dp, logo 36 dp hoog, links) met hetzelfde logo in de accentkleur (`Ui.logo`, beelden in `res/drawable-nodpi`). Keuze van Manu op 2027-01-01, ook al kost het hoogte op elk tabblad.
- App-icoon: wielen met spaken op zwart. Site: favicon (SVG en PNG), apple-touch-icon, het logo links in de menubalk (alleen het logo op telefoon) en groot op de inlogpagina.

## Knooppuntenroutes volgen de officiële verbindingen

- Eigen kopie van de verbindingen tussen knooppunten (OSM-routerelaties van het type "08-31", netwerk rcn/rwn en de stedelijke knooppuntennetwerken lcn/lwn, zoals het Stadsregionaal Fietsnetwerk Gent) in de tabel `network_links`: een graaf van stukken tussen knooppunten en kruisingen. Verversing met de knooppunten mee, maandelijks via cron.
- Knooppunten-modus: kortste weg over die graaf tussen de gekozen knooppunten; tussenliggende knooppunten komen in de lijst en de naam. Een vertrek "vanaf mijn locatie" gaat via gewone wegen naar het eerste knooppunt.
- Rondrit over knooppunten: lusppunten op een cirkel, alleen echte kruisingen (3+ verbindingen) in het netwerk waar je vertrekt; al gereden stukken tellen 4× zwaarder, zodat het een lus wordt en geen heen-en-terug.
- Staan de verbindingen van een netwerk niet in OpenStreetMap (bv. Hoge Kempen, wandelwissels), dan plant hij langs gewone wegen en zegt hij dat onder de route.
- Op de plannerkaart staat het netwerk vanaf zoom 12 als dunne grijze lijn onder de knooppunten; de geplande route is lime erboven.
- Hoogtemeters: nog niet voor netwerkroutes (de hoogtedienst van openrouteservice is op het nieuwe adres niet te vinden).

## Planner op de telefoon

- **Breed scherm = zelfde indeling**: kaart links, rechts precies de onderbalk van de telefoon (zoeken, Start, Einde, lengte en richting, resultaat, knoppen). **Opties** opent de rest op die plaats, **Klaar** sluit. Suggesties van de zoekbalk openen daar naar onder.
- **Start- en eindicoon**: het limoen rondje met ▶ (rondrit: de lus-pijl) en het witte vlagje van de kaart staan ook vóór de Start- en Einde-regel, en op de kaart van een rit- of routepagina.
- **Richting bij ergens naartoe**: dezelfde kompasknop als bij een rondrit; de route buigt naar die kant uit (bij "Kortste" wordt ze ongeveer een derde langer om ruimte te maken).
- **Lijst op desktop**: rechts in het paneel naast de kaart, in de plaats van de tussenstop-knopjes. **Kaart/Lijst** bovenaan blijft: **Lijst** toont de lijst groot in de plaats van de kaart. De knooppunten waar de route langs gaat zijn standaard ingeklapt (**N knooppunten tonen**); start, stops en einde blijven altijd staan. De lijst scrolt, **Andere rondrit / Route bewaren** blijven onderaan. Stops verslepen (≡), ▲▼, hernoemen en weghalen gebeurt daar. Start en einde staan er ook, met **Wijzig** (en **Naar huis** bij het einde); de regels boven de lijst tonen ze alleen zolang ze nog gekozen moeten worden. Ook in een rondrit (gewone wegen én knooppuntenlus) houdt de lus de gesleepte volgorde aan.
- **Knooppunten**: OpenStreetMap, in Vlaanderen samengevoegd met de officiële netwerken van Toerisme Vlaanderen (open data, ook virtuele netwerken zonder palen). De kaart vermeldt beide bronnen.
- **Knooppuntenroute naar ergens anders**: ook hier **Lengte** (vanaf de kortste weg) en **richting**, zoals over gewone wegen. De langste etappe buigt uit over knooppunten aan de gekozen kant; heen en terug naar een knooppunt telt als slechter.
- **Knooppuntenroute**: wie in Opties fiets- of wandelknooppunten kiest, krijgt meteen die knooppuntenlaag op de kaart. **Eigen stop** staat niet meer bij de lagen: een tik op de kaart maakt een stop (in de lijst blijft "duid aan op de kaart").
- **Tikken op de kaart (rondrit en ergens naartoe)**: bij een rondrit is de eerste tik (of zoekopdracht) de start en het einde, bij ergens naartoe de eerste de start en de tweede het eindpunt. Elke volgende tik wordt een tussenstop met het adres als naam (hooguit 5). Start en eindpunt verander je met **Wijzig** of door te zoeken. Bij een knooppuntentocht blijft een tik een punt om langs te gaan.
- **Tussenstops**: op de kaart met hun nummer in de volgorde. Tik een stop: in het kaartje pas je de naam aan en zet je hem **Eerder** of **Later**. In de lijst pas je de naam rechtstreeks aan en verschuif je met ▲ ▼ of door te slepen aan ≡. (Bij een rondrit volgen de stops de lus.)
- **Kaartlagen** (knooppunten, cafés en andere plekken) staan bij elk bezoek uit; je zet ze zelf aan via de lagenknop en ze worden niet onthouden. Rijd je over knooppunten, dan toont de kaart dat netwerk wel.
- **Eerst drie vragen** (2026-12-12), elk een eigen scherm met grote keuzes onder de duim: *Wat wil je doen?* (een rondrit of ergens naartoe), *Hoe ga je?* (te voet of met de fiets), *Waar vertrek je?* (mijn locatie, thuis, ander punt). Daarna meteen de kaart met een voorgestelde route op de standaardinstellingen: gewone wegen (knooppunten via Opties), gemengde ondergrond, 30 km met de fiets of 8 km te voet. Ergens naartoe vraagt daarna het eindpunt (zoeken of tikken). De antwoorden staan in één rij onder het zoekveld; tik erop om de vragen opnieuw te doorlopen.
- **Opbouw na de vragen:** bovenaan over de hele breedte de schakelaar Kaart | Lijst, de zoomknoppen linksonder. Onder de kaart het zoekveld (de voorstellen openen naar boven, over de kaart), de rij met je antwoorden, de lengte met het kompasje, het resultaat met ⇄ en Opties, en de knoppen. Ondergrond, "Over" (knooppunten of gewone wegen), sport en kompas-doel zitten achter Opties.
- **Typen in het zoekveld (telefoon):** de onderbalk gaat weg, het zoekveld staat bovenaan over de kaart en de voorstellen eronder; het toetsenbord bedekt dan enkel de onderkant van de kaart. Een keuze of een tik ernaast zet alles terug.
- **Onderbalk:** zoekveld, "Start: …" en (ergens naartoe) "Einde: …", elk met *Wijzig* (zoek of tik een nieuw punt), dan de lengte. Bovenaan in Opties staan **Rondrit / Ergens naartoe** als twee knoppen (geen samenvatting meer), en "Laatste punt weghalen".
- **Lengte ook bij ergens naartoe** (gewone wegen): de slider loopt van *Kortste* tot ongeveer driemaal zo lang; de planner buigt dan het langste stuk uit naar één kant. *Andere route* buigt naar de andere kant. Een nieuwe start, eindpunt of stop begint weer bij de kortste weg. Over knooppunten kies je de lengte met de knooppunten zelf.
- **De naam pas bij het bewaren:** "Route bewaren" opent een venster met de gemaakte naam bovenaan (tik erop om te hernoemen) en de knoppen *Naar de watch* en *Alleen bewaren*; in een browser zonder de app *Bewaren* en *Bewaren als GPX*.
- *Oudere opbouw hieronder (vóór de drie vragen), ter info:*
- **Vaste opbouw:** kaart bovenaan, daarover (enkel als het iets doet) het zoekveld en de volgende hint; onderaan modus, **vertrek**, de keuzes van die modus, het resultaat met ⇄ en Opties, en de knoppen. Op een breed scherm: kaart links, alles rechts.
- **Vertrek** staat vast onder de modus: "Vanaf mijn locatie" of "Ander vertrekpunt" (bij Knooppunten: "Vanaf 1e knooppunt"). Kies je een ander punt, dan vraagt het zoekveld op de kaart "Zoek je vertrekpunt" (of tik op de kaart; dat zet de keuze ook op Ander vertrekpunt). Geen locatie beschikbaar: de planner schakelt zelf over en zegt het. Bij Doel valt de keuze weg (het kompas wijst vanaf waar je bent).
- **Zoekveld op de kaart, enkel waar het iets doet:** vertrekpunt (rondrit van elders, of Naar punt zonder vertrek), bestemming (Naar punt), doel (Doel), een plaats om naartoe te gaan (Knooppunten). Rondrit vanaf je locatie: geen zoekveld.
- Geen dropdowns en geen typwerk voor keuzes: modus, sport, ondergrond, netwerk en "Over" zijn rijen van grote tikvlakken; de lengte van een rondrit is een slider (3–150 km, wandelen tot 60 km).
- Rondrit: vertrekrichting kiezen met een kompasje naast de lengte-slider: tik of sleep naar een richting (rastert op N, NO, O, ZO, Z, ZW, W, NW), een slotje toont dat de richting vastligt; tik in het midden of op het slotje voor Vrij. Een stippellijn vanaf het vertrek toont de richting en hoe ver de lus reikt. Over gewone wegen gaat de lus via drie punten op een cirkel in die richting.
- Elke wijziging plant meteen opnieuw (na 0,35 s); de oude route blijft staan tot de nieuwe er is. De planner opent in Rondrit en plant meteen een lus vanaf je locatie.

## Rijden op knooppunten (watch)

- Schakelaar in de app bij "Watch-schermen indelen" (Uit/Aan); gaat mee als bit 1 van de vlaggen in de SCREENS-bytes, dus geen nieuw berichttype.
- Alleen actief bij een route met knooppunten. Dan: geen dubbele tril voor elke afslag; bij de start en bij afwijken springt de watch naar het scherm met "Volgend knooppunt" (de pijl wijst de weg). Drie korte trillen bij elk bereikt knooppunt, de afwijk-tril en de finish-tril blijven.
- **Knooppunt bereikt (2026-12-20):** naast de drie trillen een kaart over het hele scherm, 10 s: bovenaan een lime band "AT JUNCTION" met het bereikte nummer en een vinkje, eronder NEXT met het volgende knooppunt groot, de pijl ernaartoe (draait mee met het kompas), de afstand en "then …". Was het het laatste: "LAST JUNCTION, follow the route to the finish". DOWN of BACK sluit de kaart; SELECT en UP doen gewoon hun werk.
- Aanzetten voegt een scherm "Volgend knooppunt + tot het einde" toe als er nog geen is en er plaats is; bij een volle set schermen (10) wordt niets overschreven, de app toont dan een hint.

## Eén volgende stap per scherm (mobile first, 2026-12-11)

Regel: de duim zit onderaan. Op de telefoon staat de ene volgende stap vast onderaan het scherm (boven de tabbalk), op een breed scherm bovenaan. Inhoud toont bovenaan wat je er het vaakst komt bekijken; zeldzame dingen (GPX importeren, naam wijzigen, verwijderen) staan dichtgeklapt onderaan.

- **Menu op de telefoon**: tabbalk onderaan met drie gelijke tabs (Activiteiten, Routes, Gezondheid, met icoon); het tandwiel voor Instellingen staat rechts in de kop, het logo links (keuze van Manu, 2027-01-01; sinds 2027-01-01 zijn Overzicht en Activiteiten één pagina en één tab, ook in de Android-app), zoals de tabs in de Android-app; bovenaan alleen logo en licht/donker. Op een breed scherm blijft het menu bovenaan.
- **Overzicht**: "Route plannen" (telefoon: vaste knop onderaan; breed scherm: grote limoen kaart bovenaan), dan deze week, de laatste 3 ritten, daarna maand, jaar en de grafiek.
- **Routes**: "Route plannen" vast onderaan (telefoon) of bovenaan (breed scherm), dan de lijst, GPX importeren dichtgeklapt onderaan.
- **Route (in de app)**: "Start op de watch" staat vast onderaan het scherm. In de browser: uitleg dat dit in de app gebeurt.
- **Activiteiten** (tot 2026-12-16 "Ritten", oude adressen /ritten sturen door): filter op één rij van vier; GPX importeren bovenaan. **Selecteren** (rechts boven de lijst) zet een vinkje voor elke rit; tik een rit of zijn vakje om hem te kiezen. Onderaan komt een balk met het aantal, **Samenvoegen** (limoen, vanaf 2 ritten: één nieuwe rit met alle punten en hartslag op tijd, naam van de eerste + "(samengevoegd)"; de losse ritten blijven staan) en **Verwijderen** (rood, vraagt eerst). **Klaar** sluit de keuze. **Routes**: zelfde **Selecteren** boven de lijst, met alleen **Verwijderen** (de snelknoppen onder elke route en "Route plannen" wijken zolang je kiest).
- **Instellingen**: zolang er geen telefoon gekoppeld is, staat "Telefoon koppelen" bovenaan.
- **Planner op de telefoon**: één scherm zonder scrollen. Een knop op de kaart toont de kaart over het hele scherm (2027-01-01); "Richting op het weer" staat in Opties. Kaart vult de bovenkant; onderaan vast: modus, lengte-slider, lengte-slider met het kompasje ernaast, km en hoogtemeters, de knop Omdraaien (⇄), en de twee knoppen. Geen knooppuntnummers in de balk: die staan op de kaart. Alles wat je zelden wijzigt (Over, sport, ondergrond, vertrek vanaf locatie, zoeken, naam) zit achter **Opties**: één tik, schuift over de kaart, "Klaar" sluit. Knooppunten-modus zoomt zelf in tot de knooppunten zichtbaar zijn; "Laatste weg" haalt de laatste tik weg. Breed scherm: kaart links, alles rechts open.
- **Volgorde en slepen** (2026-12-20): de knooppunten die je zelf koos staan als eigen rijen in de lijst (ook als de andere knooppunten ingeklapt zijn), met ≡ om te slepen, ▲▼ en ✕, net als tussenstops; het laatste knooppunt (het einde) schuift mee in de volgorde. Met een muis (desktop) pak je de route vast (binnen 8 px, de cursor wordt een handje) en sleep je ze: een lime stippellijn volgt de muis. Bij knooppunten klikt ze vast op het knooppunt onder de muis en komt dat op de plek in de volgorde waar je de route vastnam; bij gewone wegen en rondritten wordt het een eigen tussenstop op die plek. Eigen stops versleep je ook met de muis. Met een muis zijn de ▲▼-knoppen weg (slepen aan ≡ of pijltjestoetsen), zodat de namen passen.
- **Knooppunten op de kaart** (2026-12-12): zolang er geen route is, staan alle knooppunten groot met hun nummer (je moet kunnen kiezen). Is er een route, dan blijven alleen de knooppunten op de route groot en wit; de andere worden kleine grijze bolletjes (nummer pas vanaf zoom 14), nog altijd aantikbaar. Knooppunten worden met een marge rond het beeld geladen, zodat verschuiven meteen knooppunten toont.
- **Knooppunten bij een route** (routepagina, strip en watch): alleen voor een route die over knooppunten gepland is. Een route over gewone wegen toont er geen, ook waar ze toevallig knooppunten passeert; bij een geïmporteerde GPX zoekt de site het netwerk dat ze het best volgt.
- **Rit- en routepagina**: de naam is de titel en pas je daar meteen aan (tik, typ, Enter of ernaast tikken bewaart; Escape zet hem terug), zoals in het bewaarvenster van de planner. Bij een rit staat de sport als keuzemenu in de regel eronder. Onderaan staat alleen nog de rode knop **Rit/Route verwijderen** (vraagt eerst).
- **Aanpassen in de planner** (routepagina): opent de bewaarde route in de planner zonder de vragen: rondrit of ergens naartoe, over wegen of knooppunten (uit hoe ze gepland werd), start, einde of knooppunten, tussenstops en lengte staan ingevuld, en de route staat er zoals ze bewaard is tot je iets wijzigt. Sport en via-punten worden niet bewaard: wandelknooppunten of "wandel" in de naam = te voet, anders fiets. **Bewaren** vervangt de route; **Als nieuwe route bewaren** laat de oude staan. Een eigen naam blijft, een naam die de planner maakte past zich aan.
- **Richting van de route**: zwarte rondjes met een limoen pijltje op de lijn, om de ~110 pixels, op de planner, routepagina en ritpagina. Ze liggen onder de knooppunten, zodat de nummers leesbaar blijven. **Omdraaien** keert een geplande route (planner, ⇄) of een bewaarde route (routepagina) om; staan er knooppuntnummers vooraan in de naam, dan draaien die mee.

## Gezondheid als statistieken en de look-keuze (2026-12-31)

- **Gezondheid:** twee keuzes, elk één tik. Bovenaan de periode (Dag, 30 dagen, Jaar), daaronder drie tegels (stappen, rusthartslag, slaap). Een tegel toont het getal voor die periode en is de knop voor de grafiek eronder; de gekozen tegel staat ingedrukt. Eén grafiek per keer, met zijn titel erin en één regel uitleg eronder. De keuze van het getal blijft als de periode wisselt.
- **Meer gegevens (2027-01-02):** wat verder bewaard is (calorieën, zuurstof, licht, herkende wandelingen) staat onder de grafiek in een dichtgeklapt blok "Meer gegevens": label links, waarde rechts vet, toelichting klein eronder. Alleen regels met een waarde; dicht, zodat de pagina op één scherm blijft passen.
- **Analyse (2027-01-02):** vierde tab naast Dag, 30 dagen en Jaar. Bevindingen als lijst: onderwerp klein en gedempt, het getal groot en vet, de uitleg eronder in gewone zinnen. Een aandachtspunt krijgt het woord "Let op" in een omgekeerd blokje, nooit alleen een kleur. Daaronder de tekst van het taalmodel (koppen, alinea's, lijsten, vet) met datum en de knop; bij de knop staat wat er naar buiten gaat en wat het kost.
- **Grafieken met veel staven** (30 dagen, 52 weken): getallen links op lijnen in plaats van op elke staaf, en alleen de labels die ertoe doen (elke vijfde dag, de maandnaam bij de eerste week). Een gat in de metingen onderbreekt de lijn.
- **Geen tabs in tabs met `panes()` op brede schermen:** daar toont `.panes.wide` alle panelen. Voor een keuze binnen een paneel: `.segtabs` (Instellingen › Weergave) of een eigen opbouw (Gezondheid).
- **Look kiezen:** het voorbeeld bovenaan volgt elke keuze meteen en blijft in beeld; niets is bewaard tot Opslaan ("Nog niet opgeslagen" ernaast). Hoofdfont = titels, grote cijfers, knoppen en tabs; tweede font = gewone tekst. In de lijst staat elk lettertype in zijn eigen letter.
