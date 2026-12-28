package com.mobile

import android.accessibilityservice.AccessibilityService
import android.os.SystemClock
import android.util.Log
import android.view.KeyEvent
import android.view.accessibility.AccessibilityEvent

/**
 * TRG-4: Opt-in key-event-only AccessibilityService for Volume Up, Volume Up, Volume Down
 * panic pattern within 1.5 seconds.
 * NEVER reads screen content (canRetrieveWindowContent = false).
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
