package re.clet.pebblestrava

import android.content.Context
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * Talks to the web app (sport.zegmaarmanu.be): uploads finished rides and downloads
 * routes. Blocking calls: run them off the main thread.
 *
 * The phone is paired once from the web app ("Koppel deze telefoon"), which opens
 * gvsports://pair?server=...&token=... and stores both in the preferences.
 */
class ServerClient(private val context: Context) {

    companion object {
        private const val TAG = "ServerClient"
        @Volatile private var syncing = false
        /** Set when a new look came in: open screens rebuild to show it. */
        @Volatile var lookChanged = false

        fun sportName(sport: Int) = when (sport) {
            Constants.SPORT_CYCLING -> "cycling"
            Constants.SPORT_RUNNING -> "running"
            else -> "walking"
        }
    }

    data class RemoteRoute(val id: String, val name: String, val distanceM: Double, val updatedAt: String = "")

    private fun prefs() = context.getSharedPreferences(Constants.PREFS_NAME, Context.MODE_PRIVATE)

    val serverUrl: String get() = (prefs().getString(Constants.PREF_SERVER_URL, "") ?: "").trimEnd('/')
    val token: String get() = prefs().getString(Constants.PREF_SERVER_TOKEN, "") ?: ""
    val isPaired: Boolean get() = serverUrl.isNotEmpty() && token.isNotEmpty()

    fun pair(server: String, token: String) {
        prefs().edit()
            .putString(Constants.PREF_SERVER_URL, server.trimEnd('/'))
            .putString(Constants.PREF_SERVER_TOKEN, token)
            .apply()
    }

    fun unpair() {
        prefs().edit().remove(Constants.PREF_SERVER_URL).remove(Constants.PREF_SERVER_TOKEN).apply()
    }

    private fun request(method: String, path: String, body: String? = null): Pair<Int, String> {
        val conn = URL(serverUrl + path).openConnection() as HttpURLConnection
        try {
            conn.requestMethod = method
            conn.connectTimeout = 15_000
            conn.readTimeout = 60_000
            conn.setRequestProperty("Authorization", "Bearer $token")
            conn.setRequestProperty("Accept", "application/json")
            if (body != null) {
                conn.doOutput = true
                conn.setRequestProperty("Content-Type", "application/json; charset=utf-8")
                conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            }
            val code = conn.responseCode
            val text = (if (code < 400) conn.inputStream else conn.errorStream)
                ?.bufferedReader()?.use { it.readText() } ?: ""
            return code to text
        } finally {
            conn.disconnect()
        }
    }

    /** True when the server answers and accepts our token. */
    fun ping(): Boolean = try {
        if (!isPaired) false else {
            val (code, text) = request("GET", "/api/ping")
            if (code == 200) { keepMaxHr(text); keepLook(text) }
            code == 200
        }
    } catch (e: Exception) {
        false
    }

    /** Health data for the site (see HealthStore); true when the site stored it. */
    fun uploadHealth(body: String): Boolean = try {
        request("POST", "/api/health", body).first == 200
    } catch (e: Exception) {
        false
    }

    /** The log of the nightly health fetch (HealthSync.log), for the settings page on the site. */
    fun uploadLog(body: String): Boolean = try {
        request("POST", "/api/phone-log", body).first == 200
    } catch (e: Exception) {
        false
    }

    /** The look (accent colour, font) chosen on the site, for the app and the watch. */
    private fun keepLook(text: String) {
        val o = try { org.json.JSONObject(text).optJSONObject("look") } catch (_: Exception) { null }
        if (Look.keep(context, o, serverUrl) { Look.download(it) }) lookChanged = true
    }

    /** The max. heart rate set on the site, for the zones on the watch; sent on when it changed. */
    private fun keepMaxHr(text: String) {
        val hr = try { org.json.JSONObject(text).optInt("maxHr", 0) } catch (_: Exception) { 0 }
        if (hr !in 120..230 || prefs().getInt(Constants.PREF_MAX_HR, 190) == hr) return
        prefs().edit().putInt(Constants.PREF_MAX_HR, hr).apply()
        WatchScreensActivity.send(context)
    }

    /**
     * Uploads every finished ride that is not on the server yet. Returns the number
     * uploaded; failures are left for the next attempt.
     */
    fun syncRides(): Int {
        if (!isPaired || syncing) return 0
        syncing = true
        var n = 0
        try {
            val store = RideStore(context)
            for (ride in store.list()) {
                if (ride.state == RideStore.STATE_RECORDING || ride.syncedAt > 0) continue
                val data = store.readData(ride.id)
                if (data.points.isEmpty()) continue
                val pts = JSONArray()
                for (p in data.points) pts.put(JSONArray().put(p.time).put(p.lat).put(p.lon).put(p.alt))
                val hr = JSONArray()
                for (h in data.hr) hr.put(JSONArray().put(h.ts).put(h.hr))
                val body = JSONObject()
                    .put("clientId", "android-${ride.id}")
                    .put("sport", sportName(ride.sport))
                    .put("name", ride.name)
                    .put("startedAt", ride.id)
                    .put("interrupted", ride.state == RideStore.STATE_INTERRUPTED)
                    .put("points", pts)
                    .put("hr", hr)
                    .toString()
                try {
                    val (code, text) = request("POST", "/api/activities", body)
                    if (code in 200..299) {
                        store.markSynced(ride.id)
                        n++
                    } else {
                        Log.w(TAG, "Upload of ride ${ride.id} failed: HTTP $code $text")
                        if (code == 401) break
                    }
                } catch (e: Exception) {
                    Log.w(TAG, "Upload of ride ${ride.id} failed", e)
                    break   // probably offline: try again later
                }
            }
        } finally {
            syncing = false
        }
        return n
    }

    fun listRoutes(): List<RemoteRoute> {
        val (code, text) = request("GET", "/api/routes")
        if (code != 200) throw Exception("HTTP $code")
        val arr = JSONArray(text)
        return (0 until arr.length()).map {
            val o = arr.getJSONObject(it)
            RemoteRoute(o.get("id").toString(), o.optString("name", "Route"), o.optDouble("distanceM", 0.0), o.optString("updatedAt", ""))
        }
    }

    /** Downloads one server route into the local RouteStore (replaces an older copy). */
    fun downloadRoute(id: String, fallbackName: String = "Route", updatedAt: String = ""): RouteStore.Route? {
        val (code, text) = request("GET", "/api/routes/$id")
        if (code != 200) return null
        val o = JSONObject(text)
        val arr = o.getJSONArray("points")
        val pts = (0 until arr.length()).map {
            val p = arr.getJSONArray(it)
            Navigator.GeoPoint(p.getDouble(0), p.getDouble(1), p.optDouble(2, 0.0))
        }
        val na = o.optJSONArray("nodes") ?: JSONArray()
        val nodes = (0 until na.length()).mapNotNull {
            val n = na.getJSONObject(it)
            val ref = n.optString("ref").take(8)
            if (ref.isEmpty()) null else RouteStore.Node(ref, n.getDouble("lat"), n.getDouble("lon"), n.optDouble("at", 0.0))
        }
        return if (pts.isNotEmpty()) RouteStore(context).save(o.optString("name", fallbackName), pts, id,
            nodes, System.currentTimeMillis(), RouteStore.parseStops(o.optJSONArray("stops")),
            updatedAt.ifEmpty { o.optString("updatedAt", "") }) else null
    }

    /** Downloads all server routes into the local RouteStore. Returns how many. */
    fun downloadRoutes(): Int = listRoutes().count { downloadRoute(it.id, it.name) != null }
}
