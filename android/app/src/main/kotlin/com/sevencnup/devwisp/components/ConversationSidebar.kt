package com.sevencnup.devwisp

import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.drawable.Drawable
import android.view.Gravity
import android.view.View
import android.widget.ImageView
import android.widget.LinearLayout

/** Thread rows shared by all modes. Selection and gestures are owned by the sidebar screen. */
internal class ConversationSidebar(private val ui: NativeChatUi) : NativeChatUi by ui {
    fun threadRow(engine: String, title: String, selected: Boolean, selectionMode: Boolean,
        hasScheduledMessage: Boolean, selectedAccent: Int, rowBackground: Drawable,
        brand: (ImageView, String) -> Unit): LinearLayout {
        val row = LinearLayout(ui.context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(if (pixelTheme) dp(8) else if (retroTheme) 0 else dp(9), if (retroTheme) dp(2) else dp(8), dp(5), if (retroTheme) dp(2) else dp(8))
            minimumHeight = dp(if (pixelTheme) 48 else if (retroTheme) 44 else 0)
            background = rowBackground
            isClickable = true
            isFocusable = true
            contentDescription = title
        }
        if (retroTheme && !pixelTheme) {
            row.addView(View(ui.context).apply {
                setBackgroundColor(if (selected) selectedAccent else Color.TRANSPARENT)
            }, LinearLayout.LayoutParams(dp(3), MATCH).apply { rightMargin = dp(8) })
        }
        val icon = ImageView(ui.context).apply {
            if (selectionMode) {
                setPixelAwareImageResource(if (retroTheme) iconResource(if (selected) "checked" else "unchecked") else if (selected) R.drawable.ic_selection_checked else R.drawable.ic_selection_unchecked)
                imageTintList = retroIconTint(if (selected) (if (engine == "claude-code") CLAUDE_MODE_ACCENT else ACCENT) else MUTED)
                contentDescription = if (selected) "已勾选" else "未勾选"
            } else if (retroTheme) {
                // A conversation row is a chat destination, not another copy of the model logo.
                // Branded marks remain in the mode switch and cross-mode completion notices.
                setPixelAwareImageResource(iconResource("chat"))
                imageTintList = null
                contentDescription = "${ChatEngines.label(engine)} 对话"
            } else {
                brand(this, engine)
                contentDescription = ChatEngines.label(engine)
            }
        }
        val threadIconSize = 22
        if (pixelTheme) icon.setPadding(dp(2), dp(2), dp(2), dp(2))
        row.addView(icon, LinearLayout.LayoutParams(dp(threadIconSize), dp(threadIconSize)).apply { rightMargin = dp(if (pixelTheme) 8 else 9) })
        val titleView = label(title, if (pixelTheme) 14 else 13, if (selected) TEXT else SUBTLE, selected, translateUi = false).apply {
            maxLines = 1
            ellipsize = android.text.TextUtils.TruncateAt.END
            contentDescription = if (hasScheduledMessage) "$title，有定时发送" else title
        }
        row.addView(titleView, LinearLayout.LayoutParams(0, WRAP, 1f))
        if (hasScheduledMessage) row.addView(ImageView(ui.context).apply {
            setPixelAwareImageResource(iconResource("schedule"))
            imageTintList = if (retroTheme && !pixelTheme) null else ColorStateList.valueOf(iconTint("schedule"))
            contentDescription = "有定时发送"
            scaleType = ImageView.ScaleType.CENTER_INSIDE
        }, LinearLayout.LayoutParams(dp(15), dp(15)).apply {
            leftMargin = dp(4)
            rightMargin = dp(2)
        })
        return row
    }
}
