package com.adena

import android.annotation.SuppressLint
import android.app.Activity
import android.os.Build
import android.view.View
import android.view.WindowManager
import android.view.inspector.WindowInspector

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

  // The same for every window of the process, so dialogs shown so far are covered too. Main thread only.
  fun filterObscuredTouchesInAllWindows() {
    val roots =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) WindowInspector.getGlobalWindowViews()
        else legacyWindowViews()
    roots.forEach { it.filterTouchesWhenObscured = true }
  }

  // API 24-28 have no public list of window roots; nothing is filtered if the internals differ.
  @SuppressLint("PrivateApi", "DiscouragedPrivateApi")
  private fun legacyWindowViews(): List<View> =
      runCatching {
        val type = Class.forName("android.view.WindowManagerGlobal")
        val global = type.getMethod("getInstance").invoke(null)
        val views = type.getDeclaredField("mViews").apply { isAccessible = true }.get(global)
        (views as List<*>).filterIsInstance<View>()
      }.getOrDefault(emptyList())
}
