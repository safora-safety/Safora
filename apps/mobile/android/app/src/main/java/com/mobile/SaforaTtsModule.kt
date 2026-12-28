package com.mobile

import android.content.Context
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.util.Locale

/**
 * Built-in Android TextToSpeech & headphone detection native module (MAP-5).
 * Zero third-party npm dependencies; works 100% offline with en-IN / hi-IN packs.
 */
class SaforaTtsModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext), TextToSpeech.OnInitListener {

    private val lock = Any()
    private val mainHandler = Handler(Looper.getMainLooper())
    private var tts: TextToSpeech? = null
    private var ready = false
    private var initializing = false
    private var pendingText: String? = null
    private var pendingLang: String = "en"

    override fun getName(): String = "SaforaTts"

    private fun ensureInitialized() {
        synchronized(lock) {
            if (ready || initializing) return
            initializing = true
        }
        mainHandler.post {
            synchronized(lock) {
                if (ready || tts != null) {
                    initializing = false
                    return@post
                }
                try {
                    tts = TextToSpeech(reactApplicationContext, this)
                } catch (_: Throwable) {
                    initializing = false
                    ready = false
                }
            }
        }
    }

    override fun onInit(status: Int) {
        val queued: String?
        val lang: String
        synchronized(lock) {
            initializing = false
            ready = status == TextToSpeech.SUCCESS
            if (ready) {
                tts?.setSpeechRate(0.95f)
                tts?.setPitch(1.0f)
                queued = pendingText
                lang = pendingLang
                pendingText = null
            } else {
                queued = null
                lang = "en"
                pendingText = null
            }
        }
        if (!queued.isNullOrBlank()) {
            speakInternal(queued, lang)
        }
    }

    private fun resolveLocale(lang: String): Locale {
        val engine = tts ?: return Locale.US
        val candidates = if (lang.lowercase(Locale.ROOT).startsWith("hi")) {
            listOf(Locale("hi", "IN"), Locale("en", "IN"), Locale.US)
        } else {
            listOf(Locale("en", "IN"), Locale.US)
        }
        for (loc in candidates) {
            val avail = engine.isLanguageAvailable(loc)
            if (avail != TextToSpeech.LANG_MISSING_DATA && avail != TextToSpeech.LANG_NOT_SUPPORTED) {
                return loc
            }
        }
        return Locale.US
    }

    private fun speakInternal(text: String, lang: String) {
        val engine = tts ?: return
        try {
            engine.language = resolveLocale(lang)
            engine.speak(text, TextToSpeech.QUEUE_FLUSH, null, "safora_nav_${System.currentTimeMillis()}")
        } catch (_: Throwable) {
            // Ignore audio focus or TTS engine errors on restricted devices
        }
    }

    @ReactMethod
    fun speak(text: String, lang: String, promise: Promise) {
        val trimmed = text.trim()
        if (trimmed.isEmpty()) {
            promise.resolve(false)
            return
        }
        val isReady = synchronized(lock) {
            if (!ready) {
                pendingText = trimmed
                pendingLang = lang
                false
            } else {
                true
            }
        }
        if (!isReady) {
            ensureInitialized()
            promise.resolve(true)
            return
        }
        speakInternal(trimmed, lang)
        promise.resolve(true)
    }

    @ReactMethod
    fun stop(promise: Promise) {
        synchronized(lock) {
            pendingText = null
        }
        try {
            tts?.stop()
        } catch (_: Throwable) {
            // Safe no-op
        }
        promise.resolve(true)
    }

    @ReactMethod
    fun isHeadphonesConnected(promise: Promise) {
        try {
            val am = reactApplicationContext.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
            if (am == null) {
                promise.resolve(false)
                return
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                val outputs = am.getDevices(AudioManager.GET_DEVICES_OUTPUTS)
                val connected = outputs.any { dev ->
                    when (dev.type) {
                        AudioDeviceInfo.TYPE_WIRED_HEADSET,
                        AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
                        AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
                        AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
                        AudioDeviceInfo.TYPE_USB_HEADSET -> true
                        else -> Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
                            (dev.type == AudioDeviceInfo.TYPE_BLE_HEADSET ||
                                dev.type == AudioDeviceInfo.TYPE_BLE_SPEAKER)
                    }
                }
                promise.resolve(connected)
            } else {
                @Suppress("DEPRECATION")
                promise.resolve(am.isWiredHeadsetOn || am.isBluetoothA2dpOn)
            }
        } catch (_: Throwable) {
            promise.resolve(false)
        }
    }

    override fun invalidate() {
        super.invalidate()
        val engine: TextToSpeech?
        synchronized(lock) {
            pendingText = null
            engine = tts
            tts = null
            ready = false
            initializing = false
        }
        try {
            engine?.stop()
            engine?.shutdown()
        } catch (_: Throwable) {
            // Safe teardown
        }
    }
}
