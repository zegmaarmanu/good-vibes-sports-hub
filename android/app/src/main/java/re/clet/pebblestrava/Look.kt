package re.clet.pebblestrava

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.util.Log
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * The look of the whole setup, chosen on the site (Instellingen › Weergave): one accent colour
 * (one of the watch's 64 colours, with enough contrast) and one Google font. The phone gets it
 * with every ping, keeps the font files, uses both in its own screens and sends the watch the
 * accent and the closest built-in number font (message key THEME: red, green, blue, font index).
 */
object Look {
    private const val TAG = "Look"
    const val DEFAULT_ACCENT = "#AAFF00"
    const val WATCH_FONTS = 4

    data class Value(val accent: String = DEFAULT_ACCENT, val font: String = "", val watchFont: Int = 0)

    /** From the "look" object of /api/ping; null when missing or unusable. */
    fun parse(o: JSONObject?): Value? {
        if (o == null) return null
        val accent = o.optString("accent", "").uppercase()
        if (!Regex("#[0-9A-F]{6}").matches(accent) || !isWatchColour(accent)) return null
        val font = o.optString("font", "").replace(Regex("[^A-Za-z0-9 ]"), "").trim().take(60)
        return Value(accent, font, o.optInt("watchFont", 0).coerceIn(0, WATCH_FONTS - 1))
    }

    /** Each channel 00, 55, AA or FF: the only colours the watch shows. */
    fun isWatchColour(hex: String) = (1..5 step 2).all { hex.substring(it, it + 2) in setOf("00", "55", "AA", "FF") }

    /** THEME bytes for the watch. */
    fun watchBytes(v: Value): ByteArray {
        val n = Color.parseColor(v.accent)
        return byteArrayOf(Color.red(n).toByte(), Color.green(n).toByte(), Color.blue(n).toByte(), v.watchFont.toByte())
    }

    private fun prefs(c: Context) = c.getSharedPreferences(Constants.PREFS_NAME, Context.MODE_PRIVATE)

    fun load(c: Context) = Value(
        prefs(c).getString(Constants.PREF_LOOK_ACCENT, DEFAULT_ACCENT) ?: DEFAULT_ACCENT,
        prefs(c).getString(Constants.PREF_LOOK_FONT, "") ?: "",
        prefs(c).getInt(Constants.PREF_LOOK_WATCH_FONT, 0))

    fun watchBytes(c: Context) = watchBytes(load(c))

    /**
     * Keeps a new look from the site and fetches its font files (call off the main thread).
     * True when something changed: then the watch has been sent the new look.
     */
    fun keep(c: Context, look: JSONObject?, server: String, request: (String) -> ByteArray?): Boolean {
        val v = parse(look) ?: return false
        if (v.font.isNotEmpty()) {
            val ttf = look?.optJSONObject("ttf")
            for (w in listOf("400", "700")) {
                val f = fontFile(c, v.font, w)
                if (f.exists()) continue
                val path = ttf?.optString(w, "")?.takeIf { it.startsWith("/font/file/") } ?: continue
                val bytes = try { request(server + path) } catch (e: Exception) { Log.w(TAG, "font $w: $e"); null } ?: continue
                f.parentFile?.mkdirs()
                f.writeBytes(bytes)
            }
        }
        if (v == load(c)) return false
        prefs(c).edit()
            .putString(Constants.PREF_LOOK_ACCENT, v.accent)
            .putString(Constants.PREF_LOOK_FONT, v.font)
            .putInt(Constants.PREF_LOOK_WATCH_FONT, v.watchFont)
            .apply()
        faces.clear()
        WatchScreensActivity.send(c)
        return true
    }

    /** Plain GET for the font files (they need no token). */
    fun download(url: String): ByteArray? {
        val conn = URL(url).openConnection() as HttpURLConnection
        conn.connectTimeout = 10_000; conn.readTimeout = 20_000
        return try { if (conn.responseCode == 200) conn.inputStream.use { it.readBytes() } else null } finally { conn.disconnect() }
    }

    private fun fontFile(c: Context, family: String, weight: String) =
        File(File(c.filesDir, "fonts"), family.replace(' ', '_') + "-" + weight + ".ttf")

    private val faces = HashMap<Boolean, Typeface>()

    /** The chosen font (bold or regular), or the device's own when there is none or it is not here yet. */
    fun face(c: Context, bold: Boolean): Typeface {
        faces[bold]?.let { return it }
        val font = load(c).font
        val def = if (bold) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
        if (font.isEmpty()) return def
        val own = fontFile(c, font, if (bold) "700" else "400").takeIf { it.exists() }
        val regular = fontFile(c, font, "400").takeIf { it.exists() }
        val tf = try {
            when {
                own != null -> Typeface.createFromFile(own)
                regular != null -> Typeface.create(Typeface.createFromFile(regular), if (bold) Typeface.BOLD else Typeface.NORMAL)
                else -> def
            }
        } catch (e: Exception) { def }
        if (tf !== def) faces[bold] = tf
        return tf
    }
}
