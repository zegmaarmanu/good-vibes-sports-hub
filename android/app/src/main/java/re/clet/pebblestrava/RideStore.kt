package re.clet.pebblestrava

import android.content.Context
import android.util.Log
import org.json.JSONObject
import java.io.BufferedWriter
import java.io.File
import java.io.FileWriter
import java.util.Locale

/**
 * Stores rides on internal storage so they survive the app process being killed.
 *
 * Per ride two files in filesDir/rides/:
 *   <id>.csv   – appended live during the ride. Lines:
 *                  p,<timeMs>,<lat>,<lon>,<alt>     trackpoint
 *                  h,<timeMs>,<bpm>                 heart-rate sample
 *   <id>.json  – metadata (sport, state, elapsed time, final stats).
 *
 * The id is the start time in epoch ms, so sorting by id sorts by date.
 */
class RideStore(private val dir: File) {

    constructor(context: Context) : this(File(context.filesDir, "rides"))

    init { dir.mkdirs() }

    companion object {
        private const val TAG = "RideStore"

        const val STATE_RECORDING   = "recording"    // ride in progress (or app killed mid-ride)
        const val STATE_DONE        = "done"         // stopped normally
        const val STATE_INTERRUPTED = "interrupted"  // app killed and ride too old to resume
    }

    data class Trackpoint(val lat: Double, val lon: Double, val alt: Double, val time: Long)
    data class HrSample(val hr: Int, val ts: Long)

    data class Ride(
        val id: Long,
        val sport: Int,
        val state: String,
        val name: String,
        val distanceM: Double,
        val durationS: Long,
        val avgHr: Int,
        val workoutState: Int,          // Constants.STATUS_* at the last save (for resuming)
        val accumulatedElapsedMs: Long,
        val activeStartMs: Long,
        val syncedAt: Long = 0L,        // epoch ms of the upload to sport.zegmaarmanu.be, 0 = not yet
    )

    data class RideData(val points: List<Trackpoint>, val hr: List<HrSample>)

    private var writer: BufferedWriter? = null
    private var writerId: Long = 0L

    private fun csv(id: Long)  = File(dir, "$id.csv")
    private fun meta(id: Long) = File(dir, "$id.json")

    // === Writing during a ride ===

    fun begin(id: Long, sport: Int) {
        closeWriter()
        writeMeta(Ride(id, sport, STATE_RECORDING, "", 0.0, 0, 0,
            Constants.STATUS_ACTIVE, 0L, id))
        openWriter(id)
    }

    /** Re-opens the CSV for appending after the service was restarted mid-ride. */
    fun reopen(id: Long) {
        closeWriter()
        openWriter(id)
        // A kill mid-write can leave a partial last line: start on a fresh line so the
        // next point is not glued onto it (readData skips the partial line).
        val f = csv(id)
        if (f.length() > 0) {
            val last = java.io.RandomAccessFile(f, "r").use { it.seek(f.length() - 1); it.read() }
            if (last != '\n'.code) appendLine("")
        }
    }

    private fun openWriter(id: Long) {
        writer = BufferedWriter(FileWriter(csv(id), true))
        writerId = id
    }

    fun appendPoint(tp: Trackpoint) = appendLine(
        "p,${tp.time},${"%.7f".format(Locale.US, tp.lat)},${"%.7f".format(Locale.US, tp.lon)},${"%.1f".format(Locale.US, tp.alt)}"
    )

    fun appendHr(s: HrSample) = appendLine("h,${s.ts},${s.hr}")

    private fun appendLine(line: String) {
        val w = writer ?: return
        try {
            w.write(line)
            w.newLine()
            // Flush every line: ~1 line/s, cheap, and nothing is lost if the process dies.
            w.flush()
        } catch (e: Exception) {
            Log.e(TAG, "append failed", e)
        }
    }

    /** Saves workout state so a restarted service can resume with the right timer. */
    fun saveState(id: Long, workoutState: Int, accumulatedElapsedMs: Long, activeStartMs: Long) {
        val r = load(id) ?: return
        writeMeta(r.copy(workoutState = workoutState,
            accumulatedElapsedMs = accumulatedElapsedMs, activeStartMs = activeStartMs))
    }

    fun finish(id: Long, name: String, distanceM: Double, durationS: Long, avgHr: Int) {
        closeWriter()
        val r = load(id) ?: return
        writeMeta(r.copy(state = STATE_DONE, name = name, distanceM = distanceM,
            durationS = durationS, avgHr = avgHr, workoutState = Constants.STATUS_NONE))
    }

    fun markInterrupted(id: Long) {
        if (writerId == id) closeWriter()
        val r = load(id) ?: return
        val data = readData(id)
        writeMeta(r.copy(state = STATE_INTERRUPTED, distanceM = distanceOf(data.points),
            durationS = movingDurationS(data.points), avgHr = avgHrOf(data.hr),
            workoutState = Constants.STATUS_NONE))
    }

    fun markSynced(id: Long) {
        val r = load(id) ?: return
        writeMeta(r.copy(syncedAt = System.currentTimeMillis()))
    }

    fun delete(id: Long) {
        if (writerId == id) closeWriter()
        csv(id).delete()
        meta(id).delete()
    }

    fun closeWriter() {
        try { writer?.close() } catch (_: Exception) {}
        writer = null
        writerId = 0L
    }

    // === Reading ===

    fun list(): List<Ride> =
        (dir.listFiles { f -> f.name.endsWith(".json") } ?: emptyArray())
            .mapNotNull { it.nameWithoutExtension.toLongOrNull()?.let(::load) }
            .sortedByDescending { it.id }

    fun findRecording(): Ride? = list().firstOrNull { it.state == STATE_RECORDING }

    fun load(id: Long): Ride? = try {
        val o = JSONObject(meta(id).readText())
        Ride(
            id                   = o.getLong("id"),
            sport                = o.optInt("sport", Constants.SPORT_CYCLING),
            state                = o.optString("state", STATE_DONE),
            name                 = o.optString("name", ""),
            distanceM            = o.optDouble("distanceM", 0.0),
            durationS            = o.optLong("durationS", 0L),
            avgHr                = o.optInt("avgHr", 0),
            workoutState         = o.optInt("workoutState", Constants.STATUS_NONE),
            accumulatedElapsedMs = o.optLong("accumulatedElapsedMs", 0L),
            activeStartMs        = o.optLong("activeStartMs", 0L),
            syncedAt             = o.optLong("syncedAt", 0L),
        )
    } catch (e: Exception) {
        null
    }

    fun readData(id: Long): RideData {
        val points = mutableListOf<Trackpoint>()
        val hr = mutableListOf<HrSample>()
        val f = csv(id)
        if (!f.exists()) return RideData(points, hr)
        f.forEachLine { line ->
            val p = line.split(',')
            try {
                when (p[0]) {
                    "p" -> if (p.size >= 5) points.add(
                        Trackpoint(p[2].toDouble(), p[3].toDouble(), p[4].toDouble(), p[1].toLong()))
                    "h" -> if (p.size >= 3) hr.add(HrSample(p[2].toInt(), p[1].toLong()))
                }
            } catch (_: Exception) {
                // A half-written last line after a crash — skip it.
            }
        }
        return RideData(points, hr)
    }

    private fun writeMeta(r: Ride) {
        val o = JSONObject().apply {
            put("id", r.id)
            put("sport", r.sport)
            put("state", r.state)
            put("name", r.name)
            put("distanceM", r.distanceM)
            put("durationS", r.durationS)
            put("avgHr", r.avgHr)
            put("workoutState", r.workoutState)
            put("accumulatedElapsedMs", r.accumulatedElapsedMs)
            put("activeStartMs", r.activeStartMs)
            put("syncedAt", r.syncedAt)
        }
        // Write to a temp file and rename, so a crash never leaves a half-written JSON.
        val tmp = File(dir, "${r.id}.json.tmp")
        tmp.writeText(o.toString())
        tmp.renameTo(meta(r.id))
    }
}

// === Shared ride maths (used by GpsService and the ride list) ===

fun haversine(lat1: Double, lon1: Double, lat2: Double, lon2: Double): Double {
    val r    = 6_371_000.0
    val dLat = Math.toRadians(lat2 - lat1)
    val dLon = Math.toRadians(lon2 - lon1)
    val a    = Math.sin(dLat / 2).let { it * it } +
               Math.cos(Math.toRadians(lat1)) * Math.cos(Math.toRadians(lat2)) *
               Math.sin(dLon / 2).let { it * it }
    return r * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

/** Same rule as live tracking: ignore jumps > 150 m and gaps > 10 s (pauses). */
fun distanceOf(points: List<RideStore.Trackpoint>): Double {
    var d = 0.0
    for (i in 1 until points.size) {
        if (points[i].time - points[i - 1].time > 10_000L) continue
        val step = haversine(points[i - 1].lat, points[i - 1].lon, points[i].lat, points[i].lon)
        if (step < 150) d += step
    }
    return d
}

/** Sums only consecutive gaps ≤ 10 s; larger gaps are pauses. */
fun movingDurationS(points: List<RideStore.Trackpoint>): Long {
    var ms = 0L
    for (i in 1 until points.size) {
        val gap = points[i].time - points[i - 1].time
        if (gap <= 10_000L) ms += gap
    }
    return ms / 1000
}

fun avgHrOf(hr: List<RideStore.HrSample>): Int =
    if (hr.isEmpty()) 0 else hr.map { it.hr }.average().toInt()
