package com.adena.network

import com.adena.specs.NativeAdenaStrictHttpSpec
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/** HTTP POST that never follows a redirect, for bodies that must reach only the given URL (e.g. a signed tx). */
class AdenaStrictHttpModule(reactContext: ReactApplicationContext) : NativeAdenaStrictHttpSpec(reactContext) {

  private val io: ExecutorService = Executors.newCachedThreadPool()

  override fun getName(): String = NAME

  override fun invalidate() {
    io.shutdownNow()
    super.invalidate()
  }

  override fun postJson(url: String, body: String, timeoutMs: Double, promise: Promise) {
    io.execute {
      val connection = try {
        val target = URL(url)
        require(target.protocol == "https" || target.protocol == "http")
        target.openConnection() as HttpURLConnection
      } catch (error: Exception) {
        promise.reject("E_URL", "Invalid URL", error)
        return@execute
      }

      try {
        val timeout = timeoutMs.toInt().coerceAtLeast(MIN_TIMEOUT_MS)
        val bytes = body.toByteArray(Charsets.UTF_8)

        // A 3xx is returned as the response; the body is never re-sent to its Location.
        connection.instanceFollowRedirects = false
        connection.useCaches = false
        connection.connectTimeout = timeout
        connection.readTimeout = timeout
        connection.requestMethod = "POST"
        connection.doOutput = true
        connection.setRequestProperty("Content-Type", "application/json")
        connection.setFixedLengthStreamingMode(bytes.size)
        connection.outputStream.use { it.write(bytes) }

        val status = connection.responseCode
        val stream = if (status >= HttpURLConnection.HTTP_BAD_REQUEST) connection.errorStream else connection.inputStream
        val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""

        promise.resolve(Arguments.createMap().apply {
          putInt("status", status)
          putString("body", text)
        })
      } catch (error: Exception) {
        promise.reject("E_NETWORK", error.message ?: "Request failed", error)
      } finally {
        connection.disconnect()
      }
    }
  }

  companion object {
    const val NAME = "AdenaStrictHttp"
    private const val MIN_TIMEOUT_MS = 1_000
  }
}
