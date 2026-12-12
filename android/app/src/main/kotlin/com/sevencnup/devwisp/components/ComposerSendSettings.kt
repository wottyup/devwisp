package com.sevencnup.devwisp

import android.view.Gravity
import android.view.View
import android.widget.ImageView
import android.widget.LinearLayout
import androidx.core.graphics.ColorUtils

/** Send preference presentation; the owner stores the preference and updates the keyboard. */
internal class ComposerSendSettings(private val ui: NativeChatUi) : NativeChatUi by ui {
    fun render(body: LinearLayout, selectedMode: ComposerSendMode, onSelected: (ComposerSendMode) -> Unit) {
        body.removeAllViews()
        ComposerSendMode.entries.forEach { mode ->
            val selected = mode == selectedMode
            val row = LinearLayout(ui.context).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                minimumHeight = dp(60)
                setPadding(dp(10), dp(9), dp(10), dp(9))
                background = rounded(if (selected) ColorUtils.setAlphaComponent(ACCENT, 31) else android.graphics.Color.TRANSPARENT, dp(9))
                isFocusable = true
                isSelected = selected
                contentDescription = "${tr(mode.title)}，${tr(mode.description)}" + if (selected) "，${tr("已选择")}" else ""
                setOnClickListener { onSelected(mode) }
            }
            row.addView(LinearLayout(ui.context).apply {
                orientation = LinearLayout.VERTICAL
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
                addView(label(mode.title, 13, TEXT, selected), widthWrap())
                addView(label(mode.description, 11, MUTED), LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(4) })
            }, LinearLayout.LayoutParams(0, WRAP, 1f))
            row.addView(ImageView(ui.context).apply {
                setPixelAwareImageResource(iconResource("check"))
                imageTintList = retroIconTint(ACCENT)
                visibility = if (selected) View.VISIBLE else View.INVISIBLE
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            }, LinearLayout.LayoutParams(dp(18), dp(18)).apply { leftMargin = dp(8) })
            body.addView(row, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(4) })
        }
        body.addView(label("两种发送方式都保留长按插队；可用时会在发送按钮下方显示提示。", 11, MUTED).apply {
            setPadding(dp(10), dp(10), dp(10), dp(6))
        }, widthWrap())
    }
}
