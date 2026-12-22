package com.adena.windowprotection

import com.adena.WindowProtection
import com.adena.specs.NativeAdenaWindowProtectionSpec
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.UiThreadUtil

/** Lets JS protect dialog windows (RN `Modal`) once they are shown. */
class AdenaWindowProtectionModule(reactContext: ReactApplicationContext) :
    NativeAdenaWindowProtectionSpec(reactContext) {

  override fun getName(): String = NAME

  override fun filterObscuredTouchesInAllWindows() {
    UiThreadUtil.runOnUiThread { WindowProtection.filterObscuredTouchesInAllWindows() }
  }

  companion object {
    const val NAME = "AdenaWindowProtection"
  }
}
