package re.clet.pebblestrava

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.util.Locale

class RideStoreTest {

    @get:Rule val tmp = TemporaryFolder()

    private fun points(n: Int, start: Long = 1_700_000_000_000L): List<RideStore.Trackpoint> =
        // ~11 m per step northwards, 1 s apart
        (0 until n).map { RideStore.Trackpoint(51.0 + it * 0.0001, 4.0, 10.0 + it, start + it * 1000L) }

    @Test fun recordFinishAndReadBack() {
        val store = RideStore(tmp.root)
        val id = 1_700_000_000_000L
        store.begin(id, Constants.SPORT_CYCLING)
        val pts = points(100, id)
        pts.forEach(store::appendPoint)
        store.appendHr(RideStore.HrSample(120, id + 5_000))
        store.appendHr(RideStore.HrSample(140, id + 50_000))

        val data = store.readData(id)
        assertEquals(100, data.points.size)
        assertEquals(2, data.hr.size)
        assertEquals(pts.last().lat, data.points.last().lat, 1e-7)

        val dist = distanceOf(data.points)
        assertEquals(99 * 11.12, dist, 5.0)
        assertEquals(99L, movingDurationS(data.points))
        assertEquals(130, avgHrOf(data.hr))

        store.finish(id, "Gent Morning Ride", dist, 99, 130)
        val r = store.load(id)!!
        assertEquals(RideStore.STATE_DONE, r.state)
        assertEquals("Gent Morning Ride", r.name)
        assertNull(store.findRecording())
        assertEquals(1, store.list().size)
    }

    @Test fun processDeathKeepsDataAndStateForResume() {
        val id = 1_700_000_000_000L
        val first = RideStore(tmp.root)
        first.begin(id, Constants.SPORT_WALKING)
        points(30, id).forEach(first::appendPoint)
        first.saveState(id, Constants.STATUS_PAUSED, 29_000L, id)
        // Simulate a kill: no closeWriter(), no finish(). Half-written last line on top.
        File(tmp.root, "$id.csv").appendText("p,1700000031000,51.00")

        val second = RideStore(tmp.root)          // fresh instance = restarted process
        val rec = second.findRecording()
        assertNotNull(rec)
        assertEquals(Constants.SPORT_WALKING, rec!!.sport)
        assertEquals(Constants.STATUS_PAUSED, rec.workoutState)
        assertEquals(29_000L, rec.accumulatedElapsedMs)
        assertEquals(30, second.readData(id).points.size)   // broken line skipped

        second.reopen(id)
        second.appendPoint(RideStore.Trackpoint(52.0, 4.0, 0.0, id + 40_000))
        second.closeWriter()
        // The first point after resuming must not be glued onto the broken line.
        assertEquals(31, second.readData(id).points.size)
    }

    @Test fun interruptedRideGetsStats() {
        val store = RideStore(tmp.root)
        val id = 1_700_000_000_000L
        store.begin(id, Constants.SPORT_RUNNING)
        points(61, id).forEach(store::appendPoint)
        store.markInterrupted(id)
        val r = store.load(id)!!
        assertEquals(RideStore.STATE_INTERRUPTED, r.state)
        assertEquals(60L, r.durationS)
        assertTrue(r.distanceM > 600)
    }

    @Test fun deleteRemovesFiles() {
        val store = RideStore(tmp.root)
        store.begin(1L, Constants.SPORT_CYCLING)
        store.delete(1L)
        assertTrue(store.list().isEmpty())
        assertFalse(File(tmp.root, "1.csv").exists())
    }

    @Test fun gpxUsesDotsAndMatchesHr() {
        val default = Locale.getDefault()
        try {
            Locale.setDefault(Locale("nl", "BE"))   // comma decimal locale
            val id = 1_700_000_000_000L
            val pts = points(3, id)
            val hr = listOf(RideStore.HrSample(150, id + 1_000), RideStore.HrSample(90, id - 100_000))
            val gpx = GpxBuilder.build("A & B <test>", Constants.SPORT_CYCLING,
                GpxBuilder.desc(1234.5, 3700, 150, false), pts, hr)
            assertTrue(gpx.contains("lat=\"51.0000000\" lon=\"4.0000000\""))
            assertTrue(gpx.contains("<ele>10.0</ele>"))
            assertTrue(gpx.contains("1.23 km"))
            assertTrue(gpx.contains("A &amp; B &lt;test&gt;"))
            assertEquals(3, Regex("<gpxtpx:hr>150</gpxtpx:hr>").findAll(gpx).count())
            assertFalse(gpx.contains("<gpxtpx:hr>90"))
            assertFalse(Regex("\\d,\\d").containsMatchIn(gpx))
        } finally {
            Locale.setDefault(default)
        }
    }
}
