package com.medalert.devicewatch

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/** [url] is the device's private link. Whoever has it can only report events for this one device. */
data class Watched(val id: String, val address: String, val name: String, val button: Boolean, val broadcasts: Boolean, val url: String)
data class Press(val id: String, val deviceId: String, val url: String, val name: String, val at: Long)

/** Kept outside the app's JavaScript so a press works after a restart, before anyone opens the app. */
class Store(context: Context) {
  private val prefs = context.applicationContext.getSharedPreferences("device-watch", Context.MODE_PRIVATE)

  var devices: List<Watched>
    get() = list("devices") { Watched(it.getString("id"), it.getString("address"), it.getString("name"), it.getBoolean("button"), it.getBoolean("broadcasts"), it.getString("url")) }
    set(value) = save("devices", value.map { JSONObject().put("id", it.id).put("address", it.address).put("name", it.name).put("button", it.button).put("broadcasts", it.broadcasts).put("url", it.url) })

  /** Presses the server has not confirmed yet. */
  @get:Synchronized
  val presses: List<Press>
    get() = list("presses") { Press(it.getString("id"), it.getString("deviceId"), it.getString("url"), it.getString("name"), it.getLong("at")) }

  @Synchronized fun add(p: Press) = savePresses(presses + p)
  @Synchronized fun done(id: String) = savePresses(presses.filter { it.id != id })
  @Synchronized fun forgetPresses() = savePresses(emptyList())

  private fun savePresses(all: List<Press>) = save("presses", all.map { JSONObject().put("id", it.id).put("deviceId", it.deviceId).put("url", it.url).put("name", it.name).put("at", it.at) })
  private fun <T> list(key: String, read: (JSONObject) -> T): List<T> {
    val all = JSONArray(prefs.getString(key, "[]"))
    return (0 until all.length()).map { read(all.getJSONObject(it)) }
  }
  // commit, not apply: a press must be on disk before anything else can go wrong.
  private fun save(key: String, all: List<JSONObject>) { prefs.edit().putString(key, JSONArray(all).toString()).commit() }
}
