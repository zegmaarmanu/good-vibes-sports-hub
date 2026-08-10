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

class PebbleMessenger(context: Context) {

    private val TAG = "PebbleMessenger"
    private val sender = DefaultPebbleSender(context)
    private val scope  = CoroutineScope(Dispatchers.IO + SupervisorJob())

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
    fun sendStatus(state: Int, sport: Int, elapsedS: Int, distanceM: Int, speedCms: Int, hrBpm: Int, hasFix: Boolean) {
        scope.launch {
            val dict = mutableMapOf<UInt, PebbleDictionaryItem>(
                Constants.KEY_STATUS_STATE.toUInt()   to PebbleDictionaryItem.Int8(state.toByte()),
                Constants.KEY_STATUS_ELAPSED.toUInt() to PebbleDictionaryItem.Int32(elapsedS),
            )
            if (state != Constants.STATUS_NONE) {
                dict[Constants.KEY_CMD_SPORT.toUInt()]    = PebbleDictionaryItem.Int8(sport.toByte())
                dict[Constants.KEY_GPS_DISTANCE.toUInt()] = PebbleDictionaryItem.Int32(distanceM)
                dict[Constants.KEY_GPS_SPEED.toUInt()]    = PebbleDictionaryItem.Int32(speedCms)
                dict[Constants.KEY_GPS_HAS_FIX.toUInt()]  = PebbleDictionaryItem.Int8(if (hasFix) 1 else 0)
                if (hrBpm > 0) dict[Constants.KEY_HR_BPM.toUInt()] = PebbleDictionaryItem.Int16(hrBpm.toShort())
            }
            val result = sender.sendDataToPebble(Constants.APP_UUID, dict)
            Log.d(TAG, "sendStatus state=$state elapsed=$elapsedS result=$result")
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
