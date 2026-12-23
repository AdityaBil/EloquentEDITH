package com.adityab.eloquentedith.orb

import okhttp3.Call
import okhttp3.Callback
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.TimeUnit

data class GrammarChange(
    val original: String,
    val replacement: String,
    val category: String,
    val reason: String
)

data class GrammarOutcome(
    val original: String,
    val corrected: String,
    val isClean: Boolean,
    val changes: List<GrammarChange>,
    val latencySeconds: Double,
    val cached: Boolean
)

data class SynonymItem(val term: String, val nuance: String, val example: String)

data class WritingOutcome(
    val text: String,
    val notes: String,
    val synonyms: List<SynonymItem>,
    val latencySeconds: Double,
    val cached: Boolean
)

class ApiException(val status: Int, message: String, val retryAfterSeconds: Int = 0) : IOException(message)

/**
 * Ephemeral OkHttp client for the Orb / popover.
 * - Keep-alive pool is warmed via GET /health?warm=1.
 * - LRU cache is in memory only (max 20), wiped on service stop or screen lock.
 * - Call.cancel() cancels stale requests immediately.
 * - No request or response body is ever logged or written to disk.
 */
class EdithApiClient(baseUrl: String) {
    private val root = baseUrl.trimEnd('/')
    private val jsonType = "application/json; charset=utf-8".toMediaType()

    private val client = OkHttpClient.Builder()
        .connectTimeout(6, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .retryOnConnectionFailure(true)
        .build()

    private val cache = object : LinkedHashMap<String, Any>(32, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Any>?): Boolean = size > CACHE_MAX
    }

    @Volatile
    private var activeCall: Call? = null

    @Volatile
    private var warmCall: Call? = null

    @Volatile
    var cooldownUntil: Long = 0L
        private set

    @Volatile
    var engineState: String = "cold"
        private set

    private fun url(path: String): String = root + path

    /** Fire-and-forget TLS keep-alive warmup; zero draft text is sent. */
    fun warmup(onResult: ((String) -> Unit)? = null) {
        if (warmCall?.isCanceled() == false && warmCall?.isExecuted() == true) {
            onResult?.invoke(engineState)
            return
        }
        val request = Request.Builder()
            .url(url("/health?warm=1"))
            .header("Cache-Control", "no-store")
            .get()
            .build()
        val call = client.newCall(request)
        warmCall = call
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) {
                if (!call.isCanceled()) {
                    engineState = "offline"
                    onResult?.invoke(engineState)
                }
            }

            override fun onResponse(call: Call, response: Response) {
                response.use { res ->
                    val body = res.body?.string().orEmpty()
                    val engine = try {
                        JSONObject(body).optString("engine", "cold")
                    } catch (e: Exception) {
                        "cold"
                    }
                    engineState = if (res.isSuccessful) engine.ifBlank { "cold" } else "offline"
                    onResult?.invoke(engineState)
                }
            }
        })
    }

    fun cancelActive() {
        activeCall?.cancel()
        activeCall = null
    }

    fun cancelAll() {
        cancelActive()
        warmCall?.cancel()
        warmCall = null
    }

    fun wipeCache() {
        synchronized(cache) { cache.clear() }
    }

    @Throws(IOException::class)
    fun checkGrammar(
        rawText: String,
        level: String = "minimal",
        temperature: Double = 0.0,
        maxTokens: Int = 512
    ): GrammarOutcome {
        val text = rawText.trim()
        val now = System.currentTimeMillis()
        if (now < cooldownUntil) {
            val wait = ((cooldownUntil - now + 999) / 1000).toInt().coerceAtLeast(1)
            throw ApiException(429, "Too many checks. Try again in ${wait}s.", wait)
        }
        val roundedTemp = Math.round(temperature.coerceIn(0.0, 1.5) * 100.0) / 100.0
        val clampedMax = maxTokens.coerceIn(128, 2048)
        val key = "g::$level::$roundedTemp::$clampedMax::$text"
        synchronized(cache) {
            val hit = cache[key] as? GrammarOutcome
            if (hit != null) return hit.copy(cached = true, latencySeconds = 0.0)
        }

        val json = JSONObject()
            .put("text", text)
            .put("level", level)
            .put("temperature", roundedTemp)
        if (clampedMax != 512) {
            json.put("max_tokens", clampedMax)
        }
        val body = json.toString().toRequestBody(jsonType)
        val request = Request.Builder().url(url("/api/grammar")).post(body).build()
        val call = client.newCall(request)
        activeCall?.cancel()
        activeCall = call
        val started = System.currentTimeMillis()
        try {
            call.execute().use { res ->
                val raw = res.body?.string().orEmpty()
                val obj = try { JSONObject(raw) } catch (e: Exception) { JSONObject() }
                if (res.code == 429) {
                    val retry = res.header("Retry-After")?.toIntOrNull()?.coerceAtLeast(1) ?: 15
                    cooldownUntil = System.currentTimeMillis() + retry * 1000L
                    throw ApiException(429, obj.optString("detail", "Too many checks. Try again in ${retry}s."), retry)
                }
                if (!res.isSuccessful) {
                    throw ApiException(res.code, obj.optString("detail", "Request failed (${res.code})."))
                }
                val changes = ArrayList<GrammarChange>()
                val arr = obj.optJSONArray("changes")
                if (arr != null) {
                    for (i in 0 until arr.length()) {
                        val item = arr.optJSONObject(i) ?: continue
                        val original = item.optString("original", "")
                        if (original.isEmpty()) continue
                        changes.add(
                            GrammarChange(
                                original = original,
                                replacement = item.optString("replacement", ""),
                                category = item.optString("category", "grammar"),
                                reason = item.optString("reason", "")
                            )
                        )
                    }
                }
                val latency = obj.optDouble(
                    "latency_seconds",
                    (System.currentTimeMillis() - started) / 1000.0
                )
                val outcome = GrammarOutcome(
                    original = obj.optString("original", text),
                    corrected = obj.optString("corrected", text),
                    isClean = obj.optBoolean("is_clean", false),
                    changes = changes,
                    latencySeconds = latency,
                    cached = false
                )
                synchronized(cache) { cache[key] = outcome }
                return outcome
            }
        } finally {
            if (activeCall === call) activeCall = null
        }
    }

    @Throws(IOException::class)
    fun generate(mode: String, rawText: String, style: String = "Natural C2"): WritingOutcome {
        val text = rawText.trim()
        val now = System.currentTimeMillis()
        if (now < cooldownUntil) {
            val wait = ((cooldownUntil - now + 999) / 1000).toInt().coerceAtLeast(1)
            throw ApiException(429, "Rate limit reached. Try again in ${wait}s.", wait)
        }
        val key = "w::$mode::$style::$text"
        synchronized(cache) {
            val hit = cache[key] as? WritingOutcome
            if (hit != null) return hit.copy(cached = true, latencySeconds = 0.0)
        }

        val body = JSONObject()
            .put("mode", mode)
            .put("text", text)
            .put("style", style)
            .put("alternatives", 6)
            .put("temperature", 0.7)
            .put("max_tokens", 768)
            .toString()
            .toRequestBody(jsonType)
        val request = Request.Builder().url(url("/api/generate")).post(body).build()
        val call = client.newCall(request)
        activeCall?.cancel()
        activeCall = call
        val started = System.currentTimeMillis()
        try {
            call.execute().use { res ->
                val raw = res.body?.string().orEmpty()
                val obj = try { JSONObject(raw) } catch (e: Exception) { JSONObject() }
                if (res.code == 429) {
                    val retry = res.header("Retry-After")?.toIntOrNull()?.coerceAtLeast(1) ?: 15
                    cooldownUntil = System.currentTimeMillis() + retry * 1000L
                    throw ApiException(429, obj.optString("detail", "Rate limit reached. Try again in ${retry}s."), retry)
                }
                if (!res.isSuccessful) {
                    throw ApiException(res.code, obj.optString("detail", "Request failed (${res.code})."))
                }
                val synonyms = ArrayList<SynonymItem>()
                val arr = obj.optJSONArray("synonyms")
                if (arr != null) {
                    for (i in 0 until arr.length()) {
                        val item = arr.optJSONObject(i) ?: continue
                        synonyms.add(
                            SynonymItem(
                                term = item.optString("term", ""),
                                nuance = item.optString("nuance", ""),
                                example = item.optString("example", "")
                            )
                        )
                    }
                }
                val outcome = WritingOutcome(
                    text = obj.optString("main_text", ""),
                    notes = obj.optString("notes", ""),
                    synonyms = synonyms,
                    latencySeconds = obj.optDouble(
                        "latency_seconds",
                        (System.currentTimeMillis() - started) / 1000.0
                    ),
                    cached = false
                )
                synchronized(cache) { cache[key] = outcome }
                return outcome
            }
        } finally {
            if (activeCall === call) activeCall = null
        }
    }

    companion object {
        private const val CACHE_MAX = 20
    }
}

/** Replace every non-ignored change once, in order, preferring word boundaries. */
fun applyAllChanges(original: String, changes: List<GrammarChange>, ignored: Set<Int>): String {
    var out = original
    for ((index, change) in changes.withIndex()) {
        if (index in ignored || change.original.isEmpty()) continue
        val bounded = findBounded(out, change.original)
        val idx = if (bounded >= 0) bounded else out.indexOf(change.original)
        if (idx >= 0) {
            out = out.substring(0, idx) + change.replacement + out.substring(idx + change.original.length)
        }
    }
    return out
}

private fun isWordChar(ch: Char): Boolean = ch.isLetterOrDigit() || ch == '_'

fun findBounded(text: String, needle: String, from: Int = 0): Int {
    var pos = from.coerceAtLeast(0)
    while (pos <= text.length - needle.length) {
        val idx = text.indexOf(needle, pos)
        if (idx < 0) return -1
        val end = idx + needle.length
        val leftOk = idx == 0 || !isWordChar(text[idx - 1]) || !isWordChar(needle.first())
        val rightOk = end >= text.length || !isWordChar(text[end]) || !isWordChar(needle.last())
        if (leftOk && rightOk) return idx
        pos = idx + 1
    }
    return -1
}
