package re.clet.pebblestrava

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test

class WatchScreensTest {

    @Test
    fun bytesForTheWatch() {
        val s = WatchScreens(true, listOf(WatchScreens.Page(5, listOf(1, 4, 5, 7)), WatchScreens.Page(1, listOf(11, 0, 0, 0))))
        // flags 5 = light + km splits; then max. heart rate 190 and no target pace.
        assertArrayEquals(byteArrayOf(1, 5, 2, 5, 1, 4, 5, 7, 1, 11, 0, 0, 0, 190.toByte(), 0, 0), s.toBytes())
        // Target pace 5:45 (345 s) little endian, max. heart rate 182, no splits.
        val run = s.copy(light = false, splits = false, pace = 345, maxHr = 182)
        val b = run.toBytes()
        assertArrayEquals(byteArrayOf(0, 182.toByte(), 345.toByte(), 1), byteArrayOf(b[1], b[13], b[14], b[15]))
        assertEquals(run.copy(maxHr = 190), WatchScreens.fromJson(run.toJson()))
    }

    @Test
    fun jsonRoundTripAndBadInput() {
        val s = WatchScreens(false, listOf(WatchScreens.Page(7, listOf(1, 2, 5, 6))))
        assertEquals(s, WatchScreens.fromJson(s.toJson()))
        assertEquals(WatchScreens.DEFAULT, WatchScreens.fromJson("kapot"))
        assertEquals(WatchScreens.DEFAULT, WatchScreens.fromJson(null))
        // Unknown layout or field ids fall back to safe values.
        val odd = WatchScreens.fromJson("""{"light":true,"pages":[{"layout":99,"f":[1,99]}]}""")
        assertEquals(WatchScreens.Page(5, listOf(1, 0, 0, 0)), odd.pages[0])
    }

    @Test
    fun nodeModeFlagAndScreen() {
        val s = WatchScreens.DEFAULT.withNodes(true)
        assertEquals(6, s.toBytes()[1].toInt())   // junctions + km splits
        assert(s.pages.any { 12 in it.fields })
        assertEquals(s, WatchScreens.fromJson(s.toJson()))
        // Already a junction screen: nothing added. Switching off keeps the screens.
        val again = s.withNodes(true)
        assertEquals(s.pages.size, again.pages.size)
        assertEquals(s.pages, s.withNodes(false).pages)
        // All screens full: none is overwritten.
        val five = List(WatchScreens.MAX_PAGES) { WatchScreens.Page(5, listOf(1, 4, 5, 7)) }
        val full = WatchScreens(false, five).withNodes(true)
        assertEquals(five, full.pages)
        assert(full.nodes && !full.hasNodeScreen)
    }

    @Test
    fun boxesStayOnTheScreen() {
        for (l in WatchScreens.LAYOUTS) for (b in l.boxes) {
            assert(b[0] >= 0 && b[1] >= 0 && b[0] + b[2] <= WatchScreens.W && b[1] + b[3] <= WatchScreens.H)
        }
    }

    @Test
    fun version2OnlyWhenNeeded() {
        val four = WatchScreens.Page(5, listOf(1, 4, 5, 7))
        // Fits an older watch app: version 1, four fields per page.
        assertEquals(1, WatchScreens(false, List(5) { four }).toBytes()[0].toInt())
        // Six pages: version 2, five fields per page.
        val six = WatchScreens(false, List(6) { four }).toBytes()
        assertEquals(2, six[0].toInt()); assertEquals(6, six[2].toInt())
        assertEquals(3 + 6 * 6 + 3, six.size)
        assertArrayEquals(byteArrayOf(5, 1, 4, 5, 7, 0), six.copyOfRange(3, 9))
        // The five-box layout: version 2, the fifth field sent too.
        val center = WatchScreens(false, listOf(WatchScreens.Page(8, listOf(11, 1, 4, 5, 7)))).toBytes()
        assertArrayEquals(byteArrayOf(2, 4, 1, 8, 11, 1, 4, 5, 7), center.copyOfRange(0, 9))
        // The new field "Afstand tot knooppunt": version 2.
        assertEquals(2, WatchScreens(false, listOf(WatchScreens.Page(5, listOf(18, 0, 0, 0)))).toBytes()[0].toInt())
        // A leftover fifth field after switching back to four boxes does not force version 2.
        assertEquals(1, WatchScreens(false, listOf(WatchScreens.Page(5, listOf(1, 4, 5, 7, 18)))).toBytes()[0].toInt())
        // Five fields survive the JSON round trip.
        val s = WatchScreens(false, listOf(WatchScreens.Page(8, listOf(11, 1, 4, 5, 7))))
        assertEquals(s, WatchScreens.fromJson(s.toJson()))
    }
}
