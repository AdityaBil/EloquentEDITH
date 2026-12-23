package com.adityab.eloquentedith.orb

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RadialGradient
import android.graphics.Shader
import android.graphics.Typeface
import android.view.View
import android.view.animation.LinearInterpolator
import kotlin.math.min

/**
 * Obsidian glass Orb sphere with a gold/lime radial glow, EE serif glyph,
 * state ring (oxblood pulsing = checking, lime = clean, gold = issues,
 * coral = offline/cooldown) and warm-gold issue count badge.
 */
class OrbView(context: Context) : View(context) {
    enum class State { IDLE, CHECKING, CLEAN, ISSUES, COOLDOWN }

    var state: State = State.IDLE
        set(value) {
            if (field == value) return
            field = value
            if (value == State.CHECKING) startPulse() else stopPulse()
            invalidate()
        }

    var badgeCount: Int = 0
        set(value) {
            if (field == value) return
            field = value
            invalidate()
        }

    private val density = resources.displayMetrics.density
    private val glowPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val corePaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val ringPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
    private val pulsePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
    private val glyphPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        typeface = Typeface.create("serif", Typeface.BOLD)
        textAlign = Paint.Align.CENTER
        color = Color.parseColor("#DFC29A")
    }
    private val badgePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#DFC29A")
        style = Paint.Style.FILL
    }
    private val badgeTextPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        typeface = Typeface.create("monospace", Typeface.BOLD)
        textAlign = Paint.Align.CENTER
        color = Color.parseColor("#192012")
    }
    private val dotPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#D4E57A")
        style = Paint.Style.FILL
    }

    private var pulseFraction = 0f
    private var pulseAnimator: ValueAnimator? = null

    init {
        setWillNotDraw(false)
    }

    private fun startPulse() {
        stopPulse()
        pulseFraction = 0f
        pulseAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = 1150L
            repeatCount = ValueAnimator.INFINITE
            interpolator = LinearInterpolator()
            addUpdateListener {
                pulseFraction = it.animatedValue as Float
                invalidate()
            }
            start()
        }
    }

    private fun stopPulse() {
        pulseAnimator?.cancel()
        pulseAnimator = null
        pulseFraction = 0f
    }

    override fun onDetachedFromWindow() {
        stopPulse()
        super.onDetachedFromWindow()
    }

    private fun stateColor(): Int = when (state) {
        State.CHECKING -> Color.parseColor("#C95D55")
        State.CLEAN -> Color.parseColor("#D4E57A")
        State.ISSUES -> Color.parseColor("#DFC29A")
        State.COOLDOWN -> Color.parseColor("#E07A6B")
        State.IDLE -> Color.parseColor("#66D4E57A")
    }

    override fun onDraw(canvas: Canvas) {
        val w = width.toFloat()
        val h = height.toFloat()
        val cx = w / 2f
        val cy = h / 2f
        val radius = min(w, h) / 2f - 5f * density
        if (radius <= 0f) return

        // Soft gold/lime radial glow halo
        val glowColor = when (state) {
            State.CLEAN -> Color.parseColor("#66D4E57A")
            State.COOLDOWN -> Color.parseColor("#55E07A6B")
            State.CHECKING -> Color.parseColor("#55C95D55")
            else -> Color.parseColor("#55DFC29A")
        }
        glowPaint.shader = RadialGradient(
            cx, cy - radius * 0.25f, radius * 1.75f,
            intArrayOf(glowColor, Color.TRANSPARENT),
            floatArrayOf(0.2f, 1f),
            Shader.TileMode.CLAMP
        )
        canvas.drawCircle(cx, cy, radius * 1.75f, glowPaint)

        // Checking pulse ring expands and fades
        if (state == State.CHECKING) {
            val alpha = ((1f - pulseFraction) * 190f).toInt().coerceIn(0, 255)
            pulsePaint.color = Color.argb(alpha, 201, 93, 85)
            pulsePaint.strokeWidth = 2f * density
            canvas.drawCircle(cx, cy, radius + pulseFraction * 7f * density, pulsePaint)
        }

        // Obsidian glass core
        corePaint.shader = RadialGradient(
            cx - radius * 0.35f, cy - radius * 0.42f, radius * 1.75f,
            intArrayOf(Color.parseColor("#2A3137"), Color.parseColor("#14181C"), Color.parseColor("#0B0E11")),
            floatArrayOf(0f, 0.55f, 1f),
            Shader.TileMode.CLAMP
        )
        canvas.drawCircle(cx, cy, radius, corePaint)

        // Inner gold hairline
        ringPaint.color = Color.parseColor("#66DFC29A")
        ringPaint.strokeWidth = 1f * density
        canvas.drawCircle(cx, cy, radius - 0.5f * density, ringPaint)

        // State ring
        ringPaint.color = stateColor()
        ringPaint.strokeWidth = 2f * density
        canvas.drawCircle(cx, cy, radius, ringPaint)

        // EE glyph
        glyphPaint.textSize = radius * 0.64f
        glyphPaint.color = if (state == State.CHECKING) Color.parseColor("#F1EEE8") else Color.parseColor("#DFC29A")
        val metrics = glyphPaint.fontMetrics
        val baseline = cy - (metrics.ascent + metrics.descent) / 2f + radius * 0.02f
        canvas.drawText("EE", cx, baseline, glyphPaint)

        // Clean lime dot
        if (state == State.CLEAN) {
            val dotR = radius * 0.15f
            val dx = cx + radius * 0.58f
            val dy = cy + radius * 0.62f
            canvas.drawCircle(dx, dy, dotR + 1.5f * density, corePaint.apply { shader = null; color = Color.parseColor("#101316") })
            canvas.drawCircle(dx, dy, dotR, dotPaint)
        }

        // Warm-gold issue count badge (1, 2, 3+)
        if (badgeCount > 0) {
            val label = if (badgeCount >= 3) "3+" else badgeCount.toString()
            val badgeR = 8.5f * density
            val bx = w - badgeR - 1f * density
            val by = badgeR + 1f * density
            canvas.drawCircle(bx, by, badgeR + 1.5f * density, corePaint.apply { shader = null; color = Color.parseColor("#101316") })
            canvas.drawCircle(bx, by, badgeR, badgePaint)
            badgeTextPaint.textSize = 8.5f * density
            val bm = badgeTextPaint.fontMetrics
            canvas.drawText(label, bx, by - (bm.ascent + bm.descent) / 2f, badgeTextPaint)
        }
    }
}
