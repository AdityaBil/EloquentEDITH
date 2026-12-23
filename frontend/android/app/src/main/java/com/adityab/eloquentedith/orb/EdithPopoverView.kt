package com.adityab.eloquentedith.orb

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Handler
import android.os.Looper
import android.text.Editable
import android.text.InputType
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.TextWatcher
import android.text.style.ForegroundColorSpan
import android.text.style.StrikethroughSpan
import android.text.style.StyleSpan
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.SeekBar
import android.widget.TextView
import android.widget.Toast
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.util.Locale
import java.util.concurrent.Executors
import kotlin.math.roundToInt

/**
 * Expanded floating Quick Grammar mini bar (with optional More toggle for
 * Enhance, Synonyms, Polish, and offline CEFR lookup tab).
 * Zero persistence: drafts live in view fields + in-memory OkHttp LRU only.
 */
class EdithPopoverView(
    context: Context,
    private val api: EdithApiClient,
    initialText: String,
    private val canReplace: Boolean,
    private val onReplace: (String) -> Boolean,
    private val onCopy: (String) -> Unit,
    private val onDismiss: () -> Unit,
    private val onOrbState: (OrbView.State, Int) -> Unit,
    initialLevel: String = "minimal",
    initialTemperature: Double = 0.0,
    initialMaxTokens: Int = 512,
    private val onGrammarSettingsChanged: ((String, Double) -> Unit)? = null
) : LinearLayout(context) {

    private val handler = Handler(Looper.getMainLooper())
    private val executor = Executors.newSingleThreadExecutor()
    @Volatile
    private var destroyed = false
    private var requestId = 0

    private val ink = Color.parseColor("#F1EEE8")
    private val muted = Color.parseColor("#96A09E")
    private val lime = Color.parseColor("#D4E57A")
    private val limeInk = Color.parseColor("#192012")
    private val gold = Color.parseColor("#DFC29A")
    private val oxblood = Color.parseColor("#C95D55")
    private val error = Color.parseColor("#E07A6B")
    private val panel = Color.parseColor("#15191C")
    private val elevated = Color.parseColor("#1B2024")
    private val bg = Color.parseColor("#101316")

    private val modeIds = listOf("grammar", "enhance", "synonyms", "polish")
    private val modeLabels = listOf("Grammar", "Enhance", "Synonyms", "Polish")
    private val styles = listOf("Natural C2", "Academic", "Literary", "Philosophical", "Poetic", "Formal", "Concise")
    private val levels = listOf("minimal", "smooth", "polite")

    private var mode = "grammar"
    private var styleIndex = 0
    private var levelIndex = levels.indexOf(initialLevel.lowercase(Locale.US)).takeIf { it >= 0 } ?: 0
    private var grammarTemp = ((initialTemperature.coerceIn(0.0, 1.5) * 20.0).roundToInt()) / 20.0
    private var grammarMaxTokens = initialMaxTokens.coerceIn(128, 2048)
    private var liveCheck = true
    private var showCefr = false
    private var showMoreModes = false
    private var showTempRow = false

    private var workingText = initialText.trim()
    private var grammarResult: GrammarOutcome? = null
    private var writingResult: WritingOutcome? = null
    private var ignored = HashSet<Int>()
    private var applied = HashSet<Int>()
    private var lastCheckedKey = ""
    private var suppressWatcher = false
    private var busy = false
    private var cooldownRunnable: Runnable? = null
    private var maxHeightPx = 0

    private var ladders: JSONArray? = null
    private var ladderIndex = 0

    // Views
    private lateinit var headerStatus: TextView
    private lateinit var moreToggle: TextView
    private lateinit var tabsRow: LinearLayout
    private lateinit var modeRowView: LinearLayout
    private val modeButtons = HashMap<String, TextView>()
    private lateinit var optionButton: TextView
    private lateinit var tempButton: TextView
    private lateinit var tempRow: LinearLayout
    private lateinit var tempValueLabel: TextView
    private lateinit var tempSeekBar: SeekBar
    private lateinit var liveButton: TextView
    private lateinit var input: EditText
    private lateinit var refineTab: TextView
    private lateinit var cefrTab: TextView
    private lateinit var refinePanel: LinearLayout
    private lateinit var cefrPanel: LinearLayout
    private lateinit var cefrTitle: TextView
    private lateinit var cefrBody: LinearLayout
    private lateinit var resultBox: LinearLayout
    private lateinit var resultScroll: MaxScrollView
    private lateinit var cefrScroll: MaxScrollView
    private lateinit var statusLine: TextView
    private lateinit var checkButton: TextView
    private lateinit var clipboardButton: TextView

    private val debounceRunnable = Runnable {
        if (!destroyed && mode == "grammar" && liveCheck) {
            requestGrammar(workingText)
        }
    }

    init {
        orientation = VERTICAL
        setPadding(dp(14), dp(12), dp(14), dp(12))
        background = rounded(panel, Color.parseColor("#55DFC29A"), 18f)
        elevation = dp(14).toFloat()
        clipToOutline = true

        buildHeader()
        buildTabs()
        buildRefinePanel()
        buildCefrPanel()

        selectMode("grammar", initial = true)
        if (workingText.isNotEmpty()) {
            setInputText(workingText)
            if (mode == "grammar") requestGrammar(workingText, force = true)
        }
        api.warmup { engine ->
            handler.post {
                if (!destroyed) {
                    headerStatus.text = when (engine) {
                        "ready" -> "engine hot"
                        "warming" -> "warming…"
                        "offline" -> "offline"
                        else -> "engine cold"
                    }
                }
            }
        }
    }

    // ---------------------------------------------------------------- helpers

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    private fun rounded(fill: Int, stroke: Int = 0, radiusDp: Float = 12f): GradientDrawable {
        return GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            setColor(fill)
            cornerRadius = radiusDp * resources.displayMetrics.density
            if (stroke != 0) setStroke(dp(1).coerceAtLeast(1), stroke)
        }
    }

    private fun textView(value: String, sizeSp: Float, color: Int, bold: Boolean = false, mono: Boolean = false, serif: Boolean = false): TextView {
        return TextView(context).apply {
            text = value
            textSize = sizeSp
            setTextColor(color)
            includeFontPadding = false
            typeface = when {
                serif -> Typeface.create("serif", if (bold) Typeface.BOLD else Typeface.NORMAL)
                mono -> Typeface.create("monospace", if (bold) Typeface.BOLD else Typeface.NORMAL)
                bold -> Typeface.DEFAULT_BOLD
                else -> Typeface.DEFAULT
            }
        }
    }

    private fun pillButton(label: String, accent: Boolean): TextView {
        val view = textView(label, 10.5f, if (accent) limeInk else ink, bold = true, mono = true)
        view.gravity = Gravity.CENTER
        view.setPadding(dp(11), dp(7), dp(11), dp(7))
        view.background = rounded(if (accent) lime else elevated, if (accent) 0 else Color.parseColor("#22FFFFFF"), 9f)
        view.isClickable = true
        view.isFocusable = true
        return view
    }

    private fun stylePill(view: TextView, active: Boolean) {
        view.background = rounded(
            if (active) Color.parseColor("#26D4E57A") else Color.TRANSPARENT,
            if (active) Color.parseColor("#88D4E57A") else Color.parseColor("#22FFFFFF"),
            9f
        )
        view.setTextColor(if (active) lime else muted)
    }

    private fun buildHeader() {
        val header = LinearLayout(context).apply {
            orientation = HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val dot = textView("●", 9f, lime, mono = true)
        header.addView(dot)
        val title = textView("Quick Grammar", 15f, ink, bold = true, serif = true)
        title.setPadding(dp(6), 0, 0, 0)
        header.addView(title)
        headerStatus = textView("warm", 9f, muted, mono = true)
        headerStatus.setPadding(dp(8), 0, 0, 0)
        header.addView(headerStatus, LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        moreToggle = textView("More", 9.5f, muted, bold = true, mono = true)
        moreToggle.setPadding(dp(8), dp(4), dp(8), dp(4))
        moreToggle.background = rounded(Color.TRANSPARENT, Color.parseColor("#22FFFFFF"), 7f)
        moreToggle.isClickable = true
        moreToggle.setOnClickListener { toggleMoreModes() }
        header.addView(moreToggle)
        val close = textView("×", 22f, muted)
        close.setPadding(dp(10), 0, dp(4), dp(2))
        close.isClickable = true
        close.contentDescription = "Close Eloquent Edith"
        close.setOnClickListener { onDismiss() }
        header.addView(close)
        addView(header)
    }

    private fun buildTabs() {
        tabsRow = LinearLayout(context).apply {
            orientation = HORIZONTAL
            setPadding(0, dp(10), 0, 0)
            visibility = GONE
        }
        refineTab = textView("Refine", 10.5f, lime, bold = true, mono = true)
        refineTab.gravity = Gravity.CENTER
        refineTab.setPadding(dp(10), dp(6), dp(10), dp(6))
        refineTab.setOnClickListener { showRefineTab() }
        tabsRow.addView(refineTab)
        cefrTab = textView("CEFR book", 10.5f, muted, bold = true, mono = true)
        cefrTab.gravity = Gravity.CENTER
        cefrTab.setPadding(dp(10), dp(6), dp(10), dp(6))
        cefrTab.setOnClickListener { showCefrTab() }
        val cefrLp = LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        cefrLp.marginStart = dp(6)
        tabsRow.addView(cefrTab, cefrLp)
        addView(tabsRow)
        stylePill(refineTab, true)
        stylePill(cefrTab, false)
    }

    private fun buildRefinePanel() {
        refinePanel = LinearLayout(context).apply { orientation = VERTICAL }

        // Mode pills (hidden by default so Orb opens in focused Quick Grammar mini bar mode)
        modeRowView = LinearLayout(context).apply {
            orientation = HORIZONTAL
            setPadding(0, dp(10), 0, 0)
            visibility = GONE
        }
        for ((i, id) in modeIds.withIndex()) {
            val btn = textView(modeLabels[i], 11f, muted, bold = true)
            btn.gravity = Gravity.CENTER
            btn.setPadding(dp(10), dp(6), dp(10), dp(6))
            btn.isClickable = true
            btn.setOnClickListener { selectMode(id) }
            val lp = LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            if (i > 0) lp.marginStart = dp(5)
            modeRowView.addView(btn, lp)
            modeButtons[id] = btn
        }
        refinePanel.addView(modeRowView)

        // Register / level cycler + temperature toggle + live toggle
        val optionRow = LinearLayout(context).apply {
            orientation = HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, dp(8), 0, 0)
        }
        optionButton = textView("Level · Minimal", 10f, gold, mono = true)
        optionButton.setPadding(dp(9), dp(5), dp(9), dp(5))
        optionButton.background = rounded(bg, Color.parseColor("#22FFFFFF"), 8f)
        optionButton.isClickable = true
        optionButton.setOnClickListener { cycleOption() }
        optionRow.addView(optionButton)
        tempButton = textView(formatTempChip(), 10f, lime, mono = true)
        tempButton.setPadding(dp(9), dp(5), dp(9), dp(5))
        tempButton.background = rounded(bg, Color.parseColor("#22FFFFFF"), 8f)
        tempButton.isClickable = true
        tempButton.setOnClickListener { toggleTempRow() }
        val tempLp = LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        tempLp.marginStart = dp(6)
        optionRow.addView(tempButton, tempLp)
        liveButton = textView("Live · ON", 10f, lime, mono = true)
        liveButton.setPadding(dp(9), dp(5), dp(9), dp(5))
        liveButton.background = rounded(Color.parseColor("#1AD4E57A"), Color.parseColor("#66D4E57A"), 8f)
        liveButton.isClickable = true
        liveButton.setOnClickListener { toggleLive() }
        val liveLp = LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        liveLp.marginStart = dp(6)
        optionRow.addView(liveButton, liveLp)
        refinePanel.addView(optionRow)

        // Collapsible temperature slider row (0.00 - 1.50 in 0.05 steps)
        tempRow = LinearLayout(context).apply {
            orientation = VERTICAL
            setPadding(dp(10), dp(7), dp(10), dp(7))
            background = rounded(bg, Color.parseColor("#22FFFFFF"), 10f)
            visibility = GONE
        }
        val tempHead = LinearLayout(context).apply {
            orientation = HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val tempLabel = textView("Temperature", 10f, muted, mono = true)
        tempHead.addView(tempLabel, LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        tempValueLabel = textView(String.format(Locale.US, "%.2f", grammarTemp), 10f, lime, bold = true, mono = true)
        tempHead.addView(tempValueLabel)
        tempRow.addView(tempHead)
        tempSeekBar = SeekBar(context).apply {
            max = 30
            progress = (grammarTemp * 20.0).roundToInt().coerceIn(0, 30)
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(seekBar: SeekBar?, progress: Int, fromUser: Boolean) {
                    if (!fromUser) return
                    grammarTemp = progress / 20.0
                    updateTempLabels()
                    onGrammarSettingsChanged?.invoke(levels[levelIndex], grammarTemp)
                    handler.removeCallbacks(debounceRunnable)
                    if (mode == "grammar" && workingText.isNotBlank()) {
                        handler.postDelayed(debounceRunnable, 280L)
                    }
                }
                override fun onStartTrackingTouch(seekBar: SeekBar?) = Unit
                override fun onStopTrackingTouch(seekBar: SeekBar?) = Unit
            })
        }
        tempRow.addView(tempSeekBar, LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        val tempRowLp = LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        tempRowLp.topMargin = dp(6)
        refinePanel.addView(tempRow, tempRowLp)
        updateTempLabels()

        // Input
        val inputWrap = LinearLayout(context).apply {
            orientation = VERTICAL
            setPadding(dp(4), dp(4), dp(4), dp(4))
            background = rounded(bg, Color.parseColor("#22FFFFFF"), 12f)
        }
        input = EditText(context).apply {
            setTextColor(ink)
            setHintTextColor(muted)
            hint = "Paste or type text to refine…"
            textSize = 14f
            setBackgroundColor(Color.TRANSPARENT)
            setPadding(dp(8), dp(6), dp(8), dp(6))
            minLines = 2
            maxLines = 4
            gravity = Gravity.TOP or Gravity.START
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
            isSingleLine = false
        }
        input.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
                if (suppressWatcher) return
                workingText = s?.toString().orEmpty()
                handler.removeCallbacks(debounceRunnable)
                clearErrors()
                if (mode == "grammar") {
                    if (liveCheck) {
                        requestId += 1
                        api.cancelActive()
                        handler.postDelayed(debounceRunnable, 600L)
                    }
                } else {
                    writingResult = null
                    resultBox.removeAllViews()
                }
            }
            override fun afterTextChanged(s: Editable?) = Unit
        })
        inputWrap.addView(input, LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        val inputLp = LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        inputLp.topMargin = dp(9)
        refinePanel.addView(inputWrap, inputLp)

        // Action row
        val actionRow = LinearLayout(context).apply {
            orientation = HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, dp(9), 0, 0)
        }
        checkButton = pillButton("Check", true)
        checkButton.setOnClickListener { runPrimaryAction() }
        actionRow.addView(checkButton)
        clipboardButton = pillButton("Check clipboard", false)
        val clipLp = LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        clipLp.marginStart = dp(7)
        clipboardButton.setOnClickListener { checkClipboardOnce() }
        actionRow.addView(clipboardButton, clipLp)
        refinePanel.addView(actionRow)

        // Status line
        statusLine = textView("", 10.5f, muted, mono = true)
        statusLine.setPadding(0, dp(7), 0, 0)
        refinePanel.addView(statusLine)

        // Result area
        resultBox = LinearLayout(context).apply {
            orientation = VERTICAL
            setPadding(0, dp(4), 0, 0)
        }
        resultScroll = MaxScrollView(context)
        resultScroll.addView(resultBox, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        val scrollLp = LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        scrollLp.topMargin = dp(4)
        refinePanel.addView(resultScroll, scrollLp)

        addView(refinePanel)
    }

    private fun buildCefrPanel() {
        cefrPanel = LinearLayout(context).apply {
            orientation = VERTICAL
            visibility = GONE
        }
        val nav = LinearLayout(context).apply {
            orientation = HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, dp(10), 0, dp(6))
        }
        val prev = pillButton("‹", false)
        prev.setOnClickListener { stepLadder(-1) }
        nav.addView(prev)
        cefrTitle = textView("", 12f, gold, bold = true, serif = true)
        cefrTitle.gravity = Gravity.CENTER
        cefrTitle.setPadding(dp(8), 0, dp(8), 0)
        nav.addView(cefrTitle, LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        val next = pillButton("›", false)
        next.setOnClickListener { stepLadder(1) }
        nav.addView(next)
        cefrPanel.addView(nav)
        cefrBody = LinearLayout(context).apply { orientation = VERTICAL }
        cefrScroll = MaxScrollView(context)
        cefrScroll.addView(cefrBody, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        cefrPanel.addView(cefrScroll, LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        addView(cefrPanel)
    }

    // ------------------------------------------------------------- public API

    fun setMaxHeight(px: Int) {
        maxHeightPx = px.coerceAtLeast(dp(220))
        resultScroll.maxH = (maxHeightPx * 0.5f).toInt().coerceAtLeast(dp(110))
        cefrScroll.maxH = (maxHeightPx * 0.62f).toInt().coerceAtLeast(dp(140))
        requestLayout()
    }

    /**
     * When the focused host App keeps its keyboard, the overlay window is not
     * focusable and the preview EditText must not steal focus from the host.
     */
    fun setHostKeepsKeyboard() {
        input.isFocusable = false
        input.isFocusableInTouchMode = false
        input.isCursorVisible = false
        input.clearFocus()
    }

    fun refreshWarmup() {
        api.warmup { engine ->
            handler.post {
                if (!destroyed) {
                    headerStatus.text = when (engine) {
                        "ready" -> "engine hot"
                        "warming" -> "warming…"
                        "offline" -> "offline"
                        else -> "engine cold"
                    }
                }
            }
        }
    }

    fun applyGrammarSettings(level: String, temperature: Double, maxTokens: Int) {
        val nextIndex = levels.indexOf(level.lowercase(Locale.US)).takeIf { it >= 0 } ?: levelIndex
        val nextTemp = ((temperature.coerceIn(0.0, 1.5) * 20.0).roundToInt()) / 20.0
        val nextMax = maxTokens.coerceIn(128, 2048)
        if (nextIndex == levelIndex && nextTemp == grammarTemp && nextMax == grammarMaxTokens) return
        levelIndex = nextIndex
        grammarTemp = nextTemp
        grammarMaxTokens = nextMax
        tempSeekBar.progress = (grammarTemp * 20.0).roundToInt().coerceIn(0, 30)
        updateOptionLabel()
        updateTempLabels()
    }

    fun destroy() {
        destroyed = true
        handler.removeCallbacksAndMessages(null)
        cooldownRunnable = null
        api.cancelActive()
        executor.shutdownNow()
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val width = MeasureSpec.getSize(widthMeasureSpec)
        if (maxHeightPx > 0) {
            super.onMeasure(
                MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
                MeasureSpec.makeMeasureSpec(maxHeightPx, MeasureSpec.AT_MOST)
            )
        } else {
            super.onMeasure(widthMeasureSpec, heightMeasureSpec)
        }
    }

    // ------------------------------------------------------------------ tabs

    private fun showRefineTab() {
        showCefr = false
        refinePanel.visibility = VISIBLE
        modeRowView.visibility = if (showMoreModes) VISIBLE else GONE
        cefrPanel.visibility = GONE
        stylePill(refineTab, true)
        stylePill(cefrTab, false)
    }

    private fun showCefrTab() {
        showCefr = true
        refinePanel.visibility = GONE
        cefrPanel.visibility = VISIBLE
        stylePill(refineTab, false)
        stylePill(cefrTab, true)
        ensureCefrLoaded()
        handler.removeCallbacks(debounceRunnable)
        requestId += 1
        api.cancelActive()
        setBusy(false)
        statusLine.text = ""
    }

    private fun ensureCefrLoaded() {
        if (ladders == null) {
            try {
                val raw = context.assets.open("cefr_lexicon.json").bufferedReader().use { it.readText() }
                ladders = JSONObject(raw).optJSONArray("ladders")
            } catch (e: Exception) {
                ladders = null
            }
        }
        renderCefr()
    }

    private fun stepLadder(delta: Int) {
        val arr = ladders ?: return
        if (arr.length() == 0) return
        ladderIndex = ((ladderIndex + delta) % arr.length() + arr.length()) % arr.length()
        renderCefr()
    }

    private fun renderCefr() {
        cefrBody.removeAllViews()
        val arr = ladders
        if (arr == null || arr.length() == 0) {
            cefrTitle.text = "CEFR book"
            cefrBody.addView(textView("Offline lexicon unavailable.", 12f, error))
            return
        }
        val ladder = arr.optJSONObject(ladderIndex % arr.length()) ?: return
        cefrTitle.text = "${ladder.optString("theme", "CEFR")} · ${ladderIndex + 1}/${arr.length()}"
        val subtitle = ladder.optString("subtitle", "")
        if (subtitle.isNotBlank()) {
            val sub = textView(subtitle, 10.5f, muted)
            sub.setPadding(0, 0, 0, dp(7))
            cefrBody.addView(sub)
        }
        val entries = ladder.optJSONArray("entries") ?: return
        for (i in 0 until entries.length()) {
            val entry = entries.optJSONObject(i) ?: continue
            val card = LinearLayout(context).apply {
                orientation = VERTICAL
                setPadding(dp(11), dp(9), dp(11), dp(9))
                background = rounded(bg, Color.parseColor("#1FFFFFFF"), 11f)
            }
            val top = LinearLayout(context).apply {
                orientation = HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
            }
            val level = entry.optString("level", "")
            val chip = textView(level, 9f, limeInk, bold = true, mono = true)
            chip.setPadding(dp(6), dp(2), dp(6), dp(2))
            chip.background = rounded(
                when (level) {
                    "C2" -> lime
                    "C1" -> gold
                    else -> Color.parseColor("#3A4347")
                },
                if (level == "C2" || level == "C1") 0 else Color.parseColor("#22FFFFFF"),
                6f
            )
            if (level != "C2" && level != "C1") chip.setTextColor(ink)
            top.addView(chip)
            val word = textView(entry.optString("word", ""), 16f, ink, bold = true, serif = true)
            word.setPadding(dp(8), 0, dp(6), 0)
            top.addView(word)
            val pos = textView(entry.optString("partOfSpeech", ""), 10f, muted, mono = true)
            top.addView(pos)
            card.addView(top)
            val gloss = textView(entry.optString("gloss", ""), 11.5f, Color.parseColor("#C9D0CC"))
            gloss.setPadding(0, dp(4), 0, 0)
            card.addView(gloss)
            val example = textView("“${entry.optString("example", "")}”", 11f, muted)
            example.setPadding(0, dp(3), 0, 0)
            example.typeface = Typeface.create(Typeface.SERIF, Typeface.ITALIC)
            card.addView(example)
            val lp = LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
            lp.bottomMargin = dp(7)
            cefrBody.addView(card, lp)
        }
    }

    // ---------------------------------------------------------------- actions

    private fun selectMode(next: String, initial: Boolean = false) {
        if (!initial && next == mode) return
        mode = next
        grammarResult = null
        writingResult = null
        ignored = HashSet()
        applied = HashSet()
        lastCheckedKey = ""
        handler.removeCallbacks(debounceRunnable)
        requestId += 1
        api.cancelActive()
        setBusy(false)
        resultBox.removeAllViews()
        statusLine.text = ""
        for ((id, btn) in modeButtons) stylePill(btn, id == mode)
        liveButton.visibility = if (mode == "grammar") VISIBLE else GONE
        tempButton.visibility = if (mode == "grammar") VISIBLE else GONE
        if (mode != "grammar") {
            showTempRow = false
            tempRow.visibility = GONE
        }
        checkButton.text = if (mode == "grammar") "Check" else "Refine"
        updateOptionLabel()
        showRefineTab()
        if (mode == "grammar" && workingText.isNotBlank() && !initial) {
            requestGrammar(workingText, force = true)
        }
        onOrbState(if (busy) OrbView.State.CHECKING else OrbView.State.IDLE, 0)
    }

    private fun toggleMoreModes() {
        showMoreModes = !showMoreModes
        tabsRow.visibility = if (showMoreModes) VISIBLE else GONE
        modeRowView.visibility = if (showMoreModes && !showCefr) VISIBLE else GONE
        moreToggle.text = if (showMoreModes) "Mini" else "More"
        stylePill(moreToggle, showMoreModes)
        if (!showMoreModes) {
            if (showCefr) showRefineTab()
            if (mode != "grammar") selectMode("grammar")
        }
    }

    private fun formatTempChip(): String = "Temp · ${String.format(Locale.US, "%.2f", grammarTemp)}"

    private fun updateTempLabels() {
        tempButton.text = formatTempChip()
        tempValueLabel.text = String.format(Locale.US, "%.2f", grammarTemp)
        val active = showTempRow || grammarTemp > 0.0
        tempButton.setTextColor(if (active) lime else muted)
        tempButton.background = rounded(
            if (active) Color.parseColor("#1AD4E57A") else bg,
            if (active) Color.parseColor("#66D4E57A") else Color.parseColor("#22FFFFFF"),
            8f
        )
    }

    private fun toggleTempRow() {
        showTempRow = !showTempRow
        tempRow.visibility = if (showTempRow) VISIBLE else GONE
        updateTempLabels()
    }

    private fun updateOptionLabel() {
        optionButton.text = if (mode == "grammar") {
            "Level · ${levels[levelIndex].replaceFirstChar { it.uppercase() }}"
        } else {
            "Register · ${styles[styleIndex]}"
        }
    }

    private fun cycleOption() {
        if (mode == "grammar") {
            levelIndex = (levelIndex + 1) % levels.size
            updateOptionLabel()
            onGrammarSettingsChanged?.invoke(levels[levelIndex], grammarTemp)
            if (workingText.isNotBlank()) requestGrammar(workingText, force = true)
        } else {
            styleIndex = (styleIndex + 1) % styles.size
            updateOptionLabel()
            if (workingText.isNotBlank() && writingResult != null) requestGenerate()
        }
    }

    private fun toggleLive() {
        liveCheck = !liveCheck
        liveButton.text = if (liveCheck) "Live · ON" else "Live · OFF"
        liveButton.setTextColor(if (liveCheck) lime else muted)
        liveButton.background = rounded(
            if (liveCheck) Color.parseColor("#1AD4E57A") else Color.TRANSPARENT,
            if (liveCheck) Color.parseColor("#66D4E57A") else Color.parseColor("#22FFFFFF"),
            8f
        )
        if (liveCheck && mode == "grammar" && workingText.isNotBlank()) {
            requestGrammar(workingText, force = true)
        }
    }

    private fun runPrimaryAction() {
        if (mode == "grammar") requestGrammar(workingText, force = true) else requestGenerate()
    }

    private fun checkClipboardOnce() {
        // Explicit one-tap read only. Never polled or watched in the background.
        val value = try {
            val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
            val clip = cm?.primaryClip
            if (clip != null && clip.itemCount > 0) clip.getItemAt(0).coerceToText(context).toString() else ""
        } catch (e: Exception) {
            ""
        }
        if (value.isBlank()) {
            showError("Clipboard has no text.")
            return
        }
        workingText = value.trim()
        setInputText(workingText)
        clearedResultForNewText()
        if (mode == "grammar") requestGrammar(workingText, force = true) else requestGenerate()
    }

    private fun setInputText(value: String) {
        suppressWatcher = true
        input.setText(value)
        input.setSelection(input.text.length)
        suppressWatcher = false
    }

    private fun clearedResultForNewText() {
        grammarResult = null
        writingResult = null
        ignored = HashSet()
        applied = HashSet()
        lastCheckedKey = ""
        resultBox.removeAllViews()
    }

    private fun clearErrors() {
        if (!busy) {
            statusLine.text = ""
            statusLine.setTextColor(muted)
        }
    }

    private fun showError(message: String) {
        statusLine.setTextColor(error)
        statusLine.text = message
    }

    private fun setBusy(value: Boolean) {
        busy = value
        checkButton.isEnabled = !value
        checkButton.alpha = if (value) 0.6f else 1f
        if (value) {
            statusLine.setTextColor(muted)
            statusLine.text = if (mode == "grammar") "Checking…" else "Refining…"
        }
    }

    private fun startCooldown(seconds: Int, message: String) {
        cooldownRunnable?.let { handler.removeCallbacks(it) }
        setBusy(false)
        onOrbState(OrbView.State.COOLDOWN, 0)
        val total = seconds.coerceAtLeast(1)
        var remaining = total
        val runnable = object : Runnable {
            override fun run() {
                if (destroyed) return
                if (remaining <= 0) {
                    statusLine.setTextColor(muted)
                    statusLine.text = "Ready again."
                    onOrbState(OrbView.State.IDLE, 0)
                    return
                }
                statusLine.setTextColor(gold)
                statusLine.text = "${message.take(48)} Retry in ${remaining}s"
                remaining -= 1
                handler.postDelayed(this, 1000L)
            }
        }
        cooldownRunnable = runnable
        handler.post(runnable)
    }

    // --------------------------------------------------------------- grammar

    private fun requestGrammar(rawText: String, force: Boolean = false) {
        val text = rawText.trim()
        if (text.isEmpty()) {
            showError("Add some text first.")
            return
        }
        if (text.length > 2000) {
            showError("Grammar checks up to 2,000 characters.")
            return
        }
        val level = levels[levelIndex]
        val temp = grammarTemp
        val maxTok = grammarMaxTokens
        val requestKey = "$level::$temp::$maxTok::$text"
        if (!force && requestKey == lastCheckedKey && grammarResult != null) return
        val now = System.currentTimeMillis()
        if (now < api.cooldownUntil) {
            startCooldown(((api.cooldownUntil - now + 999) / 1000).toInt(), "Rate limited.")
            return
        }
        handler.removeCallbacks(debounceRunnable)
        val id = requestId + 1
        requestId = id
        setBusy(true)
        onOrbState(OrbView.State.CHECKING, 0)
        executor.execute {
            try {
                val res = api.checkGrammar(text, level, temp, maxTok)
                handler.post {
                    if (destroyed || id != requestId) return@post
                    grammarResult = res
                    lastCheckedKey = requestKey
                    workingText = res.original
                    ignored = HashSet()
                    applied = HashSet()
                    setInputText(workingText)
                    setBusy(false)
                    clearErrors()
                    statusLine.text = if (res.cached) "cached · 0ms" else "${(res.latencySeconds * 1000).toInt().coerceAtLeast(1)}ms"
                    renderGrammar()
                    val count = if (res.isClean) 0 else maxOf(1, res.changes.size)
                    onOrbState(if (res.isClean) OrbView.State.CLEAN else OrbView.State.ISSUES, count)
                }
            } catch (e: ApiException) {
                handler.post {
                    if (destroyed || id != requestId) return@post
                    setBusy(false)
                    if (e.status == 429) {
                        startCooldown(e.retryAfterSeconds, e.message ?: "Rate limited.")
                    } else {
                        showError(e.message ?: "Could not check text.")
                        onOrbState(OrbView.State.COOLDOWN, 0)
                    }
                }
            } catch (e: IOException) {
                if (e.message == "Canceled") return@execute
                handler.post {
                    if (destroyed || id != requestId) return@post
                    setBusy(false)
                    showError("Offline or API unreachable. Try again.")
                    onOrbState(OrbView.State.COOLDOWN, 0)
                }
            }
        }
    }

    private fun categoryColor(category: String): Int = when (category) {
        "spelling" -> Color.parseColor("#C95D55")
        "phrasing", "clarity" -> lime
        else -> gold
    }

    private fun renderGrammar() {
        resultBox.removeAllViews()
        val res = grammarResult ?: return
        if (res.isClean || res.changes.isEmpty()) {
            val clean = textView("✓  All clean", 15f, lime, bold = true, serif = true)
            clean.setPadding(0, dp(6), 0, dp(2))
            resultBox.addView(clean)
            val note = textView("No grammar, spelling, or punctuation issues found.", 11.5f, muted)
            resultBox.addView(note)
            return
        }

        val summary = textView("${res.changes.size} suggestion${if (res.changes.size == 1) "" else "s"}", 10.5f, gold, bold = true, mono = true)
        summary.setPadding(0, dp(5), 0, dp(4))
        resultBox.addView(summary)

        for ((index, change) in res.changes.withIndex()) {
            val card = LinearLayout(context).apply {
                orientation = VERTICAL
                setPadding(dp(10), dp(8), dp(10), dp(8))
                background = rounded(bg, Color.parseColor("#1FFFFFFF"), 11f)
            }
            val top = LinearLayout(context).apply {
                orientation = HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
            }
            val cat = textView(change.category.uppercase(), 8.5f, limeInk, bold = true, mono = true)
            val catColor = categoryColor(change.category)
            cat.setPadding(dp(5), dp(2), dp(5), dp(2))
            cat.background = rounded(catColor, 0, 5f)
            if (change.category == "spelling" || change.category == "phrasing" || change.category == "clarity") {
                cat.setTextColor(if (change.category == "spelling") ink else limeInk)
            } else {
                cat.setTextColor(limeInk)
            }
            top.addView(cat)
            val body = SpannableStringBuilder()
            val os = body.length
            body.append(change.original)
            body.setSpan(StrikethroughSpan(), os, body.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            body.setSpan(ForegroundColorSpan(muted), os, body.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            body.append("  →  ")
            val rs = body.length
            body.append(change.replacement)
            body.setSpan(ForegroundColorSpan(lime), rs, body.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            body.setSpan(StyleSpan(Typeface.BOLD), rs, body.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            val diffView = textView("", 13f, ink)
            diffView.text = body
            diffView.setPadding(dp(8), 0, 0, 0)
            top.addView(diffView, LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            card.addView(top)

            if (change.reason.isNotBlank()) {
                val reason = textView(change.reason, 11f, muted)
                reason.setPadding(0, dp(5), 0, 0)
                card.addView(reason)
            }

            val btnRow = LinearLayout(context).apply {
                orientation = HORIZONTAL
                gravity = Gravity.END
                setPadding(0, dp(6), 0, 0)
            }
            when {
                index in ignored -> {
                    val ignoredLabel = textView("Ignored", 10f, muted, mono = true)
                    btnRow.addView(ignoredLabel)
                }
                index in applied -> {
                    val appliedLabel = textView("Applied ✓", 10f, lime, bold = true, mono = true)
                    btnRow.addView(appliedLabel)
                }
                else -> {
                    val ignore = pillButton("Ignore", false)
                    ignore.setOnClickListener {
                        ignored.add(index)
                        renderGrammar()
                    }
                    btnRow.addView(ignore)
                    val apply = pillButton("Apply", false)
                    val applyLp = LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT)
                    applyLp.marginStart = dp(6)
                    apply.setOnClickListener { applySingleChange(index) }
                    btnRow.addView(apply, applyLp)
                }
            }
            card.addView(btnRow)

            val lp = LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
            lp.bottomMargin = dp(6)
            resultBox.addView(card, lp)
        }

        val actions = LinearLayout(context).apply {
            orientation = HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, dp(4), 0, 0)
        }
        val acceptAll = pillButton("Accept all", false)
        acceptAll.setOnClickListener { acceptAllChanges() }
        actions.addView(acceptAll)
        val spacer = View(context)
        actions.addView(spacer, LayoutParams(0, 1, 1f))
        val primary = pillButton(if (canReplace) "Fix & Replace" else "Fix & Copy", true)
        primary.setOnClickListener {
            val finalText = computeGrammarFinal()
            deliver(finalText, fallbackToast = "Fixed text copied")
        }
        actions.addView(primary)
        resultBox.addView(actions)

        val copy = pillButton("Copy corrected text", false)
        val copyLp = LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        copyLp.topMargin = dp(6)
        copy.setOnClickListener { copyOnly(computeGrammarFinal()) }
        resultBox.addView(copy, copyLp)
    }

    private fun applySingleChange(index: Int) {
        val res = grammarResult ?: return
        val change = res.changes.getOrNull(index) ?: return
        val bounded = findBounded(workingText, change.original)
        val at = if (bounded >= 0) bounded else workingText.indexOf(change.original)
        if (at >= 0) {
            workingText = workingText.substring(0, at) + change.replacement + workingText.substring(at + change.original.length)
            setInputText(workingText)
            applied.add(index)
            ignored.remove(index)
            renderGrammar()
            updateOrbAfterLocal()
        } else {
            ignored.add(index)
            renderGrammar()
        }
    }

    private fun acceptAllChanges() {
        val res = grammarResult ?: return
        var out = workingText
        for ((index, change) in res.changes.withIndex()) {
            if (index in ignored || index in applied) continue
            val bounded = findBounded(out, change.original)
            val at = if (bounded >= 0) bounded else out.indexOf(change.original)
            if (at >= 0) {
                out = out.substring(0, at) + change.replacement + out.substring(at + change.original.length)
                applied.add(index)
            }
        }
        workingText = out
        setInputText(workingText)
        renderGrammar()
        updateOrbAfterLocal()
    }

    private fun updateOrbAfterLocal() {
        val res = grammarResult ?: return
        val remaining = res.changes.indices.count { it !in ignored && it !in applied }
        onOrbState(if (remaining == 0) OrbView.State.CLEAN else OrbView.State.ISSUES, if (remaining == 0) 0 else remaining)
    }

    private fun computeGrammarFinal(): String {
        val res = grammarResult ?: return workingText
        var out = workingText
        for ((index, change) in res.changes.withIndex()) {
            if (index in ignored || index in applied) continue
            val bounded = findBounded(out, change.original)
            val at = if (bounded >= 0) bounded else out.indexOf(change.original)
            if (at >= 0) {
                out = out.substring(0, at) + change.replacement + out.substring(at + change.original.length)
            }
        }
        return out
    }

    // ------------------------------------------------------------ generate

    private fun requestGenerate() {
        val text = workingText.trim()
        if (text.isEmpty()) {
            showError("Add some text first.")
            return
        }
        if (text.length > 6000) {
            showError("Up to 6,000 characters.")
            return
        }
        if (mode == "synonyms" && text.contains('\n')) {
            showError("Enter one word or short phrase for synonyms.")
            return
        }
        val now = System.currentTimeMillis()
        if (now < api.cooldownUntil) {
            startCooldown(((api.cooldownUntil - now + 999) / 1000).toInt(), "Rate limited.")
            return
        }
        val id = requestId + 1
        requestId = id
        setBusy(true)
        onOrbState(OrbView.State.CHECKING, 0)
        val targetMode = mode
        val targetStyle = styles[styleIndex]
        executor.execute {
            try {
                val res = api.generate(targetMode, text, targetStyle)
                handler.post {
                    if (destroyed || id != requestId) return@post
                    writingResult = res
                    setBusy(false)
                    clearErrors()
                    statusLine.text = if (res.cached) "cached · 0ms" else "${(res.latencySeconds * 1000).toInt().coerceAtLeast(1)}ms"
                    renderWriting()
                    onOrbState(OrbView.State.CLEAN, 0)
                }
            } catch (e: ApiException) {
                handler.post {
                    if (destroyed || id != requestId) return@post
                    setBusy(false)
                    if (e.status == 429) {
                        startCooldown(e.retryAfterSeconds, e.message ?: "Rate limited.")
                    } else {
                        showError(e.message ?: "Could not refine text.")
                        onOrbState(OrbView.State.COOLDOWN, 0)
                    }
                }
            } catch (e: IOException) {
                if (e.message == "Canceled") return@execute
                handler.post {
                    if (destroyed || id != requestId) return@post
                    setBusy(false)
                    showError("Offline or API unreachable. Try again.")
                    onOrbState(OrbView.State.COOLDOWN, 0)
                }
            }
        }
    }

    private fun renderWriting() {
        resultBox.removeAllViews()
        val res = writingResult ?: return

        if (mode == "synonyms") {
            if (res.synonyms.isEmpty()) {
                resultBox.addView(textView("No synonyms returned. Try a single word.", 12f, muted))
            }
            for (item in res.synonyms) {
                val card = LinearLayout(context).apply {
                    orientation = VERTICAL
                    setPadding(dp(10), dp(8), dp(10), dp(8))
                    background = rounded(bg, Color.parseColor("#1FFFFFFF"), 11f)
                }
                val top = LinearLayout(context).apply {
                    orientation = HORIZONTAL
                    gravity = Gravity.CENTER_VERTICAL
                }
                val term = textView(item.term, 16f, lime, bold = true, serif = true)
                top.addView(term, LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
                val copyTerm = pillButton("Copy", false)
                copyTerm.setOnClickListener { copyOnly(item.term) }
                top.addView(copyTerm)
                card.addView(top)
                val nuance = textView(item.nuance, 11.5f, ink)
                nuance.setPadding(0, dp(4), 0, 0)
                card.addView(nuance)
                val example = textView(item.example, 11f, muted)
                example.typeface = Typeface.create(Typeface.SERIF, Typeface.ITALIC)
                example.setPadding(0, dp(4), 0, 0)
                card.addView(example)
                val lp = LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
                lp.bottomMargin = dp(6)
                resultBox.addView(card, lp)
            }
            if (res.notes.isNotBlank()) {
                val note = textView(res.notes.replace(Regex("[*_#`]"), ""), 11f, muted)
                note.setPadding(0, dp(4), 0, dp(4))
                resultBox.addView(note)
            }
            val copyAll = pillButton("Copy all synonyms", true)
            val lp = LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
            lp.topMargin = dp(4)
            copyAll.setOnClickListener {
                val payload = res.synonyms.joinToString("\n\n") { "${it.term}\n${it.nuance}\nExample: ${it.example}" } +
                    if (res.notes.isNotBlank()) "\n\n${res.notes}" else ""
                copyOnly(payload)
            }
            resultBox.addView(copyAll, lp)
            return
        }

        val main = res.text.trim()
        if (main.isNotEmpty()) {
            val mainView = textView(main, 16f, ink, serif = true)
            mainView.setLineSpacing(dp(3).toFloat(), 1f)
            resultBox.addView(mainView)
        }
        val cleanedNotes = res.notes.replace(Regex("[*_#`]"), "").trim()
        if (cleanedNotes.isNotEmpty()) {
            val notes = textView(cleanedNotes, 11f, muted)
            notes.setPadding(0, dp(7), 0, 0)
            resultBox.addView(notes)
        }
        if (main.isEmpty()) {
            resultBox.addView(textView("No refined text returned.", 12f, muted))
            return
        }
        val actions = LinearLayout(context).apply {
            orientation = HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, dp(9), 0, 0)
        }
        if (canReplace) {
            val copy = pillButton("Copy", false)
            copy.setOnClickListener { copyOnly(main) }
            actions.addView(copy)
            val spacer = View(context)
            actions.addView(spacer, LayoutParams(0, 1, 1f))
            val replace = pillButton("Replace text", true)
            replace.setOnClickListener { deliver(main, fallbackToast = "Refined text copied") }
            actions.addView(replace)
        } else {
            val copy = pillButton("Copy refined text", true)
            copy.setOnClickListener { copyOnly(main) }
            actions.addView(copy, LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        }
        resultBox.addView(actions)
    }

    // -------------------------------------------------------------- delivery

    private fun copyToClipboard(value: String) {
        try {
            val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
            cm?.setPrimaryClip(ClipData.newPlainText("Eloquent Edith", value))
            Toast.makeText(context, "Copied", Toast.LENGTH_SHORT).show()
        } catch (e: Exception) {
            Toast.makeText(context, "Could not copy", Toast.LENGTH_SHORT).show()
        }
    }

    private fun copyOnly(value: String) {
        copyToClipboard(value)
        onCopy(value)
    }

    private fun deliver(text: String, fallbackToast: String) {
        if (text.isBlank()) return
        val replaced = if (canReplace) {
            try { onReplace(text) } catch (e: Exception) { false }
        } else {
            false
        }
        if (replaced) {
            Toast.makeText(context, "Replaced in your app", Toast.LENGTH_SHORT).show()
            onDismiss()
        } else {
            copyToClipboard(text)
            Toast.makeText(context, fallbackToast, Toast.LENGTH_SHORT).show()
            onCopy(text)
        }
    }

    private class MaxScrollView(context: Context) : ScrollView(context) {
        var maxH: Int = Int.MAX_VALUE
        override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
            val w = MeasureSpec.getSize(widthMeasureSpec)
            val limit = if (maxH == Int.MAX_VALUE) MeasureSpec.getSize(heightMeasureSpec) else minOf(maxH, MeasureSpec.getSize(heightMeasureSpec).takeIf { MeasureSpec.getMode(heightMeasureSpec) != MeasureSpec.UNSPECIFIED } ?: maxH)
            super.onMeasure(
                MeasureSpec.makeMeasureSpec(w, MeasureSpec.EXACTLY),
                MeasureSpec.makeMeasureSpec(limit.coerceAtLeast(0), MeasureSpec.AT_MOST)
            )
        }
    }
}
