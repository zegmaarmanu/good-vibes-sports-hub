package re.clet.pebblestrava

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/**
 * Named sets of watch screens ("Fietsen knooppunten", "Lopen training"), each with the sport it
 * is for. Starting an activity picks the set of that sport; on the phone and on the watch you
 * can switch sets during an activity. Light or dark is the same for every set.
 *
 * The screens of the active set are also kept in PREF_WATCH_SCREENS, so everything that sends
 * screens to the watch keeps reading them from there.
 */
data class ScreenSets(val sets: List<Entry>, val active: Int) {

    /** sport: Constants.SPORT_*, or ANY for a set that is not tied to a sport. */
    data class Entry(val name: String, val sport: Int, val screens: WatchScreens)

    val current: Entry get() = sets[active.coerceIn(0, sets.size - 1)]

    /** The set to use for an activity of this sport: the first set for it, else the one in use. */
    fun indexForSport(sport: Int): Int = sets.indexOfFirst { it.sport == sport }.takeIf { it >= 0 } ?: active

    fun withActive(i: Int) = copy(active = i.coerceIn(0, sets.size - 1))

    /** The current set gets these screens; light or dark goes to every set. */
    fun withCurrent(s: WatchScreens): ScreenSets = copy(sets = sets.mapIndexed { i, e ->
        if (i == active) e.copy(screens = s) else e.copy(screens = e.screens.copy(light = s.light))
    })

    fun withLight(light: Boolean) = copy(sets = sets.map { it.copy(screens = it.screens.copy(light = light)) })

    fun withEntry(i: Int, e: Entry) = copy(sets = sets.toMutableList().also { it[i] = e })

    /** A new set, a copy of the current one, made the active set. */
    fun added(name: String, sport: Int): ScreenSets {
        if (sets.size >= MAX) return this
        return copy(sets = sets + Entry(cleanName(name), sport, current.screens), active = sets.size)
    }

    fun removed(i: Int): ScreenSets {
        if (sets.size <= 1 || i !in sets.indices) return this
        val left = sets.filterIndexed { k, _ -> k != i }
        val a = when { active == i -> 0; active > i -> active - 1; else -> active }
        return ScreenSets(left, a)
    }

    /** For the watch menu: "<active>\t<name>\t<name>..." (names without tabs, cut to NAME_MAX). */
    fun watchText(): String = (listOf(active.toString()) + sets.map { cleanName(it.name) }).joinToString("\t")

    fun toJson(): String = JSONObject().apply {
        put("active", active)
        put("sets", JSONArray().apply {
            sets.forEach { e ->
                put(JSONObject().apply {
                    put("name", e.name); put("sport", e.sport); put("screens", JSONObject(e.screens.toJson()))
                })
            }
        })
    }.toString()

    companion object {
        const val MAX = 8
        const val NAME_MAX = 20
        const val ANY = -1

        fun cleanName(s: String): String = s.replace(Regex("[\\t\\n\\r]"), " ").trim().take(NAME_MAX).ifEmpty { "Schermen" }

        fun sportName(sport: Int) = when (sport) {
            Constants.SPORT_CYCLING -> "Fietsen"
            Constants.SPORT_RUNNING -> "Lopen"
            Constants.SPORT_WALKING -> "Wandelen"
            else -> "Alle sporten"
        }

        /**
         * Stored sets, or (first time) three sets made from the screens there were: Fietsen,
         * Lopen and Wandelen, each a copy, so every sport can get its own screens.
         */
        fun fromJson(json: String?, legacyScreens: String?): ScreenSets {
            try {
                val o = JSONObject(json ?: "")
                val arr = o.getJSONArray("sets")
                val list = (0 until minOf(arr.length(), MAX)).map { i ->
                    val e = arr.getJSONObject(i)
                    val sp = e.optInt("sport", ANY)
                    Entry(cleanName(e.optString("name")), if (sp in Constants.SPORT_CYCLING..Constants.SPORT_WALKING) sp else ANY,
                        WatchScreens.fromJson(e.optJSONObject("screens")?.toString()))
                }
                if (list.isNotEmpty()) {
                    val light = list[0].screens.light
                    return ScreenSets(list.map { it.copy(screens = it.screens.copy(light = light)) },
                        o.optInt("active", 0).coerceIn(0, list.size - 1))
                }
            } catch (_: Exception) { }
            val old = WatchScreens.fromJson(legacyScreens)
            return ScreenSets(listOf(
                Entry("Fietsen", Constants.SPORT_CYCLING, old),
                Entry("Lopen", Constants.SPORT_RUNNING, old),
                Entry("Wandelen", Constants.SPORT_WALKING, old),
            ), 0)
        }

        private fun prefs(c: Context) = c.getSharedPreferences(Constants.PREFS_NAME, Context.MODE_PRIVATE)

        fun load(c: Context): ScreenSets {
            val p = prefs(c)
            return fromJson(p.getString(Constants.PREF_SCREEN_SETS, null), p.getString(Constants.PREF_WATCH_SCREENS, null))
        }

        /** Stores the sets and the active set's screens (what is sent to the watch). */
        fun save(c: Context, s: ScreenSets) {
            prefs(c).edit()
                .putString(Constants.PREF_SCREEN_SETS, s.toJson())
                .putString(Constants.PREF_WATCH_SCREENS, s.current.screens.toJson())
                .apply()
        }

        /** Makes set i the active one and sends its screens to the watch at once. */
        fun activate(c: Context, i: Int) {
            val s = load(c)
            if (i !in s.sets.indices) return
            save(c, s.withActive(i))
            WatchScreensActivity.send(c)
        }

        /** At the start of an activity: the set of that sport, without sending (the start does). */
        fun activateForSport(c: Context, sport: Int) {
            val s = load(c)
            val i = s.indexForSport(sport)
            if (i != s.active) save(c, s.withActive(i))
        }
    }
}
