package com.sevencnup.devwisp

import android.view.Gravity
import android.view.View
import android.widget.LinearLayout

/** Shared translated-reply view; the connection-scoped translation cache stays with the screen. */
internal class AssistantTranslation(private val ui: NativeChatUi) : NativeChatUi by ui {
    fun render(holder: LinearLayout, original: LinearLayout, width: Int, translated: String?, error: String?, expanded: Boolean,
        appendMarkdown: (LinearLayout, String, Int) -> Unit, copyAction: (String) -> View?,
        onToggleOriginal: () -> Unit, onRetry: () -> Unit) {
        holder.removeAllViews()
        if (translated != null) {
            original.visibility = if (expanded) View.VISIBLE else View.GONE
            val heading = LinearLayout(ui.context).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
            heading.addView(label("中文译文", 11, TEXT, true), LinearLayout.LayoutParams(0, WRAP, 1f))
            heading.addView(label(if (expanded) "收起英文原文" else "查看英文原文", 10, MUTED, true).apply {
                setPadding(dp(6), dp(3), dp(6), dp(3))
                setOnClickListener {
                    onToggleOriginal()
                }
            }, LinearLayout.LayoutParams(WRAP, WRAP))
            holder.addView(heading, LinearLayout.LayoutParams(MATCH, WRAP).apply { bottomMargin = dp(4) })
            appendMarkdown(holder, translated, (width - dp(18)).coerceAtLeast(dp(100)))
            copyAction(translated)?.let { holder.addView(it, LinearLayout.LayoutParams(WRAP, dp(30))) }
        } else if (error != null) {
            original.visibility = View.VISIBLE
            holder.addView(label(error, 11, WARNING, translateUi = false), widthWrap())
            holder.addView(label("重试翻译", 11, ACCENT, true).apply {
                setPadding(0, dp(5), 0, 0)
                setOnClickListener {
                    onRetry()
                }
            }, widthWrap())
        } else {
            holder.addView(label("回复已生成，正在翻译…", 11, MUTED), widthWrap())
        }
    }
}
