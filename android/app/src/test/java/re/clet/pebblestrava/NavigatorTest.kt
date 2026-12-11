package re.clet.pebblestrava

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files

class NavigatorTest {

    private val lat0 = 51.0
    private val lon0 = 4.0
    private val mPerDegLat = 111_195.0
    private val mPerDegLon = 111_195.0 * Math.cos(Math.toRadians(lat0))

    /** Point at (east, north) metres from the origin. */
    private fun p(east: Double, north: Double) =
        Navigator.GeoPoint(lat0 + north / mPerDegLat, lon0 + east / mPerDegLon)

    /** 1 km north, then a right turn and 500 m east. With a point every 10 m. */
    private fun lRoute(): List<Navigator.GeoPoint> =
        (0..100).map { p(0.0, it * 10.0) } + (1..50).map { p(it * 10.0, 1000.0) }

    @Test fun simplifiesStraightLinesAndFindsTheTurn() {
        val nav = Navigator(lRoute())
        assertEquals(3, nav.points.size)
        assertEquals(1, nav.turns.size)
        assertEquals(1, nav.turns[0].direction)   // right
        assertEquals(1500.0, nav.totalM, 2.0)
    }

    @Test fun onRouteGuidance() {
        val nav = Navigator(lRoute())
        val g = nav.update(p(2.0, 400.0).lat, p(2.0, 400.0).lon)
        assertEquals(Constants.NAV_ON_ROUTE, g.state)
        assertEquals(600.0, g.distTurnM.toDouble(), 3.0)
        assertEquals(1, g.turnDir)
        assertEquals(1100.0, g.distEndM.toDouble(), 3.0)
        assertTrue("bearing ~north, was ${g.bearingDeg}", g.bearingDeg < 10 || g.bearingDeg > 350)
    }

    @Test fun arrowBendsJustBeforeTheTurn() {
        val nav = Navigator(lRoute())
        nav.update(p(0.0, 500.0).lat, p(0.0, 500.0).lon)
        val g = nav.update(p(0.0, 990.0).lat, p(0.0, 990.0).lon)
        // 10 m before the corner, 30 m look-ahead lands 20 m east of it: arrow points north-east.
        assertTrue("bearing NE, was ${g.bearingDeg}", g.bearingDeg in 40..80)
    }

    @Test fun offRouteWithHysteresisAndArrowBack() {
        val nav = Navigator(lRoute())
        nav.update(p(0.0, 300.0).lat, p(0.0, 300.0).lon)
        val off = nav.update(p(60.0, 300.0).lat, p(60.0, 300.0).lon)
        assertEquals(Constants.NAV_OFF_ROUTE, off.state)
        assertEquals(60, off.offDistM)
        assertTrue("arrow points west, was ${off.bearingDeg}", off.bearingDeg in 265..275)
        // 30 m away: still off route (back on only below 25 m).
        assertEquals(Constants.NAV_OFF_ROUTE, nav.update(p(30.0, 300.0).lat, p(30.0, 300.0).lon).state)
        assertEquals(Constants.NAV_ON_ROUTE, nav.update(p(10.0, 300.0).lat, p(10.0, 300.0).lon).state)
    }

    @Test fun finishAtTheEnd() {
        val nav = Navigator(lRoute())
        nav.update(p(300.0, 1000.0).lat, p(300.0, 1000.0).lon)
        val g = nav.update(p(490.0, 1000.0).lat, p(490.0, 1000.0).lon)
        assertEquals(Constants.NAV_FINISHED, g.state)
        assertEquals(-1, g.distTurnM)
    }

    @Test fun outAndBackStaysOnTheCurrentLeg() {
        // 500 m north and back the same way: the return leg must not count as "almost done" early.
        val route = (0..50).map { p(0.0, it * 10.0) } + (49 downTo 0).map { p(3.0, it * 10.0) }
        val nav = Navigator(route)
        val g = nav.update(p(1.0, 100.0).lat, p(1.0, 100.0).lon)
        assertEquals(900.0, g.distEndM.toDouble(), 15.0)
        var last = g
        for (n in 11..50) last = nav.update(p(1.0, n * 10.0).lat, p(1.0, n * 10.0).lon)
        for (n in 49 downTo 10) last = nav.update(p(2.5, n * 10.0).lat, p(2.5, n * 10.0).lon)
        assertEquals(100.0, last.distEndM.toDouble(), 15.0)
    }

    @Test fun localPathAroundTheRider() {
        val nav = Navigator(lRoute())
        nav.update(p(2.0, 800.0).lat, p(2.0, 800.0).lon)   // 200 m before the turn, 2 m east of the line
        val path = nav.localPath(behindM = 100.0, aheadM = 500.0)
        // Starts 100 m behind, goes through the corner (200 m ahead, north) and ends 300 m east of it.
        assertEquals(-2, path.first().first); assertEquals(-100.0, path.first().second.toDouble(), 2.0)
        assertTrue("corner in the path: $path", path.any { (x, y) -> x == -2 && Math.abs(y - 200) <= 2 })
        assertEquals(298.0, path.last().first.toDouble(), 3.0); assertEquals(200.0, path.last().second.toDouble(), 2.0)
        assertTrue(path.size <= 40)
    }

    @Test fun parsesTrackAndRouteGpx() {
        val trk = """<?xml version="1.0"?><gpx><metadata><name>Rondje &amp; terug</name></metadata>
            <trk><trkseg>
            <trkpt lat="51.0" lon="4.0"><ele>12.5</ele></trkpt>
            <trkpt lon="4.001" lat="51.001"/>
            </trkseg></trk></gpx>"""
        val t = GpxParser.parse(trk)
        assertEquals("Rondje & terug", t.name)
        assertEquals(2, t.points.size)
        assertEquals(12.5, t.points[0].ele, 0.01)
        assertEquals(4.001, t.points[1].lon, 1e-9)

        val rte = """<gpx><rte><name><![CDATA[Knooppunten 12-34]]></name>
            <rtept lat='51.1' lon='4.1'></rtept><rtept lat='51.2' lon='4.2'></rtept><rtept lat='51.3' lon='4.3'></rtept>
            </rte></gpx>"""
        val r = GpxParser.parse(rte)
        assertEquals("Knooppunten 12-34", r.name)
        assertEquals(3, r.points.size)
    }

    @Test fun routeStoreRoundTrip() {
        val dir: File = Files.createTempDirectory("routes").toFile()
        val store = RouteStore(dir)
        val r = store.save("Test", lRoute(), remoteId = "42")
        val again = store.save("Test v2", lRoute().take(20), remoteId = "42")
        assertEquals(r.id, again.id)   // same server route replaces the local copy
        val loaded = store.load(r.id)!!
        assertEquals("Test v2", loaded.name)
        assertEquals(20, loaded.points.size)
        assertEquals(1, store.list().size)
        dir.deleteRecursively()
    }
}
