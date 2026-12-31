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

    @Test fun secondFontForPlainText() {
        val v = Look.parse(JSONObject("""{"accent":"#AAFF00","font":"Oswald","font2":"Merri<weather"}"""))!!
        assertEquals("Merriweather", v.font2)
        assertEquals("Oswald", Look.familyFor(v, true))
        assertEquals("Merriweather", Look.familyFor(v, false))
        // Only a main font: plain text in the device's own. A site without font2: one font for all.
        assertEquals("", Look.parse(JSONObject("""{"accent":"#AAFF00","font":"Oswald","font2":""}"""))!!.font2)
        assertEquals("Oswald", Look.parse(JSONObject("""{"accent":"#AAFF00","font":"Oswald"}"""))!!.font2)
    }

    @Test fun refusesColoursTheWatchCannotShow() {
        assertNull(Look.parse(JSONObject("""{"accent":"#123456"}""")))
        assertNull(Look.parse(JSONObject("""{"accent":"red"}""")))
        assertNull(Look.parse(null))
        assertEquals(3, Look.parse(JSONObject("""{"accent":"#AAFF00","watchFont":9}"""))!!.watchFont)
    }
}
