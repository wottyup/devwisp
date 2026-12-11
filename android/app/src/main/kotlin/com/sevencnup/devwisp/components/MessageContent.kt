package com.sevencnup.devwisp

import android.graphics.Typeface
import android.text.Layout
import android.text.StaticLayout
import android.text.SpannableString
import android.text.Spanned
import android.text.TextDirectionHeuristics
import android.view.Gravity
import android.view.MotionEvent
import android.view.VelocityTracker
import android.view.View
import android.view.ViewConfiguration
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.TextView
import io.noties.markwon.Markwon
import kotlin.math.abs
import kotlin.math.ceil

/** Native text, tables and code used by replies, translations and activity text. */
internal class MessageContent(
    private val ui: NativeChatUi,
    private val assistantMarkdown: Markwon,
    private val bindLinks: (TextView) -> Unit,
    private val copyActionButton: (String, String, String) -> View,
) : NativeChatUi by ui {
    private val labeledSshAddress = Regex(
        """((?:SSH[\s\p{Zs}]*(?:地址|address))[\s\p{Zs}]*[：:][\s\p{Zs}]*)(`{1,2})?(ssh://[^\s\p{Zs}<>()`]+)(`{1,2})?""",
        RegexOption.IGNORE_CASE,
    )

    fun addAssistantMarkdown(container: LinearLayout, text: String, maximumWidth: Int, claudeFormatting: Boolean) {
        MessageMarkdown.splitAssistantMarkdown(text).forEach { part ->
            if (part.code != null) {
                container.addView(
                    if (part.fenceClosed && part.language.equals("mermaid", ignoreCase = true))
                        MermaidDiagram(ui, part.code, copyActionButton)
                    else assistantCodeBlockView(part.language, part.code, maximumWidth),
                    LinearLayout.LayoutParams(maximumWidth, WRAP).apply { topMargin = dp(4); bottomMargin = dp(4) },
                )
                return@forEach
            }
            val markdown = MessageMarkdown.normalizedMarkdown(part.markdown.orEmpty(), claudeFormatting)
            if (markdown.isBlank()) return@forEach
            addSelectableMarkdown(container, placeLabeledSshAddressOnOwnLine(markdown), maximumWidth)
        }
    }

    private fun placeLabeledSshAddressOnOwnLine(markdown: String): String =
        labeledSshAddress.replace(markdown) { match ->
            "${match.groupValues[1].trimEnd()}  \n${match.groupValues[2]}${match.groupValues[3]}${match.groupValues[4]}"
        }

    fun selectableMarkdownText(maximumWidth: Int): TextView =
        label("", 14, TEXT, translateUi = false).apply {
            setTextIsSelectable(true)
            setLineSpacing(dp(3).toFloat(), 1.3f)
            typeface = themedTypeface()
            setHorizontallyScrolling(false)
            breakStrategy = Layout.BREAK_STRATEGY_SIMPLE
            hyphenationFrequency = Layout.HYPHENATION_FREQUENCY_NONE
            maxWidth = maximumWidth
        }

    private fun addSelectableMarkdown(container: LinearLayout, markdown: String, maximumWidth: Int) {
        val document = assistantMarkdown.parse(markdown)
        MessageFileReferences.linkify(document)
        var pending = org.commonmark.node.Document()
        fun flush() {
            if (pending.firstChild == null) return
            val content = selectableMarkdownText(maximumWidth)
            assistantMarkdown.setParsedMarkdown(content, assistantMarkdown.render(pending))
            bindLinks(content)
            val contentWidth = naturalContentWidth(content, maximumWidth)
            container.addView(content, LinearLayout.LayoutParams(contentWidth, WRAP))
            pending = org.commonmark.node.Document()
        }
        var node = document.firstChild
        while (node != null) {
            val next = node.next
            if (node is org.commonmark.ext.gfm.tables.TableBlock) {
                flush()
                container.addView(selectableTable(node, maximumWidth),
                    LinearLayout.LayoutParams(maximumWidth, WRAP).apply {
                        topMargin = dp(4)
                        bottomMargin = dp(6)
                    })
            } else {
                pending.appendChild(node)
            }
            node = next
        }
        flush()
    }

    private fun naturalContentWidth(textView: TextView, maximumWidth: Int): Int {
        val text = textView.text ?: return dp(1).coerceAtMost(maximumWidth)
        if (text.isEmpty()) return dp(1).coerceAtMost(maximumWidth)
        val layout = StaticLayout.Builder.obtain(text, 0, text.length, textView.paint, maximumWidth)
            .setAlignment(Layout.Alignment.ALIGN_NORMAL)
            .setTextDirection(TextDirectionHeuristics.FIRSTSTRONG_LTR)
            .setBreakStrategy(Layout.BREAK_STRATEGY_SIMPLE)
            .setHyphenationFrequency(Layout.HYPHENATION_FREQUENCY_NONE)
            .build()
        val widestLine = (0 until layout.lineCount).maxOfOrNull { layout.getLineWidth(it) } ?: 0f
        return ceil(widestLine.toDouble()).toInt().coerceIn(dp(1), maximumWidth)
    }

    private fun selectableTable(table: org.commonmark.ext.gfm.tables.TableBlock, maximumWidth: Int): View {
        val rows = mutableListOf<List<Pair<Spanned, org.commonmark.ext.gfm.tables.TableCell>>>()
        var section = table.firstChild
        while (section != null) {
            var row = section.firstChild
            while (row != null) {
                val cells = mutableListOf<Pair<Spanned, org.commonmark.ext.gfm.tables.TableCell>>()
                var cell = row.firstChild
                while (cell != null) {
                    val nextCell = cell.next
                    if (cell is org.commonmark.ext.gfm.tables.TableCell) {
                        // Render inline text without the atomic TableRowSpan replacement.
                        val paragraph = org.commonmark.node.Paragraph()
                        while (cell.firstChild != null) paragraph.appendChild(cell.firstChild)
                        cells += assistantMarkdown.render(paragraph) to cell
                    }
                    cell = nextCell
                }
                rows += cells
                row = row.next
            }
            section = section.next
        }
        val columnCount = maxOf(1, rows.maxOfOrNull { it.size } ?: 1)
        val cellWidth = maxOf(dp(120), (maximumWidth - dp(1)) / columnCount)
        val tableWidth = ((cellWidth.toLong() + dp(1)) * columnCount + dp(1))
            .coerceAtMost(Int.MAX_VALUE.toLong() / 4).toInt()
        val card = LinearLayout(ui.context).apply { orientation = LinearLayout.VERTICAL }
        val copyText = rows.joinToString("\n") { row -> row.joinToString("\t") { it.first.toString() } }
        card.addView(copyActionButton("复制表格", "表格", copyText),
            LinearLayout.LayoutParams(WRAP, dp(30)).apply { gravity = Gravity.END })
        val grid = android.widget.TableLayout(ui.context).apply {
            setPadding(dp(1), dp(1), 0, 0)
            setBackgroundColor(BORDER)
        }
        rows.forEachIndexed { index, cells ->
            val row = android.widget.TableRow(ui.context)
            repeat(columnCount) { column ->
                val entry = cells.getOrNull(column)
                val content = selectableMarkdownText(cellWidth).apply {
                    setPadding(dp(7), dp(7), dp(7), dp(7))
                    setBackgroundColor(if (index % 2 == 0) PANEL_INSET else PANEL)
                    gravity = Gravity.TOP or when (entry?.second?.alignment) {
                        org.commonmark.ext.gfm.tables.TableCell.Alignment.CENTER -> Gravity.CENTER_HORIZONTAL
                        org.commonmark.ext.gfm.tables.TableCell.Alignment.RIGHT -> Gravity.RIGHT
                        else -> Gravity.LEFT
                    }
                    if (entry?.second?.isHeader == true) setTypeface(typeface, Typeface.BOLD)
                }
                assistantMarkdown.setParsedMarkdown(content, entry?.first ?: SpannableString(""))
                bindLinks(content)
                row.addView(content, android.widget.TableRow.LayoutParams(cellWidth, MATCH).apply {
                    rightMargin = dp(1)
                    bottomMargin = dp(1)
                })
            }
            grid.addView(row)
        }
        val tableScroll = object : HorizontalScrollView(ui.context) {
            private val touchSlop = ViewConfiguration.get(ui.context).scaledTouchSlop
            private val minFlingVelocity = ViewConfiguration.get(ui.context).scaledMinimumFlingVelocity
            private val maxFlingVelocity = ViewConfiguration.get(ui.context).scaledMaximumFlingVelocity
            private var startX = 0f
            private var startY = 0f
            private var previousX = 0f
            private var draggingTable = false
            private var velocityTracker: VelocityTracker? = null

            override fun dispatchTouchEvent(event: MotionEvent): Boolean {
                when (event.actionMasked) {
                    MotionEvent.ACTION_DOWN -> {
                        startX = event.x
                        startY = event.y
                        previousX = event.x
                        draggingTable = false
                        velocityTracker?.recycle()
                        velocityTracker = VelocityTracker.obtain().apply { addMovement(event) }
                        if (canScrollHorizontally(-1) || canScrollHorizontally(1)) {
                            parent?.requestDisallowInterceptTouchEvent(true)
                        }
                    }
                    MotionEvent.ACTION_MOVE -> {
                        velocityTracker?.addMovement(event)
                        val deltaX = event.x - startX
                        val deltaY = event.y - startY
                        if (!draggingTable && (canScrollHorizontally(-1) || canScrollHorizontally(1)) &&
                            abs(deltaX) > touchSlop && abs(deltaX) > abs(deltaY) * 1.25f &&
                            event.eventTime - event.downTime < ViewConfiguration.getLongPressTimeout()
                        ) {
                            draggingTable = true
                            val cancel = MotionEvent.obtain(event)
                            cancel.action = MotionEvent.ACTION_CANCEL
                            super.dispatchTouchEvent(cancel)
                            cancel.recycle()
                        }
                        if (draggingTable) {
                            parent?.requestDisallowInterceptTouchEvent(true)
                            val pixels = (previousX - event.x).toInt()
                            if (pixels != 0) {
                                scrollBy(pixels, 0)
                                previousX -= pixels
                            }
                            return true
                        }
                        if (abs(deltaY) > touchSlop && abs(deltaY) > abs(deltaX) &&
                            event.eventTime - event.downTime < ViewConfiguration.getLongPressTimeout()
                        ) {
                            val handled = super.dispatchTouchEvent(event)
                            parent?.requestDisallowInterceptTouchEvent(false)
                            return handled
                        }
                    }
                    MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                        val wasDragging = draggingTable
                        if (wasDragging && event.actionMasked == MotionEvent.ACTION_UP) {
                            velocityTracker?.addMovement(event)
                            velocityTracker?.computeCurrentVelocity(1000, maxFlingVelocity.toFloat())
                            val velocity = velocityTracker?.xVelocity ?: 0f
                            if (abs(velocity) >= minFlingVelocity) fling(-velocity.toInt())
                        }
                        parent?.requestDisallowInterceptTouchEvent(false)
                        velocityTracker?.recycle()
                        velocityTracker = null
                        draggingTable = false
                        if (wasDragging) return true
                    }
                }
                return super.dispatchTouchEvent(event)
            }
        }.apply {
            isHorizontalScrollBarEnabled = false
            overScrollMode = View.OVER_SCROLL_NEVER
            addView(grid, FrameLayout.LayoutParams(tableWidth, WRAP))
        }
        card.addView(tableScroll, LinearLayout.LayoutParams(MATCH, WRAP))
        return card
    }

    private fun assistantCodeBlockView(language: String, code: String, maximumWidth: Int): View {
        val card = LinearLayout(ui.context).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(9), dp(5), dp(9), dp(8))
            background = rounded(PANEL_INSET, dp(if (retroTheme) 4 else 8), BORDER, dp(1))
        }
        val header = LinearLayout(ui.context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        header.addView(
            label(language.ifBlank { "代码" }, 10, MUTED, translateUi = language.isNotBlank()).apply {
                if (language.isNotBlank()) text = language
            },
            LinearLayout.LayoutParams(0, dp(30), 1f),
        )
        header.addView(copyActionButton("复制代码", "代码", code), LinearLayout.LayoutParams(WRAP, dp(30)))
        card.addView(header, LinearLayout.LayoutParams(MATCH, WRAP))

        val codeText = label(code, 12, TEXT, translateUi = false, pixelize = false).apply {
            typeface = Typeface.MONOSPACE
            setTextIsSelectable(true)
            setHorizontallyScrolling(true)
            setLineSpacing(dp(1).toFloat(), 1.15f)
        }
        val horizontalScroll = HorizontalScrollView(ui.context).apply {
            isHorizontalScrollBarEnabled = true
            overScrollMode = View.OVER_SCROLL_IF_CONTENT_SCROLLS
            addView(codeText, FrameLayout.LayoutParams(WRAP, WRAP))
        }
        card.addView(horizontalScroll, LinearLayout.LayoutParams(MATCH, WRAP))
        card.layoutParams = LinearLayout.LayoutParams(maximumWidth, WRAP)
        return card
    }
}
