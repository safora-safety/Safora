package com.mobile

import android.accessibilityservice.AccessibilityButtonController
import android.accessibilityservice.AccessibilityService
import android.content.Context
import android.os.Build
import android.os.SystemClock
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.util.Log
import android.view.accessibility.AccessibilityEvent

/**
 * Dedicated optional 1-tap floating Accessibility Button SOS trigger.
 * Kept separate from VolumePanicAccessibilityService so Volume retains Android's
 * standard 2-option screen while this service receives real floating-button taps.
 * NEVER reads screen content (canRetrieveWindowContent = false).
 */
class QuickSosButtonAccessibilityService : AccessibilityService() {

    companion object {
        private const val TAG = "QuickSosButtonService"
        private const val BUTTON_DEBOUNCE_MS = 2500L
    }

    private var lastButtonTriggerMs = 0L
    private var accessibilityButtonCallback: Any? = null

    override fun onServiceConnected() {
        super.onServiceConnected()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                val controller = accessibilityButtonController
                val prevCb = accessibilityButtonCallback as? AccessibilityButtonController.AccessibilityButtonCallback
                if (prevCb != null) {
                    controller.unregisterAccessibilityButtonCallback(prevCb)
                    accessibilityButtonCallback = null
                }
                val callback = object : AccessibilityButtonController.AccessibilityButtonCallback() {
                    override fun onClicked(controller: AccessibilityButtonController?) {
                        val now = SystemClock.elapsedRealtime()
                        if (lastButtonTriggerMs > 0L && now - lastButtonTriggerMs < BUTTON_DEBOUNCE_MS) return
                        lastButtonTriggerMs = now
                        vibrateTap()
                        Log.i(TAG, "Quick SOS floating button tapped — dispatching NativeSosSender")
                        NativeSosSender.triggerFromBackground(applicationContext, "accessibility_button")
                    }

                    override fun onAvailabilityChanged(
                        controller: AccessibilityButtonController?,
                        available: Boolean,
                    ) {
                        Log.d(TAG, "Quick SOS button availability changed: $available")
                    }
                }
                accessibilityButtonCallback = callback
                controller.registerAccessibilityButtonCallback(callback)
            } catch (e: Exception) {
                Log.w(TAG, "Unable to register quick SOS button callback: ${e.message}")
            }
        }
    }

    private fun vibrateTap() {
        try {
            val vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val vm = getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
                vm?.defaultVibrator
            } else {
                @Suppress("DEPRECATION")
                getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
            } ?: return
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                vibrator.vibrate(VibrationEffect.createOneShot(60L, VibrationEffect.DEFAULT_AMPLITUDE))
            } else {
                @Suppress("DEPRECATION")
                vibrator.vibrate(60L)
            }
        } catch (_: Exception) {}
    }

    override fun onDestroy() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                val cb = accessibilityButtonCallback as? AccessibilityButtonController.AccessibilityButtonCallback
                if (cb != null) {
                    accessibilityButtonController.unregisterAccessibilityButtonCallback(cb)
                }
            } catch (_: Exception) {}
            accessibilityButtonCallback = null
        }
        super.onDestroy()
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        // Deliberately unused: floating SOS button tap only
    }

    override fun onInterrupt() {
        // Nothing buffered
    }
}
