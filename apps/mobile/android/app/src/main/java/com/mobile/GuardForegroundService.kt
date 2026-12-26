package com.mobile

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Build
import android.os.IBinder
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
        private const val NOTIFICATION_ID = 9002

        const val ACTION_START = "com.mobile.action.GUARD_START"
        const val ACTION_STOP = "com.mobile.action.GUARD_STOP"
        const val ACTION_SOS = "com.mobile.action.GUARD_SOS"
        const val ACTION_SET_SHAKE = "com.mobile.action.GUARD_SET_SHAKE"
        const val EXTRA_SHAKE_ENABLED = "shake_enabled"

        // Net linear acceleration threshold (excludes gravity ~1g; equivalent to ~3.6g total)
        private const val SHAKE_LINEAR_THRESHOLD_G = 2.6f
        private const val SHAKE_WINDOW_MS = 1200L
        private const val SHAKE_COUNT_REQUIRED = 3

        @Volatile
        var isRunning: Boolean = false
            private set

        @Volatile
        var isShakeEnabled: Boolean = false
            private set
    }

    private var sensorManager: SensorManager? = null
    private var shakeSensor: Sensor? = null
    private var usesLinearAcceleration = false
    private val shakeTimestamps = ArrayList<Long>()

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        createChannel()
        sensorManager = getSystemService(Context.SENSOR_SERVICE) as? SensorManager
        val linear = sensorManager?.getDefaultSensor(Sensor.TYPE_LINEAR_ACCELERATION)
        if (linear != null) {
            shakeSensor = linear
            usesLinearAcceleration = true
        } else {
            shakeSensor = sensorManager?.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
            usesLinearAcceleration = false
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // Guard against null-intent START_STICKY restart after logout or user stop
        if (intent == null) {
            val enabled = SecureTokenStore.isGuardEnabled(applicationContext)
            val hasToken = SecureTokenStore.getToken(applicationContext).isNotBlank()
            if (!enabled || !hasToken) {
                isRunning = false
                stopSelf()
                return START_NOT_STICKY
            }
            isShakeEnabled = SecureTokenStore.isShakeEnabled(applicationContext)
            return if (startGuardForeground()) {
                if (isShakeEnabled) startShakeListener() else stopShakeListener()
                START_STICKY
            } else {
                stopSelf()
                START_NOT_STICKY
            }
        }

        when (intent.action) {
            ACTION_STOP -> {
                SecureTokenStore.setGuardEnabled(applicationContext, false)
                stopShakeListener()
                isRunning = false
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_SOS -> {
                Log.i(TAG, "Guard notification SOS tapped")
                NativeSosSender.triggerFromBackground(applicationContext, "guard_notification")
                return if (isRunning) START_STICKY else START_NOT_STICKY
            }
            ACTION_SET_SHAKE -> {
                val enabled = intent.getBooleanExtra(EXTRA_SHAKE_ENABLED, false)
                isShakeEnabled = enabled
                SecureTokenStore.setShakeEnabled(applicationContext, enabled)
                if (enabled && isRunning) startShakeListener() else stopShakeListener()
                if (isRunning) updateNotification()
                return if (isRunning) START_STICKY else START_NOT_STICKY
            }
            else -> {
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
                    SecureTokenStore.setGuardEnabled(applicationContext, false)
                    stopSelf()
                    START_NOT_STICKY
                }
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
            true
        } catch (e: Exception) {
            Log.w(TAG, "Unable to start Guard foreground notification: ${e.message}")
            isRunning = false
            false
        }
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        // Keep Guard Mode alive if user enabled it explicitly and remains signed in
        if (!SecureTokenStore.isGuardEnabled(applicationContext) ||
            SecureTokenStore.getToken(applicationContext).isBlank()
        ) {
            stopShakeListener()
            isRunning = false
            stopSelf()
        }
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        stopShakeListener()
        isRunning = false
        super.onDestroy()
    }

    private fun startShakeListener() {
        val sm = sensorManager ?: return
        val sensor = shakeSensor ?: return
        sm.unregisterListener(this)
        sm.registerListener(this, sensor, SensorManager.SENSOR_DELAY_UI)
    }

    private fun stopShakeListener() {
        sensorManager?.unregisterListener(this)
        shakeTimestamps.clear()
    }

    override fun onSensorChanged(event: SensorEvent?) {
        if (!isShakeEnabled || event == null) return
        val gX = event.values[0] / SensorManager.GRAVITY_EARTH
        val gY = event.values[1] / SensorManager.GRAVITY_EARTH
        val gZ = event.values[2] / SensorManager.GRAVITY_EARTH
        val totalG = sqrt(gX * gX + gY * gY + gZ * gZ)
        val netG = if (usesLinearAcceleration) totalG else kotlin.math.abs(totalG - 1f)
        if (netG < SHAKE_LINEAR_THRESHOLD_G) return

        val now = System.currentTimeMillis()
        shakeTimestamps.removeAll { now - it > SHAKE_WINDOW_MS }
        if (shakeTimestamps.isEmpty() || now - shakeTimestamps.last() > 180L) {
            shakeTimestamps.add(now)
        }
        if (shakeTimestamps.size >= SHAKE_COUNT_REQUIRED) {
            shakeTimestamps.clear()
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
                NotificationManager.IMPORTANCE_LOW,
            ).apply {
                description = "Persistent lock-screen SOS shortcut while Guard Mode is enabled"
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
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

        val sosIntent = PendingIntent.getService(
            this,
            101,
            Intent(this, GuardForegroundService::class.java).apply {
                action = ACTION_SOS
            },
            pendingFlags,
        )

        val stopIntent = PendingIntent.getService(
            this,
            102,
            Intent(this, GuardForegroundService::class.java).apply {
                action = ACTION_STOP
            },
            pendingFlags,
        )

        val statusText = if (isShakeEnabled) {
            "Tap SOS anytime · Shake trigger ON (screen on)"
        } else {
            "Tap SOS anytime to alert guardians"
        }

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle("Safora Guard Mode Active")
            .setContentText(statusText)
            .setContentIntent(openAppIntent)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .addAction(0, "SOS", sosIntent)
            .addAction(0, "Stop", stopIntent)
            .build()
    }
}
