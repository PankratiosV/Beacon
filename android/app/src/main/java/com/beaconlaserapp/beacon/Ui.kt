package com.beaconlaserapp.beacon

import android.app.Activity
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

/** Small helpers so every screen looks like Beacon (dark, rounded cards). */
object Ui {
    val BG = Color.parseColor("#0E1014")
    val CARD = Color.parseColor("#171A21")
    val LINE = Color.parseColor("#2E3340")
    val TEXT = Color.parseColor("#F1F5F9")
    val MUTED = Color.parseColor("#8B93A3")
    val ACCENT = Color.parseColor("#3B82F6")
    val RED = Color.parseColor("#EF4444")
    val AMBER = Color.parseColor("#F59E0B")
    val GREEN = Color.parseColor("#22C55E")

    /** Draw behind the system bars, with light icons on Beacon's dark background. */
    fun edgeToEdge(a: ComponentActivity) = a.enableEdgeToEdge(
        statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
        navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT))

    fun dp(a: Activity, v: Int) = TypedValue.applyDimension(
        TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), a.resources.displayMetrics).toInt()

    fun rounded(color: Int, radius: Float, stroke: Int = 0, strokeColor: Int = LINE) =
        GradientDrawable().apply {
            setColor(color)
            cornerRadius = radius
            if (stroke > 0) setStroke(stroke, strokeColor)
        }

    /** A scrolling page with a padded column; returns (root, column). */
    fun page(a: Activity): Pair<ScrollView, LinearLayout> {
        val col = LinearLayout(a).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(a, 18), dp(a, 16), dp(a, 18), dp(a, 24))
        }
        val root = ScrollView(a).apply {
            setBackgroundColor(BG)
            isFillViewport = true
            addView(col)
        }
        insets(root)
        return root to col
    }

    /** Keep content clear of the status and navigation bars (edge-to-edge). */
    fun insets(v: View) {
        ViewCompat.setOnApplyWindowInsetsListener(v) { view, ins ->
            val b = ins.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime())
            view.setPadding(b.left, b.top, b.right, b.bottom)
            WindowInsetsCompat.CONSUMED
        }
    }

    fun card(a: Activity, parent: LinearLayout): LinearLayout {
        val c = LinearLayout(a).apply {
            orientation = LinearLayout.VERTICAL
            background = rounded(CARD, dp(a, 16).toFloat(), 1, LINE)
            setPadding(dp(a, 16), dp(a, 14), dp(a, 16), dp(a, 14))
        }
        parent.addView(c, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(a, 12) })
        rise(c, parent.childCount)
        return c
    }

    /** A short rise-in (opacity and position only: cheap for the GPU). */
    fun rise(v: View, order: Int) {
        v.alpha = 0f
        v.translationY = v.resources.displayMetrics.density * 14
        v.animate().alpha(1f).translationY(0f).setStartDelay(40L * order).setDuration(280)
            .setInterpolator(android.view.animation.DecelerateInterpolator(2f)).start()
    }

    fun title(a: Activity, parent: ViewGroup, text: String, size: Float = 24f) =
        TextView(a).apply {
            this.text = text
            setTextColor(TEXT)
            textSize = size
            typeface = Typeface.DEFAULT_BOLD
            parent.addView(this)
        }

    fun text(a: Activity, parent: ViewGroup, text: String, color: Int = MUTED, size: Float = 14f,
             top: Int = 4) = TextView(a).apply {
        this.text = text
        setTextColor(color)
        textSize = size
        setLineSpacing(0f, 1.15f)
        parent.addView(this, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(a, top) })
    }

    fun button(a: Activity, parent: ViewGroup, text: String, primary: Boolean = true,
               onClick: () -> Unit) = Button(a).apply {
        this.text = text
        isAllCaps = false
        textSize = 15f
        typeface = Typeface.DEFAULT_BOLD
        setTextColor(if (primary) Color.WHITE else ACCENT)
        background = rounded(if (primary) ACCENT else CARD, dp(a, 12).toFloat(),
            if (primary) 0 else 1, LINE)
        stateListAnimator = null
        minHeight = dp(a, 48)
        setOnClickListener { onClick() }
        parent.addView(this, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(a, 10) })
    }

    fun field(a: Activity, parent: ViewGroup, hint: String, password: Boolean = false) =
        EditText(a).apply {
            this.hint = hint
            setHintTextColor(MUTED)
            setTextColor(TEXT)
            textSize = 16f
            isSingleLine = true
            inputType = if (password)
                InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            else InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            typeface = Typeface.DEFAULT        // password fields default to a typewriter font
            background = rounded(BG, dp(a, 12).toFloat(), 1, LINE)
            setPadding(dp(a, 14), dp(a, 12), dp(a, 14), dp(a, 12))
            backgroundTintList = null
            parent.addView(this, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(a, 10) })
        }

    fun tint(v: View, color: Int) {
        v.backgroundTintList = ColorStateList.valueOf(color)
    }

    fun row(a: Activity, parent: ViewGroup) = LinearLayout(a).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        parent.addView(this, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = Ui.dp(a, 8) })
    }
}
