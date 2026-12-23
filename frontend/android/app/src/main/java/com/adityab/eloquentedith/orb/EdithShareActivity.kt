package com.adityab.eloquentedith.orb

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import com.adityab.eloquentedith.MainActivity

/**
 * Default safe mode: Android Share sheet receiver for text/plain.
 * Hands text to the app through an in-memory store; nothing touches disk.
 */
class EdithShareActivity : Activity() {
    companion object {
        const val EXTRA_SHARED_TEXT = "edith_shared_text"
        private const val MAX_CHARS = 6000
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val text = extractText(intent).trim().take(MAX_CHARS)
        if (text.isNotEmpty()) PendingShareStore.put(text)

        val launch = Intent(this, MainActivity::class.java).apply {
            addFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK or
                    Intent.FLAG_ACTIVITY_CLEAR_TOP or
                    Intent.FLAG_ACTIVITY_SINGLE_TOP
            )
            putExtra(EXTRA_SHARED_TEXT, text)
        }
        try {
            startActivity(launch)
        } catch (e: Exception) {
            // MainActivity failed to launch; drop the ephemeral text.
            PendingShareStore.clear()
        }
        finish()
    }

    private fun extractText(intent: Intent?): String {
        if (intent == null) return ""
        val direct = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()
        if (!direct.isNullOrBlank()) return direct
        val subject = intent.getStringExtra(Intent.EXTRA_SUBJECT).orEmpty()
        return subject
    }
}
