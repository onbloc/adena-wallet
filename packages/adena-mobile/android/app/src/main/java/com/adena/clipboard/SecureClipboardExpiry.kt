package com.adena.clipboard

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.SystemClock
import android.provider.Settings
import java.security.MessageDigest

/**
 * Persists the deadline of a copied secret (only its SHA-256, never the text) so it is enforced
 * by an alarm and by the next app start even after the process dies.
 */
internal object SecureClipboardExpiry {

  private const val PREFS = "adena_secure_clipboard"
  private const val KEY_HASH = "hash"
  private const val KEY_ELAPSED_DEADLINE = "elapsed_deadline"
  private const val KEY_WALL_DEADLINE = "wall_deadline"
  private const val KEY_BOOT_COUNT = "boot_count"
  private const val ACTION_CLEAR = "com.adena.clipboard.action.CLEAR_EXPIRED"

  private const val DEFERRED_ALARM_MS = 60_000L

  enum class Outcome {
    // No copy is pending, or its deadline has not passed.
    NOTHING_DUE,
    // The clip cannot be read now; the marker and the alarm stay for a later check.
    DEFERRED,
    DONE,
    // Clearing failed; the marker stays for a later check.
    FAILED,
  }

  // The marker, its alarm and the clearing change together: the main and module threads both get here.
  private val lock = Any()

  /** True between a React activity's resume and pause. */
  @Volatile var appResumed = false

  /** Delay for an in-process timer, or null when no copy is pending or its deadline already passed. */
  fun pendingDelayMs(context: Context): Long? =
      synchronized(lock) { if (isExpired(context)) null else remainingMs(context) }

  /** Records the deadline of a new copy, replacing any earlier one, and arms the expiry alarm. */
  fun arm(context: Context, value: String, delayMs: Long): Unit = synchronized(lock) {
    cancelAlarm(context)
    val elapsedDeadline = SystemClock.elapsedRealtime() + delayMs
    // commit(): the marker must be on disk before the secret reaches the clipboard.
    prefs(context).edit()
        .putString(KEY_HASH, sha256(value))
        .putLong(KEY_ELAPSED_DEADLINE, elapsedDeadline)
        .putLong(KEY_WALL_DEADLINE, System.currentTimeMillis() + delayMs)
        .putInt(KEY_BOOT_COUNT, bootCount(context))
        .commit()
    setAlarm(context, elapsedDeadline)
  }

  /** Milliseconds until the recorded deadline, or null when no copy is pending. */
  fun remainingMs(context: Context): Long? {
    val prefs = prefs(context)
    if (!prefs.contains(KEY_HASH)) return null
    return (prefs.getLong(KEY_ELAPSED_DEADLINE, 0L) - SystemClock.elapsedRealtime()).coerceAtLeast(0L)
  }

  /**
   * Once the deadline passed, clears the clip unless it can be read and holds something else. Android 10+ hides it
   * from apps without window focus but still lets them clear it. [mayClearUnreadable]: clear it even then, which may
   * remove a later copy; otherwise the check is deferred. [focused]: the caller's window has focus.
   */
  fun clearIfExpired(context: Context, focused: Boolean, mayClearUnreadable: Boolean): Outcome = synchronized(lock) {
    val hash = prefs(context).getString(KEY_HASH, null) ?: return Outcome.NOTHING_DUE
    if (!isExpired(context)) return Outcome.NOTHING_DUE

    val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
    if (clipboard != null) {
      val read = runCatching { clipboard.primaryClip }
      val clip = read.getOrNull()
      // A null clip is only known to be empty where reading is allowed.
      val readable = read.isSuccess && (clip != null || focused || Build.VERSION.SDK_INT < Build.VERSION_CODES.Q)
      if (!readable && !mayClearUnreadable) return Outcome.DEFERRED
      val current = clip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.text?.toString()
      if (shouldClear(readable, current, hash) && runCatching { clear(clipboard) }.isFailure) return Outcome.FAILED
    }
    forget(context)
    Outcome.DONE
  }

  /** The deadline alarm, the only check that runs without the app's process or screen. */
  fun onAlarm(context: Context): Unit = synchronized(lock) {
    // In front but without focus, the focus check compares; the alarm comes back in case the app leaves first.
    if (clearIfExpired(context, focused = false, mayClearUnreadable = !appResumed) == Outcome.DEFERRED) {
      setAlarm(context, SystemClock.elapsedRealtime() + DEFERRED_ALARM_MS)
    }
  }

  /** [current]: the text of a [readable] clip; [hash]: SHA-256 of the copied secret. */
  fun shouldClear(readable: Boolean, current: String?, hash: String): Boolean =
      !readable || (current != null && sha256(current) == hash)

  /** Drops the marker and the alarm without touching the clipboard. */
  fun cancel(context: Context): Unit = synchronized(lock) { forget(context) }

  private fun isExpired(context: Context): Boolean {
    val prefs = prefs(context)
    val savedBoot = prefs.getInt(KEY_BOOT_COUNT, -1)
    val currentBoot = bootCount(context)
    val rebooted = savedBoot != -1 && currentBoot != -1 && savedBoot != currentBoot
    return rebooted ||
        SystemClock.elapsedRealtime() >= prefs.getLong(KEY_ELAPSED_DEADLINE, 0L) ||
        System.currentTimeMillis() >= prefs.getLong(KEY_WALL_DEADLINE, 0L)
  }

  // Inexact allow-while-idle needs no exact-alarm permission; it may fire somewhat late.
  private fun setAlarm(context: Context, elapsedDeadline: Long) {
    runCatching {
      alarmManager(context)?.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME, elapsedDeadline, clearIntent(context))
    }
  }

  private fun forget(context: Context) {
    cancelAlarm(context)
    prefs(context).edit().clear().commit()
  }

  private fun cancelAlarm(context: Context) {
    runCatching { alarmManager(context)?.cancel(clearIntent(context)) }
  }

  private fun clear(clipboard: ClipboardManager) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      clipboard.clearPrimaryClip()
    } else {
      clipboard.setPrimaryClip(ClipData.newPlainText("", ""))
    }
  }

  private fun clearIntent(context: Context): PendingIntent =
      PendingIntent.getBroadcast(
          context,
          0,
          Intent(context, SecureClipboardClearReceiver::class.java).setAction(ACTION_CLEAR),
          PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )

  private fun alarmManager(context: Context): AlarmManager? =
      context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager

  private fun bootCount(context: Context): Int =
      runCatching { Settings.Global.getInt(context.contentResolver, Settings.Global.BOOT_COUNT) }.getOrDefault(-1)

  private fun prefs(context: Context) =
      context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  fun sha256(value: String): String =
      MessageDigest.getInstance("SHA-256").digest(value.toByteArray(Charsets.UTF_8))
          .joinToString("") { "%02x".format(it) }
}
