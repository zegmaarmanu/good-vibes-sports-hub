package re.clet.pebblestrava

import android.content.Context
import android.content.Intent
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity

/**
 * Routes to follow on the watch. Tap a route = follow it on the next ride (tap again =
 * stop following). Long-press = delete. Routes come from a GPX file (picker or
 * "Share to") or from sport.zegmaarmanu.be.
 */
class RoutesActivity : AppCompatActivity() {

    companion object { private const val REQ_PICK = 2001 }

    private lateinit var store: RouteStore
    private lateinit var list: LinearLayout
    private lateinit var notice: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Ui.apply(this)
        store = RouteStore(this)

        val page = Ui.page(this)
        page.addView(Ui.title(this, "Routes op deze telefoon"))
        page.addView(Ui.hint(this, "Tik op een route om ze te volgen tijdens je volgende activiteit. Op de watch wissel je met ▼ tussen cijfers en route. Verwijderen zit onder ⋮."))
        notice = Ui.notice(this)
        page.addView(notice)
        page.addView(Ui.button(this, "Van sport.zegmaarmanu.be halen", primary = true) { download() })
        page.addView(Ui.button(this, "GPX-bestand importeren") { pick() })
        page.addView(Ui.spacer(this, 8))
        list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        page.addView(list)

        setContentView(ScrollView(this).apply {
            setBackgroundColor(Ui.PAPER)
            addView(page)
        })
        handleIncoming(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIncoming(intent)
    }

    override fun onResume() {
        super.onResume()
        reload()
    }

    private fun prefs() = getSharedPreferences(Constants.PREFS_NAME, Context.MODE_PRIVATE)
    private fun activeId() = prefs().getString(Constants.PREF_ACTIVE_ROUTE, "") ?: ""

    private fun reload() {
        list.removeAllViews()
        val routes = store.list()
        if (routes.isEmpty()) {
            list.addView(TextView(this).apply {
                text = "Nog geen routes."
                setTextColor(Ui.MUTED); textSize = 16f
                setPadding(0, Ui.dp(context, 24), 0, 0)
            })
            return
        }
        val active = activeId()
        for (r in routes) {
            val isActive = r.id == active
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                minimumHeight = Ui.dp(context, 64)
                isClickable = true
                setOnClickListener { toggle(r) }
                setOnLongClickListener { confirmDelete(r); true }
            }
            row.addView(TextView(this).apply {
                text = r.name
                setTextColor(Ui.INK); textSize = 17f
                if (isActive) setTypeface(Typeface.DEFAULT, Typeface.BOLD)
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            })
            row.addView(TextView(this).apply {
                text = if (isActive) "${Ui.km(r.distanceM)}  ● volgen" else Ui.km(r.distanceM)
                setTextColor(if (isActive) Ui.ACCENT_INK else Ui.MUTED)
                textSize = 16f
                setTypeface(Typeface.DEFAULT, Typeface.BOLD)
            })
            row.addView(Ui.more(this, "Meer voor ${r.name}") { anchor ->
                android.widget.PopupMenu(this, anchor).apply {
                    menu.add(if (isActive) "Niet meer volgen" else "Volgen").setOnMenuItemClickListener { toggle(r); true }
                    menu.add("Verwijderen").setOnMenuItemClickListener { confirmDelete(r); true }
                }.show()
            }.apply { isFocusable = true })
            list.addView(row)
            list.addView(Ui.divider(this))
        }
    }

    private fun toggle(r: RouteStore.Route) {
        val next = if (activeId() == r.id) "" else r.id
        prefs().edit().putString(Constants.PREF_ACTIVE_ROUTE, next).apply()
        Toast.makeText(this,
            if (next.isEmpty()) "Je volgt geen route meer" else "Je volgt nu: ${r.name}",
            Toast.LENGTH_SHORT).show()
        reload()
    }

    private fun confirmDelete(r: RouteStore.Route) {
        AlertDialog.Builder(this)
            .setTitle("Route verwijderen?")
            .setMessage("${r.name}\n\nEnkel op deze telefoon. Op sport.zegmaarmanu.be blijft ze staan.")
            .setPositiveButton("Verwijderen") { _, _ ->
                if (activeId() == r.id) prefs().edit().putString(Constants.PREF_ACTIVE_ROUTE, "").apply()
                store.delete(r.id); reload()
            }
            .setNegativeButton("Annuleren", null)
            .show()
    }

    // === Import ===

    private fun pick() {
        val i = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*"   // GPX has no reliable MIME type across apps
        }
        @Suppress("DEPRECATION")
        startActivityForResult(i, REQ_PICK)
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        @Suppress("DEPRECATION")
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == REQ_PICK && resultCode == RESULT_OK) data?.data?.let { importUri(it) }
    }

    private fun handleIncoming(intent: Intent?) {
        intent ?: return
        val uri: Uri? = when (intent.action) {
            Intent.ACTION_VIEW -> intent.data
            Intent.ACTION_SEND -> if (Build.VERSION.SDK_INT >= 33)
                intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
            else @Suppress("DEPRECATION") intent.getParcelableExtra(Intent.EXTRA_STREAM)
            else -> null
        }
        if (uri != null) importUri(uri)
    }

    private fun importUri(uri: Uri) {
        Thread {
            val route = try {
                val text = contentResolver.openInputStream(uri)?.bufferedReader()?.use { it.readText() } ?: ""
                val fallback = uri.lastPathSegment?.substringAfterLast('/')?.removeSuffix(".gpx") ?: "Route"
                store.importGpx(text, fallback)
            } catch (e: Exception) { null }
            Handler(Looper.getMainLooper()).post {
                if (route == null) {
                    Ui.say(notice, "In dit bestand zit geen route. Kies een GPX-bestand met een track of een route.")
                } else {
                    prefs().edit().putString(Constants.PREF_ACTIVE_ROUTE, route.id).apply()
                    Ui.say(notice, "")
                    Toast.makeText(this, "Geïmporteerd: ${route.name} (${Ui.km(route.distanceM)})", Toast.LENGTH_LONG).show()
                    reload()
                }
            }
        }.start()
    }

    private fun download() {
        val server = ServerClient(this)
        if (!server.isPaired) {
            Ui.say(notice, "Deze telefoon is nog niet gekoppeld. Koppel ze op sport.zegmaarmanu.be/koppel; daarna kun je hier routes ophalen.")
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("${MainActivity.DEFAULT_SERVER}/koppel")))
            return
        }
        Ui.say(notice, "Routes ophalen…")
        Thread {
            // What happened stays in the screen: a failure says what to do next.
            val msg = try {
                val n = server.downloadRoutes()
                if (n == 0) "Er staan geen routes op sport.zegmaarmanu.be." else Ui.count(n, "route", "routes") + " opgehaald."
            } catch (e: Exception) {
                val m = e.message ?: ""
                when {
                    m == "HTTP 401" || m == "HTTP 403" -> "De site kent deze telefoon niet meer. Koppel ze opnieuw op sport.zegmaarmanu.be/koppel."
                    m.startsWith("HTTP ") -> "De site gaf een fout ($m). Probeer het later opnieuw."
                    else -> "Geen verbinding met sport.zegmaarmanu.be. Kijk of je internet hebt en probeer het opnieuw."
                }
            }
            Handler(Looper.getMainLooper()).post {
                Ui.say(notice, msg)
                reload()
            }
        }.start()
    }
}
