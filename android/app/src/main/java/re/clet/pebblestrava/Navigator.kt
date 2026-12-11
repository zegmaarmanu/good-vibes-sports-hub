package re.clet.pebblestrava

import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.roundToInt

/**
 * Follows a route: given GPS positions, works out where we are on the route and what
 * the watch should show (arrow bearing, distance to the next turn and to the end,
 * off-route). All maths in a local flat projection around the route start, which is
 * accurate enough for routes of a few hundred km.
 *
 * Pure Kotlin (no Android types) so it can be unit-tested on the JVM.
 */
class Navigator(rawPoints: List<GeoPoint>) : Guide {

    data class GeoPoint(val lat: Double, val lon: Double, val ele: Double = 0.0)

    data class Turn(val index: Int, val direction: Int)   // direction: -1 left, +1 right

    data class Guidance(
        val state: Int,          // Constants.NAV_*
        val bearingDeg: Int,     // 0..359, direction to steer to (absolute, from north)
        val distTurnM: Int,      // distance to the next turn, -1 = no turn ahead
        val turnDir: Int,        // -1 left, +1 right, 0 none
        val distEndM: Int,       // distance left along the route
        val offDistM: Int,       // distance from the route
    )

    companion object {
        const val SIMPLIFY_TOLERANCE_M = 8.0
        const val TURN_ANGLE_DEG = 35.0
        const val LOOKAHEAD_M = 30.0
        const val OFF_ROUTE_M = 40.0
        const val BACK_ON_ROUTE_M = 25.0
        const val FINISH_M = 25.0
        private const val R = 6_371_000.0
    }

    val points: List<GeoPoint>
    val turns: List<Turn>
    val totalM: Double

    private val lat0: Double
    private val lon0: Double
    private val kx: Double
    private val ky = Math.toRadians(1.0) * R
    private val xs: DoubleArray
    private val ys: DoubleArray
    private val cum: DoubleArray

    private var lastSeg = -1
    private var offRoute = false
    private var lastProgress = 0.0
    private var lastPx = 0.0
    private var lastPy = 0.0

    init {
        require(rawPoints.size >= 2) { "A route needs at least 2 points" }
        lat0 = rawPoints[0].lat
        lon0 = rawPoints[0].lon
        kx = Math.toRadians(1.0) * R * cos(Math.toRadians(lat0))
        points = simplify(rawPoints, SIMPLIFY_TOLERANCE_M)
        xs = DoubleArray(points.size) { (points[it].lon - lon0) * kx }
        ys = DoubleArray(points.size) { (points[it].lat - lat0) * ky }
        cum = DoubleArray(points.size)
        for (i in 1 until points.size) cum[i] = cum[i - 1] + hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1])
        totalM = cum.last()
        turns = findTurns()
    }

    private fun x(p: GeoPoint) = (p.lon - lon0) * kx
    private fun y(p: GeoPoint) = (p.lat - lat0) * ky

    // === Simplification (Douglas-Peucker) ===

    private fun simplify(pts: List<GeoPoint>, tol: Double): List<GeoPoint> {
        // Drop exact duplicates first: they break the segment maths.
        val clean = pts.filterIndexed { i, p -> i == 0 || p.lat != pts[i - 1].lat || p.lon != pts[i - 1].lon }
        if (clean.size < 3) return clean
        val keep = BooleanArray(clean.size)
        keep[0] = true; keep[clean.size - 1] = true
        val stack = ArrayDeque<Pair<Int, Int>>()
        stack.addLast(0 to clean.size - 1)
        while (stack.isNotEmpty()) {
            val (a, b) = stack.removeLast()
            var maxD = 0.0; var idx = -1
            for (i in a + 1 until b) {
                val d = segDist(x(clean[i]), y(clean[i]), x(clean[a]), y(clean[a]), x(clean[b]), y(clean[b])).first
                if (d > maxD) { maxD = d; idx = i }
            }
            if (idx >= 0 && maxD > tol) {
                keep[idx] = true
                stack.addLast(a to idx); stack.addLast(idx to b)
            }
        }
        return clean.filterIndexed { i, _ -> keep[i] }
    }

    /** Distance from (px,py) to segment a-b, and the projection fraction t (0..1). */
    private fun segDist(px: Double, py: Double, ax: Double, ay: Double, bx: Double, by: Double): Pair<Double, Double> {
        val dx = bx - ax; val dy = by - ay
        val len2 = dx * dx + dy * dy
        val t = if (len2 == 0.0) 0.0 else (((px - ax) * dx + (py - ay) * dy) / len2).coerceIn(0.0, 1.0)
        return hypot(px - (ax + t * dx), py - (ay + t * dy)) to t
    }

    // === Turns ===

    private fun headingDeg(dx: Double, dy: Double): Double =
        (Math.toDegrees(atan2(dx, dy)) + 360.0) % 360.0

    private fun findTurns(): List<Turn> {
        val out = mutableListOf<Turn>()
        for (i in 1 until points.size - 1) {
            val h1 = headingDeg(xs[i] - xs[i - 1], ys[i] - ys[i - 1])
            val h2 = headingDeg(xs[i + 1] - xs[i], ys[i + 1] - ys[i])
            var delta = h2 - h1
            if (delta > 180) delta -= 360
            if (delta < -180) delta += 360
            if (abs(delta) >= TURN_ANGLE_DEG) out.add(Turn(i, if (delta > 0) 1 else -1))
        }
        return out
    }

    // === Following ===

    /** Position along the route (metres from the start) for a point at (x,y) on segment s, fraction t. */
    private fun progressAt(s: Int, t: Double) = cum[s] + t * (cum[s + 1] - cum[s])

    private fun pointAtProgress(m: Double): Pair<Double, Double> {
        if (m <= 0) return xs[0] to ys[0]
        if (m >= totalM) return xs.last() to ys.last()
        var s = 0
        while (s < points.size - 2 && cum[s + 1] < m) s++
        val segLen = cum[s + 1] - cum[s]
        val t = if (segLen == 0.0) 0.0 else (m - cum[s]) / segLen
        return (xs[s] + t * (xs[s + 1] - xs[s])) to (ys[s] + t * (ys[s + 1] - ys[s]))
    }

    /**
     * The piece of route around the last position from [update], for the map on the watch:
     * points in metres relative to that position (x east, y north), from [behindM] before
     * to [aheadM] after the current spot on the route. At most [maxPoints] points.
     */
    override fun localPath(behindM: Double, aheadM: Double, maxPoints: Int): List<Pair<Int, Int>> {
        val from = (lastProgress - behindM).coerceAtLeast(0.0)
        val to = (lastProgress + aheadM).coerceAtMost(totalM)
        val out = mutableListOf<Pair<Double, Double>>()
        out.add(pointAtProgress(from))
        for (i in points.indices) if (cum[i] > from && cum[i] < to) out.add(xs[i] to ys[i])
        out.add(pointAtProgress(to))
        // Too many points (a twisty piece): keep every n-th, always the last one.
        val step = (out.size + maxPoints - 2) / (maxPoints - 1)
        val kept = if (step <= 1) out else out.filterIndexed { i, _ -> i % step == 0 || i == out.size - 1 }
        return kept.map { (x, y) ->
            (x - lastPx).roundToInt().coerceIn(-30000, 30000) to (y - lastPy).roundToInt().coerceIn(-30000, 30000)
        }
    }

    override fun update(lat: Double, lon: Double): Guidance {
        val px = (lon - lon0) * kx
        val py = (lat - lat0) * ky

        // Search near the last known segment first (keeps loops and out-and-back
        // routes on the right leg); fall back to the whole route when that fails.
        fun search(from: Int, to: Int): Triple<Int, Double, Double> {
            var best = -1; var bestD = Double.MAX_VALUE; var bestT = 0.0
            for (s in from.coerceAtLeast(0)..to.coerceAtMost(points.size - 2)) {
                val (d, t) = segDist(px, py, xs[s], ys[s], xs[s + 1], ys[s + 1])
                if (d < bestD - 0.01) { bestD = d; best = s; bestT = t }
            }
            return Triple(best, bestD, bestT)
        }
        var (seg, dist, t) = if (lastSeg >= 0) search(lastSeg - 3, lastSeg + 40) else search(0, points.size - 2)
        if (lastSeg < 0 || dist > OFF_ROUTE_M) {
            val global = search(0, points.size - 2)
            if (global.second < dist - 5) { seg = global.first; dist = global.second; t = global.third }
        }
        lastSeg = seg

        offRoute = if (offRoute) dist > BACK_ON_ROUTE_M else dist > OFF_ROUTE_M
        val progress = progressAt(seg, t)
        lastProgress = progress; lastPx = px; lastPy = py
        val remaining = (totalM - progress).coerceAtLeast(0.0)

        val distToLast = hypot(px - xs.last(), py - ys.last())
        val finished = remaining < FINISH_M && distToLast < FINISH_M * 2

        val target = if (offRoute) {
            // Steer back to the closest point on the route.
            val cx = xs[seg] + t * (xs[seg + 1] - xs[seg])
            val cy = ys[seg] + t * (ys[seg + 1] - ys[seg])
            cx to cy
        } else {
            pointAtProgress(progress + LOOKAHEAD_M)
        }
        val bearing = headingDeg(target.first - px, target.second - py).roundToInt() % 360

        val next = turns.firstOrNull { cum[it.index] > progress + 3.0 }
        val distTurn = next?.let { (cum[it.index] - progress).roundToInt() } ?: -1

        return Guidance(
            state = when { finished -> Constants.NAV_FINISHED; offRoute -> Constants.NAV_OFF_ROUTE; else -> Constants.NAV_ON_ROUTE },
            bearingDeg = bearing,
            distTurnM = distTurn,
            turnDir = next?.direction ?: 0,
            distEndM = remaining.roundToInt(),
            offDistM = dist.roundToInt(),
        )
    }
}

/** Reads track or route points from GPX text (trkpt first, otherwise rtept). */
object GpxParser {
    data class Parsed(val name: String, val points: List<Navigator.GeoPoint>)

    private val ptRe = Regex("<(trkpt|rtept)\\b([^>]*?)(/>|>(.*?)</\\1>)", RegexOption.DOT_MATCHES_ALL)
    private val latRe = Regex("\\blat\\s*=\\s*[\"']([-0-9.eE+]+)[\"']")
    private val lonRe = Regex("\\blon\\s*=\\s*[\"']([-0-9.eE+]+)[\"']")
    private val eleRe = Regex("<ele>\\s*([-0-9.eE+]+)\\s*</ele>")
    private val nameRe = Regex("<name>\\s*(?:<!\\[CDATA\\[)?(.*?)(?:]]>)?\\s*</name>", RegexOption.DOT_MATCHES_ALL)

    fun parse(gpx: String): Parsed {
        val all = ptRe.findAll(gpx).toList()
        val kind = if (all.any { it.groupValues[1] == "trkpt" }) "trkpt" else "rtept"
        val pts = all.filter { it.groupValues[1] == kind }.mapNotNull { m ->
            val attrs = m.groupValues[2]
            val lat = latRe.find(attrs)?.groupValues?.get(1)?.toDoubleOrNull() ?: return@mapNotNull null
            val lon = lonRe.find(attrs)?.groupValues?.get(1)?.toDoubleOrNull() ?: return@mapNotNull null
            val ele = eleRe.find(m.groupValues[4])?.groupValues?.get(1)?.toDoubleOrNull() ?: 0.0
            Navigator.GeoPoint(lat, lon, ele)
        }
        val name = nameRe.find(gpx)?.groupValues?.get(1)?.trim()?.let(::unescape).orEmpty()
        return Parsed(name, pts)
    }

    private fun unescape(s: String) = s.replace("&lt;", "<").replace("&gt;", ">")
        .replace("&quot;", "\"").replace("&apos;", "'").replace("&amp;", "&")
}

/** Length of a polyline in metres. */
fun routeLengthM(pts: List<Navigator.GeoPoint>): Double {
    var d = 0.0
    for (i in 1 until pts.size) d += haversine(pts[i - 1].lat, pts[i - 1].lon, pts[i].lat, pts[i].lon)
    return d
}
