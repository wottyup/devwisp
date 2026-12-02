package com.sevencnup.devwisp

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Typeface
import android.graphics.drawable.Drawable
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView

/** Existing native appearance and accessible controls, supplied by the screen's theme host.
 * Components receive no connection, inbox, Activity or engine transport through this interface. */
internal interface NativeChatUi {
    val context: Context
    val lightTheme: Boolean
    val retroTheme: Boolean
    val pixelTheme: Boolean
    val TEXT: Int
    val MUTED: Int
    val SUBTLE: Int
    val ACCENT: Int
    val ERROR: Int
    val WARNING: Int
    val PANEL: Int
    val PANEL_INSET: Int
    val BORDER: Int
    val ANDROID1_ADDED_COLOR: Int
    val ANDROID1_DELETED_COLOR: Int
    val LOLLIPOP_PRIMARY_LIGHT: Int
    val PIXEL_INK: Int
    val CLAUDE_MODE_ACCENT: Int
    val pixelIconResourceIds: Set<Int>
    val MATCH: Int get() = -1
    val WRAP: Int get() = -2

    fun dp(value: Int): Int
    fun tr(value: String): String
    fun label(value: String, size: Int, color: Int, bold: Boolean = false,
        translateUi: Boolean = true, pixelize: Boolean = true): TextView
    fun rounded(color: Int, radius: Int, strokeColor: Int? = null, strokeWidth: Int = 0): Drawable
    fun blendColors(first: Int, second: Int, ratio: Float): Int
    fun themedTypeface(bold: Boolean = false): Typeface
    fun iconResource(icon: String): Int
    fun iconTint(icon: String): Int
    fun fileDisplayIconResource(path: String): Int
    fun retroIconTint(color: Int): ColorStateList?
    fun iconButton(icon: String, description: String, action: () -> Unit): ImageButton
    fun setImageResource(view: ImageView, resource: Int)
    fun ImageView.setPixelAwareImageResource(resource: Int) = setImageResource(this, resource)
    /** Match the host's full-width, content-height layout contract. */
    fun widthWrap() = LinearLayout.LayoutParams(MATCH, WRAP)
}
