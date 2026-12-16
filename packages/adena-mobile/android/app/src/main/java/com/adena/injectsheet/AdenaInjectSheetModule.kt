package com.adena.injectsheet

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import com.adena.specs.NativeAdenaInjectSheetSpec
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import java.lang.ref.WeakReference
import java.util.Collections
import java.util.concurrent.ConcurrentHashMap

/** Ends an inject sheet, addressed by its launch token: opens the dApp callback with the response, or just closes. */
class AdenaInjectSheetModule(reactContext: ReactApplicationContext) : NativeAdenaInjectSheetSpec(reactContext) {

  init {
    instance = WeakReference(this)
  }

  override fun getName(): String = NAME

  override fun complete(sheetToken: String, callbackUrl: String, pinnedOnly: Boolean, promise: Promise) {
    val caller = launched.remove(sheetToken)
    val activity = sheet(sheetToken)
    if (activity == null) {
      // The sheet closed while JS was still signing; the dApp must still get the result.
      // Without a caller entry the token is unknown or already answered.
      val opened = caller != null && isAllowedCallback(callbackUrl) &&
          openCallback(reactApplicationContext.applicationContext, Uri.parse(callbackUrl), caller.packageName, pinnedOnly)
      promise.resolve(opened)
      return
    }
    // Each live sheet answers once, even if its caller entry is gone.
    if (!activity.claimAnswer()) {
      promise.resolve(true)
      return
    }
    val callerPackage = caller?.packageName ?: activity.callerPackage
    activity.runOnUiThread {
      // The response goes only to the callback the user reviewed, never back to the launching app:
      // a caller can claim any callback origin, so a result intent would hand it another origin's response.
      val opened = isAllowedCallback(callbackUrl) && openCallback(activity, Uri.parse(callbackUrl), callerPackage, pinnedOnly)
      // Left open when nothing opened, so the user learns the dApp got no answer; JS then dismisses it.
      if (opened) {
        activity.setResult(Activity.RESULT_OK)
        activity.finish()
      }
      promise.resolve(opened)
    }
  }

  override fun dismiss(sheetToken: String) {
    launched.remove(sheetToken)
    val activity = sheet(sheetToken) ?: return
    activity.claimAnswer()
    activity.runOnUiThread {
      activity.setResult(Activity.RESULT_CANCELED)
      activity.finish()
    }
  }

  override fun openBrowsable(callbackUrl: String, promise: Promise) {
    promise.resolve(
        isAllowedCallback(callbackUrl) &&
            openCallback(reactApplicationContext.applicationContext, Uri.parse(callbackUrl), null, false))
  }

  override fun canOpenInPackage(callbackUrl: String, packageName: String): Boolean =
      isAllowedCallback(callbackUrl) && packageIntent(reactApplicationContext, Uri.parse(callbackUrl), packageName) != null

  override fun setBusy(sheetToken: String, busy: Boolean) {
    sheets[sheetToken]?.get()?.busy = busy
  }

  // Any app can claim an app scheme, so an app callback goes to the launching package when that package opens it.
  // Otherwise (a browser launched it, or pinnedOnly is false after a warning) only BROWSABLE handlers may open it.
  // https reaches its domain's verified app or a browser. False when nothing opened.
  private fun openCallback(context: Context, uri: Uri, callerPackage: String?, pinnedOnly: Boolean): Boolean {
    val https = uri.scheme.equals("https", ignoreCase = true)
    if (!https && callerPackage != null) {
      val pinned = packageIntent(context, uri, callerPackage)
      if (pinned != null && startQuietly(context, pinned)) return true
    }
    if (!https && pinnedOnly) return false
    val browsable = Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE)
    if (startQuietly(context, browsable)) return true
    return https && callerPackage != null && startQuietly(context, Intent(Intent.ACTION_VIEW, uri).setPackage(callerPackage))
  }

  // An intent only packageName opens for uri: a BROWSABLE component first, then any exported VIEW handler.
  // The launching app is visible to Adena without a <queries> entry, as it started Adena's activity.
  private fun packageIntent(context: Context, uri: Uri, packageName: String): Intent? {
    val browsable = Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE).setPackage(packageName)
    val plain = Intent(Intent.ACTION_VIEW, uri).setPackage(packageName)
    return listOf(browsable, plain).firstOrNull { resolves(context, it) }
  }

  @Suppress("DEPRECATION")
  private fun resolves(context: Context, intent: Intent): Boolean =
      context.packageManager.queryIntentActivities(intent, PackageManager.MATCH_DEFAULT_ONLY).isNotEmpty()

  // False when nothing may handle the intent (e.g. the dApp was uninstalled).
  private fun startQuietly(context: Context, intent: Intent): Boolean =
      try {
        context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        true
      } catch (_: ActivityNotFoundException) {
        false
      } catch (_: SecurityException) {
        false
      }

  private fun sheet(token: String): InjectSheetActivity? = sheets[token]?.get()?.takeUnless { it.isFinishing }

  // Defence in depth: the JS protocol already restricts callbacks to https and app schemes.
  private fun isAllowedCallback(url: String): Boolean {
    val scheme = Uri.parse(url).scheme?.lowercase() ?: return false
    return scheme !in BLOCKED_SCHEMES
  }

  companion object {
    const val NAME = "AdenaInjectSheet"

    // Keep equal to BLOCKED_CALLBACK_SCHEMES in src/deeplink/dapp-protocol.ts (checked by a unit test).
    private val BLOCKED_SCHEMES = setOf(
        "http", "javascript", "vbscript", "data", "file", "about", "blob", "filesystem", "content",
        "intent", "android-app", "market", "itms", "itms-apps", "itms-appss", "itms-services",
        "tel", "telprompt", "sms", "smsto", "mms", "mmsto", "mailto", "facetime", "facetime-audio",
        "adena",
    )

    private const val MAX_LAUNCHED = 32

    private class Caller(val packageName: String?)

    private val sheets = ConcurrentHashMap<String, WeakReference<InjectSheetActivity>>()
    // Outlives the activity so a late complete can still reach the callback; answered once. The cap evicts
    // only entries whose sheet is gone, so a live sheet always keeps its caller.
    private val launched: MutableMap<String, Caller> = Collections.synchronizedMap(LinkedHashMap())
    @Volatile private var instance: WeakReference<AdenaInjectSheetModule>? = null

    fun register(token: String, activity: InjectSheetActivity) {
      sheets[token] = WeakReference(activity)
      synchronized(launched) {
        launched[token] = Caller(activity.callerPackage)
        var excess = launched.size - MAX_LAUNCHED
        val tokens = launched.keys.iterator()
        while (excess > 0 && tokens.hasNext()) {
          if (sheets[tokens.next()]?.get() == null) {
            tokens.remove()
            excess--
          }
        }
      }
    }

    fun unregister(token: String) {
      sheets.remove(token)
    }

    /** Asks JS to answer the dApp for this sheet; false when no module is alive to receive it. */
    fun requestDismiss(token: String): Boolean {
      val module = instance?.get() ?: return false
      if (!module.reactApplicationContext.hasActiveReactInstance()) {
        return false
      }
      module.emitOnDismissRequest(token)
      return true
    }
  }
}
