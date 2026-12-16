package re.clet.pebblestrava

import org.junit.Assert.assertEquals
import org.junit.Test

class HealthCodecTest {
    private fun le(v: Long) = byteArrayOf(v.toByte(), (v shr 8).toByte(), (v shr 16).toByte(), (v shr 24).toByte())

    @Test
    fun minutesSkipInvalid() {
        val t = 1_765_000_000L
        val b = le(t) + byteArrayOf(3) +
            byteArrayOf(12, 88.toByte(), 0x10, 0x02, 2, 0) +   // valid: 12 steps, 88 bpm, vmc 528, light 2
            byteArrayOf(0, 0, 0, 0, 0, 1) +                     // invalid
            byteArrayOf(200.toByte(), 0, 0xff.toByte(), 0xff.toByte(), 4, 0)
        val m = HealthCodec.minutes(b)
        assertEquals(2, m.length())
        assertEquals("[$t,12,88,528,2]", m.getJSONArray(0).toString())
        assertEquals("[${t + 120},200,0,65535,4]", m.getJSONArray(1).toString())
        assertEquals(t + 120, HealthCodec.lastMinute(b))
        assertEquals(0, HealthCodec.minutes(byteArrayOf(1, 2)).length())
    }

    @Test
    fun daysAndSessions() {
        val day = byteArrayOf(1) + le(20261216) + le(6240) + le(2400) + le(4300) + le(25920) + le(7200) + le(300) + le(1500)
        val d = HealthCodec.days(day).getJSONObject(0)
        assertEquals("2026-12-16", d.getString("day"))
        assertEquals(6240, d.getLong("steps")); assertEquals(1500, d.getLong("resting_kcal"))
        val s = HealthCodec.sessions(byteArrayOf(2, 1) + le(1000) + le(25000) + byteArrayOf(9) + le(5) + le(6))
        assertEquals(1, s.length())
        assertEquals("sleep", s.getJSONObject(0).getString("kind"))
        assertEquals(25000, s.getJSONObject(0).getLong("duration"))
    }
}
