package re.clet.pebblestrava

import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.roundToInt

/**
 * Keeps track of the next stop (café, coffee, food or an own stop) chosen in the planner.
 * The stops come from the site with their distance along the route; scale corrects for the
 * phone measuring the route a little shorter (simplified line), as in NodeTracker.
 *
 * - NEAR once, when the stop is NEAR_M or less away.
 * - ARRIVED once, when the rider is within HERE_M of it in a straight line.
 * - A stop the rider has arrived at stays the current one until they are LEAVE_M away again,
 *   so the phone can pause the ride while they stand there (here = true).
 * - A stop the rider passes on the route without coming within HERE_M (skipped) counts as
 *   passed once they are LEAVE_M beyond it.
 */
class StopTracker(private val stops: List<RouteStore.Stop>, private val scale: Double = 1.0) {

    data class Info(
        val name: String,       // stop to ride to, "" = all stops passed
        val kind: String,
        val distM: Int,         // along the route when on it and the stop is ahead, else straight
        val bearingDeg: Int,    // straight direction to the stop, from north
        val here: Boolean,      // within HERE_M of the stop
        val index: Int,
        val count: Int,
    )

    var index = 0
        private set
    private var nearSaid = -1     // index of the last stop NEAR was given for
    private var arrived = -1      // index of the last stop the rider arrived at

    /** The event this update brought, if any: ALERT_NEAR or ALERT_ARRIVED, else 0. */
    var alert = 0
        private set

    fun update(progressM: Double, onRoute: Boolean, lat: Double, lon: Double): Info {
        alert = 0
        while (index < stops.size) {
            val s = stops[index]
            val straight = straightM(lat, lon, s)
            val beyond = onRoute && progressM > s.atM * scale + LEAVE_M
            val left = arrived == index && straight > LEAVE_M
            if (!(left || (beyond && straight > HERE_M))) break
            index++
        }
        if (index >= stops.size) return Info("", "", 0, 0, false, stops.size, stops.size)
        val s = stops[index]
        val straight = straightM(lat, lon, s)
        val along = s.atM * scale - progressM
        val dist = if (onRoute && along > straight) along else straight
        val here = straight <= HERE_M
        if (here && arrived != index) {
            arrived = index
            nearSaid = index
            alert = ALERT_ARRIVED
        } else if (!here && dist <= NEAR_M && nearSaid != index) {
            nearSaid = index
            alert = ALERT_NEAR
        }
        return Info(s.name, s.kind, dist.roundToInt(), bearing(lat, lon, s), here, index, stops.size)
    }

    private fun straightM(lat: Double, lon: Double, s: RouteStore.Stop): Double {
        val kx = cos(Math.toRadians(lat)) * M_PER_DEG
        return hypot((s.lon - lon) * kx, (s.lat - lat) * M_PER_DEG)
    }

    private fun bearing(lat: Double, lon: Double, s: RouteStore.Stop): Int {
        val dx = (s.lon - lon) * cos(Math.toRadians(lat))
        val dy = s.lat - lat
        return ((Math.toDegrees(atan2(dx, dy)) + 360.0) % 360.0).roundToInt() % 360
    }

    companion object {
        const val NEAR_M = 500.0
        const val HERE_M = 50.0
        const val LEAVE_M = 120.0
        private const val M_PER_DEG = 111_195.0

        // NAV_STOP_ALERT values (phone -> watch), must match the watch C defines.
        const val ALERT_NEAR = 1
        const val ALERT_ARRIVED = 2
        const val ALERT_PAUSED = 3
        const val ALERT_RESUMED = 4
    }
}
