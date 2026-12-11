# GV Kompastest

Kleine testapp voor de Pebble Time 2. Ze meet of het kompas bruikbaar is voor de richtingspijl in fase 3 van Good Vibes Sports HUB.

## Gebruik

1. Installeer `build/compass-test.pbw` op de watch.
2. Open "GV Kompastest" en beweeg je pols in een achtje tot de status "Geijkt" toont.
3. Leg een kompas-app op je telefoon naast de watch en vergelijk de graden. Draai rond: klopt de pijl in alle richtingen?
4. **SELECT** bevriest de meting, zodat je rustig kan vergelijken. **UP** zet de timers terug op nul.

## Wat het scherm toont

- **Pijl:** wijst naar het magnetische noorden. De bovenkant van de watch is "vooruit".
- **Graden en windrichting:** de richting waarin de bovenkant van de watch wijst.
- **Status:** "Geen kompas", "IJken: draai je pols", "IJken (bruikbaar)" of "Geijkt".
- **Bruikbaar na / Geijkt na:** het aantal seconden tot de eerste bruikbare meting en tot volledig geijkt.

De emery-emulator heeft geen kompas: daar toont de app altijd "Geen kompas". De pijl en de berekening zijn getest op de basalt-emulator.
