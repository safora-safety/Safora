package com.mobile

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

/**
 * Minimal full-screen/lock-screen floating card shown when a background volume-button SOS
 * cannot silently start Android 14+ microphone FGS. Tapping "Record Audio Now" starts
 * SafeWalkService.ACTION_RECORD_AUDIO legally from an active foreground Activity.
 */
class SosAudioPromptActivity : Activity() {

    companion object {
        private const val TAG = "SosAudioPromptActivity"

        @Volatile
        var isShowing: Boolean = false
            private set
    }

    private var alertId: String = "emergency"
    private var started: Boolean = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        } else {
            @Suppress("DEPRECATION")
            window.addFlags(
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
                    WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON or
                    WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON,
            )
        }

        alertId = intent?.getStringExtra(SafeWalkService.EXTRA_ALERT_ID) ?: "emergency"

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#B3050814"))
            setPadding(dp(24), dp(24), dp(24), dp(24))
            setOnClickListener { finish() }
        }
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            view.setPadding(
                dp(24) + bars.left,
                dp(24) + bars.top,
                dp(24) + bars.right,
                dp(24) + bars.bottom,
            )
            insets
        }

        val scrollView = ScrollView(this).apply {
            isFillViewport = false
            overScrollMode = ScrollView.OVER_SCROLL_IF_CONTENT_SCROLLS
        }

        val cardBg = GradientDrawable().apply {
            setColor(Color.parseColor("#0F172A"))
            cornerRadius = dp(20).toFloat()
            setStroke(dp(2), Color.parseColor("#EF4444"))
        }

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = cardBg
            setPadding(dp(22), dp(22), dp(22), dp(20))
            isClickable = true
        }

        val badge = TextView(this).apply {
            text = "SOS SENT TO GUARDIANS"
            setTextColor(Color.parseColor("#FCA5A5"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            typeface = Typeface.DEFAULT_BOLD
            letterSpacing = 0.08f
        }

        val title = TextView(this).apply {
            text = "Start 30s Audio Evidence?"
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 20f)
            typeface = Typeface.DEFAULT_BOLD
            setPadding(0, dp(8), 0, dp(6))
        }

        val body = TextView(this).apply {
            text = "Your live GPS and SOS alert are already sent. Tap below to record 30 seconds of ambient audio."
            setTextColor(Color.parseColor("#CBD5E1"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            setPadding(0, 0, 0, dp(18))
        }

        val recordBtnBg = GradientDrawable().apply {
            setColor(Color.parseColor("#DC2626"))
            cornerRadius = dp(14).toFloat()
        }

        val recordBtn = Button(this).apply {
            text = "Record Audio Now"
            isAllCaps = false
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            typeface = Typeface.DEFAULT_BOLD
            background = recordBtnBg
            setPadding(dp(16), dp(14), dp(16), dp(14))
            setOnClickListener {
                startAudioAndClose()
            }
        }

        val dismissBtn = Button(this).apply {
            text = "Dismiss"
            isAllCaps = false
            setTextColor(Color.parseColor("#94A3B8"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            setBackgroundColor(Color.TRANSPARENT)
            setPadding(dp(12), dp(12), dp(12), dp(6))
            setOnClickListener {
                NativeSosSender.cancelPendingAudioPromptFallback()
                finish()
            }
        }

        card.addView(badge)
        card.addView(title)
        card.addView(body)
        card.addView(
            recordBtn,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ),
        )
        card.addView(
            dismissBtn,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply {
                topMargin = dp(6)
            },
        )

        scrollView.addView(
            card,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ),
        )
        root.addView(
            scrollView,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ),
        )
        setContentView(root)
    }

    override fun onResume() {
        super.onResume()
        isShowing = true
        NativeSosSender.cancelTapToRecordAudioNotification(applicationContext)
    }

    override fun onPause() {
        isShowing = false
        super.onPause()
    }

    override fun onDestroy() {
        isShowing = false
        super.onDestroy()
    }

    override fun onNewIntent(intent: Intent?) {
        super.onNewIntent(intent)
        setIntent(intent)
        val nextAlertId = intent?.getStringExtra(SafeWalkService.EXTRA_ALERT_ID)
        if (!nextAlertId.isNullOrBlank()) {
            alertId = nextAlertId
            started = false
        }
    }

    private fun startAudioAndClose() {
        if (started) return
        started = true
        NativeSosSender.cancelPendingAudioPromptFallback()
        try {
            val svcIntent = Intent(this, SafeWalkService::class.java).apply {
                action = SafeWalkService.ACTION_RECORD_AUDIO
                putExtra(SafeWalkService.EXTRA_ALERT_ID, alertId)
                // User-initiated tap must NOT re-trigger the alarm prompt loop if mic is busy
                putExtra(SafeWalkService.EXTRA_FALLBACK_PROMPT_ON_FAIL, false)
            }
            ContextCompat.startForegroundService(this, svcIntent)
            // Keep Activity briefly alive so Android 14+ allows mic FGS promotion; SafeWalkService cancels notif 9004 on success
            window?.decorView?.postDelayed({
                if (!isFinishing && !isDestroyed) {
                    finish()
                }
            }, 250L)
        } catch (e: Exception) {
            Log.e(TAG, "Failed to start SafeWalkService audio from prompt activity: ${e.message}", e)
            started = false
            finish()
        }
    }

    private fun dp(value: Int): Int =
        TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value.toFloat(),
            resources.displayMetrics,
        ).toInt()
}
