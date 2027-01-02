package re.clet.pebblestrava

import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.ColorDrawable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.BaseAdapter
import android.widget.LinearLayout
import android.widget.ListView
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.FileProvider
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** The recordings on this phone. Tap = share GPX; the ⋮ of a row (or long-press) = share or delete. */
class RidesActivity : AppCompatActivity() {

    private lateinit var store: RideStore
    private lateinit var listView: ListView
    private lateinit var emptyView: TextView
    private lateinit var notice: TextView
    private var rides: List<RideStore.Ride> = emptyList()


    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Ui.apply(this)
        store = RideStore(this)

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Ui.PAPER)
            setPadding(dp(20), dp(20), dp(20), 0)
        }
        root.addView(Ui.title(this, "Opnames op deze telefoon"))
        root.addView(Ui.hint(this, "Tik op een opname om de GPX te delen (Strava, Komoot, Drive…). Verwijderen zit onder ⋮. Een ✓ betekent dat ze op sport.zegmaarmanu.be staat."))
        notice = Ui.notice(this)
        root.addView(notice)
        emptyView = TextView(this).apply {
            text = "Nog geen opnames. Ze komen hier vanzelf terwijl je opneemt."
            setTextColor(Ui.MUTED)
            textSize = 16f
            gravity = Gravity.CENTER
            setPadding(0, dp(40), 0, 0)
        }
        listView = ListView(this).apply {
            divider = ColorDrawable(Ui.LINE)
            dividerHeight = 1
            adapter = RideAdapter()
            setOnItemClickListener { _, _, pos, _ -> share(rides[pos]) }
            setOnItemLongClickListener { _, _, pos, _ -> confirmDelete(rides[pos]); true }
        }
        root.addView(emptyView)
        root.addView(listView, LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        setContentView(root)
    }

    override fun onResume() {
        super.onResume()
        reload()
    }

    private fun reload() {
        rides = store.list()
        emptyView.visibility = if (rides.isEmpty()) View.VISIBLE else View.GONE
        (listView.adapter as BaseAdapter).notifyDataSetChanged()
    }

    // === Actions ===

    private fun share(ride: RideStore.Ride) {
        Thread {
            var empty = false
            val result = try {
                val data = store.readData(ride.id)
                if (data.points.isEmpty()) { empty = true; null } else {
                    val name = displayName(ride)
                    // Live ride: stats are not final yet, compute them from the points.
                    val dist = if (ride.state == RideStore.STATE_DONE) ride.distanceM else distanceOf(data.points)
                    val dur  = if (ride.state == RideStore.STATE_DONE) ride.durationS else movingDurationS(data.points)
                    val hr   = if (ride.state == RideStore.STATE_DONE) ride.avgHr else avgHrOf(data.hr)
                    val gpx  = GpxBuilder.build(name, ride.sport,
                        GpxBuilder.desc(dist, dur, hr, false), data.points, data.hr)
                    val dir = File(cacheDir, "share").apply { mkdirs() }
                    dir.listFiles()?.forEach { it.delete() }   // keep the cache small
                    File(dir, GpxBuilder.fileName(name, ride.id)).apply { writeText(gpx) }
                }
            } catch (e: Exception) {
                null
            }
            Handler(Looper.getMainLooper()).post {
                if (result == null) {
                    // Say what really happened: no points, or making the file failed.
                    Ui.say(notice, if (empty) "${displayName(ride)} heeft geen GPS-punten, dus er is geen GPX om te delen."
                        else "De GPX van ${displayName(ride)} maken lukte niet. Probeer het opnieuw.")
                    return@post
                }
                Ui.say(notice, "")
                val uri = FileProvider.getUriForFile(this, "$packageName.fileprovider", result)
                val send = Intent(Intent.ACTION_SEND).apply {
                    type = "application/gpx+xml"
                    putExtra(Intent.EXTRA_STREAM, uri)
                    putExtra(Intent.EXTRA_SUBJECT, result.name)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                startActivity(Intent.createChooser(send, "GPX delen"))
            }
        }.start()
    }

    private fun menu(anchor: View, ride: RideStore.Ride) {
        android.widget.PopupMenu(this, anchor).apply {
            menu.add("GPX delen").setOnMenuItemClickListener { share(ride); true }
            menu.add("Verwijderen").setOnMenuItemClickListener { confirmDelete(ride); true }
        }.show()
    }

    private fun confirmDelete(ride: RideStore.Ride) {
        if (ride.state == RideStore.STATE_RECORDING) {
            Ui.say(notice, "Deze opname loopt nog. Stop ze eerst op de watch; daarna kun je ze verwijderen.")
            return
        }
        AlertDialog.Builder(this)
            .setTitle("Opname verwijderen?")
            .setMessage("${displayName(ride)}\n${dateText(ride)}\n\nEnkel op deze telefoon. Dit kun je niet ongedaan maken. " +
                "Een GPX in Downloads en de kopie op sport.zegmaarmanu.be blijven staan.")
            .setPositiveButton("Verwijderen") { _, _ -> store.delete(ride.id); reload() }
            .setNegativeButton("Annuleren", null)
            .show()
    }

    // === Formatting ===

    private fun sportLabel(sport: Int) = when (sport) {
        Constants.SPORT_CYCLING -> "Fietsen"
        Constants.SPORT_RUNNING -> "Lopen"
        else                    -> "Wandelen"
    }

    private fun displayName(r: RideStore.Ride) = r.name.ifBlank { sportLabel(r.sport) }

    private fun dateText(r: RideStore.Ride): String =
        SimpleDateFormat("EEE d MMM yyyy · HH:mm", Locale.getDefault()).format(Date(r.id))

    private fun statsText(r: RideStore.Ride): String {
        if (r.state == RideStore.STATE_RECORDING) return "Wordt opgenomen…"
        val parts = mutableListOf<String>()
        parts.add(String.format(Locale.getDefault(), "%.2f km", r.distanceM / 1000.0))
        val h = r.durationS / 3600; val m = (r.durationS % 3600) / 60
        parts.add(if (h > 0) "${h}h ${"%02d".format(m)}" else "${m} min")
        if (r.avgHr > 0) parts.add("♥ ${r.avgHr}")
        if (r.state == RideStore.STATE_INTERRUPTED) parts.add("onderbroken")
        if (r.syncedAt > 0) parts.add("✓")
        return parts.joinToString("  ·  ")
    }

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    private inner class RideAdapter : BaseAdapter() {
        override fun getCount() = rides.size
        override fun getItem(position: Int) = rides[position]
        override fun getItemId(position: Int) = rides[position].id

        override fun getView(position: Int, convertView: View?, parent: ViewGroup?): View {
            // Three lines of text, and the "more" button on the right.
            val outer = (convertView as? LinearLayout) ?: LinearLayout(this@RidesActivity).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setBackgroundColor(Ui.PAPER)
                addView(LinearLayout(this@RidesActivity).apply {
                    orientation = LinearLayout.VERTICAL
                    setPadding(0, dp(12), 0, dp(12))
                    repeat(3) { addView(TextView(this@RidesActivity)) }
                }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
                addView(Ui.more(this@RidesActivity, "") { })
            }
            val row = outer.getChildAt(0) as LinearLayout
            val r = rides[position]
            (outer.getChildAt(1) as TextView).apply {
                contentDescription = "Meer voor ${displayName(r)}"
                setOnClickListener { menu(it, r) }
            }
            (row.getChildAt(0) as TextView).apply {
                text = displayName(r)
                setTextColor(Ui.INK)
                textSize = 17f
                setTypeface(null, Typeface.BOLD)
            }
            (row.getChildAt(1) as TextView).apply {
                text = "${sportLabel(r.sport)}  ·  ${dateText(r)}"
                setTextColor(Ui.MUTED)
                textSize = 14f
            }
            (row.getChildAt(2) as TextView).apply {
                text = statsText(r)
                setTextColor(if (r.state == RideStore.STATE_RECORDING) Ui.ACCENT_INK else Ui.INK)
                textSize = 16f
                setTypeface(null, Typeface.BOLD)
                setPadding(0, dp(4), 0, 0)
            }
            return outer
        }
    }
}
