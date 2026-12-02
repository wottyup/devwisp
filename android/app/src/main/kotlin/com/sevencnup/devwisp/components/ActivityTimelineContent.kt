package com.sevencnup.devwisp

import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView

/** Tool activity display, pagination and output scrolling shared by every engine. */
internal class ActivityTimelineContent(
    private val ui: NativeChatUi,
    private val expandedOperationIds: MutableSet<String>,
    private val revealedTerminalOutputLogIds: MutableSet<String>,
    private val operationPageIndexes: MutableMap<String, Int>,
    private val operationPageSize: Int,
    private val fileRows: FileChangesCard,
    private val runningAccent: () -> Int,
    private val onOpenFile: (String) -> Unit,
) : NativeChatUi by ui {
    data class Entry(val key: String, val status: String, val terminalOutput: String, val describe: () -> Details)
    data class Details(val label: String, val detail: String, val paths: List<String>,
        val firstPathIsImage: Boolean, val changedFiles: List<FileChangeEntry>)

    fun create(turnId: String, operations: List<Entry>, maximumWidth: Int): LinearLayout {
        val operationKey = operations.firstOrNull()?.key ?: "empty"
        val logId = "$turnId:$operationKey"
        if (logId !in revealedTerminalOutputLogIds && operations.any { it.terminalOutput.isNotBlank() }) {
            revealedTerminalOutputLogIds.add(logId)
            expandedOperationIds.add(logId)
        }
        val failed = operations.count { it.status == "failed" }
        val runningCount = operations.count { it.status == "running" }
        val statusText = when {
            runningCount > 0 -> "$runningCount 项进行中"
            failed > 0 -> "$failed 项失败"
            else -> "${operations.size} 项完成"
        }
        val container = LinearLayout(ui.context).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(2), dp(1), dp(2), dp(2))
        }
        val header = LinearLayout(ui.context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(2), dp(2), dp(2), dp(2))
        }
        val chevron = ImageView(ui.context).apply {
            imageTintList = retroIconTint(MUTED)
        }
        header.addView(chevron, LinearLayout.LayoutParams(dp(15), dp(15)).apply { rightMargin = dp(6) })
        header.addView(ImageView(ui.context).apply {
            setPixelAwareImageResource(iconResource("history"))
            imageTintList = retroIconTint(ACCENT)
            contentDescription = "操作记录"
        }, LinearLayout.LayoutParams(dp(17), dp(17)).apply { rightMargin = dp(6) })
        header.addView(label("操作记录", 12, SUBTLE, true), LinearLayout.LayoutParams(WRAP, dp(25)))
        header.addView(label(statusText, 11, if (failed > 0) ERROR else MUTED).apply { gravity = Gravity.END or Gravity.CENTER_VERTICAL }, LinearLayout.LayoutParams(0, dp(25), 1f))
        container.addView(header, LinearLayout.LayoutParams(maximumWidth, WRAP))

        lateinit var refreshDetails: () -> Unit
        refreshDetails = {
            val expanded = logId in expandedOperationIds
            chevron.setPixelAwareImageResource(iconResource(if (expanded) "chevron_up" else "chevron_down"))
            if (container.childCount > 1) container.removeViews(1, container.childCount - 1)
            if (expanded) {
                container.addView(
                    operationDetailsView(logId, operations, maximumWidth, refreshDetails),
                    LinearLayout.LayoutParams(maximumWidth, WRAP),
                )
            }
        }
        header.setOnClickListener {
            if (logId in expandedOperationIds) expandedOperationIds.remove(logId) else expandedOperationIds.add(logId)
            refreshDetails()
        }
        refreshDetails()
        return container
    }

    private fun operationDetailsView(
        logId: String,
        operations: List<Entry>,
        maximumWidth: Int,
        refreshDetails: () -> Unit,
    ): LinearLayout {
        val list = LinearLayout(ui.context).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(5), 0, 0, dp(3)) }
        val firstPageCount = 8
        val pageSize = operationPageSize
        val pageCount = if (operations.size <= firstPageCount) 1 else
            1 + (operations.size - firstPageCount + pageSize - 1) / pageSize
        val pageIndex = operationPageIndexes.getOrPut(logId) { 0 }.coerceIn(0, (pageCount - 1).coerceAtLeast(0))
        operationPageIndexes[logId] = pageIndex
        val startIndex = if (pageIndex == 0) 0 else firstPageCount + (pageIndex - 1) * pageSize
        val endIndex = minOf(operations.size, startIndex + if (pageIndex == 0) firstPageCount else pageSize)
        val visibleOperations = operations.subList(startIndex.coerceAtMost(endIndex), endIndex)
        visibleOperations.forEach { operation ->
            val presentation = operation.describe()
            val changedFiles = presentation.changedFiles
            val status = operation.status
            val row = LinearLayout(ui.context).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.TOP
                setPadding(0, dp(3), 0, dp(3))
            }
            val statusTint = when (status) {
                "failed" -> ERROR
                "running" -> if (retroTheme) runningAccent() else ACCENT
                "stopped" -> WARNING
                else -> when {
                    retroTheme -> ANDROID1_ADDED_COLOR
                    lightTheme -> Color.rgb(52, 132, 75)
                    else -> Color.rgb(119, 174, 132)
                }
            }
            val statusIcon: View = if (retroTheme && status == "running") {
                ProgressBar(ui.context, null, android.R.attr.progressBarStyleSmall).apply {
                    isIndeterminate = true
                    indeterminateTintList = ColorStateList.valueOf(statusTint)
                }
            } else {
                ImageView(ui.context).apply {
                    setPixelAwareImageResource(when (status) {
                        "failed" -> iconResource("alert")
                        "running" -> R.drawable.ic_progress
                        "stopped" -> iconResource("stop")
                        else -> iconResource("check")
                    })
                    imageTintList = retroIconTint(statusTint)
                }
            }
            row.addView(statusIcon, LinearLayout.LayoutParams(dp(14), dp(14)).apply { topMargin = dp(3); rightMargin = dp(7) })
            val copy = LinearLayout(ui.context).apply { orientation = LinearLayout.VERTICAL }
            copy.addView(label(presentation.label, 12, TEXT, true), widthWrap())
            val paths = presentation.paths
            val detail = presentation.detail
            if (detail.isNotBlank()) copy.addView(label(detail, 10, MUTED, translateUi = false).apply {
                maxLines = 1
                ellipsize = android.text.TextUtils.TruncateAt.END
                maxWidth = (maximumWidth - dp(42)).coerceAtLeast(dp(110))
            }, widthWrap())
            if (operation.terminalOutput.isNotEmpty()) {
                val output = operation.terminalOutput.takeLast(8_000)
                    .replace(Regex("[\\u0000-\\u0008\\u000b-\\u001f\\u007f]"), "")
                if (output.isNotBlank()) {
                    val outputScroll = object : ScrollView(ui.context) {
                        override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
                            super.onMeasure(widthMeasureSpec, View.MeasureSpec.makeMeasureSpec(dp(210), View.MeasureSpec.AT_MOST))
                        }
                    }.apply {
                        isVerticalScrollBarEnabled = false
                        overScrollMode = View.OVER_SCROLL_NEVER
                        isNestedScrollingEnabled = true
                        background = rounded(PANEL_INSET, dp(6), BORDER, dp(1))
                        addView(label(output, 11, TEXT, translateUi = false, pixelize = false).apply {
                            typeface = Typeface.MONOSPACE
                            setPadding(dp(8), dp(6), dp(8), dp(6))
                        })
                        var previousY = 0f
                        setOnTouchListener { view, event ->
                            when (event.actionMasked) {
                                MotionEvent.ACTION_DOWN -> {
                                    previousY = event.y
                                    view.parent?.requestDisallowInterceptTouchEvent(
                                        view.canScrollVertically(-1) || view.canScrollVertically(1),
                                    )
                                }
                                MotionEvent.ACTION_MOVE -> {
                                    val direction = if (event.y < previousY) 1 else -1
                                    view.parent?.requestDisallowInterceptTouchEvent(view.canScrollVertically(direction))
                                    previousY = event.y
                                }
                                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL ->
                                    view.parent?.requestDisallowInterceptTouchEvent(false)
                            }
                            false
                        }
                    }
                    copy.addView(outputScroll, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(4) })
                }
            }
            if (paths.isNotEmpty() && changedFiles.isEmpty()) {
                val path = paths.first()
                val imagePath = presentation.firstPathIsImage
                copy.addView(label("${if (imagePath) "查看图片" else "打开文件"} · ${path.substringAfterLast('/')}", 10, ACCENT).apply {
                    maxLines = 1
                    ellipsize = android.text.TextUtils.TruncateAt.MIDDLE
                    contentDescription = if (imagePath) "查看图片 ${path.substringAfterLast('/')}" else "打开文件 ${path.substringAfterLast('/')}"
                    setOnClickListener { onOpenFile(path) }
                }, widthWrap())
            }
            row.addView(copy, LinearLayout.LayoutParams(0, WRAP, 1f))
            list.addView(row, LinearLayout.LayoutParams(maximumWidth - dp(7), WRAP))
            changedFiles.forEach { entry ->
                list.addView(fileRows.inlineFileChangeView(entry, compact = true), LinearLayout.LayoutParams(maximumWidth - dp(28), WRAP).apply {
                    leftMargin = dp(21)
                })
            }
        }
        if (pageCount > 1) {
            val pager = LinearLayout(ui.context).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(dp(20), dp(5), dp(4), dp(4))
            }
            if (pageIndex > 0) {
                pager.addView(label("上一批", 11, ACCENT, true).apply {
                    setPadding(dp(5), dp(4), dp(8), dp(4))
                    setOnClickListener {
                        operationPageIndexes[logId] = pageIndex - 1
                        refreshDetails()
                    }
                }, LinearLayout.LayoutParams(WRAP, WRAP))
            }
            pager.addView(label("${startIndex + 1}–$endIndex / ${operations.size}", 10, MUTED).apply {
                gravity = Gravity.CENTER
            }, LinearLayout.LayoutParams(0, WRAP, 1f))
            if (pageIndex < pageCount - 1) {
                pager.addView(label("下一批", 11, ACCENT, true).apply {
                    setPadding(dp(8), dp(4), dp(5), dp(4))
                    setOnClickListener {
                        operationPageIndexes[logId] = pageIndex + 1
                        refreshDetails()
                    }
                }, LinearLayout.LayoutParams(WRAP, WRAP))
            }
            list.addView(pager, LinearLayout.LayoutParams(maximumWidth - dp(7), WRAP))
        }
        return list
    }
}
