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

/** List of recorded rides. Tap = share GPX, long-press = delete. */
class RidesActivity : AppCompatActivity() {

    private lateinit var store: RideStore
    private lateinit var listView: ListView
    private lateinit var emptyView: TextView
    private var rides: List<RideStore.Ride> = emptyList()

    private val orange = Color.parseColor("#FC4C02")

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = RideStore(this)

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#0F0F0F"))
            setPadding(dp(20), dp(20), dp(20), 0)
        }
        root.addView(TextView(this).apply {
            text = "My rides"
            setTextColor(orange)
            textSize = 20f
            setTypeface(typeface, Typeface.BOLD)
        })
        root.addView(TextView(this).apply {
            text = "Tap a ride to share its GPX (Strava, Komoot, Drive…). Long-press to delete."
            setTextColor(Color.parseColor("#888888"))
            textSize = 12f
            setPadding(0, dp(4), 0, dp(12))
        })
        emptyView = TextView(this).apply {
            text = "No rides yet. Rides are saved here from now on, while you record."
            setTextColor(Color.parseColor("#888888"))
            textSize = 14f
            gravity = Gravity.CENTER
            setPadding(0, dp(40), 0, 0)
        }
        listView = ListView(this).apply {
            divider = ColorDrawable(Color.TRANSPARENT)
            dividerHeight = dp(8)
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
            val result = try {
                val data = store.readData(ride.id)
                if (data.points.isEmpty()) null else {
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
                    Toast.makeText(this, "This ride has no GPS points", Toast.LENGTH_SHORT).show()
                    return@post
                }
                val uri = FileProvider.getUriForFile(this, "$packageName.fileprovider", result)
                val send = Intent(Intent.ACTION_SEND).apply {
                    type = "application/gpx+xml"
                    putExtra(Intent.EXTRA_STREAM, uri)
                    putExtra(Intent.EXTRA_SUBJECT, result.name)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                startActivity(Intent.createChooser(send, "Share GPX"))
            }
        }.start()
    }

    private fun confirmDelete(ride: RideStore.Ride) {
        if (ride.state == RideStore.STATE_RECORDING) {
            Toast.makeText(this, "Stop this ride on the watch first", Toast.LENGTH_SHORT).show()
            return
        }
        AlertDialog.Builder(this)
            .setTitle("Delete ride?")
            .setMessage("${displayName(ride)}\n${dateText(ride)}\n\nThis cannot be undone. " +
                "A GPX already saved in Downloads stays there.")
            .setPositiveButton("Delete") { _, _ -> store.delete(ride.id); reload() }
            .setNegativeButton("Cancel", null)
            .show()
    }

    // === Formatting ===

    private fun sportLabel(sport: Int) = when (sport) {
        Constants.SPORT_CYCLING -> "Ride"
        Constants.SPORT_RUNNING -> "Run"
        else                    -> "Walk"
    }

    private fun displayName(r: RideStore.Ride) = r.name.ifBlank { sportLabel(r.sport) }

    private fun dateText(r: RideStore.Ride): String =
        SimpleDateFormat("EEE d MMM yyyy · HH:mm", Locale.getDefault()).format(Date(r.id))

    private fun statsText(r: RideStore.Ride): String {
        if (r.state == RideStore.STATE_RECORDING) return "Recording now…"
        val parts = mutableListOf<String>()
        parts.add(String.format(Locale.getDefault(), "%.2f km", r.distanceM / 1000.0))
        val h = r.durationS / 3600; val m = (r.durationS % 3600) / 60
        parts.add(if (h > 0) "${h}h ${"%02d".format(m)}" else "${m} min")
        if (r.avgHr > 0) parts.add("♥ ${r.avgHr}")
        if (r.state == RideStore.STATE_INTERRUPTED) parts.add("interrupted")
        return parts.joinToString("  ·  ")
    }

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    private inner class RideAdapter : BaseAdapter() {
        override fun getCount() = rides.size
        override fun getItem(position: Int) = rides[position]
        override fun getItemId(position: Int) = rides[position].id

        override fun getView(position: Int, convertView: View?, parent: ViewGroup?): View {
            val row = (convertView as? LinearLayout) ?: LinearLayout(this@RidesActivity).apply {
                orientation = LinearLayout.VERTICAL
                setBackgroundColor(Color.parseColor("#1A1A1A"))
                setPadding(dp(14), dp(12), dp(14), dp(12))
                repeat(3) { addView(TextView(this@RidesActivity)) }
            }
            val r = rides[position]
            (row.getChildAt(0) as TextView).apply {
                text = displayName(r)
                setTextColor(Color.WHITE)
                textSize = 15f
                setTypeface(null, Typeface.BOLD)
            }
            (row.getChildAt(1) as TextView).apply {
                text = "${sportLabel(r.sport)}  ·  ${dateText(r)}"
                setTextColor(Color.parseColor("#888888"))
                textSize = 12f
            }
            (row.getChildAt(2) as TextView).apply {
                text = statsText(r)
                setTextColor(if (r.state == RideStore.STATE_RECORDING) orange else Color.parseColor("#DDDDDD"))
                textSize = 14f
                setPadding(0, dp(4), 0, 0)
            }
            return row
        }
    }
}
