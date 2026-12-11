package re.clet.pebblestrava

import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.roundToInt

/**
 * Keeps track of the next junction (knooppunt) on a route. The junctions come from the site
 * with their distance along the route; scale corrects for the phone measuring the route a
 * little shorter (simplified line). A junction counts as reached REACH_M before it along the
 * route, or within REACH_M in a straight line (off the route). Then the next one is shown.
 */
class NodeTracker(private val nodes: List<RouteStore.Node>, private val scale: Double = 1.0) {

    data class Info(
        val ref: String,        // junction to ride to, "" = all junctions passed
        val nextRef: String,    // the one after it, "" = none
        val distM: Int,         // along the route when on it, else straight
        val bearingDeg: Int,    // straight direction to the junction, from north
        val index: Int,         // 0-based position of ref in the list
        val count: Int,
    )

    var index = 0
        private set

    /** progressM: metres ridden along the route (Navigator), onRoute: the rider is on it. */
    fun update(progressM: Double, onRoute: Boolean, lat: Double, lon: Double): Info {
        while (index < nodes.size) {
            val n = nodes[index]
            val straight = straightM(lat, lon, n)
            val reached = (onRoute && progressM >= n.atM * scale - REACH_M) || straight <= REACH_M
            if (!reached) break
            index++
        }
        if (index >= nodes.size) return Info("", "", 0, 0, nodes.size, nodes.size)
        val n = nodes[index]
        val straight = straightM(lat, lon, n)
        val along = n.atM * scale - progressM
        val dist = if (onRoute && along > 0) along else straight
        return Info(n.ref, nodes.getOrNull(index + 1)?.ref ?: "", dist.roundToInt(),
            bearing(lat, lon, n), index, nodes.size)
    }

    private fun straightM(lat: Double, lon: Double, n: RouteStore.Node): Double {
        val kx = cos(Math.toRadians(lat)) * M_PER_DEG
        return hypot((n.lon - lon) * kx, (n.lat - lat) * M_PER_DEG)
    }

    private fun bearing(lat: Double, lon: Double, n: RouteStore.Node): Int {
        val dx = (n.lon - lon) * cos(Math.toRadians(lat))
        val dy = n.lat - lat
        return ((Math.toDegrees(atan2(dx, dy)) + 360.0) % 360.0).roundToInt() % 360
    }

    companion object {
        const val REACH_M = 20.0
        private const val M_PER_DEG = 111_195.0
    }
}
