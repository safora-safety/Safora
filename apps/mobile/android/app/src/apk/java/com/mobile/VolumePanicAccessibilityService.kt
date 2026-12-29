package com.mobile

import android.accessibilityservice.AccessibilityService
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.SystemClock
import android.util.Log
import android.view.KeyEvent
import android.view.accessibility.AccessibilityEvent
import androidx.core.content.ContextCompat

/**
 * TRG-4: Opt-in key-event-only trigger.
 * - Volume Up, Volume Up, Volume Down within 1.5s -> triggers SOS
 * NEVER reads screen content (canRetrieveWindowContent = false).
 * For the 1-tap floating SOS button, enable the separate QuickSosButtonAccessibilityService.
 */
class VolumePanicAccessibilityService : AccessibilityService() {

    companion object {
        private const val TAG = "VolumePanicService"
        private const val PATTERN_WINDOW_MS = 1500L
        private val TARGET_PATTERN = listOf(
            KeyEvent.KEYCODE_VOLUME_UP,
            KeyEvent.KEYCODE_VOLUME_UP,
            KeyEvent.KEYCODE_VOLUME_DOWN,
        )
    }

    private val recentKeys = ArrayList<Pair<Int, Long>>()
    private var screenOffReceiverRegistered = false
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
    }

    override fun onDestroy() {
        recentKeys.clear()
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
