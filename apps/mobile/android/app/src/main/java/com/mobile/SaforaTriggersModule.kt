package com.mobile

import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import org.json.JSONArray
import java.io.File

class SaforaTriggersModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String = "SaforaTriggers"

    @ReactMethod
    fun getFlavorInfo(promise: Promise) {
        val map = Arguments.createMap().apply {
            putString("flavor", FlavorCapabilities.FLAVOR_NAME)
            putBoolean("smsSupported", FlavorCapabilities.SMS_SUPPORTED)
            putBoolean("volumeTriggerSupported", FlavorCapabilities.VOLUME_TRIGGER_SUPPORTED)
        }
        promise.resolve(map)
    }

    @ReactMethod
    fun syncNativeSosConfig(
        token: String,
        apiBaseUrl: String?,
        userName: String?,
        contactsJson: String?,
        promise: Promise,
    ) {
        val saved = SecureTokenStore.saveConfig(reactContext, token, apiBaseUrl, userName, contactsJson)
        promise.resolve(saved)
    }

    @ReactMethod
    fun syncNativeRefreshToken(refreshToken: String, promise: Promise) {
        val saved = SecureTokenStore.saveRefreshToken(reactContext, refreshToken)
        promise.resolve(saved)
    }

    @ReactMethod
    fun getNativeTokens(promise: Promise) {
        try {
            val map = Arguments.createMap().apply {
                putString("token", SecureTokenStore.getToken(reactContext))
                putString("refreshToken", SecureTokenStore.getRefreshToken(reactContext))
            }
            promise.resolve(map)
        } catch (e: Exception) {
            promise.reject("NATIVE_TOKEN_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun clearNativeSosConfig(promise: Promise) {
        SafeWalkService.latestAuthToken = ""
        SafeWalkService.clearLegacyPlaintextToken(reactContext)
        SecureTokenStore.setGuardEnabled(reactContext, false)
        GuardForegroundService.cancelRestartAlarm(reactContext)
        if (GuardForegroundService.isRunning) {
            val stopIntent = Intent(reactContext, GuardForegroundService::class.java).apply {
                action = GuardForegroundService.ACTION_STOP
            }
            try {
                reactContext.startService(stopIntent)
            } catch (_: IllegalStateException) {
                reactContext.stopService(stopIntent)
            } catch (_: Exception) {}
        }
        MainActivity.clearPendingNotificationData()
        NativeSosSender.cancelTapToRecordAudioNotification(reactContext)
        NativeSosSender.clearRetryQueue(reactContext)
        try {
            reactContext.getSharedPreferences("safora_failed_master_audio", Context.MODE_PRIVATE)
                .edit()
                .clear()
                .apply()
        } catch (_: Exception) {}
        try {
            val audioDir = File(reactContext.cacheDir, "emergency_audio")
            if (audioDir.exists()) {
                audioDir.listFiles()?.forEach { file ->
                    try {
                        if (file.isDirectory) file.deleteRecursively() else file.delete()
                    } catch (_: Exception) {}
                }
            }
        } catch (_: Exception) {}
        try {
            val nm = reactContext.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
            nm?.cancel(9003)
            nm?.cancel(9004)
            nm?.cancel(9005)
        } catch (_: Exception) {}
        val cleared = SecureTokenStore.clear(reactContext)
        promise.resolve(cleared)
    }

    @ReactMethod
    fun setSmsSubscriptionId(subId: Int, promise: Promise) {
        SecureTokenStore.setSmsSubscriptionId(reactContext, subId)
        promise.resolve(true)
    }

    @ReactMethod
    fun sendEmergencySms(
        message: String,
        contactsJson: String,
        subscriptionId: Int,
        promise: Promise,
    ) {
        try {
            val contacts = JSONArray(contactsJson)
            FlavorCapabilities.sendEmergencySms(
                reactContext,
                message,
                contacts,
                subscriptionId,
            ) { results ->
                promise.resolve(results.toString())
            }
        } catch (e: Exception) {
            promise.reject("SMS_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun startGuardMode(shakeEnabled: Boolean, promise: Promise) {
        try {
            SecureTokenStore.setGuardEnabled(reactContext, true)
            SecureTokenStore.setShakeEnabled(reactContext, shakeEnabled)
            val intent = Intent(reactContext, GuardForegroundService::class.java).apply {
                action = GuardForegroundService.ACTION_START
                putExtra(GuardForegroundService.EXTRA_SHAKE_ENABLED, shakeEnabled)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                reactContext.startForegroundService(intent)
            } else {
                reactContext.startService(intent)
            }
            promise.resolve(true)
        } catch (e: Exception) {
            SecureTokenStore.setGuardEnabled(reactContext, false)
            promise.reject("GUARD_START_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun stopGuardMode(promise: Promise) {
        try {
            SecureTokenStore.setGuardEnabled(reactContext, false)
            GuardForegroundService.cancelRestartAlarm(reactContext)
            if (GuardForegroundService.isRunning) {
                val intent = Intent(reactContext, GuardForegroundService::class.java).apply {
                    action = GuardForegroundService.ACTION_STOP
                }
                try {
                    reactContext.startService(intent)
                } catch (_: IllegalStateException) {
                    reactContext.stopService(intent)
                }
            }
            promise.resolve(true)
        } catch (e: Exception) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun setShakeEnabled(enabled: Boolean, promise: Promise) {
        try {
            SecureTokenStore.setShakeEnabled(reactContext, enabled)
            if (GuardForegroundService.isRunning) {
                val intent = Intent(reactContext, GuardForegroundService::class.java).apply {
                    action = GuardForegroundService.ACTION_SET_SHAKE
                    putExtra(GuardForegroundService.EXTRA_SHAKE_ENABLED, enabled)
                }
                reactContext.startService(intent)
            }
            promise.resolve(true)
        } catch (e: Exception) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun isGuardModeRunning(promise: Promise) {
        val enabled = SecureTokenStore.isGuardEnabled(reactContext)
        val hasSession = SecureTokenStore.getToken(reactContext).isNotBlank() ||
            SecureTokenStore.getRefreshToken(reactContext).isNotBlank()
        if (enabled && hasSession && !GuardForegroundService.isRunning && reactContext.hasCurrentActivity()) {
            GuardForegroundService.ensureRunningIfEnabled(reactContext)
        }
        promise.resolve(GuardForegroundService.isRunning && hasSession)
    }

    @ReactMethod
    fun isVolumeTriggerEnabled(promise: Promise) {
        promise.resolve(FlavorCapabilities.isVolumeTriggerEnabled(reactContext))
    }

    @ReactMethod
    fun isQuickSosButtonEnabled(promise: Promise) {
        promise.resolve(FlavorCapabilities.isQuickSosButtonEnabled(reactContext))
    }

    @ReactMethod
    fun openAccessibilitySettings(promise: Promise) {
        promise.resolve(FlavorCapabilities.openAccessibilitySettings(reactContext))
    }

    @ReactMethod
    fun canUseFullScreenIntent(promise: Promise) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                val nm = reactContext.getSystemService(NotificationManager::class.java)
                promise.resolve(nm?.canUseFullScreenIntent() ?: false)
            } else {
                promise.resolve(true)
            }
        } catch (_: Exception) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun openFullScreenIntentSettings(promise: Promise) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                val intent = Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT).apply {
                    data = Uri.parse("package:${reactContext.packageName}")
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK
                }
                reactContext.startActivity(intent)
                promise.resolve(true)
            } else {
                promise.resolve(false)
            }
        } catch (_: Exception) {
            try {
                val fallback = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                    putExtra(Settings.EXTRA_APP_PACKAGE, reactContext.packageName)
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK
                }
                reactContext.startActivity(fallback)
                promise.resolve(true)
            } catch (_: Exception) {
                promise.resolve(false)
            }
        }
    }
}
