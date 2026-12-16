package com.sevencnup.devwisp

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.PixelCopy
import android.view.ViewTreeObserver
import android.view.Window
import android.view.WindowInsetsController
import android.widget.FrameLayout

/** Keeps web controls in the safe viewport while extending its rendered edges under system bars. */
internal class BrowserScreenLayout(context: Context, private val window: Window) : FrameLayout(context) {
    var keyboardVisible = false
        set(value) {
            if (field == value) return
            field = value
            invalidate()
        }
    private val handler = Handler(Looper.getMainLooper())
    private val paint = Paint()
    private val edgeColors = arrayOfNulls<Int>(4) // top, bottom, left, right
    private var sampleScheduled = false
    private var sampleDirty = false
    private var copiesPending = 0
    private val sample = Runnable {
        sampleScheduled = false
        if (isAttachedToWindow && window.decorView.hasWindowFocus() && copiesPending == 0) {
            sampleDirty = false
            sampleEdges()
        }
    }
    private val drawListener = ViewTreeObserver.OnDrawListener {
        sampleDirty = true
        scheduleSample()
    }

    private fun scheduleSample() {
        if (sampleDirty && !sampleScheduled && copiesPending == 0 && isAttachedToWindow &&
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            sampleScheduled = true
            handler.postDelayed(sample, 120L)
        }
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        viewTreeObserver.addOnDrawListener(drawListener)
    }

    override fun onWindowFocusChanged(hasWindowFocus: Boolean) {
        super.onWindowFocusChanged(hasWindowFocus)
        if (hasWindowFocus) invalidate()
    }

    override fun onDetachedFromWindow() {
        viewTreeObserver.removeOnDrawListener(drawListener)
        handler.removeCallbacks(sample)
        sampleScheduled = false
        sampleDirty = false
        edgeColors.fill(null)
        super.onDetachedFromWindow()
    }

    private fun contentBounds() = Rect(paddingLeft, paddingTop, width - paddingRight, height - paddingBottom)

    override fun dispatchDraw(canvas: Canvas) {
        // A WebView's hardware drawing functor must only be drawn once per frame. Replaying it
        // under stretched transforms can crash Chromium's Vulkan renderer during rotation.
        super.dispatchDraw(canvas)
        val bounds = contentBounds()
        if (bounds.isEmpty) return
        fun edge(index: Int, left: Int, top: Int, right: Int, bottom: Int) {
            if (right <= left || bottom <= top) return
            paint.color = edgeColors[index] ?: return
            canvas.drawRect(left.toFloat(), top.toFloat(), right.toFloat(), bottom.toFloat(), paint)
        }
        edge(0, 0, 0, width, bounds.top)
        edge(2, 0, bounds.top, bounds.left, bounds.bottom)
        edge(3, bounds.right, bounds.top, width, bounds.bottom)
        if (!keyboardVisible) edge(1, 0, bounds.bottom, width, height)
    }

    // Prefer the edge's background over isolated text, button borders or scrollbars. Quantized
    // colors keep antialiasing from splitting an otherwise dominant background into tiny groups.
    private fun backgroundColor(pixels: Bitmap): Int {
        val colors = IntArray(pixels.width * pixels.height)
        pixels.getPixels(colors, 0, pixels.width, 0, 0, pixels.width, pixels.height)
        fun bucket(color: Int) = (Color.red(color) shr 4 shl 8) or
            (Color.green(color) shr 4 shl 4) or (Color.blue(color) shr 4)
        val winner = colors.groupBy(::bucket).maxBy { it.value.size }.value
        return Color.rgb(winner.sumOf(Color::red) / winner.size,
            winner.sumOf(Color::green) / winner.size, winner.sumOf(Color::blue) / winner.size)
    }

    private fun sampleEdges() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return
        val bounds = contentBounds()
        if (bounds.isEmpty) return
        val location = IntArray(2)
        getLocationInWindow(location)
        fun copy(index: Int, source: Rect, horizontal: Boolean, appearance: Int = 0) {
            val pixels = Bitmap.createBitmap(if (horizontal) 128 else 1, if (horizontal) 1 else 128, Bitmap.Config.ARGB_8888)
            source.offset(location[0], location[1])
            copiesPending++
            try {
                PixelCopy.request(window, source, pixels, { result ->
                    copiesPending--
                    if (result == PixelCopy.SUCCESS && isAttachedToWindow && window.decorView.hasWindowFocus() &&
                        bounds == contentBounds() && !(keyboardVisible && index == 1)) {
                        val color = backgroundColor(pixels)
                        pixels.recycle()
                        if (appearance != 0) {
                            val brightness = .2126 * Color.red(color) + .7152 * Color.green(color) + .0722 * Color.blue(color)
                            val desired = if (brightness > 160) appearance else 0
                            val controller = window.insetsController
                            if (controller != null && (controller.systemBarsAppearance and appearance) != desired) {
                                controller.setSystemBarsAppearance(desired, appearance)
                            }
                        }
                        if (edgeColors[index] != color) {
                            edgeColors[index] = color
                            invalidate()
                        }
                    } else {
                        pixels.recycle()
                        // An in-flight copy must not paint an old orientation or keyboard layout.
                        if (isAttachedToWindow && bounds != contentBounds()) invalidate()
                    }
                    // A frame drawn during PixelCopy must get another sample. In particular,
                    // the last IME/rotation frame can otherwise leave the previous layout's color.
                    scheduleSample()
                }, handler)
            } catch (_: IllegalArgumentException) {
                copiesPending--
                pixels.recycle()
            }
        }
        if (paddingTop > 0) copy(0, Rect(bounds.left, bounds.top, bounds.right, bounds.top + 1), true,
            WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS)
        if (!keyboardVisible && paddingBottom > 0) copy(1, Rect(bounds.left, bounds.bottom - 1, bounds.right, bounds.bottom), true,
            WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS)
        if (paddingLeft > 0) copy(2, Rect(bounds.left, bounds.top, bounds.left + 1, bounds.bottom), false)
        if (paddingRight > 0) copy(3, Rect(bounds.right - 1, bounds.top, bounds.right, bounds.bottom), false)
    }
}
