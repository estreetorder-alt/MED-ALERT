package com.medalert.devicewatch

import android.content.Context
import android.content.Intent
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

class DeviceRecord : Record {
  @Field val id: String = ""
  @Field val address: String = ""
  @Field val name: String = ""
  @Field val button: Boolean = false
  @Field val broadcasts: Boolean = false
  @Field val url: String = ""
}

class DeviceWatchModule : Module() {
  private val context: Context get() = requireNotNull(appContext.reactContext).applicationContext

  override fun definition() = ModuleDefinition {
    Name("DeviceWatch")

    Function("list") { Store(context).devices.map { it.id } }

    /** Add or replace one device, then start watching. */
    Function("add") { d: DeviceRecord ->
      val store = Store(context)
      store.devices = store.devices.filter { it.id != d.id && it.address != d.address } + Watched(d.id, d.address, d.name, d.button, d.broadcasts, d.url)
      DeviceWatchService.start(context)
    }
    Function("remove") { id: String ->
      val store = Store(context)
      store.devices = store.devices.filter { it.id != id }
      DeviceWatchService.start(context)
    }
    Function("clear") {
      val store = Store(context)
      store.devices = emptyList()
      store.forgetPresses()
      DeviceWatchService.start(context)
    }
    /** Call when the app opens: starting is always allowed then, also after Android stopped the service. */
    Function("resume") { DeviceWatchService.start(context) }

    /** The next press within two minutes only shows a message. */
    Function("test") { DeviceWatchService.testUntil = SystemClock.elapsedRealtime() + 120_000 }
    Function("cancelTest") { DeviceWatchService.testUntil = 0 }

    Function("batteryLimited") { !context.getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(context.packageName) }
    Function("openBatterySettings") {
      context.startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
  }
}
