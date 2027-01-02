package re.clet.pebblestrava

import android.os.Bundle
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity

/**
 * Instellingen › Gezondheid ophalen: fetch the health data from the watch now, switch the nightly
 * fetch on or off, and read what happened last. A screen of its own (it was one dialog doing all
 * three). See DESIGN.md.
 */
class HealthActivity : AppCompatActivity() {

    private lateinit var page: LinearLayout
    private var said = ""

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Ui.apply(this)
        page = Ui.page(this)
        setContentView(ScrollView(this).apply {
            setBackgroundColor(Ui.PAPER)
            addView(page, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT))
        })
    }

    // While the screen is open: show new lines of the log as they come (the answer of the watch).
    private val tick = android.os.Handler(android.os.Looper.getMainLooper())
    private var shown = ""
    private val refresh = object : Runnable {
        override fun run() {
            if (HealthSync.logLines(this@HealthActivity, 12).joinToString("\n") != shown) build()
            tick.postDelayed(this, 2000)
        }
    }

    override fun onResume() { super.onResume(); build(); tick.postDelayed(refresh, 2000) }
    override fun onPause() { super.onPause(); tick.removeCallbacks(refresh) }

    private fun build() {
        page.removeAllViews()
        val auto = HealthSync.autoOn(this)
        page.addView(Ui.title(this, "Gezondheid ophalen"))
        page.addView(Ui.hint(this, "Stappen, hartslag en slaap van je watch komen op de site bij Gezondheid. " +
            "De watch bewaart minuutgegevens maar een week."))
        val notice = Ui.notice(this)
        page.addView(notice)
        val waiting = HealthStore(this).pendingCount()
        Ui.say(notice, said.ifEmpty { if (waiting > 0) Ui.count(waiting, "bericht wacht", "berichten wachten") + " nog op internet." else "" })
        page.addView(Ui.button(this, "Nu ophalen", primary = true) {
            HealthSync.fetchNow(this)
            said = "Gevraagd. De app op de watch gaat open; wat er gebeurt lees je hieronder bij Laatst gebeurd."
            build()
        })

        page.addView(Ui.section(this, "'s Nachts ophalen"))
        page.addView(Ui.buttonRow(this,
            Ui.button(this, "Uit", on = !auto) { HealthSync.setAuto(this, false); build() },
            Ui.button(this, "Aan", on = auto) { HealthSync.setAuto(this, true); build() }))
        page.addView(Ui.hint(this, if (auto) "Elke nacht rond 3:30 opent de telefoon even de app op de watch om alles op te halen."
            else "Ophalen gebeurt alleen als je de app op de watch opent, of hier met Nu ophalen."))

        val onOpen = HealthSync.onOpenOn(this)
        page.addView(Ui.section(this, "Bij het openen van de app"))
        page.addView(Ui.buttonRow(this,
            Ui.button(this, "Uit", on = !onOpen) { HealthSync.setOnOpen(this, false); build() },
            Ui.button(this, "Aan", on = onOpen) { HealthSync.setOnOpen(this, true); build() }))
        page.addView(Ui.hint(this, if (onOpen) "Open je deze app, dan haalt de telefoon op wat nieuw is: hoogstens om het halfuur en niet tijdens een activiteit. De watch toont even de app en keert terug naar de wijzerplaat."
            else "De app haalt niets op wanneer je ze opent."))

        val lines = HealthSync.logLines(this, 12)
        shown = lines.joinToString("\n")
        if (lines.isNotEmpty()) {
            page.addView(Ui.section(this, "Laatst gebeurd"))
            page.addView(TextView(this).apply {
                text = lines.joinToString("\n")
                setTextColor(Ui.MUTED)
                textSize = 14f
                setLineSpacing(0f, 1.25f)
            })
        }
    }
}
