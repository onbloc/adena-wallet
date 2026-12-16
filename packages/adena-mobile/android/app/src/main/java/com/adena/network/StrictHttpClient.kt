package com.adena.network

import java.net.HttpURLConnection
import java.net.URL

data class StrictHttpResponse(val status: Int, val body: String)

/** POSTs JSON to exactly [url]: a 3xx is returned as the response and its Location is never requested. */
object StrictHttpClient {
  private const val MIN_TIMEOUT_MS = 1_000

  fun postJson(url: String, body: String, timeoutMs: Int): StrictHttpResponse {
    val target = URL(url)
    require(target.protocol == "https" || target.protocol == "http") { "Invalid URL" }

    val connection = target.openConnection() as HttpURLConnection

    try {
      val timeout = timeoutMs.coerceAtLeast(MIN_TIMEOUT_MS)
      val bytes = body.toByteArray(Charsets.UTF_8)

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

      return StrictHttpResponse(status, text)
    } finally {
      connection.disconnect()
    }
  }
}
