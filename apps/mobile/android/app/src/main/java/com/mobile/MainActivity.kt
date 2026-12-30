package com.mobile

import android.content.Intent
import android.os.Bundle
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.bridge.Arguments
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate

class MainActivity : ReactActivity() {

  companion object {
    const val EXTRA_NOTIF_DATA = "safora_notif_data"

    @Volatile
    var pendingNotificationData: String? = null

    fun clearPendingNotificationData() {
      pendingNotificationData = null
    }
  }

  /**
   * Required by react-native-screens to prevent crashes on Activity restart / re-open.
   */
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(null)
    captureNotificationIntent(intent)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    captureNotificationIntent(intent)
  }

  private fun captureNotificationIntent(incoming: Intent?) {
    val raw = incoming?.getStringExtra(EXTRA_NOTIF_DATA) ?: return
    if (raw.isBlank()) return
    incoming.removeExtra(EXTRA_NOTIF_DATA)
    pendingNotificationData = raw
    val map = Arguments.createMap().apply {
      putString("dataJson", raw)
    }
    SafeWalkServiceModule.emitEvent("onSaforaNotificationTap", map)
  }

  /**
   * Returns the name of the main component registered from JavaScript. This is used to schedule
   * rendering of the component.
   */
  override fun getMainComponentName(): String = "mobile"

  /**
   * Returns the instance of the [ReactActivityDelegate]. We use [DefaultReactActivityDelegate]
   * which allows you to enable New Architecture with a single boolean flags [fabricEnabled]
   */
  override fun createReactActivityDelegate(): ReactActivityDelegate =
      DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)
}
