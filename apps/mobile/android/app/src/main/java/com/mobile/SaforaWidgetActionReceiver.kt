package com.mobile

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log

/**
 * Unexported receiver for home-screen SOS widget taps so external apps
 * cannot spoof WIDGET_SOS broadcasts. Uses goAsync() to survive cold starts.
 */
class SaforaWidgetActionReceiver : BroadcastReceiver() {
    companion object {
        const val ACTION_WIDGET_SOS = "com.mobile.action.WIDGET_SOS"
    }

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ACTION_WIDGET_SOS) return
        Log.i("SaforaWidget", "Home-screen SOS widget tapped")
        val pending = goAsync()
        NativeSosSender.triggerFromBackground(context.applicationContext, "widget") { _, _ ->
            pending.finish()
        }
    }
}
