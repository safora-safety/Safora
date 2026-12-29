package com.mobile

import android.app.Activity
import android.app.Application
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import android.os.Bundle
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost

class MainApplication : Application(), ReactApplication {

  companion object {
    @Volatile
    var isMainActivityResumed: Boolean = false
      private set
  }

  override val reactHost: ReactHost by lazy {
    getDefaultReactHost(
      context = applicationContext,
      packageList =
        PackageList(this).packages.apply {
          add(SafeWalkServicePackage())
          add(SaforaTriggersPackage())
        },
    )
  }

  override fun onCreate() {
    super.onCreate()
    registerActivityLifecycleCallbacks(object : ActivityLifecycleCallbacks {
      override fun onActivityResumed(activity: Activity) {
        if (activity is MainActivity) {
          isMainActivityResumed = true
          GuardForegroundService.ensureRunningIfEnabled(activity)
        }
      }

      override fun onActivityPaused(activity: Activity) {
        if (activity is MainActivity) {
          isMainActivityResumed = false
        }
      }

      override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {}
      override fun onActivityStarted(activity: Activity) {}
      override fun onActivityStopped(activity: Activity) {}
      override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
      override fun onActivityDestroyed(activity: Activity) {
        if (activity is MainActivity) {
          isMainActivityResumed = false
        }
      }
    })
    createNotificationChannels()
    loadReactNative(this)
  }

  private fun createNotificationChannels() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val defaultSoundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
      val audioAttributes = AudioAttributes.Builder()
        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
        .setUsage(AudioAttributes.USAGE_NOTIFICATION)
        .build()

      val channel = NotificationChannel(
        "emergency_sos",
        "Emergency SOS Alerts",
        NotificationManager.IMPORTANCE_HIGH
      ).apply {
        description = "High-priority distress alerts, panic signals, and safety drills"
        enableLights(true)
        enableVibration(true)
        vibrationPattern = longArrayOf(0, 500, 200, 500, 200, 500)
        lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        setSound(defaultSoundUri, audioAttributes)
      }

      val notificationManager = getSystemService(NotificationManager::class.java)
      notificationManager?.createNotificationChannel(channel)

      // Clean up legacy safety_alerts channel so Notification Settings shows a single entry
      try {
        notificationManager?.deleteNotificationChannel("safety_alerts")
      } catch (_: Exception) {}
      // Create high-priority channel for Check-in timers, Scheduled walks, Advisories,
      // Safe Walk updates, Weather/Earthquake alerts, and SOS drills so newer Android
      // phones never silently bury them.
      val safetyVibration = longArrayOf(0, 250, 120, 250)
      val safetyChannel = NotificationChannel(
        "safety_alerts_v2",
        "Safety Alerts & Reminders",
        NotificationManager.IMPORTANCE_HIGH
      ).apply {
        description = "Check-in timers, scheduled walk reminders, weather & hazard advisories, and Safe Walk updates"
        enableLights(true)
        enableVibration(true)
        vibrationPattern = safetyVibration
        lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        setSound(defaultSoundUri, audioAttributes)
      }
      notificationManager?.createNotificationChannel(safetyChannel)
    }
  }
}
