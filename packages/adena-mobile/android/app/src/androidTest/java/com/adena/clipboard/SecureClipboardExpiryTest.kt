package com.adena.clipboard

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.SystemClock
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.adena.MainActivity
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

/** Runs on a device or emulator. The test process has no focused window unless it opens the app. */
@RunWith(AndroidJUnit4::class)
class SecureClipboardExpiryTest {

  private val instrumentation = InstrumentationRegistry.getInstrumentation()
  private val context: Context = instrumentation.targetContext
  private val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager

  @Before
  fun requiresHiddenClipboard() = assumeTrue(Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q)

  @After
  fun cancel() = SecureClipboardExpiry.cancel(context)

  private fun put(text: String) = clipboard.setPrimaryClip(ClipData.newPlainText("", text))

  // Arms far ahead, so no real alarm fires during the test, then moves the deadline into the past.
  private fun armExpired() {
    SecureClipboardExpiry.arm(context, SECRET, 600_000)
    context.getSharedPreferences("adena_secure_clipboard", Context.MODE_PRIVATE).edit()
        .putLong("wall_deadline", System.currentTimeMillis() - 1)
        .commit()
  }

  private fun <T> focused(block: () -> T): T {
    val intent = Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    val activity = instrumentation.startActivitySync(intent)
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
  fun theAlarmLeavesAClipItCannotRead() {
    put("an address")
    armExpired()

    SecureClipboardClearReceiver().onReceive(context, Intent())

    assertNotNull(SecureClipboardExpiry.remainingMs(context))
    assertEquals("an address", clipText())
  }

  @Test
  fun theFocusedCheckKeepsAnotherCopy() {
    put("an address")
    armExpired()

    focused { SecureClipboardExpiry.clearIfExpired(context, focused = true) }

    assertEquals("an address", clipText())
    assertNull(SecureClipboardExpiry.remainingMs(context))
  }

  @Test
  fun theFocusedCheckClearsTheSecret() {
    put(SECRET)
    armExpired()

    focused { SecureClipboardExpiry.clearIfExpired(context, focused = true) }

    assertNotEquals(SECRET, clipText())
    assertNull(SecureClipboardExpiry.remainingMs(context))
  }

  @Test
  fun aPendingCopyIsNotCleared() {
    SecureClipboardExpiry.arm(context, SECRET, 60_000)

    assertFalse(SecureClipboardExpiry.clearIfExpired(context, focused = false))
    assertNotNull(SecureClipboardExpiry.remainingMs(context))
  }

  private companion object {
    const val SECRET = "secret phrase"
  }
}
