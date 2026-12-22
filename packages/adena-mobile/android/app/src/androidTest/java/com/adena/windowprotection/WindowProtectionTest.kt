package com.adena.windowprotection

import android.app.Dialog
import android.content.Intent
import android.view.View
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.adena.MainActivity
import com.adena.WindowProtection
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Runs on a device or emulator: a dialog window, like an RN `Modal`, is reached from outside its activity. */
@RunWith(AndroidJUnit4::class)
class WindowProtectionTest {

  private val instrumentation = InstrumentationRegistry.getInstrumentation()

  @Test
  fun filtersObscuredTouchesOnDialogWindows() {
    val intent = Intent(instrumentation.targetContext, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    val activity = instrumentation.startActivitySync(intent)
    lateinit var root: View
    lateinit var dialog: Dialog
    instrumentation.runOnMainSync {
      dialog = Dialog(activity).apply { setContentView(View(activity)); show() }
      root = dialog.window!!.decorView
    }
    instrumentation.waitForIdleSync()

    instrumentation.runOnMainSync {
      assertFalse(root.filterTouchesWhenObscured)
      WindowProtection.filterObscuredTouchesInAllWindows()
      assertTrue(root.filterTouchesWhenObscured)
      dialog.dismiss()
      activity.finish()
    }
  }
}
