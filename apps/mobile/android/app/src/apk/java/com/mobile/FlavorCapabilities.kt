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

    fun isVolumeTriggerEnabled(context: Context): Boolean {
        return try {
            val am = context.getSystemService(Context.ACCESSIBILITY_SERVICE) as? AccessibilityManager
                ?: return false
            val expectedClass = "${context.packageName}.VolumePanicAccessibilityService"
            val enabledServices = am.getEnabledAccessibilityServiceList(
                AccessibilityServiceInfo.FEEDBACK_ALL_MASK,
            )
            enabledServices.any {
                it.resolveInfo.serviceInfo.packageName == context.packageName &&
                    (it.resolveInfo.serviceInfo.name == expectedClass ||
                        it.resolveInfo.serviceInfo.name == ".VolumePanicAccessibilityService")
            }
        } catch (_: Exception) {
            false
        }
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
