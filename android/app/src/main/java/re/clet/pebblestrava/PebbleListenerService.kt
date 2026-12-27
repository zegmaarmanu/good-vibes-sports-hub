package re.clet.pebblestrava

import android.content.Context
import android.content.Intent
import android.util.Log
import androidx.core.content.ContextCompat
import io.rebble.pebblekit2.client.BasePebbleListenerService
import io.rebble.pebblekit2.common.model.PebbleDictionary
import io.rebble.pebblekit2.common.model.PebbleDictionaryItem
import io.rebble.pebblekit2.common.model.ReceiveResult
import io.rebble.pebblekit2.common.model.WatchIdentifier
import java.util.UUID

/**
 * Bound service — Core app (coredevices.coreapp) binds here when our watchapp is open.
 * Receives AppMessages from the watch and forwards them to GpsService via Intent.
 */
class PebbleListenerService : BasePebbleListenerService() {

    private val TAG = "PebbleListenerSvc"

    override suspend fun onMessageReceived(
        watchappUUID: UUID,
        data: PebbleDictionary,
        watch: WatchIdentifier,
    ): ReceiveResult {
        Log.d(TAG, "onMessageReceived uuid=$watchappUUID keys=${data.keys}")
        if (watchappUUID != Constants.APP_UUID) return ReceiveResult.Ack

        // Light/dark switched on the watch: keep it in the watch screens, so the next
        // SCREENS the phone sends does not switch it back.
        getInt(data, Constants.KEY_SCREENS_LIGHT)?.let { l ->
            ScreenSets.save(this, ScreenSets.load(this).withLight(l == 1))
            if (data.size == 1) return ReceiveResult.Ack
        }
        // Another screen set chosen on the watch: its screens go back at once.
        getInt(data, Constants.KEY_SET_PICK)?.let { i ->
            ScreenSets.activate(this, i)
            return ReceiveResult.Ack
        }

        // Health history from the watch: kept on the phone, sent to the site when complete.
        val hmin = (data[Constants.KEY_HEALTH_MIN.toUInt()] as? PebbleDictionaryItem.Bytes)?.value
        val hdays = (data[Constants.KEY_HEALTH_DAYS.toUInt()] as? PebbleDictionaryItem.Bytes)?.value
        val hsess = (data[Constants.KEY_HEALTH_SESS.toUInt()] as? PebbleDictionaryItem.Bytes)?.value
        if (hmin != null || hdays != null || hsess != null) {
            HealthStore(this).add(
                minutes = hmin?.let { HealthCodec.minutes(it) } ?: org.json.JSONArray(),
                days = hdays?.let { HealthCodec.days(it) } ?: org.json.JSONArray(),
                sessions = hsess?.let { HealthCodec.sessions(it) } ?: org.json.JSONArray(),
                lastMinute = hmin?.let { HealthCodec.lastMinute(it) } ?: 0L)
            return ReceiveResult.Ack
        }
        if (getInt(data, Constants.KEY_HEALTH_DONE) != null) {
            HealthSync.done(this)
            return ReceiveResult.Ack
        }

        val intent = Intent(this, GpsService::class.java).apply {
            action = GpsService.ACTION_PEBBLE_DATA
            getInt(data, Constants.KEY_CMD_ACTION)?.let {
                putExtra(GpsService.EXTRA_CMD_ACTION, it)
                getInt(data, Constants.KEY_CMD_SPORT)?.let { s ->
                    putExtra(GpsService.EXTRA_CMD_SPORT, s)
                }
                getInt(data, Constants.KEY_SETTINGS_GPS_ACCURACY)?.let { acc ->
                    putExtra(GpsService.EXTRA_GPS_ACCURACY, acc)
                }
                getText(data, Constants.KEY_ROUTE_PICK)?.let { r ->
                    putExtra(GpsService.EXTRA_ROUTE_PICK, r)
                }
                getInt(data, Constants.KEY_SETTINGS_UNITS)?.let { u ->
                    putExtra(GpsService.EXTRA_UNITS, u)
                }
            }
            getInt(data, Constants.KEY_HR_BPM)?.let { if (it > 0) putExtra(GpsService.EXTRA_HR_BPM, it) }
            getText(data, Constants.KEY_CRED_URL)?.let                    { putExtra(GpsService.EXTRA_CRED_URL,           it) }
            getText(data, Constants.KEY_CRED_SECRET)?.let                 { putExtra(GpsService.EXTRA_CRED_SECRET,        it) }
            getText(data, Constants.KEY_CRED_EMAIL)?.let                  { putExtra(GpsService.EXTRA_CRED_EMAIL,         it) }
            getText(data, Constants.KEY_SETTINGS_DOWNLOAD_SUBFOLDER)?.let { putExtra(GpsService.EXTRA_DOWNLOAD_SUBFOLDER, it) }
        }

        try {
            ContextCompat.startForegroundService(this, intent)
        } catch (e: Exception) {
            // Service may not be running yet; it will be started by onAppOpened
        }

        return ReceiveResult.Ack
    }

    override fun onAppOpened(watchappUUID: UUID, watch: WatchIdentifier) {
        Log.d(TAG, "onAppOpened uuid=$watchappUUID")
        if (watchappUUID != Constants.APP_UUID) return
        getSharedPreferences(Constants.PREFS_NAME, Context.MODE_PRIVATE)
            .edit().putLong(Constants.PREF_LAST_APP_OPENED, System.currentTimeMillis()).apply()
        try {
            ContextCompat.startForegroundService(this, Intent(this, GpsService::class.java))
            Log.d(TAG, "startForegroundService(GpsService) sent")
        } catch (e: Exception) {
            Log.e(TAG, "startForegroundService failed: $e")
        }
    }

    override fun onAppClosed(watchappUUID: UUID, watch: WatchIdentifier) {
        Log.d(TAG, "onAppClosed uuid=$watchappUUID workoutState=${GpsService.currentWorkoutState}")
        if (watchappUUID != Constants.APP_UUID) return
        getSharedPreferences(Constants.PREFS_NAME, Context.MODE_PRIVATE)
            .edit().putLong(Constants.PREF_LAST_APP_OPENED, 0L).apply()
        // Only tear down the GPS service if there's no workout in progress (active or
        // paused). If a workout is running, leaving the watchapp (BACK to watchface)
        // must NOT stop tracking — GpsService keeps running as a foreground service
        // until the user explicitly stops (UP×2) or cancels (long-press BACK) it.
        if (GpsService.currentWorkoutState == Constants.STATUS_NONE) {
            stopService(Intent(this, GpsService::class.java))
        } else {
            Log.d(TAG, "Workout in progress — keeping GpsService alive in background")
        }
    }

    private fun getInt(data: PebbleDictionary, key: Int): Int? =
        when (val item = data[key.toUInt()]) {
            is PebbleDictionaryItem.Int8   -> item.value.toInt()
            is PebbleDictionaryItem.UInt8  -> item.value.toInt()
            is PebbleDictionaryItem.Int16  -> item.value.toInt()
            is PebbleDictionaryItem.UInt16 -> item.value.toInt()
            is PebbleDictionaryItem.Int32  -> item.value
            is PebbleDictionaryItem.UInt32 -> item.value.toInt()
            else -> null
        }

    private fun getText(data: PebbleDictionary, key: Int): String? =
        (data[key.toUInt()] as? PebbleDictionaryItem.Text)?.value
}
