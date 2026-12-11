package re.clet.pebblestrava

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.Locale

/**
 * Routes to follow, stored as JSON in filesDir/routes/<id>.json:
 *   { id, name, distanceM, remoteId, points: [[lat, lon, ele], ...],
 *     nodes: [[ref, lat, lon, at], ...], nodesCheckedAt }
 * nodes are the junctions (knooppunten) the route passes, as the site found them;
 * at = metres along the route. nodesCheckedAt = when the site was last asked (epoch ms).
 * remoteId is the route id on sport.zegmaarmanu.be when the route came from there.
 */
class RouteStore(private val dir: File) {

    constructor(context: Context) : this(File(context.filesDir, "routes"))

    init { dir.mkdirs() }

    data class Route(
        val id: String,
        val name: String,
        val distanceM: Double,
        val remoteId: String,
        val points: List<Navigator.GeoPoint>,
        val nodes: List<Node> = emptyList(),
        val nodesCheckedAt: Long = 0L,
    )

    data class Node(val ref: String, val lat: Double, val lon: Double, val atM: Double)

    private fun file(id: String) = File(dir, "$id.json")

    /** Imports a GPX file. Returns the new route, or null when it holds fewer than 2 points. */
    fun importGpx(gpx: String, fallbackName: String, remoteId: String = ""): Route? {
        val parsed = GpxParser.parse(gpx)
        if (parsed.points.size < 2) return null
        val name = parsed.name.ifBlank { fallbackName }
        return save(name, parsed.points, remoteId)
    }

    fun save(name: String, points: List<Navigator.GeoPoint>, remoteId: String = "",
             nodes: List<Node> = emptyList(), nodesCheckedAt: Long = 0L): Route {
        // Re-downloading a server route replaces the local copy instead of duplicating it.
        val existing = if (remoteId.isNotEmpty()) list().firstOrNull { it.remoteId == remoteId } else null
        val id = existing?.id ?: System.currentTimeMillis().toString()
        val r = Route(id, name, routeLengthM(points), remoteId, points, nodes, nodesCheckedAt)
        write(r)
        return r
    }

    private fun write(r: Route) {
        val pts = JSONArray()
        for (p in r.points) pts.put(JSONArray().put(round(p.lat, 7)).put(round(p.lon, 7)).put(round(p.ele, 1)))
        val o = JSONObject()
            .put("id", r.id).put("name", r.name).put("distanceM", r.distanceM)
            .put("remoteId", r.remoteId).put("points", pts)
            .put("nodes", JSONArray().apply {
                for (n in r.nodes) put(JSONArray().put(n.ref).put(n.lat).put(n.lon).put(n.atM))
            })
            .put("nodesCheckedAt", r.nodesCheckedAt)
        val tmp = File(dir, "${r.id}.json.tmp")
        tmp.writeText(o.toString())
        tmp.renameTo(file(r.id))
    }

    private fun round(v: Double, decimals: Int) =
        String.format(Locale.US, "%.${decimals}f", v).toDouble()

    fun load(id: String): Route? = try {
        val o = JSONObject(file(id).readText())
        val arr = o.getJSONArray("points")
        val pts = (0 until arr.length()).map {
            val p = arr.getJSONArray(it)
            Navigator.GeoPoint(p.getDouble(0), p.getDouble(1), p.optDouble(2, 0.0))
        }
        val na = o.optJSONArray("nodes") ?: JSONArray()
        val nodes = (0 until na.length()).map {
            val n = na.getJSONArray(it)
            Node(n.getString(0), n.getDouble(1), n.getDouble(2), n.getDouble(3))
        }
        Route(o.getString("id"), o.optString("name", "Route"), o.optDouble("distanceM", 0.0),
            o.optString("remoteId", ""), pts, nodes, o.optLong("nodesCheckedAt", 0L))
    } catch (e: Exception) {
        null
    }

    /** All routes, newest first (without needing the points, but they are small). */
    fun list(): List<Route> =
        (dir.listFiles { f -> f.name.endsWith(".json") } ?: emptyArray())
            .mapNotNull { load(it.nameWithoutExtension) }
            .sortedByDescending { it.id.toLongOrNull() ?: 0L }

    fun delete(id: String) { file(id).delete() }
}
