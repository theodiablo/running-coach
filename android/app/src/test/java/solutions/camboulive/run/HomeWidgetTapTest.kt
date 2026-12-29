package solutions.camboulive.run

import android.content.Intent
import android.os.Bundle
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class HomeWidgetTapTest {
    private fun intent(state: String?, target: String?, line: String? = null) = Intent().apply {
        state?.let { putExtra("widget_state", it) }
        target?.let { putExtra("widget_target", it) }
        line?.let { putExtra("widget_line", it) }
        putExtra("other", "kept")
    }

    @Test fun extractsOnceAndRemovesTheExtras() {
        val i = intent("comeback", "start", "got15")
        val before = System.currentTimeMillis()
        val data = HomeWidgetTap.take(i)!!
        assertEquals("comeback", data.getString("state"))
        assertEquals("got15", data.getString("line"))
        assertEquals("start", data.getString("target"))
        assertTrue(data.getLong("at") in before..System.currentTimeMillis())
        listOf("widget_state", "widget_line", "widget_target").forEach { assertFalse(i.hasExtra(it)) }
        assertEquals("kept", i.getStringExtra("other"))
        assertNull(HomeWidgetTap.take(i))
    }

    @Test fun lineIsOptionalAndValidated() {
        assertFalse(HomeWidgetTap.take(intent("run", "home"))!!.has("line"))
        assertFalse(HomeWidgetTap.take(intent("run", "home", "x"))!!.has("line"))
    }

    @Test fun dropsGarbage() {
        listOf(intent("hack", "home"), intent("run", "nowhere"), intent(null, "home"), intent("run", null),
            Intent().putExtra("widget_target", 4), Intent(), null).forEach { assertNull(HomeWidgetTap.take(it)) }
        val bad = intent("hack", "home")
        HomeWidgetTap.take(bad)
        assertFalse(bad.hasExtra("widget_target"))
    }

    @Test fun aRecentsRedeliveryIsNotATap() =
        assertNull(HomeWidgetTap.take(intent("run", "home").addFlags(Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY)))

    @Test fun aRestoredActivityDropsItsOldTap() {
        val fresh = intent("run", "home")
        HomeWidgetTap.stripRestored(null, fresh)
        assertTrue(fresh.hasExtra("widget_target"))
        HomeWidgetTap.stripRestored(Bundle(), fresh)
        assertFalse(fresh.hasExtra("widget_target"))
        assertEquals("kept", fresh.getStringExtra("other"))
    }

    @Test fun aRelaunchCarriesTheUndeliveredTap() {
        val from = intent("comeback", "start", "got15")
        val restart = Intent()
        HomeWidgetTap.carry(from, restart)
        assertFalse(from.hasExtra("widget_target"))
        assertEquals("got15", HomeWidgetTap.take(restart)!!.getString("line"))

        val old = intent("run", "home").addFlags(Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY)
        val bare = Intent()
        HomeWidgetTap.carry(old, bare)
        HomeWidgetTap.carry(null, bare)
        assertFalse(bare.hasExtra("widget_target"))
    }
}
