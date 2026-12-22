package com.adena.clock

import android.os.SystemClock
import android.provider.Settings
import com.adena.specs.NativeAdenaMonotonicClockSpec
import com.facebook.react.bridge.ReactApplicationContext

/** A clock the user cannot set: time since boot, deep sleep included. */
class AdenaMonotonicClockModule(reactContext: ReactApplicationContext) :
    NativeAdenaMonotonicClockSpec(reactContext) {

  override fun getName(): String = NAME

  override fun elapsedRealtimeMs(): Double = SystemClock.elapsedRealtime().toDouble()

  override fun bootId(): String =
      runCatching {
        Settings.Global.getInt(reactApplicationContext.contentResolver, Settings.Global.BOOT_COUNT).toString()
      }.getOrDefault("")

  companion object {
    const val NAME = "AdenaMonotonicClock"
  }
}
