package com.mobile

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.os.Build
import android.widget.RemoteViews

/**
 * TRG-3: Minimal home-screen SOS widget routing taps strictly to the unexported
 * SaforaWidgetActionReceiver so third-party apps cannot trigger SOS broadcasts.
 */
class SaforaSosWidgetProvider : AppWidgetProvider() {

    override fun onUpdate(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetIds: IntArray,
    ) {
        val pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT or
            (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0)

        for (appWidgetId in appWidgetIds) {
            val intent = Intent(context, SaforaWidgetActionReceiver::class.java).apply {
                action = SaforaWidgetActionReceiver.ACTION_WIDGET_SOS
            }
            val pendingIntent = PendingIntent.getBroadcast(context, appWidgetId, intent, pendingFlags)
            val views = RemoteViews(context.packageName, R.layout.widget_sos).apply {
                setOnClickPendingIntent(R.id.widget_sos_button, pendingIntent)
            }
            appWidgetManager.updateAppWidget(appWidgetId, views)
        }
    }
}
