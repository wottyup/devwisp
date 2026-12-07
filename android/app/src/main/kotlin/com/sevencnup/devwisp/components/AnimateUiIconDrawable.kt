package com.sevencnup.devwisp

import android.animation.ValueAnimator
import android.graphics.Canvas
import android.graphics.drawable.Drawable
import android.graphics.drawable.DrawableWrapper
import android.widget.ImageButton
import android.widget.ImageView

/** Animate the glyph only; the button's background, hit target and click listener stay in place. */
internal class AnimateUiIconDrawable(drawable: Drawable, private val motion: IconMotion) : DrawableWrapper(drawable) {
    private var animator: ValueAnimator? = null
    private var frame = IconMotionFrame()
    private var wasPressed = false

    override fun isStateful() = true

    override fun onStateChange(state: IntArray): Boolean {
        val changed = super.onStateChange(state)
        val pressed = state.contains(android.R.attr.state_pressed) && state.contains(android.R.attr.state_enabled)
        if (pressed && !wasPressed && isVisible && ValueAnimator.areAnimatorsEnabled()) play()
        wasPressed = pressed
        return changed || pressed
    }

    private fun play() {
        animator?.cancel()
        animator = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = motion.durationMillis
            addUpdateListener {
                frame = motion.sample(it.animatedValue as Float)
                invalidateSelf()
            }
            start()
        }
    }

    fun stop() {
        animator?.cancel()
        animator = null
        frame = IconMotionFrame()
        invalidateSelf()
    }

    override fun setVisible(visible: Boolean, restart: Boolean): Boolean {
        if (!visible) stop()
        return super.setVisible(visible, restart)
    }

    override fun draw(canvas: Canvas) {
        val saved = canvas.save()
        val rect = bounds
        canvas.translate(rect.width() * frame.x, rect.height() * frame.y)
        canvas.rotate(frame.rotation, rect.exactCenterX(), rect.exactCenterY())
        canvas.scale(frame.scale, frame.scale, rect.exactCenterX(), rect.exactCenterY())
        super.draw(canvas)
        canvas.restoreToCount(saved)
    }
}

/** Attach only to interface glyphs; supplied photos, file type and engine artwork stay untouched. */
internal fun ImageView.applyAnimateUiIcon(resourceId: Int, pixelArt: Boolean) {
    val name = runCatching { resources.getResourceEntryName(resourceId) }.getOrNull() ?: return
    if (name.startsWith("pixel_") && !pixelArt) return
    val motion = iconMotionForResource(name) ?: return
    val original = drawable ?: return
    setImageDrawable(AnimateUiIconDrawable(original, motion))
    if (this !is ImageButton && !isClickable) isDuplicateParentStateEnabled = true
}

internal fun ImageView.stopAnimateUiIcon() {
    (drawable as? AnimateUiIconDrawable)?.stop()
}
