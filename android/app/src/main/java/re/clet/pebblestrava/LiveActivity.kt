package re.clet.pebblestrava

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.GestureDetector
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.sin

/**
 * Live during an activity. "Kaart": the route, what you rode and exactly where you are. "Waarden": the same screens as on the watch, with the same numbers, at phone
 * size. Swipe or use the arrows for the other screens; tap a box to choose what it shows (the
 * watch changes with it at once); switch to another screen set at the top.
 */
class LiveActivity : AppCompatActivity() {

    private lateinit var status: TextView
    private lateinit var tabs: LinearLayout
    private lateinit var mapBox: LinearLayout
    private lateinit var valuesBox: ScrollView
    private lateinit var where: TextView
    private lateinit var cells: LinearLayout
    private var map: LiveMapView? = null
    private var showMap = true
    private lateinit var setBtn: TextView
    private lateinit var pageView: LivePageView
    private lateinit var pageText: TextView
    private var screens = WatchScreens.DEFAULT
    private var page = 0
    private val handler = Handler(Looper.getMainLooper())
    private val tick = object : Runnable {
        override fun run() { refresh(); handler.postDelayed(this, 1000) }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Ui.apply(this)
        showMap = prefs().getBoolean(PREF_MAP, true)
        val pad = Ui.dp(this, 16)
        val root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setBackgroundColor(Ui.PAPER) }
        status = Ui.title(this, "").apply { textSize = 20f; setPadding(pad, pad, pad, pad / 2) }
        root.addView(status)
        tabs = LinearLayout(this).apply { setPadding(pad, 0, pad, 0) }
        root.addView(tabs)
        mapBox = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        where = TextView(this).apply {
            textSize = 20f; setTypeface(android.graphics.Typeface.DEFAULT, android.graphics.Typeface.BOLD)
            gravity = Gravity.CENTER_VERTICAL; minHeight = Ui.dp(this@LiveActivity, 52); setPadding(pad, 0, pad, 0)
        }
        cells = LinearLayout(this).apply { setPadding(pad, Ui.dp(this@LiveActivity, 8), pad, pad) }
        mapBox.addView(where)
        mapBox.addView(cells)
        val full = LinearLayout.LayoutParams.MATCH_PARENT
        root.addView(mapBox, LinearLayout.LayoutParams(full, 0, 1f))
        val p = Ui.page(this).apply { setPadding(paddingLeft, Ui.dp(this@LiveActivity, 8), paddingRight, paddingBottom) }
        setBtn = Ui.button(this, "") { pickSet() }
        p.addView(setBtn)
        pageView = LivePageView(this, { box -> pickField(box) }, { d -> turn(d) })
        p.addView(pageView)
        pageText = TextView(this).apply { textSize = 15f; setTextColor(Ui.MUTED); gravity = Gravity.CENTER }
        p.addView(Ui.buttonRow(this,
            Ui.button(this, "‹ Vorige") { turn(-1) },
            Ui.button(this, "Volgende ›") { turn(1) }))
        p.addView(pageText)
        p.addView(Ui.hint(this, "Tik een vak aan om te kiezen wat erin staat; de watch past meteen mee aan. Veeg voor het volgende scherm."))
        p.addView(Ui.button(this, "Alle schermen en sets bewerken") { startActivity(Intent(this, WatchScreensActivity::class.java)) })
        valuesBox = ScrollView(this).apply { addView(p) }
        root.addView(valuesBox, LinearLayout.LayoutParams(full, 0, 1f))
        setContentView(root)
        show(showMap)
    }

    private fun prefs() = getSharedPreferences(Constants.PREFS_NAME, Context.MODE_PRIVATE)

    /** Map or values; the choice is kept for the next time. */
    private fun show(asMap: Boolean) {
        showMap = asMap
        prefs().edit().putBoolean(PREF_MAP, asMap).apply()
        tabs.removeAllViews()
        tabs.addView(Ui.buttonRow(this,
            Ui.button(this, "Kaart", on = asMap) { show(true) },
            Ui.button(this, "Waarden", on = !asMap) { show(false) }))
        if (asMap && map == null) map = LiveMapView(this, ServerClient(this).serverUrl.ifEmpty { MainActivity.DEFAULT_SERVER }).also {
            mapBox.addView(it, 0, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))
        }
        mapBox.visibility = if (asMap) View.VISIBLE else View.GONE
        valuesBox.visibility = if (asMap) View.GONE else View.VISIBLE
        refresh()
    }

    /** Under the map: where you are on the route, and what you need next. */
    private fun refreshMap(sn: LiveRide.Snap) {
        map?.update()
        val (text, alert) = LiveRide.where(LiveRide.state, sn.nav, LiveRide.routeM, LiveRide.pos, System.currentTimeMillis())
        where.text = text
        where.setTextColor(if (alert) Color.BLACK else Ui.INK)
        where.setBackgroundColor(if (alert) Ui.LIME else Ui.PAPER)
        val fields = if (sn.nav == null) listOf(4, 5, 1) else listOf(9, if (sn.node != null) 18 else 4, 8)
        cells.removeAllViews()
        for (f in fields) {
            val c = LiveRide.cell(f, sn)
            cells.addView(LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                addView(TextView(this@LiveActivity).apply { this.text = c.label; textSize = 12f; maxLines = 1; setTextColor(Ui.MUTED) })
                addView(TextView(this@LiveActivity).apply {
                    this.text = "${c.value} ${c.unit}".trim(); textSize = 20f; maxLines = 1; setTextColor(Ui.INK)
                    setTypeface(android.graphics.Typeface.DEFAULT, android.graphics.Typeface.BOLD)
                })
            }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        }
    }

    override fun onDestroy() { map?.destroy(); map = null; super.onDestroy() }

    override fun onResume() { super.onResume(); map?.onResume(); handler.post(tick) }
    override fun onPause() { super.onPause(); map?.onPause(); handler.removeCallbacks(tick) }

    private companion object { const val PREF_MAP = "live_show_map" }

    private fun refresh() {
        screens = WatchScreensActivity.load(this)
        if (page >= screens.pages.size) page = 0
        val sets = ScreenSets.load(this)
        setBtn.text = "Schermset: ${sets.current.name} ›"
        val st = LiveRide.state
        val sport = ScreenSets.sportName(LiveRide.sport).lowercase()
        status.text = when (st) {
            Constants.STATUS_ACTIVE -> "● Opname loopt · $sport"
            Constants.STATUS_PAUSED -> "❚❚ Gepauzeerd · $sport"
            else -> "Geen opname bezig"
        }
        pageText.text = "Scherm ${page + 1} van ${screens.pages.size}" +
            if (st == Constants.STATUS_NONE) " · zo ziet het eruit tijdens een activiteit" else ""
        val sn = LiveRide.snap(screens)
        if (showMap) refreshMap(sn) else pageView.show(screens, page, sn)
    }

    private fun turn(d: Int) {
        val n = screens.pages.size
        if (n == 0) return
        page = ((page + d) % n + n) % n
        refresh()
    }

    private fun pickSet() {
        val sets = ScreenSets.load(this)
        val names = sets.sets.map { "${it.name}  ·  ${ScreenSets.sportName(it.sport)}" }.toTypedArray()
        AlertDialog.Builder(this).setTitle("Schermset")
            .setSingleChoiceItems(names, sets.active) { d, which ->
                ScreenSets.activate(this, which); page = 0; refresh(); d.dismiss()
            }.setNegativeButton("Annuleren", null).show()
    }

    private fun pickField(box: Int) {
        val pg = screens.pages.getOrNull(page) ?: return
        val names = WatchScreens.FIELDS.map { it.name + if (it.needsRoute) "  (route)" else "" }.toTypedArray()
        val current = WatchScreens.FIELDS.indexOfFirst { it.id == pg.fields.getOrElse(box) { 0 } }
        AlertDialog.Builder(this).setTitle("Vak ${box + 1}")
            .setSingleChoiceItems(names, current) { d, which ->
                val f = pg.fields.toMutableList().also { while (it.size < WatchScreens.CELLS) it.add(0) }
                f[box] = WatchScreens.FIELDS[which].id
                val next = screens.withPage(page, pg.copy(fields = f))
                ScreenSets.save(this, ScreenSets.load(this).withCurrent(next))
                WatchScreensActivity.send(this)
                refresh()
                d.dismiss()
            }.show()
    }

    /** One watch screen with live values, drawn as the watch draws it (200 x 206, scaled). */
    @SuppressLint("ViewConstructor")
    class LivePageView(c: Context, val onBox: (Int) -> Unit, val onSwipe: (Int) -> Unit) : View(c) {
        private var screens = WatchScreens.DEFAULT
        private var page = 0
        private var snap: LiveRide.Snap? = null
        private val p = Paint(Paint.ANTI_ALIAS_FLAG)
        private val gestures = GestureDetector(c, object : GestureDetector.SimpleOnGestureListener() {
            override fun onDown(e: MotionEvent) = true
            override fun onSingleTapUp(e: MotionEvent): Boolean {
                val s = width / 200f
                val boxes = WatchScreens.layout(screens.pages.getOrNull(page)?.layout ?: 5).boxes
                val i = boxes.indexOfFirst { e.x / s >= it[0] && e.x / s < it[0] + it[2] && e.y / s >= it[1] && e.y / s < it[1] + it[3] }
                if (i >= 0) onBox(i)
                return true
            }
            override fun onFling(e1: MotionEvent?, e2: MotionEvent, vx: Float, vy: Float): Boolean {
                if (abs(vx) > abs(vy) && abs(vx) > 400) { onSwipe(if (vx < 0) 1 else -1); return true }
                return false
            }
        })

        init {
            isClickable = true
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT)
                .apply { bottomMargin = Ui.dp(c, 12) }
        }

        fun show(s: WatchScreens, pg: Int, sn: LiveRide.Snap) {
            screens = s; page = pg; snap = sn
            contentDescription = WatchScreens.layout(s.pages.getOrNull(pg)?.layout ?: 5).boxes.indices.joinToString(", ") { i ->
                val c = LiveRide.cell(s.pages[pg].fields.getOrElse(i) { 0 }, sn); "${c.label} ${c.value} ${c.unit}"
            }
            invalidate()
        }

        override fun onMeasure(w: Int, h: Int) {
            val width = MeasureSpec.getSize(w)
            setMeasuredDimension(width, width * WatchScreens.H / WatchScreens.W)
        }

        @SuppressLint("ClickableViewAccessibility")
        override fun onTouchEvent(e: MotionEvent) = gestures.onTouchEvent(e) || super.onTouchEvent(e)

        override fun onDraw(canvas: Canvas) {
            val sn = snap ?: return
            val pg = screens.pages.getOrNull(page) ?: return
            val light = screens.light
            val bg = if (light) Color.WHITE else Color.BLACK
            val fg = if (light) Color.BLACK else Color.WHITE
            val dim = if (light) Color.DKGRAY else Color.LTGRAY
            val s = width / 200f
            p.typeface = Ui.face(true)
            p.style = Paint.Style.FILL; p.color = bg
            canvas.drawRect(0f, 0f, width.toFloat(), height.toFloat(), p)
            WatchScreens.layout(pg.layout).boxes.forEachIndexed { i, b ->
                val r = RectF(b[0] * s, b[1] * s, (b[0] + b[2]) * s, (b[1] + b[3]) * s)
                p.style = Paint.Style.STROKE; p.strokeWidth = 1f * s; p.color = dim
                canvas.drawRect(r.left + 1, r.top + 1, r.right - 1, r.bottom - 1, p)
                val f = pg.fields.getOrElse(i) { 0 }
                when (f) {
                    10 -> drawCompass(canvas, r, s, fg, dim)
                    11 -> drawMap(canvas, r, s, fg, dim)
                    12 -> drawNode(canvas, r, s, sn, fg, dim, light)
                    else -> drawCell(canvas, r, s, LiveRide.cell(f, sn), fg, dim)
                }
            }
        }

        private fun drawCell(c: Canvas, r: RectF, s: Float, cell: LiveRide.Cell, fg: Int, dim: Int) {
            p.style = Paint.Style.FILL; p.isFakeBoldText = true
            p.color = dim; p.textAlign = Paint.Align.LEFT; p.textSize = 11 * s
            c.drawText(cell.label, r.left + 5 * s, r.top + 14 * s, p)
            // The value as large as the box allows, the unit small beside it.
            p.color = fg; p.textAlign = Paint.Align.CENTER
            p.textSize = minOf(r.height() * 0.55f, 46 * s)
            val unitW = if (cell.unit.isEmpty()) 0f else Paint(p).apply { textSize = 12 * s }.measureText(" " + cell.unit)
            val room = r.width() - 10 * s - unitW
            if (p.measureText(cell.value) > room) p.textSize *= room / p.measureText(cell.value)
            val vw = p.measureText(cell.value)
            val cx = r.centerX() - unitW / 2
            val base = r.top + 14 * s + (r.height() - 14 * s) / 2 + p.textSize * 0.36f
            c.drawText(cell.value, cx, base, p)
            if (cell.unit.isNotEmpty()) {
                p.textSize = 12 * s; p.color = dim; p.textAlign = Paint.Align.LEFT
                c.drawText(" " + cell.unit, cx + vw / 2, base, p)
            }
        }

        private fun arrow(c: Canvas, cx: Float, cy: Float, rad: Float, deg: Int, color: Int) {
            val a = Math.toRadians(deg.toDouble())
            fun pt(d: Double, len: Float) = Pair(cx + (sin(a + d) * len).toFloat(), cy - (cos(a + d) * len).toFloat())
            val tip = pt(0.0, rad); val l = pt(2.5, rad); val rr = pt(-2.5, rad); val tail = pt(Math.PI, rad * 0.4f)
            val path = Path().apply { moveTo(tip.first, tip.second); lineTo(l.first, l.second); lineTo(tail.first, tail.second); lineTo(rr.first, rr.second); close() }
            p.style = Paint.Style.FILL; p.color = color
            c.drawPath(path, p)
        }

        private fun drawCompass(c: Canvas, r: RectF, s: Float, fg: Int, dim: Int) {
            p.style = Paint.Style.FILL; p.color = dim; p.textSize = 11 * s; p.textAlign = Paint.Align.LEFT; p.isFakeBoldText = true
            c.drawText("RICHTING", r.left + 5 * s, r.top + 14 * s, p)
            val course = LiveRide.courseDeg
            val rad = minOf(r.width(), r.height() - 16 * s) / 2 - 6 * s
            // North relative to the way you ride (GPS course while moving).
            arrow(c, r.centerX(), r.centerY() + 6 * s, rad, if (course < 0) 0 else -course, Ui.LIME)
            p.color = fg; p.textAlign = Paint.Align.CENTER; p.textSize = 12 * s
            c.drawText(if (course < 0) "N boven" else "N", r.centerX(), r.bottom - 4 * s, p)
        }

        /** The route piece around you, the way you ride up (like the watch, north up when standing). */
        private fun drawMap(c: Canvas, r: RectF, s: Float, fg: Int, dim: Int) {
            p.style = Paint.Style.FILL; p.color = dim; p.textSize = 11 * s; p.textAlign = Paint.Align.LEFT; p.isFakeBoldText = true
            c.drawText(LiveRide.routeName.ifEmpty { "KAART" }.uppercase().take(24), r.left + 5 * s, r.top + 14 * s, p)
            val pts = LiveRide.path
            if (pts.size < 2) {
                p.textAlign = Paint.Align.CENTER; p.textSize = 13 * s
                c.drawText(if (LiveRide.nav == null) "geen route" else "…", r.centerX(), r.centerY(), p); return
            }
            val zoom = 250f    // metres from the centre to the edge of the box
            val cx = r.centerX(); val cy = r.top + 16 * s + (r.height() - 16 * s) * 0.6f
            val k = minOf(r.width(), r.height()) / 2 / zoom
            val up = Math.toRadians((if (LiveRide.courseDeg < 0) 0 else LiveRide.courseDeg).toDouble())
            c.save(); c.clipRect(r)
            val path = Path()
            pts.forEachIndexed { i, (x, y) ->
                val rx = (x * cos(up) - y * sin(up)).toFloat(); val ry = (x * sin(up) + y * cos(up)).toFloat()
                val px = cx + rx * k; val py = cy - ry * k
                if (i == 0) path.moveTo(px, py) else path.lineTo(px, py)
            }
            p.style = Paint.Style.STROKE; p.strokeCap = Paint.Cap.ROUND; p.strokeJoin = Paint.Join.ROUND
            p.color = fg; p.strokeWidth = 9 * s; c.drawPath(path, p)
            p.color = Ui.LIME; p.strokeWidth = 5 * s; c.drawPath(path, p)
            arrow(c, cx, cy, 9 * s, 0, fg)
            c.restore()
        }

        private fun sign(c: Canvas, cx: Float, cy: Float, rad: Float, ref: String, then: Boolean, fg: Int, light: Boolean, s: Float) {
            if (then) {
                p.style = Paint.Style.STROKE; p.strokeWidth = 3 * s; p.color = fg; c.drawCircle(cx, cy, rad, p)
            } else {
                p.style = Paint.Style.FILL; p.color = Ui.LIME; c.drawCircle(cx, cy, rad, p)
                if (light) { p.style = Paint.Style.STROKE; p.strokeWidth = 2 * s; p.color = Color.BLACK; c.drawCircle(cx, cy, rad, p) }
            }
            p.style = Paint.Style.FILL; p.color = if (then) fg else Color.BLACK; p.textAlign = Paint.Align.CENTER; p.isFakeBoldText = true
            p.textSize = rad * (if (ref.length <= 2) 1.1f else 0.8f)
            c.drawText(ref, cx, cy + p.textSize * 0.36f, p)
        }

        /** Next junction: its sign big, the distance, and the one after it as a small outlined sign. */
        private fun drawNode(c: Canvas, r: RectF, s: Float, sn: LiveRide.Snap, fg: Int, dim: Int, light: Boolean) {
            val n = sn.node
            if (n == null || n.ref.isEmpty() || LiveRide.stopFirst(sn)) { drawCell(c, r, s, LiveRide.cell(12, sn), fg, dim); return }
            val (d, unit) = LiveRide.km(n.distM)
            p.style = Paint.Style.FILL; p.isFakeBoldText = true; p.textAlign = Paint.Align.LEFT
            p.color = fg; p.textSize = 16 * s
            c.drawText("$d $unit", r.left + 5 * s, r.top + 18 * s, p)
            val top = r.top + 24 * s
            val rad = minOf(r.height() - 30 * s, r.width() * 0.55f) / 2
            sign(c, r.left + 6 * s + rad, top + (r.bottom - top) / 2, rad, n.ref, false, fg, light, s)
            if (n.nextRef.isNotEmpty()) {
                val tr = minOf(rad * 0.55f, 22 * s)
                val tx = r.right - 6 * s - tr; val ty = top + (r.bottom - top) / 2
                sign(c, tx, ty, tr, n.nextRef, true, fg, light, s)
                p.style = Paint.Style.FILL; p.color = dim; p.textSize = 11 * s; p.textAlign = Paint.Align.CENTER
                c.drawText("DAARNA", tx, ty - tr - 5 * s, p)
            }
        }
    }
}
