package com.medalert.devicewatch

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DeviceWatchTest {
  private fun parse(vararg b: Int) = BtHome.parse(ByteArray(b.size) { b[it].toByte() })

  @Test fun `reads a button press with packet id and battery`() {
    assertEquals(BtHome.Packet(packetId = 7, battery = 98, pressed = true), parse(0x44, 0x00, 7, 0x01, 98, 0x3A, 0x01))
  }
  @Test fun `no press and letting go are not a press`() {
    assertFalse(parse(0x44, 0x3A, 0x00)!!.pressed)
    assertFalse(parse(0x44, 0x3A, 0x81)!!.pressed)
    assertTrue(parse(0x44, 0x3A, 0x00, 0x3A, 0x04)!!.pressed)
  }
  @Test fun `reads doors and movement behind other values`() {
    // Battery, light level (3 bytes), window open, rotation (2 bytes).
    assertEquals(BtHome.Packet(battery = 100, open = true), parse(0x44, 0x01, 100, 0x05, 1, 2, 3, 0x2D, 1, 0x3F, 0, 0))
    assertEquals(true, parse(0x44, 0x21, 1)!!.motion)
    assertEquals(false, parse(0x44, 0x21, 0)!!.motion)
  }
  @Test fun `skips text, stops at unknown or cut off data, and reports encryption`() {
    assertTrue(parse(0x44, 0x53, 2, 0x3A, 0x3A, 0x3A, 1)!!.pressed)
    assertFalse(parse(0x44, 0xEE, 0x3A, 1)!!.pressed)
    assertFalse(parse(0x44, 0x3A)!!.pressed)
    assertTrue(parse(0x45, 1, 2, 3)!!.encrypted)
    assertNull(parse(0x24, 0x3A, 1))
    assertNull(parse())
  }
  @Test fun `keeps trying when the network or server fails, not when the link is gone`() {
    assertEquals(Sender.Result.SENT, Sender.resultFor(200))
    assertEquals(Sender.Result.RETRY, Sender.resultFor(503))
    assertEquals(Sender.Result.RETRY, Sender.resultFor(429))
    assertEquals(Sender.Result.REFUSED, Sender.resultFor(404))
    assertEquals(listOf(0L, 2_000L, 5_000L, 10_000L, 30_000L, 30_000L), (1..6).map(Sender::waitBefore))
  }
}
