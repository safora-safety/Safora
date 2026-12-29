package com.mobile

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Unexported receiver for the Decline/Dismiss action on the incoming-call-style
 * SOS audio recording banner so external apps cannot spoof dismissals.
 */
class AudioPromptDismissReceiver : BroadcastReceiver() {
    companion object {
        const val ACTION_DISMISS = "com.mobile.action.DISMISS_AUDIO_PROMPT"
    }

    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action != ACTION_DISMISS) return
        NativeSosSender.cancelTapToRecordAudioNotification(context.applicationContext)
    }
}
