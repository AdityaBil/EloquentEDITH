package com.adityab.eloquentedith

import android.content.Intent
import android.os.Bundle
import com.adityab.eloquentedith.orb.EdithOrbPlugin
import com.adityab.eloquentedith.orb.EdithShareActivity
import com.adityab.eloquentedith.orb.PendingShareStore
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(EdithOrbPlugin::class.java)
        super.onCreate(savedInstanceState)
        captureSharedText(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        captureSharedText(intent)
    }

    private fun captureSharedText(intent: Intent?) {
        // Ephemeral in-process handoff only; JS clears it right after reading.
        val shared = intent?.getStringExtra(EdithShareActivity.EXTRA_SHARED_TEXT)?.trim().orEmpty()
        if (shared.isNotEmpty()) {
            PendingShareStore.put(shared)
            intent?.removeExtra(EdithShareActivity.EXTRA_SHARED_TEXT)
        }
    }
}
