package re.clet.pebblestrava

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ScreenSetsTest {
    private val old = WatchScreens.DEFAULT.copy(light = true).toJson()

    @Test fun firstTimeMakesASetPerSportFromTheOldScreens() {
        val s = ScreenSets.fromJson(null, old)
        assertEquals(listOf("Fietsen", "Lopen", "Wandelen"), s.sets.map { it.name })
        assertEquals(listOf(Constants.SPORT_CYCLING, Constants.SPORT_RUNNING, Constants.SPORT_WALKING), s.sets.map { it.sport })
        assertTrue(s.sets.all { it.screens.pages == WatchScreens.DEFAULT.pages && it.screens.light })
    }

    @Test fun roundTripAndSportChoice() {
        val s = ScreenSets.fromJson(null, old)
            .withActive(1).withCurrent(WatchScreens.DEFAULT.copy(pages = listOf(WatchScreens.Page(1, listOf(3, 0, 0, 0))), light = true))
            .added("Training\tlopen", Constants.SPORT_RUNNING)
        val back = ScreenSets.fromJson(s.toJson(), null)
        assertEquals(4, back.sets.size)
        assertEquals("Training lopen", back.current.name)
        assertEquals(1, back.sets[1].screens.pages.size)
        assertEquals(1, back.indexForSport(Constants.SPORT_RUNNING))     // the first set for running
        assertEquals(2, back.indexForSport(Constants.SPORT_WALKING))
        assertEquals(3, back.withActive(3).indexForSport(99))              // no set for it: keep the active one
    }

    @Test fun lightIsTheSameForEverySet() {
        val s = ScreenSets.fromJson(null, old).withCurrent(WatchScreens.DEFAULT.copy(light = false))
        assertTrue(s.sets.none { it.screens.light })
        assertTrue(s.withLight(true).sets.all { it.screens.light })
    }

    @Test fun removingKeepsTheActiveSetPointingRight() {
        val s = ScreenSets.fromJson(null, old).withActive(2)
        assertEquals("Wandelen", s.removed(0).current.name)
        assertEquals("Fietsen", s.removed(2).current.name)
        assertEquals(1, ScreenSets(listOf(s.sets[0]), 0).removed(0).sets.size)   // the last set stays
    }

    @Test fun watchTextHasTheActiveIndexAndTheNames() {
        val s = ScreenSets.fromJson(null, old).withActive(1)
        assertEquals("1\tFietsen\tLopen\tWandelen", s.watchText())
        assertEquals(ScreenSets.NAME_MAX, ScreenSets.cleanName("x".repeat(40)).length)
    }
}
