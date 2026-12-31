package re.clet.pebblestrava

import android.annotation.SuppressLint
import android.content.Context
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONArray
import java.io.ByteArrayInputStream

/**
 * The map of the live screen: the whole route, the ridden track and your position. The page comes
 * from the app itself (assets/livemap), so route and position also work without internet; only the
 * map pictures come from OpenStreetMap, and those seen before are kept.
 */
@SuppressLint("ViewConstructor", "SetJavaScriptEnabled")
class LiveMapView(c: Context, serverUrl: String) : WebView(c) {

    // Under the site's own address, so OpenStreetMap sees which app asks (its rules want that).
    private val base = serverUrl.trimEnd('/') + "/app-kaart/"
    private var ready = false
    private var routeVer = -1
    private var trackVer = -1
    private var trackSent = 0
    private var posAt = 0L

    init {
        settings.javaScriptEnabled = true
        settings.cacheMode = WebSettings.LOAD_CACHE_ELSE_NETWORK
        setBackgroundColor(Ui.PAPER)
        contentDescription = "Kaart met de route en je positie"
        webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                val url = request.url.toString()
                if (!url.startsWith(base)) return null
                val name = url.removePrefix(base).substringBefore('?')
                val mime = when (name.substringAfterLast('.')) { "js" -> "text/javascript"; "css" -> "text/css"; else -> "text/html" }
                return try { WebResourceResponse(mime, "utf-8", context.assets.open("livemap/$name")) }
                catch (_: Exception) { WebResourceResponse("text/plain", "utf-8", 404, "Not found", emptyMap(), ByteArrayInputStream(ByteArray(0))) }
            }
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true   // no links away
            override fun onPageFinished(view: WebView, url: String) {
                if (ready || !url.startsWith(base)) return
                ready = true
                js("look('${String.format("#%06X", 0xFFFFFF and Ui.LIME)}', ${Ui.isLight})")
                update()
            }
        }
        loadUrl(base + "index.html")
    }

    private fun js(call: String) = evaluateJavascript("live.$call", null)

    /** Sends what changed since the last time. Called every second while the map is on screen. */
    fun update() {
        if (!ready) return
        if (LiveRide.routeVer != routeVer) {
            routeVer = LiveRide.routeVer
            val pts = JSONArray(); for (p in LiveRide.route) pts.put(point(p.lat, p.lon))
            val nodes = JSONArray(); for (n in LiveRide.routeNodes) nodes.put(JSONArray().put(n.ref).put(n.lat).put(n.lon))
            val stops = JSONArray(); for (s in LiveRide.routeStops) stops.put(JSONArray().put(s.name).put(s.lat).put(s.lon))
            js("route($pts, $nodes, $stops)")
        }
        val (ver, fresh) = LiveRide.trackFrom(trackVer, trackSent)
        if (ver != trackVer) { trackVer = ver; trackSent = 0; js("clearTrack()") }
        if (fresh.isNotEmpty()) {
            trackSent += fresh.size
            val pts = JSONArray(); for ((la, lo) in fresh) pts.put(point(la, lo))
            js("addTrack($pts)")
        }
        val p = LiveRide.pos
        if (p != null && p.at != posAt) { posAt = p.at; js("pos(${p.lat}, ${p.lon}, ${p.accuracyM}, ${p.courseDeg})") }
    }

    private fun point(lat: Double, lon: Double) = JSONArray().put(Math.round(lat * 1e6) / 1e6).put(Math.round(lon * 1e6) / 1e6)

    override fun onSizeChanged(w: Int, h: Int, ow: Int, oh: Int) { super.onSizeChanged(w, h, ow, oh); if (ready) js("size()") }
}
