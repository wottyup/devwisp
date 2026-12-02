package com.sevencnup.devwisp

import android.content.res.ColorStateList
import android.view.Gravity
import android.view.View
import android.widget.ImageView
import android.widget.LinearLayout

/** Shared choice controls; selection and request delivery remain with their owning chat. */
internal class QuestionControls(private val ui: NativeChatUi) : NativeChatUi by ui {
    fun questionCard(heading: String = "快速选择") = LinearLayout(ui.context).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(12), dp(11), dp(12), dp(11))
        background = rounded(PANEL_INSET, dp(10), BORDER, dp(1))
        contentDescription = tr("助手提出的选择题")
        addView(label(heading, 12, TEXT, true), LinearLayout.LayoutParams(MATCH, WRAP).apply { bottomMargin = dp(8) })
    }

    fun questionOption(option: String, description: String?, onClick: () -> Unit): Pair<LinearLayout, ImageView> {
        val row = LinearLayout(ui.context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            minimumHeight = dp(44)
            setPadding(dp(9), dp(6), dp(9), dp(6))
            isFocusable = true
            isClickable = true
            setOnClickListener { onClick() }
        }
        val check = ImageView(ui.context).apply {
            val resource = iconResource("check")
            setPixelAwareImageResource(resource)
            if (!pixelTheme || resource !in pixelIconResourceIds) imageTintList = ColorStateList.valueOf(ACCENT)
        }
        row.addView(check, LinearLayout.LayoutParams(dp(16), dp(16)).apply { rightMargin = dp(7) })
        val copy = LinearLayout(ui.context).apply { orientation = LinearLayout.VERTICAL }
        copy.addView(label(option, 13, TEXT, translateUi = false).apply {
            setLineSpacing(dp(2).toFloat(), 1.15f)
        }, LinearLayout.LayoutParams(MATCH, WRAP))
        description?.takeIf { it.isNotBlank() }?.let {
            copy.addView(label(it, 11, MUTED, translateUi = false), LinearLayout.LayoutParams(MATCH, WRAP))
        }
        row.addView(copy, LinearLayout.LayoutParams(0, WRAP, 1f))
        return row to check
    }

    fun updateQuestionOption(row: LinearLayout, check: ImageView, option: String, selected: Boolean, editable: Boolean) {
        row.background = rounded(if (selected) blendColors(PANEL_INSET, ACCENT, .15f) else PANEL,
            dp(7), if (selected) ACCENT else BORDER, dp(1))
        row.isEnabled = editable
        row.isSelected = selected
        check.visibility = if (selected) View.VISIBLE else View.INVISIBLE
        row.contentDescription = if (selected) "${tr("已选择")} $option" else option
    }

    fun questionSubmitButton(title: String = "发送并继续") = label(title, 12, TEXT, true).apply {
        gravity = Gravity.CENTER
        setPadding(dp(12), dp(7), dp(12), dp(7))
        minHeight = dp(44)
        isFocusable = true
        background = rounded(blendColors(PANEL_INSET, ACCENT, .17f), dp(7), ACCENT, dp(1))
    }
}
