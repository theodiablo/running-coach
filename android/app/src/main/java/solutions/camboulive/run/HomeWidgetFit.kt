package solutions.camboulive.run

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Typeface
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import android.util.TypedValue
import kotlin.math.ceil

enum class WidgetSize { SMALL, MEDIUM, LARGE }

enum class WidgetRow { KIND, CTA, CTA_SIDE, STATS, EFFORT, PHRASE, NEXT1, NEXT2, FOOTER }

// What one pair of bounds draws. Text sizes are px, measured at the current font scale.
data class WidgetPlan(
    val size: WidgetSize,
    val sidePaddingDp: Int,
    val rows: Set<WidgetRow>,
    val stats: List<WidgetStat>,
    val labelPx: Float,
    val titlePx: Float,
    val ctaPx: Float,
    // Room kept at the end of the label, title and kind for a button beside them.
    val endExtraPx: Int = 0,
    val titleFits: Boolean = true,
)

// Measures every row's text and keeps what fits under the title, by priority (docs/home-widget.md).
object HomeWidgetFit {
    // An unknown bound: no launcher has sent options yet, so assume a tight small one.
    private const val UNKNOWN_DP = 150
    private const val NARROW_DP = 130
    // Below this the title and label stop shrinking, whatever the font scale.
    private const val MIN_TEXT_DP = 11f
    private const val DOTS_DP = 60
    private const val SLACK_DP = 4
    // The least text width worth keeping beside a button.
    private const val BESIDE_MIN_DP = 110
    private const val CTA_GAP_DP = 10
    // widget_medium.xml: the side button's top margin, and the least space left under it.
    private const val CTA_TOP_DP = 18
    private const val CTA_BOTTOM_DP = 10

    // A medium too short for the button's own row puts it beside the text instead.
    fun plan(context: Context, size: WidgetSize, widthDp: Int, heightDp: Int, e: WidgetEntry): WidgetPlan {
        val m = Measure(context)
        val full = plan(m, size, widthDp, heightDp, e, 0f)
        val cta = e.cta
        if (size != WidgetSize.MEDIUM || cta == null || WidgetRow.CTA in full.rows) return full
        val extra = m.width(cta, m.sp(13), true) + m.dp(28 + CTA_GAP_DP)
        val beside = m.dp((if (widthDp > 0) widthDp else UNKNOWN_DP) - 2 * full.sidePaddingDp - SLACK_DP) - extra
        val button = m.height(cta, m.sp(13), extra, true) + m.dp(16)
        val height = m.dp(if (heightDp > 0) heightDp else UNKNOWN_DP)
        if (beside < m.dp(BESIDE_MIN_DP) || m.dp(CTA_TOP_DP) + button + m.dp(CTA_BOTTOM_DP) > height) return full
        val narrow = plan(m, size, widthDp, heightDp, e, extra)
        // The button never costs a row or a readable title.
        if (!narrow.titleFits || !narrow.rows.containsAll(full.rows)) return full
        return narrow.copy(rows = narrow.rows + WidgetRow.CTA_SIDE, ctaPx = m.sp(13), endExtraPx = extra.toInt())
    }

    private fun plan(m: Measure, size: WidgetSize, widthDp: Int, heightDp: Int, e: WidgetEntry, endExtra: Float): WidgetPlan {
        val large = size == WidgetSize.LARGE
        val small = size == WidgetSize.SMALL
        val width = if (widthDp > 0) widthDp else UNKNOWN_DP
        val height = if (heightDp > 0) heightDp else UNKNOWN_DP
        val vertical = if (large) 18 else 14
        val side = if (small && width < NARROW_DP) 10 else vertical
        // Slack: the launcher's TextView can measure a few px wider than a bare Paint.
        val inner = m.dp(width - 2 * side - SLACK_DP)
        val top = inner - endExtra

        val labelPx = m.fitSize(e.label, 13, top, 1, Float.MAX_VALUE, bold = true)
        val titleSp = if (large) 44 else 34
        val titleLines = if (size == WidgetSize.MEDIUM) 2 else 3
        val space = m.dp(height - 2 * vertical) - m.height(e.label, labelPx, top, true) - m.dp(4) - m.dp(1)
        // The title's share is taken first: a big number's line, or the whole phrase at a readable size.
        val phrasePx = m.fitSize(e.title, if (large) 18 else 16, top, titleLines, space, bold = true)
        val reserve = maxOf(
            m.height("0", m.sp(if (large) 38 else 29), top, true),
            m.height(e.title, phrasePx, top, true),
        )

        var left = space - reserve
        val rows = mutableSetOf<WidgetRow>()
        fun add(row: WidgetRow, cost: Float?) {
            if (cost != null && cost <= left) { rows += row; left -= cost }
        }
        // A wrapping text is shown whole or not at all.
        fun whole(text: String?, sp: Int, widthPx: Float, maxLines: Int, bold: Boolean = false): Float? {
            if (text == null) return null
            val px = m.sp(sp)
            return if (m.fits(text, px, widthPx, maxLines, bold)) m.height(text, px, widthPx, bold) else null
        }

        add(WidgetRow.KIND, whole(e.kind, 14, top, 2))

        val ctaWidth = inner - m.dp(28)
        val ctaPx = e.cta?.let { m.fitSize(it, 13, ctaWidth, 1, Float.MAX_VALUE, bold = true) } ?: 0f
        val ctaHeight = e.cta?.let { m.height(it, ctaPx, ctaWidth, true) + m.dp(16) } ?: 0f
        if (!small && e.cta != null && endExtra == 0f) add(WidgetRow.CTA, ctaHeight + m.dp(if (large) 12 else 8))

        val valueSp = if (small) 14 else 15
        val dotsBeside = size == WidgetSize.MEDIUM && e.effort != null
        val statWidth = inner - if (dotsBeside) m.dp(DOTS_DP) else 0f
        // A caption that does not fit beside its value goes under it rather than being cut.
        var stats = e.stats.take(if (small) 1 else 2).map {
            val caption = it.caption
            if (caption == null || m.width(it.value, m.sp(valueSp), true) + m.dp(4 + SLACK_DP) + m.width(caption, m.sp(12), false) <= statWidth) it
            else WidgetStat("${it.value}\n$caption", null)
        }
        if (stats.isNotEmpty()) {
            val heights = stats.map { whole(it.value, valueSp, statWidth, 3, true) }
            if (heights.all { it != null }) add(WidgetRow.STATS, m.dp(6) + heights.sumOf { it!!.toDouble() }.toFloat())
            // No room for every line: the first one, or just its value, still says how to run it.
            for (one in listOf(stats[0], WidgetStat(e.stats[0].value, null))) {
                if (WidgetRow.STATS in rows) break
                whole(one.value, valueSp, statWidth, 3, true)?.let { stats = listOf(one); add(WidgetRow.STATS, m.dp(6) + it) }
            }
        }
        // Medium draws the dots beside the stats.
        if (e.effort != null) add(WidgetRow.EFFORT, if (dotsBeside && WidgetRow.STATS in rows) 0f else m.dp(14))

        if (!small && e.phrase != null) {
            if (large) add(WidgetRow.PHRASE, whole(e.phrase, 13, inner, 2)?.plus(m.dp(10)))
            else if (WidgetRow.CTA in rows) {
                val beside = inner - (m.width(e.cta!!, ctaPx, true) + m.dp(28)) - m.dp(10)
                if (beside >= m.dp(60)) add(WidgetRow.PHRASE, whole(e.phrase, 13, beside, 2)?.let { maxOf(0f, it - ctaHeight) })
            } else add(WidgetRow.PHRASE, whole(e.phrase, 13, inner, 2)?.plus(m.dp(8)))
        }

        if (large) {
            val line = maxOf(m.height("0", m.sp(13), inner, false), m.dp(8))
            if (e.upcoming.isNotEmpty()) add(WidgetRow.NEXT1, line + m.dp(14))
            if (e.upcoming.size > 1 && WidgetRow.NEXT1 in rows) add(WidgetRow.NEXT2, line + m.dp(8))
            if (e.footer != null) add(WidgetRow.FOOTER, m.height("0", m.sp(12), inner, false) + m.dp(10))
        }

        val titlePx = m.fitSize(e.title, titleSp, top, titleLines, reserve + left, bold = true)
        val titleFits = m.fits(e.title, titlePx, top, titleLines, true) && m.height(e.title, titlePx, top, true) <= reserve + left
        return WidgetPlan(size, side, rows, stats, labelPx, titlePx, ctaPx, titleFits = titleFits)
    }

    private class Measure(context: Context) {
        private val metrics = context.resources.displayMetrics
        private val paint = TextPaint(TextPaint.ANTI_ALIAS_FLAG)

        fun dp(value: Int): Float = value * metrics.density
        // Honours Android 14's non-linear font scaling.
        fun sp(value: Int): Float = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, value.toFloat(), metrics)

        private fun paint(px: Float, bold: Boolean) = paint.also {
            it.textSize = px
            it.typeface = if (bold) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
        }

        fun width(text: String, px: Float, bold: Boolean): Float = ceil(paint(px, bold).measureText(text))

        // Layout's constant is the same value as LineBreaker's, which is API 29.
        @SuppressLint("WrongConstant")
        private fun layout(text: String, px: Float, widthPx: Float, bold: Boolean): StaticLayout =
            StaticLayout.Builder.obtain(text, 0, text.length, paint(px, bold), widthPx.toInt().coerceAtLeast(1))
                .setIncludePad(false)
                .setBreakStrategy(Layout.BREAK_STRATEGY_HIGH_QUALITY)
                .build()

        fun height(text: String, px: Float, widthPx: Float, bold: Boolean): Float =
            layout(text, px, widthPx, bold).height.toFloat()

        // Within `maxLines`, and no word cut in two.
        fun fits(text: String, px: Float, widthPx: Float, maxLines: Int, bold: Boolean): Boolean =
            text.split(' ', '\n').all { width(it, px, bold) <= widthPx.toInt() } &&
                layout(text, px, widthPx, bold).lineCount <= maxLines

        // The largest size up to `maxSp` that fits, in 1dp steps.
        fun fitSize(text: String, maxSp: Int, widthPx: Float, maxLines: Int, maxHeightPx: Float, bold: Boolean): Float {
            var px = sp(maxSp)
            val min = dp(1) * MIN_TEXT_DP
            while (px > min && !(fits(text, px, widthPx, maxLines, bold) && height(text, px, widthPx, bold) <= maxHeightPx)) px -= dp(1)
            return maxOf(px, min)
        }
    }
}
