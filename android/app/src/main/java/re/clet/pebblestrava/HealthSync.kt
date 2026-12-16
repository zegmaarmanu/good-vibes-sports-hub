package re.clet.pebblestrava

import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import java.util.Calendar

/**
 * Keeps the health history complete. The watch keeps minute data for about a week and can only
 * send it while the Sports HUB app is open, so every night (around 03:30) the phone opens the
 * app on the watch for a minute, takes everything new and closes it again. When still nothing
 * came in for three days, a notification asks to open the app on the watch.
 */
object HealthSync {
    private const val REMIND_AFTER_MS = 3 * 24 * 3600_000L
    private const val CHANNEL = "health"
    private const val NOTIF_ID = 7

    private fun prefs(c: Context) = c.getSharedPreferences(Constants.PREFS_NAME, Context.MODE_PRIVATE)

    fun autoOn(c: Context) = prefs(c).getBoolean(Constants.PREF_HEALTH_AUTO, true)
    fun setAuto(c: Context, on: Boolean) { prefs(c).edit().putBoolean(Constants.PREF_HEALTH_AUTO, on).apply(); schedule(c) }
    fun lastSync(c: Context) = prefs(c).getLong(Constants.PREF_HEALTH_LAST_SYNC, 0L)

    /** The nightly alarm, inexact (Android may shift it a little to save battery). */
    fun schedule(c: Context) {
        val am = c.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val pi = PendingIntent.getBroadcast(c, 0, Intent(c, Receiver::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val at = Calendar.getInstance().apply {
            set(Calendar.HOUR_OF_DAY, 3); set(Calendar.MINUTE, 30); set(Calendar.SECOND, 0)
            if (timeInMillis <= System.currentTimeMillis()) add(Calendar.DAY_OF_YEAR, 1)
        }.timeInMillis
        am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
    }

    /** Called when the watch said it sent everything (HEALTH_DONE). */
    fun done(c: Context) {
        prefs(c).edit().putLong(Constants.PREF_HEALTH_LAST_SYNC, System.currentTimeMillis()).apply()
        (c.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).cancel(NOTIF_ID)
        HealthStore(c).upload()
        // Opened by the phone at night: close it again, back to the watchface.
        val started = prefs(c).getLong(Constants.PREF_HEALTH_AUTO_STARTED, 0L)
        if (started > 0 && System.currentTimeMillis() - started < 15 * 60_000L) {
            prefs(c).edit().putLong(Constants.PREF_HEALTH_AUTO_STARTED, 0L).apply()
            if (GpsService.currentWorkoutState == Constants.STATUS_NONE) PebbleMessenger(c).stopWatchApp()
        }
    }

    /** Opens the app on the watch now (also from the settings screen). */
    fun fetchNow(c: Context, auto: Boolean) {
        if (auto) prefs(c).edit().putLong(Constants.PREF_HEALTH_AUTO_STARTED, System.currentTimeMillis()).apply()
        PebbleMessenger(c).startWatchApp()
    }

    private fun remind(c: Context) {
        val nm = c.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
            nm.createNotificationChannel(NotificationChannel(CHANNEL, "Gezondheid", NotificationManager.IMPORTANCE_DEFAULT))
        val open = PendingIntent.getActivity(c, 0, Intent(c, SettingsActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        nm.notify(NOTIF_ID, NotificationCompat.Builder(c, CHANNEL)
            .setSmallIcon(android.R.drawable.stat_notify_sync)
            .setContentTitle("Gezondheid van je watch ophalen")
            .setContentText("Open de Sports HUB-app op je watch met je telefoon in de buurt, anders gaan oudere gegevens verloren.")
            .setStyle(NotificationCompat.BigTextStyle().bigText("Open de Sports HUB-app op je watch met je telefoon in de buurt. De watch bewaart zijn minuutgegevens maar een week."))
            .setContentIntent(open).setAutoCancel(true).build())
    }

    class Receiver : BroadcastReceiver() {
        override fun onReceive(c: Context, intent: Intent) {
            schedule(c)   // the next night
            val last = lastSync(c)
            val now = System.currentTimeMillis()
            if (autoOn(c) && now - last > 12 * 3600_000L && GpsService.currentWorkoutState == Constants.STATUS_NONE) fetchNow(c, true)
            if (last > 0 && now - last > REMIND_AFTER_MS) remind(c)
            HealthStore(c).upload()   // whatever is still waiting from a time without internet
        }
    }
}
