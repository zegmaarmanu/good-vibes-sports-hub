package re.clet.pebblestrava

import android.content.Context
import android.util.Log
import io.rebble.pebblekit2.client.DefaultPebbleSender
import io.rebble.pebblekit2.common.model.PebbleDictionaryItem
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

class PebbleMessenger(private val context: Context) {

    private val TAG = "PebbleMessenger"
    private val STOP_NAME_MAX = 30   // characters; the watch keeps up to 95 bytes
    private val sender = DefaultPebbleSender(context)
    private val scope  = CoroutineScope(Dispatchers.IO + SupervisorJob())

    /** Opens the Sports HUB app on the watch. */
    fun startWatchApp() {
        scope.launch {
            val result = sender.startAppOnTheWatch(Constants.APP_UUID)
            Log.d(TAG, "startWatchApp result=$result")
        }
    }

    /** Closes the app on the watch (after the nightly health fetch). */
    fun stopWatchApp() {
        scope.launch {
            val result = sender.stopAppOnTheWatch(Constants.APP_UUID)
            Log.d(TAG, "stopWatchApp result=$result")
        }
    }

    /** The ride screens, and with them the names of the screen sets for the watch menu. */
    fun sendScreens(bytes: ByteArray, sets: String? = null) {
        scope.launch {
            val dict = mutableMapOf<UInt, PebbleDictionaryItem>(Constants.KEY_SCREENS.toUInt() to PebbleDictionaryItem.Bytes(bytes))
            if (sets != null) dict[Constants.KEY_SCREEN_SETS.toUInt()] = PebbleDictionaryItem.Text(sets)
            dict[Constants.KEY_THEME.toUInt()] = PebbleDictionaryItem.Bytes(Look.watchBytes(context))
            val result = sender.sendDataToPebble(Constants.APP_UUID, dict)
            Log.d(TAG, "sendScreens ${bytes.size} bytes result=$result")
        }
    }

    /** The saved routes for the watch's route menu, see WatchRoutes. */
    fun sendRoutes(routes: String) {
        scope.launch {
            val result = sender.sendDataToPebble(Constants.APP_UUID, mapOf(
                Constants.KEY_ROUTES.toUInt() to PebbleDictionaryItem.Text(routes),
            ))
            Log.d(TAG, "sendRoutes ${routes.length} chars result=$result")
        }
    }

    fun sendGpsFix(hasFix: Boolean) {
        scope.launch {
            val result = sender.sendDataToPebble(Constants.APP_UUID, mapOf(
                Constants.KEY_GPS_HAS_FIX.toUInt() to PebbleDictionaryItem.Int8(if (hasFix) 1 else 0),
            ))
            Log.d(TAG, "sendGpsFix hasFix=$hasFix result=$result")
        }
    }

    fun sendGps(hasFix: Boolean, distanceM: Int, speedCms: Int) {
        scope.launch {
            val result = sender.sendDataToPebble(Constants.APP_UUID, mapOf(
                Constants.KEY_GPS_HAS_FIX.toUInt()  to PebbleDictionaryItem.Int8(if (hasFix) 1 else 0),
                Constants.KEY_GPS_DISTANCE.toUInt() to PebbleDictionaryItem.Int32(distanceM),
                Constants.KEY_GPS_SPEED.toUInt()    to PebbleDictionaryItem.Int32(speedCms),
            ))
            Log.d(TAG, "sendGps dist=$distanceM speed=$speedCms result=$result")
        }
    }

    fun sendUploadStatus(status: Int, msg: String = "") {
        scope.launch {
            val dict = mutableMapOf(
                Constants.KEY_UPLOAD_STATUS.toUInt() to
                    (PebbleDictionaryItem.Int8(status.toByte()) as PebbleDictionaryItem)
            )
            if (msg.isNotEmpty()) dict[Constants.KEY_UPLOAD_MSG.toUInt()] =
                PebbleDictionaryItem.Text(msg.take(30))
            sender.sendDataToPebble(Constants.APP_UUID, dict)
        }
    }

    fun sendWorkerStatus(ok: Boolean) {
        scope.launch {
            sender.sendDataToPebble(Constants.APP_UUID, mapOf(
                Constants.KEY_WORKER_STATUS.toUInt() to
                    PebbleDictionaryItem.Int8(if (ok) Constants.WORKER_OK.toByte() else Constants.WORKER_ERROR.toByte()),
            ))
        }
    }

    // Response to CMD_STATUS — lets the watch restore an in-progress workout
    // (started, then left running in the background) when the app reopens.
    fun sendStatus(state: Int, sport: Int, elapsedS: Int, distanceM: Int, speedCms: Int, hrBpm: Int, hasFix: Boolean,
                   screens: ByteArray? = null, routes: String? = null, sets: String? = null,
                   stopAlert: Int = 0, stopName: String? = null, healthSince: Long? = null) {
        scope.launch {
            val dict = mutableMapOf<UInt, PebbleDictionaryItem>(
                Constants.KEY_STATUS_STATE.toUInt()   to PebbleDictionaryItem.Int8(state.toByte()),
                Constants.KEY_STATUS_ELAPSED.toUInt() to PebbleDictionaryItem.Int32(elapsedS),
                // Always: a fix is otherwise only sent when it changes, which a reopened watch app missed.
                Constants.KEY_GPS_HAS_FIX.toUInt()    to PebbleDictionaryItem.Int8(if (hasFix) 1 else 0),
            )
            // Ride screens travel with the status answer: the watch has just started and listens.
            if (screens != null) dict[Constants.KEY_SCREENS.toUInt()] = PebbleDictionaryItem.Bytes(screens)
            if (screens != null) dict[Constants.KEY_THEME.toUInt()] = PebbleDictionaryItem.Bytes(Look.watchBytes(context))
            if (sets != null) dict[Constants.KEY_SCREEN_SETS.toUInt()] = PebbleDictionaryItem.Text(sets)
            if (routes != null) dict[Constants.KEY_ROUTES.toUInt()] = PebbleDictionaryItem.Text(routes)
            // The watch then sends its health history newer than this.
            if (healthSince != null) dict[Constants.KEY_HEALTH_SINCE.toUInt()] = PebbleDictionaryItem.Int32(healthSince.toInt())
            // Paused or resumed at a stop by the phone: the watch says so and buzzes.
            if (stopAlert != 0) dict[Constants.KEY_NAV_STOP_ALERT.toUInt()] = PebbleDictionaryItem.Int8(stopAlert.toByte())
            if (stopName != null) dict[Constants.KEY_NAV_STOP.toUInt()] = PebbleDictionaryItem.Text(stopName.take(STOP_NAME_MAX))
            if (state != Constants.STATUS_NONE) {
                dict[Constants.KEY_CMD_SPORT.toUInt()]    = PebbleDictionaryItem.Int8(sport.toByte())
                dict[Constants.KEY_GPS_DISTANCE.toUInt()] = PebbleDictionaryItem.Int32(distanceM)
                dict[Constants.KEY_GPS_SPEED.toUInt()]    = PebbleDictionaryItem.Int32(speedCms)
                if (hrBpm > 0) dict[Constants.KEY_HR_BPM.toUInt()] = PebbleDictionaryItem.Int16(hrBpm.toShort())
            }
            val result = sender.sendDataToPebble(Constants.APP_UUID, dict)
            Log.d(TAG, "sendStatus state=$state elapsed=$elapsedS result=$result")
        }
    }

    /** Route guidance for the watch's navigation screen. name is sent only when non-null. */
    fun sendNav(g: Navigator.Guidance?, courseDeg: Int, name: String?, path: List<Pair<Int, Int>>? = null,
                node: NodeTracker.Info? = null, stop: StopTracker.Info? = null, stopAlert: Int = 0) {
        scope.launch {
            val dict = mutableMapOf<UInt, PebbleDictionaryItem>(
                Constants.KEY_NAV_STATE.toUInt() to PebbleDictionaryItem.Int8((g?.state ?: Constants.NAV_NONE).toByte()),
            )
            if (g != null) {
                dict[Constants.KEY_NAV_BEARING.toUInt()]   = PebbleDictionaryItem.Int16(g.bearingDeg.toShort())
                dict[Constants.KEY_NAV_DIST_TURN.toUInt()] = PebbleDictionaryItem.Int32(g.distTurnM)
                dict[Constants.KEY_NAV_TURN_DIR.toUInt()]  = PebbleDictionaryItem.Int8(g.turnDir.toByte())
                dict[Constants.KEY_NAV_DIST_END.toUInt()]  = PebbleDictionaryItem.Int32(g.distEndM)
                dict[Constants.KEY_NAV_OFF_DIST.toUInt()]  = PebbleDictionaryItem.Int32(g.offDistM)
                dict[Constants.KEY_NAV_COURSE.toUInt()]    = PebbleDictionaryItem.Int16(courseDeg.toShort())
            }
            if (path != null && path.size >= 2) {
                // int16 little-endian pairs: metres east, metres north of the rider
                val b = ByteArray(path.size * 4)
                path.forEachIndexed { i, (x, y) ->
                    b[i * 4] = x.toByte(); b[i * 4 + 1] = (x shr 8).toByte()
                    b[i * 4 + 2] = y.toByte(); b[i * 4 + 3] = (y shr 8).toByte()
                }
                dict[Constants.KEY_NAV_PATH.toUInt()] = PebbleDictionaryItem.Bytes(b)
            }
            if (node != null) {
                dict[Constants.KEY_NAV_NODE.toUInt()] = PebbleDictionaryItem.Text(
                    if (node.ref.isEmpty()) "" else "${node.ref}\t${node.nextRef}")
                dict[Constants.KEY_NAV_NODE_DIST.toUInt()] = PebbleDictionaryItem.Int32(node.distM)
                dict[Constants.KEY_NAV_NODE_BEARING.toUInt()] = PebbleDictionaryItem.Int16(node.bearingDeg.toShort())
            }
            if (stop != null) {
                dict[Constants.KEY_NAV_STOP.toUInt()] = PebbleDictionaryItem.Text(stop.name.take(STOP_NAME_MAX))
                dict[Constants.KEY_NAV_STOP_DIST.toUInt()] = PebbleDictionaryItem.Int32(stop.distM)
                dict[Constants.KEY_NAV_STOP_BEARING.toUInt()] = PebbleDictionaryItem.Int16(stop.bearingDeg.toShort())
                if (stopAlert != 0) dict[Constants.KEY_NAV_STOP_ALERT.toUInt()] = PebbleDictionaryItem.Int8(stopAlert.toByte())
            }
            if (name != null) dict[Constants.KEY_NAV_ROUTE_NAME.toUInt()] = PebbleDictionaryItem.Text(name.take(24))
            val result = sender.sendDataToPebble(Constants.APP_UUID, dict)
            Log.d(TAG, "sendNav state=${g?.state} bearing=${g?.bearingDeg} turn=${g?.distTurnM} result=$result")
        }
    }

    fun sendCredRequest() {
        scope.launch {
            val result = sender.sendDataToPebble(Constants.APP_UUID, mapOf(
                Constants.KEY_CRED_REQUEST.toUInt() to PebbleDictionaryItem.Int8(1),
            ))
            Log.d(TAG, "sendCredRequest result=$result")
        }
    }

    fun close() {
        scope.cancel()
        sender.close()
    }
}
