package re.clet.pebblestrava

import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.roundToInt

/** What the GPS service needs from a guide: a route (Navigator) or a single target point. */
interface Guide {
    fun update(lat: Double, lon: Double): Navigator.Guidance
    fun localPath(behindM: Double = 200.0, aheadM: Double = 1500.0, maxPoints: Int = 60): List<Pair<Int, Int>>
}

/**
 * "As the crow flies" to one point, without a route: direction and distance to the
 * target, for the compass on the watch. The map shows a straight line to it.
 */
class TargetNavigator(private val target: Navigator.GeoPoint) : Guide {

    companion object {
        const val ARRIVED_M = 20.0
        /** turnDir value that tells the watch this is a target, not a route. */
        const val TARGET_FLAG = 2
        private const val R = 6_371_000.0
        private const val MAX_XY = 30_000   // int16 on the watch
    }

    private var dx = 0.0   // metres east of the rider
    private var dy = 0.0   // metres north of the rider

    override fun update(lat: Double, lon: Double): Navigator.Guidance {
        dx = Math.toRadians(target.lon - lon) * R * cos(Math.toRadians((lat + target.lat) / 2))
        dy = Math.toRadians(target.lat - lat) * R
        val dist = hypot(dx, dy)
        val bearing = ((Math.toDegrees(atan2(dx, dy)) + 360) % 360).roundToInt() % 360
        return Navigator.Guidance(
            state = if (dist < ARRIVED_M) Constants.NAV_FINISHED else Constants.NAV_ON_ROUTE,
            bearingDeg = bearing, distTurnM = -1, turnDir = TARGET_FLAG,
            distEndM = dist.roundToInt(), offDistM = 0,
        )
    }

    override fun localPath(behindM: Double, aheadM: Double, maxPoints: Int): List<Pair<Int, Int>> {
        val d = hypot(dx, dy)
        val k = if (d > MAX_XY) MAX_XY / d else 1.0
        return listOf(0 to 0, (dx * k).roundToInt() to (dy * k).roundToInt())
    }
}
