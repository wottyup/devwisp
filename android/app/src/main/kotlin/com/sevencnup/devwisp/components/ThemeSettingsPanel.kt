package com.sevencnup.devwisp

import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.Drawable
import android.view.Gravity
import android.view.View
import android.widget.ImageView
import android.widget.LinearLayout
import java.util.Locale

/** Native settings presentation; persistence and theme changes are supplied as callbacks. */
internal class ThemeSettingsPanel(private val ui: NativeChatUi) : NativeChatUi by ui {
    data class Section(val card: LinearLayout, val body: LinearLayout)

    fun section(title: String, description: String, sectionIcon: String, expanded: Boolean,
        cardBackground: Drawable, onExpansionChanged: (Boolean) -> Unit): Section {
        val card = LinearLayout(ui.context).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(12), dp(5), dp(12), dp(5))
            background = cardBackground
            if (retroTheme) elevation = 0f
        }
        val body = LinearLayout(ui.context).apply { orientation = LinearLayout.VERTICAL }
        val heading = LinearLayout(ui.context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            isClickable = true
            isFocusable = true
            contentDescription = "${tr(title)}，${tr(if (expanded) "收起" else "展开")}"
        }
        if (retroTheme) {
            heading.addView(ImageView(ui.context).apply {
                setPixelAwareImageResource(iconResource(sectionIcon))
                imageTintList = null
                contentDescription = "$title 设置"
            }, LinearLayout.LayoutParams(dp(22), dp(22)).apply { rightMargin = dp(12) })
        }
        heading.addView(label(title, 14, TEXT, true), LinearLayout.LayoutParams(0, WRAP, 1f))
        val arrow = ImageView(ui.context).apply {
            setPixelAwareImageResource(iconResource(if (expanded) "chevron_up" else "chevron_down"))
            imageTintList = retroIconTint(MUTED)
        }
        heading.addView(arrow, LinearLayout.LayoutParams(dp(18), dp(18)))
        heading.setOnClickListener {
            val open = body.visibility != View.VISIBLE
            body.visibility = if (open) View.VISIBLE else View.GONE
            arrow.setPixelAwareImageResource(iconResource(if (open) "chevron_up" else "chevron_down"))
            heading.contentDescription = "${tr(title)}，${tr(if (open) "收起" else "展开")}"
            onExpansionChanged(open)
        }
        card.addView(heading, LinearLayout.LayoutParams(MATCH, dp(if (retroTheme) 48 else 44)))
        if (description.isNotBlank()) {
            body.addView(label(description, 11, MUTED).apply {
                gravity = Gravity.CENTER_VERTICAL
                setPadding(if (retroTheme) dp(34) else 0, 0, 0, dp(7))
            }, widthWrap())
        }
        body.visibility = if (expanded) View.VISIBLE else View.GONE
        card.addView(body, widthWrap())
        return Section(card, body)
    }

    fun actionRow(title: String, description: String, rowBackground: Drawable, action: () -> Unit): View = LinearLayout(ui.context).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        setPadding(dp(2), dp(7), dp(2), dp(7))
        background = rowBackground
        isClickable = true
        isFocusable = false
        setOnClickListener { action() }
        val copy = LinearLayout(ui.context).apply { orientation = LinearLayout.VERTICAL }
        copy.addView(label(title, 12, SUBTLE, true), widthWrap())
        copy.addView(label(description, 10, MUTED), widthWrap())
        addView(copy, LinearLayout.LayoutParams(0, WRAP, 1f))
        addView(ImageView(ui.context).apply {
            setPixelAwareImageResource(iconResource("chevron_right"))
            imageTintList = retroIconTint(MUTED)
        }, LinearLayout.LayoutParams(dp(18), dp(18)).apply { leftMargin = dp(6) })
    }

    fun colorRow(title: String, description: String, value: String, fallback: String, rowBackground: Drawable, action: () -> Unit): View = LinearLayout(ui.context).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        minimumHeight = dp(58)
        setPadding(dp(9), dp(7), dp(9), dp(7))
        background = rowBackground
        isClickable = true
        isFocusable = true
        contentDescription = "$title，当前 $value，点按选择颜色"
        setOnClickListener { action() }
        val copy = LinearLayout(ui.context).apply { orientation = LinearLayout.VERTICAL }
        copy.addView(label(title, 12, TEXT, true), widthWrap())
        copy.addView(label(description, 10, MUTED), widthWrap())
        addView(copy, LinearLayout.LayoutParams(0, WRAP, 1f))
        val color = runCatching { Color.parseColor(value) }.getOrElse { Color.parseColor(fallback) }
        addView(View(ui.context).apply {
            background = rounded(color, dp(6), BORDER, dp(1))
            contentDescription = "$title 色块"
        }, LinearLayout.LayoutParams(dp(32), dp(28)).apply { leftMargin = dp(8) })
        addView(label(value.uppercase(Locale.ROOT), 10, TEXT).apply { typeface = Typeface.MONOSPACE }, LinearLayout.LayoutParams(WRAP, WRAP).apply { leftMargin = dp(6) })
    }

}
