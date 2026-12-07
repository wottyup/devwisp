package com.sevencnup.devwisp

import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.widget.ImageView
import android.widget.LinearLayout

/** Shared file actions; the host owns preview, downloads and source-conversation checks. */
internal class ChatFileActions(private val ui: NativeChatUi) : NativeChatUi by ui {
    fun create(name: String, path: String, canOpen: Boolean, onOpen: () -> Unit,
        onDownload: () -> Unit, onClose: () -> Unit): View = LinearLayout(ui.context).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(16), dp(12), dp(16), dp(16))
        background = rounded(PANEL, dp(16), BORDER, dp(1))
        val heading = LinearLayout(ui.context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            addView(ImageView(ui.context).apply {
                setPixelAwareImageResource(fileDisplayIconResource(name))
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            }, LinearLayout.LayoutParams(dp(24), dp(24)).apply { rightMargin = dp(10) })
            addView(label(name, 14, TEXT, true, translateUi = false).apply {
                maxLines = 3
                ellipsize = TextUtils.TruncateAt.MIDDLE
            }, LinearLayout.LayoutParams(0, WRAP, 1f))
            addView(iconButton("close", "关闭", onClose), LinearLayout.LayoutParams(dp(40), dp(40)))
        }
        addView(heading, widthWrap())
        addView(label(path, 11, MUTED, translateUi = false).apply {
            maxLines = 3
            ellipsize = TextUtils.TruncateAt.MIDDLE
        }, widthWrap().apply { topMargin = dp(6) })
        if (!canOpen) addView(label("此格式暂不支持在 App 内打开，可下载后处理。", 11, MUTED),
            widthWrap().apply { topMargin = dp(8) })
        val actions = LinearLayout(ui.context).apply {
            orientation = LinearLayout.HORIZONTAL
            fun button(title: String, enabled: Boolean, color: Int, action: () -> Unit) =
                label(title, 13, color, true).apply {
                    gravity = Gravity.CENTER
                    background = rounded(PANEL_INSET, dp(10), BORDER, dp(1))
                    setOnClickListener { action() }
                    isEnabled = enabled
                    isFocusable = enabled
                    alpha = if (enabled) 1f else .4f
                }
            addView(button("打开", canOpen, if (canOpen) TEXT else MUTED, onOpen),
                LinearLayout.LayoutParams(0, dp(44), 1f).apply { rightMargin = dp(8) })
            addView(button("下载", true, ACCENT, onDownload), LinearLayout.LayoutParams(0, dp(44), 1f))
        }
        addView(actions, widthWrap().apply { topMargin = dp(14) })
    }
}
