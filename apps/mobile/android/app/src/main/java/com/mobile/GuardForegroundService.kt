package com.mobile

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.util.Log
import androidx.core.app.NotificationCompat
import kotlin.math.sqrt

/**
 * TRG-2 / TRG-5: Standalone user-controlled Guard Mode foreground service.
 * Shows a persistent "SOS" lock-screen notification action and optionally listens
 * for a high-threshold shake gesture (linear acceleration preferred) to fire NativeSosSender.
 */
class GuardForegroundService : Service(), SensorEventListener {

    companion object {
        private const val TAG = "GuardService"
        private const val CHANNEL_ID = "guard_mode"
        const val NOTIFICATION_ID = 9002
        private const val PAUSED_NOTIFICATION_ID = 9005

        const val ACTION_START = "com.mobile.action.GUARD_START"
        const val ACTION_STOP = "com.mobile.action.GUARD_STOP"
        const val ACTION_SOS = "com.mobile.action.GUARD_SOS"
        const val ACTION_SET_SHAKE = "com.mobile.action.GUARD_SET_SHAKE"
        const val EXTRA_SHAKE_ENABLED = "shake_enabled"
        const val EXTRA_IS_AUTO_RESTART = "is_auto_restart"

        // dt-normalized low-pass gravity filter (~0.32Hz cutoff preserves brisk 1.5–6Hz wrist shakes)
        private const val GRAVITY_FILTER_TAU_SEC = 0.50f
        private const val SHAKE_THRESHOLD_G = 1.05f
        private const val SHAKE_WINDOW_MS = 2200L
        private const val SHAKE_MIN_PEAK_GAP_MS = 140L
        private const val SHAKE_COOLDOWN_MS = 4000L
        private const val SHAKE_COUNT_REQUIRED = 3

        private const val RESTART_ALARM_REQUEST_CODE = 109
        private const val RESTART_DELAY_MS = 1200L

        @Volatile
        var isRunning: Boolean = false
            private set

        @Volatile
        var isShakeEnabled: Boolean = false
            private set

        internal fun ensureRunningIfEnabled(context: Context) {
            val appCtx = context.applicationContext
            try {
                if (isRunning) return
                if (!SecureTokenStore.isGuardEnabled(appCtx)) return
                val hasToken = SecureTokenStore.getToken(appCtx).isNotBlank()
                val hasRefresh = SecureTokenStore.getRefreshToken(appCtx).isNotBlank()
                if (!hasToken && !hasRefresh) return
                val intent = Intent(appCtx, GuardForegroundService::class.java).apply {
                    action = ACTION_START
                    putExtra(EXTRA_SHAKE_ENABLED, SecureTokenStore.isShakeEnabled(appCtx))
                    putExtra(EXTRA_IS_AUTO_RESTART, true)
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    appCtx.startForegroundService(intent)
                } else {
                    appCtx.startService(intent)
                }
                Log.i(TAG, "Restored Guard Mode service (was enabled in preferences)")
            } catch (e: Exception) {
                // Do NOT wipe SecureTokenStore.isGuardEnabled — retry on next foreground resume
                Log.w(TAG, "Could not restore Guard Mode right now: ${e.message}")
                showPausedNotification(appCtx)
            }
        }

        internal fun cancelPausedNotification(context: Context) {
            try {
                val nm = context.applicationContext.getSystemService(NotificationManager::class.java)
                nm?.cancel(PAUSED_NOTIFICATION_ID)
            } catch (_: Exception) {}
        }

        internal fun showPausedNotification(context: Context) {
            try {
                val appCtx = context.applicationContext
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    val nm = appCtx.getSystemService(NotificationManager::class.java) ?: return
                    if (nm.getNotificationChannel(CHANNEL_ID) == null) {
                        val ch = NotificationChannel(
                            CHANNEL_ID,
                            "Safora Guard Mode",
                            NotificationManager.IMPORTANCE_DEFAULT,
                        ).apply {
                            description = "Persistent lock-screen SOS shortcut while Guard Mode is enabled"
                            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                            setSound(null, null)
                            enableVibration(false)
                        }
                        nm.createNotificationChannel(ch)
                    }
                    val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                    val openPi = PendingIntent.getActivity(
                        appCtx,
                        103,
                        Intent(appCtx, MainActivity::class.java).apply {
                            this.flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
                        },
                        flags,
                    )
                    val notif = NotificationCompat.Builder(appCtx, CHANNEL_ID)
                        .setSmallIcon(R.drawable.ic_notification)
                        .setContentTitle("Guard Mode paused by battery saver")
                        .setContentText("Tap to reopen Safora & allow Unrestricted battery")
                        .setContentIntent(openPi)
                        .setAutoCancel(true)
                        .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                        .build()
                    nm.notify(PAUSED_NOTIFICATION_ID, notif)
                }
            } catch (_: Exception) {}
        }

        private fun buildRestartPendingIntent(context: Context, extraFlags: Int): PendingIntent? {
            val appCtx = context.applicationContext
            val intent = Intent(appCtx, GuardRestartReceiver::class.java).apply {
                action = GuardRestartReceiver.ACTION_RESTART_GUARD
            }
            val flags = extraFlags or
                (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0)
            return PendingIntent.getBroadcast(appCtx, RESTART_ALARM_REQUEST_CODE, intent, flags)
        }

        internal fun cancelRestartAlarm(context: Context) {
            try {
                val appCtx = context.applicationContext
                val am = appCtx.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
                val pi = buildRestartPendingIntent(appCtx, PendingIntent.FLAG_NO_CREATE) ?: return
                am.cancel(pi)
                pi.cancel()
            } catch (e: Exception) {
                Log.w(TAG, "Failed cancelling Guard restart alarm: ${e.message}")
            }
        }

        private fun scheduleRestartAlarm(context: Context) {
            try {
                val appCtx = context.applicationContext
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    val pm = appCtx.getSystemService(Context.POWER_SERVICE) as? android.os.PowerManager
                    if (pm != null && !pm.isIgnoringBatteryOptimizations(appCtx.packageName)) {
                        Log.w(TAG, "Attempting restart alarm without battery optimization exemption on API ${Build.VERSION.SDK_INT}")
                    }
                }
                val am = appCtx.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
                val pi = buildRestartPendingIntent(appCtx, PendingIntent.FLAG_UPDATE_CURRENT) ?: return
                val triggerAtMs = SystemClock.elapsedRealtime() + RESTART_DELAY_MS
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    val canExact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S ||
                        am.canScheduleExactAlarms()
                    try {
                        if (canExact) {
                            am.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAtMs, pi)
                        } else {
                            am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAtMs, pi)
                        }
                    } catch (e: Exception) {
                        Log.w(TAG, "Exact/idle restart alarm failed (${e.message}); falling back to AlarmManager.set")
                        am.set(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAtMs, pi)
                    }
                } else {
                    am.set(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAtMs, pi)
                }
                Log.i(TAG, "Scheduled Guard Mode restart alarm in ${RESTART_DELAY_MS}ms")
            } catch (e: Exception) {
                Log.w(TAG, "Failed scheduling Guard restart alarm: ${e.message}")
            }
        }
    }

    private var sensorManager: SensorManager? = null
    @Volatile
    private var shakeSensor: Sensor? = null
    @Volatile
    private var isLinearAccelSensor = false
    private var shakeThread: HandlerThread? = null
    private var shakeHandler: Handler? = null
    private val mainHandler = Handler(Looper.getMainLooper())
    @Volatile
    private var shakeListenerArmed = false
    @Volatile
    private var sensorEventCount = 0
    @Volatile
    private var sensorFallbackAttempted = false
    @Volatile
    private var sensorLinearFallbackAttempted = false
    private val sensorHealthCheck = object : Runnable {
        override fun run() {
            if (!isRunning || !isShakeEnabled) return
            if (sensorEventCount > 0) {
                if (!shakeListenerArmed) {
                    shakeListenerArmed = true
                    try { updateNotification() } catch (_: Exception) {}
                }
                return
            }
            val sm = sensorManager ?: return
            val sensor = shakeSensor ?: return
            if (!sensorFallbackAttempted) {
                sensorFallbackAttempted = true
                Log.w(TAG, "No accelerometer events in 2s on HandlerThread/GAME — retrying SENSOR_DELAY_UI on main looper")
                try {
                    sm.unregisterListener(this@GuardForegroundService)
                    val ok = sm.registerListener(this@GuardForegroundService, sensor, SensorManager.SENSOR_DELAY_UI)
                    shakeListenerArmed = ok
                    if (ok) {
                        mainHandler.postDelayed(this, 2500L)
                        return
                    }
                } catch (e: Exception) {
                    Log.w(TAG, "Fallback shake sensor registration failed: ${e.message}")
                }
            }
            if (!sensorLinearFallbackAttempted && !isLinearAccelSensor) {
                val linear = sm.getDefaultSensor(Sensor.TYPE_LINEAR_ACCELERATION)
                if (linear != null) {
                    sensorLinearFallbackAttempted = true
                    Log.w(TAG, "Trying TYPE_LINEAR_ACCELERATION fallback after 0 raw accelerometer events")
                    try {
                        sm.unregisterListener(this@GuardForegroundService)
                        shakeSensor = linear
                        isLinearAccelSensor = true
                        val ok = sm.registerListener(this@GuardForegroundService, linear, SensorManager.SENSOR_DELAY_UI)
                        shakeListenerArmed = ok
                        if (ok) {
                            mainHandler.postDelayed(this, 2500L)
                            return
                        }
                    } catch (e: Exception) {
                        Log.w(TAG, "Linear accel fallback failed: ${e.message}")
                    }
                }
            }
            shakeListenerArmed = false
            Log.w(TAG, "OS is suppressing accelerometer events in background — updating Guard Mode notification")
            try { updateNotification() } catch (_: Exception) {}
        }
    }
    private val gravity = FloatArray(3)
    private var gravityInitialized = false
    private var lastEventTimestampNs = 0L
    private val shakeTimestamps = ArrayList<Long>()
    private var lastShakeTriggerMs = 0L
    private var lastStartSucceeded = false
    private var screenReceiverRegistered = false

    // OEM ROMs frequently detach SensorEventListeners during screen-off / Doze.
    // Re-arming on screen-on and unlock restores Shake SOS without reopening the app.
    private val screenWakeReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val action = intent?.action ?: return
            if (action == Intent.ACTION_SCREEN_ON || action == Intent.ACTION_USER_PRESENT) {
                if (isRunning && isShakeEnabled) {
                    Log.d(TAG, "Screen woke ($action) — re-arming shake listener")
                    startShakeListener()
                }
            }
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        createChannel()
        sensorManager = getSystemService(Context.SENSOR_SERVICE) as? SensorManager
        // Try standard continuous accelerometer first; on devices where only wake-up exists, fall back.
        val wakeAccel = sensorManager?.getDefaultSensor(Sensor.TYPE_ACCELEROMETER, true)
        val stdAccel = sensorManager?.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
        val rawAccel = stdAccel ?: wakeAccel
        if (rawAccel != null) {
            shakeSensor = rawAccel
            isLinearAccelSensor = false
            Log.i(TAG, "Selected accelerometer sensor (wakeUp=${rawAccel.isWakeUpSensor})")
        } else {
            shakeSensor = sensorManager?.getDefaultSensor(Sensor.TYPE_LINEAR_ACCELERATION)
            isLinearAccelSensor = shakeSensor != null
        }
        try {
            val filter = IntentFilter().apply {
                addAction(Intent.ACTION_SCREEN_ON)
                addAction(Intent.ACTION_USER_PRESENT)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(screenWakeReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
            } else {
                registerReceiver(screenWakeReceiver, filter)
            }
            screenReceiverRegistered = true
        } catch (e: Exception) {
            Log.w(TAG, "Could not register screen-wake receiver: ${e.message}")
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // Guard against null-intent START_STICKY restart after logout or user stop
        if (intent == null) {
            val enabled = SecureTokenStore.isGuardEnabled(applicationContext)
            val hasToken = SecureTokenStore.getToken(applicationContext).isNotBlank()
            val hasRefresh = SecureTokenStore.getRefreshToken(applicationContext).isNotBlank()
            if (!enabled || (!hasToken && !hasRefresh)) {
                if (!hasToken && !hasRefresh && enabled) {
                    SecureTokenStore.setGuardEnabled(applicationContext, false)
                }
                isRunning = false
                stopSelf()
                return START_NOT_STICKY
            }
            isShakeEnabled = SecureTokenStore.isShakeEnabled(applicationContext)
            return if (startGuardForeground()) {
                if (isShakeEnabled) startShakeListener() else stopShakeListener()
                START_STICKY
            } else {
                // Preserve user's isGuardEnabled preference so Guard Mode auto-restores on next foreground/boot
                stopSelf()
                START_NOT_STICKY
            }
        }

        when (intent.action) {
            ACTION_STOP -> {
                SecureTokenStore.setGuardEnabled(applicationContext, false)
                cancelRestartAlarm(applicationContext)
                cancelPausedNotification(applicationContext)
                stopShakeListener()
                isRunning = false
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_SOS -> {
                Log.i(TAG, "Guard notification SOS tapped")
                NativeSosSender.triggerFromBackground(applicationContext, "guard_notification")
                if (!isRunning) {
                    stopSelf()
                }
                return if (isRunning) START_STICKY else START_NOT_STICKY
            }
            ACTION_SET_SHAKE -> {
                val enabled = intent.getBooleanExtra(EXTRA_SHAKE_ENABLED, false)
                isShakeEnabled = enabled
                SecureTokenStore.setShakeEnabled(applicationContext, enabled)
                if (!isRunning) {
                    stopShakeListener()
                    stopSelf()
                    return START_NOT_STICKY
                }
                if (enabled) startShakeListener() else stopShakeListener()
                updateNotification()
                return START_STICKY
            }
            ACTION_START -> {
                cancelRestartAlarm(applicationContext)
                val isAutoRestart = intent.getBooleanExtra(EXTRA_IS_AUTO_RESTART, false)
                if (isAutoRestart) {
                    val enabled = SecureTokenStore.isGuardEnabled(applicationContext)
                    val hasToken = SecureTokenStore.getToken(applicationContext).isNotBlank()
                    val hasRefresh = SecureTokenStore.getRefreshToken(applicationContext).isNotBlank()
                    if (!enabled || (!hasToken && !hasRefresh)) {
                        if (!hasToken && !hasRefresh && enabled) {
                            SecureTokenStore.setGuardEnabled(applicationContext, false)
                        }
                        isRunning = false
                        stopSelf()
                        return START_NOT_STICKY
                    }
                }
                val shake = intent.getBooleanExtra(
                    EXTRA_SHAKE_ENABLED,
                    SecureTokenStore.isShakeEnabled(applicationContext),
                )
                isShakeEnabled = shake
                SecureTokenStore.setGuardEnabled(applicationContext, true)
                SecureTokenStore.setShakeEnabled(applicationContext, shake)
                return if (startGuardForeground()) {
                    if (isShakeEnabled) startShakeListener() else stopShakeListener()
                    START_STICKY
                } else {
                    // Preserve user's isGuardEnabled preference across transient Android 12+ background FGS blocks
                    stopSelf()
                    START_NOT_STICKY
                }
            }
            else -> {
                Log.w(TAG, "Ignoring unknown GuardForegroundService action: ${intent.action}")
                if (!isRunning) stopSelf()
                return if (isRunning) START_STICKY else START_NOT_STICKY
            }
        }
    }

    private fun startGuardForeground(): Boolean {
        return try {
            isRunning = true
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(
                    NOTIFICATION_ID,
                    buildNotification(),
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE,
                )
            } else {
                startForeground(NOTIFICATION_ID, buildNotification())
            }
            lastStartSucceeded = true
            cancelPausedNotification(applicationContext)
            true
        } catch (e: Exception) {
            Log.w(TAG, "Unable to start Guard foreground notification: ${e.message}")
            isRunning = false
            lastStartSucceeded = false
            if (SecureTokenStore.isGuardEnabled(applicationContext)) {
                showPausedNotification(applicationContext)
            }
            false
        }
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        // Keep Guard Mode alive if user enabled it explicitly and remains signed in
        val hasToken = SecureTokenStore.getToken(applicationContext).isNotBlank()
        val hasRefresh = SecureTokenStore.getRefreshToken(applicationContext).isNotBlank()
        if (!SecureTokenStore.isGuardEnabled(applicationContext) || (!hasToken && !hasRefresh)) {
            cancelRestartAlarm(applicationContext)
            stopShakeListener()
            isRunning = false
            stopSelf()
        } else {
            // Schedule restart alarm (1200ms gives OEM task teardown time to finish cleanly
            // before GuardRestartReceiver brings the foreground service back up).
            scheduleRestartAlarm(applicationContext)
        }
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        if (screenReceiverRegistered) {
            try {
                unregisterReceiver(screenWakeReceiver)
            } catch (_: Exception) {}
            screenReceiverRegistered = false
        }
        stopShakeListener()
        mainHandler.removeCallbacksAndMessages(null)
        try {
            shakeThread?.quitSafely()
        } catch (_: Exception) {}
        shakeThread = null
        shakeHandler = null
        isRunning = false
        val enabled = SecureTokenStore.isGuardEnabled(applicationContext)
        val hasToken = SecureTokenStore.getToken(applicationContext).isNotBlank()
        val hasRefresh = SecureTokenStore.getRefreshToken(applicationContext).isNotBlank()
        // Only schedule restart if the service was actually running (avoids retry loop when FGS start is blocked)
        if (lastStartSucceeded && enabled && (hasToken || hasRefresh)) {
            scheduleRestartAlarm(applicationContext)
        }
        super.onDestroy()
    }

    private fun startShakeListener() {
        val sm = sensorManager ?: return
        // Always retry primary hardware accelerometer when re-arming (e.g. after screen unlock)
        val freshAccel = sm.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
            ?: sm.getDefaultSensor(Sensor.TYPE_ACCELEROMETER, true)
        if (freshAccel != null) {
            shakeSensor = freshAccel
            isLinearAccelSensor = false
        }
        var sensor = shakeSensor
        if (sensor == null) {
            shakeListenerArmed = false
            Log.w(TAG, "No accelerometer sensor available on this device; shake trigger inactive")
            return
        }
        mainHandler.removeCallbacks(sensorHealthCheck)
        sm.unregisterListener(this)
        sensorEventCount = 0
        sensorFallbackAttempted = false
        sensorLinearFallbackAttempted = false
        if (shakeThread == null || shakeThread?.isAlive != true) {
            shakeThread = HandlerThread("SaforaShakeThread").apply { start() }
            shakeHandler = Handler(shakeThread!!.looper)
        }
        // SENSOR_DELAY_GAME (~50Hz) with maxReportLatencyUs=0 disables OEM sensor batching
        // and runs on a dedicated HandlerThread so restarts without an Activity still deliver events.
        var registered = try {
            sm.registerListener(this, sensor, SensorManager.SENSOR_DELAY_GAME, 0, shakeHandler)
        } catch (e: Exception) {
            Log.w(TAG, "Failed registering shake sensor with handler: ${e.message}")
            false
        }
        if (!registered && !isLinearAccelSensor) {
            val fallback = sm.getDefaultSensor(Sensor.TYPE_LINEAR_ACCELERATION)
            if (fallback != null) {
                sensor = fallback
                shakeSensor = fallback
                isLinearAccelSensor = true
                registered = try {
                    sm.registerListener(this, fallback, SensorManager.SENSOR_DELAY_GAME, 0, shakeHandler)
                } catch (_: Exception) {
                    false
                }
            }
        }
        shakeListenerArmed = registered
        if (registered) {
            Log.i(TAG, "Shake listener armed (type=${sensor.type}, threshold=${SHAKE_THRESHOLD_G}g, unbatched)")
            mainHandler.postDelayed(sensorHealthCheck, 2000L)
        } else {
            Log.w(TAG, "OS rejected shake sensor registration after restart")
        }
        if (isRunning) {
            try {
                updateNotification()
            } catch (_: Exception) {}
        }
    }

    private fun stopShakeListener() {
        mainHandler.removeCallbacks(sensorHealthCheck)
        sensorManager?.unregisterListener(this)
        shakeListenerArmed = false
        sensorEventCount = 0
        sensorFallbackAttempted = false
        sensorLinearFallbackAttempted = false
        shakeTimestamps.clear()
        gravityInitialized = false
        lastEventTimestampNs = 0L
        gravity[0] = 0f
        gravity[1] = 0f
        gravity[2] = 0f
    }

    private fun tickHaptic(ms: Long) {
        try {
            val vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val vm = getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
                vm?.defaultVibrator
            } else {
                @Suppress("DEPRECATION")
                getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
            } ?: return
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                vibrator.vibrate(VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE))
            } else {
                @Suppress("DEPRECATION")
                vibrator.vibrate(ms)
            }
        } catch (_: Exception) {}
    }

    override fun onSensorChanged(event: SensorEvent?) {
        if (!isShakeEnabled || event == null || event.values.size < 3) return
        if (sensorEventCount == 0) {
            sensorEventCount = 1
            mainHandler.removeCallbacks(sensorHealthCheck)
            shakeListenerArmed = true
            if (isRunning) {
                mainHandler.post {
                    if (isRunning && isShakeEnabled) {
                        try { updateNotification() } catch (_: Exception) {}
                    }
                }
            }
        }
        val x = event.values[0]
        val y = event.values[1]
        val z = event.values[2]

        val peakG: Float
        if (isLinearAccelSensor) {
            peakG = sqrt(x * x + y * y + z * z) / SensorManager.GRAVITY_EARTH
        } else {
            val magG = sqrt(x * x + y * y + z * z) / SensorManager.GRAVITY_EARTH
            val deltaFrom1G = kotlin.math.abs(magG - 1.0f)
            if (!gravityInitialized) {
                gravity[0] = x
                gravity[1] = y
                gravity[2] = z
                lastEventTimestampNs = event.timestamp
                gravityInitialized = true
                if (deltaFrom1G < SHAKE_THRESHOLD_G) return
                peakG = deltaFrom1G
            } else {
                // dt-normalized low-pass filter isolates gravity consistently across sensor sampling rates
                val dtSec = ((event.timestamp - lastEventTimestampNs) / 1_000_000_000f).coerceIn(0.005f, 0.2f)
                lastEventTimestampNs = event.timestamp
                val alpha = GRAVITY_FILTER_TAU_SEC / (GRAVITY_FILTER_TAU_SEC + dtSec)

                gravity[0] = alpha * gravity[0] + (1f - alpha) * x
                gravity[1] = alpha * gravity[1] + (1f - alpha) * y
                gravity[2] = alpha * gravity[2] + (1f - alpha) * z

                val lx = x - gravity[0]
                val ly = y - gravity[1]
                val lz = z - gravity[2]
                val netG = sqrt(lx * lx + ly * ly + lz * lz) / SensorManager.GRAVITY_EARTH
                // Combine filtered linear acceleration with raw magnitude delta so OEM-throttled
                // 5–10Hz sampling after app close never absorbs brisk shakes into gravity[].
                peakG = maxOf(netG, deltaFrom1G)
            }
        }
        if (peakG < SHAKE_THRESHOLD_G) return

        val now = SystemClock.elapsedRealtime()
        if (now - lastShakeTriggerMs < SHAKE_COOLDOWN_MS) return

        shakeTimestamps.removeAll { now - it > SHAKE_WINDOW_MS }
        if (shakeTimestamps.isEmpty() || now - shakeTimestamps.last() > SHAKE_MIN_PEAK_GAP_MS) {
            shakeTimestamps.add(now)
            Log.d(TAG, "Shake spike #${shakeTimestamps.size} (peakG=${"%.2f".format(peakG)})")
            if (shakeTimestamps.size == SHAKE_COUNT_REQUIRED - 1) {
                // Subtle confirmation tick so user feels the shake pattern registering
                tickHaptic(25L)
            }
        }
        if (shakeTimestamps.size >= SHAKE_COUNT_REQUIRED) {
            shakeTimestamps.clear()
            lastShakeTriggerMs = now
            tickHaptic(80L)
            Log.i(TAG, "Shake panic detected — dispatching NativeSosSender")
            NativeSosSender.triggerFromBackground(applicationContext, "shake")
        }
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}

    private fun createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(NotificationManager::class.java) ?: return
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Safora Guard Mode",
                NotificationManager.IMPORTANCE_DEFAULT,
            ).apply {
                description = "Persistent lock-screen SOS shortcut while Guard Mode is enabled"
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                setSound(null, null)
                enableVibration(false)
            }
            nm.createNotificationChannel(channel)
        }
    }

    private fun updateNotification() {
        val nm = getSystemService(NotificationManager::class.java) ?: return
        nm.notify(NOTIFICATION_ID, buildNotification())
    }

    private fun buildNotification(): Notification {
        val pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT or
            (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0)

        val openAppIntent = PendingIntent.getActivity(
            this,
            100,
            Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
            },
            pendingFlags,
        )

        val sosIntent = PendingIntent.getBroadcast(
            this,
            101,
            Intent(this, GuardRestartReceiver::class.java).apply {
                action = GuardRestartReceiver.ACTION_GUARD_SOS
            },
            pendingFlags,
        )

        val stopIntent = PendingIntent.getBroadcast(
            this,
            102,
            Intent(this, GuardRestartReceiver::class.java).apply {
                action = GuardRestartReceiver.ACTION_STOP_GUARD
            },
            pendingFlags,
        )

        val statusText = when {
            isShakeEnabled && shakeListenerArmed && sensorEventCount > 0 ->
                "Tap SOS anytime · Shake trigger ON"
            isShakeEnabled && shakeListenerArmed ->
                "Tap SOS anytime · Shake arming..."
            isShakeEnabled ->
                "Tap SOS anytime · Shake paused by OS — allow Unrestricted battery"
            else ->
                "Tap SOS anytime to alert guardians"
        }

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle("Safora Guard Mode Active")
            .setContentText(statusText)
            .setContentIntent(openAppIntent)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .addAction(0, "SOS", sosIntent)
            .addAction(0, "Stop", stopIntent)
            .build()
    }
}
