package re.clet.pebblestrava

import org.json.JSONArray
import org.json.JSONObject

/**
 * Decodes the health messages from the watch (see "Health history" in pebble-strava.c) into
 * the JSON the site takes at POST /api/health. Numbers are little endian.
 */
object HealthCodec {
    private fun u32(b: ByteArray, i: Int): Long =
        (b[i].toLong() and 0xff) or ((b[i + 1].toLong() and 0xff) shl 8) or
            ((b[i + 2].toLong() and 0xff) shl 16) or ((b[i + 3].toLong() and 0xff) shl 24)
    private fun u8(b: ByteArray, i: Int) = b[i].toInt() and 0xff

    /** HEALTH_MIN: [start, n, (steps, hr, vmc lo, vmc hi, light, flags) x n] -> [[t, steps, hr, vmc, light]], invalid minutes left out. */
    fun minutes(b: ByteArray): JSONArray {
        val out = JSONArray()
        if (b.size < 5) return out
        val start = u32(b, 0)
        val n = minOf(u8(b, 4), (b.size - 5) / 6)
        for (i in 0 until n) {
            val p = 5 + i * 6
            if (u8(b, p + 5) and 1 != 0) continue
            out.put(JSONArray().put(start + i * 60L).put(u8(b, p)).put(u8(b, p + 1))
                .put(u8(b, p + 2) or (u8(b, p + 3) shl 8)).put(u8(b, p + 4)))
        }
        return out
    }

    private val DAY_KEYS = listOf("steps", "active_s", "distance_m", "sleep_s", "deep_sleep_s", "active_kcal", "resting_kcal")

    /** HEALTH_DAYS: [n, (yyyymmdd, 7 totals) x n] -> [{day, steps, ...}] */
    fun days(b: ByteArray): JSONArray {
        val out = JSONArray()
        if (b.isEmpty()) return out
        val n = minOf(u8(b, 0), (b.size - 1) / 32)
        for (i in 0 until n) {
            val p = 1 + i * 32
            val d = u32(b, p)
            val o = JSONObject().put("day", "%04d-%02d-%02d".format(d / 10000, d / 100 % 100, d % 100))
            DAY_KEYS.forEachIndexed { k, key -> o.put(key, u32(b, p + 4 + k * 4)) }
            out.put(o)
        }
        return out
    }

    private val KINDS = mapOf(1 to "sleep", 2 to "deep_sleep", 3 to "walk", 4 to "run", 5 to "workout")

    /** HEALTH_SESS: [n, (kind, start, duration) x n] -> [{kind, start, duration}] */
    fun sessions(b: ByteArray): JSONArray {
        val out = JSONArray()
        if (b.isEmpty()) return out
        val n = minOf(u8(b, 0), (b.size - 1) / 9)
        for (i in 0 until n) {
            val p = 1 + i * 9
            val kind = KINDS[u8(b, p)] ?: continue
            out.put(JSONObject().put("kind", kind).put("start", u32(b, p + 1)).put("duration", u32(b, p + 5)))
        }
        return out
    }

    /** The newest minute in a HEALTH_MIN message (also invalid ones: the watch has read up to there). */
    fun lastMinute(b: ByteArray): Long =
        if (b.size < 5 || u8(b, 4) == 0) 0L else u32(b, 0) + (minOf(u8(b, 4), (b.size - 5) / 6) - 1) * 60L
}
