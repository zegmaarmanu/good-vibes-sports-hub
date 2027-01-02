package re.clet.pebblestrava

import java.util.Calendar
import kotlin.math.roundToInt

/**
 * What the phone knows about the activity right now, for the live screen in the app: the same
 * numbers the watch gets. GpsService fills it in; LiveActivity reads it every second.
 */
object LiveRide {
    @Volatile var state = Constants.STATUS_NONE
    @Volatile var sport = Constants.SPORT_CYCLING
    @Volatile var distM = 0
    @Volatile var speedCms = 0
    @Volatile var hr = 0
    @Volatile var lastKmS = 0               // time of the last full km, 0 = none yet
    @Volatile var nav: Navigator.Guidance? = null
    @Volatile var courseDeg = -1            // GPS course while moving, -1 = unknown
    @Volatile var path: List<Pair<Int, Int>> = emptyList()   // metres east/north of the rider
    @Volatile var node: NodeTracker.Info? = null
    @Volatile var stop: StopTracker.Info? = null
    @Volatile var routeName = ""
    @Volatile var elapsed: () -> Long = { 0L }   // ms, from GpsService

    // For the map on the phone: the whole route, every point ridden and the last position.
    @Volatile var route: List<Navigator.GeoPoint> = emptyList(); private set
    @Volatile var routeNodes: List<RouteStore.Node> = emptyList(); private set
    @Volatile var routeStops: List<RouteStore.Stop> = emptyList(); private set
    @Volatile var routeM = 0                // length of the route as guided
    @Volatile var routeVer = 0; private set // goes up with every other route
    @Volatile var pos: Pos? = null; private set
    private val track = ArrayList<Pair<Double, Double>>()
    private var trackVer = 0

    /** at = when it came in (ms); courseDeg -1 = not moving. */
    data class Pos(val lat: Double, val lon: Double, val accuracyM: Float, val courseDeg: Int, val at: Long)

    /** A new route ("" and empty lists: none). One point = a target. */
    fun setRoute(r: RouteStore.Route?, lengthM: Double = 0.0) {
        route = r?.points ?: emptyList(); routeNodes = r?.nodes ?: emptyList(); routeStops = r?.stops ?: emptyList()
        routeM = lengthM.roundToInt()
        routeVer++
    }

    /** A new position. A rough one (network, indoors) never replaces a much better recent one. */
    fun onFix(p: Pos) {
        val old = pos
        if (old != null && p.at - old.at < 15_000 && p.accuracyM > 50 && p.accuracyM > old.accuracyM * 2) return
        pos = p
    }

    @Synchronized fun addTrack(lat: Double, lon: Double) { track.add(lat to lon) }
    @Synchronized private fun clearTrack() { track.clear(); trackVer++ }
    /** The track's version and its points after the first `sent` (all of them for another version). */
    @Synchronized fun trackFrom(ver: Int, sent: Int): Pair<Int, List<Pair<Double, Double>>> =
        trackVer to track.subList(if (ver == trackVer) sent.coerceAtMost(track.size) else 0, track.size).toList()

    /** Where you are on the route, in one line; second = needs attention (off the route, no GPS). */
    fun where(state: Int, nav: Navigator.Guidance?, routeM: Int, pos: Pos?, now: Long): Pair<String, Boolean> {
        val age = if (pos == null) 0 else (now - pos.at) / 1000
        fun t(m: Int) = km(m).let { "${it.first} ${it.second}" }
        return when {
            pos == null -> "Wachten op GPS…" to true
            // Standing still gives no new fixes either: only a silence that began while moving counts.
            state == Constants.STATUS_ACTIVE && pos.courseDeg >= 0 && age > 20 -> "Geen GPS sinds ${time(age)}" to true
            nav == null -> "Geen route gekozen" to false
            nav.state == Constants.NAV_FINISHED -> "Aangekomen" to false
            nav.turnDir == TargetNavigator.TARGET_FLAG -> "Naar je doel: ${t(nav.distEndM)}" to false
            nav.state == Constants.NAV_OFF_ROUTE -> "Naast de route: ${t(nav.offDistM)}" to true
            else -> "Op de route: ${t((routeM - nav.distEndM).coerceAtLeast(0))} van ${t(routeM)}" to false
        }
    }

    private var kmAt = 0                    // last full km passed, and when
    private var kmAtMs = 0L

    /** A new distance: remembers the time of each full km (for "Tempo laatste km"). */
    fun onDistance(d: Int, elapsedMs: Long) {
        if (d < 1000) { kmAt = 0; kmAtMs = 0 }
        else if (d / 1000 > kmAt) {
            lastKmS = ((elapsedMs - kmAtMs) / 1000).toInt()
            kmAt = d / 1000; kmAtMs = elapsedMs
        }
        distM = d
    }

    fun reset() {
        distM = 0; speedCms = 0; lastKmS = 0; kmAt = 0; kmAtMs = 0
        nav = null; path = emptyList(); node = null; stop = null; routeName = ""
        setRoute(null); clearTrack()
    }

    /** One box as text: label above, value big, unit beside it. */
    data class Cell(val label: String, val value: String, val unit: String = "")

    /** Snapshot of the numbers, so a box can be worked out without the live object (tests). */
    data class Snap(
        val distM: Int, val speedCms: Int, val hr: Int, val elapsedS: Long, val lastKmS: Int,
        val nav: Navigator.Guidance?, val node: NodeTracker.Info?, val stop: StopTracker.Info?,
        val maxHr: Int, val pace: Int, val clock: Calendar = Calendar.getInstance(),
    )

    /**
     * A stop chosen in the planner comes before the next junction (12 > café > 34): the junction
     * boxes show the stop until it is passed. Same rule as prv_stop_first on the watch.
     */
    fun stopFirst(s: Snap): Boolean {
        val n = s.node ?: return false
        val st = s.stop ?: return false
        return st.name.isNotEmpty() && (n.ref.isEmpty() || st.distM <= n.distM)
    }

    fun snap(screens: WatchScreens) = Snap(distM, speedCms, hr, elapsed() / 1000, lastKmS, nav, node, stop,
        screens.maxHr, screens.pace)

    private fun two(n: Long) = n.toString().padStart(2, '0')
    fun time(s: Long) = if (s >= 3600) "${s / 3600}:${two(s % 3600 / 60)}:${two(s % 60)}" else "${two(s / 60)}:${two(s % 60)}"
    /** Pace from cm/s: "5:12" min/km, "--:--" when standing still or slower than 30 min/km. */
    fun pace(cms: Int): String {
        if (cms <= 0) return "--:--"
        val s = (100000.0 / cms).roundToInt()
        return if (s >= 1800) "--:--" else "${s / 60}:${two((s % 60).toLong())}"
    }
    fun km(m: Int): Pair<String, String> = if (m < 1000) "$m" to "m" else
        String.format(java.util.Locale.US, if (m < 100_000) "%.2f" else "%.1f", m / 1000.0).replace('.', ',') to "km"
    private fun kmh(cms: Double) = String.format(java.util.Locale.US, "%.1f", cms * 0.036).replace('.', ',')

    fun cell(field: Int, s: Snap): Cell = when (field) {
        1 -> Cell("SNELHEID", kmh(s.speedCms.toDouble()), "km/u")
        2 -> Cell("GEM. SNELHEID", if (s.elapsedS > 0) kmh(s.distM * 100.0 / s.elapsedS) else "0,0", "km/u")
        3 -> Cell("TEMPO", pace(s.speedCms), "/km")
        4 -> km(s.distM).let { Cell("AFSTAND", it.first, it.second) }
        5 -> Cell("TIJD", time(s.elapsedS))
        6 -> Cell("KLOK", "${two(s.clock.get(Calendar.HOUR_OF_DAY).toLong())}:${two(s.clock.get(Calendar.MINUTE).toLong())}")
        7 -> Cell("HARTSLAG", if (s.hr > 0) "${s.hr}" else "--", "bpm")
        8 -> s.nav?.let { km(it.distEndM).let { k -> Cell("TOT HET EINDE", k.first, k.second) } } ?: Cell("TOT HET EINDE", "--")
        9 -> s.nav?.let { g ->
            when {
                g.state == Constants.NAV_OFF_ROUTE -> km(g.offDistM).let { Cell("VAN DE ROUTE", it.first, it.second) }
                g.state == Constants.NAV_FINISHED -> Cell("AANGEKOMEN", "✓")
                g.distTurnM < 0 -> Cell("VOLGENDE AFSLAG", "rechtdoor")
                else -> km(g.distTurnM).let { Cell(if (g.turnDir < 0) "LINKS OVER" else if (g.turnDir > 0) "RECHTS OVER" else "AFSLAG OVER", it.first, it.second) }
            }
        } ?: Cell("VOLGENDE AFSLAG", "--")
        12, 18 -> if (stopFirst(s)) cell(13, s) else s.node?.let { n ->
            if (n.ref.isEmpty()) Cell("KNOOPPUNT", "alle gehad")
            else km(n.distM).let { Cell("NAAR ${n.ref}", it.first, it.second) }
        } ?: Cell("KNOOPPUNT", "--")
        13 -> s.stop?.let { st ->
            if (st.name.isEmpty()) Cell("STOP", "alle gehad") else km(st.distM).let { Cell(st.name.uppercase().take(18), it.first, it.second) }
        } ?: Cell("VOLGENDE STOP", "--")
        14 -> Cell("LAATSTE KM", if (s.lastKmS > 0) time(s.lastKmS.toLong()) else "--:--")
        15 -> Cell("GEM. TEMPO", if (s.elapsedS > 0) pace((s.distM * 100.0 / s.elapsedS).roundToInt()) else "--:--", "/km")
        16 -> if (s.hr > 0) {
            val pct = s.hr * 100 / (if (s.maxHr > 0) s.maxHr else 190)
            Cell("ZONE", "${if (pct < 50) 0 else if (pct >= 90) 5 else (pct - 50) / 10 + 1}", "${s.hr} bpm")
        } else Cell("ZONE", "--")
        17 -> when {
            s.pace == 0 -> Cell("COACH", "--", "geen tempo")
            s.distM < 100 -> Cell("COACH", "${s.pace / 60}:${two((s.pace % 60).toLong())}", "/km")
            else -> {
                val diff = s.elapsedS - s.distM.toLong() * s.pace / 1000
                val a = kotlin.math.abs(diff)
                Cell(if (diff > 0) "ACHTER" else "VOOR", if (a >= 60) "${a / 60}:${two(a % 60)}" else "$a", if (a >= 60) "" else "s")
            }
        }
        10 -> Cell("KOMPAS", "")
        11 -> Cell("KAART", "")
        else -> Cell("", "")
    }
}
