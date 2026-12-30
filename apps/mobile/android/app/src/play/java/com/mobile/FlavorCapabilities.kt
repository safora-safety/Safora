package com.mobile

import android.content.Context
import org.json.JSONArray

/**
 * Play Store flavor stub (ADR-001 / ADR-005):
 * Zero SEND_SMS permission and zero AccessibilityService.
 */
object FlavorCapabilities {
    const val FLAVOR_NAME = "play"
    const val SMS_SUPPORTED = false
    const val VOLUME_TRIGGER_SUPPORTED = false

    fun sendEmergencySms(
        context: Context,
        message: String,
        contacts: JSONArray,
        subscriptionId: Int = -1,
        onResult: ((JSONArray) -> Unit)? = null,
    ) {
        onResult?.invoke(JSONArray())
    }

    fun isVolumeTriggerEnabled(context: Context): Boolean = false

    fun isQuickSosButtonEnabled(context: Context): Boolean = false

    fun openAccessibilitySettings(context: Context): Boolean = false
}
