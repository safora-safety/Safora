package com.mobile

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.util.Log
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Unexported receiver for home-screen SOS widget taps so external apps
 * cannot spoof WIDGET_SOS broadcasts. Uses goAsync() with a 9s safety cap
 * so BroadcastReceiver ANR timeout (10s) can never be exceeded on slow cold starts.
 */
class SaforaWidgetActionReceiver : BroadcastReceiver() {
    companion object {
        const val ACTION_WIDGET_SOS = "com.mobile.action.WIDGET_SOS"
        private const val GO_ASYNC_TIMEOUT_MS = 9_000L
    }

    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action != ACTION_WIDGET_SOS) return
        Log.i("SaforaWidget", "Home-screen SOS widget tapped")
        val pending = goAsync()
        val finished = AtomicBoolean(false)
        val finishOnce = {
            if (finished.compareAndSet(false, true)) {
                try {
                    pending.finish()
                } catch (_: Exception) {}
            }
        }
        val handler = Handler(Looper.getMainLooper())
        val timeoutRunnable = Runnable { finishOnce() }
        handler.postDelayed(timeoutRunnable, GO_ASYNC_TIMEOUT_MS)
        NativeSosSender.triggerFromBackground(context.applicationContext, "widget") { _, _ ->
            handler.removeCallbacks(timeoutRunnable)
            finishOnce()
        }
    }
}
