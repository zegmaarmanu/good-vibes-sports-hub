package re.clet.pebblestrava

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

// GpsService is started by PebbleListenerService.onAppOpened when the watch app opens.
// After a restart or an update of this app only the nightly health fetch needs to be planned again.
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_BOOT_COMPLETED || intent.action == Intent.ACTION_MY_PACKAGE_REPLACED) {
            HealthSync.schedule(context)
            HealthSync.log(context, if (intent.action == Intent.ACTION_BOOT_COMPLETED) "Telefoon herstart: wekker opnieuw gezet" else "App bijgewerkt: wekker opnieuw gezet")
        }
    }
}
