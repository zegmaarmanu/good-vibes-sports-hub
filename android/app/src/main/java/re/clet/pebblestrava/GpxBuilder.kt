package re.clet.pebblestrava

import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import kotlin.math.abs

/** Builds GPX 1.1 text. All numbers use Locale.US: GPX requires a '.' decimal separator. */
object GpxBuilder {

    fun sportType(sport: Int) = when (sport) {
        Constants.SPORT_CYCLING -> "cycling"
        Constants.SPORT_RUNNING -> "running"
        else                    -> "walking"
    }

    fun desc(distanceM: Double, durationS: Long, avgHr: Int, imperial: Boolean): String {
        val parts = mutableListOf<String>()
        if (!imperial) {
            val km = distanceM / 1000.0
            if (km >= 0.01) parts.add("${"%.2f".format(Locale.US, km)} km")
        } else {
            val mi = distanceM / 1609.344
            if (mi >= 0.01) parts.add("${"%.2f".format(Locale.US, mi)} mi")
        }
        val h = durationS / 3600; val m = (durationS % 3600) / 60; val s = durationS % 60
        parts.add(if (h > 0) "${h}h ${"%02d".format(Locale.US, m)}min" else "${m}min ${"%02d".format(Locale.US, s)}s")
        if (avgHr > 0) parts.add("avg HR $avgHr bpm")
        return parts.joinToString(" · ")
    }

    fun build(
        name: String,
        sport: Int,
        desc: String,
        points: List<RideStore.Trackpoint>,
        hr: List<RideStore.HrSample>,
    ): String {
        val fmt = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US).also {
            it.timeZone = TimeZone.getTimeZone("UTC")
        }
        val safeName = escape(name)
        val safeDesc = escape(desc)
        val startTime = fmt.format(Date(points.first().time))

        val sb = StringBuilder()
        sb.append("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n")
        sb.append("<gpx version=\"1.1\" creator=\"Good Vibes Sports HUB (Pebble Time 2)\"\n")
        sb.append("  xmlns=\"http://www.topografix.com/GPX/1/1\"\n")
        sb.append("  xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\"\n")
        sb.append("  xsi:schemaLocation=\"http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd\"\n")
        sb.append("  xmlns:gpxtpx=\"http://www.garmin.com/xmlschemas/TrackPointExtension/v1\">\n")
        sb.append("<metadata><name>$safeName</name><time>$startTime</time><desc>$safeDesc</desc></metadata>\n")
        // Strava recognises the string form; numeric codes ("9"/"1") import as "workout"
        sb.append("<trk><name>$safeName</name><type>${sportType(sport)}</type><desc>$safeDesc</desc><trkseg>\n")

        // HR samples are in time order: walk them with a moving index instead of a full
        // search per point (a 3 h ride has ~10k points).
        val sortedHr = hr.sortedBy { it.ts }
        var hi = 0
        for (tp in points) {
            while (hi + 1 < sortedHr.size &&
                abs(sortedHr[hi + 1].ts - tp.time) <= abs(sortedHr[hi].ts - tp.time)) hi++
            val bestHr = sortedHr.getOrNull(hi)?.takeIf { abs(it.ts - tp.time) < 30_000 }?.hr ?: 0

            sb.append("<trkpt lat=\"${"%.7f".format(Locale.US, tp.lat)}\" lon=\"${"%.7f".format(Locale.US, tp.lon)}\">\n")
            sb.append("<ele>${"%.1f".format(Locale.US, tp.alt)}</ele>\n")
            sb.append("<time>${fmt.format(Date(tp.time))}</time>\n")
            if (bestHr > 0) {
                sb.append("<extensions><gpxtpx:TrackPointExtension>")
                sb.append("<gpxtpx:hr>$bestHr</gpxtpx:hr>")
                sb.append("</gpxtpx:TrackPointExtension></extensions>\n")
            }
            sb.append("</trkpt>\n")
        }
        sb.append("</trkseg></trk></gpx>")
        return sb.toString()
    }

    fun fileName(name: String, startMs: Long): String {
        val date = SimpleDateFormat("yyyy-MM-dd", Locale.US).also {
            it.timeZone = TimeZone.getTimeZone("UTC")
        }.format(Date(startMs))
        return name.replace(Regex("[^a-zA-Z0-9 _-]"), "").trim().replace(' ', '_') + "_$date.gpx"
    }

    private fun escape(s: String) = s
        .replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;")
}
