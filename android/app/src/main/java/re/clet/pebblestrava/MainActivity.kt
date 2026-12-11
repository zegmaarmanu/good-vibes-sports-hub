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
 * Start screen: a short status list (each row says what to do when something is
 * missing) and two big buttons, Rides and Routes. See DESIGN.md.
 */
class MainActivity : AppCompatActivity() {

    companion object {
        private const val REQ_PERMS = 1001
        const val DEFAULT_SERVER = "https://sport.zegmaarmanu.be"
    }

    private lateinit var server: ServerClient
    private val rows = mutableMapOf<String, Pair<TextView, TextView>>()
    private var serverOnline: Boolean? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        server = ServerClient(this)

        val page = Ui.page(this)
        page.addView(Ui.title(this, "Sports HUB"))
        page.addView(Ui.hint(this, "Start een rit op je Pebble. Hier zie je of alles klaarstaat."))

        fun addRow(key: String, label: String, onClick: () -> Unit) {
            val (row, views) = Ui.statusRow(this)
            views.first.text = label
            row.setOnClickListener { onClick() }
            page.addView(row)
            page.addView(Ui.divider(this))
            rows[key] = views
        }
        addRow("watch", "Watch-app") { }
        addRow("location", "Locatie") { if (!allPermissionsGranted()) requestPermissions() else openAppSettings() }
        addRow("battery", "Batterij") {
            if (!isBatteryOptimizationExempted()) startActivity(
                Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).setData(Uri.parse("package:$packageName")))
        }
        addRow("server", "Online") {
            if (!server.isPaired) {
                startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("$DEFAULT_SERVER/koppel")))
            } else {
                startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(server.serverUrl)))
            }
        }
        addRow("route", "Route") { startActivity(Intent(this, RoutesActivity::class.java)) }

        page.addView(Ui.spacer(this, 24))
        page.addView(Ui.button(this, "Ritten", primary = true) {
            startActivity(Intent(this, RidesActivity::class.java))
        })
        page.addView(Ui.button(this, "Routes") {
            startActivity(Intent(this, RoutesActivity::class.java))
        })

        setContentView(ScrollView(this).apply {
            setBackgroundColor(Ui.PAPER)
            addView(page, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT))
        })

        handlePairIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handlePairIntent(intent)
    }

    /** gvsports://pair?server=https://sport.zegmaarmanu.be&token=... (from the web app). */
    private fun handlePairIntent(intent: Intent?) {
        val data = intent?.data ?: return
        if (data.scheme != "gvsports" || data.host != "pair") return
        val url = data.getQueryParameter("server") ?: DEFAULT_SERVER
        val token = data.getQueryParameter("token") ?: return
        if (!url.startsWith("https://") && !url.startsWith("http://")) return
        server.pair(url, token)
        serverOnline = null
        Toast.makeText(this, "Gekoppeld met $url", Toast.LENGTH_LONG).show()
        refreshServer()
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
                if (n > 0) Toast.makeText(this, "$n rit(ten) online gezet", Toast.LENGTH_SHORT).show()
            }
        }.start()
    }

    private fun set(key: String, ok: Boolean, text: String) {
        rows[key]?.second?.apply {
            this.text = text
            setTextColor(if (ok) Ui.INK else Ui.ACCENT)
        }
    }

    private fun updateUi() {
        val watchOpen = prefs().getLong(Constants.PREF_LAST_APP_OPENED, 0L) > 0L
        set("watch", watchOpen,
            when {
                !isCoreAppInstalled() -> "Pebble-app ontbreekt"
                watchOpen -> "open ✓"
                else -> "open hem op de watch"
            })
        set("location", allPermissionsGranted(), if (allPermissionsGranted()) "✓" else "Toestaan ›")
        set("battery", isBatteryOptimizationExempted(),
            if (isBatteryOptimizationExempted()) "✓" else "Uitzetten ›")
        set("server", server.isPaired && serverOnline != false, when {
            !server.isPaired -> "Koppelen ›"
            serverOnline == null -> "…"
            serverOnline == true -> "✓"
            else -> "geen verbinding"
        })
        val routeId = prefs().getString(Constants.PREF_ACTIVE_ROUTE, "") ?: ""
        val route = if (routeId.isEmpty()) null else RouteStore(this).load(routeId)
        set("route", true, route?.name?.take(22) ?: "geen ›")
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
