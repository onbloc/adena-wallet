package com.adena.clipboard

import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PersistableBundle
import android.view.View
import android.view.ViewTreeObserver
import com.adena.specs.NativeAdenaSecureClipboardSpec
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.bridge.ReactApplicationContext

/** Puts a secret on the clipboard flagged as sensitive, so the system clipboard preview masks it. */
class AdenaSecureClipboardModule(reactContext: ReactApplicationContext) :
    NativeAdenaSecureClipboardSpec(reactContext), LifecycleEventListener {

  private val handler = Handler(Looper.getMainLooper())
  // The timer outlives the screen: only with the app gone from the front may it clear a clip it cannot read.
  private val clearTask = Runnable { clearIfExpired(mayClearUnreadable = !SecureClipboardExpiry.appResumed) }
  // Runs a deferred check: with focus the clip is readable, so another copy is kept.
  private val focusListener = ViewTreeObserver.OnWindowFocusChangeListener { hasFocus -> if (hasFocus) clearIfExpired() }
  private var focusView: View? = null

  init {
    // Eagerly created at app start: enforces a deadline missed while the process was dead. Before focus the
    // clip cannot be read, so it is left to the focus listener; an expired copy gets no timer.
    clearIfExpired()
    SecureClipboardExpiry.pendingDelayMs(reactContext)?.let { handler.postDelayed(clearTask, it) }
    reactContext.addLifecycleEventListener(this)
  }

  override fun getName(): String = NAME

  override fun setSensitiveString(value: String, expiresInMs: Double) {
    val clipboard = reactApplicationContext.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return
    val delayMs = expiresInMs.toLong().coerceAtLeast(MIN_EXPIRY_MS)
    handler.removeCallbacks(clearTask)
    SecureClipboardExpiry.arm(reactApplicationContext, value, delayMs)

    val clip = ClipData.newPlainText("", value)
    clip.description.extras = PersistableBundle().apply { putBoolean(EXTRA_IS_SENSITIVE, true) }
    clipboard.setPrimaryClip(clip)
    // Fast path while the process lives; the alarm covers process death and deep sleep (uptime pauses).
    handler.postDelayed(clearTask, delayMs)
  }

  override fun cancelExpiry() {
    handler.removeCallbacks(clearTask)
    SecureClipboardExpiry.cancel(reactApplicationContext)
  }

  override fun onHostResume() {
    SecureClipboardExpiry.appResumed = true
    clearIfExpired()
    watchFocus(reactApplicationContext.currentActivity?.window?.decorView)
  }

  override fun onHostPause() = leaveFront()

  override fun onHostDestroy() = leaveFront()

  private fun leaveFront() {
    SecureClipboardExpiry.appResumed = false
    watchFocus(null)
  }

  override fun invalidate() {
    SecureClipboardExpiry.appResumed = false
    reactApplicationContext.removeLifecycleEventListener(this)
    handler.removeCallbacks(clearTask)
    handler.post { watchFocus(null) }
    super.invalidate()
  }

  private fun clearIfExpired(mayClearUnreadable: Boolean = false) {
    SecureClipboardExpiry.clearIfExpired(
        reactApplicationContext,
        focused = reactApplicationContext.currentActivity?.hasWindowFocus() == true,
        mayClearUnreadable = mayClearUnreadable,
    )
  }

  // Main thread only (lifecycle callbacks).
  private fun watchFocus(view: View?) {
    if (view === focusView) return
    focusView?.viewTreeObserver?.takeIf { it.isAlive }?.removeOnWindowFocusChangeListener(focusListener)
    focusView = view
    view?.viewTreeObserver?.addOnWindowFocusChangeListener(focusListener)
  }

  companion object {
    const val NAME = "AdenaSecureClipboard"
    private const val MIN_EXPIRY_MS = 1_000L

    // The extra is honored from API 33; older versions ignore it.
    private val EXTRA_IS_SENSITIVE =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) ClipDescription.EXTRA_IS_SENSITIVE
        else "android.content.extra.IS_SENSITIVE"
  }
}
