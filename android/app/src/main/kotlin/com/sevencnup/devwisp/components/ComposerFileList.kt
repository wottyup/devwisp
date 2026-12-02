package com.sevencnup.devwisp

import android.graphics.Color
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView

/** Compact attached summary and its independent details panel; screen owns positioning. */
internal class ComposerFileList(private val ui: NativeChatUi, private val fileRows: FileChangesCard) : NativeChatUi by ui {
    data class Binding(val chevron: ImageView, val details: ScrollView)

    fun bind(
        entries: List<FileChangeEntry>,
        composerFileChanges: LinearLayout,
        composerFileChangesPopover: LinearLayout,
        expanded: Boolean,
        onDismiss: () -> Unit,
        onOpenFile: (FileChangeEntry) -> Unit,
        onToggle: (ImageView) -> Unit,
    ): Binding {
        val additions = entries.sumOf { it.additions.toLong() }
        val deletions = entries.sumOf { it.deletions.toLong() }
        val heading = LinearLayout(ui.context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(3), dp(2), dp(3), dp(2))
            minimumHeight = dp(24)
            isFocusable = true
        }
        if (retroTheme) heading.addView(ImageView(ui.context).apply {
            setPixelAwareImageResource(iconResource("file"))
            imageTintList = null
            contentDescription = tr("正在编辑的文件")
        }, LinearLayout.LayoutParams(dp(16), dp(16)).apply { rightMargin = dp(6) })
        heading.addView(label("正在编辑 ${entries.size} 个文件", 11, SUBTLE, true).apply {
            includeFontPadding = false
            setSingleLine(true)
            ellipsize = android.text.TextUtils.TruncateAt.END
        }, LinearLayout.LayoutParams(0, WRAP, 1f))
        if (additions > 0) heading.addView(label("+$additions", 10, if (retroTheme) ANDROID1_ADDED_COLOR else if (lightTheme) Color.rgb(22, 130, 63) else Color.rgb(91, 201, 123), true).apply {
            includeFontPadding = false
            setSingleLine(true)
        })
        if (deletions > 0) heading.addView(label("-$deletions", 10, if (retroTheme) ANDROID1_DELETED_COLOR else if (lightTheme) Color.rgb(190, 48, 57) else Color.rgb(239, 102, 113), true).apply {
            includeFontPadding = false
            setSingleLine(true)
            setPadding(dp(7), 0, 0, 0)
        })
        val chevron = ImageView(ui.context).apply {
            imageTintList = retroIconTint(MUTED)
            setPixelAwareImageResource(iconResource(if (expanded) "chevron_up" else "chevron_down"))
        }
        heading.addView(chevron, LinearLayout.LayoutParams(dp(15), dp(15)).apply { leftMargin = dp(7) })
        composerFileChanges.addView(heading, LinearLayout.LayoutParams(MATCH, WRAP))
        val panelHeading = LinearLayout(ui.context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            addView(label("正在编辑的文件", 12, TEXT, true), LinearLayout.LayoutParams(0, WRAP, 1f))
            addView(iconButton("close", "收起文件明细") { onDismiss() }, LinearLayout.LayoutParams(dp(44), dp(44)))
        }
        composerFileChangesPopover.addView(panelHeading, LinearLayout.LayoutParams(MATCH, WRAP))
        val details = LinearLayout(ui.context).apply {
            orientation = LinearLayout.VERTICAL
        }
        entries.forEach { entry ->
            details.addView(fileRows.inlineFileChangeView(entry, compact = true).apply {
                setOnClickListener { onOpenFile(entry) }
            }, LinearLayout.LayoutParams(MATCH, WRAP))
        }
        val detailsScroll = ScrollView(ui.context).apply {
            isVerticalScrollBarEnabled = entries.size > 3
            overScrollMode = View.OVER_SCROLL_NEVER
            addView(details, FrameLayout.LayoutParams(MATCH, WRAP))
        }
        composerFileChangesPopover.addView(detailsScroll, LinearLayout.LayoutParams(MATCH, if (entries.size > 3) dp(110) else WRAP))
        heading.setOnClickListener { onToggle(chevron) }
        return Binding(chevron, detailsScroll)
    }
}
