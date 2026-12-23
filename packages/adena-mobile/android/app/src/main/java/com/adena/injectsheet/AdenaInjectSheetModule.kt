package com.adena.injectsheet

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.net.Uri
import com.adena.MainActivity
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

  override fun complete(
      sheetToken: String,
      callbackUrl: String,
      pinnedOnly: Boolean,
      recipientPackage: String?,
      promise: Promise,
  ) {
    val caller = launched.remove(sheetToken)
    val activity = sheet(sheetToken)
    if (activity == null) {
      // The sheet closed while JS was still signing; the dApp must still get the result.
      // Without a caller entry the token is unknown or already answered.
      val opened = caller != null && isAllowedCallback(callbackUrl) &&
          openCallback(reactApplicationContext.applicationContext, Uri.parse(callbackUrl), caller.packageName, pinnedOnly, recipientPackage)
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
      val opened = isAllowedCallback(callbackUrl) && openCallback(activity, Uri.parse(callbackUrl), callerPackage, pinnedOnly, recipientPackage)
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

  override fun openBrowsable(callbackUrl: String, pinnedOnly: Boolean, recipientPackage: String?, promise: Promise) {
    promise.resolve(
        isAllowedCallback(callbackUrl) &&
            openCallback(reactApplicationContext.applicationContext, Uri.parse(callbackUrl), null, pinnedOnly, recipientPackage))
  }

  // Review-time check only: false when it cannot confirm (e.g. the launcher is hidden by package visibility),
  // and always for https, which is never delivered to the launcher.
  override fun canOpenInPackage(callbackUrl: String, packageName: String): Boolean {
    if (!isAllowedCallback(callbackUrl)) return false
    val uri = Uri.parse(callbackUrl)
    return !isHttps(uri) && packageIntents(uri, packageName).any { resolves(reactApplicationContext, it) }
  }

  override fun getDefaultBrowser(): String? = defaultBrowser(reactApplicationContext)

  override fun moveAppToBack() {
    val activity = reactApplicationContext.currentActivity as? MainActivity ?: return
    activity.runOnUiThread { activity.moveTaskToBack(true) }
  }

  override fun setBusy(sheetToken: String, busy: Boolean) {
    sheets[sheetToken]?.get()?.busy = busy
  }

  // Any app can claim an app scheme, so an app-scheme answer goes to the launching package first. Launched directly:
  // a package query can miss a launcher hidden by package visibility. https is bound to its origin and never goes to
  // the launcher: pinnedOnly opens it only in the default browser, as an app may claim the link (even user-approved)
  // without owning the host. recipientPackage is the browser a connect session was bound to: another default gets nothing.
  // Otherwise only BROWSABLE handlers may open it, unless pinnedOnly. False when nothing opened.
  private fun openCallback(
      context: Context,
      uri: Uri,
      callerPackage: String?,
      pinnedOnly: Boolean,
      recipientPackage: String?,
  ): Boolean {
    if (isHttps(uri)) {
      if (!pinnedOnly) return startQuietly(context, browsable(uri))
      val browser = defaultBrowser(context) ?: return false
      if (recipientPackage != null && recipientPackage != browser) return false
      return startQuietly(context, browsable(uri).setPackage(browser))
    }
    if (callerPackage != null && packageIntents(uri, callerPackage).any { startQuietly(context, it) }) return true
    if (pinnedOnly) return false
    return startQuietly(context, browsable(uri))
  }

  private fun browsable(uri: Uri): Intent = Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE)

  // The user's default browser: the system's default handler of a host-less https link, accepted only when the
  // filter it resolved through is a browser filter and it is among the handlers (without a default the chooser
  // answers instead). Visible through the manifest's https <queries>.
  @Suppress("DEPRECATION")
  private fun defaultBrowser(context: Context): String? {
    val probe = browsable(Uri.parse("https://"))
    val pm = context.packageManager
    val chosen = pm.resolveActivity(probe, PackageManager.MATCH_DEFAULT_ONLY or PackageManager.GET_RESOLVED_FILTER) ?: return null
    val pkg = chosen.activityInfo?.packageName ?: return null
    if (!isBrowserFilter(chosen.filter)) return null
    return pkg.takeIf { pm.queryIntentActivities(probe, PackageManager.MATCH_DEFAULT_ONLY).any { it.activityInfo.packageName == pkg } }
  }

  // Android's browser classification: a BROWSABLE VIEW filter for web links with no host (any site, not claimed ones).
  private fun isBrowserFilter(filter: IntentFilter?): Boolean =
      filter != null &&
          filter.hasAction(Intent.ACTION_VIEW) &&
          filter.hasCategory(Intent.CATEGORY_BROWSABLE) &&
          filter.hasDataScheme("https") &&
          filter.countDataAuthorities() == 0

  private fun isHttps(uri: Uri): Boolean = uri.scheme.equals("https", ignoreCase = true)

  // Intents only packageName opens for uri: a BROWSABLE component first, then any exported VIEW handler.
  private fun packageIntents(uri: Uri, packageName: String): Sequence<Intent> = sequenceOf(
      Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE).setPackage(packageName),
      Intent(Intent.ACTION_VIEW, uri).setPackage(packageName),
  )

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
    val uri = Uri.parse(url)
    val scheme = uri.scheme?.lowercase() ?: return false
    // A request link host would bring the answer back to the wallet.
    if (scheme == "https" && uri.host.equals(REQUEST_LINK_HOST, ignoreCase = true)) return false
    return scheme !in BLOCKED_SCHEMES
  }

  companion object {
    const val NAME = "AdenaInjectSheet"

    // The host of APP_CONFIG.requestLinkOrigin (checked by a unit test).
    private const val REQUEST_LINK_HOST = "relay.adena.app"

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
