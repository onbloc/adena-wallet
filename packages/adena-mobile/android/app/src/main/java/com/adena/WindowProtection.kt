package com.adena

import android.app.Activity
import android.os.Build
import android.view.Window
import android.view.WindowManager
import com.facebook.react.interfaces.ExtraWindowEventListener

/**
 * Wallet windows are secure: no screenshots, screen recording or recents thumbnail on every API
 * level. RN `Modal` dialogs copy FLAG_SECURE from their activity. Debug builds skip FLAG_SECURE so
 * screenshots, screen recording and E2E captures work during development; release builds always set it.
 */
object WindowProtection {
  fun apply(activity: Activity) {
    if (!BuildConfig.DEBUG) {
      activity.window.setFlags(
          WindowManager.LayoutParams.FLAG_SECURE,
          WindowManager.LayoutParams.FLAG_SECURE,
      )
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      activity.setRecentsScreenshotEnabled(false)
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      activity.window.setHideOverlayWindows(true)
    }
  }

  // Drops touches that pass through another app's overlay (tapjacking).
  fun filterObscuredTouches(activity: Activity) {
    activity.window.decorView.filterTouchesWhenObscured = true
  }

  // The same for RN `Modal` dialogs, which announce their window as they show it, before it can take input.
  val dialogWindowFilter =
      object : ExtraWindowEventListener {
        override fun onExtraWindowCreate(window: Window) {
          window.decorView.filterTouchesWhenObscured = true
        }

        override fun onExtraWindowDestroy(window: Window) = Unit
      }
}
