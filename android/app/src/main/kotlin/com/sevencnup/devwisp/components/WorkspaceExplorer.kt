package com.sevencnup.devwisp

import android.content.res.ColorStateList
import android.graphics.drawable.Drawable
import android.view.Gravity
import android.view.View
import android.widget.ImageView
import android.widget.LinearLayout

/** Native workspace tree presentation. Paths and file actions remain with the explorer owner. */
internal class WorkspaceExplorer(private val ui: NativeChatUi) : NativeChatUi by ui {
    fun treeRow(name: String, isDirectory: Boolean, depth: Int, expanded: Boolean,
        sizeLabel: String, fileDescription: String, rowBackground: Drawable): LinearLayout {
        val row = LinearLayout(ui.context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(3 + depth * 15), dp(4), dp(2), dp(4))
            background = rowBackground
        }
        if (isDirectory) {
            row.addView(ImageView(ui.context).apply {
                setPixelAwareImageResource(iconResource(if (expanded) "chevron_down" else "chevron_right"))
                imageTintList = retroIconTint(MUTED)
                contentDescription = if (expanded) "已展开" else "已收起"
            }, LinearLayout.LayoutParams(dp(14), dp(14)).apply { rightMargin = dp(3) })
        } else {
            row.addView(View(ui.context), LinearLayout.LayoutParams(dp(17), dp(1)))
        }
        row.addView(ImageView(ui.context).apply {
            val fileIcon = fileDisplayIconResource(name)
            setPixelAwareImageResource(if (isDirectory) iconResource("folder") else fileIcon)
            imageTintList = if (isDirectory && !retroTheme) ColorStateList.valueOf(ACCENT) else null
            contentDescription = if (isDirectory) "文件夹" else fileDescription
        }, LinearLayout.LayoutParams(dp(18), dp(18)).apply { rightMargin = dp(7) })
        row.addView(label(name, 13, TEXT, translateUi = false).apply {
            maxLines = 1
            ellipsize = android.text.TextUtils.TruncateAt.MIDDLE
        }, LinearLayout.LayoutParams(0, WRAP, 1f))
        if (!isDirectory) row.addView(
            label(sizeLabel, 9, MUTED),
            LinearLayout.LayoutParams(WRAP, WRAP).apply { leftMargin = dp(4) },
        )
        return row
    }
}
