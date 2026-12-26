package com.mobile

import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.telephony.SmsManager
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject

/**
 * Unexported APK-only receiver confirming actual carrier SMS send and delivery outcomes
 * (sent / delivered / failed) and forwarding them to the backend delivery ledger.
 */
class SmsSentReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action ?: return
        val isDeliveredCallback = action == FlavorCapabilities.ACTION_SMS_DELIVERED
        if (action != FlavorCapabilities.ACTION_SMS_SENT && !isDeliveredCallback) return

        val contactId = intent.getIntExtra("contactId", -1)
        val tier = intent.getIntExtra("tier", 1).coerceIn(1, 3)
        val partIndex = intent.getIntExtra("partIndex", 0)
        val partCount = intent.getIntExtra("partCount", 1)
        val ok = resultCode == Activity.RESULT_OK

        // For multipart messages, report success only on final part (report any failure immediately)
        if (ok && partIndex < partCount - 1) return

        val status = when {
            !ok -> "failed"
            isDeliveredCallback -> "delivered"
            else -> "sent"
        }

        val errorMsg = if (ok) {
            null
        } else if (isDeliveredCallback) {
            when (resultCode) {
                Activity.RESULT_CANCELED -> "SMS delivery failed or rejected by carrier"
                else -> "SMS delivery failed (code=$resultCode)"
            }
        } else {
            when (resultCode) {
                SmsManager.RESULT_ERROR_GENERIC_FAILURE -> "Carrier generic failure"
                SmsManager.RESULT_ERROR_NO_SERVICE -> "No cellular service"
                SmsManager.RESULT_ERROR_NULL_PDU -> "Null SMS PDU"
                SmsManager.RESULT_ERROR_RADIO_OFF -> "Radio off / Airplane mode"
                else -> "SMS send failed (code=$resultCode)"
            }
        }

        if (!ok) {
            val phase = if (isDeliveredCallback) "delivery" else "send"
            Log.w("SmsSentReceiver", "SMS $phase failed for contactId=$contactId: $errorMsg")
        }

        val item = JSONObject().apply {
            if (contactId > 0) put("contactId", contactId)
            put("tier", tier)
            put("status", status)
            if (errorMsg != null) put("error", errorMsg)
        }
        val results = JSONArray().put(item)
        val pending = goAsync()
        NativeSosSender.reportSmsOutcomeAsync(context.applicationContext, results) {
            pending.finish()
        }
    }
}
