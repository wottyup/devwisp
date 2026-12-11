package com.sevencnup.devwisp

import android.graphics.drawable.Drawable
import android.view.Gravity
import android.widget.ImageView
import android.widget.LinearLayout

/** Equal-sized native schedule, attachment and send/stop controls. */
internal class ComposerActions(private val ui: NativeChatUi) : NativeChatUi by ui {
    fun appendTo(footer: LinearLayout, controlHeight: Int, controlBackground: () -> Drawable,
        sendBackground: () -> Drawable, onSchedule: () -> Unit, onAttach: () -> Unit,
        onSend: () -> Unit, onSendLongPress: () -> Boolean): ImageView {
        val footerActionSize = controlHeight
        val footerActionGap = dp(6)
        footer.addView(iconButton("schedule", "定时发送") { onSchedule() }.apply {
            setPadding(dp(7), dp(7), dp(7), dp(7))
            if (!retroTheme) background = controlBackground()
            tooltipText = "定时发送"
        }, LinearLayout.LayoutParams(footerActionSize, controlHeight).apply {
            rightMargin = footerActionGap
            gravity = Gravity.CENTER_VERTICAL
        })
        footer.addView(iconButton("add", "添加图片或文件") { onAttach() }.apply {
            setPadding(dp(6), dp(6), dp(6), dp(6))
            if (!retroTheme) background = controlBackground()
        }, LinearLayout.LayoutParams(footerActionSize, controlHeight).apply {
            rightMargin = footerActionGap
            gravity = Gravity.CENTER_VERTICAL
        })
        val sendButton = ImageView(ui.context).apply {
            scaleType = ImageView.ScaleType.CENTER_INSIDE
            setPadding(dp(6), dp(6), dp(6), dp(6))
            background = sendBackground()
            isClickable = true
            isFocusable = true
            setOnClickListener { onSend() }
            setOnLongClickListener { onSendLongPress() }
            contentDescription = "发送消息"
        }
        footer.addView(sendButton, LinearLayout.LayoutParams(footerActionSize, controlHeight).apply {
            gravity = Gravity.CENTER_VERTICAL
        })
        return sendButton
    }
}
