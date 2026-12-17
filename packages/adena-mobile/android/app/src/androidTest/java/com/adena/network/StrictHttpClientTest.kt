package com.adena.network

import androidx.test.ext.junit.runners.AndroidJUnit4
import java.net.InetAddress
import java.net.ServerSocket
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.concurrent.thread
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith

/** Runs on a device or emulator: the platform's own HttpURLConnection must not forward a body to a redirect target. */
@RunWith(AndroidJUnit4::class)
class StrictHttpClientTest {

  private val servers = mutableListOf<ServerSocket>()

  @After
  fun closeServers() = servers.forEach { it.close() }

  // Minimal HTTP/1.1 server on loopback that records each request and answers with [response].
  private fun serve(response: (port: Int) -> String): Pair<Int, MutableList<String>> {
    val socket = ServerSocket(0, 8, InetAddress.getByName("127.0.0.1")).also { servers += it }
    val requests = CopyOnWriteArrayList<String>()

    thread(isDaemon = true) {
      while (!socket.isClosed) {
        val client = try { socket.accept() } catch (_: Exception) { break }

        client.use {
          val input = it.getInputStream().bufferedReader(Charsets.UTF_8)
          val requestLine = input.readLine() ?: return@use
          var length = 0

          while (true) {
            val header = input.readLine() ?: break
            if (header.isEmpty()) break
            if (header.startsWith("Content-Length:", ignoreCase = true)) length = header.substringAfter(':').trim().toInt()
          }

          val body = CharArray(length).also { chars -> var read = 0; while (read < length) read += input.read(chars, read, length - read) }
          requests += "$requestLine ${String(body)}"
          it.getOutputStream().write(response(socket.localPort).toByteArray(Charsets.UTF_8))
          it.getOutputStream().flush()
        }
      }
    }

    return socket.localPort to requests
  }

  @Test
  fun returnsTheRedirectWithoutRequestingItsLocation() {
    for (code in listOf(301, 302, 303, 307, 308)) {
      val (targetPort, targetRequests) = serve { "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}" }
      val (originPort, originRequests) = serve {
        "HTTP/1.1 $code Redirect\r\nLocation: http://127.0.0.1:$targetPort/\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
      }

      val response = StrictHttpClient.postJson("http://127.0.0.1:$originPort/", """{"signed":true}""", 5_000)

      assertEquals(code, response.status)
      assertEquals(listOf("""POST / HTTP/1.1 {"signed":true}"""), originRequests.toList())
      assertEquals(emptyList<String>(), targetRequests.toList())
    }
  }

  @Test
  fun returnsTheBodyOfADirectResponse() {
    val (port, requests) = serve { "HTTP/1.1 200 OK\r\nContent-Length: 11\r\nConnection: close\r\n\r\n{\"ok\":true}" }

    assertEquals(StrictHttpResponse(200, """{"ok":true}"""), StrictHttpClient.postJson("http://127.0.0.1:$port/", "{}", 5_000))
    assertEquals(1, requests.size)
  }
}
