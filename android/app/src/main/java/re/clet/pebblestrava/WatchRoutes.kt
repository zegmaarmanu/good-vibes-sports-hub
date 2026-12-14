package re.clet.pebblestrava

/**
 * The saved routes as the watch's route menu needs them (message key ROUTES, a C string):
 *
 *   <active id>\n
 *   <id>\t<km x10, or -1 for a target>\t<name>\n   (one line per route)
 *
 * The active route comes first, then the newest. Names are cut to NAME_MAX characters and
 * the whole text stays under MAX_BYTES so it fits in one AppMessage with the status answer.
 * The watch sends the chosen id back with CMD_START (ROUTE_PICK, "" = no route), or with
 * CMD_ROUTE when the rider switches route during a ride.
 */
object WatchRoutes {
    const val MAX_ROUTES = 10
    const val NAME_MAX = 20
    const val MAX_BYTES = 400

    data class Item(val id: String, val name: String, val distanceM: Double, val isTarget: Boolean)

    fun encode(routes: List<Item>, activeId: String): String {
        val active = routes.firstOrNull { it.id == activeId }
        val ordered = listOfNotNull(active) + routes.filter { it.id != activeId }
        val sb = StringBuilder(if (active != null) activeId else "").append('\n')
        var n = 0
        for (r in ordered) {
            if (n >= MAX_ROUTES) break
            val name = clean(r.name).ifEmpty { "Route" }.take(NAME_MAX).trim()
            val km10 = if (r.isTarget) -1 else Math.round(r.distanceM / 100.0).toInt()
            val line = "${clean(r.id)}\t$km10\t$name\n"
            if ((sb.toString() + line).toByteArray(Charsets.UTF_8).size > MAX_BYTES) break
            sb.append(line)
            n++
        }
        return sb.toString()
    }

    fun fromStore(routes: List<RouteStore.Route>): List<Item> =
        routes.map { Item(it.id, it.name, it.distanceM, it.points.size == 1) }

    private fun clean(s: String) = s.replace('\t', ' ').replace('\n', ' ').replace('\r', ' ')
}
