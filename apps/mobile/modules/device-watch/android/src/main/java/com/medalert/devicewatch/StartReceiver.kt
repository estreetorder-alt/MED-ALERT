package com.medalert.devicewatch

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Watching goes on after the phone restarts or the app is updated. */
class StartReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) = DeviceWatchService.start(context)
}
