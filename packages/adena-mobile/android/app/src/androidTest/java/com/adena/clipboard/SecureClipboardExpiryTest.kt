package com.adena.clipboard

import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.SystemClock
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/** Runs on a device or emulator. The test process has no focused window unless it opens the probe activity. */
@RunWith(AndroidJUnit4::class)
class SecureClipboardExpiryTest {

  private val instrumentation = InstrumentationRegistry.getInstrumentation()
  private val context: Context = instrumentation.targetContext
  private val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
  private val hash = SecureClipboardExpiry.sha256(SECRET)

  @Before
  fun inBackground() {
    assumeTrue(Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q)
    SecureClipboardExpiry.appResumed = false
  }

  @After
  fun cancel() {
    SecureClipboardExpiry.appResumed = false
    SecureClipboardExpiry.cancel(context)
  }

  private fun put(text: String) = clipboard.setPrimaryClip(ClipData.newPlainText("", text))

  // Arms far ahead, so no real alarm fires during the test, then moves the deadline into the past.
  private fun armExpired() {
    SecureClipboardExpiry.arm(context, SECRET, 600_000)
    context.getSharedPreferences("adena_secure_clipboard", Context.MODE_PRIVATE).edit()
        .putLong("wall_deadline", System.currentTimeMillis() - 1)
        .commit()
  }

  private fun <T> focused(block: () -> T): T {
    val intent = Intent(context, ClipboardProbeActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    val activity: Activity = instrumentation.startActivitySync(intent)
    try {
      waitUntil { activity.hasWindowFocus() }
      var result: Result<T>? = null
      instrumentation.runOnMainSync { result = runCatching(block) }
      return result!!.getOrThrow()
    } finally {
      instrumentation.runOnMainSync { activity.finish() }
      // Until the focus is gone the clip stays readable.
      waitUntil { clipboard.primaryClip == null }
    }
  }

  private fun clipText(): String = focused { clipboard.primaryClip?.getItemAt(0)?.text?.toString().orEmpty() }

  private fun waitUntil(condition: () -> Boolean) {
    val end = SystemClock.uptimeMillis() + 10_000
    while (!condition()) {
      assertTrue("timed out", SystemClock.uptimeMillis() < end)
      SystemClock.sleep(50)
    }
  }

  @Test
  fun expiryInTheBackgroundEmptiesAClipItCannotRead() {
    put(SECRET)
    assertEquals(SECRET, clipText())
    armExpired()

    SecureClipboardExpiry.clearIfExpired(context, focused = false, mayClearUnreadable = true)

    assertNotEquals(SECRET, clipText())
    assertNull(SecureClipboardExpiry.remainingMs(context))
  }

  @Test
  fun aCheckWithoutFocusOnResumeLeavesTheClipForLater() {
    put("an address")
    armExpired()

    val outcome = SecureClipboardExpiry.clearIfExpired(context, focused = false, mayClearUnreadable = false)

    assertEquals(SecureClipboardExpiry.Outcome.DEFERRED, outcome)
    assertNotNull(SecureClipboardExpiry.remainingMs(context))
    assertEquals("an address", clipText())
  }

  @Test
  fun theFocusedCheckKeepsAnotherCopy() {
    put("an address")
    armExpired()

    focused { SecureClipboardExpiry.clearIfExpired(context, focused = true, mayClearUnreadable = false) }

    assertEquals("an address", clipText())
    assertNull(SecureClipboardExpiry.remainingMs(context))
  }

  @Test
  fun theFocusedCheckClearsTheSecret() {
    put(SECRET)
    armExpired()

    focused { SecureClipboardExpiry.clearIfExpired(context, focused = true, mayClearUnreadable = false) }

    assertNotEquals(SECRET, clipText())
    assertNull(SecureClipboardExpiry.remainingMs(context))
  }

  @Test
  fun theAlarmClearsWhileTheAppIsInTheBackground() {
    put(SECRET)
    armExpired()

    SecureClipboardClearReceiver().onReceive(context, Intent())

    assertNotEquals(SECRET, clipText())
    assertNull(SecureClipboardExpiry.remainingMs(context))
  }

  @Test
  fun theAlarmWaitsWhileTheResumedAppCannotRead() {
    put("an address")
    armExpired()
    SecureClipboardExpiry.appResumed = true

    SecureClipboardClearReceiver().onReceive(context, Intent())

    assertNotNull(SecureClipboardExpiry.remainingMs(context))
    assertEquals("an address", clipText())
  }

  @Test
  fun noTimerIsStartedForAnExpiredCopy() {
    armExpired()

    assertNull(SecureClipboardExpiry.pendingDelayMs(context))
  }

  @Test
  fun aPendingCopyKeepsItsTimer() {
    SecureClipboardExpiry.arm(context, SECRET, 60_000)

    assertNotNull(SecureClipboardExpiry.pendingDelayMs(context))
    val outcome = SecureClipboardExpiry.clearIfExpired(context, focused = false, mayClearUnreadable = true)
    assertEquals(SecureClipboardExpiry.Outcome.NOTHING_DUE, outcome)
    assertNotNull(SecureClipboardExpiry.remainingMs(context))
  }

  @Test
  fun aReadableClipIsClearedOnlyWhileItHoldsTheSecret() {
    assertTrue(SecureClipboardExpiry.shouldClear(readable = false, current = null, hash = hash))
    assertTrue(SecureClipboardExpiry.shouldClear(readable = true, current = SECRET, hash = hash))
    assertFalse(SecureClipboardExpiry.shouldClear(readable = true, current = "an address", hash = hash))
    assertFalse(SecureClipboardExpiry.shouldClear(readable = true, current = null, hash = hash))
  }

  private companion object {
    const val SECRET = "secret phrase"
  }
}
