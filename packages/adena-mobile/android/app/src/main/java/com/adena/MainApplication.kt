package com.adena

import android.app.Application
import com.adena.biometric.AdenaBiometricVaultPackage
import com.adena.clipboard.AdenaSecureClipboardPackage
import com.adena.clock.AdenaMonotonicClockPackage
import com.adena.cloudbackup.AdenaCloudBackupPackage
import com.adena.injectsheet.AdenaInjectSheetPackage
import com.adena.network.AdenaStrictHttpPackage
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactInstanceEventListener
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.bridge.ReactContext
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost
import io.invertase.firebase.appcheck.ReactNativeFirebaseAppCheckPackage

class MainApplication : Application(), ReactApplication {

  override val reactHost: ReactHost by lazy {
    getDefaultReactHost(
      context = applicationContext,
      packageList =
        PackageList(this).packages.apply {
          // App Check's module reads the default FirebaseApp when created, which builds without google-services.json lack.
          if (!BuildConfig.HAS_FIREBASE_CONFIG) {
            removeAll { it is ReactNativeFirebaseAppCheckPackage }
          }
          add(AdenaInjectSheetPackage())
          add(AdenaBiometricVaultPackage())
          add(AdenaCloudBackupPackage())
          add(AdenaSecureClipboardPackage())
          add(AdenaMonotonicClockPackage())
          add(AdenaStrictHttpPackage())
        },
    )
  }

  override fun onCreate() {
    super.onCreate()
    loadReactNative(this)
    reactHost.addReactInstanceEventListener(
        object : ReactInstanceEventListener {
          override fun onReactContextInitialized(context: ReactContext) {
            context.addExtraWindowEventListener(WindowProtection.dialogWindowFilter)
          }
        },
    )
  }
}
