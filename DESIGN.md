# Ontwerprichtlijnen — Good Vibes Sports HUB

_Opgesteld 2026-12-11, kleuren aangepast op vraag van Manu dezelfde dag (zwart, wit, limoengroen). Geldt voor de watch, de Android-app en sport.zegmaarmanu.be._

Doel: **minimalistisch, hoog contrast, heel bruikbaar en makkelijk in gebruik**, ook tijdens het fietsen, in volle zon en met handschoenen.

## Principes

1. **Eén ding per scherm.** Elk scherm heeft één hoofdactie of één hoofdgegeven. Geen menu's in menu's.
2. **Cijfers eerst.** Waarden zijn groot en vet; labels zijn klein of weg als de eenheid al zegt wat het is (`24.3 km/h`, `142 bpm`).
3. **Contrast boven kleur.** Wit op zwart, overal. Kleur draagt nooit alleen betekenis.
4. **Drie kleuren: zwart, wit, limoengroen.** Limoen `#AAFF00` voor de hoofdactie, de belangrijkste waarde, de route en alarm. Geen rood of oranje; alarm herken je aan een limoen balk plus trillen. Grijs enkel voor hulptekst.
5. **Groot aantikken.** Tikvlakken minstens 56 px hoog in app en web; knoppen over de volle breedte op de telefoon.
6. **Rust.** Geen schaduwen, verlopen of decoratie. Dunne lijnen (1 px, donkergrijs `#333333`) om te scheiden, veel ruimte.
7. **Gewone taal.** Korte woorden, geen jargon. Nederlands in app en web; op de watch korte Engelse of neutrale labels waar ruimte schaars is.

## Kleuren

| Token | Waarde | Gebruik |
|---|---|---|
| `ink` | `#FFFFFF` | tekst, cijfers, iconen |
| `paper` | `#000000` | achtergrond |
| `muted` | `#A8A8A8` | labels, hulptekst |
| `line` | `#333333` | scheidingslijnen |
| `accent` | `#AAFF00` | hoofdactie, kerngegeven, route, alarm (tekst erop zwart) |

Watch (64 kleuren): `GColorBlack` (achtergrond), `GColorWhite` (cijfers), `GColorSpringBud` (limoen accent), `GColorLightGray` (labels, knophints), `GColorDarkGray` (uitgeschakeld).

## Typografie

- **Web en app:** systeemlettertype (`system-ui`). Cijfers met `font-variant-numeric: tabular-nums`, zodat ze niet verspringen.
- **Schaal:** 14 (label) · 16 (tekst) · 20 (titel) · 32 (waarde) · 56 (hoofdwaarde).
- **Watch:** `BITHAM_42_BOLD` voor de hoofdwaarde, `BITHAM_30_BLACK` voor andere waarden, `GOTHIC_18_BOLD` voor labels. Nooit kleiner dan 18 voor iets dat je onderweg moet lezen.

## Watch (Pebble Time 2, 200×228)

- Maximaal **3 waarden** per scherm.
- **Knoppen hebben overal dezelfde rol:**
  - SELECT: hoofdactie (start, pauze, verder).
  - UP: stoppen (2× drukken).
  - DOWN: wisselen tussen statistieken en navigatie.
  - BACK kort: naar de wijzerplaat, opname loopt door. BACK lang: annuleren.
- Knophints als kleine pijltjes aan de rand, ter hoogte van de knop.
- Alarm (van de route af): limoen balk bovenaan met zwarte tekst + trillen, één keer per afwijking.
- **Navigatiescherm:** kaartje met de route als dikke limoen lijn, jij als wit driehoekje (of een stip als de richting onbekend is). De kijkrichting staat boven (kompas, anders GPS-koers); rechtsboven een klein kompas met een limoen naald naar het noorden. Bovenkant kaart = 250 m vooruit. Daaronder de afstand tot de volgende afslag, groot.

## Android-app

- Startscherm: één grote knop voor de belangrijkste stap (bv. toestemming geven, of "Ritten"), daaronder een korte statuslijst (watch, GPS, server) met ✓ of een actie.
- Lijsten: één regel per item met datum, sport en de twee belangrijkste cijfers. Tik = openen, lang drukken = verwijderen (met bevestiging).

## Web (sport.zegmaarmanu.be)

- Maximaal 960 px breed, één kolom op de telefoon.
- Bovenaan een eenvoudige navigatie: **Overzicht · Ritten · Routes**.
- Ritpagina: kaart, daaronder de kerncijfers in een rij, dan grafieken (hoogte, snelheid, hartslag) met dezelfde tijdas.
- Grafieken: één lijnkleur (`ink`), het accent enkel voor de geselecteerde waarde; hartslagzones als grijstinten met een label.
- Kaarten: OpenStreetMap in zwart-wit (omgekeerd), route in `accent` met 5 px dikte op een zwarte rand.
