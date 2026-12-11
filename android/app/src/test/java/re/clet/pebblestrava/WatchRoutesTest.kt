package re.clet.pebblestrava

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class WatchRoutesTest {

    private fun item(id: String, name: String, m: Double = 12_340.0, target: Boolean = false) =
        WatchRoutes.Item(id, name, m, target)

    @Test fun activeRouteComesFirst() {
        val s = WatchRoutes.encode(listOf(item("3", "Drie"), item("2", "Twee"), item("1", "Een")), "2")
        assertEquals("2\n2\t123\tTwee\n3\t123\tDrie\n1\t123\tEen\n", s)
    }

    @Test fun noActiveRouteGivesEmptyFirstLine() {
        val s = WatchRoutes.encode(listOf(item("1", "Een")), "")
        assertEquals("\n1\t123\tEen\n", s)
    }

    @Test fun unknownActiveIdIsDropped() {
        assertEquals("\n1\t123\tEen\n", WatchRoutes.encode(listOf(item("1", "Een")), "99"))
    }

    @Test fun targetHasMinusOne() {
        assertEquals("\n5\t-1\tDoel\n", WatchRoutes.encode(listOf(item("5", "Doel", 0.0, true)), ""))
    }

    @Test fun namesAreCleanedAndCut() {
        val s = WatchRoutes.encode(listOf(item("1", "Een\theel\nlange naam die niet past")), "")
        assertEquals("\n1\t123\tEen heel lange naam\n", s)
    }

    @Test fun staysWithinLimits() {
        val many = (1..30).map { item("17650000000$it", "Route nummer $it met een lange naam") }
        val s = WatchRoutes.encode(many, "")
        assertTrue(s.toByteArray().size <= WatchRoutes.MAX_BYTES)
        assertTrue(s.trimEnd('\n').split('\n').size - 1 <= WatchRoutes.MAX_ROUTES)
    }
}
