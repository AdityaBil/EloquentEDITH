package com.adityab.eloquentedith.orb

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Rect
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowInsets
import android.view.WindowManager
import android.widget.TextView
import android.widget.Toast
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import androidx.dynamicanimation.animation.DynamicAnimation
import androidx.dynamicanimation.animation.SpringAnimation
import androidx.dynamicanimation.animation.SpringForce
import com.adityab.eloquentedith.BuildConfig
import com.adityab.eloquentedith.MainActivity
import com.adityab.eloquentedith.R
import java.util.concurrent.Executors
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.min

/**
 * Foreground service that hosts the draggable Eloquent Edith Orb overlay
 * (SYSTEM_ALERT_WINDOW) and its expanded refinement sheet.
 *
 * Privacy: the notification never shows draft text. The in-memory LRU cache
 * and any pending share text are wiped on screen lock and in onDestroy().
 */
class EdithOrbService : Service() {

    companion object {
        @Volatile
        var isRunning: Boolean = false
            private set

        /** Optional Live Assist callback: receives text only after the 600 ms pause. */
        @Volatile
        var liveCheckListener: ((String) -> Unit)? = null

        private const val CHANNEL_ID = "edith_orb"
        private const val NOTIF_ID = 4101
        const val ACTION_STOP = "com.adityab.eloquentedith.orb.STOP"
        const val ACTION_PAUSE = "com.adityab.eloquentedith.orb.PAUSE"
        const val ACTION_CONFIG_CHANGED = "com.adityab.eloquentedith.orb.CONFIG_CHANGED"
        private const val IDLE_COLLAPSE_MS = 20_000L

        fun start(context: Context, config: OrbConfig) {
            OrbPrefs.save(context, config)
            val intent = Intent(context, EdithOrbService::class.java)
            ContextCompat.startForegroundService(context, intent)
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, EdithOrbService::class.java))
        }

        fun notifyConfigChanged(context: Context) {
            if (!isRunning) return
            try {
                context.startService(
                    Intent(context, EdithOrbService::class.java).setAction(ACTION_CONFIG_CHANGED)
                )
            } catch (e: Exception) {
                // Service will pick up new prefs on next start.
            }
        }
    }

    private lateinit var windowManager: WindowManager
    private lateinit var api: EdithApiClient

    private var config = OrbConfig()
    private var orbView: OrbView? = null
    private var orbParams: WindowManager.LayoutParams? = null
    private var popover: EdithPopoverView? = null
    private var popoverParams: WindowManager.LayoutParams? = null
    private var dismissView: TextView? = null
    private val mainHandler = Handler(Looper.getMainLooper())
    private val netExecutor = Executors.newSingleThreadExecutor()
    private var screenReceiver: BroadcastReceiver? = null

    private var paused = false
    private var excludedNow = false
    private var idleCollapsed = false
    private var orbDragging = false
    private var dismissHot = false
    private var liveRequestId = 0
    private var liveJob: Runnable? = null
    private var snapAnimation: SpringAnimation? = null
    private var tiltAnimation: SpringAnimation? = null
    private var destroyed = false

    private val idleRunnable: Runnable = object : Runnable {
        override fun run() {
            if (destroyed) return
            if (popover != null || paused || excludedNow) {
                mainHandler.postDelayed(this, IDLE_COLLAPSE_MS)
                return
            }
            idleCollapsed = true
            applyCollapsed(true)
        }
    }

    private val syncRunnable = object : Runnable {
        override fun run() {
            if (destroyed || !isRunning) return
            clampOrbToInsets()
            val pkg = EdithAccessibilityService.currentPackage
            val excluded = pkg.isNotEmpty() && EdithAccessibilityService.isExcludedPackage(this@EdithOrbService, pkg)
            if (excluded != excludedNow) {
                excludedNow = excluded
                if (excluded) {
                    closePopover()
                    hideDismissTarget()
                }
                applyCollapsed(excluded || idleCollapsed || paused)
            }
            EdithAccessibilityService.liveCheckEnabled = config.liveAssist && config.enabled
            if (popover != null) repositionPopover()
            mainHandler.postDelayed(this, 600L)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        isRunning = true
        liveCheckListener = { text -> handleLiveCheck(text) }
        windowManager = getSystemService(WindowManager::class.java)
        config = OrbPrefs.load(this)
        api = EdithApiClient(BuildConfig.EDITH_API_BASE_URL)
        createChannel()
        startForeground(NOTIF_ID, buildNotification())
        registerScreenReceiver()
        addOrb()
        api.warmup()
        mainHandler.postDelayed(syncRunnable, 600L)
        scheduleIdleCollapse()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                OrbPrefs.save(this, OrbPrefs.load(this).copy(enabled = false))
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_PAUSE -> {
                paused = !paused
                applyPaused()
                return START_STICKY
            }
            ACTION_CONFIG_CHANGED -> {
                reloadConfig()
                return START_STICKY
            }
            else -> api.warmup()
        }
        return START_STICKY
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        mainHandler.post {
            removeOrb()
            addOrb()
            applyCollapsed(excludedNow || idleCollapsed || paused)
            if (popover != null) repositionPopover()
        }
    }

    override fun onDestroy() {
        destroyed = true
        isRunning = false
        liveCheckListener = null
        mainHandler.removeCallbacksAndMessages(null)
        idleRunnable.let { mainHandler.removeCallbacks(it) }
        closePopover()
        hideDismissTarget()
        removeOrb()
        snapAnimation?.cancel()
        tiltAnimation?.cancel()
        api.cancelAll()
        api.wipeCache()
        PendingShareStore.clear()
        netExecutor.shutdownNow()
        screenReceiver?.let {
            try { unregisterReceiver(it) } catch (e: Exception) { /* already gone */ }
        }
        screenReceiver = null
        super.onDestroy()
    }

    // --------------------------------------------------------------- notification

    private fun createChannel() {
        val manager = getSystemService(NotificationManager::class.java)
        val channel = NotificationChannel(
            CHANNEL_ID,
            getString(R.string.orb_channel_name),
            NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = getString(R.string.orb_channel_description)
            setShowBadge(false)
            enableVibration(false)
            setSound(null, null)
            lockscreenVisibility = Notification.VISIBILITY_PRIVATE
        }
        manager.createNotificationChannel(channel)
    }

    private fun servicePending(action: String, requestCode: Int): PendingIntent {
        return PendingIntent.getService(
            this,
            requestCode,
            Intent(this, EdithOrbService::class.java).setAction(action),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun buildNotification(): Notification {
        val openApp = PendingIntent.getActivity(
            this,
            9,
            Intent(this, MainActivity::class.java).addFlags(
                Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            ),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_edith)
            .setContentTitle("Eloquent Edith Orb ${if (paused) "paused" else "active"}")
            // Never show draft text in the notification shade or on the lock screen.
            .setContentText("Tap the Orb in any app. No drafts are stored.")
            .setContentIntent(openApp)
            .setOngoing(true)
            .setSilent(true)
            .setShowWhen(false)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .addAction(0, if (paused) "Resume" else "Pause", servicePending(ACTION_PAUSE, 11))
            .addAction(0, "Hide", servicePending(ACTION_STOP, 12))
            .build()
    }

    private fun applyPaused() {
        if (paused) {
            closePopover()
            hideDismissTarget()
        }
        orbView?.visibility = if (paused) View.GONE else View.VISIBLE
        val manager = getSystemService(NotificationManager::class.java)
        manager.notify(NOTIF_ID, buildNotification())
    }

    private fun registerScreenReceiver() {
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context?, intent: Intent?) {
                if (intent?.action != Intent.ACTION_SCREEN_OFF) return
                // Screen lock: wipe every ephemeral buffer and close any open sheet.
                closePopover()
                hideDismissTarget()
                PendingShareStore.clear()
                api.wipeCache()
                api.cancelActive()
                liveRequestId += 1
                updateOrbState(OrbView.State.IDLE, 0)
            }
        }
        val filter = IntentFilter(Intent.ACTION_SCREEN_OFF)
        ContextCompat.registerReceiver(this, receiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
        screenReceiver = receiver
    }

    // ------------------------------------------------------------------ geometry

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    private fun orbSizePx(): Int = dp(if (config.sizeDp == 42) 42 else 48)

    private fun screenBounds(): Rect {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            windowManager.currentWindowMetrics.bounds
        } else {
            Rect(0, 0, resources.displayMetrics.widthPixels, resources.displayMetrics.heightPixels)
        }
    }

    /** Returns (top inset, bottom inset) covering status/nav bars and the IME. */
    private fun systemInsets(): Pair<Int, Int> {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val insets = windowManager.currentWindowMetrics.windowInsets
            val bars = insets.getInsets(
                WindowInsets.Type.systemBars() or WindowInsets.Type.ime()
            )
            return Pair(bars.top, bars.bottom)
        }
        var top = dp(24)
        val id = resources.getIdentifier("status_bar_height", "dimen", "android")
        if (id > 0) top = resources.getDimensionPixelSize(id)
        return Pair(top, 0)
    }

    private fun imeVisible(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return false
        return try {
            val insets = windowManager.currentWindowMetrics.windowInsets
            val ime = insets.getInsets(WindowInsets.Type.ime()).bottom
            val nav = insets.getInsets(WindowInsets.Type.navigationBars()).bottom
            ime > nav + dp(12)
        } catch (e: Exception) {
            false
        }
    }

    private fun clampOrbToInsets() {
        if (orbDragging) return
        val view = orbView ?: return
        val params = orbParams ?: return
        val bounds = screenBounds()
        val (topInset, bottomInset) = systemInsets()
        val size = orbSizePx()
        val topLimit = topInset + dp(6)
        // Keep clear of the soft keyboard and the host app's Send row.
        val extra = if (imeVisible()) dp(64) else dp(6)
        val bottomLimit = (bounds.height() - bottomInset - size - extra).coerceAtLeast(topLimit)
        val maxX = (bounds.width() - size).coerceAtLeast(0)
        val ny = params.y.coerceIn(topLimit, bottomLimit)
        val nx = params.x.coerceIn(0, maxX)
        if (ny != params.y || nx != params.x) {
            params.y = ny
            params.x = nx
            try {
                windowManager.updateViewLayout(view, params)
            } catch (e: Exception) {
                // View may be detaching
            }
        }
    }

    // ----------------------------------------------------------------------- orb

    private fun addOrb() {
        if (orbView != null) return
        val size = orbSizePx()
        val bounds = screenBounds()
        val (topInset, _) = systemInsets()
        val view = OrbView(this)
        view.alpha = config.opacity.coerceIn(0.5f, 1f)
        view.contentDescription = "Eloquent Edith Orb"

        val params = WindowManager.LayoutParams(
            size,
            size,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
                WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = when (config.snapEdge) {
                "left" -> 0
                "right" -> (bounds.width() - size).coerceAtLeast(0)
                "free" -> (bounds.width() - size - dp(12)).coerceAtLeast(0)
                else -> (bounds.width() - size).coerceAtLeast(0)
            }
            y = ((bounds.height() * 0.58f).toInt() - size / 2).coerceAtLeast(topInset + dp(10))
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            }
        }
        view.setOnTouchListener(OrbTouchListener())
        try {
            windowManager.addView(view, params)
        } catch (e: Exception) {
            Toast.makeText(this, "Could not show the Orb.", Toast.LENGTH_SHORT).show()
            stopSelf()
            return
        }
        orbView = view
        orbParams = params
    }

    private fun removeOrb() {
        val view = orbView ?: return
        orbView = null
        orbParams = null
        try {
            windowManager.removeView(view)
        } catch (e: Exception) {
            // Already removed
        }
    }

    private fun orbSideRight(): Boolean {
        val params = orbParams ?: return true
        return params.x + orbSizePx() / 2 >= screenBounds().width() / 2
    }

    private fun applyCollapsed(collapse: Boolean) {
        val view = orbView ?: return
        if (paused || view.visibility != View.VISIBLE) return
        view.animate().cancel()
        val size = orbSizePx()
        val params = orbParams
        val bounds = screenBounds()
        val nearEdge = params == null ||
            params.x <= dp(4) ||
            params.x >= (bounds.width() - size - dp(4)).coerceAtLeast(0)
        val shouldTuck = collapse && (config.snapEdge != "free" || excludedNow || nearEdge)
        val offset = if (orbSideRight()) size * 0.42f else -size * 0.42f
        view.animate()
            .translationX(if (shouldTuck) offset else 0f)
            .alpha(if (collapse) 0.55f else config.opacity.coerceIn(0.5f, 1f))
            .setDuration(220L)
            .start()
    }

    private fun expandOrb() {
        val view = orbView ?: return
        idleCollapsed = false
        view.animate().cancel()
        view.animate().translationX(0f).alpha(config.opacity.coerceIn(0.5f, 1f)).setDuration(140L).start()
        scheduleIdleCollapse()
    }

    private fun scheduleIdleCollapse() {
        mainHandler.removeCallbacks(idleRunnable)
        mainHandler.postDelayed(idleRunnable, IDLE_COLLAPSE_MS)
    }

    private fun showDismissTarget() {
        if (dismissView != null) return
        val pill = TextView(this).apply {
            text = "×  Hide Orb"
            textSize = 11f
            setTextColor(Color.parseColor("#F1EEE8"))
            typeface = android.graphics.Typeface.create("monospace", android.graphics.Typeface.BOLD)
            gravity = Gravity.CENTER
            setPadding(dp(16), dp(9), dp(16), dp(9))
            background = android.graphics.drawable.GradientDrawable().apply {
                shape = android.graphics.drawable.GradientDrawable.RECTANGLE
                cornerRadius = dp(22).toFloat()
                setColor(Color.parseColor("#EB8C2623"))
                setStroke(dp(1), Color.parseColor("#99E07A6B"))
            }
        }
        val bounds = screenBounds()
        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
            y = dp(34)
        }
        try {
            windowManager.addView(pill, params)
            dismissView = pill
        } catch (e: Exception) {
            dismissView = null
        }
    }

    private fun hideDismissTarget() {
        val view = dismissView ?: return
        dismissView = null
        dismissHot = false
        try {
            windowManager.removeView(view)
        } catch (e: Exception) {
            // Already removed
        }
    }

    private fun hotZone(): Boolean {
        val params = orbParams ?: return false
        val bounds = screenBounds()
        val size = orbSizePx()
        val atBottom = params.y >= bounds.height() - size - dp(140)
        val centered = abs(params.x + size / 2 - bounds.width() / 2) < dp(92)
        return atBottom && centered
    }

    private inner class OrbTouchListener : View.OnTouchListener {
        private var downX = 0f
        private var downY = 0f
        private var startX = 0
        private var startY = 0
        private var lastX = 0f
        private var lastAt = 0L
        private var velocityX = 0f
        private var moved = false

        override fun onTouch(view: View, event: MotionEvent): Boolean {
            val params = orbParams ?: return false
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    downX = event.rawX
                    downY = event.rawY
                    startX = params.x
                    startY = params.y
                    lastX = event.rawX
                    lastAt = System.currentTimeMillis()
                    velocityX = 0f
                    moved = false
                    orbDragging = false
                    snapAnimation?.cancel()
                    tiltAnimation?.cancel()
                    view.animate().cancel()
                    view.alpha = 1f
                    view.translationX = 0f
                    idleCollapsed = false
                    mainHandler.removeCallbacks(idleRunnable)
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = event.rawX - downX
                    val dy = event.rawY - downY
                    if (!moved && hypot(dx.toDouble(), dy.toDouble()) > dp(6)) {
                        moved = true
                        orbDragging = true
                        closePopover()
                    }
                    if (moved) {
                        val now = System.currentTimeMillis()
                        val dt = (now - lastAt).coerceAtLeast(1L)
                        velocityX = (event.rawX - lastX) / dt
                        lastX = event.rawX
                        lastAt = now
                        val bounds = screenBounds()
                        val size = orbSizePx()
                        val maxX = (bounds.width() - size).coerceAtLeast(0)
                        val nx = (startX + dx).toInt().coerceIn(0, maxX)
                        val ny = (startY + dy).toInt().coerceIn(0, (bounds.height() - size).coerceAtLeast(0))
                        params.x = nx
                        params.y = ny
                        view.rotation = (velocityX * 9f).coerceIn(-14f, 14f)
                        try {
                            windowManager.updateViewLayout(view, params)
                        } catch (e: Exception) {
                            return true
                        }
                        val hot = hotZone()
                        if (hot && !dismissHot) {
                            dismissHot = true
                            showDismissTarget()
                            view.alpha = 0.65f
                        } else if (!hot && dismissHot) {
                            dismissHot = false
                            hideDismissTarget()
                            view.alpha = 1f
                        }
                    }
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    val wasMoved = moved
                    val wasHot = dismissHot
                    orbDragging = false
                    moved = false
                    dismissHot = false
                    hideDismissTarget()
                    if (event.actionMasked == MotionEvent.ACTION_CANCEL) {
                        view.rotation = 0f
                        applyCollapsed(excludedNow || idleCollapsed || paused)
                        return true
                    }
                    if (!wasMoved) {
                        view.rotation = 0f
                        view.performHapticFeedback(android.view.HapticFeedbackConstants.KEYBOARD_TAP)
                        onOrbTapped()
                    } else if (wasHot) {
                        view.performHapticFeedback(android.view.HapticFeedbackConstants.LONG_PRESS)
                        // Drag-to-bottom dismiss target: hide Orb and remember the choice.
                        OrbPrefs.save(this@EdithOrbService, OrbPrefs.load(this@EdithOrbService).copy(enabled = false))
                        stopSelf()
                    } else {
                        snapToEdge(view, velocityX)
                    }
                    scheduleIdleCollapse()
                }
            }
            return true
        }
    }

    private fun snapToEdge(view: View, velocityX: Float) {
        val params = orbParams ?: return
        val bounds = screenBounds()
        val size = orbSizePx()
        val maxX = (bounds.width() - size).coerceAtLeast(0)
        if (config.snapEdge == "free") {
            params.x = params.x.coerceIn(0, maxX)
            clampOrbToInsets()
            val tilt = SpringAnimation(view, DynamicAnimation.ROTATION, 0f).apply {
                spring = SpringForce(0f).apply {
                    stiffness = SpringForce.STIFFNESS_MEDIUM
                    dampingRatio = SpringForce.DAMPING_RATIO_NO_BOUNCY
                }
            }
            tiltAnimation = tilt
            tilt.start()
            view.alpha = config.opacity.coerceIn(0.5f, 1f)
            view.performHapticFeedback(android.view.HapticFeedbackConstants.CLOCK_TICK)
            return
        }
        val center = params.x + size / 2f
        val targetEdge = when (config.snapEdge) {
            "left" -> "left"
            "right" -> "right"
            else -> when {
                velocityX < -0.35f -> "left"
                velocityX > 0.35f -> "right"
                center < bounds.width() / 2f -> "left"
                else -> "right"
            }
        }
        val targetX = if (targetEdge == "left") 0 else maxX
        val delta = (targetX - params.x).toFloat()

        val snap = SpringAnimation(view, DynamicAnimation.TRANSLATION_X, delta).apply {
            spring = SpringForce(delta).apply {
                stiffness = SpringForce.STIFFNESS_LOW
                dampingRatio = SpringForce.DAMPING_RATIO_LOW_BOUNCY
            }
            minimumVisibleChange = DynamicAnimation.MIN_VISIBLE_CHANGE_PIXELS
            setStartVelocity((velocityX * 420f).coerceIn(-2600f, 2600f))
            addEndListener(object : DynamicAnimation.OnAnimationEndListener {
                override fun onAnimationEnd(
                    animation: DynamicAnimation<*>?,
                    canceled: Boolean,
                    value: Float,
                    velocity: Float
                ) {
                    view.translationX = 0f
                    params.x = targetX.coerceIn(0, maxX)
                    view.rotation = 0f
                    try {
                        windowManager.updateViewLayout(view, params)
                    } catch (e: Exception) {
                        // View detaching
                    }
                    if (!canceled) {
                        view.performHapticFeedback(android.view.HapticFeedbackConstants.CLOCK_TICK)
                        view.alpha = config.opacity.coerceIn(0.5f, 1f)
                    }
                }
            })
        }
        snapAnimation = snap
        snap.start()

        val tilt = SpringAnimation(view, DynamicAnimation.ROTATION, 0f).apply {
            spring = SpringForce(0f).apply {
                stiffness = SpringForce.STIFFNESS_MEDIUM
                dampingRatio = SpringForce.DAMPING_RATIO_NO_BOUNCY
            }
        }
        tiltAnimation = tilt
        tilt.start()
    }

    private fun onOrbTapped() {
        if (paused) return
        if (excludedNow) {
            Toast.makeText(this, "Orb is paused in this app.", Toast.LENGTH_SHORT).show()
            return
        }
        if (popover != null) {
            closePopover()
        } else {
            openPopover()
        }
    }

    // ------------------------------------------------------------------- popover

    private fun openPopover() {
        if (popover != null) return
        expandOrb()
        api.warmup()

        val accessibilityHere = EdithAccessibilityService.isConnected()
        val focusedText = if (accessibilityHere) EdithAccessibilityService.focusedEditableText().orEmpty() else ""
        val hasNode = accessibilityHere && EdithAccessibilityService.hasFocusedEditable()
        val hostKeepsKeyboard = hasNode

        // Opening the sheet cancels any background live check so the caller owns the cache.
        liveRequestId += 1
        liveJob?.let { mainHandler.removeCallbacks(it) }
        api.cancelActive()

        val view = EdithPopoverView(
            context = this,
            api = api,
            initialText = focusedText,
            canReplace = hasNode,
            onReplace = { text -> EdithAccessibilityService.replaceFocusedText(text) },
            onCopy = { closePopover() },
            onDismiss = { closePopover() },
            onOrbState = { state, count -> updateOrbState(state, count) },
            initialLevel = config.grammarLevel,
            initialTemperature = config.grammarTemperature.toDouble(),
            initialMaxTokens = config.grammarMaxTokens,
            onGrammarSettingsChanged = { nextLevel, nextTemp ->
                val updated = config.copy(
                    grammarLevel = nextLevel,
                    grammarTemperature = nextTemp.toFloat().coerceIn(0.0f, 1.5f)
                )
                config = updated
                OrbPrefs.save(this, updated)
            }
        )
        if (hostKeepsKeyboard) view.setHostKeepsKeyboard()

        val bounds = screenBounds()
        val width = min(bounds.width() - dp(24), dp(430)).coerceAtLeast(dp(280))
        val params = WindowManager.LayoutParams(
            width,
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
                WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED or
                (if (hostKeepsKeyboard) WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE else 0),
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.BOTTOM or Gravity.START
            x = ((bounds.width() - width) / 2).coerceAtLeast(0)
            y = dp(10)
            softInputMode = WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            }
        }
        try {
            windowManager.addView(view, params)
        } catch (e: Exception) {
            try { view.destroy() } catch (ignored: Exception) { /* no-op */ }
            Toast.makeText(this, "Could not open the refinement sheet.", Toast.LENGTH_SHORT).show()
            return
        }
        popover = view
        popoverParams = params
        repositionPopover()
        if (!hostKeepsKeyboard) {
            view.requestFocus()
        }
    }

    private fun repositionPopover() {
        val view = popover ?: return
        val params = popoverParams ?: return
        val bounds = screenBounds()
        val (topInset, bottomInset) = systemInsets()
        val available = (bounds.height() - topInset - bottomInset - dp(28)).coerceAtLeast(dp(220))
        view.setMaxHeight(available)
        params.y = bottomInset + dp(10)
        try {
            windowManager.updateViewLayout(view, params)
        } catch (e: Exception) {
            // View detaching
        }
    }

    private fun closePopover() {
        val view = popover ?: return
        popover = null
        val params = popoverParams
        popoverParams = null
        try {
            windowManager.removeView(view)
        } catch (e: Exception) {
            // Already removed
        }
        try {
            view.destroy()
        } catch (e: Exception) {
            // Ignore cleanup errors
        }
        params?.let { /* nothing to release */ }
        scheduleIdleCollapse()
    }

    // ------------------------------------------------------------------ live + config

    private fun handleLiveCheck(text: String) {
        if (paused || destroyed || !config.liveAssist || !config.enabled) return
        if (popover != null) return
        if (System.currentTimeMillis() < api.cooldownUntil) {
            updateOrbState(OrbView.State.COOLDOWN, 0)
            return
        }
        val job = Runnable {
            if (destroyed || paused || popover != null || !isRunning) return@Runnable
            if (System.currentTimeMillis() < api.cooldownUntil) {
                updateOrbState(OrbView.State.COOLDOWN, 0)
                return@Runnable
            }
            val id = ++liveRequestId
            updateOrbState(OrbView.State.CHECKING, 0)
            netExecutor.execute {
                try {
                    val res = api.checkGrammar(
                        text,
                        config.grammarLevel,
                        config.grammarTemperature.toDouble(),
                        config.grammarMaxTokens
                    )
                    mainHandler.post {
                        if (destroyed || id != liveRequestId || popover != null) return@post
                        if (res.isClean) updateOrbState(OrbView.State.CLEAN, 0)
                        else updateOrbState(OrbView.State.ISSUES, maxOf(1, res.changes.size))
                    }
                } catch (e: Exception) {
                    mainHandler.post {
                        if (destroyed || id != liveRequestId || popover != null) return@post
                        if (System.currentTimeMillis() >= api.cooldownUntil) {
                            updateOrbState(OrbView.State.COOLDOWN, 0)
                        }
                    }
                }
            }
        }
        liveJob = job
        mainHandler.postDelayed(job, 120L)
    }

    private fun updateOrbState(state: OrbView.State, count: Int) {
        if (Looper.myLooper() != Looper.getMainLooper()) {
            mainHandler.post { updateOrbState(state, count) }
            return
        }
        orbView?.state = state
        orbView?.badgeCount = count
    }

    private fun reloadConfig() {
        val previous = config
        config = OrbPrefs.load(this)
        if (!config.enabled) {
            stopSelf()
            return
        }
        EdithAccessibilityService.liveCheckEnabled = config.liveAssist
        val layoutChanged =
            previous.sizeDp != config.sizeDp ||
                previous.snapEdge != config.snapEdge ||
                previous.opacity != config.opacity
        if (!layoutChanged && orbView != null) {
            popover?.applyGrammarSettings(
                config.grammarLevel,
                config.grammarTemperature.toDouble(),
                config.grammarMaxTokens
            )
            api.warmup()
            return
        }
        closePopover()
        removeOrb()
        addOrb()
        applyCollapsed(excludedNow || idleCollapsed || paused)
        api.warmup()
    }
}
