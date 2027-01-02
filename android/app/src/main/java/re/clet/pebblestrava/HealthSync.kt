package re.clet.pebblestrava

import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import io.rebble.pebblekit2.client.DefaultPebbleSender
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import java.util.Calendar

/**
 * Keeps the health history complete. The watch keeps minute data for about a week and can only
 * send it while the Sports HUB app is open, so every night (around 03:30) the phone opens the
 * app on the watch for a minute, takes everything new and closes it again. When nothing came in
 * 15 minutes later it tries again, three times in all. When still nothing came in for three
 * days, a notification asks to open the app on the watch.
 *
 * Opening the Android app fetches too (since 2027-01-02), so the site is up to date when you
 * look: at most once per [OPEN_EVERY_MS], not during an activity, and the watch goes back to
 * its watchface afterwards, as at night.
 *
 * Every step is kept in a short log (see [log]), shown under Instellingen › Gezondheid and sent
 * to the site, so a night that failed can be explained afterwards.
 */
object HealthSync {
    private const val REMIND_AFTER_MS = 3 * 24 * 3600_000L
    private const val CHECK_AFTER_MS = 15 * 60_000L
    private const val ATTEMPTS = 3
    private const val OPEN_EVERY_MS = 30 * 60_000L
    private const val LOG_MAX = 60
    private const val CHANNEL = "health"
    private const val NOTIF_ID = 7
    private const val ACTION_CHECK = "re.clet.pebblestrava.HEALTH_CHECK"
    private const val EXTRA_ATTEMPT = "attempt"

    private fun prefs(c: Context) = c.getSharedPreferences(Constants.PREFS_NAME, Context.MODE_PRIVATE)

    fun autoOn(c: Context) = prefs(c).getBoolean(Constants.PREF_HEALTH_AUTO, true)
    fun setAuto(c: Context, on: Boolean) {
        prefs(c).edit().putBoolean(Constants.PREF_HEALTH_AUTO, on).apply(); schedule(c)
        log(c, if (on) "'s Nachts ophalen aangezet" else "'s Nachts ophalen uitgezet")
    }
    fun lastSync(c: Context) = prefs(c).getLong(Constants.PREF_HEALTH_LAST_SYNC, 0L)

    // === Log ===

    /** Adds one line to the log of the health fetch, newest last. */
    @Synchronized fun log(c: Context, text: String) {
        val a = logJson(c)
        a.put(JSONArray().put(System.currentTimeMillis()).put(text.take(200)))
        val keep = JSONArray()
        for (i in maxOf(0, a.length() - LOG_MAX) until a.length()) keep.put(a.get(i))
        prefs(c).edit().putString(Constants.PREF_HEALTH_LOG, keep.toString()).apply()
    }

    fun logJson(c: Context): JSONArray =
        try { JSONArray(prefs(c).getString(Constants.PREF_HEALTH_LOG, "[]")) } catch (_: Exception) { JSONArray() }

    /** The last [n] lines, newest first, as "do 03:31  text". */
    fun logLines(c: Context, n: Int): List<String> {
        val a = logJson(c)
        val fmt = java.text.SimpleDateFormat("EEE d/M HH:mm", java.util.Locale("nl", "BE"))
        return (a.length() - 1 downTo maxOf(0, a.length() - n)).map { i ->
            val e = a.getJSONArray(i)
            fmt.format(java.util.Date(e.getLong(0))) + "  " + e.getString(1)
        }
    }

    // === Alarms ===

    /** The nightly alarm, inexact (Android may shift it a little to save battery). */
    fun schedule(c: Context) {
        val am = c.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val at = Calendar.getInstance().apply {
            set(Calendar.HOUR_OF_DAY, 3); set(Calendar.MINUTE, 30); set(Calendar.SECOND, 0)
            if (timeInMillis <= System.currentTimeMillis()) add(Calendar.DAY_OF_YEAR, 1)
        }.timeInMillis
        am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending(c, 0, Intent(c, Receiver::class.java)))
    }

    /** Looks [CHECK_AFTER_MS] after an attempt whether the watch sent everything. */
    private fun scheduleCheck(c: Context, attempt: Int) {
        val am = c.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val i = Intent(c, Receiver::class.java).setAction(ACTION_CHECK).putExtra(EXTRA_ATTEMPT, attempt)
        am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, System.currentTimeMillis() + CHECK_AFTER_MS, pending(c, 1, i))
    }

    private fun pending(c: Context, code: Int, i: Intent) =
        PendingIntent.getBroadcast(c, code, i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)

    // === Fetching ===

    /** Called when the watch said it sent everything (HEALTH_DONE). */
    fun done(c: Context) {
        val started = prefs(c).getLong(Constants.PREF_HEALTH_AUTO_STARTED, 0L)
        val byPhone = started > 0 && System.currentTimeMillis() - started < CHECK_AFTER_MS + 5 * 60_000L
        prefs(c).edit().putLong(Constants.PREF_HEALTH_LAST_SYNC, System.currentTimeMillis()).apply()
        log(c, if (byPhone) "Alles ontvangen van de watch" else "Alles ontvangen van de watch (app op de watch geopend)")
        (c.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).cancel(NOTIF_ID)
        HealthStore(c).upload()
        // Opened by the phone at night: close it again, back to the watchface.
        if (byPhone) {
            prefs(c).edit().putLong(Constants.PREF_HEALTH_AUTO_STARTED, 0L).apply()
            if (GpsService.currentWorkoutState == Constants.STATUS_NONE) PebbleMessenger(c).stopWatchApp()
        }
    }

    fun onOpenOn(c: Context) = prefs(c).getBoolean(Constants.PREF_HEALTH_ON_OPEN, true)
    fun setOnOpen(c: Context, on: Boolean) {
        prefs(c).edit().putBoolean(Constants.PREF_HEALTH_ON_OPEN, on).apply()
        log(c, if (on) "Ophalen bij het openen van de app aangezet" else "Ophalen bij het openen van de app uitgezet")
    }

    /** Whether opening the Android app should fetch now (see the class comment). */
    fun dueOnOpen(on: Boolean, recording: Boolean, watchAppOpen: Boolean, lastSync: Long, lastTried: Long, now: Long) =
        on && !recording && !watchAppOpen && now - lastSync > OPEN_EVERY_MS && now - lastTried > OPEN_EVERY_MS

    /** The Android app came to the front: fetch what is new, when it is time for that. */
    fun appOpened(c: Context) {
        val p = prefs(c)
        val now = System.currentTimeMillis()
        if (!dueOnOpen(onOpenOn(c), GpsService.currentWorkoutState != Constants.STATUS_NONE,
                // Open on the watch right now (a missed "closed" must not block this for ever).
                p.getLong(Constants.PREF_LAST_APP_OPENED, 0L).let { it > 0L && now - it < 60 * 60_000L }, lastSync(c),
                p.getLong(Constants.PREF_HEALTH_OPEN_TRIED, 0L), now)) return
        // AUTO_STARTED: done() then closes the app on the watch again, as after the nightly fetch.
        p.edit().putLong(Constants.PREF_HEALTH_OPEN_TRIED, now).putLong(Constants.PREF_HEALTH_AUTO_STARTED, now).apply()
        val app = c.applicationContext
        Thread { log(app, "Android-app geopend: app op de watch openen, antwoord: ${startAndWait(app)}") }.start()
    }

    /** Opens the app on the watch now, from the settings screen. */
    fun fetchNow(c: Context) {
        log(c, "Nu ophalen gevraagd in de app")
        PebbleMessenger(c).startWatchApp()
    }

    /**
     * Asks the Pebble app to open our app on the watch and waits for its answer (at most 20 s),
     * so the answer can be logged. Off the main thread only.
     */
    private fun startAndWait(c: Context): String {
        val sender = DefaultPebbleSender(c)
        return try {
            val r = runBlocking { withTimeoutOrNull(20_000L) { sender.startAppOnTheWatch(Constants.APP_UUID) } }
            when {
                r == null -> "geen antwoord van de Pebble-app"
                r.isEmpty() -> "geen watch verbonden"
                else -> r.values.joinToString { it::class.simpleName ?: it.toString() }
            }
        } catch (e: Exception) {
            "fout: ${e.javaClass.simpleName} ${e.message ?: ""}".trim()
        } finally {
            try { sender.close() } catch (_: Exception) {}
        }
    }

    private fun attempt(c: Context, n: Int) {
        prefs(c).edit().putLong(Constants.PREF_HEALTH_AUTO_STARTED, System.currentTimeMillis()).apply()
        val answer = startAndWait(c)
        log(c, "Poging $n: app op de watch openen, antwoord: $answer")
        scheduleCheck(c, n)
    }

    private fun nightly(c: Context) {
        schedule(c)   // the next night
        val pm = c.getSystemService(Context.POWER_SERVICE) as PowerManager
        val saver = if (pm.isIgnoringBatteryOptimizations(c.packageName)) "" else " (batterijbesparing staat aan voor deze app)"
        log(c, "Nachtwekker afgegaan$saver")
        val last = lastSync(c)
        val now = System.currentTimeMillis()
        when {
            !autoOn(c) -> log(c, "Overgeslagen: 's nachts ophalen staat uit")
            GpsService.currentWorkoutState != Constants.STATUS_NONE -> log(c, "Overgeslagen: er loopt een activiteit")
            now - last <= 12 * 3600_000L -> log(c, "Overgeslagen: minder dan 12 uur geleden al opgehaald")
            else -> attempt(c, 1)
        }
        if (last > 0 && now - last > REMIND_AFTER_MS) { remind(c); log(c, "Melding getoond: al 3 dagen niets ontvangen") }
        HealthStore(c).upload()   // whatever is still waiting from a time without internet; sends the log too
    }

    private fun check(c: Context, n: Int) {
        val started = prefs(c).getLong(Constants.PREF_HEALTH_AUTO_STARTED, 0L)
        if (started == 0L || lastSync(c) >= started) return   // arrived in the meantime
        log(c, "Na poging $n niets ontvangen van de watch")
        if (n < ATTEMPTS && GpsService.currentWorkoutState == Constants.STATUS_NONE) attempt(c, n + 1)
        else {
            prefs(c).edit().putLong(Constants.PREF_HEALTH_AUTO_STARTED, 0L).apply()
            log(c, "Gestopt tot de volgende nacht")
        }
        HealthStore(c).upload()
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

    /**
     * The nightly alarm and the checks after it. The work runs in its own thread under
     * goAsync(), so Android keeps the app alive until the Pebble app has answered.
     */
    class Receiver : BroadcastReceiver() {
        override fun onReceive(c: Context, intent: Intent) {
            val app = c.applicationContext
            val pr = goAsync()
            Thread {
                try {
                    if (intent.action == ACTION_CHECK) check(app, intent.getIntExtra(EXTRA_ATTEMPT, 1)) else nightly(app)
                } catch (e: Exception) {
                    log(app, "Fout: ${e.javaClass.simpleName} ${e.message ?: ""}".trim())
                } finally {
                    pr.finish()
                }
            }.start()
        }
    }
}
