package re.clet.pebblestrava

import org.junit.Assert.assertEquals
import org.junit.Test

class LiveRideTest {
    private fun snap(distM: Int = 0, speedCms: Int = 0, hr: Int = 0, elapsedS: Long = 0, pace: Int = 0,
                     node: NodeTracker.Info? = null) =
        LiveRide.Snap(distM, speedCms, hr, elapsedS, 0, null, node, null, 190, pace)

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

    @Test fun timeOfTheLastKm() {
        LiveRide.reset()
        LiveRide.onDistance(500, 150_000)
        LiveRide.onDistance(1005, 290_000)
        assertEquals(290, LiveRide.lastKmS)
        LiveRide.onDistance(2010, 560_000)
        assertEquals(270, LiveRide.lastKmS)
    }
}
