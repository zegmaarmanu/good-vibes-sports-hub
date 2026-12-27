package re.clet.pebblestrava

import kotlin.math.cos
import kotlin.math.hypot

/**
 * The saved routes as the watch's route menu needs them (message key ROUTES, a C string):
 *
 *   <active id>\n
 *   <id>\t<km x10, or -1 for a target>\t<name>\t<kind>\t<junctions>\t<stops>\t<ascent m>\t<refs>\n
 *
 * one line per route. kind: T target, N over a junction network, R other route; an L after N or R
 * means a loop (ends where it starts). refs: the junction numbers in order, space separated, cut
 * with "..." when long. Watch apps before 2.13.0-beta.7 read only the first three fields.
 * Since 2.13.0-beta.10 a route without junctions adds a ninth field, its shape: up to SHAPE_MAX
 * points, north up, two characters each ('0' + x, '0' + y, 0..63, y down), for the little map
 * on the watch. Older watch apps skip it.
 *
 * The active route comes first, then the newest. Names are cut to NAME_MAX characters and
 * the whole text stays under MAX_BYTES so it fits in one AppMessage with the status answer.
 * The watch sends the chosen id back with CMD_START (ROUTE_PICK, "" = no route), or with
 * CMD_ROUTE when the rider switches route during a ride.
 */
object WatchRoutes {
    const val MAX_ROUTES = 10
    const val NAME_MAX = 32
    const val REFS_MAX = 60
    const val SHAPE_MAX = 32
    const val GRID = 63
    const val MAX_BYTES = 1400   // the watch inbox is 2048 bytes, shared with the status answer

    data class Item(val id: String, val name: String, val distanceM: Double, val isTarget: Boolean,
                    val refs: List<String> = emptyList(), val stops: Int = 0, val ascentM: Int = 0,
                    val loop: Boolean = false, val shape: String = "")

    fun encode(routes: List<Item>, activeId: String): String {
        val active = routes.firstOrNull { it.id == activeId }
        val ordered = listOfNotNull(active) + routes.filter { it.id != activeId }
        val sb = StringBuilder(if (active != null) activeId else "").append('\n')
        var n = 0
        for (r in ordered) {
            if (n >= MAX_ROUTES) break
            val name = clean(r.name).ifEmpty { "Route" }.take(NAME_MAX).trim()
            val km10 = if (r.isTarget) -1 else Math.round(r.distanceM / 100.0).toInt()
            val kind = when {
                r.isTarget -> "T"
                r.refs.isNotEmpty() -> "N"
                else -> "R"
            } + if (r.loop && !r.isTarget) "L" else ""
            val base = "${clean(r.id)}\t$km10\t$name\t$kind\t${r.refs.size}\t${r.stops}\t${r.ascentM}\t${refs(r.refs)}"
            val withShape = base + (if (r.shape.isNotEmpty() && r.refs.isEmpty() && !r.isTarget) "\t${r.shape}" else "") + "\n"
            // Short of room: the route without its little map rather than no route.
            val line = if (fits(sb, withShape)) withShape else base + "\n"
            if (!fits(sb, line)) break
            sb.append(line)
            n++
        }
        return sb.toString()
    }

    private fun fits(sb: StringBuilder, line: String) =
        (sb.toString() + line).toByteArray(Charsets.UTF_8).size <= MAX_BYTES

    fun fromStore(routes: List<RouteStore.Route>): List<Item> = routes.map {
        val p = it.points
        val loop = p.size > 2 && haversine(p.first().lat, p.first().lon, p.last().lat, p.last().lon) < 300.0
        Item(it.id, it.name, it.distanceM, p.size == 1, it.nodes.map { n -> n.ref }, it.stops.size, ascentM(p), loop,
            if (it.nodes.isEmpty() && p.size > 1) shape(p) else "")
    }

    /** The route's outline for the watch: simplified to at most SHAPE_MAX points, scaled to fit. */
    fun shape(p: List<Navigator.GeoPoint>): String {
        if (p.size < 2) return ""
        val lat0 = Math.toRadians(p.sumOf { it.lat } / p.size)
        val xy = p.map { Pair(it.lon * cos(lat0) * 111_320.0, it.lat * 111_320.0) }
        // The smallest tolerance that leaves few enough points.
        var lo = 0.0
        var hi = 50_000.0
        var keep = simplify(xy, hi)
        repeat(30) {
            val mid = (lo + hi) / 2
            val k = simplify(xy, mid)
            if (k.size <= SHAPE_MAX) { keep = k; hi = mid } else lo = mid
        }
        val pts = keep.map { xy[it] }
        val minX = pts.minOf { it.first }; val maxX = pts.maxOf { it.first }
        val minY = pts.minOf { it.second }; val maxY = pts.maxOf { it.second }
        val span = maxOf(maxX - minX, maxY - minY)
        if (span < 1.0) return ""
        val k = GRID / span
        val offX = (GRID - (maxX - minX) * k) / 2
        val offY = (GRID - (maxY - minY) * k) / 2
        val sb = StringBuilder()
        var last = ""
        for ((x, y) in pts) {
            val gx = Math.round(offX + (x - minX) * k).toInt().coerceIn(0, GRID)
            val gy = Math.round(offY + (maxY - y) * k).toInt().coerceIn(0, GRID)
            val c = "${'0' + gx}${'0' + gy}"
            if (c != last) sb.append(c)
            last = c
        }
        return if (sb.length >= 4) sb.toString() else ""
    }

    /** Douglas-Peucker: indexes of the points to keep. */
    private fun simplify(xy: List<Pair<Double, Double>>, tol: Double): List<Int> {
        val keep = BooleanArray(xy.size)
        keep[0] = true; keep[xy.size - 1] = true
        val stack = ArrayDeque<Pair<Int, Int>>().apply { add(Pair(0, xy.size - 1)) }
        while (stack.isNotEmpty()) {
            val (a, b) = stack.removeLast()
            var best = -1
            var bestD = tol
            for (i in a + 1 until b) {
                val d = segDist(xy[i], xy[a], xy[b])
                if (d > bestD) { bestD = d; best = i }
            }
            if (best >= 0) { keep[best] = true; stack.add(Pair(a, best)); stack.add(Pair(best, b)) }
        }
        return keep.indices.filter { keep[it] }
    }

    private fun segDist(p: Pair<Double, Double>, a: Pair<Double, Double>, b: Pair<Double, Double>): Double {
        val dx = b.first - a.first
        val dy = b.second - a.second
        val len = dx * dx + dy * dy
        val t = if (len == 0.0) 0.0 else (((p.first - a.first) * dx + (p.second - a.second) * dy) / len).coerceIn(0.0, 1.0)
        return hypot(p.first - a.first - t * dx, p.second - a.second - t * dy)
    }

    /** Metres climbed; ups and downs under 5 m (noise in the heights) are left out. */
    fun ascentM(p: List<Navigator.GeoPoint>): Int {
        if (p.size < 2 || p.all { it.ele == 0.0 }) return 0
        var up = 0.0
        var base = p[0].ele
        for (pt in p) {
            if (pt.ele - base >= 5.0) { up += pt.ele - base; base = pt.ele }
            else if (pt.ele < base) base = pt.ele
        }
        return Math.round(up).toInt()
    }

    /** The junction numbers, space separated, cut at a whole number with "..." when too long. */
    fun refs(refs: List<String>): String {
        val sb = StringBuilder()
        for ((i, r) in refs.withIndex()) {
            val add = (if (i > 0) " " else "") + clean(r).replace(' ', '-')
            if (sb.length + add.length > REFS_MAX - 4) { sb.append(" ..."); break }
            sb.append(add)
        }
        return sb.toString()
    }

    private fun clean(s: String) = s.replace('\t', ' ').replace('\n', ' ').replace('\r', ' ')
}
