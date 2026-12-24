package com.medalert.devicewatch

import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/** Posts one event to a device's private link. */
object Sender {
  enum class Result { SENT, REFUSED, RETRY }

  fun post(url: String, body: JSONObject): Result = try {
    val c = URL(url).openConnection() as HttpURLConnection
    try {
      c.connectTimeout = 10_000
      c.readTimeout = 15_000
      c.requestMethod = "POST"
      c.doOutput = true
      c.setRequestProperty("content-type", "application/json")
      c.outputStream.use { it.write(body.toString().toByteArray()) }
      resultFor(c.responseCode)
    } finally {
      c.disconnect()
    }
  } catch (e: IOException) {
    Result.RETRY
  }

  /** Too many requests and server problems pass. Anything else means the link itself no longer works. */
  fun resultFor(status: Int) = when {
    status in 200..299 -> Result.SENT
    status == 429 || status == 408 || status >= 500 -> Result.RETRY
    else -> Result.REFUSED
  }

  /** Wait before try number [n], which starts at 1. Quick at first, then twice a minute. */
  fun waitBefore(n: Int): Long = longArrayOf(0, 2_000, 5_000, 10_000).getOrElse(n - 1) { 30_000 }
}
