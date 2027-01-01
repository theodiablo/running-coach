package solutions.camboulive.run

import android.content.Intent
import android.os.Bundle
import com.getcapacitor.JSObject

// The extras a widget tap puts on MainActivity's intent. Enums mirror src/utils/homeWidgetTypes.ts.
object HomeWidgetTap {
    const val STATE = "widget_state"
    const val LINE = "widget_line"
    const val TARGET = "widget_target"

    private val STATES = setOf("run", "race", "rest", "done", "open", "skipped", "small", "comeback", "preplan", "noplan", "stale")
    private val LINES = setOf("tenMinutes", "nothingToCatchUp", "got15", "reason", "stillYourPlan", "shoesOn", "fiveOutFiveBack",
        "slowWelcome", "slowCounts", "planFits", "oneRun", "tooMuchPlan")
    private val TARGETS = setOf("home", "start", "changePlan")

    // Consumes the extras, so a recreated activity never replays the tap.
    fun take(intent: Intent?): JSObject? = try {
        if (intent == null || !intent.hasExtra(TARGET)) null
        else {
            val state = intent.getStringExtra(STATE)
            val line = intent.getStringExtra(LINE)
            val target = intent.getStringExtra(TARGET)
            // Reopening from Recents redelivers the old intent.
            val replay = intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0
            strip(intent)
            if (replay || state !in STATES || target !in TARGETS) null
            else JSObject().put("state", state).put("target", target).put("at", System.currentTimeMillis()).also {
                if (line in LINES) it.put("line", line)
            }
        }
    } catch (_: Exception) { null }

    // A restored activity still holds the intent of a tap it already delivered.
    @JvmStatic
    fun stripRestored(savedInstanceState: Bundle?, intent: Intent?) {
        if (savedInstanceState != null) strip(intent)
    }

    // A relaunched activity starts from a bare intent: move an undelivered tap onto it.
    @JvmStatic
    fun carry(from: Intent?, to: Intent) {
        try {
            if (from == null || !from.hasExtra(TARGET) || from.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
            listOf(STATE, LINE, TARGET).forEach { key -> from.getStringExtra(key)?.let { to.putExtra(key, it) } }
            strip(from)
        } catch (_: Exception) { }
    }

    @JvmStatic
    fun strip(intent: Intent?) {
        try {
            intent?.removeExtra(STATE)
            intent?.removeExtra(LINE)
            intent?.removeExtra(TARGET)
        } catch (_: Exception) { }
    }
}
