package com.mobile

import android.accessibilityservice.AccessibilityServiceInfo
import android.content.Context
import android.content.Intent
import android.provider.Settings
import android.util.Log
import android.view.accessibility.AccessibilityManager
import org.json.JSONArray

/**
 * APK flavor implementation: opt-in VolumePanicAccessibilityService (TRG-4).
 * Direct SEND_SMS / background SIM SMS sending has been intentionally removed
 * to avoid sensitive SMS permissions and UPI/banking security warnings.
 */
object FlavorCapabilities {
    private const val TAG = "FlavorCapabilities-APK"
    const val FLAVOR_NAME = "apk"
    const val SMS_SUPPORTED = false
    const val VOLUME_TRIGGER_SUPPORTED = true

    fun sendEmergencySms(
        context: Context,
        message: String,
        contacts: JSONArray,
        subscriptionId: Int = -1,
        onResult: ((JSONArray) -> Unit)? = null,
    ) {
        onResult?.invoke(JSONArray())
    }

    private fun isAccessibilityServiceEnabled(
        context: Context,
        fullName: String,
        shortName: String,
    ): Boolean {
        val pkg = context.packageName
        try {
            val am = context.getSystemService(Context.ACCESSIBILITY_SERVICE) as? AccessibilityManager
            if (am != null) {
                val enabledServices = am.getEnabledAccessibilityServiceList(
                    AccessibilityServiceInfo.FEEDBACK_ALL_MASK,
                )
                val matched = enabledServices.any {
                    it.resolveInfo.serviceInfo.packageName == pkg &&
                        (it.resolveInfo.serviceInfo.name == fullName ||
                            it.resolveInfo.serviceInfo.name == shortName)
                }
                if (matched) return true
            }
        } catch (_: Exception) {}

        // Fallback: check Settings.Secure directly in case OEM memory cleanup momentarily restarted the service
        return try {
            val enabledRaw = Settings.Secure.getString(
                context.contentResolver,
                Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES,
            ) ?: return false
            val expectedFull = "$pkg/$fullName"
            val expectedShort = "$pkg/$shortName"
            enabledRaw.split(':').any { entry ->
                entry.equals(expectedFull, ignoreCase = true) ||
                    entry.equals(expectedShort, ignoreCase = true)
            }
        } catch (_: Exception) {
            false
        }
    }

    fun isVolumeTriggerEnabled(context: Context): Boolean {
        return isAccessibilityServiceEnabled(
            context,
            VolumePanicAccessibilityService::class.java.name,
            ".VolumePanicAccessibilityService",
        )
    }

    fun isQuickSosButtonEnabled(context: Context): Boolean {
        return isAccessibilityServiceEnabled(
            context,
            QuickSosButtonAccessibilityService::class.java.name,
            ".QuickSosButtonAccessibilityService",
        )
    }

    fun openAccessibilitySettings(context: Context): Boolean {
        return try {
            val intent = Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK
            }
            context.startActivity(intent)
            true
        } catch (e: Exception) {
            Log.w(TAG, "Unable to open accessibility settings: ${e.message}")
            false
        }
    }
}
