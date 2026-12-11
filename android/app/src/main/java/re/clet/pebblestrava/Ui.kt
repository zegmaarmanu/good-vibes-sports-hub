package re.clet.pebblestrava

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import android.widget.TextView

/**
 * Design tokens and small view builders, following DESIGN.md:
 * white on black, one lime accent, big numbers, big tap targets.
 */
object Ui {
    val INK    = Color.parseColor("#FFFFFF")   // text
    val PAPER  = Color.parseColor("#000000")   // background
    val MUTED  = Color.parseColor("#A8A8A8")
    val LINE   = Color.parseColor("#333333")
    val ACCENT = Color.parseColor("#AAFF00")   // lime
    val ALARM  = ACCENT                         // only black, white and lime

    fun dp(c: Context, v: Int) = (v * c.resources.displayMetrics.density).toInt()

    fun page(c: Context) = LinearLayout(c).apply {
        orientation = LinearLayout.VERTICAL
        setBackgroundColor(PAPER)
        setPadding(dp(c, 20), dp(c, 24), dp(c, 20), dp(c, 24))
    }

    fun title(c: Context, text: String) = TextView(c).apply {
        this.text = text
        setTextColor(INK)
        textSize = 26f
        setTypeface(Typeface.DEFAULT, Typeface.BOLD)
        setPadding(0, 0, 0, dp(c, 4))
    }

    fun hint(c: Context, text: String) = TextView(c).apply {
        this.text = text
        setTextColor(MUTED)
        textSize = 14f
        setPadding(0, 0, 0, dp(c, 16))
    }

    /** Full-width button. primary = lime fill with black text, otherwise white outline. */
    fun button(c: Context, text: String, primary: Boolean = false, onClick: () -> Unit) = TextView(c).apply {
        this.text = text
        gravity = Gravity.CENTER
        textSize = 18f
        setTypeface(Typeface.DEFAULT, Typeface.BOLD)
        minHeight = dp(c, 60)
        setTextColor(if (primary) Color.BLACK else INK)
        background = GradientDrawable().apply {
            cornerRadius = dp(c, 6).toFloat()
            if (primary) setColor(ACCENT) else { setColor(PAPER); setStroke(dp(c, 2), INK) }
        }
        isClickable = true
        isFocusable = true
        setOnClickListener { onClick() }
        layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(c, 12) }
    }

    /** Status row: label left, value right; value in accent when an action is needed. */
    fun statusRow(c: Context): Pair<LinearLayout, Pair<TextView, TextView>> {
        val label = TextView(c).apply {
            setTextColor(INK); textSize = 17f
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        val value = TextView(c).apply {
            textSize = 17f
            setTypeface(Typeface.DEFAULT, Typeface.BOLD)
            gravity = Gravity.END
        }
        val row = LinearLayout(c).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            minimumHeight = dp(c, 56)
            addView(label); addView(value)
        }
        return row to (label to value)
    }

    fun divider(c: Context) = View(c).apply {
        setBackgroundColor(LINE)
        layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(c, 1))
    }

    fun spacer(c: Context, h: Int) = View(c).apply {
        layoutParams = LinearLayout.LayoutParams(1, dp(c, h))
    }

    fun km(m: Double) = String.format(java.util.Locale.getDefault(), "%.1f km", m / 1000.0)
}
