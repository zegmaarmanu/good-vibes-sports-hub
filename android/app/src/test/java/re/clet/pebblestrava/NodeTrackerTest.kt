package re.clet.pebblestrava

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class NodeTrackerTest {

    private val d = 0.001   // ~111 m north
    private val nodes = listOf(
        RouteStore.Node("12", 51.0, 4.0, 0.0),          // start
        RouteStore.Node("34", 51.0 + 5 * d, 4.0, 556.0),
        RouteStore.Node("56", 51.0 + 10 * d, 4.0, 1112.0),
    )

    @Test fun startJunctionIsSkipped() {
        val t = NodeTracker(nodes)
        val i = t.update(0.0, true, 51.0, 4.0)
        assertEquals("34", i.ref)
        assertEquals("56", i.nextRef)
        assertEquals(556, i.distM)
        assertEquals(0, i.bearingDeg)
    }

    @Test fun advancesShortlyBeforeTheJunction() {
        val t = NodeTracker(nodes)
        t.update(0.0, true, 51.0, 4.0)
        assertEquals("34", t.update(530.0, true, 51.0 + 4.77 * d, 4.0).ref)
        val i = t.update(540.0, true, 51.0 + 4.86 * d, 4.0)
        assertEquals("56", i.ref)
        assertEquals("", i.nextRef)
        assertEquals(572, i.distM)
    }

    @Test fun offRouteUsesStraightLineAndReachesByDistance() {
        val t = NodeTracker(nodes)
        t.update(0.0, true, 51.0, 4.0)
        // 100 m east of junction 34, off the route: straight distance, arrow to the west.
        val i = t.update(300.0, false, 51.0 + 5 * d, 4.0 + 0.00143)
        assertEquals("34", i.ref)
        assertTrue(i.distM in 95..105)
        assertEquals(270, i.bearingDeg)
        assertEquals("56", t.update(300.0, false, 51.0 + 5 * d, 4.0001).ref)
    }

    @Test fun allPassedGivesEmptyRef() {
        val t = NodeTracker(nodes)
        val i = t.update(1110.0, true, 51.0 + 10 * d, 4.0)
        assertEquals("", i.ref)
        assertEquals(3, i.index)
    }

    @Test fun scaleCorrectsShorterPhoneRoute() {
        val t = NodeTracker(nodes, scale = 0.9)
        t.update(0.0, true, 51.0, 4.0)
        assertEquals(500, t.update(0.0, true, 51.0, 4.0).distM)
    }
}
