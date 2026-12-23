package com.adena.network

import com.adena.specs.NativeAdenaStrictHttpSpec
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import java.net.MalformedURLException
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
      try {
        val response = StrictHttpClient.postJson(url, body, timeoutMs.toInt())

        promise.resolve(Arguments.createMap().apply {
          putInt("status", response.status)
          putString("body", response.body)
        })
      } catch (error: MalformedURLException) {
        promise.reject("E_URL", "Invalid URL", error)
      } catch (error: IllegalArgumentException) {
        promise.reject("E_URL", "Invalid URL", error)
      } catch (error: Exception) {
        promise.reject("E_NETWORK", error.message ?: "Request failed", error)
      }
    }
  }

  companion object {
    const val NAME = "AdenaStrictHttp"
  }
}
