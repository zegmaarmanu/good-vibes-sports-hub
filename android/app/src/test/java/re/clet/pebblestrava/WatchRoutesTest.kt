package re.clet.pebblestrava

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class WatchRoutesTest {

    private fun item(id: String, name: String, m: Double = 12_340.0, target: Boolean = false) =
        WatchRoutes.Item(id, name, m, target)

    @Test fun activeRouteComesFirst() {
        val s = WatchRoutes.encode(listOf(item("3", "Drie"), item("2", "Twee"), item("1", "Een")), "2")
        assertEquals("2\n2\t123\tTwee\tR\t0\t0\t0\t\n3\t123\tDrie\tR\t0\t0\t0\t\n1\t123\tEen\tR\t0\t0\t0\t\n", s)
    }

    @Test fun noActiveRouteGivesEmptyFirstLine() {
        val s = WatchRoutes.encode(listOf(item("1", "Een")), "")
        assertEquals("\n1\t123\tEen\tR\t0\t0\t0\t\n", s)
    }

    @Test fun unknownActiveIdIsDropped() {
        assertEquals("\n1\t123\tEen\tR\t0\t0\t0\t\n", WatchRoutes.encode(listOf(item("1", "Een")), "99"))
    }

    @Test fun targetHasMinusOne() {
        assertEquals("\n5\t-1\tDoel\tT\t0\t0\t0\t\n", WatchRoutes.encode(listOf(item("5", "Doel", 0.0, true)), ""))
    }

    @Test fun namesAreCleanedAndCut() {
        val s = WatchRoutes.encode(listOf(item("1", "Een\theel\nlange naam die niet past")), "")
        assertEquals("\n1\t123\tEen heel lange naam die niet pas\tR\t0\t0\t0\t\n", s)
    }

    @Test fun staysWithinLimits() {
        val many = (1..30).map { item("17650000000$it", "Route nummer $it met een lange naam") }
        val s = WatchRoutes.encode(many, "")
        assertTrue(s.toByteArray().size <= WatchRoutes.MAX_BYTES)
        assertTrue(s.trimEnd('\n').split('\n').size - 1 <= WatchRoutes.MAX_ROUTES)
    }

    @Test fun junctionRouteCarriesItsInfo() {
        val r = WatchRoutes.Item("7", "Kempen", 42_300.0, false, listOf("93", "3", "57", "99"), stops = 2, ascentM = 120, loop = true)
        assertEquals("\n7\t423\tKempen\tNL\t4\t2\t120\t93 3 57 99\n", WatchRoutes.encode(listOf(r), ""))
    }

    @Test fun longJunctionListIsCut() {
        val s = WatchRoutes.refs((1..40).map { it.toString() })
        assertTrue(s.length <= WatchRoutes.REFS_MAX)
        assertTrue(s.endsWith(" ..."))
        assertTrue(s.startsWith("1 2 3 "))
    }

    @Test fun ascentIgnoresNoise() {
        val p = listOf(0.0, 3.0, 1.0, 4.0, 20.0, 18.0, 30.0).map { Navigator.GeoPoint(51.0, 4.0, it) }
        assertEquals(32, WatchRoutes.ascentM(p))   // 0 -> 20, then 18 -> 30; the small wiggles count not
    }

    @Test fun shapeOfASquareFillsTheGrid() {
        val sq = listOf(Navigator.GeoPoint(51.0, 4.0), Navigator.GeoPoint(51.01, 4.0),
            Navigator.GeoPoint(51.01, 4.016), Navigator.GeoPoint(51.0, 4.016), Navigator.GeoPoint(51.0, 4.0))
        val s = WatchRoutes.shape(sq)
        assertEquals(10, s.length)
        assertTrue(s.all { it in '0'..('0' + WatchRoutes.GRID) })
        // Start bottom left (y down), then north: top left.
        assertTrue(s[1] > s[3])
    }

    @Test fun longRouteShapeIsSimplified() {
        val wiggle = (0..2000).map { Navigator.GeoPoint(51.0 + it * 0.0001, 4.0 + kotlin.math.sin(it / 50.0) * 0.01) }
        val s = WatchRoutes.shape(wiggle)
        assertTrue(s.length in 8..2 * WatchRoutes.SHAPE_MAX)
    }

    @Test fun shapeOnlyForRoutesWithoutJunctions() {
        val a = WatchRoutes.Item("1", "Een", 1000.0, false, shape = "0011")
        val b = WatchRoutes.Item("2", "Twee", 1000.0, false, refs = listOf("5"), shape = "0011")
        assertEquals("\n1\t10\tEen\tR\t0\t0\t0\t\t0011\n2\t10\tTwee\tN\t1\t0\t0\t5\n", WatchRoutes.encode(listOf(a, b), ""))
    }
}
