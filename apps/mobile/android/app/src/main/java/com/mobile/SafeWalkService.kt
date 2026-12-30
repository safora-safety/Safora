package com.mobile

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.gms.location.FusedLocationProviderClient
import com.google.android.gms.location.LocationCallback
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationResult
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.MediaMuxer
import android.content.pm.ServiceInfo
import android.content.pm.PackageManager
import androidx.core.content.ContextCompat

import android.util.Base64
import com.facebook.react.bridge.Arguments
import java.io.ByteArrayOutputStream
import java.io.FileOutputStream
import java.io.RandomAccessFile
import android.net.Uri
import android.os.BatteryManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.util.Log
import androidx.core.app.NotificationCompat
import okhttp3.Call
import okhttp3.Callback
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.asRequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.lang.ref.WeakReference
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.TimeUnit
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors
import java.util.concurrent.ExecutorService
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.atomic.AtomicLong
import android.database.sqlite.SQLiteDatabase

class SafeWalkService : Service(), LocationListener {

    companion object {
        const val TAG = "SafeWalkService"
        const val CHANNEL_ID = "safewalk_corridor"
        const val EMERGENCY_CHANNEL_ID = "emergency_sos"
        const val NOTIFICATION_ID = 9001

        private const val PREFS_NAME = "safora_safewalk_prefs"
        private const val KEY_ACTIVE = "active"
        private const val KEY_JOURNEY_ID = "journey_id"
        private const val KEY_DEST_LAT = "dest_lat_bits"
        private const val KEY_DEST_LNG = "dest_lng_bits"
        private const val KEY_DEST_NAME = "dest_name"
        private const val KEY_TOTAL_DISTANCE = "total_distance_bits"
        private const val KEY_MODE = "mode"
        private const val KEY_AUTH_TOKEN = "auth_token"

        // Adaptive location sampling (Step 5: faster when moving/SOS, heartbeat-safe when still)
        private const val ACTIVE_INTERVAL_MS = 4000L
        private const val ACTIVE_MIN_DIST_M = 3f
        // 20s heartbeat (0m min displacement) is 9x faster than backend's 3m lost-contact timeout
        private const val STATIONARY_INTERVAL_MS = 20_000L
        private const val STATIONARY_MIN_DIST_M = 0f
        private const val STATIONARY_RADIUS_M = 8f
        private const val STATIONARY_SPEED_MPS = 0.8f
        private const val STATIONARY_ENTER_MS = 60_000L

        internal fun clearLegacyPlaintextToken(context: Context) {
            try {
                context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                    .edit()
                    .remove(KEY_AUTH_TOKEN)
                    .commit()
            } catch (_: Exception) {}
        }

        internal fun persistAuthToken(context: Context, token: String) {
            clearLegacyPlaintextToken(context)
            SecureTokenStore.saveTokenOnly(context, token)
        }

        internal fun readPersistedAuthToken(context: Context): String {
            return SecureTokenStore.getToken(context)
        }

        private const val MAX_AUDIO_FILE_AGE_MS = 24L * 60L * 60L * 1000L
        private const val MAX_AUDIO_FILES = 10
        private const val MAX_PENDING_AUDIO_CHUNKS = 60
        private val VALID_ALERT_ID_REGEX = Regex("[^a-zA-Z0-9_-]")
        private val OPUS_SUPPORTED_SAMPLE_RATES = listOf(8000, 12000, 16000, 24000, 48000)

        const val ACTION_START = "com.mobile.action.START_SAFE_WALK"
        const val ACTION_STOP = "com.mobile.action.STOP_SAFE_WALK"
        const val ACTION_RECORD_AUDIO = "com.mobile.action.RECORD_AUDIO"
        const val ACTION_STOP_AUDIO = "com.mobile.action.STOP_AUDIO"
        const val ACTION_TRIGGER_SOS = "com.mobile.action.TRIGGER_SOS"
        const val ACTION_UPDATE_ALERT_ID = "com.mobile.action.UPDATE_ALERT_ID"
        const val ACTION_UPDATE_PROGRESS = "com.mobile.action.UPDATE_PROGRESS"

        const val EXTRA_JOURNEY_ID = "journey_id"
        const val EXTRA_DEST_LAT = "dest_lat"
        const val EXTRA_DEST_LNG = "dest_lng"
        const val EXTRA_DEST_NAME = "dest_name"
        const val EXTRA_TOTAL_DISTANCE = "total_distance"
        const val EXTRA_MODE = "mode"
        const val EXTRA_AUTH_TOKEN = "auth_token"
        const val EXTRA_ALERT_ID = "alert_id"
        const val EXTRA_FALLBACK_PROMPT_ON_FAIL = "fallback_prompt_on_fail"
        const val EXTRA_INITIATED_BY_JS = "initiated_by_js"
        const val EXTRA_REMAINING_DISTANCE = "remaining_distance"
        const val EXTRA_REMAINING_SECONDS = "remaining_seconds"

        @Volatile
        var isServiceRunning = false
            private set

        @Volatile
        var isServiceAlive = false
            private set

        @Volatile
        var isAudioRunning = false
            private set

        @Volatile
        var activeInstance: WeakReference<SafeWalkService>? = null
            private set

        @Volatile
        var latestAuthToken: String = ""
            internal set
    }

    @Volatile
    private var journeyId: String = ""
    @Volatile
    private var destLat: Double = 0.0
    @Volatile
    private var destLng: Double = 0.0
    @Volatile
    private var destName: String = "Destination"
    @Volatile
    private var totalDistanceMeters: Double = 0.0
    @Volatile
    private var journeyMode: String = "walk"
    @Volatile
    private var authToken: String = ""

    @Volatile
    private var lastLat: Double = 0.0
    @Volatile
    private var lastLng: Double = 0.0
    @Volatile
    private var lastGpsFixTimestamp: Long = 0L
    @Volatile
    private var lastLocationAccuracy: Float = Float.MAX_VALUE
    @Volatile
    private var lastRoadRouteDistanceMeters: Double = -1.0
    @Volatile
    private var lastRoadRouteEtaSecs: Double = -1.0
    @Volatile
    private var lastRoadRouteTimestamp: Long = 0L

    // Adaptive location sampling state (Step 5: faster when moving/SOS, heartbeat-safe when still)
    @Volatile
    private var isStationarySampling: Boolean = false
    private var stationaryAnchorLat: Double = 0.0
    private var stationaryAnchorLng: Double = 0.0
    private var stationarySinceMs: Long = 0L

    private val mainHandler = Handler(Looper.getMainLooper())
    private var wakeLock: PowerManager.WakeLock? = null
    private var locationManager: LocationManager? = null
    private var fusedLocationClient: FusedLocationProviderClient? = null
    private var fusedLocationCallback: LocationCallback? = null
    @Volatile
    private var usingFusedLocation = false
    private var notificationManager: NotificationManager? = null

    @Volatile
    private var isRecordingAudio = false
        set(value) {
            field = value
            isAudioRunning = value
        }
    @Volatile
    private var isAudioUploadInProgress = false
    @Volatile
    private var currentRecordingAlertId: String = ""
    private var audioRecordThread: Thread? = null
    @Volatile
    private var audioRecord: AudioRecord? = null
    @Volatile
    private var currentAudioFile: File? = null
    private val activeAudioWakeLocks = CopyOnWriteArrayList<PowerManager.WakeLock>()
    private val activeUploadWakeLocks = CopyOnWriteArrayList<PowerManager.WakeLock>()
    private val recordingGeneration = AtomicLong(0L)
    private val pendingChunksLock = Any()
    private val pendingNativeChunks = ArrayList<PendingAudioChunk>()
    private val audioEncoderExecutor: ExecutorService = Executors.newSingleThreadExecutor()
    private val audioUploadExecutor: ExecutorService = Executors.newSingleThreadExecutor()
    private val retryExecutor: ScheduledExecutorService = Executors.newSingleThreadScheduledExecutor()

    data class PendingAudioChunk(
        val seq: Int,
        val totalExpected: Int,
        val durationSec: Double,
        val sampleRate: Int,
        val mimeType: String,
        val base64Data: String,
        val isLast: Boolean
    )

    private val httpClient by lazy {
        OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(20, TimeUnit.SECONDS)
            .writeTimeout(20, TimeUnit.SECONDS)
            .retryOnConnectionFailure(true)
            .build()
    }

    private val masterUploadClient by lazy {
        httpClient.newBuilder()
            .connectTimeout(20, TimeUnit.SECONDS)
            .readTimeout(45, TimeUnit.SECONDS)
            .writeTimeout(60, TimeUnit.SECONDS)
            .build()
    }

    override fun onCreate() {
        super.onCreate()
        isServiceAlive = true
        activeInstance = WeakReference(this)
        if (authToken.isEmpty() && latestAuthToken.isNotEmpty()) {
            authToken = latestAuthToken
        }
        notificationManager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        createNotificationChannel()
    }

    private fun apiBaseUrl(): String {
        val trimmed = SecureTokenStore.getApiBaseUrl(this).trimEnd('/')
        return if (trimmed.endsWith("/api")) trimmed else "$trimmed/api"
    }

    fun setAuthToken(newToken: String) {
        authToken = newToken
        latestAuthToken = newToken
        persistAuthToken(this, newToken)
    }

    private fun clearAuthTokenIfMatches(failedToken: String) {
        if (failedToken.isNotEmpty() && (authToken == failedToken || latestAuthToken == failedToken)) {
            if (authToken == failedToken) authToken = ""
            if (latestAuthToken == failedToken) latestAuthToken = ""
            clearLegacyPlaintextToken(this)
            SecureTokenStore.clearTokenIfMatches(this, failedToken)
        }
    }

    fun updateEmergencyAlertId(rawAlertId: String, token: String?) {
        if (!token.isNullOrEmpty()) {
            setAuthToken(token)
        }
        val safeAlertId = sanitizeAlertId(rawAlertId)
        if (isValidRealAlertId(safeAlertId)) {
            currentRecordingAlertId = safeAlertId
            Log.i(TAG, "Native alert ID updated to: $safeAlertId")
            flushPendingNativeAudioChunks(safeAlertId)
        }
    }

    private fun persistSafeWalkState() {
        try {
            getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
                .putBoolean(KEY_ACTIVE, true)
                .putString(KEY_JOURNEY_ID, journeyId)
                .putLong(KEY_DEST_LAT, java.lang.Double.doubleToRawLongBits(destLat))
                .putLong(KEY_DEST_LNG, java.lang.Double.doubleToRawLongBits(destLng))
                .putString(KEY_DEST_NAME, destName)
                .putLong(KEY_TOTAL_DISTANCE, java.lang.Double.doubleToRawLongBits(totalDistanceMeters))
                .putString(KEY_MODE, journeyMode)
                .apply()
        } catch (e: Exception) {
            Log.w(TAG, "Failed to persist SafeWalk state: ${e.message}")
        }
    }

    private fun clearSafeWalkState() {
        try {
            getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .clear()
                .commit()
        } catch (e: Exception) {
            Log.w(TAG, "Failed to clear SafeWalk state: ${e.message}")
        }
    }

    private fun restoreSafeWalkState(): Boolean {
        return try {
            val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            if (!prefs.getBoolean(KEY_ACTIVE, false)) return false
            val savedJourneyId = prefs.getString(KEY_JOURNEY_ID, "") ?: ""
            if (savedJourneyId.isEmpty()) return false
            journeyId = savedJourneyId
            destLat = java.lang.Double.longBitsToDouble(prefs.getLong(KEY_DEST_LAT, 0L))
            destLng = java.lang.Double.longBitsToDouble(prefs.getLong(KEY_DEST_LNG, 0L))
            destName = prefs.getString(KEY_DEST_NAME, "Destination") ?: "Destination"
            totalDistanceMeters = java.lang.Double.longBitsToDouble(prefs.getLong(KEY_TOTAL_DISTANCE, 0L))
            journeyMode = prefs.getString(KEY_MODE, "walk") ?: "walk"
            if (authToken.isEmpty()) {
                getStoredAuthToken()
            }
            true
        } catch (e: Exception) {
            Log.w(TAG, "Failed to restore SafeWalk state: ${e.message}")
            false
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent == null || intent.action == null) {
            if (restoreSafeWalkState()) {
                Log.i(TAG, "Restored active SafeWalk ($journeyId) after process restart")
                startSafeWalkForeground()
                return START_STICKY
            }
            Log.i(TAG, "Null intent restart with no active SafeWalk state; stopping cleanly")
            stopSelf()
            return START_NOT_STICKY
        }

        when (intent.action) {
            ACTION_START -> {
                journeyId = intent.getStringExtra(EXTRA_JOURNEY_ID) ?: ""
                destLat = intent.getDoubleExtra(EXTRA_DEST_LAT, 0.0)
                destLng = intent.getDoubleExtra(EXTRA_DEST_LNG, 0.0)
                destName = intent.getStringExtra(EXTRA_DEST_NAME) ?: "Destination"
                totalDistanceMeters = intent.getDoubleExtra(EXTRA_TOTAL_DISTANCE, 0.0)
                journeyMode = (intent.getStringExtra(EXTRA_MODE) ?: "walk").lowercase(Locale.ROOT)
                lastRoadRouteDistanceMeters = -1.0
                lastRoadRouteEtaSecs = -1.0
                lastRoadRouteTimestamp = 0L
                lastLocationAccuracy = Float.MAX_VALUE
                lastGpsFixTimestamp = 0L
                val token = intent.getStringExtra(EXTRA_AUTH_TOKEN)
                if (!token.isNullOrEmpty()) {
                    setAuthToken(token)
                }
                persistSafeWalkState()
                startSafeWalkForeground()
            }
            ACTION_STOP -> {
                clearSafeWalkState()
                stopSafeWalk()
                return if (isRecordingAudio) START_STICKY else START_NOT_STICKY
            }
            ACTION_RECORD_AUDIO -> {
                val rawAlertId = intent.getStringExtra(EXTRA_ALERT_ID) ?: "emergency"
                val token = intent.getStringExtra(EXTRA_AUTH_TOKEN)
                val fallbackPromptOnFail = intent.getBooleanExtra(EXTRA_FALLBACK_PROMPT_ON_FAIL, false)
                val initiatedByJs = intent.getBooleanExtra(EXTRA_INITIATED_BY_JS, false)
                if (!token.isNullOrEmpty()) {
                    setAuthToken(token)
                } else if (authToken.isEmpty()) {
                    getStoredAuthToken()
                }
                val safeAlertId = sanitizeAlertId(rawAlertId)
                val hasMicPerm = ContextCompat.checkSelfPermission(
                    this,
                    android.Manifest.permission.RECORD_AUDIO
                ) == PackageManager.PERMISSION_GRANTED
                if (!hasMicPerm) {
                    Log.w(TAG, "RECORD_AUDIO permission missing; skipping audio notification for alert=$safeAlertId")
                    if (fallbackPromptOnFail && isValidRealAlertId(safeAlertId)) {
                        NativeSosSender.showTapToRecordAudioNotification(applicationContext, safeAlertId)
                    }
                    checkStopService()
                    return if (isServiceRunning || isRecordingAudio) START_STICKY else START_NOT_STICKY
                }
                if (isValidRealAlertId(safeAlertId)) {
                    currentRecordingAlertId = safeAlertId
                } else if (!isRecordingAudio) {
                    currentRecordingAlertId = ""
                    synchronized(pendingChunksLock) { pendingNativeChunks.clear() }
                }
                if (ensureAudioForegroundNotification()) {
                    val startedPath = startLockScreenAudio(safeAlertId, initiatedByJs)
                    if (startedPath != null) {
                        NativeSosSender.cancelTapToRecordAudioNotification(applicationContext)
                    } else {
                        if (fallbackPromptOnFail && !isRecordingAudio && isValidRealAlertId(safeAlertId)) {
                            NativeSosSender.showTapToRecordAudioNotification(applicationContext, safeAlertId)
                        }
                        if (isServiceRunning && !isRecordingAudio) {
                            restoreSafeWalkNotification()
                        }
                    }
                    if (startedPath == null && !isServiceRunning && !isRecordingAudio) {
                        checkStopService()
                        return START_NOT_STICKY
                    }
                } else {
                    Log.w(TAG, "Microphone foreground service unavailable; aborting native AudioRecord for alert=$safeAlertId")
                    if (fallbackPromptOnFail && isValidRealAlertId(safeAlertId)) {
                        NativeSosSender.showTapToRecordAudioNotification(applicationContext, safeAlertId)
                    }
                    if (isServiceRunning && !isRecordingAudio) {
                        restoreSafeWalkNotification()
                    }
                    val failMap = Arguments.createMap().apply {
                        putString("alertId", safeAlertId)
                        putString("error", "NATIVE_MIC_FGS_FAILED")
                    }
                    SafeWalkServiceModule.emitEvent("onSosAudioFailed", failMap)
                    checkStopService()
                    return if (isServiceRunning || isRecordingAudio) START_STICKY else START_NOT_STICKY
                }
            }
            ACTION_UPDATE_ALERT_ID -> {
                val rawAlertId = intent.getStringExtra(EXTRA_ALERT_ID) ?: ""
                val token = intent.getStringExtra(EXTRA_AUTH_TOKEN)
                updateEmergencyAlertId(rawAlertId, token)
            }
            ACTION_STOP_AUDIO -> {
                stopAudioRecording()
                if (isServiceRunning && !isRecordingAudio) {
                    restoreSafeWalkNotification()
                }
                return if (isServiceRunning || isAudioUploadInProgress) START_STICKY else START_NOT_STICKY
            }
            ACTION_TRIGGER_SOS -> {
                triggerEmergencySosNatively()
            }
            ACTION_UPDATE_PROGRESS -> {
                if (isServiceRunning) {
                    val remDist = intent.getDoubleExtra(EXTRA_REMAINING_DISTANCE, -1.0)
                    val remSecs = intent.getDoubleExtra(EXTRA_REMAINING_SECONDS, -1.0)
                    if (remDist >= 0.0) {
                        updateRouteProgressNatively(remDist, remSecs)
                    }
                }
            }
        }

        return if (isServiceRunning || isRecordingAudio) START_STICKY else START_NOT_STICKY
    }

    private fun createLaunchPendingIntent(): PendingIntent? {
        val launchIntent = packageManager.getLaunchIntentForPackage(packageName) ?: return null
        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        } else {
            PendingIntent.FLAG_UPDATE_CURRENT
        }
        return PendingIntent.getActivity(this, 0, launchIntent, flags)
    }

    private fun ensureAudioForegroundNotification(): Boolean {
        createNotificationChannel()
        try {
            val builder = NotificationCompat.Builder(this, EMERGENCY_CHANNEL_ID)
                .setContentTitle("🚨 SAFORA · Emergency SOS Recording")
                .setContentText("Capturing & streaming live ambient audio evidence...")
                .setSmallIcon(R.drawable.ic_notification)
                .setOngoing(true)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            createLaunchPendingIntent()?.let { builder.setContentIntent(it) }
            val notification = builder.build()

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                try {
                    val fgsType = if (isServiceRunning) {
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
                    } else {
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
                    }
                    startForeground(NOTIFICATION_ID, notification, fgsType)
                    return true
                } catch (e: Exception) {
                    Log.w(TAG, "Typed mic startForeground failed: ${e.message}")
                    val hasMicPerm = ContextCompat.checkSelfPermission(
                        this,
                        android.Manifest.permission.RECORD_AUDIO
                    ) == PackageManager.PERMISSION_GRANTED
                    if (isServiceRunning && hasMicPerm) {
                        try {
                            Log.w(TAG, "Retrying MICROPHONE-only startForeground after combined LOCATION|MICROPHONE failure")
                            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
                            return true
                        } catch (micOnlyEx: Exception) {
                            Log.w(TAG, "MICROPHONE-only fallback startForeground failed: ${micOnlyEx.message}")
                        }
                    }
                    if (isServiceRunning) {
                        // Keep the existing SafeWalk notification intact instead of leaving a false "Recording" notice
                        return false
                    }
                    // Satisfy Android 12 startForeground contract safely before stopping when allowed.
                    // Note: shortService is omitted from AndroidManifest to avoid 3-minute OS timeouts;
                    // NativeSosSender already avoids launching this FGS from non-exempt background states.
                    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                        try {
                            val fallbackNotif = NotificationCompat.Builder(this, EMERGENCY_CHANNEL_ID)
                                .setContentTitle("SOS Sent")
                                .setContentText("Tap notification to start ambient audio recording.")
                                .setSmallIcon(R.drawable.ic_notification)
                                .setPriority(NotificationCompat.PRIORITY_HIGH)
                                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                                .build()
                            startForeground(NOTIFICATION_ID, fallbackNotif)
                            stopForeground(STOP_FOREGROUND_REMOVE)
                        } catch (fallbackEx: Exception) {
                            Log.w(TAG, "Fallback startForeground failed: ${fallbackEx.message}")
                        }
                    }
                    stopSelf()
                    return false
                }
            } else {
                startForeground(NOTIFICATION_ID, notification)
                return true
            }
        } catch (e: Exception) {
            Log.e(TAG, "ensureAudioForegroundNotification failed: ${e.message}; stopping service gracefully")
            stopSelf()
            return false
        }
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val walkChannel = NotificationChannel(
                CHANNEL_ID,
                "Safe Walk Virtual Escort",
                NotificationManager.IMPORTANCE_DEFAULT
            ).apply {
                description = "Live road corridor and distance tracking notification"
                setShowBadge(false)
                setSound(null, null)
                enableVibration(false)
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            }
            notificationManager?.createNotificationChannel(walkChannel)

            val sosChannel = NotificationChannel(
                EMERGENCY_CHANNEL_ID,
                "Emergency SOS Alerts",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "High-priority distress alerts, panic signals, and safety drills"
                enableLights(true)
                enableVibration(true)
                vibrationPattern = longArrayOf(0, 500, 200, 500, 200, 500)
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            }
            notificationManager?.createNotificationChannel(sosChannel)
        }
    }

    private fun startSafeWalkForeground() {
        isServiceRunning = true

        // 1. Acquire partial wake lock safely without leaking an existing lock
        try {
            wakeLock?.let { if (it.isHeld) it.release() }
        } catch (_: Exception) {}
        val powerManager = getSystemService(Context.POWER_SERVICE) as PowerManager
        wakeLock = powerManager.newWakeLock(
            PowerManager.PARTIAL_WAKE_LOCK,
            "SafeWalkService::CorridorWakeLock"
        ).apply {
            setReferenceCounted(false)
            acquire(4 * 60 * 60 * 1000L) // 4 hour max safety timeout
        }

        // 2. Start initial Google Maps-style foreground notification
        val notification = buildNotification(
            "Connecting live GPS...",
            "Safe Escort Active",
            0
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            try {
                val fgsType = if (isRecordingAudio && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
                } else {
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
                }
                startForeground(NOTIFICATION_ID, notification, fgsType)
            } catch (e: Exception) {
                var started = false
                if (isRecordingAudio) {
                    try {
                        Log.w(TAG, "LOCATION|MICROPHONE startForeground failed during active audio, falling back to LOCATION-only: ${e.message}")
                        startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION)
                        started = true
                    } catch (locFallbackEx: Exception) {
                        Log.w(TAG, "LOCATION-only fallback startForeground also failed: ${locFallbackEx.message}")
                    }
                }
                if (!started) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                        // Android 14+ forbids untyped startForeground when multiple FGS types are in manifest
                        Log.e(TAG, "Location typed startForeground failed on API 34+: ${e.message}; stopping cleanly")
                        isServiceRunning = false
                        try { wakeLock?.let { if (it.isHeld) it.release() } } catch (_: Exception) {}
                        wakeLock = null
                        stopSelf()
                        return
                    } else {
                        try {
                            Log.w(TAG, "Typed startForeground failed on API < 34, falling back to untyped: ${e.message}")
                            startForeground(NOTIFICATION_ID, notification)
                        } catch (fallbackEx: Exception) {
                            Log.e(TAG, "Fallback startForeground failed: ${fallbackEx.message}; stopping cleanly")
                            isServiceRunning = false
                            try { wakeLock?.let { if (it.isHeld) it.release() } } catch (_: Exception) {}
                            wakeLock = null
                            stopSelf()
                            return
                        }
                    }
                }
            }
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }

        // 3. Start Fused Location Provider (Google Play Services) with automatic LocationManager fallback
        resetAdaptiveSampling()
        startLocationUpdates(
            intervalMs = ACTIVE_INTERVAL_MS,
            minDistanceM = ACTIVE_MIN_DIST_M,
            highAccuracy = true,
        )
    }

    private fun resetAdaptiveSampling() {
        isStationarySampling = false
        stationaryAnchorLat = 0.0
        stationaryAnchorLng = 0.0
        stationarySinceMs = 0L
    }

    private fun evaluateAdaptiveSampling(location: Location, now: Long) {
        if (!isServiceRunning) return
        // Never throttle GPS while SOS/emergency audio recording is active
        if (isRecordingAudio) {
            if (isStationarySampling) {
                isStationarySampling = false
                stationarySinceMs = now
                stationaryAnchorLat = location.latitude
                stationaryAnchorLng = location.longitude
                startLocationUpdates(ACTIVE_INTERVAL_MS, ACTIVE_MIN_DIST_M, highAccuracy = true)
            }
            return
        }

        if (stationaryAnchorLat == 0.0 && stationaryAnchorLng == 0.0) {
            stationaryAnchorLat = location.latitude
            stationaryAnchorLng = location.longitude
            stationarySinceMs = now
            return
        }

        val distResults = FloatArray(1)
        Location.distanceBetween(
            stationaryAnchorLat,
            stationaryAnchorLng,
            location.latitude,
            location.longitude,
            distResults,
        )
        val movedMeters = distResults[0]
        val speedMps = if (location.hasSpeed()) location.speed else 0f
        val isMoving = speedMps >= STATIONARY_SPEED_MPS || movedMeters >= STATIONARY_RADIUS_M

        if (isMoving) {
            stationaryAnchorLat = location.latitude
            stationaryAnchorLng = location.longitude
            stationarySinceMs = now
            if (isStationarySampling) {
                isStationarySampling = false
                Log.i(TAG, "Adaptive sampling -> ACTIVE (moved=${"%.1f".format(movedMeters)}m, speed=${"%.2f".format(speedMps)}m/s)")
                startLocationUpdates(ACTIVE_INTERVAL_MS, ACTIVE_MIN_DIST_M, highAccuracy = true)
            }
        } else if (!isStationarySampling && (now - stationarySinceMs) >= STATIONARY_ENTER_MS) {
            isStationarySampling = true
            Log.i(TAG, "Adaptive sampling -> STATIONARY heartbeat (${STATIONARY_INTERVAL_MS}ms, balanced power)")
            startLocationUpdates(STATIONARY_INTERVAL_MS, STATIONARY_MIN_DIST_M, highAccuracy = false)
        }
    }

    private fun startLocationUpdates(
        intervalMs: Long,
        minDistanceM: Float,
        highAccuracy: Boolean = true,
    ) {
        stopLocationUpdates()

        val playServicesOk = try {
            GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(this) == ConnectionResult.SUCCESS
        } catch (_: Exception) {
            false
        }

        if (playServicesOk) {
            try {
                val client = fusedLocationClient ?: LocationServices.getFusedLocationProviderClient(this).also {
                    fusedLocationClient = it
                }
                try {
                    client.lastLocation.addOnSuccessListener { loc ->
                        if (loc != null && lastLat == 0.0 && lastLng == 0.0) {
                            lastLat = loc.latitude
                            lastLng = loc.longitude
                            Log.i(TAG, "Seeded initial location from Fused lastLocation: $lastLat, $lastLng")
                        }
                    }
                } catch (_: SecurityException) {}

                val priority = if (highAccuracy) {
                    Priority.PRIORITY_HIGH_ACCURACY
                } else {
                    Priority.PRIORITY_BALANCED_POWER_ACCURACY
                }
                val request = LocationRequest.Builder(priority, intervalMs)
                    .setMinUpdateIntervalMillis(intervalMs / 2L)
                    .setMinUpdateDistanceMeters(minDistanceM)
                    .build()

                val callback = object : LocationCallback() {
                    override fun onLocationResult(result: LocationResult) {
                        val loc = result.lastLocation ?: return
                        onLocationChanged(loc)
                    }
                }
                fusedLocationCallback = callback
                client.requestLocationUpdates(request, callback, Looper.getMainLooper())
                usingFusedLocation = true
                Log.i(TAG, "FusedLocationProvider armed (interval=${intervalMs}ms, minDist=${minDistanceM}m, highAcc=$highAccuracy)")
                return
            } catch (e: SecurityException) {
                Log.w(TAG, "Location permission missing for FusedLocationProvider: ${e.message}")
                usingFusedLocation = false
            } catch (e: Exception) {
                Log.w(TAG, "FusedLocationProvider failed (${e.message}); falling back to LocationManager")
                usingFusedLocation = false
            }
        }

        startLegacyLocationManagerUpdates(intervalMs, minDistanceM)
    }

    private fun startLegacyLocationManagerUpdates(intervalMs: Long, minDistanceM: Float) {
        locationManager = getSystemService(Context.LOCATION_SERVICE) as? LocationManager
        val lm = locationManager ?: return

        try {
            val gpsLast = try { lm.getLastKnownLocation(LocationManager.GPS_PROVIDER) } catch (_: Exception) { null }
            val netLast = try { lm.getLastKnownLocation(LocationManager.NETWORK_PROVIDER) } catch (_: Exception) { null }
            val bestLast = when {
                gpsLast != null && netLast != null -> if (gpsLast.time >= netLast.time) gpsLast else netLast
                else -> gpsLast ?: netLast
            }
            if (bestLast != null && lastLat == 0.0 && lastLng == 0.0) {
                lastLat = bestLast.latitude
                lastLng = bestLast.longitude
                Log.i(TAG, "Seeded initial location from legacy lastKnownLocation: $lastLat, $lastLng")
            }
        } catch (e: SecurityException) {
            Log.w(TAG, "Location permission missing when reading last known location: ${e.message}")
        }

        try { lm.removeUpdates(this) } catch (_: Exception) {}

        var registeredAny = false
        try {
            if (lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                lm.requestLocationUpdates(
                    LocationManager.GPS_PROVIDER,
                    intervalMs,
                    minDistanceM,
                    this
                )
                registeredAny = true
            }
        } catch (e: IllegalArgumentException) {
            Log.w(TAG, "GPS_PROVIDER unavailable: ${e.message}")
        } catch (e: SecurityException) {
            Log.w(TAG, "Location permission missing for GPS_PROVIDER: ${e.message}")
        }

        try {
            if (lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                lm.requestLocationUpdates(
                    LocationManager.NETWORK_PROVIDER,
                    intervalMs,
                    minDistanceM,
                    this
                )
                registeredAny = true
            }
        } catch (e: IllegalArgumentException) {
            Log.w(TAG, "NETWORK_PROVIDER unavailable: ${e.message}")
        } catch (e: SecurityException) {
            Log.w(TAG, "Location permission missing for NETWORK_PROVIDER: ${e.message}")
        }

        if (!registeredAny) {
            Log.w(TAG, "No location provider could be registered in SafeWalkService")
        } else {
            Log.i(TAG, "Legacy LocationManager armed (interval=${intervalMs}ms, minDist=${minDistanceM}m)")
        }
    }

    private fun stopLocationUpdates() {
        try {
            fusedLocationCallback?.let { cb ->
                fusedLocationClient?.removeLocationUpdates(cb)
            }
        } catch (e: Exception) {
            Log.w(TAG, "Error removing Fused location updates: ${e.message}")
        }
        fusedLocationCallback = null
        usingFusedLocation = false
        try {
            locationManager?.removeUpdates(this)
        } catch (e: Exception) {
            Log.w(TAG, "Error removing legacy location updates: ${e.message}")
        }
    }

    /**
     * Google Maps-style Navigation Notification:
     * - Live progress bar showing route percentage
     * - Estimated time of arrival (e.g., Arrive 7:25 PM)
     * - Distance to destination
     * - Lock-screen action buttons: [🚨 SOS] and [Exit Safe Walk]
     */
    private fun buildNotification(
        distText: String,
        etaText: String,
        progressPercent: Int
    ): Notification {
        val contentIntent = createLaunchPendingIntent()

        // Action 1: Exit navigation / Stop walk directly from notification
        val stopIntent = Intent(this, SafeWalkService::class.java).apply {
            action = ACTION_STOP
        }
        val stopPending = PendingIntent.getService(
            this,
            1,
            stopIntent,
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            } else {
                PendingIntent.FLAG_UPDATE_CURRENT
            }
        )

        // Action 2: Trigger Emergency SOS directly from lock screen
        val sosIntent = Intent(this, SafeWalkService::class.java).apply {
            action = ACTION_TRIGGER_SOS
        }
        val sosPending = PendingIntent.getService(
            this,
            2,
            sosIntent,
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            } else {
                PendingIntent.FLAG_UPDATE_CURRENT
            }
        )

        val modeLabel = when (journeyMode) {
            "car" -> "Safe Drive"
            "bicycle", "bike", "scooter" -> "Safe Ride"
            else -> "Safe Walk"
        }
        val modeIcon = when (journeyMode) {
            "car" -> "🚗"
            "bicycle" -> "🚲"
            "bike", "scooter" -> "🛵"
            else -> "🚶‍♀️"
        }

        val builder = NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("$modeIcon SAFORA · $etaText")
            .setContentText("$distText · Route to $destName")
            .setSmallIcon(R.drawable.ic_notification)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setProgress(100, Math.min(100, Math.max(0, progressPercent)), false)
            .addAction(android.R.drawable.ic_dialog_alert, "🚨 SOS", sosPending)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Exit $modeLabel", stopPending)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
        contentIntent?.let { builder.setContentIntent(it) }
        return builder.build()
    }

    private fun updateAudioUploadingNotification() {
        if (isServiceRunning || isRecordingAudio) return
        createNotificationChannel()
        try {
            val builder = NotificationCompat.Builder(this, EMERGENCY_CHANNEL_ID)
                .setContentTitle("SAFORA · Uploading SOS Evidence")
                .setContentText("Saving emergency audio clip securely...")
                .setSmallIcon(R.drawable.ic_notification)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            createLaunchPendingIntent()?.let { builder.setContentIntent(it) }
            notificationManager?.notify(NOTIFICATION_ID, builder.build())
        } catch (_: Exception) {}
    }

    private fun restoreSafeWalkNotification() {
        mainHandler.post {
            if (!isServiceRunning || isRecordingAudio) return@post
            val hasFreshRoad = lastRoadRouteDistanceMeters >= 0.0 &&
                (System.currentTimeMillis() - lastRoadRouteTimestamp) < 60000
            if (hasFreshRoad) {
                updateRouteProgressNatively(lastRoadRouteDistanceMeters, lastRoadRouteEtaSecs)
            } else if (lastLat != 0.0 || lastLng != 0.0) {
                updateProgress(lastLat, lastLng)
            } else {
                val notification = buildNotification("Monitoring active corridor", "Safe Escort Active", 0)
                notificationManager?.notify(NOTIFICATION_ID, notification)
            }
        }
    }

    // Called by JS to sync exact road network distance and walking ETA to foreground notification
    fun updateRouteProgressNatively(distMeters: Double, etaSecs: Double) {
        lastRoadRouteDistanceMeters = distMeters
        lastRoadRouteEtaSecs = etaSecs
        lastRoadRouteTimestamp = System.currentTimeMillis()

        if (totalDistanceMeters <= 0.0 || distMeters > totalDistanceMeters) {
            totalDistanceMeters = distMeters
        }

        if (isRecordingAudio) {
            return
        }

        val progressPercent = if (totalDistanceMeters > 0.0) {
            Math.round(((totalDistanceMeters - distMeters) / totalDistanceMeters) * 100).toInt()
        } else {
            0
        }

        val timeFormat = SimpleDateFormat("h:mm a", Locale.getDefault())
        val etaMillis = if (etaSecs > 0) {
            System.currentTimeMillis() + (etaSecs * 1000).toLong()
        } else {
            System.currentTimeMillis() + ((distMeters / 1.4) * 1000).toLong()
        }
        val etaTimeStr = "Arrive ${timeFormat.format(Date(etaMillis))}"

        val distText = if (distMeters >= 1000) {
            String.format(Locale.getDefault(), "%.1f km", distMeters / 1000.0)
        } else {
            "${distMeters.toInt()}m"
        }

        val notification = buildNotification(distText, etaTimeStr, progressPercent)
        notificationManager?.notify(NOTIFICATION_ID, notification)
    }

    // Called on location update to recalculate straight-line distance, ETA, and progress bar
    fun updateProgress(currentLat: Double, currentLng: Double) {
        lastLat = currentLat
        lastLng = currentLng

        if (isRecordingAudio) {
            return
        }

        if (destLat == 0.0 && destLng == 0.0) {
            val notification = buildNotification("Monitoring active corridor", "Escort Active", 0)
            notificationManager?.notify(NOTIFICATION_ID, notification)
            return
        }

        // If road route distance was received from UI within last 60s, preserve road distance
        if (lastRoadRouteDistanceMeters >= 0.0 && (System.currentTimeMillis() - lastRoadRouteTimestamp) < 60000) {
            return
        }

        val results = FloatArray(1)
        Location.distanceBetween(currentLat, currentLng, destLat, destLng, results)
        val distMeters = results[0]

        if (totalDistanceMeters <= 0.0) {
            totalDistanceMeters = distMeters.toDouble()
        }

        val progressPercent = if (totalDistanceMeters > 0.0) {
            Math.round(((totalDistanceMeters - distMeters) / totalDistanceMeters) * 100).toInt()
        } else {
            0
        }

        // Calibrated walking speed = 1.40 m/s
        val walkSpeed = 1.40
        val etaSecs = distMeters / walkSpeed
        val etaMillis = System.currentTimeMillis() + (etaSecs * 1000).toLong()
        val timeFormat = SimpleDateFormat("h:mm a", Locale.getDefault())
        val etaTimeStr = "Arrive ${timeFormat.format(Date(etaMillis))}"

        val distText = if (distMeters >= 1000) {
            String.format(Locale.getDefault(), "%.1f km", distMeters / 1000.0)
        } else {
            "${distMeters.toInt()}m"
        }

        val notification = buildNotification(distText, etaTimeStr, progressPercent)
        notificationManager?.notify(NOTIFICATION_ID, notification)
    }

    /**
     * Native OkHttp Location Streamer (Task 13 — TRG-2-lite):
     * Runs 100% natively in Kotlin inside the foreground service.
     * Guarantees location breadcrumbs keep reaching Render and Neon DB
     * even when the phone is locked and Android suspends the JS thread.
     */
    private fun sanitizeAlertId(raw: String): String {
        val cleaned = raw.replace(VALID_ALERT_ID_REGEX, "")
        return if (cleaned.isEmpty()) "emergency" else cleaned
    }

    private fun isValidRealAlertId(alertId: String): Boolean {
        return alertId.isNotEmpty() && alertId != "emergency" && alertId != "sos_emergency"
    }

    private fun audioFileExtension(mimeType: String): String {
        return when (mimeType.lowercase(Locale.ROOT)) {
            "audio/ogg" -> ".ogg"
            "audio/mp4" -> ".m4a"
            "audio/wav" -> ".wav"
            else -> ".wav"
        }
    }

    private fun resolveActiveAlertId(fallbackAlertId: String): String {
        val current = currentRecordingAlertId
        return if (isValidRealAlertId(current)) current else fallbackAlertId
    }

    private fun postLocationNatively(lat: Double, lng: Double, speed: Float?, battery: Int?, authRetried: Boolean = false, overrideToken: String? = null) {
        if (journeyId.isEmpty()) return

        try {
            val token = overrideToken ?: getStoredAuthToken()
            val encodedJourneyId = Uri.encode(journeyId)
            val json = JSONObject().apply {
                put("latitude", lat)
                put("longitude", lng)
                if (speed != null && speed >= 0) put("speed", speed)
                if (battery != null && battery in 0..100) put("battery", battery)
            }

            val body = json.toString().toRequestBody("application/json; charset=utf-8".toMediaType())
            val reqBuilder = Request.Builder()
                .url("${apiBaseUrl()}/journeys/$encodedJourneyId/location")
                .patch(body)

            if (token.isNotEmpty()) {
                reqBuilder.header("Authorization", "Bearer $token")
            }

            httpClient.newCall(reqBuilder.build()).enqueue(object : Callback {
                override fun onFailure(call: Call, e: IOException) {
                    Log.w(TAG, "Native location stream error: ${e.message}")
                }
                override fun onResponse(call: Call, response: Response) {
                    response.use {
                        if (it.code == 401 && !authRetried && token.isNotEmpty() && !retryExecutor.isShutdown) {
                            try {
                                retryExecutor.execute {
                                    when (val refreshed = NativeAuthRefresher.refreshAccessTokenSync(applicationContext, apiBaseUrl(), token)) {
                                        is NativeAuthRefresher.RefreshResult.Success -> {
                                            Log.i(TAG, "Refreshed token after 401 on native location update; retrying once")
                                            postLocationNatively(lat, lng, speed, battery, authRetried = true, overrideToken = refreshed.token)
                                        }
                                        NativeAuthRefresher.RefreshResult.Rejected -> {
                                            Log.w(TAG, "Token refresh rejected on native location update")
                                        }
                                        NativeAuthRefresher.RefreshResult.TransientFailure -> {
                                            Log.w(TAG, "Transient token refresh failure on native location update; preserving token")
                                        }
                                    }
                                }
                            } catch (_: RejectedExecutionException) {}
                        } else if (it.code == 401) {
                            Log.w(TAG, "Native location update got HTTP 401 after refresh retry")
                        } else if (!it.isSuccessful) {
                            Log.w(TAG, "Native location update rejected with HTTP ${it.code}")
                        }
                    }
                }
            })
        } catch (e: Exception) {
            Log.w(TAG, "Failed to schedule native location update: ${e.message}")
        }
    }

    private fun readTokenFromDb(dbName: String, tableName: String): String? {
        return try {
            val dbFile = getDatabasePath(dbName)
            if (!dbFile.exists()) return null
            SQLiteDatabase.openDatabase(
                dbFile.path,
                null,
                SQLiteDatabase.OPEN_READONLY
            ).use { db ->
                db.rawQuery(
                    "SELECT value FROM $tableName WHERE key = ? LIMIT 1",
                    arrayOf("@safora_token")
                ).use { c ->
                    if (c.moveToFirst()) {
                        val rawToken = c.getString(0)
                        val token = rawToken?.trim()?.removeSurrounding("\"")
                        if (!token.isNullOrEmpty()) token else null
                    } else {
                        null
                    }
                }
            }
        } catch (e: Exception) {
            Log.w(TAG, "Could not read auth token from $dbName.$tableName: ${e.message}")
            null
        }
    }

    private fun getStoredAuthToken(): String {
        if (authToken.isNotEmpty()) return authToken
        if (latestAuthToken.isNotEmpty()) {
            authToken = latestAuthToken
            return authToken
        }

        readPersistedAuthToken(this).takeIf { it.isNotEmpty() }?.let { token ->
            authToken = token
            latestAuthToken = token
            return token
        }

        // AsyncStorage v3 Room DB ("AsyncStorage" / "Storage")
        readTokenFromDb("AsyncStorage", "Storage")?.let { token ->
            authToken = token
            Log.i(TAG, "Retrieved auth token from AsyncStorage v3 SQLite successfully")
            return token
        }

        // Fallback to legacy AsyncStorage DB ("RKStorage" / "catalystLocalStorage")
        readTokenFromDb("RKStorage", "catalystLocalStorage")?.let { token ->
            authToken = token
            Log.i(TAG, "Retrieved auth token from legacy RKStorage SQLite successfully")
            return token
        }

        return authToken
    }

    /**
     * Native OkHttp Audio Chunk Streamer:
     * Transmits 5-second encoded audio slices natively from Kotlin over OkHttp.
     * Guarantees chunk-by-chunk live audio streaming reaches the admin dashboard
     * in real-time, even when the phone screen is locked and Android throttles the JS thread.
     */
    private fun emitAudioChunkToJs(
        alertId: String,
        seq: Int,
        totalExpected: Int,
        durationSec: Double,
        sampleRate: Int,
        mimeType: String,
        base64Data: String,
        isLast: Boolean
    ) {
        val map = Arguments.createMap().apply {
            putString("alertId", alertId)
            putInt("seq", seq)
            putInt("totalChunksExpected", totalExpected)
            putDouble("durationSec", durationSec)
            putInt("sampleRate", sampleRate)
            putString("mimeType", mimeType)
            putString("data", base64Data)
            putBoolean("isLast", isLast)
        }
        SafeWalkServiceModule.emitEvent("onSosAudioChunk", map)
    }

    private fun scheduleChunkRetry(
        delayMs: Long,
        alertId: String,
        seq: Int,
        totalExpected: Int,
        durationSec: Double,
        sampleRate: Int,
        mimeType: String,
        base64Data: String,
        isLast: Boolean,
        nextRetryCount: Int,
        emitJsOnFailure: Boolean = true
    ) {
        if (retryExecutor.isShutdown) {
            if (emitJsOnFailure) {
                emitAudioChunkToJs(
                    alertId, seq, totalExpected, durationSec,
                    sampleRate, mimeType, base64Data, isLast
                )
            }
            return
        }
        try {
            retryExecutor.schedule({
                try {
                    postAudioChunkNatively(
                        alertId = alertId,
                        seq = seq,
                        totalExpected = totalExpected,
                        durationSec = durationSec,
                        sampleRate = sampleRate,
                        mimeType = mimeType,
                        base64Data = base64Data,
                        isLast = isLast,
                        retryCount = nextRetryCount,
                        emitJsOnFailure = emitJsOnFailure
                    )
                } catch (e: Exception) {
                    Log.w(TAG, "Retry dispatch failed for chunk #$seq: ${e.message}")
                    if (emitJsOnFailure) {
                        emitAudioChunkToJs(
                            alertId, seq, totalExpected, durationSec,
                            sampleRate, mimeType, base64Data, isLast
                        )
                    }
                }
            }, delayMs, TimeUnit.MILLISECONDS)
        } catch (_: RejectedExecutionException) {
            Log.i(TAG, "Retry executor shut down; skipping retry for chunk #$seq")
            if (emitJsOnFailure) {
                emitAudioChunkToJs(
                    alertId, seq, totalExpected, durationSec,
                    sampleRate, mimeType, base64Data, isLast
                )
            }
        }
    }

    private fun isAppProcessForeground(): Boolean {
        return MainApplication.isMainActivityResumed
    }

    /**
     * Uploads the pristine, seekable 30s master WAV directly from Kotlin when the app is
     * backgrounded or killed (e.g., button-triggered / lock-screen SOS), so the Admin panel
     * receives lossless PCM audio with a valid RIFF duration header instead of falling back
     * to raw-concatenated Ogg/Opus slices.
     */
    private fun uploadMasterAudioNativelySync(alertId: String, wavFile: File): Boolean {
        val safeAlertId = sanitizeAlertId(alertId)
        if (!isValidRealAlertId(safeAlertId) || !wavFile.exists() || wavFile.length() <= 44L) return false
        var token = getStoredAuthToken()
        if (token.isEmpty()) {
            Log.w(TAG, "Skipping native master WAV upload (no auth token) for alert=$safeAlertId")
            return false
        }

        val multipartBody = MultipartBody.Builder()
            .setType(MultipartBody.FORM)
            .addFormDataPart(
                "audio",
                wavFile.name,
                wavFile.asRequestBody("audio/wav".toMediaType()),
            )
            .build()

        var audioUrl = ""
        var authRefreshed = false
        var uploadAttempt = 0
        while (uploadAttempt <= 1) {
            val uploadReq = Request.Builder()
                .url("${apiBaseUrl()}/sos/upload-audio")
                .header("Authorization", "Bearer $token")
                .post(multipartBody)
                .build()

            try {
                var retryAfterAuth = false
                val res = masterUploadClient.newCall(uploadReq).execute().use { resp ->
                    if (resp.code == 401) {
                        if (!authRefreshed) {
                            authRefreshed = true
                            when (val refreshed = NativeAuthRefresher.refreshAccessTokenSync(applicationContext, apiBaseUrl(), token)) {
                                is NativeAuthRefresher.RefreshResult.Success -> {
                                    token = refreshed.token
                                    retryAfterAuth = true
                                    Log.i(TAG, "Refreshed token after 401 on master WAV upload; retrying")
                                }
                                NativeAuthRefresher.RefreshResult.Rejected -> {
                                    Log.w(TAG, "Master WAV upload 401 and refresh rejected for alert=$safeAlertId")
                                }
                                NativeAuthRefresher.RefreshResult.TransientFailure -> {
                                    Log.w(TAG, "Master WAV upload 401 and transient refresh failure for alert=$safeAlertId")
                                }
                            }
                            Pair(false, "")
                        } else {
                            Log.w(TAG, "Native master WAV upload HTTP 401 after refresh for alert=$safeAlertId")
                            return false
                        }
                    } else if (!resp.isSuccessful) {
                        Log.w(TAG, "Native master WAV upload HTTP ${resp.code} (attempt ${uploadAttempt + 1}) for alert=$safeAlertId")
                        Pair(resp.code in 500..599, "")
                    } else {
                        val raw = resp.body?.string().orEmpty()
                        val json = JSONObject(raw)
                        val url = if (!json.isNull("audioUrl")) json.optString("audioUrl", "") else ""
                        Pair(false, url)
                    }
                }
                if (retryAfterAuth) continue
                if (res.second.isNotBlank()) {
                    audioUrl = res.second
                    break
                }
                if (!res.first) return false
            } catch (e: Exception) {
                Log.w(TAG, "Native master WAV upload attempt ${uploadAttempt + 1} failed for alert=$safeAlertId: ${e.message}")
            }
            if (uploadAttempt == 0) {
                try { Thread.sleep(1500L) } catch (_: InterruptedException) { return false }
            }
            uploadAttempt++
        }
        if (audioUrl.isBlank()) return false

        val attachPayload = JSONObject().apply {
            put("audio_url", audioUrl)
        }.toString().toRequestBody("application/json; charset=utf-8".toMediaType())

        var attachAttempt = 0
        while (attachAttempt <= 2) {
            val attachReq = Request.Builder()
                .url("${apiBaseUrl()}/sos/${Uri.encode(safeAlertId)}/audio")
                .header("Authorization", "Bearer $token")
                .patch(attachPayload)
                .build()

            try {
                var retryAfterAuth = false
                val retry = masterUploadClient.newCall(attachReq).execute().use { resp ->
                    when {
                        resp.isSuccessful -> {
                            Log.i(TAG, "Native master WAV attached to alert=$safeAlertId: $audioUrl")
                            return true
                        }
                        resp.code == 401 -> {
                            if (!authRefreshed) {
                                authRefreshed = true
                                when (val refreshed = NativeAuthRefresher.refreshAccessTokenSync(applicationContext, apiBaseUrl(), token)) {
                                    is NativeAuthRefresher.RefreshResult.Success -> {
                                        token = refreshed.token
                                        retryAfterAuth = true
                                        Log.i(TAG, "Refreshed token after 401 on master WAV attach; retrying")
                                    }
                                    else -> {
                                        Log.w(TAG, "Native master WAV attach HTTP 401 and refresh failed for alert=$safeAlertId")
                                    }
                                }
                                false
                            } else {
                                Log.w(TAG, "Native master WAV attach HTTP 401 after refresh for alert=$safeAlertId")
                                return false
                            }
                        }
                        else -> {
                            Log.w(TAG, "Native master WAV attach HTTP ${resp.code} (attempt ${attachAttempt + 1}) for alert=$safeAlertId")
                            resp.code in 500..599
                        }
                    }
                }
                if (retryAfterAuth) continue
                if (!retry) return false
            } catch (e: Exception) {
                Log.w(TAG, "Native master WAV attach attempt ${attachAttempt + 1} failed for alert=$safeAlertId: ${e.message}")
            }
            if (attachAttempt < 2) {
                try { Thread.sleep(1500L * (attachAttempt + 1)) } catch (_: InterruptedException) { return false }
            }
            attachAttempt++
        }
        return false
    }

    private fun postAudioChunkNatively(
        alertId: String,
        seq: Int,
        totalExpected: Int,
        durationSec: Double,
        sampleRate: Int,
        mimeType: String,
        base64Data: String,
        isLast: Boolean,
        retryCount: Int = 0,
        emitJsOnFailure: Boolean = true,
        authRetried: Boolean = false,
        overrideToken: String? = null
    ) {
        val safeAlertId = sanitizeAlertId(alertId)
        if (!isValidRealAlertId(safeAlertId)) {
            val qSize: Int
            synchronized(pendingChunksLock) {
                while (pendingNativeChunks.size >= MAX_PENDING_AUDIO_CHUNKS) {
                    pendingNativeChunks.removeAt(0)
                }
                pendingNativeChunks.add(
                    PendingAudioChunk(seq, totalExpected, durationSec, sampleRate, mimeType, base64Data, isLast)
                )
                qSize = pendingNativeChunks.size
            }
            Log.i(TAG, "Buffered native audio chunk #$seq pending real alertId (queue size=$qSize)")
            return
        }

        try {
            val token = overrideToken ?: getStoredAuthToken()
            if (token.isEmpty()) {
                if (emitJsOnFailure) {
                    Log.i(TAG, "No native auth token for audio chunk #$seq; falling back to JS Socket.IO upload")
                    emitAudioChunkToJs(
                        safeAlertId, seq, totalExpected, durationSec,
                        sampleRate, mimeType, base64Data, isLast
                    )
                } else {
                    Log.w(TAG, "No native auth token for audio chunk #$seq; skipping unauthenticated HTTP upload")
                }
                return
            }

            val encodedAlertId = Uri.encode(safeAlertId)
            val ext = audioFileExtension(mimeType)
            val json = JSONObject().apply {
                put("alertId", safeAlertId)
                put("seq", seq)
                put("totalChunksExpected", totalExpected)
                put("durationSec", durationSec)
                put("sampleRate", sampleRate)
                put("mimeType", mimeType)
                put("data", base64Data)
                put("isLast", isLast)
            }

            val body = json.toString().toRequestBody("application/json; charset=utf-8".toMediaType())
            val req = Request.Builder()
                .url("${apiBaseUrl()}/sos/$encodedAlertId/audio-chunk")
                .header("Authorization", "Bearer $token")
                .post(body)
                .build()

            httpClient.newCall(req).enqueue(object : Callback {
                override fun onFailure(call: Call, e: IOException) {
                    Log.w(TAG, "Native audio chunk #$seq ($ext) HTTP transmission failed: ${e.message}")
                    if (retryCount < 2) {
                        Log.i(TAG, "Scheduling retry for audio chunk #$seq (attempt ${retryCount + 1})...")
                        scheduleChunkRetry(
                            1500L, safeAlertId, seq, totalExpected, durationSec,
                            sampleRate, mimeType, base64Data, isLast, retryCount + 1, emitJsOnFailure
                        )
                    } else if (emitJsOnFailure) {
                        Log.w(TAG, "Exhausted HTTP retries for chunk #$seq; emitting JS fallback")
                        emitAudioChunkToJs(
                            safeAlertId, seq, totalExpected, durationSec,
                            sampleRate, mimeType, base64Data, isLast
                        )
                    }
                }

                override fun onResponse(call: Call, response: Response) {
                    val code = response.code
                    response.close()
                    if (code in 200..299) {
                        Log.i(TAG, "Native audio chunk #$seq ($ext) transmitted successfully (HTTP $code, isLast=$isLast)")
                    } else if (code == 401 && !authRetried && !retryExecutor.isShutdown) {
                        try {
                            retryExecutor.execute {
                                when (val refreshed = NativeAuthRefresher.refreshAccessTokenSync(applicationContext, apiBaseUrl(), token)) {
                                    is NativeAuthRefresher.RefreshResult.Success -> {
                                        Log.i(TAG, "Refreshed token after 401 on chunk #$seq; retrying once")
                                        postAudioChunkNatively(
                                            alertId = safeAlertId,
                                            seq = seq,
                                            totalExpected = totalExpected,
                                            durationSec = durationSec,
                                            sampleRate = sampleRate,
                                            mimeType = mimeType,
                                            base64Data = base64Data,
                                            isLast = isLast,
                                            retryCount = retryCount,
                                            emitJsOnFailure = emitJsOnFailure,
                                            authRetried = true,
                                            overrideToken = refreshed.token
                                        )
                                    }
                                    NativeAuthRefresher.RefreshResult.Rejected -> {
                                        Log.w(TAG, "Native audio chunk #$seq got HTTP 401 and refresh rejected")
                                        if (emitJsOnFailure) {
                                            emitAudioChunkToJs(
                                                safeAlertId, seq, totalExpected, durationSec,
                                                sampleRate, mimeType, base64Data, isLast
                                            )
                                        }
                                    }
                                    NativeAuthRefresher.RefreshResult.TransientFailure -> {
                                        Log.w(TAG, "Transient refresh failure on chunk #$seq; scheduling retry")
                                        if (retryCount < 2) {
                                            scheduleChunkRetry(
                                                2000L, safeAlertId, seq, totalExpected, durationSec,
                                                sampleRate, mimeType, base64Data, isLast, retryCount + 1, emitJsOnFailure
                                            )
                                        } else if (emitJsOnFailure) {
                                            emitAudioChunkToJs(
                                                safeAlertId, seq, totalExpected, durationSec,
                                                sampleRate, mimeType, base64Data, isLast
                                            )
                                        }
                                    }
                                }
                            }
                        } catch (_: RejectedExecutionException) {
                            if (emitJsOnFailure) {
                                emitAudioChunkToJs(
                                    safeAlertId, seq, totalExpected, durationSec,
                                    sampleRate, mimeType, base64Data, isLast
                                )
                            }
                        }
                    } else if (code == 401) {
                        Log.w(TAG, "Native audio chunk #$seq ($ext) got HTTP 401 after refresh retry")
                        if (emitJsOnFailure) {
                            emitAudioChunkToJs(
                                safeAlertId, seq, totalExpected, durationSec,
                                sampleRate, mimeType, base64Data, isLast
                            )
                        }
                    } else if (code in 500..599 && retryCount < 2) {
                        Log.w(TAG, "Server returned $code for chunk #$seq, scheduling retry...")
                        scheduleChunkRetry(
                            2000L, safeAlertId, seq, totalExpected, durationSec,
                            sampleRate, mimeType, base64Data, isLast, retryCount + 1, emitJsOnFailure
                        )
                    } else {
                        Log.w(TAG, "Native audio chunk #$seq ($ext) response HTTP $code")
                        if (emitJsOnFailure) {
                            emitAudioChunkToJs(
                                safeAlertId, seq, totalExpected, durationSec,
                                sampleRate, mimeType, base64Data, isLast
                            )
                        }
                    }
                }
            })
        } catch (e: Exception) {
            Log.e(TAG, "Error posting audio chunk #$seq natively: ${e.message}")
            if (emitJsOnFailure) {
                emitAudioChunkToJs(
                    safeAlertId, seq, totalExpected, durationSec,
                    sampleRate, mimeType, base64Data, isLast
                )
            }
        }
    }

    private fun flushPendingNativeAudioChunks(validAlertId: String) {
        val safeAlertId = sanitizeAlertId(validAlertId)
        if (!isValidRealAlertId(safeAlertId)) return

        val chunksToFlush: List<PendingAudioChunk>
        synchronized(pendingChunksLock) {
            if (pendingNativeChunks.isEmpty()) return
            chunksToFlush = ArrayList(pendingNativeChunks)
            pendingNativeChunks.clear()
        }
        Log.i(TAG, "Flushing ${chunksToFlush.size} buffered native audio chunk(s) to alert $safeAlertId")

        for (chunk in chunksToFlush) {
            postAudioChunkNatively(
                safeAlertId,
                chunk.seq,
                chunk.totalExpected,
                chunk.durationSec,
                chunk.sampleRate,
                chunk.mimeType,
                chunk.base64Data,
                chunk.isLast
            )
        }
    }


    private fun getBatteryPercentage(): Int? {
        return try {
            val bm = getSystemService(Context.BATTERY_SERVICE) as? BatteryManager
            bm?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
        } catch (e: Exception) {
            null
        }
    }

    /**
     * Lock-Screen SOS Trigger:
     * When user presses [🚨 SOS] on the lock-screen notification,
     * promotes foreground service to include microphone type, starts audio recording
     * in pending ("emergency") state, dispatches SOS natively, and flushes queued
     * chunks once the real alert ID is returned by the backend.
     */
    private fun triggerEmergencySosNatively() {
        Log.i(TAG, "SafeWalk notification SOS tapped — routing through NativeSosSender")
        NativeSosSender.triggerFromBackground(applicationContext, "lockscreen_notification")
    }

    data class AudioProbeResult(
        val record: AudioRecord,
        val sampleRate: Int,
        val bufferSize: Int
    )

    private fun findBestAudioRecord(): AudioProbeResult? {
        if (ContextCompat.checkSelfPermission(
                this,
                android.Manifest.permission.RECORD_AUDIO
            ) != PackageManager.PERMISSION_GRANTED
        ) {
            Log.e(TAG, "RECORD_AUDIO permission not granted in SafeWalkService")
            return null
        }

        val sampleRates = intArrayOf(16000, 44100, 48000, 22050, 8000)
        val sources = intArrayOf(
            MediaRecorder.AudioSource.MIC,
            MediaRecorder.AudioSource.VOICE_RECOGNITION,
            MediaRecorder.AudioSource.DEFAULT
        )

        for (source in sources) {
            for (rate in sampleRates) {
                try {
                    val minBuf = AudioRecord.getMinBufferSize(
                        rate,
                        AudioFormat.CHANNEL_IN_MONO,
                        AudioFormat.ENCODING_PCM_16BIT
                    )
                    if (minBuf > 0) {
                        val bufSize = (minBuf * 2).coerceAtLeast(4096)
                        val rec = AudioRecord(
                            source,
                            rate,
                            AudioFormat.CHANNEL_IN_MONO,
                            AudioFormat.ENCODING_PCM_16BIT,
                            bufSize
                        )
                        if (rec.state == AudioRecord.STATE_INITIALIZED) {
                            Log.i(TAG, "AudioRecord successfully probed: source=$source, rate=$rate, bufferSize=$bufSize")
                            return AudioProbeResult(rec, rate, bufSize)
                        } else {
                            rec.release()
                        }
                    }
                } catch (e: Exception) {
                    Log.w(TAG, "AudioRecord probe failed for source=$source, rate=$rate: ${e.message}")
                }
            }
        }
        return null
    }

    private fun pruneOldEmergencyAudioFiles(outputDir: File, keepFile: File?) {
        try {
            val now = System.currentTimeMillis()
            val files = outputDir.listFiles { f ->
                f.isFile &&
                    f.name.startsWith("sos_") &&
                    f.name.endsWith("_master.wav") &&
                    (keepFile == null || f.absolutePath != keepFile.absolutePath)
            } ?: return

            val remaining = ArrayList<File>(files.size)
            for (file in files) {
                if (now - file.lastModified() > MAX_AUDIO_FILE_AGE_MS) {
                    try { file.delete() } catch (_: Exception) {}
                } else {
                    remaining.add(file)
                }
            }

            if (remaining.size > MAX_AUDIO_FILES) {
                remaining.sortByDescending { it.lastModified() }
                for (i in MAX_AUDIO_FILES until remaining.size) {
                    try { remaining[i].delete() } catch (_: Exception) {}
                }
            }
        } catch (e: Exception) {
            Log.w(TAG, "Failed to prune old emergency audio files: ${e.message}")
        }
    }

    private fun stopAudioThreadOnly() {
        isRecordingAudio = false
        val localRecord = audioRecord
        val localThread = audioRecordThread

        // Stop AudioRecord BEFORE joining so blocking read() unblocks immediately
        try {
            localRecord?.stop()
        } catch (_: Exception) {}

        try {
            localThread?.join(600)
        } catch (_: Exception) {}
        if (audioRecordThread === localThread) {
            audioRecordThread = null
        }

        // Only release if the thread has exited; otherwise the thread's finally releases localRecord
        if (localThread == null || !localThread.isAlive) {
            try {
                localRecord?.release()
            } catch (_: Exception) {}
            if (audioRecord === localRecord) {
                audioRecord = null
            }
        }
    }

    private fun checkStopService() {
        if (!isServiceRunning && !isRecordingAudio && !isAudioUploadInProgress) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                    stopForeground(STOP_FOREGROUND_REMOVE)
                } else {
                    @Suppress("DEPRECATION")
                    stopForeground(true)
                }
                stopSelf()
            } catch (_: Exception) {}
        }
    }

    private fun scheduleCheckStopService() {
        val task = Runnable { checkStopService() }
        try {
            audioEncoderExecutor.execute(task)
        } catch (_: RejectedExecutionException) {
            task.run()
        }
    }

    private fun releaseAudioWakeLock(wl: PowerManager.WakeLock?) {
        if (wl == null) return
        activeAudioWakeLocks.remove(wl)
        activeUploadWakeLocks.remove(wl)
        try {
            if (wl.isHeld) wl.release()
        } catch (_: Exception) {}
    }

    // Dual-Sink Audio Engine: Slices 5s encoded chunks over OkHttp/JS and saves unbroken master WAV
    fun startLockScreenAudio(alertId: String, initiatedByJs: Boolean = false): String? {
        var localWakeLock: PowerManager.WakeLock? = null
        var localRecord: AudioRecord? = null
        var localGen = 0L
        try {
            val wasRecording = isRecordingAudio
            // Advance generation BEFORE updating/clearing currentRecordingAlertId so any
            // finishing prior thread's finalizeTask cannot clobber the new session's alert ID.
            localGen = recordingGeneration.incrementAndGet()
            stopAudioThreadOnly()
            val safeAlertId = sanitizeAlertId(alertId)
            if (isValidRealAlertId(safeAlertId)) {
                currentRecordingAlertId = safeAlertId
            } else if (!wasRecording) {
                currentRecordingAlertId = ""
                synchronized(pendingChunksLock) { pendingNativeChunks.clear() }
            }

            // Track a per-generation wake lock so a newer session never releases a superseded session's wake lock while its chunks finish encoding
            val powerManager = getSystemService(Context.POWER_SERVICE) as? PowerManager
            localWakeLock = powerManager?.newWakeLock(
                PowerManager.PARTIAL_WAKE_LOCK,
                "SafeWalkService::AudioRecordWakeLock"
            )?.apply {
                setReferenceCounted(false)
                acquire(120 * 1000L) // 120s covers 30s recording + final chunk encoding & drain
            }
            if (localWakeLock != null) {
                activeAudioWakeLocks.add(localWakeLock)
            }

            val probe = findBestAudioRecord()
            if (probe == null) {
                Log.e(TAG, "AudioRecord failed to initialize across all sample rates and sources!")
                releaseAudioWakeLock(localWakeLock)

                // Notify JavaScript that native AudioRecord failed so it activates fallback recorder!
                val failMap = Arguments.createMap().apply {
                    putString("alertId", safeAlertId)
                    putString("error", "NATIVE_RECORD_FAILED")
                }
                SafeWalkServiceModule.emitEvent("onSosAudioFailed", failMap)
                scheduleCheckStopService()
                return null
            }

            localRecord = probe.record
            val sampleRate = probe.sampleRate
            val bufferSize = probe.bufferSize
            val bytesPerSecond = sampleRate * 1 * 2 // 16-bit mono = 2 bytes per sample
            val target5SecBytes = bytesPerSecond * 5

            val outputDir = File(cacheDir, "emergency_audio").apply { if (!exists()) mkdirs() }
            val uniqueSuffix = "${localGen}_${System.currentTimeMillis()}"
            val localFile = File(outputDir, "sos_${safeAlertId}_${uniqueSuffix}_master.wav")
            pruneOldEmergencyAudioFiles(outputDir, localFile)

            audioRecord = localRecord
            currentAudioFile = localFile

            localRecord.startRecording()
            if (localRecord.recordingState != AudioRecord.RECORDSTATE_RECORDING) {
                Log.e(TAG, "AudioRecord failed to enter RECORDSTATE_RECORDING (state=${localRecord.recordingState})")
                try { localRecord.release() } catch (_: Exception) {}
                if (audioRecord === localRecord) audioRecord = null
                releaseAudioWakeLock(localWakeLock)

                val failMap = Arguments.createMap().apply {
                    putString("alertId", safeAlertId)
                    putString("error", "NATIVE_RECORD_STATE_FAILED")
                }
                SafeWalkServiceModule.emitEvent("onSosAudioFailed", failMap)
                scheduleCheckStopService()
                return null
            }

            isRecordingAudio = true
            if (isServiceRunning && isStationarySampling) {
                mainHandler.post {
                    if (isServiceRunning && isRecordingAudio && isStationarySampling) {
                        isStationarySampling = false
                        stationarySinceMs = System.currentTimeMillis()
                        Log.i(TAG, "SOS/audio started — immediately upgrading GPS to ACTIVE mode")
                        startLocationUpdates(ACTIVE_INTERVAL_MS, ACTIVE_MIN_DIST_M, highAccuracy = true)
                    }
                }
            }
            val capturedStartAlertId = resolveActiveAlertId(safeAlertId)
            val capturedInitiatedByJs = initiatedByJs
            val threadWakeLock = localWakeLock
            val threadRecord = localRecord
            val threadGen = localGen

            val thread = Thread {
                val buffer = ByteArray(bufferSize)
                var totalBytesRecorded = 0
                val chunkBuffer = ByteArrayOutputStream(target5SecBytes)
                var chunkSeq = 1
                val totalTargetBytes = bytesPerSecond * 30 // 30 seconds of contiguous audio data
                val maxDurationMs = 33000L // 33s wall-clock safety cap: 30s audio + hardware start latency
                val startTime = System.currentTimeMillis()
                var fileOut: FileOutputStream? = null
                var writeFailed = false
                var headerWritten = false
                var audioFailureReason: String? = null
                var consecutiveZeroReads = 0
                var zeroReadStartMs = 0L
                var consecutiveSilentBytes = 0

                try {
                    fileOut = FileOutputStream(localFile)
                    fileOut.write(ByteArray(44)) // WAV header placeholder

                    while (
                        isRecordingAudio &&
                        recordingGeneration.get() == threadGen &&
                        totalBytesRecorded < totalTargetBytes &&
                        (System.currentTimeMillis() - startTime < maxDurationMs)
                    ) {
                        val read = threadRecord.read(buffer, 0, buffer.size)
                        if (read > 0) {
                            consecutiveZeroReads = 0
                            zeroReadStartMs = 0L

                            var allZero = true
                            var idx = 0
                            while (idx < read) {
                                if (buffer[idx].toInt() != 0) {
                                    allZero = false
                                    break
                                }
                                idx++
                            }
                            if (allZero) {
                                consecutiveSilentBytes += read
                                if (consecutiveSilentBytes >= bytesPerSecond * 4) {
                                    Log.w(TAG, "AudioRecord returned sustained all-zero PCM ($consecutiveSilentBytes bytes); failing fast")
                                    audioFailureReason = "NATIVE_SILENT_PCM"
                                    break
                                }
                            } else {
                                consecutiveSilentBytes = 0
                            }

                            try {
                                fileOut.write(buffer, 0, read)
                            } catch (ioEx: IOException) {
                                Log.w(TAG, "Failed writing master WAV audio data: ${ioEx.message}")
                                writeFailed = true
                                audioFailureReason = "NATIVE_WRITE_FAILED"
                                break
                            }
                            chunkBuffer.write(buffer, 0, read)
                            totalBytesRecorded += read

                            // When 5 seconds of PCM accumulated
                            if (chunkBuffer.size() >= target5SecBytes) {
                                val pcmBytes = chunkBuffer.toByteArray()
                                chunkBuffer.reset()
                                val currentSeq = chunkSeq
                                val isLastChunk = (currentSeq >= 6 || totalBytesRecorded >= totalTargetBytes)
                                val chunkAlertId = resolveActiveAlertId(capturedStartAlertId)
                                chunkSeq++

                                try {
                                    audioEncoderExecutor.execute {
                                        if (recordingGeneration.get() != threadGen) return@execute
                                        try {
                                            val encoded = encodePcmChunkWithHardware(pcmBytes, sampleRate)
                                            if (recordingGeneration.get() != threadGen) return@execute
                                            val base64Chunk = Base64.encodeToString(encoded.bytes, Base64.NO_WRAP)
                                            val activeAlertId = resolveActiveAlertId(chunkAlertId)

                                            if (getStoredAuthToken().isNotEmpty()) {
                                                postAudioChunkNatively(
                                                    alertId = activeAlertId,
                                                    seq = currentSeq,
                                                    totalExpected = 6,
                                                    durationSec = 5.0,
                                                    sampleRate = sampleRate,
                                                    mimeType = encoded.mimeType,
                                                    base64Data = base64Chunk,
                                                    isLast = isLastChunk,
                                                    emitJsOnFailure = true
                                                )
                                            } else {
                                                emitAudioChunkToJs(
                                                    alertId = activeAlertId,
                                                    seq = currentSeq,
                                                    totalExpected = 6,
                                                    durationSec = 5.0,
                                                    sampleRate = sampleRate,
                                                    mimeType = encoded.mimeType,
                                                    base64Data = base64Chunk,
                                                    isLast = isLastChunk
                                                )
                                            }
                                        } catch (e: Exception) {
                                            Log.w(TAG, "Background audio slice encoding error: ${e.message}")
                                        }
                                    }
                                } catch (_: RejectedExecutionException) {
                                    Log.w(TAG, "Encoder executor shut down; dropping chunk #$currentSeq")
                                }
                            }
                        } else if (read == 0) {
                            val now = System.currentTimeMillis()
                            if (zeroReadStartMs == 0L) zeroReadStartMs = now
                            consecutiveZeroReads++
                            if (consecutiveZeroReads >= 100 || (now - zeroReadStartMs >= 2500L)) {
                                Log.w(TAG, "AudioRecord stalled returning read()==0 (count=$consecutiveZeroReads); failing fast")
                                audioFailureReason = "NATIVE_READ_ZERO"
                                break
                            }
                            try {
                                Thread.sleep(20L)
                            } catch (_: InterruptedException) {
                                break
                            }
                        } else {
                            Log.w(TAG, "AudioRecord read error: $read")
                            if (totalBytesRecorded == 0) {
                                audioFailureReason = "NATIVE_READ_ERROR"
                            }
                            break
                        }
                    }

                    // Flush any remaining partial bytes if recording ended before the 5s boundary
                    if (
                        recordingGeneration.get() == threadGen &&
                        audioFailureReason == null &&
                        chunkBuffer.size() > 0 &&
                        chunkSeq <= 6
                    ) {
                        val pcmBytes = chunkBuffer.toByteArray()
                        chunkBuffer.reset()
                        val currentSeq = chunkSeq
                        val duration = pcmBytes.size.toDouble() / bytesPerSecond.toDouble()
                        val chunkAlertId = resolveActiveAlertId(capturedStartAlertId)
                        chunkSeq++

                        try {
                            audioEncoderExecutor.execute {
                                if (recordingGeneration.get() != threadGen) return@execute
                                try {
                                    val encoded = encodePcmChunkWithHardware(pcmBytes, sampleRate)
                                    if (recordingGeneration.get() != threadGen) return@execute
                                    val base64Chunk = Base64.encodeToString(encoded.bytes, Base64.NO_WRAP)
                                    val activeAlertId = resolveActiveAlertId(chunkAlertId)

                                    if (getStoredAuthToken().isNotEmpty()) {
                                        postAudioChunkNatively(
                                            alertId = activeAlertId,
                                            seq = currentSeq,
                                            totalExpected = Math.max(6, currentSeq),
                                            durationSec = duration,
                                            sampleRate = sampleRate,
                                            mimeType = encoded.mimeType,
                                            base64Data = base64Chunk,
                                            isLast = true,
                                            emitJsOnFailure = true
                                        )
                                    } else {
                                        emitAudioChunkToJs(
                                            alertId = activeAlertId,
                                            seq = currentSeq,
                                            totalExpected = Math.max(6, currentSeq),
                                            durationSec = duration,
                                            sampleRate = sampleRate,
                                            mimeType = encoded.mimeType,
                                            base64Data = base64Chunk,
                                            isLast = true
                                        )
                                    }
                                } catch (e: Exception) {
                                    Log.w(TAG, "Background final slice encoding error: ${e.message}")
                                }
                            }
                        } catch (_: RejectedExecutionException) {
                            Log.w(TAG, "Encoder executor shut down; dropping final chunk #$currentSeq")
                        }
                    }
                } catch (e: Exception) {
                    Log.w(TAG, "Audio recording thread error: ${e.message}")
                    writeFailed = true
                    if (audioFailureReason == null) {
                        audioFailureReason = "NATIVE_WRITE_FAILED"
                    }
                } finally {
                    try {
                        fileOut?.flush()
                        fileOut?.close()
                    } catch (_: Exception) {}

                    // Overwrite the 44-byte WAV header on this thread's own master file
                    if (totalBytesRecorded > 0 && !writeFailed && audioFailureReason == null && localFile.exists()) {
                        try {
                            RandomAccessFile(localFile, "rw").use { raf ->
                                raf.seek(0)
                                raf.write(createWavHeaderBytes(totalBytesRecorded, sampleRate, 1, 16))
                            }
                            headerWritten = true
                            Log.i(TAG, "Master WAV written successfully: ${localFile.absolutePath} ($totalBytesRecorded bytes)")
                        } catch (e: Exception) {
                            writeFailed = true
                            Log.w(TAG, "Failed to write master WAV header: ${e.message}")
                        }
                    }

                    val masterSuccess = totalBytesRecorded > 0 && !writeFailed && headerWritten && audioFailureReason == null
                    if (totalBytesRecorded == 0 || writeFailed || !headerWritten || audioFailureReason != null) {
                        try {
                            if (localFile.exists()) localFile.delete()
                        } catch (_: Exception) {}
                    }

                    try {
                        threadRecord.stop()
                    } catch (_: Exception) {}
                    try {
                        threadRecord.release()
                    } catch (_: Exception) {}

                    val isCurrentGeneration = (recordingGeneration.get() == threadGen)
                    if (isCurrentGeneration) {
                        if (audioRecord === threadRecord) {
                            audioRecord = null
                        }
                        isRecordingAudio = false

                        val activeAlertId = resolveActiveAlertId(capturedStartAlertId)
                        if (audioFailureReason != null) {
                            val failMap = Arguments.createMap().apply {
                                putString("alertId", activeAlertId)
                                putString("error", audioFailureReason)
                            }
                            SafeWalkServiceModule.emitEvent("onSosAudioFailed", failMap)
                        }
                    }

                    // Release encoder WakeLock after queued encoder tasks drain, and offload
                    // optional native master WAV upload onto audioUploadExecutor so slow uploads
                    // never head-of-line block chunk encoding or duplicate JS uploads.
                    val finalizeTask = Runnable {
                        val resolvedAlertId = resolveActiveAlertId(capturedStartAlertId)
                        val emitCompletion = { alreadyUploaded: Boolean ->
                            if (audioFailureReason == null && isCurrentGeneration) {
                                val completionMap = Arguments.createMap().apply {
                                    putString("alertId", resolvedAlertId)
                                    putString("filePath", localFile.absolutePath)
                                    putBoolean("success", masterSuccess)
                                    putInt("bytesRecorded", totalBytesRecorded)
                                    putBoolean("alreadyUploaded", alreadyUploaded)
                                }
                                SafeWalkServiceModule.emitEvent("onSosAudioMasterCompleted", completionMap)
                            }
                        }

                        // Native-triggered recordings (volume, shake, tile, widget, notification)
                        // have no JS AudioRecorderService listener, so Kotlin MUST always upload
                        // the pristine, seekable 30s master WAV itself.
                        val shouldUploadMasterNatively =
                            masterSuccess &&
                                audioFailureReason == null &&
                                isValidRealAlertId(resolvedAlertId) &&
                                (!capturedInitiatedByJs || !isAppProcessForeground()) &&
                                localFile.exists()

                        if (shouldUploadMasterNatively) {
                            var uploadWakeLock: PowerManager.WakeLock? = null
                            try {
                                val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
                                uploadWakeLock = pm.newWakeLock(
                                    PowerManager.PARTIAL_WAKE_LOCK,
                                    "Safora:MasterAudioUploadWakeLock",
                                ).apply {
                                    setReferenceCounted(false)
                                    acquire(120 * 1000L)
                                }
                                activeUploadWakeLocks.add(uploadWakeLock)
                            } catch (_: Exception) {}

                            releaseAudioWakeLock(threadWakeLock)
                            isAudioUploadInProgress = true
                            if (isServiceRunning && !isRecordingAudio) {
                                restoreSafeWalkNotification()
                            } else if (!isRecordingAudio) {
                                updateAudioUploadingNotification()
                            }
                            val uploadTask = Runnable {
                                var uploaded = false
                                try {
                                    uploaded = uploadMasterAudioNativelySync(resolvedAlertId, localFile)
                                } catch (e: Exception) {
                                    Log.w(TAG, "Native master WAV upload task error: ${e.message}")
                                } finally {
                                    isAudioUploadInProgress = false
                                    if (!uploaded && localFile.exists() && isValidRealAlertId(resolvedAlertId)) {
                                        try {
                                            val prefs = getSharedPreferences("safora_failed_master_audio", Context.MODE_PRIVATE)
                                            val existing = prefs.getString("entries", "[]") ?: "[]"
                                            val arr = org.json.JSONArray(existing)
                                            val now = System.currentTimeMillis()
                                            val maxAgeMs = 24L * 60L * 60L * 1000L
                                            val maxEntries = 10
                                            val pruned = org.json.JSONArray()
                                            var exists = false
                                            for (i in 0 until arr.length()) {
                                                val obj = arr.optJSONObject(i) ?: continue
                                                val fp = obj.optString("filePath")
                                                if (fp.isBlank()) continue
                                                val queuedAt = obj.optLong("queuedAt", 0L)
                                                if (queuedAt > 0L && now - queuedAt > maxAgeMs) continue
                                                if (queuedAt <= 0L) {
                                                    obj.put("queuedAt", now)
                                                }
                                                if (fp == localFile.absolutePath) {
                                                    exists = true
                                                }
                                                pruned.put(obj)
                                            }
                                            if (!exists) {
                                                val entry = org.json.JSONObject().apply {
                                                    put("alertId", resolvedAlertId)
                                                    put("filePath", localFile.absolutePath)
                                                    put("queuedAt", now)
                                                }
                                                pruned.put(entry)
                                            }
                                            val capped = if (pruned.length() > maxEntries) {
                                                val trimmed = org.json.JSONArray()
                                                val startIdx = pruned.length() - maxEntries
                                                for (i in startIdx until pruned.length()) {
                                                    trimmed.put(pruned.getJSONObject(i))
                                                }
                                                trimmed
                                            } else {
                                                pruned
                                            }
                                            prefs.edit().putString("entries", capped.toString()).commit()
                                        } catch (pe: Exception) {
                                            Log.w(TAG, "Failed persisting failed master WAV for retry: ${pe.message}")
                                        }
                                    }
                                    emitCompletion(uploaded)
                                    releaseAudioWakeLock(uploadWakeLock)
                                    if (recordingGeneration.get() == threadGen) {
                                        currentRecordingAlertId = ""
                                        if (isServiceRunning && !isRecordingAudio) {
                                            restoreSafeWalkNotification()
                                        }
                                        checkStopService()
                                    }
                                }
                            }
                            try {
                                audioUploadExecutor.execute(uploadTask)
                            } catch (_: RejectedExecutionException) {
                                uploadTask.run()
                            }
                        } else {
                            if (audioFailureReason == null) {
                                emitCompletion(false)
                            }
                            releaseAudioWakeLock(threadWakeLock)
                            if (recordingGeneration.get() == threadGen) {
                                currentRecordingAlertId = ""
                                if (isServiceRunning && !isRecordingAudio) {
                                    restoreSafeWalkNotification()
                                }
                                checkStopService()
                            }
                        }
                    }
                    try {
                        audioEncoderExecutor.execute(finalizeTask)
                    } catch (_: RejectedExecutionException) {
                        finalizeTask.run()
                    }
                }
            }
            audioRecordThread = thread
            thread.priority = Thread.MAX_PRIORITY
            thread.start()

            Log.i(TAG, "Dual-sink audio recording started ($sampleRate Hz): ${localFile.absolutePath}")
            return localFile.absolutePath
        } catch (e: Exception) {
            Log.w(TAG, "Failed to start dual-sink audio: ${e.message}")
            if (localRecord != null) {
                try { localRecord.release() } catch (_: Exception) {}
                if (audioRecord === localRecord) audioRecord = null
            }
            if (localGen > 0L && recordingGeneration.get() == localGen) {
                isRecordingAudio = false
            }
            releaseAudioWakeLock(localWakeLock)
            scheduleCheckStopService()
            return null
        }
    }


    fun stopAudioRecording(): String? {
        val path = currentAudioFile?.absolutePath
        val hadThread = audioRecordThread != null
        stopAudioThreadOnly()
        if (!isValidRealAlertId(currentRecordingAlertId)) {
            synchronized(pendingChunksLock) { pendingNativeChunks.clear() }
        }
        if (!hadThread) {
            scheduleCheckStopService()
        }
        return path
    }


    private fun createWavHeaderBytes(
        dataLength: Int,
        sampleRate: Int = 16000,
        channels: Int = 1,
        bitsPerSample: Int = 16
    ): ByteArray {
        val header = ByteArray(44)
        val byteRate = sampleRate * channels * bitsPerSample / 8
        val blockAlign = channels * bitsPerSample / 8
        val totalLength = dataLength + 36

        // "RIFF"
        header[0] = 'R'.code.toByte()
        header[1] = 'I'.code.toByte()
        header[2] = 'F'.code.toByte()
        header[3] = 'F'.code.toByte()
        header[4] = (totalLength and 0xff).toByte()
        header[5] = ((totalLength shr 8) and 0xff).toByte()
        header[6] = ((totalLength shr 16) and 0xff).toByte()
        header[7] = ((totalLength shr 24) and 0xff).toByte()

        // "WAVE"
        header[8] = 'W'.code.toByte()
        header[9] = 'A'.code.toByte()
        header[10] = 'V'.code.toByte()
        header[11] = 'E'.code.toByte()

        // "fmt "
        header[12] = 'f'.code.toByte()
        header[13] = 'm'.code.toByte()
        header[14] = 't'.code.toByte()
        header[15] = ' '.code.toByte()
        header[16] = 16
        header[17] = 0
        header[18] = 0
        header[19] = 0
        header[20] = 1 // PCM
        header[21] = 0
        header[22] = channels.toByte()
        header[23] = 0
        header[24] = (sampleRate and 0xff).toByte()
        header[25] = ((sampleRate shr 8) and 0xff).toByte()
        header[26] = ((sampleRate shr 16) and 0xff).toByte()
        header[27] = ((sampleRate shr 24) and 0xff).toByte()
        header[28] = (byteRate and 0xff).toByte()
        header[29] = ((byteRate shr 8) and 0xff).toByte()
        header[30] = ((byteRate shr 16) and 0xff).toByte()
        header[31] = ((byteRate shr 24) and 0xff).toByte()
        header[32] = blockAlign.toByte()
        header[33] = 0
        header[34] = bitsPerSample.toByte()
        header[35] = 0

        // "data"
        header[36] = 'd'.code.toByte()
        header[37] = 'a'.code.toByte()
        header[38] = 't'.code.toByte()
        header[39] = 'a'.code.toByte()
        header[40] = (dataLength and 0xff).toByte()
        header[41] = ((dataLength shr 8) and 0xff).toByte()
        header[42] = ((dataLength shr 16) and 0xff).toByte()
        header[43] = ((dataLength shr 24) and 0xff).toByte()

        return header
    }

    data class EncodedChunk(
        val bytes: ByteArray,
        val mimeType: String
    )

    /**
     * Phase 3: Hardware-Accelerated Audio Compression
     * Compresses 5s PCM audio slices (~160 KB) into Opus (~16 KB) or AAC (~18 KB),
     * reducing cellular bandwidth consumption by ~90% while surviving 2G/EDGE networks.
     */
    private fun encodePcmChunkWithHardware(pcmBytes: ByteArray, sampleRate: Int): EncodedChunk {
        // Priority 1: Hardware Opus on Android 10+ (API 29+) only for Opus-supported sample rates
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && sampleRate in OPUS_SUPPORTED_SAMPLE_RATES) {
            try {
                val opusResult = encodeWithMediaCodec(
                    pcmBytes = pcmBytes,
                    sampleRate = sampleRate,
                    codecMime = MediaFormat.MIMETYPE_AUDIO_OPUS,
                    muxerFormat = MediaMuxer.OutputFormat.MUXER_OUTPUT_OGG,
                    bitRate = 24000,
                    outputMime = "audio/ogg"
                )
                if (opusResult != null && opusResult.bytes.isNotEmpty()) {
                    val savedPct = 100 - (opusResult.bytes.size * 100 / pcmBytes.size)
                    Log.i(TAG, "Hardware Opus chunk: ${pcmBytes.size} -> ${opusResult.bytes.size} bytes ($savedPct% bandwidth reduction)")
                    return opusResult
                }
            } catch (e: Exception) {
                Log.w(TAG, "Hardware Opus encoder fallback: ${e.message}")
            }
        }

        // Priority 2: Universal Hardware AAC on API 24+
        try {
            val aacResult = encodeWithMediaCodec(
                pcmBytes = pcmBytes,
                sampleRate = sampleRate,
                codecMime = MediaFormat.MIMETYPE_AUDIO_AAC,
                muxerFormat = MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4,
                bitRate = 32000,
                outputMime = "audio/mp4"
            )
            if (aacResult != null && aacResult.bytes.isNotEmpty()) {
                val savedPct = 100 - (aacResult.bytes.size * 100 / pcmBytes.size)
                Log.i(TAG, "Hardware AAC chunk: ${pcmBytes.size} -> ${aacResult.bytes.size} bytes ($savedPct% bandwidth reduction)")
                return aacResult
            }
        } catch (e: Exception) {
            Log.w(TAG, "Hardware AAC encoder fallback: ${e.message}")
        }

        // Fail-safe Fallback: Standard PCM WAV
        val alignedLen = pcmBytes.size and 1.inv()
        val alignedPcm = if (alignedLen == pcmBytes.size) pcmBytes else pcmBytes.copyOf(alignedLen)
        val wavBytes = createWavHeaderBytes(alignedPcm.size, sampleRate, 1, 16) + alignedPcm
        return EncodedChunk(wavBytes, "audio/wav")
    }

    private fun encodeWithMediaCodec(
        pcmBytes: ByteArray,
        sampleRate: Int,
        codecMime: String,
        muxerFormat: Int,
        bitRate: Int,
        outputMime: String
    ): EncodedChunk? {
        val pcmLength = pcmBytes.size and 1.inv() // Ensure even byte alignment for 16-bit PCM
        if (pcmLength <= 0) return null

        var codec: MediaCodec? = null
        var muxer: MediaMuxer? = null
        var tempFile: File? = null

        try {
            val tempFileSuffix = audioFileExtension(outputMime)
            tempFile = File.createTempFile("slice_enc_", tempFileSuffix, cacheDir)

            val format = MediaFormat.createAudioFormat(codecMime, sampleRate, 1).apply {
                setInteger(MediaFormat.KEY_BIT_RATE, bitRate)
                if (codecMime == MediaFormat.MIMETYPE_AUDIO_AAC) {
                    setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC)
                }
                setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 16384)
            }

            codec = MediaCodec.createEncoderByType(codecMime)
            codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
            codec.start()

            muxer = MediaMuxer(tempFile.absolutePath, muxerFormat)
            var audioTrackIndex = -1
            var muxerStarted = false
            var sampleWritten = false
            var muxerStoppedCleanly = false

            val bufferInfo = MediaCodec.BufferInfo()
            var pcmOffset = 0
            var totalSamplesFed = 0L
            var inputEndOfStream = false
            var attempts = 0
            var eosRetries = 0
            val maxAttempts = 2500 // Prevents infinite loop

            while (attempts++ < maxAttempts) {
                // 1. Feed input buffers with monotonic sample-derived PTS
                if (!inputEndOfStream) {
                    val inputBufIdx = codec.dequeueInputBuffer(5000L)
                    if (inputBufIdx >= 0) {
                        val inputBuf = codec.getInputBuffer(inputBufIdx)
                        inputBuf?.clear()
                        val rawCopy = Math.min(inputBuf?.remaining() ?: 0, pcmLength - pcmOffset)
                        val bytesToCopy = rawCopy and 1.inv() // 16-bit PCM alignment
                        val presentationTimeUs = (totalSamplesFed * 1_000_000L) / sampleRate
                        if (bytesToCopy > 0 && inputBuf != null) {
                            inputBuf.put(pcmBytes, pcmOffset, bytesToCopy)
                            pcmOffset += bytesToCopy
                            totalSamplesFed += (bytesToCopy / 2).toLong()
                        }

                        if (pcmOffset >= pcmLength) {
                            inputEndOfStream = true
                            codec.queueInputBuffer(
                                inputBufIdx,
                                0,
                                bytesToCopy,
                                presentationTimeUs,
                                MediaCodec.BUFFER_FLAG_END_OF_STREAM
                            )
                        } else {
                            codec.queueInputBuffer(
                                inputBufIdx,
                                0,
                                bytesToCopy,
                                presentationTimeUs,
                                0
                            )
                        }
                    }
                }

                // 2. Drain output buffers
                val outputBufIdx = codec.dequeueOutputBuffer(bufferInfo, 5000L)
                if (outputBufIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    if (!muxerStarted) {
                        val newFormat = codec.outputFormat
                        audioTrackIndex = muxer.addTrack(newFormat)
                        muxer.start()
                        muxerStarted = true
                    }
                } else if (outputBufIdx >= 0) {
                    val encodedData = codec.getOutputBuffer(outputBufIdx)
                    if (encodedData != null && (bufferInfo.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG) == 0) {
                        if (bufferInfo.size != 0 && muxerStarted) {
                            encodedData.position(bufferInfo.offset)
                            encodedData.limit(bufferInfo.offset + bufferInfo.size)
                            muxer.writeSampleData(audioTrackIndex, encodedData, bufferInfo)
                            sampleWritten = true
                        }
                    }

                    codec.releaseOutputBuffer(outputBufIdx, false)

                    if ((bufferInfo.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
                        break
                    }
                } else if (outputBufIdx == MediaCodec.INFO_TRY_AGAIN_LATER) {
                    if (inputEndOfStream) {
                        eosRetries++
                        if (eosRetries >= 100) { // ~500ms EOS flush timeout
                            break
                        }
                    }
                }
            }

            if (muxerStarted) {
                try {
                    muxer.stop()
                    muxerStoppedCleanly = sampleWritten
                } catch (e: Exception) {
                    Log.w(TAG, "MediaMuxer stop failed ($outputMime): ${e.message}")
                }
            }

            if (muxerStoppedCleanly && tempFile.exists() && tempFile.length() > 0) {
                val bytes = tempFile.readBytes()
                return EncodedChunk(bytes, outputMime)
            }
            return null
        } finally {
            try { codec?.stop() } catch (_: Exception) {}
            try { codec?.release() } catch (_: Exception) {}
            try { muxer?.release() } catch (_: Exception) {}
            try { tempFile?.delete() } catch (_: Exception) {}
        }
    }

    fun stopSafeWalk() {
        clearSafeWalkState()
        isServiceRunning = false

        val completingJourneyId = journeyId
        // Clear walk state immediately so subsequent sessions never inherit stale route data
        journeyId = ""
        destLat = 0.0
        destLng = 0.0
        destName = "Destination"
        totalDistanceMeters = 0.0
        lastRoadRouteDistanceMeters = -1.0
        lastRoadRouteEtaSecs = -1.0
        lastRoadRouteTimestamp = 0L
        lastLocationAccuracy = Float.MAX_VALUE
        lastGpsFixTimestamp = 0L

        // Inform backend natively that journey is completed/stopped
        val tokenAtStop = authToken
        if (completingJourneyId.isNotEmpty()) {
            try {
                val token = getStoredAuthToken()
                val encodedJourneyId = Uri.encode(completingJourneyId)
                val reqBuilder = Request.Builder()
                    .url("${apiBaseUrl()}/journeys/$encodedJourneyId/complete")
                    .patch("{}".toRequestBody("application/json; charset=utf-8".toMediaType()))
                if (token.isNotEmpty()) {
                    reqBuilder.header("Authorization", "Bearer $token")
                }
                httpClient.newCall(reqBuilder.build()).enqueue(object : Callback {
                    override fun onFailure(call: Call, e: IOException) {
                        Log.w(TAG, "Error notifying journey completion: ${e.message}")
                    }
                    override fun onResponse(call: Call, response: Response) {
                        response.use {
                            if (!it.isSuccessful) {
                                Log.w(TAG, "Journey completion returned HTTP ${it.code}")
                            }
                        }
                    }
                })
            } catch (e: Exception) {
                Log.w(TAG, "Error notifying journey completion: ${e.message}")
            }
        }

        if (!isRecordingAudio) {
            // Only clear in-memory token on stopping Safe Walk; keep Keystore token for Guard Mode / Widget / Tile
            if (authToken == tokenAtStop) authToken = ""
        }

        stopLocationUpdates()

        try {
            wakeLock?.let { if (it.isHeld) it.release() }
        } catch (_: Exception) {}
        wakeLock = null

        scheduleCheckStopService()
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        Log.i(TAG, "Task removed; keeping active foreground SafeWalk/SOS running (walk=$isServiceRunning, audio=$isRecordingAudio)")
        super.onTaskRemoved(rootIntent)
    }

    override fun onLocationChanged(location: Location) {
        val now = System.currentTimeMillis()
        val isGps = location.provider == LocationManager.GPS_PROVIDER
        val isNetwork = location.provider == LocationManager.NETWORK_PROVIDER
        val hasRecentGps = (now - lastGpsFixTimestamp) < 15_000L
        val newAccuracy = if (location.hasAccuracy()) location.accuracy else Float.MAX_VALUE

        if (isNetwork && hasRecentGps && (!location.hasAccuracy() || newAccuracy > lastLocationAccuracy)) {
            Log.d(TAG, "Ignoring coarser NETWORK_PROVIDER fix (acc=$newAccuracy m vs GPS acc=$lastLocationAccuracy m)")
            return
        }

        if (isGps) {
            lastGpsFixTimestamp = now
            lastLocationAccuracy = newAccuracy
        } else if (!hasRecentGps || newAccuracy <= lastLocationAccuracy) {
            lastLocationAccuracy = newAccuracy
        }

        updateProgress(location.latitude, location.longitude)
        evaluateAdaptiveSampling(location, now)
        postLocationNatively(
            location.latitude,
            location.longitude,
            if (location.hasSpeed()) location.speed else null,
            getBatteryPercentage()
        )
    }

    override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
    override fun onProviderEnabled(provider: String) {}
    override fun onProviderDisabled(provider: String) {}

    override fun onDestroy() {
        isServiceRunning = false
        isServiceAlive = false
        if (activeInstance?.get() === this) {
            activeInstance = null
        }
        stopAudioThreadOnly()
        stopLocationUpdates()
        try {
            wakeLock?.let { if (it.isHeld) it.release() }
        } catch (_: Exception) {}
        wakeLock = null
        mainHandler.removeCallbacksAndMessages(null)
        for (wl in activeAudioWakeLocks) {
            try {
                if (wl.isHeld) wl.release()
            } catch (_: Exception) {}
        }
        activeAudioWakeLocks.clear()
        // In-flight upload wake locks (activeUploadWakeLocks) are released by their uploadTask
        // finally block (with a 120s OS safety timeout) so active uploads are not killed mid-flight.
        try {
            retryExecutor.shutdownNow()
        } catch (_: Exception) {}
        try {
            audioEncoderExecutor.shutdown()
        } catch (_: Exception) {}
        try {
            audioUploadExecutor.shutdown()
        } catch (_: Exception) {}
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null
}
