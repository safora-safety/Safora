package com.mobile

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.location.Location
import android.location.LocationManager
import android.media.AudioAttributes
import android.os.BatteryManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.Settings
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.util.Locale
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference

/**
 * TRG-1 / TRK-8: Standalone Kotlin SOS sender requiring zero React Native JS bridge.
 * Debounced (3s monotonic) with a timed PARTIAL_WAKE_LOCK so Doze / widget cold starts
 * cannot kill the SOS HTTP call mid-flight.
 */
object NativeSosSender {
    private const val TAG = "NativeSosSender"
    private const val DEBOUNCE_MS = 3000L
    private const val WAKELOCK_TIMEOUT_MS = 90_000L
    private const val MAX_STALE_LOCATION_AGE_MS = 15L * 60L * 1000L
    private const val MAX_FALLBACK_LOCATION_AGE_MS = 30L * 60L * 1000L
    private const val FAILURE_CHANNEL_ID = "emergency_sos"
    private const val FAILURE_NOTIFICATION_ID = 9003
    private const val LEGACY_CHANNEL_ID_SOS_STATUS = "sos_status"
    private const val LEGACY_CHANNEL_ID_SOS_STATUS_V2 = "sos_audio_prompt_headsup_v2"
    private const val CHANNEL_ID_SOS_STATUS = "sos_audio_prompt_headsup_v3"
    private const val AUDIO_PROMPT_NOTIFICATION_ID = 9004
    private const val AUDIO_PROMPT_REQUEST_CODE = 904
    private const val RETRY_PREFS_NAME = "safora_native_sos_retry_queue"
    private const val KEY_PENDING_SOS_QUEUE = "pending_sos_requests"
    private const val KEY_PENDING_SMS_QUEUE = "pending_sms_status_callbacks"
    private const val KEY_LAST_ALERT_ID = "last_alert_id"
    private const val MAX_QUEUED_SOS = 10
    private const val MAX_QUEUED_SMS_BATCHES = 20
    private const val MAX_RETRY_AGE_MS = 24L * 60L * 60L * 1000L

    private val lastTriggerElapsedMs = AtomicLong(0L)
    private val lastTriggerInFlight = AtomicBoolean(false)
    private val callbackLock = Any()
    private val inFlightCallbacks = ArrayList<(Boolean, String) -> Unit>()
    @Volatile
    private var lastTriggerOk = false
    @Volatile
    private var lastTriggerLabel = "Sending..."
    @Volatile
    private var legacyChannelsCleaned = false
    private val lastAlertId = AtomicReference<String?>(null)
    private val mainHandler = Handler(Looper.getMainLooper())
    private val fallbackLock = Any()
    private var pendingFallbackRunnable: Runnable? = null
    private val fallbackGeneration = AtomicLong(0L)
    private val retryQueueLock = Any()
    private val executor = Executors.newSingleThreadExecutor()
    private val retryFlushExecutor = Executors.newSingleThreadExecutor()

    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .build()

    fun triggerFromBackground(
        context: Context,
        triggerSource: String = "lockscreen_notification",
        onComplete: ((ok: Boolean, statusLabel: String) -> Unit)? = null,
    ) {
        val now = SystemClock.elapsedRealtime()
        val isDebounced: Boolean
        var debouncedOk = false
        var debouncedLabel = ""
        synchronized(callbackLock) {
            val prev = lastTriggerElapsedMs.get()
            if (prev > 0L && now - prev < DEBOUNCE_MS) {
                isDebounced = true
                if (lastTriggerInFlight.get()) {
                    if (onComplete != null) {
                        inFlightCallbacks.add(onComplete)
                    }
                    Log.d(TAG, "Coalescing debounced trigger ($triggerSource) onto in-flight request")
                    return
                }
                debouncedOk = lastTriggerOk
                debouncedLabel = lastTriggerLabel
            } else {
                lastTriggerElapsedMs.set(now)
                lastTriggerInFlight.set(true)
                lastTriggerOk = false
                lastTriggerLabel = "Sending..."
                if (onComplete != null) {
                    inFlightCallbacks.add(onComplete)
                }
                isDebounced = false
            }
        }
        if (isDebounced) {
            Log.d(TAG, "Ignoring debounced trigger ($triggerSource)")
            onComplete?.invoke(debouncedOk, debouncedLabel)
            return
        }

        val notifyDone: (Boolean, String) -> Unit = { ok, label ->
            val callbacksToInvoke: List<(Boolean, String) -> Unit>
            synchronized(callbackLock) {
                lastTriggerOk = ok
                lastTriggerLabel = label
                lastTriggerInFlight.set(false)
                callbacksToInvoke = ArrayList(inFlightCallbacks)
                inFlightCallbacks.clear()
            }
            for (cb in callbacksToInvoke) {
                try {
                    cb(ok, label)
                } catch (e: Exception) {
                    Log.w(TAG, "SOS completion callback error: ${e.message}")
                }
            }
        }

        val appCtx = context.applicationContext
        val wakeLock = acquireWakeLock(appCtx)

        executor.execute {
            try {
                val loc = getBestRecentLocation(appCtx)
                val lat = loc?.latitude ?: 0.0
                val lng = loc?.longitude ?: 0.0
                val battery = getBatteryPercentage(appCtx)
                val userName = SecureTokenStore.getUserName(appCtx).take(30)
                val token = SecureTokenStore.getToken(appCtx)
                val apiBase = SecureTokenStore.getApiBaseUrl(appCtx)
                val contacts = try {
                    JSONArray(SecureTokenStore.getContactsJson(appCtx))
                } catch (_: Exception) {
                    JSONArray()
                }

                val hasSmsTarget = FlavorCapabilities.SMS_SUPPORTED && contacts.length() > 0
                if (token.isBlank() && !hasSmsTarget) {
                    Log.w(TAG, "No token and no emergency contacts configured")
                    showFailureNotification(
                        appCtx,
                        "SOS Not Configured",
                        "Sign in to Safora and add guardians to enable lock-screen SOS.",
                    )
                    notifyDone(false, "Sign In")
                    return@execute
                }

                // Haptic buzz only once we actually have a channel to dispatch on
                vibrateConfirm(appCtx)

                // 1. Fire SMS in parallel on APK flavor (works offline!)
                val smsHolder = arrayOfNulls<JSONArray>(1)
                if (hasSmsTarget) {
                    // Place Maps URL BEFORE optional metadata so multipart truncation can never clip coordinates
                    val mapPart = if (loc != null) {
                        val latStr = String.format(Locale.US, "%.5f", lat)
                        val lngStr = String.format(Locale.US, "%.5f", lng)
                        "https://maps.google.com/?q=$latStr,$lngStr"
                    } else {
                        "Loc unavailable"
                    }
                    val batteryPart = if (battery != null) " Bat $battery%." else ""
                    val smsText = "$userName SOS! $mapPart$batteryPart"
                    FlavorCapabilities.sendEmergencySms(
                        appCtx,
                        smsText,
                        contacts,
                        SecureTokenStore.getSmsSubscriptionId(appCtx),
                    ) { results ->
                        smsHolder[0] = results
                    }
                }

                val smsResults = smsHolder[0]
                val anySmsQueued = hasAnyStatus(smsResults, "queued") || hasAnyStatus(smsResults, "sent")

                // 2. POST /api/sos using Keystore token (no JS bridge needed)
                if (token.isBlank()) {
                    Log.w(TAG, "No auth token stored for native SOS POST")
                    if (!anySmsQueued) {
                        showFailureNotification(
                            appCtx,
                            "SOS Needs Sign-In",
                            "Please open Safora to sign in and send an SOS alert.",
                        )
                    }
                    notifyDone(anySmsQueued, if (anySmsQueued) "SMS Sent" else "Open App")
                    return@execute
                }

                val effectiveSource = triggerSource.ifBlank { "lockscreen_notification" }
                val clientAlertId = UUID.randomUUID().toString()
                val payload = JSONObject().apply {
                    put("latitude", lat)
                    put("longitude", lng)
                    if (loc != null) {
                        put("accuracy", loc.accuracy.toDouble())
                    } else {
                        put("location_unavailable", true)
                    }
                    if (battery != null) put("battery_percentage", battery)
                    put("source", effectiveSource)
                    put("client_alert_id", clientAlertId)
                }

                var activeToken = token
                var (httpCode, bodyStr) = postSosWithSingleRetry(apiBase, activeToken, payload.toString())
                if (httpCode == 401) {
                    when (val refreshed = NativeAuthRefresher.refreshAccessTokenSync(appCtx, apiBase, activeToken)) {
                        is NativeAuthRefresher.RefreshResult.Success -> {
                            activeToken = refreshed.token
                            val retryRes = postSosWithSingleRetry(apiBase, activeToken, payload.toString())
                            httpCode = retryRes.first
                            bodyStr = retryRes.second
                        }
                        NativeAuthRefresher.RefreshResult.TransientFailure -> {
                            Log.w(TAG, "Token refresh transiently failed during native SOS POST; queueing for retry")
                            enqueuePendingSos(appCtx, payload, smsResults)
                            if (!anySmsQueued) {
                                showFailureNotification(
                                    appCtx,
                                    "SOS Alert Failed",
                                    "Could not reach Safora servers. Saved for retry — tap to open the app or call 112.",
                                )
                            }
                            notifyDone(anySmsQueued, if (anySmsQueued) "SMS Sent" else "Open App")
                            return@execute
                        }
                        NativeAuthRefresher.RefreshResult.Rejected -> {
                            // Refresh token missing/expired/revoked; tokens cleared by NativeAuthRefresher
                        }
                    }
                }
                if (httpCode !in 200..299) {
                    Log.w(TAG, "Native SOS POST failed HTTP $httpCode (source=$effectiveSource)")
                    val retryable = isRetryableStatus(httpCode)
                    if (retryable) {
                        enqueuePendingSos(appCtx, payload, smsResults)
                    }
                    if (httpCode == 401) {
                        SecureTokenStore.clearTokenIfMatches(appCtx, activeToken)
                        if (SafeWalkService.latestAuthToken == activeToken) {
                            SafeWalkService.latestAuthToken = ""
                        }
                        showFailureNotification(
                            appCtx,
                            "SOS Could Not Reach Server",
                            if (anySmsQueued) {
                                "SMS was sent, but your session expired. Tap to sign in."
                            } else {
                                "Your session expired. Tap to open Safora and trigger SOS."
                            },
                        )
                    } else if (!anySmsQueued) {
                        showFailureNotification(
                            appCtx,
                            "SOS Alert Failed",
                            if (retryable) {
                                "Could not reach Safora servers. Saved for retry — tap to open the app or call 112."
                            } else {
                                "Could not reach Safora servers. Tap to open the app or call 112."
                            },
                        )
                    }
                    notifyDone(anySmsQueued, if (anySmsQueued) "SMS Sent" else "Open App")
                    return@execute
                }

                val json = try { JSONObject(bodyStr) } catch (_: Exception) { JSONObject() }
                val alertObj = json.optJSONObject("alert")
                val alertId = if (alertObj != null && !alertObj.isNull("id")) {
                    alertObj.opt("id")?.toString()
                } else {
                    null
                }
                Log.i(TAG, "Native SOS dispatched via $effectiveSource (alertId=$alertId, clientAlertId=$clientAlertId, locAvailable=${loc != null})")

                if (!alertId.isNullOrBlank()) {
                    setLastAlertId(appCtx, alertId)
                    // 3. Report queued SMS delivery rows + flush any carrier callbacks that beat the HTTP response
                    var skipPendingSmsFlush = false
                    if (smsResults != null && smsResults.length() > 0) {
                        var smsCode = postSmsStatusSync(apiBase, activeToken, alertId, smsResults)
                        if (smsCode == 401) {
                            when (val refreshed = NativeAuthRefresher.refreshAccessTokenSync(appCtx, apiBase, activeToken)) {
                                is NativeAuthRefresher.RefreshResult.Success -> {
                                    activeToken = refreshed.token
                                    smsCode = postSmsStatusSync(apiBase, activeToken, alertId, smsResults)
                                    if (smsCode == 401) {
                                        skipPendingSmsFlush = true
                                    }
                                }
                                NativeAuthRefresher.RefreshResult.TransientFailure -> {
                                    smsCode = -1
                                    skipPendingSmsFlush = true
                                }
                                NativeAuthRefresher.RefreshResult.Rejected -> {
                                    skipPendingSmsFlush = true
                                }
                            }
                        }
                        if (isRetryableStatus(smsCode)) {
                            enqueuePendingSms(appCtx, alertId, smsResults)
                        }
                    }
                    if (!skipPendingSmsFlush) {
                        activeToken = flushPendingSmsOutcomes(appCtx, apiBase, activeToken, alertId)
                    }

                    // 4. TRG-6: Try to start ambient audio capture automatically only when exempt from
                    // Android 12+ background FGS restrictions (pre-S, app foreground, or SafeWalkService alive).
                    // Otherwise post the tap-to-record notification directly to avoid ForegroundServiceDidNotStartInTimeException.
                    val hasMicPermission = ContextCompat.checkSelfPermission(
                        appCtx,
                        Manifest.permission.RECORD_AUDIO,
                    ) == PackageManager.PERMISSION_GRANTED
                    if (hasMicPermission) {
                        val audioIntent = Intent(appCtx, SafeWalkService::class.java).apply {
                            action = SafeWalkService.ACTION_RECORD_AUDIO
                            putExtra(SafeWalkService.EXTRA_ALERT_ID, alertId)
                            putExtra(SafeWalkService.EXTRA_AUTH_TOKEN, activeToken)
                            putExtra(SafeWalkService.EXTRA_FALLBACK_PROMPT_ON_FAIL, true)
                        }
                        val canStartMicFgs = Build.VERSION.SDK_INT < Build.VERSION_CODES.S ||
                            MainApplication.isMainActivityResumed ||
                            SafeWalkService.isServiceAlive
                        if (!canStartMicFgs) {
                            Log.i(TAG, "Skipping background mic FGS start for source=$effectiveSource on API ${Build.VERSION.SDK_INT}; posting full-screen tap-to-record notification")
                            val balExempt = effectiveSource == "volume_pattern" || effectiveSource == "accessibility_button"
                            showTapToRecordAudioNotification(appCtx, alertId, allowDirectFromBackground = balExempt)
                        } else {
                            try {
                                if (SafeWalkService.isServiceAlive) {
                                    appCtx.startService(audioIntent)
                                } else {
                                    ContextCompat.startForegroundService(appCtx, audioIntent)
                                }
                                Log.i(TAG, "Requested automatic audio capture for alertId=$alertId (serviceAlive=${SafeWalkService.isServiceAlive})")
                            } catch (e: IllegalStateException) {
                                Log.w(TAG, "Auto audio start blocked by OS (${e.message}); falling back to tap notification")
                                showTapToRecordAudioNotification(appCtx, alertId)
                            } catch (e: Exception) {
                                Log.w(TAG, "Auto audio start failed (${e.message}); falling back to tap notification")
                                showTapToRecordAudioNotification(appCtx, alertId)
                            }
                        }
                    }
                } else {
                    activeToken = flushPendingSmsOutcomes(appCtx, apiBase, activeToken, null)
                }

                // 5. Best-effort flush of previously failed SOS requests on dedicated executor so live SOS never stalls
                val flushToken = activeToken
                val flushWakeLock = acquireWakeLock(appCtx)
                try {
                    retryFlushExecutor.execute {
                        try {
                            flushPendingSosQueue(appCtx, apiBase, flushToken)
                        } finally {
                            releaseWakeLock(flushWakeLock)
                        }
                    }
                } catch (e: RejectedExecutionException) {
                    releaseWakeLock(flushWakeLock)
                    Log.w(TAG, "Retry flush executor rejected task: ${e.message}")
                }

                notifyDone(true, "SOS Sent")
            } catch (e: Exception) {
                Log.w(TAG, "NativeSosSender error: ${e.message}")
                showFailureNotification(
                    appCtx,
                    "SOS Alert Failed",
                    "Unexpected error dispatching SOS. Tap to open Safora or call 112.",
                )
                notifyDone(false, "Open App")
            } finally {
                releaseWakeLock(wakeLock)
            }
        }
    }

    /**
     * Legacy helper retained for backward compatibility; no longer invoked since
     * on-device SEND_SMS / SmsSentReceiver were removed.
     */
    fun reportSmsOutcomeAsync(
        context: Context,
        results: JSONArray,
        onDone: (() -> Unit)? = null,
    ) {
        val appCtx = context.applicationContext
        val wakeLock = acquireWakeLock(appCtx)
        retryFlushExecutor.execute {
            try {
                val alertId = getLastAlertId(appCtx)
                var activeToken = SecureTokenStore.getToken(appCtx)
                val apiBase = SecureTokenStore.getApiBaseUrl(appCtx)
                if (alertId.isNullOrBlank() || activeToken.isBlank()) {
                    enqueuePendingSms(appCtx, alertId, results)
                    return@execute
                }
                var code = postSmsStatusSync(apiBase, activeToken, alertId, results)
                if (code == 401) {
                    when (val refreshed = NativeAuthRefresher.refreshAccessTokenSync(appCtx, apiBase, activeToken)) {
                        is NativeAuthRefresher.RefreshResult.Success -> {
                            activeToken = refreshed.token
                            code = postSmsStatusSync(apiBase, activeToken, alertId, results)
                        }
                        NativeAuthRefresher.RefreshResult.TransientFailure -> code = -1
                        NativeAuthRefresher.RefreshResult.Rejected -> {
                            // Refresh token missing/rejected; tokens cleared
                        }
                    }
                }
                if (isRetryableStatus(code)) {
                    enqueuePendingSms(appCtx, alertId, results)
                } else if (code in 200..299) {
                    activeToken = flushPendingSmsOutcomes(appCtx, apiBase, activeToken, alertId)
                    flushPendingSosQueue(appCtx, apiBase, activeToken)
                }
            } finally {
                releaseWakeLock(wakeLock)
                onDone?.invoke()
            }
        }
    }

    internal fun clearRetryQueue(context: Context) {
        lastAlertId.set(null)
        synchronized(retryQueueLock) {
            context.getSharedPreferences(RETRY_PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .clear()
                .commit()
        }
    }

    private fun isAppProcessForeground(): Boolean {
        return MainApplication.isMainActivityResumed
    }

    private fun isRetryableStatus(code: Int): Boolean {
        return code == -1 || code == 408 || code == 429 || code >= 500
    }

    private fun setLastAlertId(context: Context, alertId: String) {
        synchronized(retryQueueLock) {
            lastAlertId.set(alertId)
            context.getSharedPreferences(RETRY_PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putString(KEY_LAST_ALERT_ID, alertId)
                .commit()
        }
    }

    private fun getLastAlertId(context: Context): String? {
        val mem = lastAlertId.get()
        if (!mem.isNullOrBlank()) return mem
        val stored = synchronized(retryQueueLock) {
            context.getSharedPreferences(RETRY_PREFS_NAME, Context.MODE_PRIVATE)
                .getString(KEY_LAST_ALERT_ID, null)
        }
        if (!stored.isNullOrBlank()) {
            lastAlertId.compareAndSet(null, stored)
        }
        return stored
    }

    private fun readQueue(context: Context, key: String): JSONArray {
        val raw = context.getSharedPreferences(RETRY_PREFS_NAME, Context.MODE_PRIVATE)
            .getString(key, null) ?: return JSONArray()
        return try {
            JSONArray(raw)
        } catch (_: Exception) {
            JSONArray()
        }
    }

    private fun writeQueue(context: Context, key: String, queue: JSONArray) {
        val editor = context.getSharedPreferences(RETRY_PREFS_NAME, Context.MODE_PRIVATE).edit()
        if (queue.length() == 0) {
            editor.remove(key)
        } else {
            editor.putString(key, queue.toString())
        }
        editor.commit()
    }

    private fun pruneAndCap(queue: JSONArray, maxItems: Int): JSONArray {
        val cutoff = System.currentTimeMillis() - MAX_RETRY_AGE_MS
        val fresh = ArrayList<JSONObject>()
        for (i in 0 until queue.length()) {
            val item = queue.optJSONObject(i) ?: continue
            val queuedAt = item.optLong("queuedAt", 0L)
            if (queuedAt <= 0L || queuedAt >= cutoff) {
                fresh.add(item)
            }
        }
        val startIdx = if (fresh.size > maxItems) fresh.size - maxItems else 0
        val out = JSONArray()
        for (i in startIdx until fresh.size) {
            out.put(fresh[i])
        }
        return out
    }

    private fun enqueuePendingSos(context: Context, payload: JSONObject, smsResults: JSONArray?) {
        synchronized(retryQueueLock) {
            val queue = readQueue(context, KEY_PENDING_SOS_QUEUE)
            val entry = JSONObject().apply {
                put("payload", payload)
                put("queuedAt", System.currentTimeMillis())
                if (smsResults != null && smsResults.length() > 0) {
                    put("smsResults", smsResults)
                }
            }
            queue.put(entry)
            writeQueue(context, KEY_PENDING_SOS_QUEUE, pruneAndCap(queue, MAX_QUEUED_SOS))
        }
    }

    private fun enqueuePendingSms(context: Context, alertId: String?, results: JSONArray) {
        if (results.length() == 0) return
        synchronized(retryQueueLock) {
            val queue = readQueue(context, KEY_PENDING_SMS_QUEUE)
            val entry = JSONObject().apply {
                if (!alertId.isNullOrBlank()) put("alertId", alertId)
                put("results", results)
                put("queuedAt", System.currentTimeMillis())
            }
            queue.put(entry)
            writeQueue(context, KEY_PENDING_SMS_QUEUE, pruneAndCap(queue, MAX_QUEUED_SMS_BATCHES))
        }
    }

    private fun flushPendingSosQueue(context: Context, apiBase: String, initialToken: String): String {
        var currentToken = initialToken
        if (currentToken.isBlank()) return currentToken
        val snapshot = synchronized(retryQueueLock) {
            val raw = pruneAndCap(readQueue(context, KEY_PENDING_SOS_QUEUE), MAX_QUEUED_SOS)
            writeQueue(context, KEY_PENDING_SOS_QUEUE, raw)
            raw
        }
        if (snapshot.length() == 0) return currentToken

        val remaining = JSONArray()
        var stopSending = false
        var refreshedOnce = false
        for (i in 0 until snapshot.length()) {
            val entry = snapshot.optJSONObject(i) ?: continue
            if (stopSending) {
                remaining.put(entry)
                continue
            }
            val payload = entry.optJSONObject("payload") ?: continue
            if (payload.optString("client_alert_id", "").isBlank()) {
                payload.put("client_alert_id", UUID.randomUUID().toString())
            }
            var (code, bodyStr) = postSosSingleAttempt(apiBase, currentToken, payload.toString())
            if (code == 401 && !refreshedOnce) {
                refreshedOnce = true
                when (val refreshed = NativeAuthRefresher.refreshAccessTokenSync(context, apiBase, currentToken)) {
                    is NativeAuthRefresher.RefreshResult.Success -> {
                        currentToken = refreshed.token
                        val retryRes = postSosSingleAttempt(apiBase, currentToken, payload.toString())
                        code = retryRes.first
                        bodyStr = retryRes.second
                    }
                    NativeAuthRefresher.RefreshResult.TransientFailure -> {
                        remaining.put(entry)
                        stopSending = true
                        continue
                    }
                    NativeAuthRefresher.RefreshResult.Rejected -> {
                        remaining.put(entry)
                        stopSending = true
                        continue
                    }
                }
            }
            when {
                code in 200..299 -> {
                    val json = try { JSONObject(bodyStr) } catch (_: Exception) { JSONObject() }
                    val alertObj = json.optJSONObject("alert")
                    val retryAlertId = if (alertObj != null && !alertObj.isNull("id")) {
                        alertObj.opt("id")?.toString()
                    } else {
                        null
                    }
                    Log.i(TAG, "Flushed queued native SOS (alertId=$retryAlertId)")
                    val smsResults = entry.optJSONArray("smsResults")
                    if (!retryAlertId.isNullOrBlank() && smsResults != null && smsResults.length() > 0) {
                        var smsCode = postSmsStatusSync(apiBase, currentToken, retryAlertId, smsResults)
                        if (smsCode == 401 && !refreshedOnce) {
                            refreshedOnce = true
                            when (val refreshed = NativeAuthRefresher.refreshAccessTokenSync(context, apiBase, currentToken)) {
                                is NativeAuthRefresher.RefreshResult.Success -> {
                                    currentToken = refreshed.token
                                    smsCode = postSmsStatusSync(apiBase, currentToken, retryAlertId, smsResults)
                                }
                                NativeAuthRefresher.RefreshResult.TransientFailure -> smsCode = -1
                                NativeAuthRefresher.RefreshResult.Rejected -> {}
                            }
                        }
                        if (isRetryableStatus(smsCode)) {
                            enqueuePendingSms(context, retryAlertId, smsResults)
                        }
                    }
                }
                isRetryableStatus(code) -> {
                    remaining.put(entry)
                    if (code == -1) stopSending = true
                }
                code == 401 -> {
                    remaining.put(entry)
                    stopSending = true
                }
                else -> {
                    Log.w(TAG, "Dropping non-retryable queued SOS (HTTP $code)")
                }
            }
        }
        synchronized(retryQueueLock) {
            writeQueue(context, KEY_PENDING_SOS_QUEUE, pruneAndCap(remaining, MAX_QUEUED_SOS))
        }
        return currentToken
    }

    private fun flushPendingSmsOutcomes(
        context: Context,
        apiBase: String,
        initialToken: String,
        fallbackAlertId: String?,
    ): String {
        var currentToken = initialToken
        if (currentToken.isBlank()) return currentToken
        val snapshot = synchronized(retryQueueLock) {
            val raw = pruneAndCap(readQueue(context, KEY_PENDING_SMS_QUEUE), MAX_QUEUED_SMS_BATCHES)
            writeQueue(context, KEY_PENDING_SMS_QUEUE, raw)
            raw
        }
        if (snapshot.length() == 0) return currentToken

        val remaining = JSONArray()
        var stopSending = false
        var refreshedOnce = false
        for (i in 0 until snapshot.length()) {
            val entry = snapshot.optJSONObject(i) ?: continue
            if (stopSending) {
                remaining.put(entry)
                continue
            }
            val results = entry.optJSONArray("results") ?: continue
            if (results.length() == 0) continue
            val targetAlertId = entry.optString("alertId", "").ifBlank { fallbackAlertId.orEmpty() }
            if (targetAlertId.isBlank()) {
                remaining.put(entry)
                continue
            }
            var code = postSmsStatusSync(apiBase, currentToken, targetAlertId, results)
            if (code == 401 && !refreshedOnce) {
                refreshedOnce = true
                when (val refreshed = NativeAuthRefresher.refreshAccessTokenSync(context, apiBase, currentToken)) {
                    is NativeAuthRefresher.RefreshResult.Success -> {
                        currentToken = refreshed.token
                        code = postSmsStatusSync(apiBase, currentToken, targetAlertId, results)
                    }
                    NativeAuthRefresher.RefreshResult.TransientFailure, NativeAuthRefresher.RefreshResult.Rejected -> {
                        entry.put("alertId", targetAlertId)
                        remaining.put(entry)
                        stopSending = true
                        continue
                    }
                }
            }
            when {
                code in 200..299 -> {
                    Log.i(TAG, "Flushed queued SMS status callback (alertId=$targetAlertId)")
                }
                isRetryableStatus(code) -> {
                    entry.put("alertId", targetAlertId)
                    remaining.put(entry)
                    if (code == -1) stopSending = true
                }
                code == 401 -> {
                    entry.put("alertId", targetAlertId)
                    remaining.put(entry)
                    stopSending = true
                }
                else -> {
                    Log.w(TAG, "Dropping non-retryable queued SMS status (HTTP $code)")
                }
            }
        }
        synchronized(retryQueueLock) {
            writeQueue(context, KEY_PENDING_SMS_QUEUE, pruneAndCap(remaining, MAX_QUEUED_SMS_BATCHES))
        }
        return currentToken
    }

    private fun postSosSingleAttempt(
        apiBase: String,
        token: String,
        bodyJson: String,
    ): Pair<Int, String> {
        val req = Request.Builder()
            .url("$apiBase/sos")
            .addHeader("Authorization", "Bearer $token")
            .addHeader("Content-Type", "application/json")
            .post(bodyJson.toRequestBody("application/json".toMediaType()))
            .build()
        return try {
            httpClient.newCall(req).execute().use { resp ->
                resp.code to resp.body?.string().orEmpty()
            }
        } catch (e: IOException) {
            Log.w(TAG, "Network error posting SOS: ${e.message}")
            -1 to ""
        }
    }

    private fun postSosWithSingleRetry(
        apiBase: String,
        token: String,
        bodyJson: String,
    ): Pair<Int, String> {
        for (attempt in 0..1) {
            val result = postSosSingleAttempt(apiBase, token, bodyJson)
            val code = result.first
            if (code in 200..299 || (code in 400..499 && code != 408 && code != 429) || attempt == 1) {
                return result
            }
            Log.w(TAG, "Transient SOS POST failure (code=$code), retrying once")
            try {
                Thread.sleep(1500L)
            } catch (_: InterruptedException) {
                break
            }
        }
        return -1 to ""
    }

    private fun postSmsStatusSync(
        apiBase: String,
        token: String,
        alertId: String,
        results: JSONArray,
    ): Int {
        return try {
            val body = JSONObject().apply { put("results", results) }
            val req = Request.Builder()
                .url("$apiBase/sos/$alertId/sms-status")
                .addHeader("Authorization", "Bearer $token")
                .addHeader("Content-Type", "application/json")
                .post(body.toString().toRequestBody("application/json".toMediaType()))
                .build()
            httpClient.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) {
                    Log.w(TAG, "sms-status returned HTTP ${resp.code}")
                }
                resp.code
            }
        } catch (e: Exception) {
            Log.w(TAG, "Failed reporting SMS status: ${e.message}")
            -1
        }
    }

    private fun hasAnyStatus(arr: JSONArray?, status: String): Boolean {
        if (arr == null) return false
        for (i in 0 until arr.length()) {
            if (arr.optJSONObject(i)?.optString("status") == status) return true
        }
        return false
    }

    private fun getBestRecentLocation(context: Context): Location? {
        val hasFine = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.ACCESS_FINE_LOCATION,
        ) == PackageManager.PERMISSION_GRANTED
        val hasCoarse = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.ACCESS_COARSE_LOCATION,
        ) == PackageManager.PERMISSION_GRANTED
        if (!hasFine && !hasCoarse) return null

        val lm = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return null
        val providers = listOf(
            LocationManager.GPS_PROVIDER,
            LocationManager.NETWORK_PROVIDER,
            LocationManager.PASSIVE_PROVIDER,
        )
        val now = System.currentTimeMillis()
        var bestRecent: Location? = null
        var bestAny: Location? = null
        for (p in providers) {
            try {
                val loc = lm.getLastKnownLocation(p) ?: continue
                val ageMs = now - loc.time
                if (ageMs <= MAX_FALLBACK_LOCATION_AGE_MS && (bestAny == null || loc.time > bestAny.time)) {
                    bestAny = loc
                }
                if (ageMs <= MAX_STALE_LOCATION_AGE_MS) {
                    if (bestRecent == null || loc.time > bestRecent.time) {
                        bestRecent = loc
                    }
                }
            } catch (_: SecurityException) {}
        }
        return bestRecent ?: bestAny
    }

    private fun getBatteryPercentage(context: Context): Int? {
        return try {
            val bm = context.getSystemService(Context.BATTERY_SERVICE) as? BatteryManager
            val pct = bm?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY) ?: -1
            if (pct in 0..100) pct else null
        } catch (_: Exception) {
            null
        }
    }

    private fun acquireWakeLock(context: Context): PowerManager.WakeLock? {
        return try {
            val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return null
            pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "safora:native_sos").apply {
                setReferenceCounted(false)
                acquire(WAKELOCK_TIMEOUT_MS)
            }
        } catch (e: Exception) {
            Log.w(TAG, "Unable to acquire WakeLock: ${e.message}")
            null
        }
    }

    private fun releaseWakeLock(wl: PowerManager.WakeLock?) {
        try {
            if (wl != null && wl.isHeld) wl.release()
        } catch (_: Exception) {}
    }

    internal fun cancelPendingAudioPromptFallback() {
        fallbackGeneration.incrementAndGet()
        synchronized(fallbackLock) {
            pendingFallbackRunnable?.let { mainHandler.removeCallbacks(it) }
            pendingFallbackRunnable = null
        }
    }

    internal fun cancelTapToRecordAudioNotification(context: Context) {
        cancelPendingAudioPromptFallback()
        try {
            context.getSystemService(NotificationManager::class.java)
                ?.cancel(AUDIO_PROMPT_NOTIFICATION_ID)
        } catch (_: Exception) {}
    }

    internal fun showTapToRecordAudioNotification(
        context: Context,
        alertId: String,
        allowDirectFromBackground: Boolean = false,
    ) {
        try {
            val nm = context.getSystemService(NotificationManager::class.java) ?: return
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                // Remove old channel IDs once per process so Android doesn't retain cached silent/non-heads-up preferences
                if (!legacyChannelsCleaned) {
                    legacyChannelsCleaned = true
                    try {
                        nm.deleteNotificationChannel(LEGACY_CHANNEL_ID_SOS_STATUS)
                        nm.deleteNotificationChannel(LEGACY_CHANNEL_ID_SOS_STATUS_V2)
                    } catch (_: Exception) {}
                }

                val soundUri = Settings.System.DEFAULT_NOTIFICATION_URI
                val audioAttrs = AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION_EVENT)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build()

                val channel = NotificationChannel(
                    CHANNEL_ID_SOS_STATUS,
                    "SOS Audio Recording Banner",
                    NotificationManager.IMPORTANCE_HIGH,
                ).apply {
                    description = "Floating heads-up prompt to start live SOS ambient audio recording"
                    lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                    enableVibration(true)
                    vibrationPattern = longArrayOf(0L, 180L, 90L, 180L)
                    enableLights(true)
                    lightColor = Color.RED
                    setShowBadge(true)
                    if (soundUri != null) {
                        setSound(soundUri, audioAttrs)
                    }
                }
                nm.createNotificationChannel(channel)
            }
            val recordIntent = Intent(context, SafeWalkService::class.java).apply {
                action = SafeWalkService.ACTION_RECORD_AUDIO
                putExtra(SafeWalkService.EXTRA_ALERT_ID, alertId)
                // User-initiated tap must NOT re-post the alarm banner in a loop if mic is busy
                putExtra(SafeWalkService.EXTRA_FALLBACK_PROMPT_ON_FAIL, false)
            }
            val pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT or
                (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0)
            val recordPending = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                PendingIntent.getForegroundService(
                    context,
                    AUDIO_PROMPT_REQUEST_CODE,
                    recordIntent,
                    pendingFlags,
                )
            } else {
                PendingIntent.getService(
                    context,
                    AUDIO_PROMPT_REQUEST_CODE,
                    recordIntent,
                    pendingFlags,
                )
            }
            val promptActivityIntent = Intent(context, SosAudioPromptActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                    Intent.FLAG_ACTIVITY_CLEAR_TOP or
                    Intent.FLAG_ACTIVITY_SINGLE_TOP
                putExtra(SafeWalkService.EXTRA_ALERT_ID, alertId)
            }
            val fullScreenPending = PendingIntent.getActivity(
                context,
                AUDIO_PROMPT_REQUEST_CODE + 1,
                promptActivityIntent,
                pendingFlags,
            )
            val dismissPending = PendingIntent.getBroadcast(
                context,
                AUDIO_PROMPT_REQUEST_CODE + 2,
                Intent(context, AudioPromptDismissReceiver::class.java).apply {
                    action = AudioPromptDismissReceiver.ACTION_DISMISS
                },
                pendingFlags,
            )
            val body = "Guardians alerted with live GPS. Tap to start 30s ambient audio recording."
            val canUseFsi = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                nm.canUseFullScreenIntent()
            } else {
                true
            }
            if (!canUseFsi) {
                Log.w(TAG, "USE_FULL_SCREEN_INTENT not granted on API ${Build.VERSION.SDK_INT}; posting heads-up tap notification without fullScreenIntent")
            }
            val createBaseBuilder = {
                NotificationCompat.Builder(context, CHANNEL_ID_SOS_STATUS)
                    .setSmallIcon(R.drawable.ic_notification)
                    .setContentTitle("SOS sent — tap to record audio")
                    .setContentText(body)
                    .setColor(Color.parseColor("#EF4444"))
                    .setPriority(NotificationCompat.PRIORITY_MAX)
                    .setCategory(NotificationCompat.CATEGORY_ALARM)
                    .setDefaults(NotificationCompat.DEFAULT_ALL)
                    .setVibrate(longArrayOf(0L, 180L, 90L, 180L))
                    .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                    .setShowWhen(true)
                    .setOnlyAlertOnce(false)
                    .setOngoing(false)
                    .setAutoCancel(true)
                    .setContentIntent(fullScreenPending)
                    .apply {
                        if (canUseFsi) {
                            setFullScreenIntent(fullScreenPending, true)
                        }
                    }
            }
            val appCtx = context.applicationContext
            val postNotificationFallback = {
                try {
                    val fallbackNotif = createBaseBuilder()
                        .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                        .addAction(
                            R.drawable.ic_notification,
                            "Record Audio Now",
                            recordPending,
                        )
                        .addAction(
                            0,
                            "Dismiss",
                            dismissPending,
                        )
                        .build()
                    nm.notify(AUDIO_PROMPT_NOTIFICATION_ID, fallbackNotif)
                    Log.i(TAG, "Posted BigTextStyle SOS audio prompt notification fallback (alertId=$alertId)")
                } catch (e: Exception) {
                    Log.w(TAG, "Failed posting tap-to-record audio notification fallback: ${e.message}")
                }
            }

            // Cancel any stale delayed fallback before scheduling a new prompt
            cancelPendingAudioPromptFallback()

            // Direct startActivity works reliably when the app is resumed; from true background
            // on Android 10-16, post the heads-up / fullScreenIntent notification immediately
            // so the user doesn't wait 700ms while BAL silently drops the activity launch.
            if (MainApplication.isMainActivityResumed || allowDirectFromBackground) {
                var directLaunchAttempted = false
                try {
                    appCtx.startActivity(promptActivityIntent)
                    directLaunchAttempted = true
                    Log.i(TAG, "Requested direct SosAudioPromptActivity launch (alertId=$alertId)")
                } catch (e: Exception) {
                    Log.w(TAG, "Direct SosAudioPromptActivity launch blocked (${e.message}); posting heads-up banner")
                }

                if (directLaunchAttempted) {
                    val myGen = fallbackGeneration.get()
                    val runnable = Runnable {
                        synchronized(fallbackLock) {
                            pendingFallbackRunnable = null
                        }
                        if (fallbackGeneration.get() == myGen && !SosAudioPromptActivity.isShowing && !SafeWalkService.isAudioRunning) {
                            postNotificationFallback()
                        }
                    }
                    synchronized(fallbackLock) {
                        pendingFallbackRunnable = runnable
                    }
                    mainHandler.postDelayed(runnable, 700L)
                    return
                }
            }
            postNotificationFallback()
        } catch (e: Exception) {
            Log.w(TAG, "Failed showing tap-to-record audio notification: ${e.message}")
        }
    }

    private fun showFailureNotification(context: Context, title: String, body: String) {
        try {
            val nm = context.getSystemService(NotificationManager::class.java) ?: return
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val channel = NotificationChannel(
                    FAILURE_CHANNEL_ID,
                    "Emergency SOS Alerts",
                    NotificationManager.IMPORTANCE_HIGH,
                )
                nm.createNotificationChannel(channel)
            }
            val pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT or
                (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0)
            val openApp = PendingIntent.getActivity(
                context,
                903,
                Intent(context, MainActivity::class.java).apply {
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
                },
                pendingFlags,
            )
            val notif = NotificationCompat.Builder(context, FAILURE_CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_notification)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setAutoCancel(true)
                .setContentIntent(openApp)
                .build()
            nm.notify(FAILURE_NOTIFICATION_ID, notif)
        } catch (e: Exception) {
            Log.w(TAG, "Failed showing failure notification: ${e.message}")
        }
    }

    private fun vibrateConfirm(context: Context) {
        try {
            val pattern = longArrayOf(0, 120, 80, 120, 80, 220)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val vm = context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
                vm?.defaultVibrator?.vibrate(VibrationEffect.createWaveform(pattern, -1))
            } else {
                @Suppress("DEPRECATION")
                val v = context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    v?.vibrate(VibrationEffect.createWaveform(pattern, -1))
                } else {
                    @Suppress("DEPRECATION")
                    v?.vibrate(pattern, -1)
                }
            }
        } catch (_: Exception) {}
    }
}
