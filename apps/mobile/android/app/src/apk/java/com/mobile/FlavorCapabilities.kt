package com.mobile

import android.Manifest
import android.accessibilityservice.AccessibilityServiceInfo
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import android.telephony.SmsManager
import android.telephony.SubscriptionManager
import android.util.Log
import android.view.accessibility.AccessibilityManager
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.atomic.AtomicInteger

/**
 * APK flavor implementation: full on-device SmsManager (TRK-8) and
 * opt-in VolumePanicAccessibilityService (TRG-4).
 */
object FlavorCapabilities {
    private const val TAG = "FlavorCapabilities-APK"
    const val FLAVOR_NAME = "apk"
    const val SMS_SUPPORTED = true
    const val VOLUME_TRIGGER_SUPPORTED = true

    const val ACTION_SMS_SENT = "com.mobile.action.SMS_SENT"
    const val ACTION_SMS_DELIVERED = "com.mobile.SMS_DELIVERED"
    private const val MAX_SMS_BATCH = 20
    private const val MAX_ERROR_LEN = 300
    private val requestCodeSeq = AtomicInteger(1000)

    private fun clampTier(raw: Int): Int = when (raw) {
        2 -> 2
        3 -> 3
        else -> 1
    }

    private fun makeResultObj(
        contact: JSONObject?,
        status: String,
        error: String? = null,
    ): JSONObject {
        return JSONObject().apply {
            if (contact != null) {
                val id = contact.optInt("id", -1)
                if (id > 0) put("contactId", id)
                put("tier", clampTier(contact.optInt("priorityTier", 1)))
            } else {
                put("tier", 1)
            }
            put("status", status)
            if (!error.isNullOrBlank()) {
                put("error", error.take(MAX_ERROR_LEN))
            }
        }
    }

    /**
     * Send SMS in parallel via user's SIM (up to 2 multipart segments).
     * Reports "queued" synchronously on successful SmsManager handoff;
     * SmsSentReceiver receives carrier confirmation/failure asynchronously.
     */
    fun sendEmergencySms(
        context: Context,
        message: String,
        contacts: JSONArray,
        subscriptionId: Int = -1,
        onResult: ((JSONArray) -> Unit)? = null,
    ) {
        val granted = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.SEND_SMS,
        ) == PackageManager.PERMISSION_GRANTED

        val results = JSONArray()
        val limit = minOf(contacts.length(), MAX_SMS_BATCH)
        if (!granted) {
            for (i in 0 until limit) {
                val c = contacts.optJSONObject(i) ?: continue
                results.put(makeResultObj(c, "failed", "SEND_SMS permission not granted"))
            }
            onResult?.invoke(results)
            return
        }

        if (message.isBlank()) {
            onResult?.invoke(results)
            return
        }

        val validSubId = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            SubscriptionManager.isValidSubscriptionId(subscriptionId)
        } else {
            subscriptionId >= 0
        }

        val smsManager = try {
            if (validSubId && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                context.getSystemService(SmsManager::class.java)
                    ?.createForSubscriptionId(subscriptionId)
            } else if (validSubId && Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP_MR1) {
                @Suppress("DEPRECATION")
                SmsManager.getSmsManagerForSubscriptionId(subscriptionId)
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                context.getSystemService(SmsManager::class.java)
            } else {
                @Suppress("DEPRECATION")
                SmsManager.getDefault()
            }
        } catch (e: Exception) {
            Log.w(TAG, "Failed acquiring SmsManager: ${e.message}")
            null
        }

        if (smsManager == null) {
            for (i in 0 until limit) {
                val c = contacts.optJSONObject(i) ?: continue
                results.put(makeResultObj(c, "failed", "SmsManager unavailable"))
            }
            onResult?.invoke(results)
            return
        }

        val divided = smsManager.divideMessage(message)
        if (divided.isNullOrEmpty()) {
            onResult?.invoke(results)
            return
        }
        val parts = if (divided.size > 2) ArrayList(divided.subList(0, 2)) else divided

        val pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT or
            (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0)

        for (i in 0 until limit) {
            val c = contacts.optJSONObject(i) ?: continue
            val phone = c.optString("phone", "").trim()
            if (phone.length < 7) {
                results.put(makeResultObj(c, "failed", "Invalid phone number"))
                continue
            }

            val contactId = c.optInt("id", -1)
            val tier = clampTier(c.optInt("priorityTier", 1))

            try {
                if (parts.size > 1) {
                    val sentIntents = ArrayList<PendingIntent>(parts.size)
                    val deliveryIntents = ArrayList<PendingIntent>(parts.size)
                    for (pIdx in parts.indices) {
                        val sentReqCode = requestCodeSeq.incrementAndGet() and 0x7FFFFFFF
                        sentIntents.add(
                            PendingIntent.getBroadcast(
                                context,
                                sentReqCode,
                                Intent(context, SmsSentReceiver::class.java).apply {
                                    action = ACTION_SMS_SENT
                                    putExtra("contactId", contactId)
                                    putExtra("tier", tier)
                                    putExtra("partIndex", pIdx)
                                    putExtra("partCount", parts.size)
                                },
                                pendingFlags,
                            ),
                        )
                        val deliveryReqCode = requestCodeSeq.incrementAndGet() and 0x7FFFFFFF
                        deliveryIntents.add(
                            PendingIntent.getBroadcast(
                                context,
                                deliveryReqCode,
                                Intent(context, SmsSentReceiver::class.java).apply {
                                    action = ACTION_SMS_DELIVERED
                                    putExtra("contactId", contactId)
                                    putExtra("tier", tier)
                                    putExtra("partIndex", pIdx)
                                    putExtra("partCount", parts.size)
                                },
                                pendingFlags,
                            ),
                        )
                    }
                    smsManager.sendMultipartTextMessage(phone, null, parts, sentIntents, deliveryIntents)
                } else {
                    val sentReqCode = requestCodeSeq.incrementAndGet() and 0x7FFFFFFF
                    val sentIntent = PendingIntent.getBroadcast(
                        context,
                        sentReqCode,
                        Intent(context, SmsSentReceiver::class.java).apply {
                            action = ACTION_SMS_SENT
                            putExtra("contactId", contactId)
                            putExtra("tier", tier)
                            putExtra("partIndex", 0)
                            putExtra("partCount", 1)
                        },
                        pendingFlags,
                    )
                    val deliveryReqCode = requestCodeSeq.incrementAndGet() and 0x7FFFFFFF
                    val deliveryIntent = PendingIntent.getBroadcast(
                        context,
                        deliveryReqCode,
                        Intent(context, SmsSentReceiver::class.java).apply {
                            action = ACTION_SMS_DELIVERED
                            putExtra("contactId", contactId)
                            putExtra("tier", tier)
                            putExtra("partIndex", 0)
                            putExtra("partCount", 1)
                        },
                        pendingFlags,
                    )
                    smsManager.sendTextMessage(phone, null, parts[0], sentIntent, deliveryIntent)
                }
                results.put(makeResultObj(c, "queued"))
            } catch (e: Exception) {
                Log.w(TAG, "SMS send failed for contact index $i: ${e.message}")
                results.put(makeResultObj(c, "failed", e.message ?: "SmsManager error"))
            }
        }

        onResult?.invoke(results)
    }

    fun isVolumeTriggerEnabled(context: Context): Boolean {
        return try {
            val am = context.getSystemService(Context.ACCESSIBILITY_SERVICE) as? AccessibilityManager
                ?: return false
            val expectedClass = "${context.packageName}.VolumePanicAccessibilityService"
            val enabledServices = am.getEnabledAccessibilityServiceList(
                AccessibilityServiceInfo.FEEDBACK_ALL_MASK,
            )
            enabledServices.any {
                it.resolveInfo.serviceInfo.packageName == context.packageName &&
                    (it.resolveInfo.serviceInfo.name == expectedClass ||
                        it.resolveInfo.serviceInfo.name == ".VolumePanicAccessibilityService")
            }
        } catch (_: Exception) {
            false
        }
    }

    fun openAccessibilitySettings(context: Context): Boolean {
        return try {
            val intent = Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK
            }
            context.startActivity(intent)
            true
        } catch (e: Exception) {
            Log.w(TAG, "Unable to open accessibility settings: ${e.message}")
            false
        }
    }
}
