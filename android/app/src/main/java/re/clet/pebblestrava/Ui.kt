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
 * black, white and one lime accent (dark by default, light inverts), big numbers, big tap targets.
 */
object Ui {
    // The accent chosen on the site (see Look), the Good Vibes lime by default. The name stays LIME.
    var LIME = Color.parseColor(Look.DEFAULT_ACCENT)
    val ACCENT get() = LIME                 // the obvious next step (black text on it)
    // Chosen or switched on, pressed in (DESIGN.md): white on black, black in the light theme.
    val ON get() = INK
    val ON_INK get() = PAPER

    // Set by apply() for the chosen theme. The app follows the device unless Donker or Licht is chosen.
    var INK    = Color.WHITE                // text
    var PAPER  = Color.BLACK                // background
    var MUTED  = Color.parseColor("#A8A8A8")
    var LINE   = Color.parseColor("#333333")
    var ACCENT_INK = LIME                   // accent as text or line: lime on black, black on white
    var isLight = false

    val THEMES = linkedMapOf("dark" to "Donker", "light" to "Licht", "auto" to "Zoals het toestel")

    fun theme(c: Context): String =
        c.getSharedPreferences(Constants.PREFS_NAME, Context.MODE_PRIVATE).getString(Constants.PREF_THEME, "auto") ?: "auto"

    /** Call at the start of onCreate, before building views. */
    fun apply(a: android.app.Activity) {
        val t = theme(a)
        val night = (a.resources.configuration.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK) ==
            android.content.res.Configuration.UI_MODE_NIGHT_YES
        isLight = t == "light" || (t == "auto" && !night)
        // The matching base theme, so dialogs and menus follow light or dark too.
        a.setTheme(if (isLight) R.style.Theme_PebbleStrava_Light else R.style.Theme_PebbleStrava)
        LIME = try { Color.parseColor(Look.load(a).accent) } catch (_: Exception) { Color.parseColor(Look.DEFAULT_ACCENT) }
        regular = Look.face(a, false); bold = Look.face(a, true)
        // The chosen font on every text in the screen, also on rows added later.
        val root = a.window.decorView
        if (root.tag != "font") {          // once per window, also when the theme is applied again
            root.tag = "font"
            root.viewTreeObserver.addOnGlobalLayoutListener { applyFont(root) }
        }
        INK = if (isLight) Color.BLACK else Color.WHITE
        PAPER = if (isLight) Color.WHITE else Color.BLACK
        MUTED = Color.parseColor(if (isLight) "#555555" else "#A8A8A8")
        LINE = Color.parseColor(if (isLight) "#D4D4D4" else "#333333")
        ACCENT_INK = if (isLight) Color.BLACK else LIME
        a.window.setBackgroundDrawable(android.graphics.drawable.ColorDrawable(PAPER))
        a.window.statusBarColor = PAPER
        a.window.navigationBarColor = PAPER
        androidx.core.view.WindowInsetsControllerCompat(a.window, a.window.decorView).apply {
            isAppearanceLightStatusBars = isLight
            isAppearanceLightNavigationBars = isLight
        }
    }

    var regular: Typeface = Typeface.DEFAULT
    var bold: Typeface = Typeface.DEFAULT_BOLD

    /** Typeface for a text: the chosen font, bold or not. */
    fun face(isBold: Boolean) = if (isBold) bold else regular

    private fun applyFont(v: View) {
        if (regular === Typeface.DEFAULT && bold === Typeface.DEFAULT_BOLD) return
        if (v is TextView) {
            val cur = v.typeface
            if (cur === regular || cur === bold) return
            v.typeface = face(cur?.isBold == true)
        } else if (v is android.view.ViewGroup) for (i in 0 until v.childCount) applyFont(v.getChildAt(i))
    }

    fun dp(c: Context, v: Int) = (v * c.resources.displayMetrics.density).toInt()

    /** Touch feedback for custom buttons and rows (drawn on top, layout unchanged). */
    fun ripple() = android.graphics.drawable.RippleDrawable(
        android.content.res.ColorStateList.valueOf(if (isLight) 0x33000000 else 0x40FFFFFF), null,
        android.graphics.drawable.ColorDrawable(Color.WHITE))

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

    /**
     * Full-width neo-brutal button: ink line and a hard shadow. primary = lime, the obvious next step;
     * on = a chosen option (pressed in, white, no shadow), so a choice never looks like the next step.
     */
    fun button(c: Context, text: String, primary: Boolean = false, on: Boolean = false, onClick: () -> Unit) = TextView(c).apply {
        this.text = text
        gravity = Gravity.CENTER
        textSize = 18f
        setTypeface(Typeface.DEFAULT, Typeface.BOLD)
        minHeight = dp(c, 60)
        foreground = ripple()
        isClickable = true
        asButton(this)
        setTextColor(if (primary) Color.BLACK else if (on) ON_INK else INK)
        val s = dp(c, 4)
        val face = GradientDrawable().apply {
            cornerRadius = dp(c, 6).toFloat()
            setColor(if (on) ON else if (primary) ACCENT else PAPER); setStroke(dp(c, 2), INK)
        }
        val shadow = GradientDrawable().apply { cornerRadius = dp(c, 6).toFloat(); setColor(if (on) Color.TRANSPARENT else INK) }
        background = android.graphics.drawable.LayerDrawable(arrayOf(shadow, face)).apply {
            setLayerInset(0, s, s, 0, 0)                          // the hard shadow, bottom right
            if (on) setLayerInset(1, s, s, 0, 0) else setLayerInset(1, 0, 0, s, s)   // pressed in, or standing out
        }
        setPadding(0, 0, s, s)
        isClickable = true
        isFocusable = true
        setOnClickListener { onClick() }
        layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(c, 12) }
    }

    /** Tells a screen reader that a custom view is a button. */
    fun asButton(v: View) {
        v.accessibilityDelegate = object : View.AccessibilityDelegate() {
            override fun onInitializeAccessibilityNodeInfo(host: View, info: android.view.accessibility.AccessibilityNodeInfo) {
                super.onInitializeAccessibilityNodeInfo(host, info); info.className = android.widget.Button::class.java.name
            }
        }
    }

    /** The "more" button of a list row (48 dp): a visible way to what long-press also does. */
    fun more(c: Context, label: String, onClick: (View) -> Unit) = TextView(c).apply {
        text = "⋮"
        contentDescription = label
        gravity = Gravity.CENTER
        textSize = 24f
        setTextColor(INK)
        setTypeface(Typeface.DEFAULT, Typeface.BOLD)
        foreground = ripple()
        isClickable = true
        isFocusable = false          // inside a ListView: the row itself stays tappable
        asButton(this)
        setOnClickListener { onClick(it) }
        layoutParams = LinearLayout.LayoutParams(dp(c, 48), dp(c, 48))
    }

    /**
     * A message that stays in the screen until the next one (an error, or what to do next), instead
     * of a toast that disappears on its own. Hidden while empty; read out when it changes.
     */
    fun notice(c: Context) = TextView(c).apply {
        setTextColor(INK)
        textSize = 15f
        setTypeface(Typeface.DEFAULT, Typeface.BOLD)
        val p = dp(c, 12)
        setPadding(p, p, p, p)
        background = GradientDrawable().apply { cornerRadius = dp(c, 6).toFloat(); setColor(PAPER); setStroke(dp(c, 2), INK) }
        accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        visibility = View.GONE
        layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(c, 12) }
    }

    fun say(notice: TextView, text: String) {
        notice.text = text
        notice.visibility = if (text.isEmpty()) View.GONE else View.VISIBLE
    }

    /** "1 activiteit", "2 activiteiten". */
    fun count(n: Int, one: String, many: String) = "$n " + if (n == 1) one else many

    /** Small heading inside a screen, so one screen holds several groups without scrolling. */
    fun section(c: Context, text: String) = TextView(c).apply {
        this.text = text
        setTextColor(INK)
        textSize = 18f
        setTypeface(Typeface.DEFAULT, Typeface.BOLD)
        setPadding(0, dp(c, 18), 0, dp(c, 8))
    }

    /** Buttons side by side, equally wide (two or three short choices in one row). */
    fun buttonRow(c: Context, vararg buttons: TextView) = LinearLayout(c).apply {
        orientation = LinearLayout.HORIZONTAL
        buttons.forEachIndexed { i, b ->
            b.textSize = 16f
            b.minHeight = dp(c, 56)
            b.layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                if (i > 0) marginStart = dp(c, 8)
            }
            addView(b)
        }
        layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(c, 8) }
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

    /**
     * The Good Vibes logo, `h` dp high, with its letters and wheels in the accent: the accent is
     * painted behind the sticker's black and white (which has a hole there) and cut to its outline.
     */
    fun logo(c: Context, h: Int): View {
        val opts = android.graphics.BitmapFactory.Options().apply { inScaled = false }
        val ink = android.graphics.BitmapFactory.decodeResource(c.resources, R.drawable.logo_ink, opts)
        val shape = android.graphics.BitmapFactory.decodeResource(c.resources, R.drawable.logo_shape, opts)
        val out = android.graphics.Bitmap.createBitmap(ink.width, ink.height, android.graphics.Bitmap.Config.ARGB_8888)
        android.graphics.Canvas(out).apply {
            drawColor(LIME)
            drawBitmap(ink, 0f, 0f, null)
            drawBitmap(shape, 0f, 0f, android.graphics.Paint().apply {
                xfermode = android.graphics.PorterDuffXfermode(android.graphics.PorterDuff.Mode.DST_IN)
            })
        }
        return android.widget.ImageView(c).apply {
            setImageBitmap(out)
            contentDescription = "Good Vibes"
            adjustViewBounds = true
            layoutParams = LinearLayout.LayoutParams(dp(c, h) * ink.width / ink.height, dp(c, h))
        }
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
