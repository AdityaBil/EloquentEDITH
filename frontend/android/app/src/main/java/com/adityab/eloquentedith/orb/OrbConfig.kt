package com.adityab.eloquentedith.orb

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/**
 * Non-sensitive Orb settings only. NEVER add draft text, keystrokes, or
 * clipboard history to this class or its SharedPreferences file.
 */
data class OrbConfig(
    val enabled: Boolean = false,
    val inAppOrb: Boolean = false,
    val sizeDp: Int = 48,
    val opacity: Float = 0.9f,
    val snapEdge: String = "free",
    val liveAssist: Boolean = false,
    val grammarLevel: String = "minimal",
    val grammarTemperature: Float = 0.0f,
    val grammarMaxTokens: Int = 512,
    val excludedPackages: List<String> = DEFAULT_EXCLUDED
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("enabled", enabled)
        put("inAppOrb", inAppOrb)
        put("sizeDp", sizeDp)
        put("opacity", opacity.toDouble())
        put("snapEdge", snapEdge)
        put("liveAssist", liveAssist)
        put("grammarLevel", grammarLevel)
        put("grammarTemperature", grammarTemperature.toDouble())
        put("grammarMaxTokens", grammarMaxTokens)
        put("excludedPackages", JSONArray(excludedPackages))
    }

    fun withSize(size: Int): OrbConfig = copy(sizeDp = if (size == 42) 42 else 48)

    companion object {
        val DEFAULT_EXCLUDED: List<String> = listOf(
            "com.google.android.apps.authenticator2",
            "com.microsoft.authenticator",
            "com.authy.authy",
            "com.bitwarden.mobile",
            "com.onepassword.android",
            "com.lastpass.lpandroid",
            "com.dashlane",
            "com.chase.sig.android",
            "com.bankofamerica.cashpromobile",
            "com.wellsfargomobile",
            "com.citi.citimobile",
            "com.paypal.android.p2pmobile",
            "com.squareup.cash",
            "com.venmo",
            "com.revolut.revolut",
            "net.one97.paytm",
            "com.phonepe.app",
            "com.google.android.apps.walletnfcrel",
            "com.samsung.android.spay"
        )

        fun fromJson(obj: JSONObject?): OrbConfig {
            if (obj == null) return OrbConfig()
            val excluded = ArrayList<String>()
            val arr = obj.optJSONArray("excludedPackages")
            if (arr != null) {
                for (i in 0 until arr.length()) {
                    val pkg = arr.optString(i, "")
                    if (pkg.isNotBlank()) excluded.add(pkg)
                }
            }
            val size = if (obj.optInt("sizeDp", 48) == 42) 42 else 48
            val snap = obj.optString("snapEdge", "free").let {
                if (it == "left" || it == "right" || it == "auto" || it == "free") it else "free"
            }
            val level = obj.optString("grammarLevel", "minimal").let {
                if (it == "minimal" || it == "smooth" || it == "polite") it else "minimal"
            }
            val temp = obj.optDouble("grammarTemperature", 0.0).let {
                if (it.isNaN()) 0.0f else it.toFloat().coerceIn(0.0f, 1.5f)
            }
            val maxTokens = obj.optInt("grammarMaxTokens", 512).coerceIn(128, 2048)
            return OrbConfig(
                enabled = obj.optBoolean("enabled", false),
                inAppOrb = obj.optBoolean("inAppOrb", false),
                sizeDp = size,
                opacity = obj.optDouble("opacity", 0.9).toFloat().coerceIn(0.5f, 1f),
                snapEdge = snap,
                liveAssist = obj.optBoolean("liveAssist", false),
                grammarLevel = level,
                grammarTemperature = temp,
                grammarMaxTokens = maxTokens,
                excludedPackages = if (arr == null) DEFAULT_EXCLUDED else excluded
            )
        }
    }
}

object OrbPrefs {
    // Settings-only file. Never write draft text here.
    private const val PREFS = "edith_orb_settings"
    private const val KEY_CONFIG = "orb_config_json"

    fun load(context: Context): OrbConfig {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val raw = prefs.getString(KEY_CONFIG, null) ?: return OrbConfig()
        return try {
            OrbConfig.fromJson(JSONObject(raw))
        } catch (e: Exception) {
            OrbConfig()
        }
    }

    fun save(context: Context, config: OrbConfig) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_CONFIG, config.toJson().toString())
            .apply()
    }
}
