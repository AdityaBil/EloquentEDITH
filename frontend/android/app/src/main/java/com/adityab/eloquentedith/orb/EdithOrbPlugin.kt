package com.adityab.eloquentedith.orb

import android.content.Intent
import android.net.Uri
import android.provider.Settings
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Capacitor bridge for the Eloquent Edith Orb.
 * Only non-sensitive settings and ephemeral share handoff are exposed.
 * Never add draft persistence methods here.
 */
@CapacitorPlugin(name = "EdithOrb")
class EdithOrbPlugin : Plugin() {

    @PluginMethod
    fun getOverlayPermissionStatus(call: PluginCall) {
        val granted = Settings.canDrawOverlays(context)
        call.resolve(JSObject().put("granted", granted))
    }

    @PluginMethod
    fun requestOverlayPermission(call: PluginCall) {
        try {
            val intent = Intent(
                Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                Uri.parse("package:${context.packageName}")
            ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(intent)
        } catch (e: Exception) {
            // Some OEM builds do not expose this screen directly.
            try {
                context.startActivity(
                    Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                )
            } catch (ignored: Exception) {
                // Report current state below.
            }
        }
        call.resolve(JSObject().put("granted", Settings.canDrawOverlays(context)))
    }

    @PluginMethod
    fun getAccessibilityStatus(call: PluginCall) {
        val enabled = EdithAccessibilityService.isEnabledInSettings(context)
        val connected = EdithAccessibilityService.isConnected()
        call.resolve(JSObject().put("enabled", enabled).put("connected", connected))
    }

    @PluginMethod
    fun openAccessibilitySettings(call: PluginCall) {
        try {
            context.startActivity(
                Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            )
        } catch (e: Exception) {
            // Ignore: device may block the settings intent.
        }
        call.resolve()
    }

    @PluginMethod
    fun openAppSettings(call: PluginCall) {
        try {
            context.startActivity(
                Intent(
                    Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:${context.packageName}")
                ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            )
        } catch (e: Exception) {
            // Ignore
        }
        call.resolve()
    }

    @PluginMethod
    fun getOrbConfig(call: PluginCall) {
        call.resolve(JSObject(OrbPrefs.load(context).toJson().toString()))
    }

    @PluginMethod
    fun updateOrbConfig(call: PluginCall) {
        val config = OrbConfig.fromJson(call.getObject("config"))
        OrbPrefs.save(context, config)
        EdithOrbService.notifyConfigChanged(context)
        call.resolve(JSObject().put("running", EdithOrbService.isRunning))
    }

    @PluginMethod
    fun startOrbService(call: PluginCall) {
        val config = OrbConfig.fromJson(call.getObject("config"))
        OrbPrefs.save(context, config)
        if (!Settings.canDrawOverlays(context)) {
            call.resolve(
                JSObject()
                    .put("running", false)
                    .put("reason", "overlay_permission")
            )
            return
        }
        try {
            EdithOrbService.start(context, config)
            call.resolve(JSObject().put("running", true))
        } catch (e: Exception) {
            call.resolve(
                JSObject()
                    .put("running", false)
                    .put("reason", e.message ?: "start_failed")
            )
        }
    }

    @PluginMethod
    fun stopOrbService(call: PluginCall) {
        try {
            EdithOrbService.stop(context)
        } catch (e: Exception) {
            // Ignore
        }
        call.resolve(JSObject().put("running", false))
    }

    @PluginMethod
    fun getPendingSharedText(call: PluginCall) {
        // take() clears the in-memory buffer immediately after read.
        val text = PendingShareStore.take()
        call.resolve(JSObject().put("text", text))
    }
}
