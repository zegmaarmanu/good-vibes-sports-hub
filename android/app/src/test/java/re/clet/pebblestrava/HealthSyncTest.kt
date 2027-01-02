package re.clet.pebblestrava

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class HealthSyncTest {
    private val min = 60_000L
    private val now = 1_000 * min
    private fun due(on: Boolean = true, recording: Boolean = false, watchOpen: Boolean = false,
                    sync: Long = now - 31 * min, tried: Long = 0L) =
        HealthSync.dueOnOpen(on, recording, watchOpen, sync, tried, now)

    @Test fun fetchesWhenTheAppOpensAfterHalfAnHour() {
        assertTrue(due())
        assertTrue(due(sync = 0L))                       // never fetched yet
    }

    @Test fun notTooOftenAndNotInTheWay() {
        assertFalse(due(sync = now - 10 * min))          // fetched ten minutes ago
        assertFalse(due(tried = now - 10 * min))         // tried ten minutes ago, watch out of reach
        assertFalse(due(recording = true))               // an activity is running
        assertFalse(due(watchOpen = true))               // the watch app is open: it sent already
        assertFalse(due(on = false))                     // switched off
    }
}
