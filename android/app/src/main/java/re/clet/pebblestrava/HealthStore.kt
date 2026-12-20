package re.clet.pebblestrava

import android.content.Context
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * Health data from the watch waits here (one small file per message) until the site has it,
 * so nothing is lost without internet. The phone also remembers up to which minute it has
 * everything: the watch then sends only what is newer (HEALTH_SINCE).
 */
class HealthStore(private val context: Context) {
    private val dir = File(context.filesDir, "health").apply { mkdirs() }
    private fun prefs() = context.getSharedPreferences(Constants.PREFS_NAME, Context.MODE_PRIVATE)

    val since: Long get() = prefs().getLong(Constants.PREF_HEALTH_SINCE, 0L)

    fun add(minutes: JSONArray = JSONArray(), days: JSONArray = JSONArray(), sessions: JSONArray = JSONArray(), lastMinute: Long = 0L) {
        if (minutes.length() + days.length() + sessions.length() > 0) {
            val o = JSONObject().put("minutes", minutes).put("days", days).put("sessions", sessions)
            File(dir, "p-${System.currentTimeMillis()}-${System.nanoTime() % 100000}.json").writeText(o.toString())
        }
        if (lastMinute > since) prefs().edit().putLong(Constants.PREF_HEALTH_SINCE, lastMinute).apply()
    }

    fun pendingCount() = dir.listFiles()?.size ?: 0

    @Volatile private var uploading = false

    /** Sends everything waiting to the site, in batches; what fails stays for the next time. */
    fun upload() {
        if (uploading) return
        val server = ServerClient(context)
        if (!server.isPaired) return
        uploading = true
        Thread {
            try {
                val files = (dir.listFiles() ?: emptyArray()).sortedBy { it.name }
                files.chunked(40).forEach { batch ->
                    val m = JSONArray(); val d = JSONArray(); val s = JSONArray()
                    batch.forEach { f ->
                        try {
                            val o = JSONObject(f.readText())
                            for ((src, dst) in listOf(o.optJSONArray("minutes") to m, o.optJSONArray("days") to d, o.optJSONArray("sessions") to s))
                                if (src != null) for (i in 0 until src.length()) dst.put(src.get(i))
                        } catch (_: Exception) { f.delete() }   // unreadable: never sendable
                    }
                    if (!server.uploadHealth(JSONObject().put("minutes", m).put("days", d).put("sessions", s).toString())) {
                        HealthSync.log(context, "Doorsturen naar de site mislukt, later opnieuw")
                        return@Thread
                    }
                    batch.forEach { it.delete() }
                }
                if (files.isNotEmpty()) HealthSync.log(context, "Naar de site gestuurd (${files.size} berichten)")
                prefs().edit().putLong(Constants.PREF_HEALTH_UPLOADED, System.currentTimeMillis()).apply()
            } catch (e: Exception) {
                Log.w("HealthStore", "upload failed: $e")
            } finally {
                try { server.uploadLog(JSONObject().put("log", HealthSync.logJson(context)).toString()) } catch (_: Exception) {}
                uploading = false
            }
        }.start()
    }
}
