package com.adityab.eloquentedith.orb

import android.app.PendingIntent
import android.content.Intent
import android.graphics.drawable.Icon
import android.provider.Settings
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import androidx.core.service.quicksettings.PendingIntentActivityWrapper
import androidx.core.service.quicksettings.TileServiceCompat
import com.adityab.eloquentedith.MainActivity
import com.adityab.eloquentedith.R

/** Quick Settings tile to show or hide the floating Orb from the shade. */
class EdithTileService : TileService() {

    override fun onStartListening() {
        super.onStartListening()
        updateTile()
    }

    override fun onClick() {
        super.onClick()
        if (EdithOrbService.isRunning) {
            EdithOrbService.stop(this)
            updateTile()
            return
        }
        val config = OrbPrefs.load(this)
        if (!Settings.canDrawOverlays(this)) {
            openApp()
            return
        }
        val next = config.copy(enabled = true)
        OrbPrefs.save(this, next)
        try {
            EdithOrbService.start(this, next)
            updateTile()
        } catch (e: Exception) {
            // Android 15 limits background FGS starts; fall back to the app.
            openApp()
        }
    }

    private fun updateTile() {
        val tile: Tile = qsTile ?: return
        tile.state = if (EdithOrbService.isRunning) Tile.STATE_ACTIVE else Tile.STATE_INACTIVE
        tile.label = getString(R.string.tile_label)
        tile.icon = Icon.createWithResource(this, R.drawable.ic_tile_orb)
        tile.updateTile()
    }

    private fun openApp() {
        val intent = Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val wrapper = PendingIntentActivityWrapper(
            this,
            21,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT,
            false
        )
        TileServiceCompat.startActivityAndCollapse(this, wrapper)
    }
}
