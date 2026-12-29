package com.mobile

import android.accessibilityservice.AccessibilityButtonController
import android.accessibilityservice.AccessibilityService
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.os.SystemClock
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.util.Log
import android.view.KeyEvent
import android.view.accessibility.AccessibilityEvent
import androidx.core.content.ContextCompat

/**
 * TRG-4: Opt-in key-event & optional floating Accessibility Button trigger.
 * - Volume Up, Volume Up, Volume Down within 1.5s -> triggers SOS
 * - Optional floating Accessibility Button (1 tap from any app) -> triggers SOS
 * NEVER reads screen content (canRetrieveWindowContent = false).
 */
class VolumePanicAccessibilityService : AccessibilityService() {

    companion object {
        private const val TAG = "VolumePanicService"
        private const val PATTERN_WINDOW_MS = 1500L
        private const val BUTTON_DEBOUNCE_MS = 2500L
        private val TARGET_PATTERN = listOf(
            KeyEvent.KEYCODE_VOLUME_UP,
            KeyEvent.KEYCODE_VOLUME_UP,
            KeyEvent.KEYCODE_VOLUME_DOWN,
        )
    }

    private val recentKeys = ArrayList<Pair<Int, Long>>()
    private var lastButtonTriggerMs = 0L
    private var screenOffReceiverRegistered = false
    private var accessibilityButtonCallback: Any? = null
    private val screenOffReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action == Intent.ACTION_SCREEN_OFF) {
                recentKeys.clear()
            }
        }
    }

    override fun onServiceConnected() {
        super.onServiceConnected()
        if (!screenOffReceiverRegistered) {
            try {
                ContextCompat.registerReceiver(
                    this,
                    screenOffReceiver,
                    IntentFilter(Intent.ACTION_SCREEN_OFF),
                    ContextCompat.RECEIVER_NOT_EXPORTED,
                )
                screenOffReceiverRegistered = true
            } catch (_: Exception) {}
        }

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
                        Log.i(TAG, "Accessibility floating button tapped — dispatching NativeSosSender")
                        NativeSosSender.triggerFromBackground(applicationContext, "accessibility_button")
                    }

                    override fun onAvailabilityChanged(
                        controller: AccessibilityButtonController?,
                        available: Boolean,
                    ) {
                        Log.d(TAG, "Accessibility button availability changed: $available")
                    }
                }
                accessibilityButtonCallback = callback
                controller.registerAccessibilityButtonCallback(callback)
            } catch (e: Exception) {
                Log.w(TAG, "Unable to register accessibility button callback: ${e.message}")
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
        recentKeys.clear()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                val cb = accessibilityButtonCallback as? AccessibilityButtonController.AccessibilityButtonCallback
                if (cb != null) {
                    accessibilityButtonController.unregisterAccessibilityButtonCallback(cb)
                }
            } catch (_: Exception) {}
            accessibilityButtonCallback = null
        }
        if (screenOffReceiverRegistered) {
            try {
                unregisterReceiver(screenOffReceiver)
            } catch (_: Exception) {}
            screenOffReceiverRegistered = false
        }
        super.onDestroy()
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        // Deliberately unused: key-event filtering only
    }

    override fun onInterrupt() {
        recentKeys.clear()
    }

    override fun onKeyEvent(event: KeyEvent?): Boolean {
        if (event == null || event.action != KeyEvent.ACTION_DOWN || event.repeatCount > 0) {
            return false
        }
        val code = event.keyCode
        if (code != KeyEvent.KEYCODE_VOLUME_UP && code != KeyEvent.KEYCODE_VOLUME_DOWN) {
            return false
        }

        val now = SystemClock.elapsedRealtime()
        recentKeys.removeAll { now - it.second > PATTERN_WINDOW_MS }
        recentKeys.add(code to now)

        if (recentKeys.size >= TARGET_PATTERN.size) {
            val tail = recentKeys.takeLast(TARGET_PATTERN.size).map { it.first }
            if (tail == TARGET_PATTERN) {
                recentKeys.clear()
                Log.i(TAG, "Volume panic pattern detected — dispatching NativeSosSender")
                NativeSosSender.triggerFromBackground(applicationContext, "volume_pattern")
            }
        }
        // Always return false so normal volume control is never blocked
        return false
    }
}
