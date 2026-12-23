package com.adityab.eloquentedith.orb

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import android.view.Gravity
import android.view.ViewGroup
import android.widget.FrameLayout
import com.adityab.eloquentedith.BuildConfig

/**
 * Default safe mode (zero Accessibility required):
 * select text in any app -> "Refine with Eloquent Edith" -> refine here ->
 * corrected text is returned to the calling app for direct replacement.
 */
class EdithProcessTextActivity : Activity() {
    private var api: EdithApiClient? = null
    private var popover: EdithPopoverView? = null
    private var responded = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val initial = intent?.getCharSequenceExtra(Intent.EXTRA_PROCESS_TEXT)?.toString().orEmpty()
        val readOnly = intent?.getBooleanExtra(Intent.EXTRA_PROCESS_TEXT_READONLY, false) == true

        val density = resources.displayMetrics.density
        fun dp(value: Int): Int = (value * density).toInt()

        val client = EdithApiClient(BuildConfig.EDITH_API_BASE_URL)
        api = client

        val root = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#D90B0D10"))
        }
        val width = minOf(resources.displayMetrics.widthPixels - dp(24), dp(460)).coerceAtLeast(dp(280))
        val prefs = OrbPrefs.load(this)
        val view = EdithPopoverView(
            context = this,
            api = client,
            initialText = initial,
            // Read-only selections can only copy the result back.
            canReplace = !readOnly,
            onReplace = { text ->
                respond(text)
                true
            },
            onCopy = { text ->
                if (readOnly) finish() else respond(text)
            },
            onDismiss = { if (!responded) finish() },
            onOrbState = { _, _ -> },
            initialLevel = prefs.grammarLevel,
            initialTemperature = prefs.grammarTemperature.toDouble(),
            initialMaxTokens = prefs.grammarMaxTokens
        )
        view.setMaxHeight(resources.displayMetrics.heightPixels - dp(96))
        root.addView(
            view,
            FrameLayout.LayoutParams(width, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER)
        )
        setContentView(root)
        popover = view

        window.statusBarColor = Color.parseColor("#101316")
        window.navigationBarColor = Color.parseColor("#101316")
        client.warmup()
    }

    private fun respond(text: String) {
        if (responded) return
        responded = true
        setResult(RESULT_OK, Intent().putExtra(Intent.EXTRA_PROCESS_TEXT, text))
        finish()
    }

    override fun onDestroy() {
        popover?.destroy()
        popover = null
        api?.cancelAll()
        api?.wipeCache()
        api = null
        super.onDestroy()
    }
}
