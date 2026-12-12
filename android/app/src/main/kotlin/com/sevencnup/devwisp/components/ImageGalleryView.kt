package com.sevencnup.devwisp

import android.annotation.SuppressLint
import android.graphics.Bitmap
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import kotlin.math.abs

/** Gallery controls only. The host owns the image group, requests and bitmap lifetimes. */
internal class ImageGalleryView(
    private val ui: NativeChatUi,
    private val count: Int,
    onPrevious: () -> Unit,
    onNext: () -> Unit,
    onRetry: () -> Unit,
    onClose: () -> Unit,
) : FrameLayout(ui.context) {
    private val image = ImageView(context).apply {
        scaleType = ImageView.ScaleType.FIT_CENTER
        setPadding(ui.dp(8), ui.dp(8), ui.dp(8), ui.dp(8))
        isClickable = true
    }
    private val progress = LevelBarsView(context, ui.TEXT).apply { contentDescription = ui.tr("正在加载图片…") }
    private val failure = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER
        setPadding(ui.dp(12), ui.dp(8), ui.dp(12), ui.dp(4))
        background = ui.rounded(ui.PANEL_INSET, ui.dp(10))
        addView(ui.label("图片无法加载", 12, ui.MUTED).apply { gravity = Gravity.CENTER })
        addView(ui.label("重试加载", 12, ui.ACCENT).apply {
            gravity = Gravity.CENTER
            minHeight = ui.dp(44)
            isFocusable = true
            setOnClickListener { onRetry() }
        })
        visibility = View.GONE
    }
    private val previous = ui.iconButton("chevron_right", "上一张图片", onPrevious).apply { rotation = 180f }
    private val next = ui.iconButton("chevron_right", "下一张图片", onNext)
    private val position = ui.label("", 13, ui.TEXT, translateUi = false).apply {
        gravity = Gravity.CENTER
        accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
    }

    init {
        isFocusableInTouchMode = true
        addView(image, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT).apply {
            topMargin = ui.dp(48)
            if (count > 1) bottomMargin = ui.dp(56)
        })
        addView(progress, LayoutParams(ui.dp(34), ui.dp(34), Gravity.CENTER))
        addView(failure, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT, Gravity.CENTER))
        addView(ui.iconButton("close", "关闭图片", onClose).apply {
            background = ui.rounded(ui.PANEL_INSET, ui.dp(22))
        }, LayoutParams(ui.dp(44), ui.dp(44), Gravity.TOP or Gravity.END).apply {
            topMargin = ui.dp(4); rightMargin = ui.dp(4)
        })
        if (count > 1) {
            val navigation = LinearLayout(context).apply {
                gravity = Gravity.CENTER_VERTICAL
                orientation = LinearLayout.HORIZONTAL
                setPadding(ui.dp(8), ui.dp(4), ui.dp(8), ui.dp(4))
                addView(previous, LinearLayout.LayoutParams(ui.dp(48), ui.dp(48)))
                addView(position, LinearLayout.LayoutParams(0, ui.dp(48), 1f))
                addView(next, LinearLayout.LayoutParams(ui.dp(48), ui.dp(48)))
            }
            addView(navigation, LayoutParams(LayoutParams.MATCH_PARENT, ui.dp(56), Gravity.BOTTOM))
            installSwipe(onPrevious, onNext)
        }
    }

    fun loading(index: Int, name: String, placeholder: Bitmap?) {
        image.setImageBitmap(placeholder)
        image.contentDescription = name.ifBlank { ui.tr("图片") } + " · ${index + 1} / $count"
        position.text = "${index + 1} / $count"
        position.contentDescription = "${ui.tr("图片")} ${index + 1} / $count"
        previous.isEnabled = index > 0
        next.isEnabled = index < count - 1
        previous.alpha = if (previous.isEnabled) 1f else .3f
        next.alpha = if (next.isEnabled) 1f else .3f
        failure.visibility = View.GONE
        progress.visibility = View.VISIBLE
    }

    fun loaded(bitmap: Bitmap?) {
        progress.visibility = View.GONE
        if (bitmap != null) image.setImageBitmap(bitmap)
        failure.visibility = if (bitmap == null) View.VISIBLE else View.GONE
    }

    fun clear() {
        image.setImageDrawable(null)
        progress.visibility = View.GONE
        failure.visibility = View.GONE
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun installSwipe(onPrevious: () -> Unit, onNext: () -> Unit) {
        var startX = 0f
        var startY = 0f
        var singlePointer = false
        image.setOnTouchListener { view, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    startX = event.x
                    startY = event.y
                    singlePointer = true
                }
                MotionEvent.ACTION_POINTER_DOWN, MotionEvent.ACTION_CANCEL -> singlePointer = false
                MotionEvent.ACTION_UP -> {
                    val dx = event.x - startX
                    val dy = event.y - startY
                    if (singlePointer && abs(dx) >= ui.dp(48) && abs(dx) > abs(dy) * 1.4f) {
                        if (dx < 0) onNext() else onPrevious()
                    } else if (singlePointer) view.performClick()
                    singlePointer = false
                }
            }
            true
        }
    }
}
