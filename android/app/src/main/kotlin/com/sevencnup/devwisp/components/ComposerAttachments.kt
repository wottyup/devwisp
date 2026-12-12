package com.sevencnup.devwisp

import android.graphics.Bitmap
import android.view.Gravity
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView

/** Native attachment previews and remove controls; upload/cache/draft state belongs to the owner. */
internal class ComposerAttachments(private val ui: NativeChatUi) : NativeChatUi by ui {
    data class Pending(val view: LinearLayout, val status: TextView)

    fun pending(message: String, onCancel: () -> Unit): Pending {
        val status = label(message, 11, SUBTLE, translateUi = false).apply { maxLines = 2 }
        val view = LinearLayout(ui.context).apply {
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(8), dp(4), 0, dp(4))
            background = rounded(PANEL_INSET, dp(8))
            addView(LevelBarsView(ui.context, MUTED), LinearLayout.LayoutParams(dp(20), dp(20)).apply { rightMargin = dp(8) })
            addView(status, LinearLayout.LayoutParams(dp(154), WRAP))
            addView(iconButton("close", "取消添加附件", onCancel), LinearLayout.LayoutParams(dp(44), dp(44)))
        }
        return Pending(view, status)
    }

    fun image(name: String, bitmap: Bitmap?, onPreview: () -> Unit, onRemove: () -> Unit): FrameLayout {
        val frame = FrameLayout(ui.context)
        val image = ImageView(ui.context).apply {
            scaleType = ImageView.ScaleType.CENTER_CROP
            background = rounded(PANEL_INSET, dp(8), BORDER, dp(1))
            bitmap?.let(::setImageBitmap)
            contentDescription = name
            clipToOutline = true
            isClickable = true
            setOnClickListener {
                onPreview()
            }
        }
        frame.addView(image, FrameLayout.LayoutParams(dp(52), dp(52), Gravity.BOTTOM or Gravity.START))
        val remove = label("×", 15, TEXT, true).apply {
            gravity = Gravity.CENTER
            includeFontPadding = false
            background = rounded(PANEL, dp(10), BORDER, dp(1))
            contentDescription = "移除 ${name}"
            setOnClickListener {
                onRemove()
            }
        }
        frame.addView(remove, FrameLayout.LayoutParams(dp(20), dp(20), Gravity.TOP or Gravity.END))
        return frame
    }

    fun document(name: String, onRemove: () -> Unit): LinearLayout {
        val chip = LinearLayout(ui.context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(9), dp(3), dp(7), dp(3))
            background = rounded(PANEL_INSET, dp(8))
        }
        chip.addView(label(name, 10, SUBTLE, translateUi = false).apply {
            maxLines = 1
            ellipsize = android.text.TextUtils.TruncateAt.END
        }, LinearLayout.LayoutParams(dp(150), WRAP))
        chip.addView(label("×", 14, MUTED, true).apply {
            gravity = Gravity.CENTER
            contentDescription = "移除 ${name}"
            setOnClickListener {
                onRemove()
            }
        }, LinearLayout.LayoutParams(dp(22), dp(28)))
        return chip
    }
}
