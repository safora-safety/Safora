package com.mobile

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log

/**
 * Restores Guard Mode automatically after device reboot or app update
 * when the user explicitly left Guard Mode enabled and remains signed in.
 * Never wipes the user's preference if Android/OEM temporarily blocks background FGS start.
 */
class GuardBootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        if (
            action != Intent.ACTION_BOOT_COMPLETED &&
            action != Intent.ACTION_MY_PACKAGE_REPLACED
        ) {
            return
        }
        Log.i("GuardBootReceiver", "Received $action — checking Guard Mode state")
        GuardForegroundService.ensureRunningIfEnabled(context.applicationContext)
    }
}
