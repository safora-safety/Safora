package com.mobile

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.util.Base64
import android.util.Log
import java.io.File
import java.io.FileOutputStream
import java.util.Locale
import java.util.HashMap
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicLong
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import android.os.PowerManager
import android.provider.Settings
import android.net.Uri
import android.content.ComponentName
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.lang.ref.WeakReference

class SafeWalkServiceModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext), TextToSpeech.OnInitListener {

    private val sirenLock = Any()
    private val liveAudioLock = Any()
    private val fakeCallLock = Any()

    private var sirenPlayer: MediaPlayer? = null
    private var fakeCallPlayer: MediaPlayer? = null
    private var liveAudioPlayer: MediaPlayer? = null
    private var currentLiveAudioTempFile: File? = null
    @Volatile
    private var currentPlayingSeq: Int = -1
    private val liveAudioGeneration = AtomicLong(0L)
    private val pendingPromiseIdGen = AtomicLong(0L)
    private val pendingLiveAudioPromises = ConcurrentHashMap<Long, Promise>()
    private val liveAudioDecodeExecutor: ExecutorService = Executors.newSingleThreadExecutor()

    private var tts: TextToSpeech? = null
    @Volatile
    private var isTtsInitialized = false
    @Volatile
    private var isFakeCallActive = false
    @Volatile
    private var currentPhraseIndex = 0
    @Volatile
    private var activePhrases: List<String> = emptyList()
    private val fakeCallHandler = Handler(Looper.getMainLooper())
    private val liveAudioHandler = Handler(Looper.getMainLooper())
    @Volatile
    private var pendingLanguage = "en"
    @Volatile
    private var pendingIsSpeaker = false

    private var previousAudioMode: Int? = null
    private var previousIsSpeakerphoneOn: Boolean? = null
    private var fakeCallAudioFocusRequest: Any? = null

    private val enPhrases = listOf(
        "Hello? Can you hear me? Where are you right now?",
        "Dad asked me to check on you. Are you on your way home?",
        "Okay, stay on the main road. Dinner is ready, everyone is waiting for you.",
        "Yeah, I am standing near the main gate. I will see you in a couple of minutes.",
        "Call me if you need anything. I am keeping my phone right next to me."
    )

    private val hiPhrases = listOf(
        "हेलो? आवाज़ आ रही है मेरी? कहाँ पहुँचे तुम अभी?",
        "पापा पूछ रहे थे कि तुम घर के लिए निकल गए या नहीं।",
        "हाँ, सीधे रास्ते से ही आना। खाना तैयार है, सब तुम्हारा इंतज़ार कर रहे हैं।",
        "अच्छा ठीक है, मैं गेट के पास खड़ा हूँ। दो मिनट में मिलो।",
        "कोई बात हो तो तुरंत बताना, मैं यहीं बाहर खड़ा हूँ।"
    )

    companion object {
        private const val MAX_LIVE_AUDIO_BASE64_CHARS = 2 * 1024 * 1024 // ~1.5 MB decoded cap
        private var reactContextRef: WeakReference<ReactApplicationContext>? = null

        fun emitEvent(eventName: String, params: Any?) {
            try {
                val context = reactContextRef?.get() ?: return
                if (!context.hasActiveReactInstance()) {
                    android.util.Log.w("SafeWalkServiceModule", "ReactContext has no active instance, dropping $eventName")
                    return
                }
                context.runOnJSQueueThread {
                    try {
                        context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                            ?.emit(eventName, params)
                    } catch (e: Exception) {
                        android.util.Log.w("SafeWalkServiceModule", "Failed to emit $eventName on JS thread: ${e.message}")
                    }
                }
            } catch (e: Exception) {
                android.util.Log.w("SafeWalkServiceModule", "Failed to schedule $eventName: ${e.message}")
            }
        }
    }

    init {
        reactContextRef = WeakReference(reactContext)
        try {
            tts = TextToSpeech(reactContext, this)
        } catch (_: Exception) {}
    }

    override fun getName(): String = "SafeWalkService"

    override fun onInit(status: Int) {
        if (status == TextToSpeech.SUCCESS) {
            isTtsInitialized = true
            setupTtsListener()
            if (isFakeCallActive) {
                fakeCallHandler.post {
                    if (isFakeCallActive) {
                        val started = startSpeakingPhrases(pendingLanguage, pendingIsSpeaker)
                        if (started) {
                            stopFakeCallPlayerOnly()
                        }
                    }
                }
            }
        }
    }

    private fun setupTtsListener() {
        tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String?) {}
            override fun onDone(utteranceId: String?) {
                if (!isFakeCallActive) return
                // Pause naturally 3.5s between dialogue turns
                fakeCallHandler.postDelayed({
                    if (isFakeCallActive && activePhrases.isNotEmpty()) {
                        currentPhraseIndex = (currentPhraseIndex + 1) % activePhrases.size
                        speakCurrentPhrase()
                    }
                }, 3500)
            }
            override fun onError(utteranceId: String?) {
                if (!isFakeCallActive) return
                fakeCallHandler.postDelayed({
                    if (isFakeCallActive && activePhrases.isNotEmpty()) {
                        currentPhraseIndex = (currentPhraseIndex + 1) % activePhrases.size
                        speakCurrentPhrase()
                    }
                }, 3000)
            }
        })
    }

    @ReactMethod
    fun startWithDetailsAndMode(
        journeyId: String,
        destLat: Double,
        destLng: Double,
        destName: String?,
        totalDistance: Double,
        token: String?,
        mode: String?,
        promise: Promise
    ) {
        try {
            val intent = Intent(reactContext, SafeWalkService::class.java).apply {
                action = SafeWalkService.ACTION_START
                putExtra(SafeWalkService.EXTRA_JOURNEY_ID, journeyId)
                putExtra(SafeWalkService.EXTRA_DEST_LAT, destLat)
                putExtra(SafeWalkService.EXTRA_DEST_LNG, destLng)
                putExtra(SafeWalkService.EXTRA_DEST_NAME, destName ?: "Destination")
                putExtra(SafeWalkService.EXTRA_TOTAL_DISTANCE, totalDistance)
                putExtra(SafeWalkService.EXTRA_AUTH_TOKEN, token ?: "")
                putExtra(SafeWalkService.EXTRA_MODE, mode ?: "walk")
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                reactContext.startForegroundService(intent)
            } else {
                reactContext.startService(intent)
            }
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("START_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun startWithDetails(
        journeyId: String,
        destLat: Double,
        destLng: Double,
        destName: String?,
        totalDistance: Double,
        token: String?,
        promise: Promise
    ) {
        startWithDetailsAndMode(journeyId, destLat, destLng, destName, totalDistance, token, "walk", promise)
    }

    @ReactMethod
    fun start(journeyId: String, destLat: Double, destLng: Double, token: String?, promise: Promise) {
        startWithDetails(journeyId, destLat, destLng, "Destination", 0.0, token ?: "", promise)
    }

    @ReactMethod
    fun updateLocation(lat: Double, lng: Double, promise: Promise) {
        try {
            promise.resolve(true)
        } catch (e: Exception) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun playSiren(promise: Promise) {
        try {
            synchronized(sirenLock) {
                val existing = sirenPlayer
                if (existing != null) {
                    val isPlaying = try { existing.isPlaying } catch (_: IllegalStateException) { false }
                    if (!isPlaying) {
                        try {
                            existing.start()
                            promise.resolve(true)
                            return
                        } catch (startEx: Exception) {
                            Log.w("SafeWalkServiceModule", "Existing sirenPlayer failed to restart, recreating: ${startEx.message}")
                            try { existing.release() } catch (_: Exception) {}
                            sirenPlayer = null
                        }
                    } else {
                        promise.resolve(true)
                        return
                    }
                }

                val resId = reactContext.resources.getIdentifier("siren_alarm", "raw", reactContext.packageName)
                if (resId == 0) {
                    Log.w("SafeWalkServiceModule", "Raw resource siren_alarm not found")
                    promise.resolve(false)
                    return
                }

                val afd = reactContext.resources.openRawResourceFd(resId)
                if (afd == null) {
                    promise.resolve(false)
                    return
                }

                var created: MediaPlayer? = null
                try {
                    afd.use { fd ->
                        created = MediaPlayer().apply {
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                                setAudioAttributes(
                                    AudioAttributes.Builder()
                                        .setUsage(AudioAttributes.USAGE_ALARM)
                                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                                        .build()
                                )
                            } else {
                                @Suppress("DEPRECATION")
                                setAudioStreamType(AudioManager.STREAM_ALARM)
                            }
                            setDataSource(fd.fileDescriptor, fd.startOffset, fd.length)
                            isLooping = true
                            setOnErrorListener { mp, what, extra ->
                                Log.w("SafeWalkServiceModule", "Siren playback error (what=$what, extra=$extra)")
                                synchronized(sirenLock) {
                                    try { mp.release() } catch (_: Exception) {}
                                    if (sirenPlayer === mp) sirenPlayer = null
                                }
                                true
                            }
                            prepare()
                            start()
                        }
                    }
                    sirenPlayer = created
                    promise.resolve(true)
                } catch (playEx: Exception) {
                    try { created?.release() } catch (_: Exception) {}
                    sirenPlayer = null
                    Log.w("SafeWalkServiceModule", "Failed to start siren playback: ${playEx.message}")
                    promise.resolve(false)
                }
            }
        } catch (e: Exception) {
            Log.w("SafeWalkServiceModule", "playSiren error: ${e.message}")
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun stopSiren(promise: Promise) {
        try {
            synchronized(sirenLock) {
                sirenPlayer?.let {
                    try {
                        if (it.isPlaying) {
                            it.stop()
                        }
                    } catch (_: IllegalStateException) {}
                    try { it.release() } catch (_: Exception) {}
                }
                sirenPlayer = null
            }
            promise.resolve(true)
        } catch (e: Exception) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun isSirenPlaying(promise: Promise) {
        val playing = synchronized(sirenLock) {
            try {
                sirenPlayer?.isPlaying == true
            } catch (_: IllegalStateException) {
                false
            }
        }
        promise.resolve(playing)
    }

    @ReactMethod
    fun playFakeCall(language: String, isSpeaker: Boolean, promise: Promise) {
        try {
            stopFakeCallInternal()
            val ttsReady: Boolean
            synchronized(fakeCallLock) {
                isFakeCallActive = true
                pendingLanguage = language
                pendingIsSpeaker = isSpeaker
                currentPhraseIndex = 0
                activePhrases = if (language.equals("hi", ignoreCase = true)) hiPhrases else enPhrases

                val audioManager = reactContext.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
                if (audioManager != null) {
                    if (previousAudioMode == null) {
                        previousAudioMode = audioManager.mode
                    }
                    if (previousIsSpeakerphoneOn == null) {
                        @Suppress("DEPRECATION")
                        previousIsSpeakerphoneOn = audioManager.isSpeakerphoneOn
                    }
                    requestFakeCallAudioFocus(audioManager, isSpeaker)
                    audioManager.mode = if (isSpeaker) AudioManager.MODE_NORMAL else AudioManager.MODE_IN_COMMUNICATION
                    applySpeakerRouting(audioManager, isSpeaker)
                }
                ttsReady = isTtsInitialized && tts != null
            }

            if (ttsReady) {
                val started = startSpeakingPhrases(language, isSpeaker)
                if (!started) {
                    promise.resolve(playFallbackAudio(language, isSpeaker))
                } else {
                    promise.resolve(true)
                }
            } else {
                promise.resolve(playFallbackAudio(language, isSpeaker))
            }
        } catch (e: Exception) {
            promise.reject("FAKECALL_ERROR", e.message, e)
        }
    }

    private fun requestFakeCallAudioFocus(audioManager: AudioManager, isSpeaker: Boolean) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val usage = if (isSpeaker) AudioAttributes.USAGE_MEDIA else AudioAttributes.USAGE_VOICE_COMMUNICATION
                val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                    .setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(usage)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                            .build()
                    )
                    .build()
                fakeCallAudioFocusRequest = req
                audioManager.requestAudioFocus(req)
            } else {
                @Suppress("DEPRECATION")
                val stream = if (isSpeaker) AudioManager.STREAM_MUSIC else AudioManager.STREAM_VOICE_CALL
                @Suppress("DEPRECATION")
                audioManager.requestAudioFocus(null, stream, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
            }
        } catch (e: Exception) {
            Log.w("SafeWalkServiceModule", "Unable to request fake call audio focus: ${e.message}")
        }
    }

    private fun abandonFakeCallAudioFocus(audioManager: AudioManager) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                (fakeCallAudioFocusRequest as? AudioFocusRequest)?.let { req ->
                    audioManager.abandonAudioFocusRequest(req)
                }
                fakeCallAudioFocusRequest = null
            } else {
                @Suppress("DEPRECATION")
                audioManager.abandonAudioFocus(null)
            }
        } catch (_: Exception) {}
    }

    private fun applySpeakerRouting(audioManager: AudioManager, isSpeaker: Boolean) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            try {
                val targetType = if (isSpeaker) {
                    AudioDeviceInfo.TYPE_BUILTIN_SPEAKER
                } else {
                    AudioDeviceInfo.TYPE_BUILTIN_EARPIECE
                }
                val targetDevice = audioManager.availableCommunicationDevices.firstOrNull {
                    it.type == targetType
                }
                if (targetDevice != null) {
                    val routed = audioManager.setCommunicationDevice(targetDevice)
                    if (routed) return
                } else if (isSpeaker) {
                    audioManager.clearCommunicationDevice()
                    return
                }
            } catch (e: Exception) {
                Log.w("SafeWalkServiceModule", "setCommunicationDevice failed, falling back: ${e.message}")
            }
        }
        @Suppress("DEPRECATION")
        audioManager.isSpeakerphoneOn = isSpeaker
    }

    private fun startSpeakingPhrases(language: String, isSpeaker: Boolean): Boolean {
        return try {
            val engine = tts ?: return false
            val targetLocale = if (language.equals("hi", ignoreCase = true)) Locale("hi", "IN") else Locale.US
            val langResult = engine.setLanguage(targetLocale)
            if (langResult == TextToSpeech.LANG_MISSING_DATA || langResult == TextToSpeech.LANG_NOT_SUPPORTED) {
                Log.w("SafeWalkServiceModule", "TTS locale $targetLocale unsupported (code=$langResult), falling back to raw audio")
                return false
            }

            engine.setPitch(1.0f)
            engine.setSpeechRate(0.95f)

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                val usage = if (isSpeaker) AudioAttributes.USAGE_MEDIA else AudioAttributes.USAGE_VOICE_COMMUNICATION
                engine.setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(usage)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build()
                )
            }
            speakCurrentPhrase()
            true
        } catch (e: Exception) {
            Log.w("SafeWalkServiceModule", "startSpeakingPhrases failed: ${e.message}")
            false
        }
    }

    private fun speakCurrentPhrase() {
        if (!isFakeCallActive || activePhrases.isEmpty()) return
        val text = activePhrases.getOrNull(currentPhraseIndex) ?: return
        val utteranceId = "fake_call_utterance_${System.currentTimeMillis()}"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            tts?.speak(text, TextToSpeech.QUEUE_FLUSH, null, utteranceId)
        } else {
            val params = HashMap<String, String>()
            params[TextToSpeech.Engine.KEY_PARAM_UTTERANCE_ID] = utteranceId
            @Suppress("DEPRECATION")
            tts?.speak(text, TextToSpeech.QUEUE_FLUSH, params)
        }
    }

    private fun playFallbackAudio(language: String, isSpeaker: Boolean): Boolean {
        return try {
            synchronized(fakeCallLock) {
                if (!isFakeCallActive) return false
                stopFakeCallPlayerOnly()
                val resName = if (language.equals("hi", ignoreCase = true)) "fake_call_hi" else "fake_call_en"
                var resId = reactContext.resources.getIdentifier(resName, "raw", reactContext.packageName)
                if (resId == 0) {
                    resId = reactContext.resources.getIdentifier("fake_call_en", "raw", reactContext.packageName)
                }
                if (resId == 0) {
                    Log.w("SafeWalkServiceModule", "No fake call raw fallback audio found")
                    return false
                }
                val afd = reactContext.resources.openRawResourceFd(resId) ?: return false
                var created: MediaPlayer? = null
                try {
                    afd.use { fd ->
                        created = MediaPlayer().apply {
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                                val usage = if (isSpeaker) AudioAttributes.USAGE_MEDIA else AudioAttributes.USAGE_VOICE_COMMUNICATION
                                setAudioAttributes(
                                    AudioAttributes.Builder()
                                        .setUsage(usage)
                                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                                        .build()
                                )
                            } else {
                                @Suppress("DEPRECATION")
                                val stream = if (isSpeaker) AudioManager.STREAM_MUSIC else AudioManager.STREAM_VOICE_CALL
                                setAudioStreamType(stream)
                            }
                            setDataSource(fd.fileDescriptor, fd.startOffset, fd.length)
                            isLooping = true
                            setOnErrorListener { mp, what, extra ->
                                Log.w("SafeWalkServiceModule", "Fake call fallback playback error (what=$what, extra=$extra)")
                                synchronized(fakeCallLock) {
                                    try { mp.release() } catch (_: Exception) {}
                                    if (fakeCallPlayer === mp) fakeCallPlayer = null
                                }
                                true
                            }
                            prepare()
                            start()
                        }
                    }
                    fakeCallPlayer = created
                    true
                } catch (playEx: Exception) {
                    try { created?.release() } catch (_: Exception) {}
                    fakeCallPlayer = null
                    Log.w("SafeWalkServiceModule", "Fallback fake call playback failed: ${playEx.message}")
                    false
                }
            }
        } catch (e: Exception) {
            Log.w("SafeWalkServiceModule", "playFallbackAudio error: ${e.message}")
            false
        }
    }

    private fun stopFakeCallPlayerOnly() {
        synchronized(fakeCallLock) {
            try {
                fakeCallPlayer?.let {
                    try {
                        if (it.isPlaying) {
                            it.stop()
                        }
                    } catch (_: IllegalStateException) {}
                    try { it.release() } catch (_: Exception) {}
                }
            } catch (_: Exception) {}
            fakeCallPlayer = null
        }
    }

    private fun stopFakeCallInternal() {
        synchronized(fakeCallLock) {
            isFakeCallActive = false
            fakeCallHandler.removeCallbacksAndMessages(null)
            try {
                tts?.stop()
            } catch (_: Exception) {}
            stopFakeCallPlayerOnly()
            try {
                val audioManager = reactContext.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
                if (audioManager != null) {
                    abandonFakeCallAudioFocus(audioManager)
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                        try { audioManager.clearCommunicationDevice() } catch (_: Exception) {}
                    }
                    previousAudioMode?.let { mode ->
                        audioManager.mode = mode
                    }
                    previousIsSpeakerphoneOn?.let { wasSpeaker ->
                        @Suppress("DEPRECATION")
                        audioManager.isSpeakerphoneOn = wasSpeaker
                    }
                    previousAudioMode = null
                    previousIsSpeakerphoneOn = null
                }
            } catch (_: Exception) {}
        }
    }

    @ReactMethod
    fun stopFakeCall(promise: Promise) {
        stopFakeCallInternal()
        promise.resolve(true)
    }

    @ReactMethod
    fun isFakeCallPlaying(promise: Promise) {
        promise.resolve(isFakeCallActive)
    }

    @ReactMethod
    fun recordSosAudio(alertId: String, promise: Promise) {
        startEmergencyAudio(alertId, promise)
    }

    @ReactMethod
    fun startEmergencyAudio(alertId: String, promise: Promise) {
        startEmergencyAudioWithToken(alertId, null, promise)
    }

    @ReactMethod
    fun startEmergencyAudioWithToken(alertId: String, authToken: String?, promise: Promise) {
        try {
            val intent = Intent(reactContext, SafeWalkService::class.java).apply {
                action = SafeWalkService.ACTION_RECORD_AUDIO
                putExtra(SafeWalkService.EXTRA_ALERT_ID, alertId)
                putExtra(SafeWalkService.EXTRA_INITIATED_BY_JS, true)
                if (!authToken.isNullOrEmpty()) {
                    putExtra(SafeWalkService.EXTRA_AUTH_TOKEN, authToken)
                }
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                reactContext.startForegroundService(intent)
            } else {
                reactContext.startService(intent)
            }
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("AUDIO_START_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun updateEmergencyAlertId(alertId: String, promise: Promise) {
        if (!SafeWalkService.isServiceAlive && !SafeWalkService.isServiceRunning && !SafeWalkService.isAudioRunning) {
            promise.resolve(false)
            return
        }
        try {
            val intent = Intent(reactContext, SafeWalkService::class.java).apply {
                action = SafeWalkService.ACTION_UPDATE_ALERT_ID
                putExtra(SafeWalkService.EXTRA_ALERT_ID, alertId)
            }
            reactContext.startService(intent)
            promise.resolve(true)
        } catch (e: IllegalStateException) {
            val instance = SafeWalkService.activeInstance?.get()
            if (instance != null) {
                instance.updateEmergencyAlertId(alertId, null)
                promise.resolve(true)
            } else {
                Log.w("SafeWalkServiceModule", "Background startService blocked for updateEmergencyAlertId: ${e.message}")
                promise.resolve(false)
            }
        } catch (e: Exception) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun updateEmergencyAlertIdWithToken(alertId: String, authToken: String?, promise: Promise) {
        if (!SafeWalkService.isServiceAlive && !SafeWalkService.isServiceRunning && !SafeWalkService.isAudioRunning) {
            promise.resolve(false)
            return
        }
        try {
            val intent = Intent(reactContext, SafeWalkService::class.java).apply {
                action = SafeWalkService.ACTION_UPDATE_ALERT_ID
                putExtra(SafeWalkService.EXTRA_ALERT_ID, alertId)
                if (!authToken.isNullOrEmpty()) {
                    putExtra(SafeWalkService.EXTRA_AUTH_TOKEN, authToken)
                }
            }
            reactContext.startService(intent)
            promise.resolve(true)
        } catch (e: IllegalStateException) {
            val instance = SafeWalkService.activeInstance?.get()
            if (instance != null) {
                instance.updateEmergencyAlertId(alertId, authToken)
                promise.resolve(true)
            } else {
                Log.w("SafeWalkServiceModule", "Background startService blocked for updateEmergencyAlertIdWithToken: ${e.message}")
                promise.resolve(false)
            }
        } catch (e: Exception) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun updateAuthToken(token: String, promise: Promise) {
        try {
            SafeWalkService.latestAuthToken = token
            SafeWalkService.activeInstance?.get()?.setAuthToken(token)
            if (token.isNotBlank()) {
                SecureTokenStore.saveTokenOnly(reactContext, token)
            } else {
                // Only clear the access token so contacts, refresh token, and preferences survive
                SecureTokenStore.saveTokenOnly(reactContext, "")
            }
            SafeWalkService.clearLegacyPlaintextToken(reactContext)
            promise.resolve(true)
        } catch (e: Exception) {
            Log.w("SafeWalkServiceModule", "updateAuthToken error: ${e.message}")
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun stopEmergencyAudio(promise: Promise) {
        if (!SafeWalkService.isServiceAlive && !SafeWalkService.isServiceRunning && !SafeWalkService.isAudioRunning) {
            promise.resolve(true)
            return
        }
        try {
            val intent = Intent(reactContext, SafeWalkService::class.java).apply {
                action = SafeWalkService.ACTION_STOP_AUDIO
            }
            reactContext.startService(intent)
            promise.resolve(true)
        } catch (e: IllegalStateException) {
            val instance = SafeWalkService.activeInstance?.get()
            if (instance != null) {
                instance.stopAudioRecording()
                promise.resolve(true)
            } else {
                Log.w("SafeWalkServiceModule", "Background startService blocked for stopEmergencyAudio: ${e.message}")
                promise.resolve(false)
            }
        } catch (e: Exception) {
            promise.reject("AUDIO_STOP_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun stop(promise: Promise) {
        if (!SafeWalkService.isServiceRunning) {
            promise.resolve(true)
            return
        }
        try {
            val intent = Intent(reactContext, SafeWalkService::class.java).apply {
                action = SafeWalkService.ACTION_STOP
            }
            try {
                reactContext.startService(intent)
            } catch (e: IllegalStateException) {
                Log.w("SafeWalkServiceModule", "Background startService blocked for stop; stopping cleanly without FGS start: ${e.message}")
                val instance = SafeWalkService.activeInstance?.get()
                if (instance != null) {
                    instance.stopSafeWalk()
                } else if (!SafeWalkService.isAudioRunning) {
                    reactContext.stopService(intent)
                }
            }
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("STOP_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun showLocalNotification(
        title: String,
        body: String,
        channelId: String?,
        dataJson: String?,
        promise: Promise
    ) {
        try {
            val nm = reactContext.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
            if (nm == null) {
                promise.resolve(false)
                return
            }
            val effectiveChannel = when (channelId?.trim()) {
                "emergency_sos" -> "emergency_sos"
                "safety_alerts_v2" -> "safety_alerts_v2"
                else -> "safety_alerts_v2"
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val existing = nm.getNotificationChannel(effectiveChannel)
                if (existing == null) {
                    val channel = NotificationChannel(
                        effectiveChannel,
                        "Safety Alerts & Reminders",
                        NotificationManager.IMPORTANCE_HIGH
                    ).apply {
                        description = "Check-in timers, scheduled walk reminders, weather & hazard advisories, and Safe Walk updates"
                        enableLights(true)
                        enableVibration(true)
                        vibrationPattern = longArrayOf(0, 250, 120, 250)
                        lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                    }
                    nm.createNotificationChannel(channel)
                }
            }
            val notifId = (System.currentTimeMillis() and 0x7FFFFFFF).toInt()
            val launchIntent = Intent(reactContext, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
                if (!dataJson.isNullOrBlank()) {
                    putExtra(MainActivity.EXTRA_NOTIF_DATA, dataJson)
                }
            }
            val pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT or
                (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0)
            val contentPending = PendingIntent.getActivity(reactContext, notifId, launchIntent, pendingFlags)
            val notif = NotificationCompat.Builder(reactContext, effectiveChannel)
                .setSmallIcon(R.drawable.ic_notification)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setDefaults(NotificationCompat.DEFAULT_ALL)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setAutoCancel(true)
                .setContentIntent(contentPending)
                .build()
            nm.notify(notifId, notif)
            promise.resolve(true)
        } catch (e: Exception) {
            Log.w("SafeWalkServiceModule", "showLocalNotification failed: ${e.message}")
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun consumePendingNotificationData(promise: Promise) {
        val raw = MainActivity.pendingNotificationData
        MainActivity.pendingNotificationData = null
        promise.resolve(raw)
    }

    @ReactMethod
    fun clearPendingNotificationData(promise: Promise) {
        MainActivity.clearPendingNotificationData()
        promise.resolve(true)
    }

    @ReactMethod
    fun isRunning(promise: Promise) {
        promise.resolve(SafeWalkService.isServiceRunning)
    }

    // Phase 4: OEM Battery Optimization & Lock-Screen Protection Methods
    @ReactMethod
    fun isIgnoringBatteryOptimizations(promise: Promise) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                val powerManager = reactContext.getSystemService(Context.POWER_SERVICE) as? PowerManager
                val isIgnoring = powerManager?.isIgnoringBatteryOptimizations(reactContext.packageName) ?: false
                promise.resolve(isIgnoring)
            } else {
                promise.resolve(true)
            }
        } catch (e: Exception) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun requestIgnoreBatteryOptimizations(promise: Promise) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                val intent = Intent().apply {
                    action = Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS
                    data = Uri.parse("package:${reactContext.packageName}")
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK
                }
                reactContext.startActivity(intent)
                promise.resolve(true)
            } else {
                promise.resolve(false)
            }
        } catch (e: Exception) {
            // Fallback to general battery saver settings page if direct prompt fails
            try {
                val fallbackIntent = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).apply {
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK
                }
                reactContext.startActivity(fallbackIntent)
                promise.resolve(true)
            } catch (e2: Exception) {
                promise.reject("BATTERY_INTENT_ERROR", e2.message, e2)
            }
        }
    }

    @ReactMethod
    fun openManufacturerPowerSettings(promise: Promise) {
        val manufacturer = Build.MANUFACTURER.lowercase(Locale.getDefault())
        val intent = Intent().apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK
        }

        var intentFound = false
        when {
            manufacturer.contains("xiaomi") || manufacturer.contains("redmi") || manufacturer.contains("poco") -> {
                try {
                    intent.component = ComponentName(
                        "com.miui.securitycenter",
                        "com.miui.permcenter.autostart.AutoStartManagementActivity"
                    )
                    reactContext.startActivity(intent)
                    intentFound = true
                } catch (_: Exception) {}
            }
            manufacturer.contains("samsung") -> {
                try {
                    intent.component = ComponentName(
                        "com.samsung.android.lool",
                        "com.samsung.android.sm.battery.ui.BatteryActivity"
                    )
                    reactContext.startActivity(intent)
                    intentFound = true
                } catch (_: Exception) {}
            }
            manufacturer.contains("oneplus") || manufacturer.contains("oppo") || manufacturer.contains("realme") -> {
                try {
                    intent.component = ComponentName(
                        "com.coloros.safecenter",
                        "com.coloros.safecenter.permission.startup.StartupAppListActivity"
                    )
                    reactContext.startActivity(intent)
                    intentFound = true
                } catch (_: Exception) {}
            }
            manufacturer.contains("huawei") || manufacturer.contains("honor") -> {
                try {
                    intent.component = ComponentName(
                        "com.huawei.systemmanager",
                        "com.huawei.systemmanager.optimize.process.ProtectActivity"
                    )
                    reactContext.startActivity(intent)
                    intentFound = true
                } catch (_: Exception) {}
            }
            manufacturer.contains("vivo") || manufacturer.contains("iqoo") -> {
                val vivoComponents = listOf(
                    ComponentName("com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.AddWhiteListActivity"),
                    ComponentName("com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.BgStartUpManager"),
                    ComponentName("com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity")
                )
                for (component in vivoComponents) {
                    if (intentFound) break
                    try {
                        intent.component = component
                        reactContext.startActivity(intent)
                        intentFound = true
                    } catch (_: Exception) {}
                }
            }
        }

        if (!intentFound) {
            // General application details fallback
            try {
                val appSettingsIntent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                    data = Uri.parse("package:${reactContext.packageName}")
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK
                }
                reactContext.startActivity(appSettingsIntent)
                promise.resolve(true)
            } catch (e: Exception) {
                promise.reject("SETTINGS_ERROR", e.message, e)
            }
        } else {
            promise.resolve(true)
        }
    }

    @ReactMethod
    fun getDeviceManufacturerInfo(promise: Promise) {
        try {
            val map = Arguments.createMap().apply {
                putString("manufacturer", Build.MANUFACTURER)
                putString("brand", Build.BRAND)
                putString("model", Build.MODEL)
                putInt("sdkInt", Build.VERSION.SDK_INT)
            }
            promise.resolve(map)
        } catch (e: Exception) {
            promise.reject("DEVICE_INFO_ERROR", e.message, e)
        }
    }

    private fun detectAudioExtension(bytes: ByteArray): String {
        if (bytes.size >= 4 &&
            bytes[0] == 0x4F.toByte() &&
            bytes[1] == 0x67.toByte() &&
            bytes[2] == 0x67.toByte() &&
            bytes[3] == 0x53.toByte()
        ) {
            return ".ogg"
        }
        if (bytes.size >= 8 &&
            bytes[4] == 0x66.toByte() &&
            bytes[5] == 0x74.toByte() &&
            bytes[6] == 0x79.toByte() &&
            bytes[7] == 0x70.toByte()
        ) {
            return ".m4a"
        }
        if (bytes.size >= 4 &&
            bytes[0] == 0x52.toByte() &&
            bytes[1] == 0x49.toByte() &&
            bytes[2] == 0x46.toByte() &&
            bytes[3] == 0x46.toByte()
        ) {
            return ".wav"
        }
        return ".wav"
    }

    private fun releaseLiveAudioLocked() {
        try {
            liveAudioPlayer?.let {
                try {
                    if (it.isPlaying) {
                        it.stop()
                    }
                } catch (_: IllegalStateException) {}
                try { it.release() } catch (_: Exception) {}
            }
        } catch (_: Exception) {}
        liveAudioPlayer = null
        try {
            currentLiveAudioTempFile?.delete()
        } catch (_: Exception) {}
        currentLiveAudioTempFile = null
    }

    private fun trackLiveAudioPromise(promise: Promise): Long {
        val id = pendingPromiseIdGen.incrementAndGet()
        pendingLiveAudioPromises[id] = promise
        return id
    }

    private fun settleLiveAudioResolve(id: Long, value: Any?) {
        pendingLiveAudioPromises.remove(id)?.resolve(value)
    }

    private fun settleLiveAudioReject(id: Long, code: String, message: String?, error: Throwable? = null) {
        pendingLiveAudioPromises.remove(id)?.let { p ->
            if (error != null) p.reject(code, message, error) else p.reject(code, message)
        }
    }

    @ReactMethod
    fun playLiveAudioChunk(base64Data: String, seq: Int, promise: Promise) {
        val gen = liveAudioGeneration.incrementAndGet()
        val promiseId = trackLiveAudioPromise(promise)
        if (base64Data.length > MAX_LIVE_AUDIO_BASE64_CHARS) {
            settleLiveAudioReject(promiseId, "CHUNK_TOO_LARGE", "Audio chunk exceeds maximum allowed size")
            return
        }
        try {
            liveAudioDecodeExecutor.execute {
                var tempFile: File? = null
                try {
                    val cleanBase64 = if (base64Data.contains(",")) {
                        base64Data.substringAfter(",")
                    } else {
                        base64Data
                    }
                    if (cleanBase64.length > MAX_LIVE_AUDIO_BASE64_CHARS) {
                        settleLiveAudioReject(promiseId, "CHUNK_TOO_LARGE", "Audio chunk exceeds maximum allowed size")
                        return@execute
                    }
                    val audioBytes = Base64.decode(cleanBase64, Base64.DEFAULT)
                    val extension = detectAudioExtension(audioBytes)
                    tempFile = File.createTempFile("sos_live_chunk_${seq}_", extension, reactContext.cacheDir)
                    FileOutputStream(tempFile).use { it.write(audioBytes) }

                    val readyFile = tempFile
                    if (liveAudioGeneration.get() != gen) {
                        try { readyFile.delete() } catch (_: Exception) {}
                        settleLiveAudioResolve(promiseId, false)
                        return@execute
                    }

                    liveAudioHandler.post {
                        if (liveAudioGeneration.get() != gen) {
                            try { readyFile.delete() } catch (_: Exception) {}
                            settleLiveAudioResolve(promiseId, false)
                            return@post
                        }
                        try {
                            synchronized(liveAudioLock) {
                                releaseLiveAudioLocked()
                                currentLiveAudioTempFile = readyFile
                                currentPlayingSeq = seq
                                liveAudioPlayer = MediaPlayer().apply {
                                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                                        setAudioAttributes(
                                            AudioAttributes.Builder()
                                                .setUsage(AudioAttributes.USAGE_MEDIA)
                                                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                                                .build()
                                        )
                                    } else {
                                        @Suppress("DEPRECATION")
                                        setAudioStreamType(AudioManager.STREAM_MUSIC)
                                    }
                                    setDataSource(readyFile.absolutePath)
                                    setOnPreparedListener { mp ->
                                        var started = false
                                        var startError: Exception? = null
                                        var stale = false
                                        synchronized(liveAudioLock) {
                                            if (liveAudioGeneration.get() != gen || liveAudioPlayer !== mp) {
                                                stale = true
                                                try { mp.release() } catch (_: Exception) {}
                                                if (liveAudioPlayer === mp) liveAudioPlayer = null
                                                if (currentLiveAudioTempFile === readyFile) currentLiveAudioTempFile = null
                                            } else {
                                                try {
                                                    mp.start()
                                                    started = true
                                                } catch (startEx: Exception) {
                                                    startError = startEx
                                                    releaseLiveAudioLocked()
                                                    currentPlayingSeq = -1
                                                }
                                            }
                                        }
                                        if (stale) {
                                            try { readyFile.delete() } catch (_: Exception) {}
                                            settleLiveAudioResolve(promiseId, false)
                                        } else if (started) {
                                            settleLiveAudioResolve(promiseId, true)
                                        } else {
                                            try { readyFile.delete() } catch (_: Exception) {}
                                            settleLiveAudioReject(promiseId, "CHUNK_PLAY_ERROR", startError?.message, startError)
                                        }
                                    }
                                    setOnCompletionListener { mp ->
                                        synchronized(liveAudioLock) {
                                            try { mp.release() } catch (_: Exception) {}
                                            if (liveAudioPlayer === mp) {
                                                liveAudioPlayer = null
                                            }
                                            if (currentLiveAudioTempFile === readyFile) {
                                                currentLiveAudioTempFile = null
                                            }
                                        }
                                        try { readyFile.delete() } catch (_: Exception) {}

                                        if (liveAudioGeneration.get() == gen) {
                                            val map = Arguments.createMap()
                                            map.putInt("seq", seq)
                                            emitEvent("onLiveAudioChunkFinished", map)
                                        }
                                    }
                                    setOnErrorListener { mp, what, extra ->
                                        Log.w("SafeWalkServiceModule", "Live audio playback error for chunk #$seq (what=$what, extra=$extra)")
                                        synchronized(liveAudioLock) {
                                            try { mp.release() } catch (_: Exception) {}
                                            if (liveAudioPlayer === mp) {
                                                liveAudioPlayer = null
                                            }
                                            if (currentLiveAudioTempFile === readyFile) {
                                                currentLiveAudioTempFile = null
                                            }
                                        }
                                        try { readyFile.delete() } catch (_: Exception) {}

                                        settleLiveAudioReject(promiseId, "CHUNK_PLAY_ERROR", "MediaPlayer error $what/$extra")
                                        val map = Arguments.createMap()
                                        map.putInt("seq", seq)
                                        emitEvent("onLiveAudioChunkFinished", map)
                                        true
                                    }
                                    prepareAsync()
                                }
                            }
                        } catch (e: Exception) {
                            synchronized(liveAudioLock) {
                                releaseLiveAudioLocked()
                                currentPlayingSeq = -1
                            }
                            try { readyFile.delete() } catch (_: Exception) {}
                            Log.e("SafeWalkServiceModule", "Failed to play live chunk #$seq: ${e.message}")
                            settleLiveAudioReject(promiseId, "CHUNK_PLAY_ERROR", e.message, e)
                        }
                    }
                } catch (e: Exception) {
                    try { tempFile?.delete() } catch (_: Exception) {}
                    Log.e("SafeWalkServiceModule", "Failed to decode live chunk #$seq: ${e.message}")
                    settleLiveAudioReject(promiseId, "CHUNK_PLAY_ERROR", e.message, e)
                }
            }
        } catch (e: Exception) {
            settleLiveAudioReject(promiseId, "CHUNK_PLAY_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun stopLiveAudio(promise: Promise) {
        liveAudioGeneration.incrementAndGet()
        val promiseId = trackLiveAudioPromise(promise)
        try {
            liveAudioHandler.post {
                try {
                    synchronized(liveAudioLock) {
                        releaseLiveAudioLocked()
                        currentPlayingSeq = -1
                    }
                    settleLiveAudioResolve(promiseId, true)
                } catch (e: Exception) {
                    settleLiveAudioResolve(promiseId, false)
                }
            }
        } catch (e: Exception) {
            settleLiveAudioResolve(promiseId, false)
        }
    }

    @ReactMethod
    fun isLiveAudioPlaying(promise: Promise) {
        val playing = synchronized(liveAudioLock) {
            try {
                liveAudioPlayer?.isPlaying == true
            } catch (_: IllegalStateException) {
                false
            }
        }
        promise.resolve(playing)
    }

    @ReactMethod
    fun deleteLocalAudioFile(filePath: String, promise: Promise) {
        try {
            val cleaned = filePath.removePrefix("file://").trim()
            if (cleaned.isEmpty()) {
                promise.resolve(false)
                return
            }
            val target = File(cleaned).canonicalFile
            val cacheRoot = reactContext.cacheDir.canonicalFile
            if (!target.path.startsWith(cacheRoot.path + File.separator)) {
                Log.w("SafeWalkServiceModule", "Refusing to delete audio file outside cacheDir")
                promise.resolve(false)
                return
            }
            promise.resolve(if (target.exists()) target.delete() else false)
        } catch (_: Exception) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun updateRouteProgress(distanceMeters: Double, secondsRemaining: Double, promise: Promise) {
        if (!SafeWalkService.isServiceRunning) {
            promise.resolve(false)
            return
        }
        try {
            val intent = Intent(reactContext, SafeWalkService::class.java).apply {
                action = SafeWalkService.ACTION_UPDATE_PROGRESS
                putExtra(SafeWalkService.EXTRA_REMAINING_DISTANCE, distanceMeters)
                putExtra(SafeWalkService.EXTRA_REMAINING_SECONDS, secondsRemaining)
            }
            reactContext.startService(intent)
            promise.resolve(true)
        } catch (e: IllegalStateException) {
            val instance = SafeWalkService.activeInstance?.get()
            if (instance != null && distanceMeters >= 0.0) {
                instance.updateRouteProgressNatively(distanceMeters, secondsRemaining)
                promise.resolve(true)
            } else {
                Log.w("SafeWalkServiceModule", "Background startService blocked for updateRouteProgress: ${e.message}")
                promise.resolve(false)
            }
        } catch (e: Exception) {
            promise.reject("UPDATE_PROGRESS_FAILED", e.message)
        }
    }

    @ReactMethod
    fun consumeFailedMasterAudio(promise: Promise) {
        try {
            val prefs = reactContext.getSharedPreferences("safora_failed_master_audio", Context.MODE_PRIVATE)
            val raw = prefs.getString("entries", "[]") ?: "[]"
            prefs.edit().remove("entries").apply()
            promise.resolve(raw)
        } catch (e: Exception) {
            promise.resolve("[]")
        }
    }

    override fun invalidate() {
        super.invalidate()
        liveAudioGeneration.incrementAndGet()
        stopFakeCallInternal()
        liveAudioHandler.removeCallbacksAndMessages(null)
        val pendingIds = ArrayList(pendingLiveAudioPromises.keys)
        for (id in pendingIds) {
            pendingLiveAudioPromises.remove(id)?.resolve(false)
        }
        synchronized(sirenLock) {
            try {
                sirenPlayer?.let {
                    try {
                        if (it.isPlaying) {
                            it.stop()
                        }
                    } catch (_: IllegalStateException) {}
                    try { it.release() } catch (_: Exception) {}
                }
            } catch (_: Exception) {}
            sirenPlayer = null
        }
        synchronized(liveAudioLock) {
            releaseLiveAudioLocked()
            currentPlayingSeq = -1
        }
        isTtsInitialized = false
        try {
            tts?.shutdown()
        } catch (_: Exception) {}
        tts = null
        try {
            liveAudioDecodeExecutor.shutdown()
        } catch (_: Exception) {}
    }
}
