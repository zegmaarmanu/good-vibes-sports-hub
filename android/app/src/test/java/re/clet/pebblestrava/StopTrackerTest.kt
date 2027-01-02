package re.clet.pebblestrava

import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class StopTrackerTest {

    private val d = 0.001   // ~111 m north
    private val stops = listOf(
        RouteStore.Stop("De Blauwe Kiosk", 51.0 + 10 * d, 4.0, 1112.0, "cafe"),
        RouteStore.Stop("Picknick", 51.0 + 20 * d, 4.0, 2224.0, "own"),
    )

    /** A rider on the route at metres along it (the route runs straight north). */
    private fun StopTracker.at(m: Double) = update(m, true, 51.0 + m / 111_195.0, 4.0)

    @Test fun nearOnceThenArrived() {
        val t = StopTracker(stops)
        val start = t.at(0.0)
        assertEquals("De Blauwe Kiosk", start.name)
        assertEquals(1112, start.distM)
        assertEquals(0, t.alert)
        t.at(600.0); assertEquals(0, t.alert)
        t.at(620.0); assertEquals(StopTracker.ALERT_NEAR, t.alert)
        t.at(700.0); assertEquals(0, t.alert)
        val here = t.at(1080.0)
        assertEquals(StopTracker.ALERT_ARRIVED, t.alert)
        assertTrue(here.here)
        t.at(1100.0); assertEquals(0, t.alert)
    }

    @Test fun staysUntilTheRiderLeaves() {
        val t = StopTracker(stops)
        t.at(1112.0)
        assertEquals("De Blauwe Kiosk", t.at(1200.0).name)   // 88 m on: still this stop
        val next = t.at(1240.0)                              // 128 m on: next one
        assertEquals("Picknick", next.name)
        assertEquals(1, next.index)
        assertFalse(next.here)
    }

    @Test fun skippedStopIsPassedOnTheRoute() {
        // The café lies 80 m off the route: never within 50 m, passed once 120 m beyond it.
        val off = listOf(RouteStore.Stop("Ver weg", 51.0 + 10 * d, 4.00115, 1112.0, "cafe"))
        val t = StopTracker(off)
        t.at(1112.0)
        assertEquals(0, t.alert.let { if (it == StopTracker.ALERT_NEAR) 0 else it })
        assertEquals("Ver weg", t.at(1200.0).name)
        val done = t.at(1240.0)
        assertEquals("", done.name)
        assertEquals(1, done.count)
    }

    /** A loop: the first fix is matched to the end of the route (same spot as the start). */
    @Test fun firstFixOnTheEndOfALoopKeepsTheStops() {
        val t = StopTracker(stops)
        val wrong = t.update(5000.0, true, 51.0, 4.0)        // "5 km along", standing at the start
        assertEquals("De Blauwe Kiosk", wrong.name)           // not dropped
        assertEquals(0, t.index)
        t.at(100.0)                                           // the match corrects itself
        t.at(620.0); assertEquals(StopTracker.ALERT_NEAR, t.alert)
        t.at(1090.0); assertEquals(StopTracker.ALERT_ARRIVED, t.alert)
    }

    @Test fun standingAtALaterStopMakesItCurrent() {
        val t = StopTracker(stops)
        val i = t.update(0.0, false, 51.0 + 20 * d, 4.0)      // off the route, at the second stop
        assertEquals("Picknick", i.name)
        assertEquals(StopTracker.ALERT_ARRIVED, t.alert)
    }

    @Test fun offRouteUsesStraightLine() {
        val t = StopTracker(stops)
        val i = t.update(300.0, false, 51.0 + 10 * d, 4.00143)   // ~100 m east of the café
        assertEquals(100, i.distM, 2)
        assertEquals(270, i.bearingDeg, 1)
    }

    @Test fun parsesSiteStops() {
        val arr = JSONArray("""[["Het Spijker",51.05,3.72,1139,"cafe"],["",51.06,3.73,2000],[1]]""")
        val s = RouteStore.parseStops(arr)
        assertEquals(2, s.size)
        assertEquals("Het Spijker", s[0].name)
        assertEquals("cafe", s[0].kind)
        assertEquals("Stop", s[1].name)
        assertEquals("own", s[1].kind)
    }

    private fun assertEquals(expected: Int, actual: Int, delta: Int) =
        assertTrue("expected $expected ± $delta, got $actual", kotlin.math.abs(expected - actual) <= delta)
}

class AutoPauseTest {

    private val lat = 51.0
    private val lon = 4.0

    @Test fun pausesAfterAMinuteStillAtAStop() {
        val a = AutoPause()
        assertFalse(a.onActive(0L, 0, 0f, lat, lon))
        assertFalse(a.onActive(59_000L, 0, 0.2f, lat, lon))
        assertTrue(a.onActive(60_000L, 0, 0f, lat, lon))
        assertTrue(a.isPaused)
    }

    @Test fun movingOrAwayFromTheStopRestartsTheMinute() {
        val a = AutoPause()
        a.onActive(0L, 0, 0f, lat, lon)
        assertFalse(a.onActive(30_000L, 0, 2.5f, lat, lon))   // rolling slowly on
        assertFalse(a.onActive(80_000L, 0, 0f, lat, lon))
        assertFalse(a.onActive(100_000L, -1, 0f, lat, lon))   // a red light, not at a stop
        assertFalse(a.onActive(170_000L, -1, 0f, lat, lon))
    }

    @Test fun resumesOnlyWhenRidingAwayWithAGoodFix() {
        val a = AutoPause()
        a.onActive(0L, 0, 0f, lat, lon); a.onActive(60_000L, 0, 0f, lat, lon)
        assertFalse(a.onPaused(lat + 0.0002, lon, 10f))       // 22 m: still at the café
        assertFalse(a.onPaused(lat + 0.001, lon, 60f))        // poor fix indoors
        assertTrue(a.onPaused(lat + 0.0005, lon, 10f))        // 56 m away
        assertFalse(a.isPaused)
        // Not again at the same stop.
        a.onActive(100_000L, 0, 0f, lat, lon)
        assertFalse(a.onActive(200_000L, 0, 0f, lat, lon))
        // The next stop does pause.
        a.onActive(300_000L, 1, 0f, lat, lon)
        assertTrue(a.onActive(360_000L, 1, 0f, lat, lon))
    }

    @Test fun aButtonPressWins() {
        val a = AutoPause()
        a.onActive(0L, 0, 0f, lat, lon); a.onActive(60_000L, 0, 0f, lat, lon)
        a.forget()
        assertFalse(a.onPaused(lat + 0.01, lon, 5f))
    }
}
