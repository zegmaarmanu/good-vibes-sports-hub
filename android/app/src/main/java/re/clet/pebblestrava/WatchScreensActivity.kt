package re.clet.pebblestrava

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.os.Bundle
import android.view.MotionEvent
import android.view.View
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity

/**
 * Settings › Watch-schermen: the pages you see on the watch during a ride.
 * Per page: a preview of the watch screen (tap a box to choose what it shows)
 * and the layout. Every change is saved and sent to the watch right away.
 */
class WatchScreensActivity : AppCompatActivity() {

    companion object {
        fun load(c: Context): WatchScreens {
            val prefs = c.getSharedPreferences(Constants.PREFS_NAME, Context.MODE_PRIVATE)
            return WatchScreens.fromJson(prefs.getString(Constants.PREF_WATCH_SCREENS, null))
                .copy(maxHr = prefs.getInt(Constants.PREF_MAX_HR, 190))
        }

        /** Sends the screens to the watch (also done each time the watch app opens). */
        fun send(c: Context) = PebbleMessenger(c.applicationContext).sendScreens(load(c).toBytes(), ScreenSets.load(c).watchText())
    }

    private lateinit var screens: WatchScreens
    private lateinit var list: LinearLayout

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Ui.apply(this)
        screens = load(this)
        val page = Ui.page(this)
        page.addView(Ui.title(this, "Watch-schermen"))
        page.addView(Ui.hint(this, "Tijdens een activiteit wissel je met de onderste knop van scherm. Tik een vak aan om te kiezen wat erin staat. Volg je geen route, dan tonen de route-vakken (kaart, afslag, tot het einde) een doorgestreept route-icoontje. Op een scherm met de routekaart zoom je met de middelste knop lang ingedrukt: 125 m, 250 m, 500 m, 1 km. Je kunt tot ${WatchScreens.MAX_PAGES} schermen maken."))
        list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        page.addView(list)
        setContentView(ScrollView(this).apply {
            setBackgroundColor(Ui.PAPER)
            addView(page)
        })
        render()
    }

    private fun save(next: WatchScreens) {
        screens = next
        ScreenSets.save(this, ScreenSets.load(this).withCurrent(next))
        send(this)
        render()
    }

    /** Another set, a new one or a changed name/sport: store, send, show its screens. */
    private fun saveSets(s: ScreenSets) {
        ScreenSets.save(this, s)
        screens = load(this)
        send(this)
        render()
    }

    private fun setsSection() {
        val sets = ScreenSets.load(this)
        list.addView(Ui.title(this, "Schermsets"))
        list.addView(Ui.hint(this, "Elke set heeft zijn eigen schermen en een sport. Start je een activiteit, dan kiest de app de set van die sport. " +
            "Tijdens een activiteit wissel je van set in de app (Live) of op de watch: op het hoofdscherm onderste knop, SCREENS."))
        sets.sets.forEachIndexed { i, e ->
            list.addView(Ui.button(this, "${e.name}  ·  ${ScreenSets.sportName(e.sport)}", on = i == sets.active) {
                if (i != sets.active) saveSets(sets.withActive(i)) else editSet(sets)
            })
        }
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        fun third(v: View) = v.apply {
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginEnd = Ui.dp(this@WatchScreensActivity, 6); bottomMargin = Ui.dp(this@WatchScreensActivity, 12)
            }
        }
        row.addView(third(Ui.button(this, "Naam en sport") { editSet(sets) }))
        if (sets.sets.size < ScreenSets.MAX) row.addView(third(Ui.button(this, "Nieuwe set") {
            saveSets(sets.added("Set ${sets.sets.size + 1}", ScreenSets.ANY)); editSet(ScreenSets.load(this))
        }))
        if (sets.sets.size > 1) row.addView(third(Ui.button(this, "Verwijderen") {
            AlertDialog.Builder(this).setMessage("De set \"${sets.current.name}\" verwijderen?")
                .setPositiveButton("Verwijderen") { _, _ -> saveSets(sets.removed(sets.active)) }
                .setNegativeButton("Annuleren", null).show()
        }))
        list.addView(row)
    }

    /** Name and sport of the active set. */
    private fun editSet(sets: ScreenSets) {
        val e = sets.current
        val name = android.widget.EditText(this).apply {
            setText(e.name); setSingleLine(); filters = arrayOf(android.text.InputFilter.LengthFilter(ScreenSets.NAME_MAX))
        }
        val sports = listOf(Constants.SPORT_CYCLING, Constants.SPORT_RUNNING, Constants.SPORT_WALKING, ScreenSets.ANY)
        var sport = e.sport
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            val pad = Ui.dp(this@WatchScreensActivity, 20); setPadding(pad, pad / 2, pad, 0)
            addView(name)
            val group = android.widget.RadioGroup(this@WatchScreensActivity)
            sports.forEachIndexed { k, sp ->
                group.addView(android.widget.RadioButton(this@WatchScreensActivity).apply {
                    id = k + 1; text = ScreenSets.sportName(sp); isChecked = sp == e.sport
                })
            }
            group.setOnCheckedChangeListener { _, id -> sport = sports[id - 1] }
            addView(group)
        }
        AlertDialog.Builder(this).setTitle("Naam en sport").setView(box)
            .setPositiveButton("Bewaren") { _, _ ->
                saveSets(sets.withEntry(sets.active, e.copy(name = ScreenSets.cleanName(name.text.toString()), sport = sport)))
            }
            .setNegativeButton("Annuleren", null).show()
    }

    private fun render() {
        list.removeAllViews()
        setsSection()
        list.addView(Ui.title(this, "Kleuren op de watch"))
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        fun half(v: View) = v.apply {
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginEnd = Ui.dp(this@WatchScreensActivity, 6); bottomMargin = Ui.dp(this@WatchScreensActivity, 12)
            }
        }
        row.addView(half(Ui.button(this, "Donker", on = !screens.light) { save(screens.copy(light = false)) }))
        row.addView(half(Ui.button(this, "Licht", on = screens.light) { save(screens.copy(light = true)) }))
        list.addView(row)

        list.addView(Ui.title(this, "Lopen"))
        list.addView(Ui.hint(this, "Bij elke km trilt de watch twee keer kort en toont hij de tijd van die km. " +
            "Vakken voor lopers: Tempo laatste km, Gem. tempo, Hartslagzone (volgens je max. hartslag op de site: ${screens.maxHr}) en Tempocoach."))
        val srow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        srow.addView(half(Ui.button(this, "Km-melding uit", on = !screens.splits) { save(screens.copy(splits = false)) }))
        srow.addView(half(Ui.button(this, "Km-melding aan", on = screens.splits) { save(screens.copy(splits = true)) }))
        list.addView(srow)
        list.addView(Ui.hint(this, if (screens.pace == 0) "Tempocoach: kies een doeltempo. De watch toont dan hoeveel seconden je voor (AHEAD) of achter (BEHIND) ligt."
            else "Tempocoach: doeltempo ${screens.pace / 60}:${"%02d".format(screens.pace % 60)} /km. Tik op het tempo om de coach uit te zetten."))
        fun pace(d: Int) = save(screens.copy(pace = ((if (screens.pace == 0) WatchScreens.PACE_DEFAULT else screens.pace) + d)
            .coerceIn(WatchScreens.PACE_MIN, WatchScreens.PACE_MAX)))
        list.addView(Ui.buttonRow(this,
            Ui.button(this, "− 5 s") { pace(-5) },
            Ui.button(this, if (screens.pace == 0) "Geen" else "${screens.pace / 60}:${"%02d".format(screens.pace % 60)}", on = screens.pace != 0) {
                save(screens.copy(pace = if (screens.pace == 0) WatchScreens.PACE_DEFAULT else 0))
            },
            Ui.button(this, "+ 5 s") { pace(5) }))
        list.addView(Ui.spacer(this, 8))

        list.addView(Ui.title(this, "Rijden op knooppunten"))
        list.addView(Ui.hint(this, if (screens.nodes)
            "Aan. Bij een route met knooppunten toont de watch steeds het volgende knooppunt, ook als je van de route afwijkt. Geen trilling voor elke afslag; wel bij elk knooppunt en als je van de route raakt."
        else "Uit. De watch trilt voor elke afslag en toont bij afwijken de kaart."))
        val nrow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        nrow.addView(half(Ui.button(this, "Uit", on = !screens.nodes) { save(screens.withNodes(false)) }))
        nrow.addView(half(Ui.button(this, "Aan", on = screens.nodes) { save(screens.withNodes(true)) }))
        list.addView(nrow)
        if (screens.nodes && !screens.hasNodeScreen) list.addView(Ui.hint(this,
            "Geen scherm met \"Volgend knooppunt\": zet dat veld op een van je schermen, anders blijft de watch op de kaart."))

        list.addView(Ui.spacer(this, 12))
        list.addView(Ui.title(this, "Schermen van \"${ScreenSets.load(this).current.name}\""))
        screens.pages.forEachIndexed { i, p ->
            list.addView(Ui.spacer(this, 12))
            list.addView(Ui.title(this, "Scherm ${i + 1}"))
            list.addView(PagePreview(this, p, screens.light) { box -> if (box >= 0) pickField(i, box) else pickBox(i) })
            list.addView(Ui.button(this, "Indeling: ${WatchScreens.layout(p.layout).name} ›") { pickLayout(i) })
            if (screens.pages.size > 1) list.addView(Ui.button(this, "Scherm ${i + 1} verwijderen") {
                AlertDialog.Builder(this).setMessage("Scherm ${i + 1} verwijderen?")
                    .setPositiveButton("Verwijderen") { _, _ -> save(screens.copy(pages = screens.pages.filterIndexed { k, _ -> k != i })) }
                    .setNegativeButton("Annuleren", null).show()
            })
        }
        list.addView(Ui.spacer(this, 12))
        if (screens.pages.size < WatchScreens.MAX_PAGES) list.addView(Ui.button(this, "Scherm toevoegen", primary = true) {
            save(screens.copy(pages = screens.pages + WatchScreens.Page(5, listOf(1, 4, 5, 7))))
        })
        list.addView(Ui.button(this, "Standaard herstellen") {
            AlertDialog.Builder(this).setMessage("De standaardschermen terugzetten?")
                .setPositiveButton("Herstellen") { _, _ -> save(WatchScreens.DEFAULT.copy(light = screens.light).withNodes(screens.nodes)) }
                .setNegativeButton("Annuleren", null).show()
        })
        list.addView(Ui.button(this, "Opnieuw naar de watch sturen") {
            send(this); Toast.makeText(this, "Verstuurd. Open de app op de watch als hij dicht is.", Toast.LENGTH_SHORT).show()
        })
    }

    private fun pickBox(page: Int) {
        val p = screens.pages[page]
        val n = WatchScreens.layout(p.layout).boxes.size
        val items = (0 until n).map { "Vak ${it + 1}: " + WatchScreens.field(p.fields.getOrElse(it) { 0 }).name }.toTypedArray()
        AlertDialog.Builder(this).setTitle("Welk vak?").setItems(items) { _, which -> pickField(page, which) }
            .setNegativeButton("Annuleren", null).show()
    }

    private fun pickField(page: Int, box: Int) {
        val p = screens.pages[page]
        val names = WatchScreens.FIELDS.map { it.name + if (it.needsRoute) "  (route)" else "" }.toTypedArray()
        val current = WatchScreens.FIELDS.indexOfFirst { it.id == p.fields.getOrElse(box) { 0 } }
        AlertDialog.Builder(this).setTitle("Vak ${box + 1}")
            .setSingleChoiceItems(names, current) { d, which ->
                val f = p.fields.toMutableList().also { while (it.size < WatchScreens.CELLS) it.add(0) }
                f[box] = WatchScreens.FIELDS[which].id
                save(screens.withPage(page, p.copy(fields = f)))
                d.dismiss()
            }.show()
    }

    private fun pickLayout(page: Int) {
        val p = screens.pages[page]
        val names = WatchScreens.LAYOUTS.map { it.name }.toTypedArray()
        val current = WatchScreens.LAYOUTS.indexOfFirst { it.id == p.layout }
        AlertDialog.Builder(this).setTitle("Indeling")
            .setSingleChoiceItems(names, current) { d, which ->
                save(screens.withPage(page, p.copy(layout = WatchScreens.LAYOUTS[which].id)))
                d.dismiss()
            }.show()
    }

    /** The watch screen drawn at phone size; tap a box to change it. */
    @SuppressLint("ViewConstructor")
    private class PagePreview(c: Context, val page: WatchScreens.Page, val light: Boolean,
                              val onBox: (Int) -> Unit) : View(c) {
        private val bg = if (light) Color.WHITE else Color.BLACK
        private val fg = if (light) Color.BLACK else Color.WHITE
        private val dim = if (light) Color.DKGRAY else Color.LTGRAY
        private val boxes = WatchScreens.layout(page.layout).boxes
        private val p = Paint(Paint.ANTI_ALIAS_FLAG)
        private val wPx = Ui.dp(c, 220)
        private val hPx = wPx * 228 / 200

        init {
            layoutParams = LinearLayout.LayoutParams(wPx, hPx).apply { bottomMargin = Ui.dp(c, 12) }
            contentDescription = "Voorbeeld: " + boxes.indices.joinToString(", ") { "vak ${it + 1} " + WatchScreens.field(page.fields.getOrElse(it) { 0 }).name } +
                ". Tik een vak aan om het te wijzigen."
            isClickable = true
        }

        override fun onDraw(canvas: Canvas) {
            val s = width / 200f
            p.style = Paint.Style.FILL; p.color = bg
            canvas.drawRect(0f, 0f, width.toFloat(), height.toFloat(), p)
            boxes.forEachIndexed { i, b ->
                val r = RectF(b[0] * s, b[1] * s, (b[0] + b[2]) * s, (b[1] + b[3]) * s)
                val f = WatchScreens.field(page.fields.getOrElse(i) { 0 })
                if (f.id == 11) { p.color = Ui.LIME; p.style = Paint.Style.STROKE; p.strokeWidth = 5 * s
                    canvas.drawLine(r.centerX() - 10 * s, r.bottom - 8 * s, r.centerX() + 14 * s, r.top + 10 * s, p) }
                p.style = Paint.Style.STROKE; p.strokeWidth = 1.5f * s; p.color = dim
                canvas.drawRect(r.left + 1, r.top + 1, r.right - 1, r.bottom - 1, p)
                p.style = Paint.Style.FILL
                p.color = if (f.id == 0) dim else fg
                p.isFakeBoldText = true
                p.textAlign = Paint.Align.CENTER
                // Shrink long names (e.g. "Volgende afslag") so they stay inside small boxes.
                p.textSize = 14 * s
                val room = r.width() - 12 * s
                if (p.measureText(f.name) > room) p.textSize = maxOf(9 * s, p.textSize * room / p.measureText(f.name))
                canvas.drawText(f.name, r.centerX(), r.centerY() + 5 * s, p)
                p.textSize = 10 * s; p.color = dim; p.textAlign = Paint.Align.LEFT
                canvas.drawText("${i + 1}", r.left + 5 * s, r.top + 13 * s, p)
            }
            p.color = dim; p.textSize = 11 * s; p.textAlign = Paint.Align.LEFT; p.isFakeBoldText = false
            canvas.drawText("HRM ✓  GPS ✓", 4 * s, 221 * s, p)
        }

        @SuppressLint("ClickableViewAccessibility")
        override fun onTouchEvent(e: MotionEvent): Boolean {
            if (e.action == MotionEvent.ACTION_UP) {
                val s = width / 200f
                val x = e.x / s; val y = e.y / s
                val i = boxes.indexOfFirst { x >= it[0] && x < it[0] + it[2] && y >= it[1] && y < it[1] + it[3] }
                if (i >= 0) { touching = true; performClick(); touching = false; onBox(i) }
            }
            return true
        }

        private var touching = false

        // Screen reader double-tap (no touch position): ask which box.
        override fun performClick(): Boolean {
            super.performClick()
            if (!touching) onBox(-1)
            return true
        }
    }
}
