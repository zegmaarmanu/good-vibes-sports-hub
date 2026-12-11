package re.clet.pebblestrava

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test

class WatchScreensTest {

    @Test
    fun bytesForTheWatch() {
        val s = WatchScreens(true, listOf(WatchScreens.Page(5, listOf(1, 4, 5, 7)), WatchScreens.Page(1, listOf(11, 0, 0, 0))))
        assertArrayEquals(byteArrayOf(1, 1, 2, 5, 1, 4, 5, 7, 1, 11, 0, 0, 0), s.toBytes())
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
    fun boxesStayOnTheScreen() {
        for (l in WatchScreens.LAYOUTS) for (b in l.boxes) {
            assert(b[0] >= 0 && b[1] >= 0 && b[0] + b[2] <= WatchScreens.W && b[1] + b[3] <= WatchScreens.H)
        }
    }
}
