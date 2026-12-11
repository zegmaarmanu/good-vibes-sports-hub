package re.clet.pebblestrava

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class TargetNavigatorTest {
    private val gent = Navigator.GeoPoint(51.0543, 3.7174)

    @Test fun pointsNorthEastAndMeasuresDistance() {
        val t = TargetNavigator(gent)
        // About 1.1 km south and 0.7 km west of the target: go north-east.
        val g = t.update(51.0443, 3.7074)
        assertEquals(Constants.NAV_ON_ROUTE, g.state)
        assertEquals(TargetNavigator.TARGET_FLAG, g.turnDir)
        assertTrue("bearing ${g.bearingDeg}", g.bearingDeg in 25..40)
        assertTrue("dist ${g.distEndM}", g.distEndM in 1250..1350)
        val path = t.localPath()
        assertEquals(0 to 0, path[0])
        assertTrue(path[1].first > 0 && path[1].second > 0)
    }

    @Test fun arrivedClose() {
        val g = TargetNavigator(gent).update(51.0544, 3.7175)
        assertEquals(Constants.NAV_FINISHED, g.state)
    }

    @Test fun farTargetPathStaysInInt16() {
        val t = TargetNavigator(Navigator.GeoPoint(52.37, 4.89))
        val g = t.update(51.05, 3.72)
        assertTrue(g.distEndM > 150_000)
        val (x, y) = t.localPath()[1]
        assertTrue(x in -32767..32767 && y in -32767..32767)
    }
}
