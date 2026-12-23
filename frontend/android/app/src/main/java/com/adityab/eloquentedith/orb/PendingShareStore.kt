package com.adityab.eloquentedith.orb

/**
 * Ephemeral in-memory handoff between ACTION_SEND and the web UI.
 * take() clears the buffer immediately. Nothing is written to disk.
 */
object PendingShareStore {
    private const val MAX_CHARS = 6000

    @Volatile
    private var text: String? = null

    fun put(value: String) {
        text = value.take(MAX_CHARS)
    }

    fun peek(): String = text ?: ""

    fun take(): String {
        val current = text ?: ""
        text = null
        return current
    }

    fun clear() {
        text = null
    }
}
