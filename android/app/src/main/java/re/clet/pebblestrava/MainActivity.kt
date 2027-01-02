package re.clet.pebblestrava

import android.annotation.SuppressLint
import android.app.DownloadManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.webkit.CookieManager
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity

/**
 * Start screen: the same screens as sport.zegmaarmanu.be (Overview, Rides, Routes),
 * shown from the site in a WebView, with native tabs at the bottom. The gear tab opens
 * the native settings. Recording and following a route stay native (they must work
 * offline). Also handles the pairing link gvsports://pair from the site.
 */
class MainActivity : AppCompatActivity() {

    companion object {
        const val DEFAULT_SERVER = "https://sport.zegmaarmanu.be"
        const val EXTRA_PATH = "path"
    }

    private lateinit var server: ServerClient
    private lateinit var web: WebView
    private lateinit var offline: LinearLayout
    private val tabs = mutableMapOf<String, TextView>()
    private lateinit var liveBar: TextView
    private val liveCheck = Handler(Looper.getMainLooper())
    private val liveTick = object : Runnable {
        override fun run() { showLiveBar(); liveCheck.postDelayed(this, 3000) }
    }
    private var loadedTheme = ""
    private var loadedLight = false
    private lateinit var loadBar: android.widget.ProgressBar
    private var fileCallback: ValueCallback<Array<Uri>>? = null

    private val pickFile = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { res ->
        fileCallback?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(res.resultCode, res.data))
        fileCallback = null
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Ui.apply(this)
        server = ServerClient(this)
        HealthSync.schedule(this)

        web = WebView(this).apply {
            settings.javaScriptEnabled = true      // the site's own scripts (map, confirm dialogs)
            settings.domStorageEnabled = true
            settings.setGeolocationEnabled(true)  // route planner: "vertrek vanaf mijn locatie"
            setBackgroundColor(Ui.PAPER)
            webViewClient = Client()
            webChromeClient = object : WebChromeClient() {
                // A thin bar under the header while a page of the site loads.
                override fun onProgressChanged(view: WebView, progress: Int) {
                    loadBar.progress = progress
                    loadBar.visibility = if (progress < 100) View.VISIBLE else View.INVISIBLE
                }
                override fun onGeolocationPermissionsShowPrompt(origin: String, callback: android.webkit.GeolocationPermissions.Callback) {
                    val ours = Uri.parse(origin).host == Uri.parse(server.serverUrl).host
                    val granted = androidx.core.content.ContextCompat.checkSelfPermission(this@MainActivity,
                        android.Manifest.permission.ACCESS_FINE_LOCATION) == android.content.pm.PackageManager.PERMISSION_GRANTED
                    callback.invoke(origin, ours && granted, false)
                }
                override fun onShowFileChooser(v: WebView, cb: ValueCallback<Array<Uri>>, p: FileChooserParams): Boolean {
                    fileCallback?.onReceiveValue(null)
                    fileCallback = cb
                    return try { pickFile.launch(p.createIntent()); true } catch (_: Exception) { fileCallback = null; false }
                }
            }
            setDownloadListener { url, ua, disposition, mime, _ -> download(url, ua, disposition, mime) }
        }
        buildChrome()

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (web.canGoBack()) web.goBack() else { isEnabled = false; onBackPressedDispatcher.onBackPressed() }
            }
        })

        // Rebuilt by Android (another text size, memory): back to the page that was open, not the start.
        val saved = savedInstanceState?.getString("path")
        if (saved != null) start(saved)
        else if (!handleIntent(intent)) start(intent?.getStringExtra(EXTRA_PATH) ?: "/")
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        val u = Uri.parse(web.url ?: return)
        if (u.host == Uri.parse(server.serverUrl).host && u.path != "/app-login" && u.path != "/login")
            outState.putString("path", (u.path ?: "/") + (u.encodedQuery?.let { "?$it" } ?: ""))
    }

    /**
     * Everything around the web page: header, tabs, live bar. Built again when light or dark
     * changes, with the same WebView, so the page (a route being drawn) stays as it is.
     */
    private fun buildChrome() {
        (web.parent as? android.view.ViewGroup)?.removeView(web)
        tabs.clear()
        offline = Ui.page(this).apply { visibility = View.GONE }
        loadBar = android.widget.ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            progressTintList = android.content.res.ColorStateList.valueOf(Ui.INK)
            progressBackgroundTintList = android.content.res.ColorStateList.valueOf(Ui.PAPER)
            contentDescription = "Pagina laden"
            visibility = View.INVISIBLE       // keeps its 3 dp, so nothing jumps
        }

        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setBackgroundColor(Ui.PAPER)
        }
        fun tab(key: String, label: String, weight: Float, onClick: () -> Unit) {   // wide labels get more room
            val t = TextView(this).apply {
                text = label
                gravity = Gravity.CENTER
                textSize = 13f
                maxLines = 1
                setTypeface(Typeface.DEFAULT, Typeface.BOLD)
                setTextColor(Ui.MUTED)
                minHeight = Ui.dp(this@MainActivity, 60)
                setOnClickListener { onClick() }
                foreground = Ui.ripple()
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, weight)
            }
            tabs[key] = t
            bar.addView(t)
        }
        // Overzicht and Activiteiten are one page on the site (2027-01-01): one tab, which is also the start.
        // Three tabs, evenly spread; the settings are the gear on top (2027-01-01).
        tab("ritten", "Activiteiten", 1f) { open("/activiteiten") }
        tab("routes", "Routes", 1f) { open("/routes") }
        tab("gezondheid", "Gezondheid", 1f) { open("/gezondheid") }

        // During an activity: a bar on top that opens the live screen.
        liveBar = TextView(this).apply {
            gravity = Gravity.CENTER_VERTICAL
            textSize = 16f
            setTypeface(Typeface.DEFAULT, Typeface.BOLD)
            setTextColor(Color.BLACK)
            setBackgroundColor(Ui.LIME)
            val pad = Ui.dp(this@MainActivity, 16)
            setPadding(pad, 0, pad, 0)
            minHeight = Ui.dp(this@MainActivity, 52)
            visibility = View.GONE
            isFocusable = true
            foreground = Ui.ripple()
            Ui.asButton(this)
            setOnClickListener { startActivity(Intent(this@MainActivity, LiveActivity::class.java)) }
        }
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Ui.PAPER)
            // On top: the logo on the left and the settings gear on the right, as on the site on a phone.
            addView(LinearLayout(this@MainActivity).apply {
                gravity = Gravity.CENTER_VERTICAL
                setPadding(Ui.dp(this@MainActivity, 12), 0, Ui.dp(this@MainActivity, 4), 0)
                addView(Ui.logo(this@MainActivity, 36))
                addView(View(this@MainActivity), LinearLayout.LayoutParams(0, 1, 1f))
                addView(android.widget.ImageView(this@MainActivity).apply {
                    // A vector gear with a spoken name; the tap area is 48 dp.
                    val icon = androidx.core.content.ContextCompat.getDrawable(this@MainActivity, R.drawable.ic_settings)!!.mutate()
                    icon.setTint(Ui.INK)
                    setImageDrawable(icon)
                    scaleType = android.widget.ImageView.ScaleType.CENTER
                    contentDescription = "Instellingen"
                    isClickable = true
                    isFocusable = true
                    foreground = Ui.ripple()
                    setOnClickListener { startActivity(Intent(this@MainActivity, SettingsActivity::class.java)) }
                }, LinearLayout.LayoutParams(Ui.dp(this@MainActivity, 48), Ui.dp(this@MainActivity, 48)))
            })
            addView(Ui.divider(this@MainActivity))
            addView(loadBar, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, Ui.dp(this@MainActivity, 3)))
            addView(liveBar)
            addView(web, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))
            addView(offline, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))
            addView(Ui.divider(this@MainActivity))
            addView(bar)
        }
        setContentView(root)
    }

    /** Light or dark for the site: the app decides (also for "Zoals het toestel"), the site follows. */
    private fun siteTheme() = if (Ui.isLight) "light" else "dark"

    /** Light or dark changed (in the settings, or the device itself): new colours, same page. */
    private fun retheme() {
        Ui.apply(this)
        loadedTheme = Ui.theme(this); loadedLight = Ui.isLight
        web.setBackgroundColor(Ui.PAPER)
        buildChrome()
        markTab(Uri.parse(web.url ?: "").path ?: "")
        showLiveBar()
        if (!server.isPaired) { showNotPaired(); return }
        CookieManager.getInstance().apply { setCookie(server.serverUrl, "gvs_theme=${siteTheme()}; path=/"); flush() }
        web.evaluateJavascript("document.documentElement.dataset.theme='${siteTheme()}'", null)
    }

    override fun onConfigurationChanged(newConfig: android.content.res.Configuration) {
        super.onConfigurationChanged(newConfig)
        // Kantelen needs nothing. The device switching to dark or light only matters for "Zoals het toestel".
        val night = (newConfig.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK) ==
            android.content.res.Configuration.UI_MODE_NIGHT_YES
        if (Ui.theme(this) == "auto" && night == loadedLight) retheme()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (!handleIntent(intent)) intent.getStringExtra(EXTRA_PATH)?.let { open(it) }
    }

    private var lookAt = 0L
    /** Asks the site for the look (at most every 20 s); rebuilds the screen when it changed. */
    private fun checkLook(force: Boolean = false) {
        if (!server.isPaired || (!force && System.currentTimeMillis() - lookAt < 20_000)) return
        lookAt = System.currentTimeMillis()
        Thread {
            server.ping()
            if (ServerClient.lookChanged) runOnUiThread {
                if (!isFinishing && !isDestroyed) { ServerClient.lookChanged = false; recreate() }
            }
        }.start()
    }

    override fun onPause() { super.onPause(); liveCheck.removeCallbacks(liveTick) }

    private fun showLiveBar() {
        val st = GpsService.currentWorkoutState
        liveBar.visibility = if (st == Constants.STATUS_NONE) View.GONE else View.VISIBLE
        liveBar.text = if (st == Constants.STATUS_PAUSED) "❚❚  Gepauzeerd · live bekijken ›" else "●  Opname loopt · live bekijken ›"
        // Read out without the signs.
        liveBar.contentDescription = if (st == Constants.STATUS_PAUSED) "Gepauzeerd, live bekijken" else "Opname loopt, live bekijken"
    }

    override fun onResume() {
        super.onResume()
        liveCheck.post(liveTick)
        // Theme changed in the settings: rebuild with the new colours.
        if (loadedTheme.isNotEmpty() && loadedTheme != Ui.theme(this)) retheme()
        if (ServerClient.lookChanged) { ServerClient.lookChanged = false; recreate(); return }
        checkLook()
        HealthSync.appOpened(this)   // steps, heart rate and sleep up to now, at most every half hour
        if (!server.isPaired) showNotPaired()
        // Upload rides that are still waiting (also done after each ride).
        if (server.isPaired) Thread {
            val n = try { server.syncRides() } catch (_: Exception) { 0 }
            if (n > 0) Handler(Looper.getMainLooper()).post {
                Toast.makeText(this, Ui.count(n, "activiteit", "activiteiten") + " online gezet", Toast.LENGTH_SHORT).show()
                // Only the list of activities shows them; never reload a page someone is working in (the planner).
                val p = Uri.parse(web.url ?: "").path ?: ""
                if (p == "/" || p.startsWith("/activiteiten")) web.reload()
            }
        }.start()
    }

    /** First load: log in with the phone's key, set theme and "in the app" cookies. */
    private fun start(path: String) {
        loadedTheme = Ui.theme(this); loadedLight = Ui.isLight
        if (!server.isPaired) { showNotPaired(); return }
        val cm = CookieManager.getInstance()
        cm.setAcceptCookie(true)
        cm.setCookie(server.serverUrl, "gvs_theme=${siteTheme()}; path=/")
        cm.setCookie(server.serverUrl, "gvs_app=1; path=/")
        cm.flush()
        showWeb()
        web.loadUrl("${server.serverUrl}/app-login?next=${Uri.encode(path)}",
            mapOf("Authorization" to "Bearer ${server.token}"))
        markTab(path)
    }

    private fun open(path: String) {
        if (!server.isPaired) { showNotPaired(); return }
        showWeb()
        web.loadUrl(server.serverUrl + path)
        markTab(path)
    }

    private fun markTab(path: String) {
        val key = when {
            path == "/" || path.isEmpty() || path.startsWith("/activiteiten") || path.startsWith("/ritten") -> "ritten"
            path.startsWith("/routes") -> "routes"
            path.startsWith("/gezondheid") -> "gezondheid"
            else -> ""
        }
        for ((k, t) in tabs) {
            val on = k == key
            t.setTextColor(if (on) Ui.INK else Ui.MUTED)
            t.isSelected = on   // TalkBack: "selected"
            t.background = if (on) android.graphics.drawable.LayerDrawable(arrayOf(
                android.graphics.drawable.ColorDrawable(Ui.ON))).apply {
                setLayerInset(0, Ui.dp(this@MainActivity, 18), 0, Ui.dp(this@MainActivity, 18), Ui.dp(this@MainActivity, 56))
            } else null
        }
    }

    private fun showWeb() { web.visibility = View.VISIBLE; offline.visibility = View.GONE }

    private fun showMessage(title: String, text: String, buttons: List<Pair<String, () -> Unit>>) {
        web.visibility = View.GONE
        offline.visibility = View.VISIBLE
        offline.removeAllViews()
        offline.addView(Ui.title(this, title))
        offline.addView(Ui.hint(this, text))
        buttons.forEachIndexed { i, (label, action) -> offline.addView(Ui.button(this, label, primary = i == 0, onClick = action)) }
    }

    private fun showNotPaired() = showMessage("Sports HUB",
        "Koppel deze telefoon met sport.zegmaarmanu.be om je activiteiten, routes en totalen te zien.",
        listOf(
            "Koppelen" to { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("$DEFAULT_SERVER/koppel"))) },
            "Opnames op deze telefoon" to { startActivity(Intent(this, RidesActivity::class.java)) },
        ))

    private fun showOffline() = showMessage("Geen verbinding",
        "sport.zegmaarmanu.be is niet bereikbaar. Je activiteiten blijven op de telefoon en gaan later online.",
        listOf(
            "Opnieuw proberen" to { showWeb(); web.reload() },
            "Opnames op deze telefoon" to { startActivity(Intent(this, RidesActivity::class.java)) },
            "Routes op deze telefoon" to { startActivity(Intent(this, RoutesActivity::class.java)) },
        ))

    /** gvsports://pair (from /koppel) and gvsports://follow?id= (button on a route page). */
    private fun handleIntent(intent: Intent?): Boolean {
        val data = intent?.data ?: return false
        return handleAppLink(data)
    }

    private fun handleAppLink(data: Uri): Boolean {
        if (data.scheme != "gvsports") return false
        when (data.host) {
            "pair" -> {
                val url = data.getQueryParameter("server") ?: DEFAULT_SERVER
                val token = data.getQueryParameter("token") ?: return true
                if (!url.startsWith("https://") && !url.startsWith("http://")) return true
                server.pair(url, token)
                Toast.makeText(this, "Gekoppeld met $url", Toast.LENGTH_LONG).show()
                start("/")
            }
            "follow" -> {
                val id = data.getQueryParameter("id")?.takeIf { it.all(Char::isDigit) } ?: return true
                val startOnWatch = data.getQueryParameter("start") == "1"
                Thread {
                    val r = try { server.downloadRoute(id) } catch (_: Exception) { null }
                    Handler(Looper.getMainLooper()).post {
                        if (r == null) {
                            // An error stays in the screen, with a way on (no toast that disappears).
                            showMessage("Route ophalen lukte niet",
                                "De telefoon kreeg de route niet van sport.zegmaarmanu.be. Kijk of je internet hebt en tik daarna opnieuw op de knop bij de route.",
                                listOf("Terug naar Routes" to { open("/routes") },
                                    "Routes op deze telefoon" to { startActivity(Intent(this, RoutesActivity::class.java)) }))
                        } else {
                            getSharedPreferences(Constants.PREFS_NAME, Context.MODE_PRIVATE).edit()
                                .putString(Constants.PREF_ACTIVE_ROUTE, r.id).apply()
                            if (startOnWatch) PebbleMessenger(this).startWatchApp()
                            // Lasting confirmation on the route page itself, not only a Toast.
                            start("/routes/$id?klaar=1")
                        }
                    }
                }.start()
            }
        }
        return true
    }

    private fun download(url: String, ua: String, disposition: String?, mime: String?) {
        val name = URLUtil.guessFileName(url, disposition, mime)
        val req = DownloadManager.Request(Uri.parse(url))
            .addRequestHeader("Cookie", CookieManager.getInstance().getCookie(url) ?: "")
            .addRequestHeader("User-Agent", ua)
            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
            .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name)
        (getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager).enqueue(req)
        Toast.makeText(this, "$name wordt gedownload", Toast.LENGTH_SHORT).show()
    }

    private inner class Client : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val uri = request.url
            if (uri.scheme == "gvsports") return handleAppLink(uri)
            val host = Uri.parse(server.serverUrl).host
            if (uri.host == host) return false
            startActivity(Intent(Intent.ACTION_VIEW, uri))   // other sites open in the browser
            return true
        }

        override fun onPageFinished(view: WebView, url: String) {
            markTab(Uri.parse(url).path ?: "")
            // Session gone (e.g. phone unpaired on the site): log in again with the key.
            if (Uri.parse(url).path == "/login" && server.isPaired) start("/")
            // Back on the settings after saving: fetch the look, so app and watch follow at once.
            if (Uri.parse(url).path == "/instellingen" && Uri.parse(url).getQueryParameter("ok") != null) checkLook(force = true)
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (request.isForMainFrame) showOffline()
        }
    }
}
