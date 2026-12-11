package com.sevencnup.devwisp

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.view.View
import android.view.animation.AccelerateDecelerateInterpolator
import android.view.animation.LinearInterpolator

/** Five animated rounded bars matching the shared Web loading indicator. */
internal class LevelBarsView(context: Context, tint: Int) : View(context) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = tint; style = Paint.Style.FILL }
    private val phaseOffsets = floatArrayOf(.5f, .2f, .7f, .35f, .9f)
    private val centers = floatArrayOf(.18f, .34f, .5f, .66f, .82f)
    private val ease = AccelerateDecelerateInterpolator()
    private var animationProgress = 0f
    private val animator = ValueAnimator.ofFloat(0f, 1f).apply {
        duration = CYCLE_MILLIS
        repeatCount = ValueAnimator.INFINITE
        interpolator = LinearInterpolator()
        addUpdateListener {
            animationProgress = it.animatedValue as Float
            invalidate()
        }
    }

    init {
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
    }

    fun setTint(tint: Int) {
        if (paint.color == tint) return
        paint.color = tint
        invalidate()
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        syncAnimation()
    }

    override fun onDetachedFromWindow() {
        stopAnimation()
        super.onDetachedFromWindow()
    }

    override fun onVisibilityChanged(changedView: View, visibility: Int) {
        super.onVisibilityChanged(changedView, visibility)
        syncAnimation()
    }

    override fun onWindowVisibilityChanged(visibility: Int) {
        super.onWindowVisibilityChanged(visibility)
        syncAnimation()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val size = minOf(width, height).toFloat()
        if (size <= 0f) return
        val left = (width - size) / 2f
        val top = (height - size) / 2f
        val barWidth = size * .09f
        val maxBarHeight = size * .6f
        val centerY = top + size * .5f
        for (index in centers.indices) {
            val phase = (animationProgress + phaseOffsets[index]) % 1f
            val scale = levelAt(phase)
            val barHeight = maxBarHeight * scale
            val centerX = left + size * centers[index]
            canvas.drawRoundRect(
                centerX - barWidth / 2f,
                centerY - barHeight / 2f,
                centerX + barWidth / 2f,
                centerY + barHeight / 2f,
                barWidth / 2f,
                barWidth / 2f,
                paint,
            )
        }
    }

    private fun levelAt(phase: Float): Float = when {
        phase < .3f -> lerp(.25f, 1f, ease.getInterpolation(phase / .3f))
        phase < .6f -> lerp(1f, .5f, ease.getInterpolation((phase - .3f) / .3f))
        else -> lerp(.5f, .25f, ease.getInterpolation((phase - .6f) / .4f))
    }

    private fun lerp(start: Float, end: Float, amount: Float) = start + (end - start) * amount

    private fun syncAnimation() {
        if (!isAttachedToWindow || !isShown || !ValueAnimator.areAnimatorsEnabled()) {
            stopAnimation()
            return
        }
        if (!animator.isStarted) animator.start()
    }

    private fun stopAnimation() {
        if (animator.isStarted) animator.cancel()
        animationProgress = 0f
        invalidate()
    }

    private companion object {
        const val CYCLE_MILLIS = 1400L
    }
}
