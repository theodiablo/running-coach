package solutions.camboulive.run

import android.appwidget.AppWidgetManager
import android.content.Context
import android.os.Bundle
import android.view.View
import android.widget.FrameLayout
import android.widget.TextView
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.time.LocalDate

// The payload buildWidgetPayload really writes (pinned by src/utils/homeWidget.fixture.test.ts).
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = "w411dp-h891dp-port-420dpi")
class HomeWidgetFixtureTest {
    private val context: Context get() = RuntimeEnvironment.getApplication()

    private val json: String by lazy {
        val stream = javaClass.classLoader!!.getResourceAsStream("widget-payload.fixture.json")
        assertNotNull("widget-payload.fixture.json is missing from src/test/resources", stream)
        stream!!.bufferedReader().readText()
    }

    private fun JSONObject.str(key: String) = if (has(key)) getString(key) else null

    private fun <T> JSONObject.list(key: String, map: (JSONObject) -> T): List<T> =
        optJSONArray(key)?.let { a -> (0 until a.length()).map { map(a.getJSONObject(it)) } } ?: emptyList()

    private fun expected(o: JSONObject) = WidgetEntry(
        state = o.getString("state"), line = o.str("line"), tint = o.getString("tint"), label = o.getString("label"),
        amber = o.optBoolean("amber"), title = o.getString("title"), kind = o.str("kind"),
        stats = o.list("stats") { WidgetStat(it.getString("value"), it.str("caption")) },
        effort = if (o.has("effort")) o.getInt("effort") else null, phrase = o.str("phrase"), cta = o.str("cta"),
        ctaTarget = o.str("ctaTarget") ?: o.getString("target"),
        upcoming = o.list("upcoming") { WidgetUpcoming(it.getString("day"), it.getString("text"), it.getString("tint")) },
        footer = o.str("footer"), target = o.getString("target"),
    )

    // Every baked day, then every turn of the rotation.
    private fun entries(): List<Pair<LocalDate, JSONObject>> {
        val root = JSONObject(json)
        val days = root.getJSONArray("days")
        val after = root.getJSONArray("after")
        val from = LocalDate.parse(root.getString("afterFrom"))
        return (0 until days.length()).map { days.getJSONObject(it).let { d -> LocalDate.parse(d.getString("date")) to d } } +
            (0 until after.length()).map { from.plusDays(it.toLong()) to after.getJSONObject(it) }
    }

    @Test fun everyEntryParsesAsWritten() {
        val all = entries()
        assertTrue(all.size > 1)
        all.forEach { (date, o) -> assertEquals("$date", expected(o), HomeWidgetStore.pick(json, date)) }
    }

    @Test fun everyEntryRendersAtTheThreeSizes() {
        HomeWidgetStore.write(context, json)
        val density = context.resources.displayMetrics.density
        listOf(1f, 2f).forEach { scale ->
            RuntimeEnvironment.setFontScale(scale)
            entries().forEach { (date, o) ->
                listOf(180 to 180, 360 to 180, 360 to 360).forEach { (w, h) ->
                    val options = Bundle().apply {
                        putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, w)
                        putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, h)
                    }
                    val v = HomeWidgetProvider.views(context, 1, options, date).apply(context, FrameLayout(context))
                    val wPx = (w * density).toInt()
                    val hPx = (h * density).toInt()
                    v.measure(View.MeasureSpec.makeMeasureSpec(wPx, View.MeasureSpec.EXACTLY),
                        View.MeasureSpec.makeMeasureSpec(hPx, View.MeasureSpec.EXACTLY))
                    v.layout(0, 0, wPx, hPx)
                    val where = "$date ${w}x$h x$scale"
                    assertEquals(where, o.getString("label"), v.findViewById<TextView>(R.id.widget_label).text.toString())
                    val title = v.findViewById<TextView>(R.id.widget_title)
                    assertEquals(where, o.getString("title"), title.text.toString())
                    assertTrue("$where title clipped", title.height > 0 && title.layout.height <= title.height)
                    assertEquals(where, 0, (0 until title.lineCount).sumOf { title.layout.getEllipsisCount(it) })
                }
            }
        }
    }
}
