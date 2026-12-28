package com.mobile

import android.content.Intent
import android.os.Build
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import org.json.JSONArray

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
        if (GuardForegroundService.isRunning) {
            try {
                val stopIntent = Intent(reactContext, GuardForegroundService::class.java).apply {
                    action = GuardForegroundService.ACTION_STOP
                }
                reactContext.startService(stopIntent)
            } catch (_: Exception) {}
        }
        NativeSosSender.cancelTapToRecordAudioNotification(reactContext)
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
            if (GuardForegroundService.isRunning) {
                val intent = Intent(reactContext, GuardForegroundService::class.java).apply {
                    action = GuardForegroundService.ACTION_STOP
                }
                reactContext.startService(intent)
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
        promise.resolve(GuardForegroundService.isRunning)
    }

    @ReactMethod
    fun isVolumeTriggerEnabled(promise: Promise) {
        promise.resolve(FlavorCapabilities.isVolumeTriggerEnabled(reactContext))
    }

    @ReactMethod
    fun openAccessibilitySettings(promise: Promise) {
        promise.resolve(FlavorCapabilities.openAccessibilitySettings(reactContext))
    }
}
