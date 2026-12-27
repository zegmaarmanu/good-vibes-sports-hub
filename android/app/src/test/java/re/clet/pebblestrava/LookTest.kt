package re.clet.pebblestrava

import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class LookTest {
    @Test fun readsTheLookFromThePing() {
        val v = Look.parse(JSONObject("""{"accent":"#ff5555","font":"Roboto Slab","watchFont":1}"""))
        assertEquals(Look.Value("#FF5555", "Roboto Slab", 1), v)
    }

    @Test fun refusesColoursTheWatchCannotShow() {
        assertNull(Look.parse(JSONObject("""{"accent":"#123456"}""")))
        assertNull(Look.parse(JSONObject("""{"accent":"red"}""")))
        assertNull(Look.parse(null))
        assertEquals(3, Look.parse(JSONObject("""{"accent":"#AAFF00","watchFont":9}"""))!!.watchFont)
    }
}
