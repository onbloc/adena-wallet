package com.adena

import android.content.Intent
import android.content.res.Configuration
import android.os.Bundle
import android.view.ViewGroup
import android.view.ViewTreeObserver
import androidx.core.view.WindowInsetsControllerCompat
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate

class MainActivity : ReactActivity() {

  private var launchBackgroundReleased = false

  override fun onCreate(savedInstanceState: Bundle?) {
    WindowProtection.apply(this)
    // Another app can start this exported activity with a link; only InjectSheetActivity takes dApp requests.
    intent?.data = null
    // react-native-screens cannot restore fragments, so saved state is not passed on.
    super.onCreate(null)
    WindowProtection.filterObscuredTouches(this)
    applyNavigationBarAppearance(resources.configuration)
    releaseLaunchBackgroundAfterFirstContent()
  }

  override fun onNewIntent(intent: Intent) {
    intent.data = null
    setIntent(intent)
    super.onNewIntent(intent)
  }

  // The launch art (a large bitmap) is the window background only until React draws its splash over it;
  // then the theme canvas replaces it, so it is not kept in memory or shown in light theme.
  private fun releaseLaunchBackgroundAfterFirstContent() {
    val content = findViewById<ViewGroup>(android.R.id.content)

    content.viewTreeObserver.addOnPreDrawListener(object : ViewTreeObserver.OnPreDrawListener {
      override fun onPreDraw(): Boolean {
        val root = content.getChildAt(0) as? ViewGroup

        if (root != null && root.childCount > 0) {
          content.viewTreeObserver.removeOnPreDrawListener(this)
          // After this frame, which already shows React's opaque splash.
          content.post {
            launchBackgroundReleased = true
            window.setBackgroundDrawableResource(R.color.window_canvas)
          }
        }

        return true
      }
    })
  }

  // uiMode is handled in place, so a theme switch (OS or Appearance.setColorScheme) lands here.
  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    applyNavigationBarAppearance(newConfig)
  }

  // Edge-to-edge sets the navigation bar icons once at launch; keep them readable, and the canvas in step, after a switch.
  private fun applyNavigationBarAppearance(config: Configuration) {
    val night = config.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
    if (launchBackgroundReleased) {
      window.setBackgroundDrawableResource(R.color.window_canvas)
    }

    WindowInsetsControllerCompat(window, window.decorView).isAppearanceLightNavigationBars = !night
  }

  override fun getMainComponentName(): String = "Adena"

  override fun createReactActivityDelegate(): ReactActivityDelegate =
      DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)
}
