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
}
