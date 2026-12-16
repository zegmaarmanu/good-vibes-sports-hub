package re.clet.pebblestrava

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

// GpsService is started by PebbleListenerService.onAppOpened when the watch app opens.
// After a restart only the nightly health fetch needs to be planned again.
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_BOOT_COMPLETED) HealthSync.schedule(context)
    }
}
