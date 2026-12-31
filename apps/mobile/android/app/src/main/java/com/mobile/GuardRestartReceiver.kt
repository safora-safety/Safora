package com.mobile

import android.app.NotificationManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.util.Log
import androidx.core.content.ContextCompat
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Unexported BroadcastReceiver for Guard Mode alarms and notification actions.
 * Routing AlarmManager restarts and notification SOS/Stop buttons through a
 * BroadcastReceiver (instead of PendingIntent.getForegroundService/getService)
 * avoids Android 12-15 background-start rejections and guarantees SOS taps always
 * dispatch even if the GuardForegroundService process was killed by an OEM ROM.
 */
class GuardRestartReceiver : BroadcastReceiver() {
    companion object {
        private const val TAG = "GuardRestartReceiver"
        const val ACTION_RESTART_GUARD = "com.mobile.action.GUARD_RESTART_ALARM"
        const val ACTION_GUARD_SOS = "com.mobile.action.GUARD_NOTIFY_SOS"
        const val ACTION_STOP_GUARD = "com.mobile.action.GUARD_NOTIFY_STOP"
        private const val GO_ASYNC_TIMEOUT_MS = 9_000L
        private const val RESTART_WAKELOCK_MS = 5_000L
    }

    override fun onReceive(context: Context, intent: Intent?) {
        val appCtx = context.applicationContext
        when (intent?.action) {
            ACTION_RESTART_GUARD -> {
                if (!SecureTokenStore.isGuardEnabled(appCtx)) {
                    Log.d(TAG, "Guard Mode disabled in prefs; ignoring restart alarm")
                    return
                }
                val hasToken = SecureTokenStore.getToken(appCtx).isNotBlank()
                val hasRefresh = SecureTokenStore.getRefreshToken(appCtx).isNotBlank()
                if (!hasToken && !hasRefresh) {
                    SecureTokenStore.setGuardEnabled(appCtx, false)
                    Log.d(TAG, "No auth session; clearing Guard Mode pref")
                    return
                }
                var wakeLock: PowerManager.WakeLock? = null
                try {
                    val pm = appCtx.getSystemService(Context.POWER_SERVICE) as? PowerManager
                    wakeLock = pm?.newWakeLock(
                        PowerManager.PARTIAL_WAKE_LOCK,
                        "Safora:GuardRestartWakeLock",
                    )?.apply {
                        setReferenceCounted(false)
                        acquire(RESTART_WAKELOCK_MS)
                    }
                    val svcIntent = Intent(appCtx, GuardForegroundService::class.java).apply {
                        action = GuardForegroundService.ACTION_START
                        putExtra(
                            GuardForegroundService.EXTRA_SHAKE_ENABLED,
                            SecureTokenStore.isShakeEnabled(appCtx),
                        )
                        putExtra(GuardForegroundService.EXTRA_IS_AUTO_RESTART, true)
                    }
                    ContextCompat.startForegroundService(appCtx, svcIntent)
                    Log.i(TAG, "Restarted GuardForegroundService via broadcast receiver")
                } catch (e: Exception) {
                    Log.w(TAG, "OS blocked Guard Mode restart from alarm: ${e.message}")
                    GuardForegroundService.showPausedNotification(appCtx)
                } finally {
                    try {
                        if (wakeLock?.isHeld == true) wakeLock.release()
                    } catch (_: Exception) {}
                }
            }

            ACTION_GUARD_SOS -> {
                Log.i(TAG, "Guard Mode notification SOS tapped (via broadcast receiver)")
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
                NativeSosSender.triggerFromBackground(appCtx, "guard_notification") { _, _ ->
                    handler.removeCallbacks(timeoutRunnable)
                    finishOnce()
                }
            }

            ACTION_STOP_GUARD -> {
                Log.i(TAG, "Guard Mode notification Stop tapped")
                SecureTokenStore.setGuardEnabled(appCtx, false)
                GuardForegroundService.cancelRestartAlarm(appCtx)
                GuardForegroundService.cancelPausedNotification(appCtx)
                try {
                    val stopIntent = Intent(appCtx, GuardForegroundService::class.java).apply {
                        action = GuardForegroundService.ACTION_STOP
                    }
                    if (GuardForegroundService.isRunning) {
                        appCtx.startService(stopIntent)
                    } else {
                        appCtx.stopService(stopIntent)
                    }
                } catch (_: Exception) {
                    try {
                        appCtx.stopService(Intent(appCtx, GuardForegroundService::class.java))
                    } catch (_: Exception) {}
                }
                try {
                    val nm = appCtx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
                    nm?.cancel(GuardForegroundService.NOTIFICATION_ID)
                } catch (_: Exception) {}
            }
        }
    }
}
