package com.sevencnup.devwisp

import android.content.res.ColorStateList
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.LinearLayout

/** Message presentation only. Owners supply identity, formatted times and guarded actions. */
internal class MessageBubble(private val ui: NativeChatUi) : NativeChatUi by ui {
    data class Actions(val view: LinearLayout, val resend: ImageButton?)

    fun row(user: Boolean) = LinearLayout(ui.context).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = if (user) Gravity.END else Gravity.START
        setPadding(dp(2), dp(5), dp(2), dp(5))
    }

    fun body(user: Boolean, userSurface: Int) = LinearLayout(ui.context).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(if (user) dp(11) else dp(3), dp(7), if (user) dp(11) else dp(3), dp(7))
        if (user) background = rounded(userSurface, dp(if (retroTheme) 5 else 12))
    }

    fun assistantName(engine: String, color: Int, brand: (ImageView, String) -> Unit) = LinearLayout(ui.context).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        val mark = ImageView(ui.context).apply {
            brand(this, engine)
            imageTintList = if (engine == ChatEngines.ANTIGRAVITY) null else ColorStateList.valueOf(color)
            scaleType = ImageView.ScaleType.FIT_CENTER
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }
        val iconSlot = FrameLayout(ui.context).apply {
            val size = dp(if (engine in listOf(ChatEngines.DEEPSEEK, ChatEngines.ANTIGRAVITY)) 16 else 14)
            addView(mark, FrameLayout.LayoutParams(size, size, Gravity.CENTER))
        }
        addView(iconSlot, LinearLayout.LayoutParams(dp(18), dp(18)).apply { rightMargin = dp(4) })
        addView(label(ChatEngines.label(engine), 11, color, true), LinearLayout.LayoutParams(WRAP, WRAP))
    }

    fun assistantMeta(name: View, time: String?, duration: String?) = LinearLayout(ui.context).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        addView(name, LinearLayout.LayoutParams(WRAP, WRAP))
        for (text in listOfNotNull(time?.takeIf { it.isNotBlank() }, duration)) {
            addView(label(text, 10, MUTED).apply { setPadding(dp(7), 0, 0, 0) }, LinearLayout.LayoutParams(WRAP, WRAP))
        }
    }

    fun appendAlternate(container: LinearLayout, text: String, title: String) {
        val alternate = label(text, 12, SUBTLE, translateUi = false).apply {
            visibility = View.GONE
            setTextIsSelectable(true)
            setPadding(dp(8), dp(5), dp(8), dp(5))
        }
        val toggle = label(title, 10, MUTED, true).apply {
            setPadding(dp(4), dp(4), dp(4), dp(4))
            setOnClickListener { alternate.visibility = if (alternate.visibility == View.VISIBLE) View.GONE else View.VISIBLE }
        }
        container.addView(toggle, LinearLayout.LayoutParams(WRAP, WRAP))
        container.addView(alternate, LinearLayout.LayoutParams(WRAP, WRAP))
    }

    fun userActions(time: String?, onCopy: (() -> Unit)?, onResend: (() -> Unit)?, resendEnabled: Boolean): Actions {
        val actions = LinearLayout(ui.context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            minimumHeight = dp(34)
        }
        time?.takeIf { it.isNotBlank() }?.let {
            actions.addView(label(it, 10, MUTED).apply {
                includeFontPadding = false
                setSingleLine(true)
            }, LinearLayout.LayoutParams(WRAP, WRAP).apply { rightMargin = dp(8) })
        }
        onCopy?.let { action ->
            actions.addView(iconButton("copy", "复制消息", action).apply {
                setPadding(dp(9), dp(9), dp(9), dp(9))
                tooltipText = tr("复制消息")
            }, LinearLayout.LayoutParams(dp(36), dp(34)))
        }
        val resend = onResend?.let { action ->
            iconButton("refresh", "重新发送消息", action).apply {
                setPadding(dp(9), dp(9), dp(9), dp(9))
                tooltipText = tr("重新发送消息")
                isEnabled = resendEnabled
                alpha = if (isEnabled) 1f else .4f
            }.also { actions.addView(it, LinearLayout.LayoutParams(dp(36), dp(34)).apply { leftMargin = dp(6) }) }
        }
        return Actions(actions, resend)
    }
}
