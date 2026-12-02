package com.sevencnup.devwisp

import android.graphics.Color
import android.graphics.Typeface
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.style.BackgroundColorSpan
import android.text.style.ForegroundColorSpan
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView

/** Per-turn edited-file summary and inline rows, shared by every engine. */
internal class FileChangesCard(
    private val ui: NativeChatUi,
    private val viewport: () -> ScrollView,
    private val expandedFileChangeIds: MutableSet<String>,
    private val showDiffPreview: (FileChangeEntry) -> Unit,
    private val insertWorkspacePathIntoComposer: (String) -> Unit,
) : NativeChatUi by ui {
    private val messageScroll get() = viewport()
    fun inlineFileChangeView(entry: FileChangeEntry, compact: Boolean = false): LinearLayout {
        val line = LinearLayout(ui.context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(if (compact) 3 else 10), dp(if (compact) 4 else 5), dp(if (compact) 3 else 9), dp(if (compact) 4 else 5))
            setOnClickListener { showDiffPreview(entry) }
            contentDescription = tr("查看更改 ${entry.path}")
        }
        line.addView(ImageView(ui.context).apply {
            setImageResource(fileDisplayIconResource(entry.path))
            if (retroTheme) imageTintList = null
        }, LinearLayout.LayoutParams(dp(16), dp(16)).apply { rightMargin = dp(7) })
        line.addView(label("${if (compact) "" else "已更改 "}${entry.path.substringAfterLast('/')}", 11, ACCENT, true).apply {
            maxLines = 1
            ellipsize = android.text.TextUtils.TruncateAt.MIDDLE
        }, LinearLayout.LayoutParams(0, WRAP, 1f))
        if (entry.additions > 0) line.addView(label("+${entry.additions}", 10, if (retroTheme) ANDROID1_ADDED_COLOR else if (lightTheme) Color.rgb(22, 130, 63) else Color.rgb(91, 201, 123), true))
        if (entry.deletions > 0) line.addView(label("-${entry.deletions}", 10, if (retroTheme) ANDROID1_DELETED_COLOR else if (lightTheme) Color.rgb(190, 48, 57) else Color.rgb(239, 102, 113), true).apply { setPadding(dp(7), 0, 0, 0) })
        if (!entry.lineStatsKnown && entry.additions == 0 && entry.deletions == 0)
            line.addView(label("行数待统计", 10, MUTED))
        return line
    }

    fun create(turnId: String, entries: List<FileChangeEntry>): LinearLayout? {
        if (entries.isEmpty()) return null
        val summaryId = "files:$turnId"
        val additions = entries.sumOf { it.additions.toLong() }
        val deletions = entries.sumOf { it.deletions.toLong() }
        val cardBorder = if (lightTheme) Color.rgb(227, 227, 230) else Color.rgb(70, 70, 74)
        val divider = if (lightTheme) Color.rgb(237, 237, 238) else Color.rgb(69, 69, 73)
        val controlSurface = if (lightTheme) Color.rgb(250, 250, 251) else Color.rgb(56, 56, 59)
        val controlBorder = if (lightTheme) Color.rgb(226, 226, 229) else Color.rgb(75, 75, 80)
        val copyColor = if (lightTheme) Color.rgb(88, 88, 94) else Color.rgb(199, 199, 203)
        val addedColor = if (retroTheme) ANDROID1_ADDED_COLOR else if (lightTheme) Color.rgb(51, 139, 67) else Color.rgb(121, 201, 141)
        val deletedColor = if (retroTheme) ANDROID1_DELETED_COLOR else if (lightTheme) Color.rgb(211, 79, 73) else Color.rgb(239, 119, 111)
        val card = LinearLayout(ui.context).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(1), dp(1), dp(1), dp(1))
            background = rounded(PANEL, dp(11), cardBorder, dp(1))
            clipToOutline = true
            if (retroTheme) elevation = dp(2).toFloat()
        }
        val heading = LinearLayout(ui.context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            minimumHeight = dp(61)
            setPadding(dp(12), dp(10), dp(12), dp(10))
        }
        val iconFrame = FrameLayout(ui.context).apply {
            background = rounded(if (retroTheme) LOLLIPOP_PRIMARY_LIGHT else if (lightTheme) Color.rgb(247, 247, 248) else Color.rgb(39, 39, 41), dp(10), cardBorder, dp(1))
        }
        iconFrame.addView(ImageView(ui.context).apply {
            setPixelAwareImageResource(iconResource("file"))
            imageTintList = retroIconTint(if (lightTheme) Color.rgb(105, 105, 111) else Color.rgb(189, 189, 193))
        }, FrameLayout.LayoutParams(dp(18), dp(18), Gravity.CENTER))
        heading.addView(iconFrame, LinearLayout.LayoutParams(dp(38), dp(38)).apply { rightMargin = dp(10) })
        val summary = LinearLayout(ui.context).apply { orientation = LinearLayout.VERTICAL }
        summary.addView(label("本次已编辑 ${entries.size} 个文件", 13, TEXT, true).apply {
            maxLines = 1
            ellipsize = android.text.TextUtils.TruncateAt.END
        }, widthWrap())
        if (additions > 0 || deletions > 0) {
            val stats = LinearLayout(ui.context).apply { orientation = LinearLayout.HORIZONTAL }
            if (additions > 0) stats.addView(label("+$additions", 11, addedColor))
            if (deletions > 0) stats.addView(label("-$deletions", 11, deletedColor).apply { setPadding(dp(7), 0, 0, 0) })
            summary.addView(stats, widthWrap())
        }
        if (entries.any { !it.lineStatsKnown }) summary.addView(label("行数待统计", 10, MUTED), widthWrap())
        heading.addView(summary, LinearLayout.LayoutParams(0, WRAP, 1f))
        val details = LinearLayout(ui.context).apply { orientation = LinearLayout.VERTICAL }
        val detailsScroll = object : ScrollView(ui.context) {
            var limitHeight = false

            override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
                val viewportHeight = messageScroll.measuredHeight - messageScroll.paddingTop - messageScroll.paddingBottom
                val footerHeight = if (entries.size > 1) 37 else 0
                val cardChromeHeight = dp(61 + footerHeight + 9)
                val maxHeight = (viewportHeight - cardChromeHeight).coerceAtLeast(0)
                val measuredHeight = if (limitHeight) View.MeasureSpec.makeMeasureSpec(maxHeight, View.MeasureSpec.AT_MOST) else heightMeasureSpec
                super.onMeasure(widthMeasureSpec, measuredHeight)
            }
        }.apply {
            isVerticalScrollBarEnabled = false
            overScrollMode = View.OVER_SCROLL_NEVER
            isNestedScrollingEnabled = true
            addView(details, FrameLayout.LayoutParams(MATCH, WRAP))
            var previousY = 0f
            setOnTouchListener { view, event ->
                when (event.actionMasked) {
                    MotionEvent.ACTION_DOWN -> {
                        previousY = event.y
                        view.parent?.requestDisallowInterceptTouchEvent(true)
                    }
                    MotionEvent.ACTION_MOVE -> {
                        val direction = if (event.y < previousY) 1 else -1
                        view.parent?.requestDisallowInterceptTouchEvent(view.canScrollVertically(direction))
                        previousY = event.y
                    }
                    MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> view.parent?.requestDisallowInterceptTouchEvent(false)
                }
                false
            }
        }
        val footer = LinearLayout(ui.context).apply { orientation = LinearLayout.VERTICAL }
        val review = label("审核", 11, copyColor).apply {
            gravity = Gravity.CENTER
            setPadding(dp(10), 0, dp(10), 0)
            background = rounded(controlSurface, dp(8), controlBorder, dp(1))
        }
        heading.addView(review, LinearLayout.LayoutParams(WRAP, dp(32)).apply { leftMargin = dp(8) })
        card.addView(heading, LinearLayout.LayoutParams(MATCH, WRAP))
        card.addView(detailsScroll, LinearLayout.LayoutParams(MATCH, WRAP))
        card.addView(footer, LinearLayout.LayoutParams(MATCH, WRAP))
        var reviewing = false
        lateinit var refreshRows: () -> Unit
        fun keepExpandedCardVisible() {
            messageScroll.post {
                if (!card.isAttachedToWindow || !messageScroll.isAttachedToWindow) return@post
                val cardLocation = IntArray(2)
                val scrollLocation = IntArray(2)
                card.getLocationOnScreen(cardLocation)
                messageScroll.getLocationOnScreen(scrollLocation)
                val visibleTop = scrollLocation[1] + messageScroll.paddingTop
                val visibleBottom = scrollLocation[1] + messageScroll.height - messageScroll.paddingBottom
                val cardTop = cardLocation[1]
                val cardBottom = cardTop + card.height
                val scrollDelta = when {
                    cardTop < visibleTop -> cardTop - visibleTop
                    cardBottom > visibleBottom -> cardBottom - visibleBottom
                    else -> 0
                }
                if (scrollDelta != 0) messageScroll.smoothScrollBy(0, scrollDelta)
            }
        }
        refreshRows = {
            details.removeAllViews()
            footer.removeAllViews()
            val expanded = summaryId in expandedFileChangeIds
            detailsScroll.limitHeight = expanded || reviewing
            detailsScroll.requestLayout()
            val visible = if (expanded || reviewing) entries else entries.take(1)
            visible.forEach { entry ->
                details.addView(View(ui.context).apply { setBackgroundColor(divider) }, LinearLayout.LayoutParams(MATCH, dp(1)))
                val row = LinearLayout(ui.context).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER_VERTICAL
                    minimumHeight = dp(44)
                    setPadding(dp(12), dp(4), dp(12), dp(4))
                    setBackgroundColor(if (lightTheme) Color.WHITE else Color.rgb(57, 57, 60))
                }
                row.addView(label(entry.path, 11, copyColor, translateUi = false).apply {
                    maxLines = 1
                    ellipsize = android.text.TextUtils.TruncateAt.MIDDLE
                    setOnClickListener { showDiffPreview(entry) }
                }, LinearLayout.LayoutParams(0, WRAP, 1f))
                if (entry.additions > 0) row.addView(label("+${entry.additions}", 10, addedColor).apply { setPadding(dp(5), 0, 0, 0) })
                if (entry.deletions > 0) row.addView(label("-${entry.deletions}", 10, deletedColor).apply { setPadding(dp(5), 0, 0, 0) })
                if (!entry.lineStatsKnown && entry.additions == 0 && entry.deletions == 0)
                    row.addView(label("行数待统计", 10, MUTED))
                val insert = LinearLayout(ui.context).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER
                    setPadding(dp(7), 0, dp(7), 0)
                    background = rounded(controlSurface, dp(7), controlBorder, dp(1))
                    setOnClickListener { insertWorkspacePathIntoComposer(entry.path) }
                    contentDescription = tr("插入 ${entry.path} 到对话")
                }
                insert.addView(ImageView(ui.context).apply {
                    setPixelAwareImageResource(if (retroTheme) iconResource("add") else R.drawable.ic_insert_conversation)
                    imageTintList = retroIconTint(copyColor)
                }, LinearLayout.LayoutParams(dp(13), dp(13)).apply { rightMargin = dp(3) })
                insert.addView(label("插入对话", 10, copyColor), LinearLayout.LayoutParams(WRAP, WRAP))
                row.addView(insert, LinearLayout.LayoutParams(WRAP, dp(28)).apply { leftMargin = dp(8) })
                details.addView(row, LinearLayout.LayoutParams(MATCH, WRAP))
                if (reviewing) details.addView(label("", 10, MUTED, translateUi = false, pixelize = false).apply {
                    text = highlightedReviewDiff(entry.diff.ifBlank { tr("文件已更新，点击文件名查看文件") })
                    typeface = Typeface.MONOSPACE
                    maxLines = 10
                    setPadding(dp(12), dp(7), dp(12), dp(7))
                    setBackgroundColor(if (lightTheme) Color.rgb(250, 250, 250) else Color.rgb(37, 37, 39))
                    setOnClickListener { showDiffPreview(entry) }
                }, LinearLayout.LayoutParams(MATCH, WRAP))
            }
            if (entries.size > 1) {
                footer.addView(View(ui.context).apply { setBackgroundColor(divider) }, LinearLayout.LayoutParams(MATCH, dp(1)))
                val more = LinearLayout(ui.context).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER_VERTICAL
                    minimumHeight = dp(36)
                    setPadding(dp(12), 0, dp(12), 0)
                    setOnClickListener {
                        val expanding = !expanded && !reviewing
                        if (expanding) expandedFileChangeIds.add(summaryId) else expandedFileChangeIds.remove(summaryId)
                        reviewing = false
                        review.text = tr("审核")
                        refreshRows()
                        detailsScroll.scrollTo(0, 0)
                        if (expanding) keepExpandedCardVisible()
                    }
                }
                more.addView(label(if (expanded || reviewing) "收起文件" else "查看另外 ${entries.size - 1} 个文件", 11, copyColor), LinearLayout.LayoutParams(WRAP, WRAP))
                more.addView(ImageView(ui.context).apply {
                    setPixelAwareImageResource(iconResource(if (expanded || reviewing) "chevron_up" else "chevron_down"))
                    imageTintList = retroIconTint(copyColor)
                }, LinearLayout.LayoutParams(dp(14), dp(14)).apply { leftMargin = dp(5) })
                footer.addView(more, LinearLayout.LayoutParams(MATCH, WRAP))
            }
        }
        review.setOnClickListener {
            reviewing = !reviewing
            review.text = tr(if (reviewing) "收起审核" else "审核")
            refreshRows()
            detailsScroll.scrollTo(0, 0)
            if (reviewing) keepExpandedCardVisible()
        }
        refreshRows()
        return card
    }

    private fun highlightedReviewDiff(diff: String): SpannableStringBuilder {
        val result = SpannableStringBuilder()
        diff.lineSequence().forEachIndexed { index, line ->
            if (index > 0) result.append('\n')
            val start = result.length
            result.append(line)
            val kind = when {
                line.startsWith("+") && !line.startsWith("+++") -> "added"
                line.startsWith("-") && !line.startsWith("---") -> "deleted"
                line.startsWith("@@") -> "hunk"
                else -> "context"
            }
            val colors = when (kind) {
                "added" -> Pair(if (retroTheme) ANDROID1_ADDED_COLOR else if (lightTheme) Color.rgb(12, 119, 53) else Color.rgb(92, 218, 128), if (lightTheme) Color.rgb(223, 246, 228) else Color.rgb(24, 58, 36))
                "deleted" -> Pair(if (retroTheme) ANDROID1_DELETED_COLOR else if (lightTheme) Color.rgb(184, 35, 47) else Color.rgb(255, 104, 116), if (lightTheme) Color.rgb(252, 226, 229) else Color.rgb(67, 31, 38))
                "hunk" -> Pair(ACCENT, if (lightTheme) Color.rgb(231, 236, 250) else Color.rgb(36, 43, 63))
                else -> null
            }
            if (colors != null && result.length > start) {
                result.setSpan(ForegroundColorSpan(colors.first), start, result.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                result.setSpan(BackgroundColorSpan(colors.second), start, result.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            }
        }
        return result
    }
}
