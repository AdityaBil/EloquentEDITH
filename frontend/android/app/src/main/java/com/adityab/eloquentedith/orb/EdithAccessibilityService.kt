package com.adityab.eloquentedith.orb

import android.accessibilityservice.AccessibilityService
import android.content.ComponentName
import android.content.Context
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.text.InputType
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo

/**
 * OPTIONAL, OFF-BY-DEFAULT Live Assist service.
 *
 * Hard, non-bypassable exclusions (checked before reading OR replacing):
 * - node.isPassword
 * - input variations: PASSWORD, VISIBLE_PASSWORD, WEB_PASSWORD, NUMBER_PASSWORD, PHONE
 * - OTP / one-time-code / credit-card autofill hints and hint text
 * - password managers, authenticators, and system security packages
 *
 * Reads only the focused editable node, only after a 600 ms pause while the
 * popover is open or Live check is ON. Draft text never leaves memory.
 */
class EdithAccessibilityService : AccessibilityService() {

    companion object {
        @Volatile
        var instance: EdithAccessibilityService? = null
            private set

        @Volatile
        var currentPackage: String = ""

        @Volatile
        var liveCheckEnabled: Boolean = false

        /** Always blocked, even if a user tries to toggle them in settings. */
        private val HARD_EXCLUDED = setOf(
            "com.google.android.apps.authenticator2",
            "com.microsoft.authenticator",
            "com.authy.authy",
            "com.bitwarden.mobile",
            "com.onepassword.android",
            "com.lastpass.lpandroid",
            "com.dashlane",
            "com.android.systemui",
            "com.android.settings",
            "com.android.packageinstaller",
            "com.google.android.packageinstaller",
            "com.android.permissioncontroller",
            "com.google.android.permissioncontroller",
            "com.google.android.gms",
            "com.samsung.android.authfw"
        )

        private val SENSITIVE_HINTS = listOf(
            "password", "passcode", "pass phrase", "otp", "one-time", "one time",
            "verification code", "verify code", "cvv", "cvc", "card number",
            "credit card", "debit card", "expiry", "expiration", "security code",
            "social security", "ssn", "aadhaar", "aadhar", "upi pin", "mpin"
        )

        private val SENSITIVE_AUTOFILL = setOf(
            "password", "newpassword", "currentpassword", "creditcardnumber",
            "creditcardsecuritycode", "creditcardexpirationdate", "creditcardexpirationmonth",
            "creditcardexpirationyear", "smsotpcode", "onetimecode"
        )

        fun isConnected(): Boolean = instance != null

        fun isEnabledInSettings(context: Context): Boolean {
            val expected = ComponentName(context, EdithAccessibilityService::class.java)
            val enabled = Settings.Secure.getString(
                context.contentResolver,
                Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
            ) ?: return false
            return enabled.split(':').any {
                it.equals(expected.flattenToString(), ignoreCase = true) ||
                    it.equals(expected.flattenToShortString(), ignoreCase = true)
            }
        }

        private fun isHardExcludedPackage(pkg: String): Boolean {
            if (pkg.isBlank()) return true
            if (HARD_EXCLUDED.contains(pkg)) return true
            return false
        }

        fun isExcludedPackage(context: Context, pkg: String): Boolean {
            if (isHardExcludedPackage(pkg)) return true
            val config = OrbPrefs.load(context)
            return config.excludedPackages.contains(pkg)
        }

        private fun isSensitiveNode(context: Context, node: AccessibilityNodeInfo, pkg: String): Boolean {
            if (node.isPassword) return true
            val inputType = node.inputType
            val inputClass = inputType and InputType.TYPE_MASK_CLASS
            if (inputClass == InputType.TYPE_CLASS_PHONE) return true
            val variation = inputType and InputType.TYPE_MASK_VARIATION
            if (inputClass == InputType.TYPE_CLASS_TEXT && (
                    variation == InputType.TYPE_TEXT_VARIATION_PASSWORD ||
                        variation == InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD ||
                        variation == InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD
                    )
            ) return true
            if (inputClass == InputType.TYPE_CLASS_NUMBER &&
                variation == InputType.TYPE_NUMBER_VARIATION_PASSWORD
            ) return true

            val hints = ArrayList<String>()
            node.hintText?.let { hints.add(it.toString()) }
            node.contentDescription?.let { hints.add(it.toString()) }
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.P) {
                node.tooltipText?.let { hints.add(it.toString()) }
            }
            node.viewIdResourceName?.let { hints.add(it) }
            val combined = hints.joinToString(" ").lowercase()
            if (combined.isNotBlank()) {
                for (needle in SENSITIVE_HINTS) {
                    if (combined.contains(needle)) return true
                }
                val pinRegex = Regex("\\bpin\\b")
                if (pinRegex.containsMatchIn(combined)) return true
                if (Regex("[a-z0-9]+").findAll(combined).any { SENSITIVE_AUTOFILL.contains(it.value) }) {
                    return true
                }
            }
            if (isExcludedPackage(context, pkg)) return true
            return false
        }

        /** Snapshot of the focused editable field, or null when blocked or empty. */
        fun focusedEditableText(): String? {
            val service = instance ?: return null
            return service.readFocusedText()
        }

        fun hasFocusedEditable(): Boolean {
            val service = instance ?: return false
            return service.validFocusedNode() != null
        }

        fun replaceFocusedText(newText: String): Boolean {
            val service = instance ?: return false
            return service.replaceText(newText)
        }
    }

    private val handler = Handler(Looper.getMainLooper())
    private var focusedNode: AccessibilityNodeInfo? = null
    private var lastLiveText: String = ""
    private var liveRunnable: Runnable? = null

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
        currentPackage = try {
            rootInActiveWindow?.packageName?.toString() ?: ""
        } catch (e: Exception) {
            ""
        }
    }

    override fun onInterrupt() {
        // No-op: the service is user-triggered only.
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        liveRunnable = null
        focusedNode = null
        liveCheckEnabled = false
        if (instance === this) instance = null
        super.onDestroy()
    }

    private fun validFocusedNode(): AccessibilityNodeInfo? {
        val node = focusedNode ?: return null
        val pkg = node.packageName?.toString() ?: currentPackage
        if (isExcludedPackage(this, pkg)) return null
        if (isSensitiveNode(this, node, pkg)) return null
        if (!node.isEditable || !node.isEnabled) return null
        return node
    }

    private fun readFocusedText(): String? {
        val node = validFocusedNode() ?: return null
        val value = node.text?.toString()?.trim().orEmpty()
        if (value.isEmpty()) return null
        return value.take(6000)
    }

    private fun replaceText(newText: String): Boolean {
        val node = validFocusedNode() ?: return false
        val oldLength = node.text?.length ?: 0
        val oldCursor = try {
            val start = node.textSelectionStart
            if (start >= 0) start else oldLength
        } catch (e: Exception) {
            oldLength
        }
        val args = Bundle().apply {
            putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, newText)
        }
        val ok = try {
            node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
        } catch (e: Exception) {
            false
        }
        if (!ok) return false
        // Restore the caret near its previous position after the length change.
        val delta = newText.length - oldLength
        val cursor = (oldCursor + delta).coerceIn(0, newText.length)
        try {
            val selection = Bundle().apply {
                putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_START_INT, cursor)
                putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_END_INT, cursor)
            }
            node.performAction(AccessibilityNodeInfo.ACTION_SET_SELECTION, selection)
        } catch (e: Exception) {
            // Cursor restore is best-effort.
        }
        return true
    }

    private fun scheduleLiveCheck(text: String) {
        liveRunnable?.let { handler.removeCallbacks(it) }
        if (!liveCheckEnabled) return
        val runnable = Runnable {
            if (!liveCheckEnabled) return@Runnable
            if (text.length < 3 || text == lastLiveText) return@Runnable
            if (EdithOrbService.isRunning) {
                lastLiveText = text
                EdithOrbService.liveCheckListener?.invoke(text.take(2000))
            }
        }
        liveRunnable = runnable
        handler.postDelayed(runnable, 600L)
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event == null) return
        val pkg = event.packageName?.toString().orEmpty()
        if (pkg.isNotEmpty()) {
            if (pkg != currentPackage) {
                currentPackage = pkg
                focusedNode = null
            }
        }
        if (event.eventType == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) {
            return
        }
        val source = try { event.source } catch (e: Exception) { null } ?: return
        val nodePkg = source.packageName?.toString() ?: pkg
        if (isExcludedPackage(this, nodePkg) || isSensitiveNode(this, source, nodePkg)) {
            focusedNode = null
            liveRunnable?.let { handler.removeCallbacks(it) }
            return
        }
        if (source.isEditable && source.isEnabled) {
            focusedNode = source
            if (event.eventType == AccessibilityEvent.TYPE_VIEW_TEXT_CHANGED) {
                val text = source.text?.toString()?.trim().orEmpty()
                if (text.isEmpty() || text.length < 3) return
                scheduleLiveCheck(text)
            }
        }
    }
}
