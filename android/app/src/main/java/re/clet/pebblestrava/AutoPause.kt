package re.clet.pebblestrava

import kotlin.math.cos
import kotlin.math.hypot

/**
 * Pauses the ride at a stop and starts it again when the rider leaves.
 *
 * - Pause: STILL_MS standing still (speed under STILL_SPEED) within StopTracker.HERE_M of a
 *   stop. Once per stop: after riding on from a stop it does not pause there again.
 * - Resume: only a pause this class made. The rider is RESUME_M or more from where the ride
 *   paused, with a good fix (indoors the GPS wanders, so a poor fix never resumes).
 * A pause or resume from the watch's buttons always wins: forget() drops the automatic pause.
 */
class AutoPause(private val stillMs: Long = STILL_MS) {

    var pausedLat = Double.NaN
        private set
    var pausedLon = Double.NaN
        private set
    val isPaused get() = !pausedLat.isNaN()

    private var stillSince = -1L   // -1 = not standing still at a stop
    private var doneIndex = -1    // stop already paused at

    /** While recording. stopIndex: the stop the rider is at (StopTracker here), else -1. True = pause now. */
    fun onActive(nowMs: Long, stopIndex: Int, speedMs: Float, lat: Double, lon: Double): Boolean {
        if (stopIndex < 0 || stopIndex == doneIndex || speedMs > STILL_SPEED) { stillSince = -1L; return false }
        if (stillSince < 0L) stillSince = nowMs
        if (nowMs - stillSince < stillMs) return false
        stillSince = -1L
        doneIndex = stopIndex
        pausedLat = lat
        pausedLon = lon
        return true
    }

    /** While paused. accuracyM: the fix's accuracy (or a large number when unknown). True = resume now. */
    fun onPaused(lat: Double, lon: Double, accuracyM: Float): Boolean {
        if (!isPaused || accuracyM > RESUME_ACCURACY) return false
        val kx = cos(Math.toRadians(lat)) * M_PER_DEG
        if (hypot((lon - pausedLon) * kx, (lat - pausedLat) * M_PER_DEG) < RESUME_M) return false
        forget()
        return true
    }

    /** The rider paused or resumed by hand: the automatic pause no longer applies. */
    fun forget() {
        pausedLat = Double.NaN
        pausedLon = Double.NaN
        stillSince = -1L
    }

    /** A new ride. */
    fun reset() {
        forget()
        doneIndex = -1
    }

    companion object {
        const val STILL_MS = 60_000L
        const val STILL_SPEED = 1.0f        // m/s
        const val RESUME_M = 40.0
        const val RESUME_ACCURACY = 25f
        private const val M_PER_DEG = 111_195.0
    }
}
