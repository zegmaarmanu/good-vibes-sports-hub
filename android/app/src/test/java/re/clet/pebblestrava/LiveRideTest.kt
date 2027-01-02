package re.clet.pebblestrava

import org.junit.Assert.assertEquals
import org.junit.Test

class LiveRideTest {
    private fun snap(distM: Int = 0, speedCms: Int = 0, hr: Int = 0, elapsedS: Long = 0, pace: Int = 0,
                     node: NodeTracker.Info? = null, stop: StopTracker.Info? = null) =
        LiveRide.Snap(distM, speedCms, hr, elapsedS, 0, null, node, stop, 190, pace)

    @Test fun numbersAsOnTheWatch() {
        assertEquals(LiveRide.Cell("SNELHEID", "25,2", "km/u"), LiveRide.cell(1, snap(speedCms = 700)))
        assertEquals("4:00", LiveRide.cell(3, snap(speedCms = 417)).value)
        assertEquals(LiveRide.Cell("AFSTAND", "12,35", "km"), LiveRide.cell(4, snap(distM = 12345)))
        assertEquals(LiveRide.Cell("AFSTAND", "850", "m"), LiveRide.cell(4, snap(distM = 850)))
        assertEquals("1:02:03", LiveRide.cell(5, snap(elapsedS = 3723)).value)
        assertEquals("3", LiveRide.cell(16, snap(hr = 140)).value)          // 73 % of 190
        assertEquals("--", LiveRide.cell(8, snap()).value)                    // no route
    }

    @Test fun coachSaysAheadOrBehind() {
        // 5:00 /km wanted, 2 km in 9:30: 30 s ahead.
        assertEquals(LiveRide.Cell("VOOR", "30", "s"), LiveRide.cell(17, snap(distM = 2000, elapsedS = 570, pace = 300)))
        assertEquals("ACHTER", LiveRide.cell(17, snap(distM = 2000, elapsedS = 700, pace = 300)).label)
    }

    @Test fun nextJunction() {
        val n = NodeTracker.Info("57", "93", 1200, 45, 0, 4)
        assertEquals(LiveRide.Cell("NAAR 57", "1,20", "km"), LiveRide.cell(18, snap(node = n)))
    }

    @Test fun aStopBeforeTheNextJunctionTakesItsPlace() {
        val n = NodeTracker.Info("57", "93", 1200, 45, 0, 4)
        val near = StopTracker.Info("Bank aan het water", "smoke", 400, 90, false, 0, 1)
        val far = near.copy(distM = 3000)
        assertEquals("BANK AAN HET WATER", LiveRide.cell(18, snap(node = n, stop = near)).label)
        assertEquals("NAAR 57", LiveRide.cell(18, snap(node = n, stop = far)).label)          // the junction comes first
        assertEquals("NAAR 57", LiveRide.cell(18, snap(node = n, stop = near.copy(name = ""))).label)   // all stops passed
        // Past the last junction, with a stop still ahead.
        assertEquals("BANK AAN HET WATER", LiveRide.cell(12, snap(node = n.copy(ref = ""), stop = far)).label)
    }

    @Test fun timeOfTheLastKm() {
        LiveRide.reset()
        LiveRide.onDistance(500, 150_000)
        LiveRide.onDistance(1005, 290_000)
        assertEquals(290, LiveRide.lastKmS)
        LiveRide.onDistance(2010, 560_000)
        assertEquals(270, LiveRide.lastKmS)
    }

    private fun nav(state: Int, end: Int, off: Int = 0, dir: Int = 0) = Navigator.Guidance(state, 0, 100, dir, end, off)

    @Test fun whereOnTheRoute() {
        val p = LiveRide.Pos(51.0, 3.0, 5f, 90, 100_000)
        val on = Constants.STATUS_ACTIVE
        assertEquals("Op de route: 12,40 km van 35,20 km" to false, LiveRide.where(on, nav(Constants.NAV_ON_ROUTE, 22_800), 35_200, p, 101_000))
        assertEquals("Naast de route: 60 m" to true, LiveRide.where(on, nav(Constants.NAV_OFF_ROUTE, 22_800, 60), 35_200, p, 101_000))
        assertEquals("Naar je doel: 850 m" to false, LiveRide.where(on, nav(Constants.NAV_ON_ROUTE, 850, dir = TargetNavigator.TARGET_FLAG), 0, p, 101_000))
        assertEquals("Geen GPS sinds 00:40" to true, LiveRide.where(on, nav(Constants.NAV_ON_ROUTE, 850), 900, p, 140_000))
        assertEquals("Op de route: 50 m van 900 m" to false, LiveRide.where(on, nav(Constants.NAV_ON_ROUTE, 850), 900, p.copy(courseDeg = -1), 140_000))   // at a red light
        assertEquals("Wachten op GPS…" to true, LiveRide.where(on, null, 0, null, 0))
    }

    @Test fun trackIsSentInPiecesAndStartsAgain() {
        LiveRide.reset()
        val (v, none) = LiveRide.trackFrom(-1, 0)
        assertEquals(0, none.size)
        LiveRide.addTrack(51.0, 3.0); LiveRide.addTrack(51.1, 3.0)
        assertEquals(2, LiveRide.trackFrom(v, 0).second.size)
        LiveRide.addTrack(51.2, 3.0)
        assertEquals(listOf(51.2 to 3.0), LiveRide.trackFrom(v, 2).second)
        LiveRide.reset(); LiveRide.addTrack(50.0, 4.0)
        assertEquals(listOf(50.0 to 4.0), LiveRide.trackFrom(v, 3).second)   // a new ride: all of it
    }

    @Test fun roughFixDoesNotReplaceAGoodOne() {
        LiveRide.onFix(LiveRide.Pos(51.0, 3.0, 5f, 90, 1_000_000))
        LiveRide.onFix(LiveRide.Pos(52.0, 3.0, 400f, -1, 1_003_000))
        assertEquals(51.0, LiveRide.pos!!.lat, 0.0)
        LiveRide.onFix(LiveRide.Pos(52.0, 3.0, 400f, -1, 1_030_000))
        assertEquals(52.0, LiveRide.pos!!.lat, 0.0)
    }
}
