package com.medalert.devicewatch

import android.Manifest.permission
import android.annotation.SuppressLint
import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.ParcelUuid
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.Executors

/**
 * Listens for emergency buttons and home sensors while the app is closed and
 * the screen is off. It talks to the server itself, so a press does not depend
 * on the app's screens or JavaScript being loaded.
 *
 * Everything except network calls runs on the main thread.
 */
@SuppressLint("MissingPermission") // checked in canUseBluetooth
class DeviceWatchService : Service() {
  private lateinit var store: Store
  private val main = Handler(Looper.getMainLooper())
  /** Presses never wait behind sensor messages. */
  private val urgent = Executors.newCachedThreadPool()
  private val quiet = Executors.newSingleThreadExecutor()
  private val gatts = HashMap<String, BluetoothGatt>()
  private val lastPacket = HashMap<String, Int>()
  private val lastSent = HashMap<String, Long>()
  private val lastState = HashMap<String, Any>()
  private val sending = HashSet<String>()
  private var scanning = false
  private var watching: List<Watched> = emptyList()

  private val adapter: BluetoothAdapter? get() = getSystemService(BluetoothManager::class.java)?.adapter

  private val bluetoothChanged = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      when (intent.getIntExtra(BluetoothAdapter.EXTRA_STATE, -1)) {
        BluetoothAdapter.STATE_ON -> { stopListening(); listen() }
        BluetoothAdapter.STATE_OFF -> { stopListening(); showStatus() }
      }
    }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    store = Store(this)
    val n = getSystemService(NotificationManager::class.java)
    n.createNotificationChannel(NotificationChannel(STATUS, "Emergency button and sensors", NotificationManager.IMPORTANCE_LOW))
    n.createNotificationChannel(NotificationChannel(ALERTS, "Emergency button alerts", NotificationManager.IMPORTANCE_HIGH))
    ContextCompat.registerReceiver(this, bluetoothChanged, IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED), ContextCompat.RECEIVER_EXPORTED)
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val devices = store.devices
    if (!goForeground(devices)) return START_NOT_STICKY
    if (devices.isEmpty()) {
      ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
      stopSelf()
      return START_NOT_STICKY
    }
    if (devices != watching) { stopListening(); watching = devices } else if (intent?.action == REFRESH) stopScan()
    listen()
    store.presses.forEach(::sendPress)
    scheduleRefresh()
    return START_STICKY
  }

  override fun onDestroy() {
    stopListening()
    cancelRefresh()
    unregisterReceiver(bluetoothChanged)
    urgent.shutdown()
    quiet.shutdown()
    super.onDestroy()
  }

  // ------------------------------------------------------------- status

  private fun goForeground(devices: List<Watched>): Boolean {
    val status = status(devices)
    val location = if (granted(permission.ACCESS_FINE_LOCATION)) ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION else 0
    // The location type is refused after a restart until the app is opened. Watching matters more.
    for (type in listOf(ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE or location, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE).distinct()) {
      try {
        ServiceCompat.startForeground(this, STATUS_ID, status, if (Build.VERSION.SDK_INT >= 29) type else 0)
        return true
      } catch (e: Exception) {
        Log.w(TAG, "Could not start with type $type", e)
      }
    }
    if (devices.isNotEmpty()) alert(STOPPED_ID, "Your emergency button is not being watched", "Open MED ALERT to turn it on again.")
    stopSelf()
    return false
  }

  private fun showStatus() = getSystemService(NotificationManager::class.java).notify(STATUS_ID, status(watching))

  private fun status(devices: List<Watched>): Notification {
    val names = devices.joinToString { it.name }
    val (title, text) = when {
      devices.isEmpty() -> "MED ALERT" to "Stopping"
      !canUseBluetooth() -> "Not working: Bluetooth is not allowed" to "Open MED ALERT to allow it. $names cannot reach your phone."
      adapter?.isEnabled != true -> "Not working: Bluetooth is off" to "Turn on Bluetooth. $names cannot reach your phone."
      else -> "Watching for your devices" to names
    }
    return NotificationCompat.Builder(this, STATUS).setSmallIcon(R.drawable.device_watch).setContentTitle(title).setContentText(text)
      .setOngoing(true).setOnlyAlertOnce(true).setContentIntent(openApp()).setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE).build()
  }

  private fun alert(id: Int, title: String, text: String, call: Boolean = false) {
    val b = NotificationCompat.Builder(this, ALERTS).setSmallIcon(R.drawable.device_watch).setContentTitle(title).setContentText(text)
      .setStyle(NotificationCompat.BigTextStyle().bigText(text)).setPriority(NotificationCompat.PRIORITY_MAX).setCategory(NotificationCompat.CATEGORY_ALARM)
      .setAutoCancel(true).setContentIntent(openApp())
    if (call) b.addAction(0, "Call 911", PendingIntent.getActivity(this, 1, Intent(Intent.ACTION_DIAL, Uri.parse("tel:911")), PendingIntent.FLAG_IMMUTABLE))
    getSystemService(NotificationManager::class.java).notify(id, b.build())
  }

  private fun openApp(): PendingIntent? = packageManager.getLaunchIntentForPackage(packageName)?.let { PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE) }

  // ---------------------------------------------------------- listening

  private fun granted(p: String) = ContextCompat.checkSelfPermission(this, p) == PackageManager.PERMISSION_GRANTED
  private fun canUseBluetooth() = if (Build.VERSION.SDK_INT >= 31) granted(permission.BLUETOOTH_SCAN) && granted(permission.BLUETOOTH_CONNECT) else granted(permission.ACCESS_FINE_LOCATION)

  private fun listen() {
    showStatus()
    val bluetooth = adapter
    if (bluetooth?.isEnabled != true || !canUseBluetooth()) return
    val broadcasters = watching.filter { it.broadcasts }
    if (!scanning && broadcasters.isNotEmpty()) {
      // Android only scans with the screen off when there is a filter. A button broadcasts for a moment, so the scan never pauses.
      val filters = broadcasters.map { ScanFilter.Builder().setDeviceAddress(it.address).build() }
      // Bluetooth can be switched off at this very moment. The receiver above starts again when it is back.
      scanning = runCatching { bluetooth.bluetoothLeScanner!!.startScan(filters, ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build(), scan) }.isSuccess
    }
    for (d in watching.filter { !it.broadcasts && it.address !in gatts }) {
      // autoConnect: Android connects whenever the button comes into range, without a time limit.
      bluetooth.getRemoteDevice(d.address).connectGatt(this, true, ButtonConnection(d), BluetoothDevice.TRANSPORT_LE)?.let { gatts[d.address] = it }
    }
  }

  private fun stopScan() {
    if (scanning) runCatching { adapter?.bluetoothLeScanner?.stopScan(scan) }
    scanning = false
  }

  private fun stopListening() {
    stopScan()
    gatts.values.forEach { runCatching { it.disconnect(); it.close() } }
    gatts.clear()
  }

  /** Android slows down a scan that runs for half an hour, so it is started again before that. */
  private fun refreshIntent() = PendingIntent.getService(this, 2, Intent(this, DeviceWatchService::class.java).setAction(REFRESH), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
  private fun scheduleRefresh() = getSystemService(AlarmManager::class.java).setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + 20 * MINUTE, refreshIntent())
  private fun cancelRefresh() = getSystemService(AlarmManager::class.java).cancel(refreshIntent())

  private val scan = object : ScanCallback() {
    override fun onScanResult(callbackType: Int, result: ScanResult) {
      val d = watching.find { it.address.equals(result.device.address, ignoreCase = true) } ?: return
      val data = result.scanRecord?.serviceData?.get(ParcelUuid(short(BtHome.SERVICE))) ?: return
      BtHome.parse(data)?.let { main.post { broadcast(d, it) } }
    }
    override fun onScanFailed(errorCode: Int) {
      Log.w(TAG, "Scan failed: $errorCode")
      scanning = errorCode == SCAN_FAILED_ALREADY_STARTED
      if (!scanning) main.postDelayed({ listen() }, MINUTE / 2)
    }
  }

  private fun broadcast(d: Watched, p: BtHome.Packet) {
    if (p.packetId != null) {
      if (lastPacket[d.id] == p.packetId) return
      lastPacket[d.id] = p.packetId
    }
    if (d.button) {
      if (p.pressed) press(d)
    } else {
      if (p.motion == true && due("${d.id}:motion", 5 * MINUTE)) report(d, "motion")
      if (p.open != null && lastState.put("${d.id}:open", p.open) != p.open) report(d, if (p.open) "door_open" else "door_closed")
    }
    p.battery?.let { battery(d, it) }
  }

  private fun battery(d: Watched, level: Int) {
    if (due("${d.id}:battery", 12 * 60 * MINUTE)) report(d, "battery", JSONObject().put("battery", level))
  }

  /** True at most once in [every] milliseconds for the same key. */
  private fun due(key: String, every: Long): Boolean {
    val now = SystemClock.elapsedRealtime()
    if (now - (lastSent[key] ?: -every) < every) return false
    lastSent[key] = now
    return true
  }

  /** Simple key-finder buttons: they stay connected and send a value on service FFE0 when pressed. */
  private inner class ButtonConnection(val d: Watched) : BluetoothGattCallback() {
    private var gone: Runnable? = null

    override fun onConnectionStateChange(gatt: BluetoothGatt, status: Int, newState: Int) {
      main.post {
        gone?.let(main::removeCallbacks)
        if (newState == BluetoothProfile.STATE_CONNECTED) {
          gatt.discoverServices()
          report(d, "connected")
        } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
          // Going to the garden and back is not worth a message.
          gone = Runnable { report(d, "disconnected") }.also { main.postDelayed(it, 10 * MINUTE) }
        }
      }
    }
    override fun onServicesDiscovered(gatt: BluetoothGatt, status: Int) {
      val button = gatt.getService(short(BUTTON_SERVICE))?.getCharacteristic(short(BUTTON_VALUE)) ?: return
      gatt.setCharacteristicNotification(button, true)
      button.getDescriptor(short(0x2902))?.let {
        @Suppress("DEPRECATION") // the replacement needs Android 13
        it.value = BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
        @Suppress("DEPRECATION")
        gatt.writeDescriptor(it)
      } ?: readBattery(gatt)
    }
    // One request at a time: the battery is read after notifications are on.
    override fun onDescriptorWrite(gatt: BluetoothGatt, descriptor: BluetoothGattDescriptor, status: Int) = readBattery(gatt)
    private fun readBattery(gatt: BluetoothGatt) { gatt.getService(short(0x180F))?.getCharacteristic(short(0x2A19))?.let(gatt::readCharacteristic) }

    @Deprecated("Still called on every Android version when the newer one is not overridden")
    override fun onCharacteristicRead(gatt: BluetoothGatt, c: BluetoothGattCharacteristic, status: Int) {
      @Suppress("DEPRECATION")
      val level = c.value?.firstOrNull()?.toInt()?.and(0xFF) ?: return
      if (status == BluetoothGatt.GATT_SUCCESS && level in 0..100) main.post { battery(d, level) }
    }
    @Deprecated("Still called on every Android version when the newer one is not overridden")
    override fun onCharacteristicChanged(gatt: BluetoothGatt, c: BluetoothGattCharacteristic) {
      if (c.uuid == short(BUTTON_VALUE)) main.post { press(d) }
    }
  }

  // ------------------------------------------------------------ sending

  private fun press(d: Watched) {
    // Several presses in a panic are one call for help.
    if (!due("${d.id}:press", 5_000)) return
    if (SystemClock.elapsedRealtime() < testUntil) {
      testUntil = 0 // only this one press; the next is real
      alert(SOS_ID, "Test worked: ${d.name}", "No SOS was sent. From now on, a press alerts your emergency contacts.")
      return report(d, "connected")
    }
    val p = Press("press-${UUID.randomUUID()}", d.id, d.url, d.name, System.currentTimeMillis())
    store.add(p)
    alert(SOS_ID, "${p.name} was pressed", "Sending an SOS to your emergency contacts.")
    sendPress(p)
  }

  private fun sendPress(p: Press) {
    if (!sending.add(p.id)) return
    val lock = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "medalert:sos")
    lock.acquire(GIVE_UP + MINUTE)
    urgent.execute {
      try {
        var tries = 0
        while (true) {
          // An SOS from half an hour ago would send people to a problem that is over.
          if (System.currentTimeMillis() - p.at > GIVE_UP) {
            alert(SOS_ID, "Your SOS was not sent", "There was no internet connection. If you still need help, call now.", call = true)
            break
          }
          Thread.sleep(Sender.waitBefore(++tries))
          val body = JSONObject().put("event", "sos").put("id", p.id)
          lastPlace()?.let { body.put("lat", it.latitude).put("lng", it.longitude).put("accuracy", it.accuracy.toDouble()).put("location_at", it.time) }
          when (Sender.post(p.url, body)) {
            Sender.Result.SENT -> {
              alert(SOS_ID, "SOS sent", "Your emergency contacts are being told. If this was an accident, open MED ALERT and cancel.", call = true)
              break
            }
            Sender.Result.REFUSED -> {
              alert(SOS_ID, "Your SOS was not sent", "${p.name} is no longer connected to your account. If you need help, call now.", call = true)
              break
            }
            Sender.Result.RETRY -> if (tries == 3) alert(SOS_ID, "Your SOS is not sent yet", "There is no connection. We keep trying. If you need help, call now.", call = true)
          }
        }
        store.done(p.id)
      } catch (e: InterruptedException) {
        // The service is stopping. The press stays saved and is sent on the next start.
      } finally {
        main.post { sending.remove(p.id) }
        if (lock.isHeld) lock.release()
      }
    }
  }

  private fun report(d: Watched, event: String, body: JSONObject = JSONObject()) {
    if (!quiet.isShutdown) quiet.execute { Sender.post(d.url, body.put("event", event)) }
  }

  /** The newest position the phone already has. It carries its own time, and sending never waits for a better one. */
  private fun lastPlace(): Location? {
    if (!granted(permission.ACCESS_FINE_LOCATION)) return null
    val manager = getSystemService(LocationManager::class.java)
    return manager.getProviders(true).mapNotNull { runCatching { manager.getLastKnownLocation(it) }.getOrNull() }.maxByOrNull { it.time }
  }

  companion object {
    private const val TAG = "DeviceWatch"
    private const val STATUS = "device-watch"
    private const val ALERTS = "device-watch-alerts"
    private const val STATUS_ID = 7101
    private const val SOS_ID = 7102
    private const val STOPPED_ID = 7103
    private const val REFRESH = "com.medalert.devicewatch.REFRESH"
    private const val MINUTE = 60_000L
    private const val GIVE_UP = 30 * MINUTE
    private const val BUTTON_SERVICE = 0xFFE0
    private const val BUTTON_VALUE = 0xFFE1

    /** A press before this moment (elapsed time) is a test. */
    @Volatile var testUntil = 0L

    fun short(id: Int): UUID = UUID.fromString("0000%04x-0000-1000-8000-00805f9b34fb".format(id))

    /** Safe to call at any time. With no devices left it stops a running service. */
    fun start(context: Context) {
      val intent = Intent(context, DeviceWatchService::class.java)
      if (Store(context).devices.isEmpty()) { context.stopService(intent); return }
      try {
        ContextCompat.startForegroundService(context, intent)
      } catch (e: Exception) {
        // Android refuses this from the background. The next time the app opens it works.
        Log.w(TAG, "Could not start", e)
      }
    }
  }
}
