package re.clet.pebblestrava

import org.json.JSONArray
import org.json.JSONObject

/**
 * The ride screens on the watch: up to 10 pages, each a layout (where the boxes are)
 * with a field per box (what it shows). Stored as JSON in the preferences and sent to
 * the watch as bytes (SCREENS). The ids must match the enums in pebble-strava.c.
 */
data class WatchScreens(
    val light: Boolean, val pages: List<Page>, val nodes: Boolean = false,
    val splits: Boolean = true,      // buzz and show the time at every km
    val pace: Int = 0,               // target pace for the coach, seconds per km; 0 = none
    val maxHr: Int = 190,            // from the site (not stored here): the heart-rate zones
) {

    data class Page(val layout: Int, val fields: List<Int>)

    /** Box positions in watch pixels (200 x 206 above the status line). */
    data class Layout(val id: Int, val name: String, val boxes: List<IntArray>)

    data class Field(val id: Int, val name: String, val needsRoute: Boolean = false)

    companion object {
        const val MAX_PAGES = 10
        const val CELLS = 5
        private const val V1_PAGES = 5    // what a watch app before 2.13 reads
        const val W = 200
        const val H = 206

        val FIELDS = listOf(
            Field(0, "Leeg"),
            Field(1, "Snelheid"),
            Field(2, "Gem. snelheid"),
            Field(3, "Tempo (min/km)"),
            Field(4, "Afstand"),
            Field(5, "Tijd"),
            Field(6, "Klok"),
            Field(7, "Hartslag"),
            Field(8, "Tot het einde", needsRoute = true),
            Field(9, "Volgende afslag", needsRoute = true),
            Field(10, "Kompas"),
            Field(11, "Routekaart", needsRoute = true),
            Field(12, "Volgend knooppunt", needsRoute = true),
            Field(13, "Volgende stop", needsRoute = true),
            Field(14, "Tempo laatste km"),
            Field(15, "Gem. tempo (min/km)"),
            Field(16, "Hartslagzone"),
            Field(17, "Tempocoach (voor/achter)"),
            Field(18, "Afstand tot knooppunt", needsRoute = true),
        )
        const val PACE_MIN = 180
        const val PACE_MAX = 720
        const val PACE_DEFAULT = 360

        private fun b(x: Int, y: Int, w: Int, h: Int) = intArrayOf(x, y, w, h)

        val LAYOUTS = listOf(
            Layout(1, "Eén groot vak", listOf(b(0, 0, 200, 206))),
            Layout(2, "Twee rijen", listOf(b(0, 0, 200, 103), b(0, 103, 200, 103))),
            Layout(3, "Groot boven, twee onder", listOf(b(0, 0, 200, 124), b(0, 124, 100, 82), b(100, 124, 100, 82))),
            Layout(4, "Twee boven, groot onder", listOf(b(0, 0, 100, 82), b(100, 0, 100, 82), b(0, 82, 200, 124))),
            Layout(5, "Vier vakken", listOf(b(0, 0, 100, 103), b(100, 0, 100, 103), b(0, 103, 100, 103), b(100, 103, 100, 103))),
            Layout(6, "Drie rijen", listOf(b(0, 0, 200, 69), b(0, 69, 200, 69), b(0, 138, 200, 68))),
            Layout(7, "Vier rijen", listOf(b(0, 0, 200, 52), b(0, 52, 200, 51), b(0, 103, 200, 52), b(0, 155, 200, 51))),
            Layout(8, "Groot midden, vier rond", listOf(b(0, 52, 200, 102),
                b(0, 0, 100, 52), b(100, 0, 100, 52), b(0, 154, 100, 52), b(100, 154, 100, 52))),
        )

        fun layout(id: Int) = LAYOUTS.firstOrNull { it.id == id } ?: LAYOUTS[4]
        fun field(id: Int) = FIELDS.firstOrNull { it.id == id } ?: FIELDS[0]

        val DEFAULT = WatchScreens(false, listOf(
            Page(5, listOf(1, 4, 5, 7)),
            Page(6, listOf(2, 6, 3, 0)),
            Page(3, listOf(11, 9, 8, 0)),
        ))

        fun fromJson(s: String?): WatchScreens = try {
            val o = JSONObject(s ?: "")
            val arr = o.getJSONArray("pages")
            val pages = (0 until minOf(arr.length(), MAX_PAGES)).map { i ->
                val p = arr.getJSONObject(i)
                val f = p.getJSONArray("f")
                Page(layout(p.getInt("layout")).id,
                    (0 until maxOf(4, minOf(f.length(), CELLS))).map { k -> if (k < f.length()) field(f.getInt(k)).id else 0 })
            }
            val pace = o.optInt("pace", 0).let { if (it in PACE_MIN..PACE_MAX) it else 0 }
            if (pages.isEmpty()) DEFAULT else WatchScreens(o.optBoolean("light", false), pages, o.optBoolean("nodes", false),
                o.optBoolean("splits", true), pace)
        } catch (_: Exception) { DEFAULT }
    }

    fun toJson(): String = JSONObject().apply {
        put("light", light)
        put("nodes", nodes)
        put("splits", splits)
        put("pace", pace)
        put("pages", JSONArray().apply {
            pages.forEach { p -> put(JSONObject().apply { put("layout", p.layout); put("f", JSONArray(p.fields)) }) }
        })
    }.toString()

    /** True when an older watch app (4 boxes, 5 pages, fields up to 17) can show these screens. */
    private val fitsV1 get() = pages.size <= V1_PAGES &&
        pages.all { p -> p.layout <= 7 && p.fields.take(layout(p.layout).boxes.size).all { it <= 17 } }

    /**
     * [version, flags (bit 0 = light, bit 1 = ride on junctions, bit 2 = km splits), n,
     *  (layout, fields) x n, max. heart rate, target pace low, high]. Version 1 has four fields
     *  per page and is sent when it suffices, so an older watch app keeps working; version 2 has
     *  five (the five-box layout, more than 5 pages, new fields). A watch app from before the
     *  extras reads only the pages and ignores the rest.
     */
    fun toBytes(): ByteArray {
        val out = ArrayList<Byte>()
        val flags = (if (light) 1 else 0) or (if (nodes) 2 else 0) or (if (splits) 4 else 0)
        val v1 = fitsV1
        val cells = if (v1) 4 else CELLS
        out.add(if (v1) 1 else 2); out.add(flags.toByte()); out.add(pages.size.toByte())
        for (p in pages) {
            out.add(p.layout.toByte())
            for (k in 0 until cells) out.add((p.fields.getOrElse(k) { 0 }).toByte())
        }
        out.add(maxHr.coerceIn(120, 230).toByte())
        out.add((pace and 0xff).toByte()); out.add((pace shr 8).toByte())
        return out.toByteArray()
    }

    val hasNodeScreen get() = pages.any { 12 in it.fields }

    fun withPage(i: Int, p: Page) = copy(pages = pages.toMutableList().also { it[i] = p })

    /**
     * Ride on junctions: the watch keeps the "Volgend knooppunt" screen in front and does not
     * buzz before every turn. Switching it on adds that screen when there is none yet and
     * there is room; a full set of screens is left as it is.
     */
    fun withNodes(on: Boolean): WatchScreens {
        if (!on) return copy(nodes = false)
        if (pages.any { 12 in it.fields }) return copy(nodes = true)
        if (pages.size >= MAX_PAGES) return copy(nodes = true)
        return copy(nodes = true, pages = pages + Page(2, listOf(12, 8, 0, 0)))
    }
}
