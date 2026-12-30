package com.mobile

import android.app.NotificationManager
import android.content.Context
import android.util.Log
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.util.concurrent.TimeUnit

/**
 * Shared synchronous token refresher for background native callers
 * (NativeSosSender and SafeWalkService). Serializes refreshes across threads
 * via refreshLock and commits rotated pairs atomically to SecureTokenStore.
 */
internal object NativeAuthRefresher {
    private const val TAG = "NativeAuthRefresher"
    private val refreshLock = Any()

    private val httpClient: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .writeTimeout(15, TimeUnit.SECONDS)
            .build()
    }

    sealed class RefreshResult {
        data class Success(val token: String) : RefreshResult()
        object Rejected : RefreshResult()
        object TransientFailure : RefreshResult()
    }

    fun refreshAccessTokenSync(
        appCtx: Context,
        apiBase: String,
        failedAccessToken: String,
    ): RefreshResult {
        val base = apiBase.trimEnd('/').let { if (it.endsWith("/api")) it else "$it/api" }
        synchronized(refreshLock) {
            val currentStored = SecureTokenStore.getToken(appCtx)
            if (currentStored.isNotBlank() && currentStored != failedAccessToken) {
                return RefreshResult.Success(currentStored)
            }
            val refreshToken = SecureTokenStore.getRefreshToken(appCtx)
            if (refreshToken.isBlank()) {
                SecureTokenStore.clearTokenIfMatches(appCtx, failedAccessToken)
                if (SafeWalkService.latestAuthToken == failedAccessToken) {
                    SafeWalkService.latestAuthToken = ""
                }
                disableGuardAfterSessionLoss(appCtx)
                return RefreshResult.Rejected
            }
            val bodyJson = JSONObject().apply {
                put("refreshToken", refreshToken)
            }.toString()
            val req = Request.Builder()
                .url("$base/auth/refresh")
                .addHeader("Content-Type", "application/json")
                .post(bodyJson.toRequestBody("application/json".toMediaType()))
                .build()
            return try {
                httpClient.newCall(req).execute().use { resp ->
                    val respBody = resp.body?.string().orEmpty()
                    when {
                        resp.code in 200..299 -> {
                            val json = try { JSONObject(respBody) } catch (_: Exception) { JSONObject() }
                            val newAccess = if (!json.isNull("token")) json.optString("token", "").trim() else ""
                            val newRefresh = if (!json.isNull("refreshToken")) json.optString("refreshToken", "").trim() else ""
                            if (newAccess.isBlank()) {
                                Log.w(TAG, "Auth refresh succeeded without access token")
                                RefreshResult.Rejected
                            } else {
                                // Atomic commit so JS reconcileTokensWithNative() never reads newAccess + oldRefresh
                                if (newRefresh.isNotBlank()) {
                                    SecureTokenStore.saveTokenPair(appCtx, newAccess, newRefresh)
                                } else {
                                    SecureTokenStore.saveTokenOnly(appCtx, newAccess)
                                }
                                SafeWalkService.latestAuthToken = newAccess
                                SafeWalkService.activeInstance?.get()?.setAuthToken(newAccess)
                                Log.i(TAG, "Refreshed native access token successfully")
                                RefreshResult.Success(newAccess)
                            }
                        }
                        resp.code == 409 || resp.code == 401 || resp.code == 403 -> {
                            val errCode = if (resp.code == 401 || resp.code == 409) {
                                val errJson = try { JSONObject(respBody) } catch (_: Exception) { null }
                                if (errJson != null && !errJson.isNull("code")) {
                                    errJson.optString("code", "").trim()
                                } else {
                                    ""
                                }
                            } else {
                                ""
                            }
                            if (resp.code == 409 || errCode == "TOKEN_ALREADY_ROTATED") {
                                Log.w(TAG, "Auth refresh returned TOKEN_ALREADY_ROTATED; checking for newer stored token")
                                for (delayMs in longArrayOf(0L, 250L)) {
                                    if (delayMs > 0L) {
                                        try { Thread.sleep(delayMs) } catch (_: InterruptedException) { break }
                                    }
                                    val latest = SecureTokenStore.getToken(appCtx)
                                    if (latest.isNotBlank() && latest != failedAccessToken) {
                                        SafeWalkService.latestAuthToken = latest
                                        SafeWalkService.activeInstance?.get()?.setAuthToken(latest)
                                        return RefreshResult.Success(latest)
                                    }
                                }
                                RefreshResult.TransientFailure
                            } else {
                                Log.w(TAG, "Auth refresh rejected (HTTP ${resp.code}); clearing stored credentials")
                                if (SecureTokenStore.clearTokensIfRefreshMatches(appCtx, refreshToken, failedAccessToken)) {
                                    if (SafeWalkService.latestAuthToken == failedAccessToken) {
                                        SafeWalkService.latestAuthToken = ""
                                    }
                                    disableGuardAfterSessionLoss(appCtx)
                                }
                                RefreshResult.Rejected
                            }
                        }
                        else -> {
                            Log.w(TAG, "Auth refresh returned transient HTTP ${resp.code}")
                            RefreshResult.TransientFailure
                        }
                    }
                }
            } catch (e: IOException) {
                Log.w(TAG, "Network error refreshing auth token: ${e.message}")
                RefreshResult.TransientFailure
            } catch (e: Exception) {
                Log.w(TAG, "Unexpected error refreshing auth token: ${e.message}")
                RefreshResult.TransientFailure
            }
        }
    }

    private fun disableGuardAfterSessionLoss(appCtx: Context) {
        try {
            SecureTokenStore.setGuardEnabled(appCtx, false)
            GuardForegroundService.cancelRestartAlarm(appCtx)
            if (GuardForegroundService.isRunning) {
                val stopIntent = android.content.Intent(appCtx, GuardForegroundService::class.java).apply {
                    action = GuardForegroundService.ACTION_STOP
                }
                try {
                    appCtx.startService(stopIntent)
                } catch (_: IllegalStateException) {
                    appCtx.stopService(stopIntent)
                }
            }
            try {
                NativeSosSender.clearRetryQueue(appCtx)
            } catch (_: Exception) {}
            try {
                MainActivity.clearPendingNotificationData()
            } catch (_: Exception) {}
            try {
                appCtx.getSharedPreferences("safora_failed_master_audio", Context.MODE_PRIVATE)
                    .edit()
                    .clear()
                    .apply()
            } catch (_: Exception) {}
            try {
                val audioDir = File(appCtx.cacheDir, "emergency_audio")
                if (audioDir.exists()) {
                    audioDir.listFiles()?.forEach { file ->
                        try {
                            if (file.isDirectory) file.deleteRecursively() else file.delete()
                        } catch (_: Exception) {}
                    }
                }
            } catch (_: Exception) {}
            try {
                val nm = appCtx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
                nm?.cancel(9003)
                nm?.cancel(9004)
                nm?.cancel(9005)
            } catch (_: Exception) {}
        } catch (_: Exception) {}
    }
}
