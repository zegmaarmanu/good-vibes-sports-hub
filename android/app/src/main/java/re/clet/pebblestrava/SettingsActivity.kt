package re.clet.pebblestrava

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat

/**
 * Settings (the gear tab): status list (each row says what to do when something is
 * missing), light/dark, and the rides and routes stored on this phone. See DESIGN.md.
 */
class SettingsActivity : AppCompatActivity() {

    companion object {
        private const val REQ_PERMS = 1001
    }

    private lateinit var server: ServerClient
    private val rows = mutableMapOf<String, Pair<TextView, TextView>>()
    private val rowViews = mutableMapOf<String, LinearLayout>()
    private var serverOnline: Boolean? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Ui.apply(this)
        server = ServerClient(this)

        val page = Ui.page(this)
        // One screen, no scrolling (DESIGN.md): the status first, then short groups with their
        // choices side by side.
        page.addView(Ui.title(this, "Instellingen"))

        fun addRow(key: String, label: String, onClick: () -> Unit) {
            val (row, views) = Ui.statusRow(this)
            views.first.text = label
            row.setOnClickListener { onClick() }
            Ui.asButton(row)
            rowViews[key] = row
            page.addView(row)
            page.addView(Ui.divider(this))
            rows[key] = views
        }
        addRow("watch", "Watch-app") { PebbleMessenger(this).startWatchApp() }
        addRow("location", "Locatie") { if (!allPermissionsGranted()) requestPermissions() else openAppSettings() }
        addRow("battery", "Batterij") {
            if (!isBatteryOptimizationExempted()) startActivity(
                Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).setData(Uri.parse("package:$packageName")))
        }
        addRow("server", "Online") {
            if (!server.isPaired) {
                startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("${MainActivity.DEFAULT_SERVER}/koppel")))
            } else {
                startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(server.serverUrl)))
            }
        }
        addRow("route", "Route") { startActivity(Intent(this, RoutesActivity::class.java)) }
        addRow("health", "Gezondheid ophalen") { startActivity(Intent(this, HealthActivity::class.java)) }

        page.addView(Ui.section(this, "Watch"))
        page.addView(Ui.button(this, "Watch-schermen indelen", primary = true) {
            startActivity(Intent(this, WatchScreensActivity::class.java))
        })
        page.addView(Ui.button(this, "Live scherm (zoals op de watch)") {
            startActivity(Intent(this, LiveActivity::class.java))
        })

        page.addView(Ui.section(this, "Weergave in de app"))
        val current = Ui.theme(this)
        val short = mapOf("auto" to "Zoals toestel")
        page.addView(Ui.buttonRow(this, *Ui.THEMES.map { (key, label) ->
            Ui.button(this, short[key] ?: label, on = key == current) {
                prefs().edit().putString(Constants.PREF_THEME, key).apply()
                recreate()
            }
        }.toTypedArray()))

        page.addView(Ui.section(this, "Op deze telefoon, ook zonder internet"))
        page.addView(Ui.buttonRow(this,
            Ui.button(this, "Opnames") { startActivity(Intent(this, RidesActivity::class.java)) },
            Ui.button(this, "Routes") { startActivity(Intent(this, RoutesActivity::class.java)) }))
        if (server.isPaired) page.addView(Ui.button(this, "Meer instellingen op de site") {
            startActivity(Intent(this, MainActivity::class.java).putExtra(MainActivity.EXTRA_PATH, "/instellingen")
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
        }.apply { textSize = 16f; minHeight = Ui.dp(this@SettingsActivity, 52); (layoutParams as LinearLayout.LayoutParams).topMargin = Ui.dp(this@SettingsActivity, 10) })

        setContentView(ScrollView(this).apply {
            setBackgroundColor(Ui.PAPER)
            addView(page, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT))
        })
    }

    override fun onResume() {
        super.onResume()
        // The GPS service itself is started by the watch app (PebbleListenerService.onAppOpened).
        updateUi()
        refreshServer()
    }

    /** Checks the server and uploads rides that are still waiting, off the main thread. */
    private fun refreshServer() {
        if (!server.isPaired) { updateUi(); return }
        Thread {
            val ok = server.ping()
            val n = if (ok) try { server.syncRides() } catch (_: Exception) { 0 } else 0
            Handler(Looper.getMainLooper()).post {
                serverOnline = ok
                updateUi()
                if (n > 0) Toast.makeText(this, Ui.count(n, "activiteit", "activiteiten") + " online gezet", Toast.LENGTH_SHORT).show()
            }
        }.start()
    }

    /** A row's value; `tap` = tapping the row does something now (only then it looks and acts tappable). */
    private fun set(key: String, ok: Boolean, text: String, tap: Boolean = true) {
        rows[key]?.second?.apply {
            this.text = text
            setTextColor(if (ok) Ui.INK else Ui.ACCENT_INK)
        }
        rowViews[key]?.apply { isClickable = tap; foreground = if (tap) Ui.ripple() else null }
    }

    private fun updateUi() {
        val watchOpen = prefs().getLong(Constants.PREF_LAST_APP_OPENED, 0L) > 0L
        set("watch", watchOpen,
            when {
                !isCoreAppInstalled() -> "Pebble-app ontbreekt"
                watchOpen -> "Open ✓"
                else -> "Openen ›"
            }, tap = isCoreAppInstalled())
        set("location", allPermissionsGranted(), if (allPermissionsGranted()) "✓" else "Toestaan ›")
        set("battery", isBatteryOptimizationExempted(),
            if (isBatteryOptimizationExempted()) "✓" else "Besparing uitzetten ›", tap = !isBatteryOptimizationExempted())
        set("server", server.isPaired && serverOnline != false, when {
            !server.isPaired -> "Koppelen ›"
            serverOnline == null -> "…"
            serverOnline == true -> "✓"
            else -> "Geen verbinding"
        })
        val routeId = prefs().getString(Constants.PREF_ACTIVE_ROUTE, "") ?: ""
        val route = if (routeId.isEmpty()) null else RouteStore(this).load(routeId)
        set("route", true, route?.name?.take(22) ?: "Geen ›")
        val last = HealthSync.lastSync(this)
        val fresh = last > 0 && System.currentTimeMillis() - last < 2 * 24 * 3600_000L
        set("health", last == 0L || fresh, when {
            last == 0L -> "Nog niet ›"
            else -> "" + android.text.format.DateUtils.getRelativeTimeSpanString(last, System.currentTimeMillis(),
                android.text.format.DateUtils.MINUTE_IN_MILLIS) + " ›"
        })
    }

    // === Checks ===

    private fun isBatteryOptimizationExempted(): Boolean =
        (getSystemService(Context.POWER_SERVICE) as PowerManager).isIgnoringBatteryOptimizations(packageName)

    private fun isCoreAppInstalled(): Boolean = try {
        packageManager.getPackageInfo("coredevices.coreapp", 0); true
    } catch (e: PackageManager.NameNotFoundException) { false }

    private fun allPermissionsGranted(): Boolean {
        fun granted(p: String) = ContextCompat.checkSelfPermission(this, p) == PackageManager.PERMISSION_GRANTED
        val fine = granted(Manifest.permission.ACCESS_FINE_LOCATION)
        val background = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || granted(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
        val notif = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || granted(Manifest.permission.POST_NOTIFICATIONS)
        return fine && background && notif
    }

    private fun requestPermissions() {
        val perms = mutableListOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) perms.add(Manifest.permission.POST_NOTIFICATIONS)
        ActivityCompat.requestPermissions(this, perms.toTypedArray(), REQ_PERMS)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, results: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, results)
        if (requestCode == REQ_PERMS) {
            val fineGranted = results.getOrNull(0) == PackageManager.PERMISSION_GRANTED
            if (fineGranted && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ActivityCompat.requestPermissions(this,
                    arrayOf(Manifest.permission.ACCESS_BACKGROUND_LOCATION), REQ_PERMS + 1)
            }
        }
        updateUi()
    }

    private fun openAppSettings() {
        startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
            data = Uri.fromParts("package", packageName, null)
        })
    }

    private fun prefs() = getSharedPreferences(Constants.PREFS_NAME, Context.MODE_PRIVATE)
}
