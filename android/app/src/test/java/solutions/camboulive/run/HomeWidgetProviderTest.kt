package solutions.camboulive.run

import android.app.Activity
import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetProvider
import android.graphics.Rect
import android.view.ViewGroup
import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.os.Bundle
import android.view.View
import android.widget.FrameLayout
import android.widget.TextView
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = "w411dp-h891dp-port-420dpi")
class HomeWidgetProviderTest {
    private val context: Context get() = RuntimeEnvironment.getApplication()
    private val today = LocalDate.parse("2027-03-01")

    private data class Cell(val name: String, val w: Int, val h: Int)
    private val small = Cell("small", 180, 180)
    private val medium = Cell("medium", 360, 180)
    private val large = Cell("large", 360, 360)

    private fun options(minW: Int, minH: Int, maxW: Int = minW, maxH: Int = minH) = Bundle().apply {
        putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, minW)
        putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, minH)
        putInt(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH, maxW)
        putInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, maxH)
    }

    private val activities = mutableMapOf<Float, Activity>()

    private fun px(dp: Int) = (dp * context.resources.displayMetrics.density).toInt()

    private fun layout(view: View, cell: Cell) {
        view.measure(View.MeasureSpec.makeMeasureSpec(px(cell.w), View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(px(cell.h), View.MeasureSpec.EXACTLY))
        view.layout(0, 0, px(cell.w), px(cell.h))
    }

    private fun draw(entry: String?, cell: Cell, id: Int = 7): View {
        HomeWidgetStore.clear(context)
        if (entry != null) HomeWidgetStore.write(context, Samples.payload(today.toString(), entry))
        // One activity per font scale: a fresh one per draw runs the heap out.
        val activity = activities.getOrPut(context.resources.configuration.fontScale) {
            Robolectric.buildActivity(Activity::class.java).setup().get()
        }
        val host = FrameLayout(activity)
        val view = HomeWidgetProvider.views(context, id, options(cell.w, cell.h), today).apply(host.context, host)
        host.addView(view)
        layout(view, cell)
        return view
    }

    private fun View.text(id: Int): String? =
        findViewById<View>(id)?.takeIf { it.visibility == View.VISIBLE }?.let { (it as TextView).text.toString() }

    private fun View.isShown(root: View): Boolean =
        visibility == View.VISIBLE && (this === root || (parent as View).isShown(root))

    private fun View.topIn(root: View): Int {
        var y = 0
        var at: View = this
        while (at !== root) { y += at.top; at = at.parent as View }
        return y
    }

    private fun View.shown(id: Int) = findViewById<View>(id)?.visibility == View.VISIBLE

    private fun bitmap(view: View): Bitmap =
        Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888).also { view.draw(Canvas(it)) }

    // A pixel of bare ground: left edge, halfway down.
    private fun ground(view: View) = bitmap(view).getPixel(3, view.height / 2)

    private fun extras(view: View, id: Int): Intent {
        val before = shadowOf(RuntimeEnvironment.getApplication())
        while (before.nextStartedActivity != null) Unit
        view.findViewById<View>(id).performClick()
        shadowOf(android.os.Looper.getMainLooper()).idle()
        var started = before.nextStartedActivity
        if (started == null) {
            var v: View? = view.findViewById(id)
            while (v?.context !is Activity) v = v?.parent as View
            started = shadowOf(v.context as Activity).nextStartedActivity
        }
        return started!!
    }

    @Test fun sizes() {
        assertEquals(WidgetSize.SMALL, HomeWidgetProvider.sizeFor(0, 0))
        assertEquals(WidgetSize.SMALL, HomeWidgetProvider.sizeFor(199, 500))
        assertEquals(WidgetSize.MEDIUM, HomeWidgetProvider.sizeFor(200, 199))
        assertEquals(WidgetSize.LARGE, HomeWidgetProvider.sizeFor(200, 200))
    }

    @Test fun runWithHeartRate() {
        val s = draw(Samples.RUN_HR, small)
        assertEquals("Today", s.text(R.id.widget_label))
        assertEquals("5 km", s.text(R.id.widget_title))
        assertEquals("Easy run", s.text(R.id.widget_kind))
        assertEquals("135-148", s.text(R.id.widget_stat1_value))
        assertEquals("bpm", s.text(R.id.widget_stat1_caption))
        assertNull(s.findViewById<View>(R.id.widget_stat2))
        assertNull(s.findViewById<View>(R.id.widget_cta))
        assertNull(s.findViewById<View>(R.id.widget_phrase))
        assertEquals(Color.parseColor("#073b2e"), ground(s))
        assertEquals(Color.parseColor("#6ee7b7"), s.findViewById<TextView>(R.id.widget_label).currentTextColor)

        val m = draw(Samples.RUN_HR, medium)
        assertEquals("135-148", m.text(R.id.widget_stat1_value))
        assertEquals("bpm", m.text(R.id.widget_stat1_caption))
        assertEquals("6:10", m.text(R.id.widget_stat2_value))
        assertEquals("Start run", m.text(R.id.widget_cta))
        assertEquals("Keep it light. You should be able to chat.", m.text(R.id.widget_phrase))
        assertNull(m.findViewById<View>(R.id.widget_footer))

        val l = draw(Samples.RUN_HR, large)
        assertEquals("Thu", l.text(R.id.widget_next1_day))
        assertEquals("Long run, 12 km", l.text(R.id.widget_next2_text))
        assertEquals("28 runs left", l.text(R.id.widget_footer))
        assertTrue(!l.shown(R.id.widget_effort))
    }

    @Test fun effortDots() = listOf(small, medium, large).forEach { cell ->
        val v = draw(Samples.RUN_EFFORT, cell)
        assertTrue(v.shown(R.id.widget_effort))
        assertEquals("3/5", v.findViewById<View>(R.id.widget_effort).contentDescription)
        val dots = listOf(R.id.widget_dot1, R.id.widget_dot3, R.id.widget_dot4).map { id ->
            val b = bitmap(v.findViewById(id))
            b.getPixel(b.width / 2, b.height / 2)
        }
        assertEquals(Color.parseColor("#fde047"), dots[0])
        assertEquals(Color.parseColor("#fde047"), dots[1])
        assertTrue(Color.alpha(dots[2]) in 0x3e..0x42)
        assertEquals(Color.parseColor("#3a2c05"), ground(v))
    }

    @Test fun smallAskAndComeback() {
        val ask = draw(Samples.SMALL_ASK, medium)
        assertEquals("You said: I want to keep up with my kids.", ask.text(R.id.widget_phrase))
        assertTrue(!ask.shown(R.id.widget_kind))
        assertTrue(!ask.shown(R.id.widget_stats))
        assertTrue(!ask.shown(R.id.widget_effort))
        assertEquals(Color.parseColor("#45123a"), ground(ask))
        listOf(small, medium, large).forEach {
            assertEquals("Nothing to catch up on.", draw(Samples.COMEBACK, it).text(R.id.widget_title))
        }
    }

    @Test fun restWithUpcomingAndFooter() {
        val v = draw(Samples.REST, large)
        assertEquals("Tomorrow", v.text(R.id.widget_next1_day))
        assertEquals("Long run, 10 km", v.text(R.id.widget_next2_text))
        assertEquals("Week 3", v.text(R.id.widget_footer))
        assertTrue(!v.shown(R.id.widget_cta))
        assertTrue(!v.shown(R.id.widget_phrase))
        assertEquals(Color.parseColor("#1e293b"), ground(v))
    }

    @Test fun amberLabel() {
        val v = draw(Samples.OPEN, medium)
        assertEquals(Color.parseColor("#fbbf24"), v.findViewById<TextView>(R.id.widget_label).currentTextColor)
        assertEquals(Color.parseColor("#0b2b47"), ground(v))
    }

    @Test fun neutralWithoutAPayload() = listOf(small, medium, large).forEach { cell ->
        val v = draw(null, cell)
        assertEquals("Running Coach", v.text(R.id.widget_label))
        assertEquals("Open Running Coach", v.text(R.id.widget_title))
        assertEquals(Color.parseColor("#1e293b"), ground(v))
        assertTrue(!v.shown(R.id.widget_cta))
        assertEquals("home", extras(v, android.R.id.background).getStringExtra("widget_target"))
    }

    @Test @Config(sdk = [36], qualifiers = "fr-w411dp-h891dp-port-420dpi")
    fun neutralInFrench() = assertEquals("Ouvre Running Coach", draw(null, small).text(R.id.widget_title))

    @Test @Config(sdk = [36], qualifiers = "es-w411dp-h891dp-port-420dpi")
    fun neutralInSpanish() = assertEquals("Abre Running Coach", draw(null, small).text(R.id.widget_title))

    @Test @Config(sdk = [26])
    fun oldestSupportedRelease() {
        val v = draw(Samples.RUN_HR, large)
        assertEquals("5 km", v.text(R.id.widget_title))
        assertEquals(Color.parseColor("#073b2e"), ground(v))
    }

    @Test fun tapsCarryTheExtras() {
        val v = draw(Samples.COMEBACK, medium)
        val body = extras(v, android.R.id.background)
        assertEquals(MainActivity::class.java.name, body.component!!.className)
        assertNull(body.data)
        assertEquals("comeback", body.getStringExtra("widget_state"))
        assertEquals("nothingToCatchUp", body.getStringExtra("widget_line"))
        assertEquals("start", body.getStringExtra("widget_target"))
        assertEquals("changePlan", extras(v, R.id.widget_cta).getStringExtra("widget_target"))

        // Another widget id: Robolectric merges extras on UPDATE_CURRENT, where Android replaces them.
        val run = extras(draw(Samples.RUN_HR, medium, id = 9), android.R.id.background)
        assertTrue(!run.hasExtra("widget_line"))
        assertEquals("home", run.getStringExtra("widget_target"))
    }

    @Test fun pendingIntentsAreDistinctPerWidgetAndImmutable() {
        draw(Samples.RUN_HR, medium, id = 7)
        draw(Samples.RUN_HR, medium, id = 8)
        fun find(code: Int) = PendingIntent.getActivity(context, code, Intent(context, MainActivity::class.java),
            PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE)
        listOf(14, 15, 16, 17).forEach {
            assertNotNull(find(it))
            assertTrue(shadowOf(find(it)).flags and PendingIntent.FLAG_IMMUTABLE != 0)
        }
    }

    @Test fun portraitAndLandscapeAreChosenFromTheirOwnBounds() {
        val views = HomeWidgetProvider.views(context, 1, options(250, 150, 500, 300), today)
        val v = views.apply(context, FrameLayout(context))
        // Portrait is 250x300: large.
        assertNotNull(v.findViewById<View>(R.id.widget_footer))
    }

    @Test @Config(sdk = [36], qualifiers = "w891dp-h411dp-land-420dpi")
    fun landscapeUsesTheShortBound() {
        val v = HomeWidgetProvider.views(context, 1, options(250, 150, 500, 300), today).apply(context, FrameLayout(context))
        assertNull(v.findViewById<View>(R.id.widget_footer))
        assertNotNull(v.findViewById<View>(R.id.widget_cta))
    }

    @Test fun updateResizeAlarmAndRedraw() {
        val manager = AppWidgetManager.getInstance(context)
        val shadow = shadowOf(manager)
        HomeWidgetStore.write(context, Samples.payload(LocalDate.now().toString(), Samples.RUN_HR))
        val id = shadow.createWidget(HomeWidgetProvider::class.java, R.layout.widget_small)
        assertEquals("5 km", shadow.getViewFor(id).text(R.id.widget_title))

        manager.updateAppWidgetOptions(id, options(360, 180))
        HomeWidgetProvider().onReceive(context, Intent(AppWidgetManager.ACTION_APPWIDGET_OPTIONS_CHANGED)
            .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
            .putExtra(AppWidgetManager.EXTRA_APPWIDGET_OPTIONS, options(360, 180)))
        assertEquals("Start run", shadow.getViewFor(id).text(R.id.widget_cta))

        val alarm = shadowOf(context.getSystemService(AlarmManager::class.java)).nextScheduledAlarm!!
        val expected = LocalDate.now().plusDays(1).atTime(LocalTime.of(0, 0, 5)).atZone(ZoneId.systemDefault())
        assertEquals(expected.toInstant().toEpochMilli(), alarm.triggerAtMs)
        assertEquals(AlarmManager.RTC, alarm.type)

        listOf(HomeWidgetProvider.ACTION_REFRESH, Intent.ACTION_TIME_CHANGED, Intent.ACTION_TIMEZONE_CHANGED,
            Intent.ACTION_MY_PACKAGE_REPLACED).forEach { action ->
            HomeWidgetStore.write(context, Samples.payload(LocalDate.now().toString(), Samples.REST))
            HomeWidgetProvider().onReceive(context, Intent(action))
            assertEquals("Rest day", shadow.getViewFor(id).text(R.id.widget_label))
            HomeWidgetStore.clear(context)
            HomeWidgetProvider().onReceive(context, Intent(action))
            assertEquals("Running Coach", shadow.getViewFor(id).text(R.id.widget_label))
        }
    }

    private val cells get() = listOf(small, medium, large, Cell("tiny", 110, 110), Cell("short", 320, 140),
        Cell("wide-thin", 320, 110), Cell("large-min", 200, 270), Cell("tall", 180, 360),
        Cell("row-small", 130, 100), Cell("row-medium", 276, 100), Cell("rows-large", 276, 220),
        Cell("tall-row-small", 146, 137), Cell("tall-row-medium", 292, 137), Cell("tall-rows-large", 292, 275))
    private val scales = listOf(1f, 1.15f, 1.3f, 1.5f, 2f)

    private fun View.visibleViews(): List<View> = if (visibility != View.VISIBLE) emptyList() else
        listOf(this) + if (this is ViewGroup) (0 until childCount).flatMap { getChildAt(it).visibleViews() } else emptyList()

    private fun assertInside(root: View, where: String) = root.visibleViews().forEach { view ->
        val box = Rect(0, 0, view.width, view.height)
        if (view !== root) (root as ViewGroup).offsetDescendantRectToMyCoords(view, box)
        assertTrue("$where ${view.javaClass.simpleName} ${(view as? TextView)?.text ?: ""} $box in ${root.width}x${root.height}",
            box.left >= 0 && box.top >= 0 && box.right <= root.width && box.bottom <= root.height)
    }

    private fun TextView.ellipsized() = (0 until layout.lineCount).sumOf { layout.getEllipsisCount(it) }

    private fun TextView.assertWholeWords(where: String) = (0 until layout.lineCount - 1).forEach {
        val end = layout.getLineEnd(it)
        assertTrue("$where broke a word: $text at $end", text[end - 1].isWhitespace() || text[end - 1] == '-')
    }

    // Too many rows squeeze the weighted title to nothing, more so with large system text.
    @Test fun theTitleSurvivesEverySizeAndFontScale() {
        scales.forEach { scale ->
            RuntimeEnvironment.setFontScale(scale)
            (Samples.ENTRIES + ("neutral" to null)).forEach { (name, entry) ->
                cells.forEach { cell ->
                    val v = draw(entry, cell)
                    val title = v.findViewById<TextView>(R.id.widget_title)
                    val where = "$name ${cell.name} x$scale"
                    assertTrue("$where title height ${title.height}", title.height >= px(28))
                    assertTrue("$where title clipped", title.layout.height <= title.height)
                    assertEquals("$where title", 0, title.ellipsized())
                    title.assertWholeWords(where)
                    assertInside(v, where)
                    listOf(R.id.widget_label, R.id.widget_kind, R.id.widget_stat1_value, R.id.widget_stat1_caption,
                        R.id.widget_stat2_value, R.id.widget_stat2_caption, R.id.widget_phrase, R.id.widget_cta).forEach { id ->
                        val t = v.findViewById<TextView>(id)
                        if (t != null && t.isShown(v)) {
                            assertEquals("$where ${t.text}", 0, t.ellipsized())
                            assertTrue("$where ${t.text} squeezed", t.layout.height <= t.height)
                        }
                    }
                }
            }
        }
    }

    @Test fun textFollowsTheFontScale() {
        fun label() = draw(Samples.RUN_HR, medium).findViewById<TextView>(R.id.widget_label).textSize
        val normal = label()
        RuntimeEnvironment.setFontScale(1.5f)
        assertTrue(label() > normal * 1.3f)
    }

    @Test fun theNarrowestWidgetKeepsWordsAndLabelsWhole() {
        listOf("Still open" to "Nothing to catch up on.", "À faire" to "Rien à rattraper.",
            "Pendiente" to "Nada que recuperar.").forEach { (label, title) ->
            val v = draw("""{"state":"open","tint":"plum","label":"$label","title":"$title","target":"home"}""",
                Cell("tiny", 110, 110))
            v.findViewById<TextView>(R.id.widget_title).let {
                it.assertWholeWords(title)
                assertEquals(title, 0, it.ellipsized())
            }
            assertEquals(label, 0, v.findViewById<TextView>(R.id.widget_label).ellipsized())
        }
    }

    @Test fun anotherProvidersWidgetIsLeftAlone() {
        val manager = AppWidgetManager.getInstance(context)
        val shadow = shadowOf(manager)
        val foreign = shadow.createWidget(OtherProvider::class.java, R.layout.widget_small)
        HomeWidgetStore.write(context, Samples.payload(LocalDate.now().toString(), Samples.RUN_HR))
        HomeWidgetProvider().onUpdate(context, manager, intArrayOf(foreign))
        HomeWidgetProvider().onAppWidgetOptionsChanged(context, manager, foreign, options(360, 180))
        assertEquals("Running Coach", shadow.getViewFor(foreign).text(R.id.widget_label))
        assertNull(shadowOf(context.getSystemService(AlarmManager::class.java)).nextScheduledAlarm)
    }

    class OtherProvider : AppWidgetProvider()

    @Test fun removingTheLastWidgetCancelsTheAlarm() {
        val alarms = shadowOf(context.getSystemService(AlarmManager::class.java))
        HomeWidgetProvider.arm(context)
        assertNotNull(alarms.peekNextScheduledAlarm())
        HomeWidgetProvider().onDisabled(context)
        assertNull(alarms.peekNextScheduledAlarm())
    }

    @Test fun everySizeHasItsOwnProviderAndAllAreRedrawn() {
        val manager = AppWidgetManager.getInstance(context)
        val shadow = shadowOf(manager)
        val ids = listOf(HomeWidgetProvider::class.java, HomeWidgetMediumProvider::class.java, HomeWidgetLargeProvider::class.java)
            .map { shadow.createWidget(it, R.layout.widget_small) }
        assertEquals(ids.sorted(), HomeWidgetProvider.ids(context).sorted())
        assertEquals(HomeWidgetLargeProvider::class.java.name, HomeWidgetProvider.component(context, "large").className)
        assertEquals(HomeWidgetMediumProvider::class.java.name, HomeWidgetProvider.component(context, "medium").className)
        assertEquals(HomeWidgetProvider::class.java.name, HomeWidgetProvider.component(context, null).className)
        listOf(HomeWidgetProvider::class.java, HomeWidgetMediumProvider::class.java, HomeWidgetLargeProvider::class.java)
            .forEachIndexed { i, c ->
                shadow.addBoundWidget(ids[i], android.appwidget.AppWidgetProviderInfo().apply { provider = android.content.ComponentName(context, c) })
            }
        HomeWidgetStore.write(context, Samples.payload(LocalDate.now().toString(), Samples.RUN_HR))
        HomeWidgetProvider.redrawAll(context)
        ids.forEach { assertEquals("Today", shadow.getViewFor(it).text(R.id.widget_label)) }
        // No size options yet: each provider starts on its own layout.
        assertNull(shadow.getViewFor(ids[0]).findViewById<View>(R.id.widget_cta))
        assertNotNull(shadow.getViewFor(ids[1]).findViewById<View>(R.id.widget_cta))
        assertNotNull(shadow.getViewFor(ids[2]).findViewById<View>(R.id.widget_footer))
    }

    @Test fun theAlarmStaysWhileAnotherSizeIsStillPlaced() {
        val alarms = shadowOf(context.getSystemService(AlarmManager::class.java))
        shadowOf(AppWidgetManager.getInstance(context)).createWidget(HomeWidgetMediumProvider::class.java, R.layout.widget_small)
        HomeWidgetProvider.arm(context)
        HomeWidgetProvider().onDisabled(context)
        assertNotNull(alarms.peekNextScheduledAlarm())
    }

    @Test fun thePinPreviewIsTodaysRealEntryAtEachSize() {
        HomeWidgetStore.write(context, Samples.payload(LocalDate.now().toString(), Samples.RUN_HR))
        fun shown(size: String?) = HomeWidgetProvider.preview(context, size)!!
            .apply(Robolectric.buildActivity(Activity::class.java).setup().get(), null)
        assertEquals("Today", shown("small").text(R.id.widget_label))
        assertNull(shown("small").findViewById<View>(R.id.widget_cta))
        assertNotNull(shown("medium").findViewById<View>(R.id.widget_cta))
        assertNotNull(shown("large").findViewById<View>(R.id.widget_footer))
        assertNull(shown(null).findViewById<View>(R.id.widget_cta))
    }

    @Test fun aPlacedWidgetShowsTheHomeScreen() {
        val app = shadowOf(RuntimeEnvironment.getApplication())
        while (app.nextStartedActivity != null) { /* drain */ }
        val callback = shadowOf(HomeWidgetProvider.pinned(context))
        assertTrue(callback.isBroadcast)
        assertTrue(callback.flags and PendingIntent.FLAG_IMMUTABLE != 0)
        assertEquals(HomeWidgetProvider::class.java.name, callback.savedIntent.component?.className)
        HomeWidgetProvider().onReceive(context, Intent(HomeWidgetProvider.ACTION_REFRESH))
        assertNull(app.nextStartedActivity)
        HomeWidgetProvider().onReceive(context, callback.savedIntent)
        val started = app.nextStartedActivity
        assertEquals(Intent.ACTION_MAIN, started.action)
        assertTrue(started.categories.contains(Intent.CATEGORY_HOME))
    }

    @Test fun eachDefaultSizeGetsItsOwnLayoutOnShortAndTallCells() {
        listOf(130 to 100, 146 to 137).forEach { (w, h) -> assertEquals(WidgetSize.SMALL, HomeWidgetProvider.sizeFor(w, h)) }
        listOf(276 to 100, 292 to 137).forEach { (w, h) -> assertEquals(WidgetSize.MEDIUM, HomeWidgetProvider.sizeFor(w, h)) }
        listOf(276 to 220, 292 to 275).forEach { (w, h) -> assertEquals(WidgetSize.LARGE, HomeWidgetProvider.sizeFor(w, h)) }
    }

    @Test fun aStatLineTooLongForItsWidgetKeepsItsValue() {
        val hr = Samples.RUN_EFFORT.replace(Regex(""""stats":\[.*?]"""), """"stats":[{"value":"147–174 bpm","caption":"Zones 3–4 · tempo"}]""")
            .replace(""""effort":3,""", "")
        assertTrue(hr.contains("147–174 bpm") && !hr.contains("effort"))
        val small = draw(hr, Cell("tall-row-small", 146, 137))
        assertTrue(small.shown(R.id.widget_stats))
        assertEquals("147–174 bpm", small.text(R.id.widget_stat1_value))
        assertTrue(!small.shown(R.id.widget_stat1_caption))
        val wide = draw(hr, Cell("tall-row-medium", 292, 137))
        assertEquals("Zones 3–4 · tempo", wide.text(R.id.widget_stat1_caption))
    }

    @Test fun aOneRowMediumKeepsItsButtonBesideTheText() {
        listOf(Cell("tall-row-medium", 292, 137), Cell("row-medium", 276, 100)).forEach { cell ->
            val v = draw(Samples.RUN_HR, cell)
            assertEquals(cell.name, "Start run", v.text(R.id.widget_cta_side))
            assertTrue(cell.name, !v.shown(R.id.widget_cta))
            val side = v.findViewById<View>(R.id.widget_cta_side)
            val title = v.findViewById<TextView>(R.id.widget_title)
            assertTrue(cell.name, title.layout.getLineWidth(0) <= side.left - title.left)
            assertEquals("start", extras(v, R.id.widget_cta_side).getStringExtra("widget_target"))
        }
        // The rows under it keep their full width and clear the button.
        listOf(Samples.RUN_HR, Samples.RUN_EFFORT, Samples.FRENCH_INTERVALS, Samples.SMALL_ASK).forEach { entry ->
            listOf(1f, 1.3f, 2f).forEach { scale ->
                RuntimeEnvironment.setFontScale(scale)
                val v = draw(entry, Cell("tall-row-medium", 292, 137))
                val side = v.findViewById<View>(R.id.widget_cta_side)
                if (side.visibility == View.VISIBLE) listOf(R.id.widget_stats, R.id.widget_effort, R.id.widget_phrase).forEach { id ->
                    val row = v.findViewById<View>(id)
                    if (row.isShown(v)) {
                        assertTrue("x$scale ${entry.take(40)}", row.topIn(v) >= side.topIn(v) + side.height)
                    }
                }
            }
        }
        RuntimeEnvironment.setFontScale(1f)
        // Too short for the button, or a title it would squeeze: no button.
        assertTrue(!draw(Samples.RUN_HR, Cell("short", 276, 56)).shown(R.id.widget_cta_side))
        listOf(Samples.COMEBACK, Samples.FRENCH).forEach { entry ->
            listOf(64, 72, 100).forEach { h ->
                val with = draw(entry, Cell("h$h", 276, h))
                val title = with.findViewById<TextView>(R.id.widget_title)
                assertEquals("h$h", 0, title.ellipsized())
                if (with.shown(R.id.widget_cta_side)) title.assertWholeWords("h$h")
            }
        }
        // With room for its own row the button stays under the text.
        val roomy = draw(Samples.RUN_HR, medium)
        assertEquals("Start run", roomy.text(R.id.widget_cta))
        assertTrue(!roomy.shown(R.id.widget_cta_side))
    }

    @Test fun rowsGiveWayToTheTitle() {
        val v = draw(Samples.RUN_HR, Cell("large-min", 250, 290))
        assertTrue(v.shown(R.id.widget_next1))
        assertTrue(!v.shown(R.id.widget_next2))
        assertTrue(!v.shown(R.id.widget_footer))
        val short = draw(Samples.RUN_HR, Cell("short", 320, 140))
        assertEquals("Start run", short.text(R.id.widget_cta))
        assertEquals("Easy run", short.text(R.id.widget_kind))
        assertTrue(!short.shown(R.id.widget_stats))
    }

    @Test fun aLongStatKeepsItsCaption() {
        val v = draw(Samples.FRENCH_INTERVALS, small)
        assertEquals("Impossible de parler\n36 min", v.text(R.id.widget_stat1_value))
        assertNull(v.text(R.id.widget_stat1_caption))
    }

    // Writes PNGs for a human to look at; only the ground colour is asserted.
    @Test fun screenshots() {
        val dir = File("build/widget-shots").apply { mkdirs() }
        val entries: Map<String, String?> = Samples.ENTRIES + ("neutral" to null)
        val extra = listOf(Cell("tiny", 110, 110), Cell("medium-short", 320, 140), Cell("large-min", 250, 270),
            Cell("tall-cell-small", 146, 137), Cell("tall-cell-medium", 292, 137), Cell("tall-cell-large", 292, 275),
            Cell("row-small", 130, 100), Cell("row-medium", 276, 100), Cell("rows-large", 276, 220))
        listOf(1f, 1.3f, 2f).forEach { scale ->
            RuntimeEnvironment.setFontScale(scale)
            val suffix = if (scale == 1f) "" else "-x$scale"
            entries.forEach { (name, entry) ->
                (listOf(small, medium, large) + extra).forEach { cell ->
                    val shot = bitmap(draw(entry, cell))
                    val tint = entry?.let { JSONObject(it).getString("tint") } ?: "rest"
                    assertEquals("$name ${cell.name}", Color.parseColor(GROUNDS.getValue(tint)), shot.getPixel(3, shot.height / 2))
                    File(dir, "$name-${cell.name}$suffix.png").outputStream().use { shot.compress(Bitmap.CompressFormat.PNG, 100, it) }
                    shot.recycle()
                }
            }
        }
    }

    private companion object {
        val GROUNDS = mapOf("easy" to "#073b2e", "long" to "#0b2b47", "tempo" to "#3a2c05", "intervals" to "#4a1d0b",
            "plum" to "#45123a", "rest" to "#1e293b", "race" to "#4c0f14")
    }
}
