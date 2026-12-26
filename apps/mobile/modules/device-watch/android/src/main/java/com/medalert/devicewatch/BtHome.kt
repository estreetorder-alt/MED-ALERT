package com.medalert.devicewatch

/**
 * Reads BTHome v2 broadcasts (https://bthome.io/format), the open format of
 * Shelly BLU buttons, door and movement sensors.
 */
object BtHome {
  const val SERVICE = 0xFCD2

  data class Packet(
    val encrypted: Boolean = false,
    /** Changes with every new message. The same message is broadcast several times. */
    val packetId: Int? = null,
    val battery: Int? = null,
    val pressed: Boolean = false,
    val motion: Boolean? = null,
    val open: Boolean? = null,
  )

  fun parse(data: ByteArray): Packet? {
    if (data.isEmpty()) return null
    val info = data[0].toInt() and 0xFF
    if (info shr 5 != 2) return null
    if (info and 1 != 0) return Packet(encrypted = true)
    var out = Packet()
    var at = 1
    while (at < data.size) {
      val id = data[at++].toInt() and 0xFF
      val size = when (id) {
        // Text and raw data carry their own length.
        0x53, 0x54 -> if (at < data.size) 1 + (data[at].toInt() and 0xFF) else return out
        else -> sizeOf(id) ?: return out
      }
      if (at + size > data.size) return out
      val value = data[at].toInt() and 0xFF
      out = when (id) {
        0x00 -> out.copy(packetId = value)
        0x01 -> out.copy(battery = value.takeIf { it <= 100 })
        // 0 means no press. A device with several buttons sends one value for each. 0x81 is letting go.
        0x3A -> out.copy(pressed = out.pressed || (value != 0 && value != 0x81))
        0x21, 0x22, 0x23 -> out.copy(motion = (out.motion ?: false) || value == 1)
        0x11, 0x1A, 0x1B, 0x2D -> out.copy(open = value == 1)
        else -> out
      }
      at += size
    }
    return out
  }

  /** Bytes that follow an object id. Null for ids this version does not know, where reading has to stop. */
  private fun sizeOf(id: Int): Int? = when (id) {
    0x00, 0x01, 0x09, in 0x0F..0x11, in 0x15..0x3A, 0x46, in 0x57..0x59 -> 1
    0x02, 0x03, in 0x06..0x08, in 0x0C..0x0E, in 0x12..0x14, 0x3C, 0x3D, in 0x3F..0x41, in 0x43..0x45, in 0x47..0x4A, 0x51, 0x52, 0x56, 0x5A, in 0x5D..0x5F, 0xF0 -> 2
    0x04, 0x05, 0x0A, 0x0B, 0x42, 0x4B, 0xF2 -> 3
    0x3E, in 0x4C..0x50, 0x55, 0x5B, 0x5C, 0xF1 -> 4
    else -> null
  }
}
