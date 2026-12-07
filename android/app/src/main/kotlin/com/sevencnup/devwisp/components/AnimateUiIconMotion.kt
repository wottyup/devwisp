package com.sevencnup.devwisp

/** Native adaptations of Animate UI's icon feedback. Distances are fractions of the icon bounds. */
internal data class IconMotionFrame(
    val rotation: Float = 0f,
    val x: Float = 0f,
    val y: Float = 0f,
    val scale: Float = 1f,
)

internal enum class IconMotion(val durationMillis: Long, val frames: List<IconMotionFrame>) {
    PRESS(280, listOf(IconMotionFrame(), IconMotionFrame(scale = .84f), IconMotionFrame())),
    SEARCH(440, listOf(IconMotionFrame(), IconMotionFrame(rotation = 17f),
        IconMotionFrame(rotation = -10f), IconMotionFrame(rotation = 5f), IconMotionFrame())),
    TURN(400, listOf(IconMotionFrame(), IconMotionFrame(rotation = 90f), IconMotionFrame())),
    REFRESH(520, listOf(IconMotionFrame(), IconMotionFrame(rotation = 180f), IconMotionFrame(rotation = 360f))),
    DELETE(420, listOf(IconMotionFrame(), IconMotionFrame(rotation = -12f),
        IconMotionFrame(rotation = 9f), IconMotionFrame())),
    UP(360, listOf(IconMotionFrame(), IconMotionFrame(y = -.16f), IconMotionFrame())),
    DOWN(360, listOf(IconMotionFrame(), IconMotionFrame(y = .16f), IconMotionFrame())),
    LEFT(360, listOf(IconMotionFrame(), IconMotionFrame(x = -.16f), IconMotionFrame())),
    RIGHT(360, listOf(IconMotionFrame(), IconMotionFrame(x = .16f), IconMotionFrame()));

    fun sample(progress: Float): IconMotionFrame {
        val position = progress.coerceIn(0f, 1f) * (frames.size - 1)
        val index = position.toInt().coerceAtMost(frames.size - 2)
        val fraction = position - index
        val from = frames[index]
        val to = frames[index + 1]
        fun between(start: Float, end: Float) = start + (end - start) * fraction
        return IconMotionFrame(between(from.rotation, to.rotation), between(from.x, to.x),
            between(from.y, to.y), between(from.scale, to.scale))
    }
}

/** Exclude engine brands, launchers and file type illustrations from interaction feedback. */
internal fun iconMotionForResource(name: String): IconMotion? {
    if (!name.startsWith("ic_") && !name.startsWith("pixel_")) return null
    if (name.startsWith("ic_brand_") || name.startsWith("ic_launcher_") ||
        name.startsWith("ic_package_") || name.startsWith("pixel_frame_")) return null
    return when {
        "search" in name -> IconMotion.SEARCH
        "refresh" in name || "continue" in name -> IconMotion.REFRESH
        "delete" in name || "trash" in name -> IconMotion.DELETE
        "close" in name || "add" in name || name == "ic_new_chat" -> IconMotion.TURN
        "download" in name || "chevron_down" in name -> IconMotion.DOWN
        "upload" in name || "arrow_up" in name || "chevron_up" in name || "send" in name -> IconMotion.UP
        "back" in name || "chevron_left" in name -> IconMotion.LEFT
        "open" in name || "chevron_right" in name -> IconMotion.RIGHT
        else -> IconMotion.PRESS
    }
}
