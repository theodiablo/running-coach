package solutions.camboulive.run

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalDate
import java.time.temporal.ChronoUnit

// Mirrors src/utils/homeWidgetTypes.ts.
data class WidgetStat(val value: String, val caption: String?)

data class WidgetUpcoming(val day: String, val text: String, val tint: String)

data class WidgetEntry(
    val state: String,
    val line: String?,
    val tint: String,
    val label: String,
    val amber: Boolean,
    val title: String,
    val kind: String?,
    val stats: List<WidgetStat>,
    val effort: Int?,
    val phrase: String?,
    val cta: String?,
    val ctaTarget: String,
    val upcoming: List<WidgetUpcoming>,
    val footer: String?,
    val target: String,
)

object HomeWidgetStore {
    private const val PREFS = "home_widget"
    private const val KEY = "payload"
    private const val VERSION = 1

    fun write(context: Context, json: String) = prefs(context).edit().putString(KEY, json).apply()

    // Committed: a sign-out must not leave the account's plan behind if the process dies.
    fun clear(context: Context) { prefs(context).edit().remove(KEY).commit() }

    fun read(context: Context): String? = try { prefs(context).getString(KEY, null) } catch (_: Exception) { null }

    private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    // The baked day for `today`, else the `after` rotation, else null. Never throws.
    fun pick(json: String?, today: LocalDate): WidgetEntry? = try {
        val root = if (json == null) null else JSONObject(json)
        if (root == null || root.text("v")?.toDoubleOrNull() != VERSION.toDouble()) null
        else day(root.optJSONArray("days"), today.toString()) ?: rotation(root, today)
    } catch (_: Exception) { null }

    private fun day(days: JSONArray?, date: String): WidgetEntry? {
        for (i in 0 until (days?.length() ?: 0)) {
            val d = days?.optJSONObject(i) ?: continue
            if (d.text("date") == date) return entry(d)
        }
        return null
    }

    private fun rotation(root: JSONObject, today: LocalDate): WidgetEntry? {
        val after = root.optJSONArray("after") ?: return null
        if (after.length() == 0) return null
        val from = try { LocalDate.parse(root.text("afterFrom")) } catch (_: Exception) { null }
        val days = if (from == null) 0L else ChronoUnit.DAYS.between(from, today).coerceAtLeast(0)
        val index = (days % after.length()).toInt()
        return after.optJSONObject(index)?.let(::entry) ?: after.optJSONObject(0)?.let(::entry)
    }

    private fun entry(o: JSONObject): WidgetEntry? {
        val label = o.text("label") ?: return null
        val title = o.text("title") ?: return null
        val target = o.text("target") ?: "home"
        return WidgetEntry(
            state = o.text("state") ?: "stale",
            line = o.text("line"),
            tint = o.text("tint") ?: "rest",
            label = label,
            amber = o.text("amber") == "true",
            title = title,
            kind = o.text("kind"),
            stats = o.objects("stats").mapNotNull { s -> s.text("value")?.let { WidgetStat(it, s.text("caption")) } },
            effort = o.text("effort")?.toDoubleOrNull()?.toInt()?.takeIf { it in 1..5 },
            phrase = o.text("phrase"),
            cta = o.text("cta"),
            ctaTarget = o.text("ctaTarget") ?: target,
            upcoming = o.objects("upcoming").mapNotNull { u ->
                val day = u.text("day") ?: return@mapNotNull null
                val text = u.text("text") ?: return@mapNotNull null
                WidgetUpcoming(day, text, u.text("tint") ?: "rest")
            },
            footer = o.text("footer"),
            target = target,
        )
    }

    // Strings, numbers and booleans as text; JSON null, objects and blanks are absent.
    private fun JSONObject.text(key: String): String? = when (val v = opt(key)) {
        is String, is Number, is Boolean -> v.toString().takeIf { it.isNotBlank() }
        else -> null
    }

    private fun JSONObject.objects(key: String): List<JSONObject> {
        val a = optJSONArray(key) ?: return emptyList()
        return (0 until a.length()).mapNotNull { a.optJSONObject(it) }
    }
}
