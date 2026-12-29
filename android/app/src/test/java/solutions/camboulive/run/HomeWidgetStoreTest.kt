package solutions.camboulive.run

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.time.LocalDate

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class HomeWidgetStoreTest {
    private fun e(title: String, extra: String = "") = """{"state":"run","tint":"easy","label":"L","title":"$title","target":"home"$extra}"""
    private fun d(date: String, title: String) = e(title, ""","date":"$date"""")
    private val json = """{"v":1,"days":[${d("2027-03-01", "mon")},${d("2027-03-02", "tue")}],
        "afterFrom":"2027-03-03","after":[${e("a0")},${e("a1")},${e("a2")}]}"""

    private fun title(date: String, payload: String? = json) = HomeWidgetStore.pick(payload, LocalDate.parse(date))?.title

    @Test fun bakedDay() {
        assertEquals("mon", title("2027-03-01"))
        assertEquals("tue", title("2027-03-02"))
    }

    @Test fun beforeTheFirstDayTakesTheFirstAfter() = assertEquals("a0", title("2027-02-01"))

    @Test fun afterRotatesAndWraps() {
        assertEquals("a0", title("2027-03-03"))
        assertEquals("a1", title("2027-03-04"))
        assertEquals("a2", title("2027-03-05"))
        assertEquals("a0", title("2027-03-06"))
        // 29 days past: across the spring clock change.
        assertEquals("a2", title("2027-04-01"))
    }

    @Test fun badPayloadsGiveNull() {
        listOf(null, "", "nope", "[]", "{}", """{"v":2,"days":[],"after":[${e("x")}]}""",
            """{"v":1}""", """{"v":1,"days":"x","after":{}}""", """{"v":1,"days":[null,3],"after":[]}""",
            """{"v":1,"after":[{"state":"run"}]}""").forEach { assertNull("$it", title("2027-03-01", it)) }
    }

    @Test fun malformedAfterFromTakesIndexZero() {
        assertEquals("a0", title("2027-03-09", json.replace("\"2027-03-03\",\"after\"", "\"soon\",\"after\"")))
        assertEquals("a0", title("2027-03-09", """{"v":1,"after":[${e("a0")},${e("a1")}]}"""))
    }

    @Test fun brokenEntryFallsBackToTheFirstAfter() =
        assertEquals("a0", title("2027-03-04", """{"v":1,"afterFrom":"2027-03-03","after":[${e("a0")},{}]}"""))

    @Test fun numbersAsStringsAndMissingFields() {
        val p = """{"v":"1","days":[{"date":"2027-03-01","label":"L","title":5,"effort":"3","amber":"true",
            "stats":[{"value":12,"caption":null},{},7],"upcoming":[{"day":"x"}],"kind":null}]}"""
        val entry = HomeWidgetStore.pick(p, LocalDate.parse("2027-03-01"))!!
        assertEquals("5", entry.title)
        assertEquals(3, entry.effort)
        assertEquals(true, entry.amber)
        assertEquals(listOf(WidgetStat("12", null)), entry.stats)
        assertEquals("rest", entry.tint)
        assertEquals("home", entry.target)
        assertEquals("home", entry.ctaTarget)
        assertNull(entry.kind)
        assertEquals(emptyList<WidgetUpcoming>(), entry.upcoming)
        assertNull(HomeWidgetStore.pick(p.replace("\"3\"", "9"), LocalDate.parse("2027-03-01"))!!.effort)
    }
}
