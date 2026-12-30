package solutions.camboulive.run

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews
import java.time.LocalDate
import java.time.ZoneId

// Draws today's baked entry (docs/home-widget.md). Never throws; starts only the home screen.
// One provider per size, so the launcher's picker and the pin dialog offer each one.
open class HomeWidgetProvider : AppWidgetProvider() {

    override fun onReceive(context: Context, intent: Intent) {
        try {
            super.onReceive(context, intent)
            when (intent.action) {
                ACTION_PINNED -> showHome(context)
                ACTION_REFRESH, Intent.ACTION_TIME_CHANGED, Intent.ACTION_TIMEZONE_CHANGED,
                Intent.ACTION_MY_PACKAGE_REPLACED -> redrawAll(context)
            }
        } catch (_: Exception) { }
    }

    override fun onUpdate(context: Context, manager: AppWidgetManager, appWidgetIds: IntArray) {
        val mine = ids(context)
        val asked = appWidgetIds.filter { it in mine }
        if (asked.isEmpty()) return
        asked.forEach { redraw(context, manager, it) }
        arm(context)
    }

    override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, appWidgetId: Int, newOptions: Bundle?) {
        if (appWidgetId in ids(context)) redraw(context, manager, appWidgetId)
    }

    override fun onDisabled(context: Context) {
        try {
            if (ids(context).isEmpty()) context.getSystemService(AlarmManager::class.java)?.cancel(refreshIntent(context))
        } catch (_: Exception) { }
    }

    companion object {
        const val ACTION_REFRESH = "solutions.camboulive.run.WIDGET_REFRESH"
        const val ACTION_PINNED = "solutions.camboulive.run.WIDGET_PINNED"
        private const val LARGE_MIN_WIDTH_DP = 200
        // Two rows of a short-cell grid; HomeWidgetFit drops the rows that do not fit.
        private const val LARGE_MIN_HEIGHT_DP = 200
        private const val AFTER_MIDNIGHT_MS = 5_000L

        private val PROVIDERS = mapOf(
            "small" to HomeWidgetProvider::class.java,
            "medium" to HomeWidgetMediumProvider::class.java,
            "large" to HomeWidgetLargeProvider::class.java,
        )

        fun component(context: Context, size: String?): ComponentName =
            ComponentName(context, PROVIDERS[size] ?: HomeWidgetProvider::class.java)

        // The least a launcher gives each size, in dp, so the dialog never squeezes rows.
        private val NOMINAL = mapOf("small" to (130 to 100), "medium" to (276 to 100), "large" to (276 to 220))

        /** Today's real entry, drawn for the pin dialog instead of the static sample. */
        fun preview(context: Context, size: String?): RemoteViews? = try {
            val (w, h) = NOMINAL[size] ?: NOMINAL.getValue("small")
            val entry = try { HomeWidgetStore.pick(HomeWidgetStore.read(context), LocalDate.now()) } catch (_: Exception) { null }
            safeRender(context, 0, w, h, entry)
        } catch (_: Exception) { null }

        /** Sent by the launcher once the widget is placed. */
        fun pinned(context: Context): PendingIntent = PendingIntent.getBroadcast(
            context, 1, Intent(context, HomeWidgetProvider::class.java).setAction(ACTION_PINNED),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

        // The app is in front when the dialog is accepted, so this is not a background start.
        private fun showHome(context: Context) {
            try {
                context.startActivity(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            } catch (_: Exception) { }
        }

        fun ids(context: Context): IntArray {
            val manager = AppWidgetManager.getInstance(context) ?: return IntArray(0)
            return PROVIDERS.values.flatMap { manager.getAppWidgetIds(ComponentName(context, it)).asList() }.toIntArray()
        }

        fun redrawAll(context: Context) {
            try {
                val manager = AppWidgetManager.getInstance(context) ?: return
                val ids = ids(context)
                ids.forEach { redraw(context, manager, it) }
                if (ids.isNotEmpty()) arm(context)
            } catch (_: Exception) { }
        }

        private fun redraw(context: Context, manager: AppWidgetManager, id: Int) {
            try {
                manager.updateAppWidget(id, views(context, id, manager.getAppWidgetOptions(id), LocalDate.now()))
            } catch (_: Exception) { }
        }

        // Portrait is minWidth x maxHeight, landscape maxWidth x minHeight.
        fun views(context: Context, id: Int, options: Bundle?, today: LocalDate): RemoteViews {
            fun dp(key: String) = options?.getInt(key) ?: 0
            // No options yet: the placed provider's own default size.
            val (defW, defH) = defaults(context, id)
            val minW = dp(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH).takeIf { it > 0 } ?: defW
            val minH = dp(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT).takeIf { it > 0 } ?: defH
            val maxW = dp(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH).takeIf { it > 0 } ?: minW
            val maxH = dp(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT).takeIf { it > 0 } ?: minH
            val entry = try { HomeWidgetStore.pick(HomeWidgetStore.read(context), today) } catch (_: Exception) { null }
            val portrait = safeRender(context, id, minW, maxH, entry)
            val shown = entry ?: neutral(context)
            val sameLandscape = try {
                HomeWidgetFit.plan(context, sizeFor(maxW, minH), maxW, minH, shown) ==
                    HomeWidgetFit.plan(context, sizeFor(minW, maxH), minW, maxH, shown)
            } catch (_: Exception) { true }
            return if (sameLandscape) portrait else RemoteViews(safeRender(context, id, maxW, minH, entry), portrait)
        }

        private fun defaults(context: Context, id: Int): Pair<Int, Int> = try {
            when (AppWidgetManager.getInstance(context)?.getAppWidgetInfo(id)?.provider?.className) {
                HomeWidgetProvider::class.java.name -> 130 to 100
                HomeWidgetMediumProvider::class.java.name -> 250 to 100
                HomeWidgetLargeProvider::class.java.name -> 250 to LARGE_MIN_HEIGHT_DP
                else -> 0 to 0
            }
        } catch (_: Exception) { 0 to 0 }

        fun sizeFor(widthDp: Int, heightDp: Int): WidgetSize = when {
            // No options yet: the small default.
            widthDp < LARGE_MIN_WIDTH_DP -> WidgetSize.SMALL
            heightDp >= LARGE_MIN_HEIGHT_DP -> WidgetSize.LARGE
            else -> WidgetSize.MEDIUM
        }

        private fun safeRender(context: Context, id: Int, widthDp: Int, heightDp: Int, entry: WidgetEntry?): RemoteViews {
            val size = sizeFor(widthDp, heightDp)
            return try {
                val e = entry ?: neutral(context)
                render(context, id, e, HomeWidgetFit.plan(context, size, widthDp, heightDp, e))
            } catch (_: Exception) {
                val e = neutral(context)
                render(context, id, e, HomeWidgetFit.plan(context, size, widthDp, heightDp, e))
            }
        }

        private fun neutral(context: Context) = WidgetEntry(
            state = "stale", line = null, tint = "rest", label = context.getString(R.string.app_name), amber = false,
            title = context.getString(R.string.widget_open_app), kind = null, stats = emptyList(), effort = null,
            phrase = null, cta = null, ctaTarget = "home", upcoming = emptyList(), footer = null, target = "home",
        )

        private fun colors(tint: String): Pair<Int, Int> = when (tint) {
            "easy" -> 0xff073b2e to 0xff6ee7b7
            "long" -> 0xff0b2b47 to 0xff7dd3fc
            "tempo" -> 0xff3a2c05 to 0xfffde047
            "intervals" -> 0xff4a1d0b to 0xfffdba74
            "race" -> 0xff4c0f14 to 0xfffca5a5
            "walk" -> 0xff073a44 to 0xff67e8f9
            "other" -> 0xff2a1a52 to 0xffc4b5fd
            "plum" -> 0xff45123a to 0xfff9a8d4
            else -> 0xff1e293b to 0xffcbd5e1
        }.let { it.first.toInt() to it.second.toInt() }

        private const val AMBER = 0xfffbbf24.toInt()
        private const val DOT_DIM_ALPHA = 0x40

        private fun render(context: Context, id: Int, e: WidgetEntry, plan: WidgetPlan): RemoteViews {
            val size = plan.size
            val rows = plan.rows
            val layout = when (size) {
                WidgetSize.SMALL -> R.layout.widget_small
                WidgetSize.MEDIUM -> R.layout.widget_medium
                WidgetSize.LARGE -> R.layout.widget_large
            }
            val v = RemoteViews(context.packageName, layout)
            val (ground, accent) = colors(e.tint)
            val density = context.resources.displayMetrics.density
            val side = (plan.sidePaddingDp * density).toInt()
            val vertical = ((if (size == WidgetSize.LARGE) 18 else 14) * density).toInt()
            v.setViewPadding(R.id.widget_content, side, vertical, side, vertical)
            v.setInt(R.id.widget_ground, "setColorFilter", ground)
            v.setTextViewText(R.id.widget_label, e.label)
            v.setTextViewTextSize(R.id.widget_label, TypedValue.COMPLEX_UNIT_PX, plan.labelPx)
            v.setTextColor(R.id.widget_label, if (e.amber) AMBER else accent)
            v.setTextViewText(R.id.widget_title, e.title)
            v.setTextViewTextSize(R.id.widget_title, TypedValue.COMPLEX_UNIT_PX, plan.titlePx)
            v.text(R.id.widget_kind, e.kind.takeIf { WidgetRow.KIND in rows })

            v.visible(R.id.widget_stats, WidgetRow.STATS in rows)
            v.stat(R.id.widget_stat1, R.id.widget_stat1_value, R.id.widget_stat1_caption, plan.stats.getOrNull(0))
            if (size != WidgetSize.SMALL) v.stat(R.id.widget_stat2, R.id.widget_stat2_value, R.id.widget_stat2_caption, plan.stats.getOrNull(1))

            v.visible(R.id.widget_effort, WidgetRow.EFFORT in rows)
            e.effort?.let { effort ->
                v.setContentDescription(R.id.widget_effort, "$effort/5")
                DOTS.forEachIndexed { i, dot ->
                    v.setInt(dot, "setColorFilter", if (i < effort) accent else Color.WHITE)
                    v.setInt(dot, "setImageAlpha", if (i < effort) 255 else DOT_DIM_ALPHA)
                }
            }

            v.setOnClickPendingIntent(android.R.id.background, tap(context, id * 2, e, e.target))
            if (size == WidgetSize.SMALL) return v

            v.text(R.id.widget_phrase, e.phrase.takeIf { WidgetRow.PHRASE in rows })
            v.text(R.id.widget_cta, e.cta.takeIf { WidgetRow.CTA in rows })
            if (e.cta != null) v.setTextViewTextSize(R.id.widget_cta, TypedValue.COMPLEX_UNIT_PX, plan.ctaPx)
            // Its top margin would cost the title space with nothing in it.
            if (size == WidgetSize.MEDIUM) {
                v.visible(R.id.widget_actions, WidgetRow.CTA in rows || WidgetRow.PHRASE in rows)
                v.text(R.id.widget_cta_side, e.cta.takeIf { WidgetRow.CTA_SIDE in rows })
                val rtl = context.resources.configuration.layoutDirection == View.LAYOUT_DIRECTION_RTL
                for (top in intArrayOf(R.id.widget_label, R.id.widget_title, R.id.widget_kind)) {
                    v.setViewPadding(top, if (rtl) plan.endExtraPx else 0, 0, if (rtl) 0 else plan.endExtraPx, 0)
                }
            }
            if (e.cta != null) {
                val start = tap(context, id * 2 + 1, e, e.ctaTarget)
                v.setOnClickPendingIntent(R.id.widget_cta, start)
                if (size == WidgetSize.MEDIUM) v.setOnClickPendingIntent(R.id.widget_cta_side, start)
            }
            if (size != WidgetSize.LARGE) return v

            ROWS.forEachIndexed { i, row ->
                val next = e.upcoming.getOrNull(i).takeIf { (if (i == 0) WidgetRow.NEXT1 else WidgetRow.NEXT2) in rows }
                v.visible(row[0], next != null)
                if (next != null) {
                    v.setInt(row[1], "setColorFilter", colors(next.tint).second)
                    v.setTextViewText(row[2], next.day)
                    v.setTextViewText(row[3], next.text)
                }
            }
            v.text(R.id.widget_footer, e.footer.takeIf { WidgetRow.FOOTER in rows })
            return v
        }

        private val DOTS = intArrayOf(R.id.widget_dot1, R.id.widget_dot2, R.id.widget_dot3, R.id.widget_dot4, R.id.widget_dot5)

        private val ROWS by lazy {
            listOf(
                intArrayOf(R.id.widget_next1, R.id.widget_next1_dot, R.id.widget_next1_day, R.id.widget_next1_text),
                intArrayOf(R.id.widget_next2, R.id.widget_next2_dot, R.id.widget_next2_day, R.id.widget_next2_text),
            )
        }

        private fun RemoteViews.visible(view: Int, show: Boolean) = setViewVisibility(view, if (show) View.VISIBLE else View.GONE)

        private fun RemoteViews.text(view: Int, value: String?) {
            visible(view, value != null)
            setTextViewText(view, value ?: "")
        }

        private fun RemoteViews.stat(box: Int, value: Int, caption: Int, stat: WidgetStat?) {
            visible(box, stat != null)
            if (stat != null) {
                setTextViewText(value, stat.value)
                text(caption, stat.caption)
            }
        }

        // No data URI: that would reach Capacitor's appUrlOpen.
        private fun tap(context: Context, requestCode: Int, e: WidgetEntry, target: String): PendingIntent {
            val intent = Intent(context, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .putExtra(HomeWidgetTap.STATE, e.state)
                .putExtra(HomeWidgetTap.TARGET, target)
            e.line?.let { intent.putExtra(HomeWidgetTap.LINE, it) }
            return PendingIntent.getActivity(context, requestCode, intent,
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        }

        private fun refreshIntent(context: Context): PendingIntent = PendingIntent.getBroadcast(
            context, 0, Intent(context, HomeWidgetProvider::class.java).setAction(ACTION_REFRESH),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

        // Inexact and non-waking: needs no permission, and redraws when the device is next awake.
        fun arm(context: Context) {
            try {
                val midnight = LocalDate.now().plusDays(1).atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli()
                context.getSystemService(AlarmManager::class.java)
                    ?.set(AlarmManager.RTC, midnight + AFTER_MIDNIGHT_MS, refreshIntent(context))
            } catch (_: Exception) { }
        }
    }
}

class HomeWidgetMediumProvider : HomeWidgetProvider()

class HomeWidgetLargeProvider : HomeWidgetProvider()
