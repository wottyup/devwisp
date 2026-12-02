package com.sevencnup.devwisp

import android.graphics.drawable.Drawable
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.TextView

/** Shared model/effort capsule. Catalog selection and measurement policy remain with the screen. */
internal class ComposerPreferences(private val ui: NativeChatUi) : NativeChatUi by ui {
    data class Binding(val model: TextView, val effort: TextView, val button: LinearLayout, val slot: FrameLayout)

    fun create(preferenceInk: Int, controlHeight: Int, controlBackground: Drawable,
        onShow: () -> Unit, onResize: () -> Unit): Binding {
        lateinit var composerPreferenceButton: LinearLayout
        val composerModelLabel = label("模型", 12, preferenceInk, true).apply {
            setSingleLine(true)
            includeFontPadding = false
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            setOnClickListener { composerPreferenceButton.performClick() }
        }
        val composerEffortLabel = label("Effort", 11, blendColors(preferenceInk, PANEL, .3f)).apply {
            setSingleLine(true)
            includeFontPadding = false
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }
        composerPreferenceButton = LinearLayout(ui.context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(10), 0, dp(10), 0)
            minimumWidth = dp(72)
            background = controlBackground
            isClickable = true
            isFocusable = true
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
            setDefaultFocusHighlightEnabled(false)
            setOnClickListener { onShow() }
            // The slot has room to expand, while the capsule itself stays sized
            // to its labels. Long model names scroll within their bounded area.
            addView(HorizontalScrollView(ui.context).apply {
                isHorizontalScrollBarEnabled = false
                isFillViewport = true
                overScrollMode = View.OVER_SCROLL_NEVER
                isFocusable = false
                isHorizontalFadingEdgeEnabled = true
                setFadingEdgeLength(dp(10))
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
                addView(composerModelLabel, FrameLayout.LayoutParams(WRAP, MATCH))
            }, LinearLayout.LayoutParams(0, MATCH, 1f))
            addView(composerEffortLabel, LinearLayout.LayoutParams(WRAP, MATCH).apply { leftMargin = dp(6) })
        }
        // Keep the slot flexible but size the button itself from its labels.
        // WRAP_CONTENT around a weighted label cannot reliably measure that text.
        val preferenceSlot = FrameLayout(ui.context).apply {
            addView(composerPreferenceButton, FrameLayout.LayoutParams(WRAP, controlHeight, Gravity.START or Gravity.CENTER_VERTICAL))
            addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> onResize() }
        }
        return Binding(composerModelLabel, composerEffortLabel, composerPreferenceButton, preferenceSlot)
    }
}
