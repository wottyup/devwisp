package com.sevencnup.devwisp

import com.google.zxing.client.android.Intents
import com.google.zxing.integration.android.IntentIntegrator
import com.google.zxing.BarcodeFormat
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.LuminanceSource
import com.google.zxing.MultiFormatReader
import com.google.zxing.RGBLuminanceSource
import com.google.zxing.common.HybridBinarizer

import android.animation.ValueAnimator
import android.Manifest
import android.app.Activity
import android.app.Dialog
import android.app.DownloadManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.res.ColorStateList
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.ColorFilter
import android.graphics.Paint
import android.graphics.PaintFlagsDrawFilter
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Outline
import android.graphics.Rect
import android.graphics.RadialGradient
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.LayerDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.provider.OpenableColumns
import android.text.InputType
import android.text.Layout
import android.text.Selection
import android.text.Spannable
import android.text.SpannableString
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.method.LinkMovementMethod
import android.text.StaticLayout
import android.text.TextDirectionHeuristics
import android.text.style.BackgroundColorSpan
import android.text.style.ForegroundColorSpan
import android.text.style.StyleSpan
import android.text.style.URLSpan
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.ViewConfiguration
import android.view.ViewOutlineProvider
import android.view.VelocityTracker
import android.view.WindowInsets
import android.view.WindowInsetsAnimation
import android.view.Window
import android.view.WindowManager
import android.view.accessibility.AccessibilityNodeInfo
import android.view.animation.DecelerateInterpolator
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import android.view.inputmethod.InputConnectionWrapper
import android.view.inputmethod.InputMethodManager
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.PopupWindow
import android.widget.ProgressBar
import android.widget.SeekBar
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import android.util.LruCache
import android.util.Patterns
import android.text.util.Linkify
import android.webkit.SslErrorHandler
import android.webkit.CookieManager
import android.webkit.URLUtil
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceError
import android.webkit.ValueCallback
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import io.noties.markwon.Markwon
import io.noties.markwon.AbstractMarkwonPlugin
import io.noties.markwon.core.MarkwonTheme
import io.noties.markwon.linkify.LinkifyPlugin
import io.noties.markwon.ext.tables.TablePlugin
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.lang.ref.WeakReference
import java.security.MessageDigest
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import java.util.Calendar
import java.util.UUID
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.zip.GZIPInputStream
import java.util.zip.GZIPOutputStream
import kotlin.math.max
import kotlin.math.abs
import kotlin.math.min
import kotlin.math.ceil
import kotlin.math.roundToInt

private data class TextDocumentAttachmentPreview(
    val name: String,
    val content: String,
    val characterCount: Int,
)

private data class ParsedUserMessageText(
    val visibleText: String,
    val documentAttachments: List<TextDocumentAttachmentPreview>,
)

private data class WorkspaceUploadTarget(
    val destination: String,
    val cwd: String?,
    val connectionGeneration: Long,
    val endpoint: String,
    val token: String,
    val refresh: (String) -> Unit,
)

private class PixelFrameNineSliceDrawable(
    private val bitmap: Bitmap,
    private val sourceCornerWidth: Int,
    private val sourceCornerHeight: Int,
    private val targetCornerSize: Int,
) : Drawable() {
    private val paint = Paint().apply {
        isAntiAlias = false
        isFilterBitmap = false
    }
    private val sourceRects = Array(9) { Rect() }
    private val destinationRects = Array(9) { Rect() }
    private val destinationX = IntArray(4)
    private val destinationY = IntArray(4)
    private var drawableAlpha = 255
    private var drawableColorFilter: ColorFilter? = null
    private val sourceX = intArrayOf(0, sourceCornerWidth.coerceIn(1, bitmap.width / 2), bitmap.width - sourceCornerWidth.coerceIn(1, bitmap.width / 2), bitmap.width)
    private val sourceY = intArrayOf(0, sourceCornerHeight.coerceIn(1, bitmap.height / 2), bitmap.height - sourceCornerHeight.coerceIn(1, bitmap.height / 2), bitmap.height)

    init {
        var index = 0
        for (row in 0..2) for (column in 0..2) {
            sourceRects[index++].set(sourceX[column], sourceY[row], sourceX[column + 1], sourceY[row + 1])
        }
    }

    override fun draw(canvas: Canvas) {
        val area = bounds
        if (area.isEmpty) return
        val horizontalInset = min(targetCornerSize, area.width() / 2)
        val verticalInset = min(targetCornerSize, area.height() / 2)
        destinationX[0] = area.left
        destinationX[1] = area.left + horizontalInset
        destinationX[2] = area.right - horizontalInset
        destinationX[3] = area.right
        destinationY[0] = area.top
        destinationY[1] = area.top + verticalInset
        destinationY[2] = area.bottom - verticalInset
        destinationY[3] = area.bottom
        paint.alpha = drawableAlpha
        paint.colorFilter = drawableColorFilter
        var index = 0
        for (row in 0..2) for (column in 0..2) {
            val source = sourceRects[index]
            val destination = destinationRects[index++]
            destination.set(destinationX[column], destinationY[row], destinationX[column + 1], destinationY[row + 1])
            if (!source.isEmpty && !destination.isEmpty) canvas.drawBitmap(bitmap, source, destination, paint)
        }
    }

    override fun setAlpha(alpha: Int) {
        drawableAlpha = alpha.coerceIn(0, 255)
        invalidateSelf()
    }

    override fun setColorFilter(colorFilter: ColorFilter?) {
        drawableColorFilter = colorFilter
        invalidateSelf()
    }

    override fun getConstantState(): Drawable.ConstantState = PixelFrameNineSliceConstantState(
        bitmap,
        sourceCornerWidth,
        sourceCornerHeight,
        targetCornerSize,
    )

    @Deprecated("Deprecated in Android graphics API")
    override fun getOpacity(): Int = PixelFormat.TRANSLUCENT
}

private class PixelFrameNineSliceConstantState(
    private val bitmap: Bitmap,
    private val sourceCornerWidth: Int,
    private val sourceCornerHeight: Int,
    private val targetCornerSize: Int,
) : Drawable.ConstantState() {
    override fun newDrawable(): Drawable = PixelFrameNineSliceDrawable(
        bitmap,
        sourceCornerWidth,
        sourceCornerHeight,
        targetCornerSize,
    )

    override fun getChangingConfigurations(): Int = 0
}

private class LollipopSystemBarsDrawable(
    private val contentColor: Int,
    private val statusBarColor: Int,
    private val navigationBarColor: Int,
    private val statusBarHeight: () -> Int,
    private val navigationBarHeight: () -> Int,
) : Drawable() {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private var drawableAlpha = 255
    private var drawableColorFilter: ColorFilter? = null

    override fun draw(canvas: Canvas) {
        val area = bounds
        paint.colorFilter = drawableColorFilter
        paint.color = contentColor
        paint.alpha = Color.alpha(contentColor) * drawableAlpha / 255
        canvas.drawRect(area, paint)

        val top = statusBarHeight().coerceIn(0, area.height())
        if (top > 0) {
            paint.color = statusBarColor
            paint.alpha = Color.alpha(statusBarColor) * drawableAlpha / 255
            canvas.drawRect(area.left.toFloat(), area.top.toFloat(), area.right.toFloat(), area.top + top.toFloat(), paint)
        }
        val bottom = navigationBarHeight().coerceIn(0, (area.height() - top).coerceAtLeast(0))
        if (bottom > 0) {
            paint.color = navigationBarColor
            paint.alpha = Color.alpha(navigationBarColor) * drawableAlpha / 255
            canvas.drawRect(area.left.toFloat(), area.bottom - bottom.toFloat(), area.right.toFloat(), area.bottom.toFloat(), paint)
        }
    }

    override fun setAlpha(alpha: Int) {
        drawableAlpha = alpha.coerceIn(0, 255)
        invalidateSelf()
    }

    override fun setColorFilter(colorFilter: ColorFilter?) {
        drawableColorFilter = colorFilter
        invalidateSelf()
    }

    @Deprecated("Deprecated in Java")
    override fun getOpacity(): Int = PixelFormat.OPAQUE
}

private class ThemeWallpaperDrawable(
    private val bitmap: Bitmap,
    private val baseColor: Int,
    imageOpacity: Float,
    private val cornerRadius: Float = 0f,
    private val strokeColor: Int? = null,
    private val strokeWidth: Float = 0f,
    private val viewportWidth: Float = 0f,
    private val viewportHeight: Float = 0f,
    viewportOffsetX: Float = 0f,
    viewportOffsetY: Float = 0f,
) : Drawable() {
    private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val imagePaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private val strokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
    private var imageOpacity = imageOpacity.coerceIn(0f, 1f)
    private var drawableAlpha = 255
    private var colorFilter: ColorFilter? = null
    private var viewportOffsetX = viewportOffsetX
    private var viewportOffsetY = viewportOffsetY

    override fun draw(canvas: Canvas) {
        val rect = RectF(bounds)
        if (rect.isEmpty) return
        val checkpoint = canvas.save()
        if (cornerRadius > 0f) {
            val clip = Path().apply { addRoundRect(rect, cornerRadius, cornerRadius, Path.Direction.CW) }
            canvas.clipPath(clip)
        }

        fillPaint.color = baseColor
        fillPaint.alpha = Color.alpha(baseColor) * drawableAlpha / 255
        fillPaint.colorFilter = colorFilter
        canvas.drawRect(rect, fillPaint)

        val renderWidth = viewportWidth.takeIf { it > 0f } ?: rect.width()
        val renderHeight = viewportHeight.takeIf { it > 0f } ?: rect.height()
        val scale = maxOf(renderWidth / bitmap.width, renderHeight / bitmap.height)
        val imageWidth = bitmap.width * scale
        val imageHeight = bitmap.height * scale
        val centerX = renderWidth / 2f - viewportOffsetX
        val centerY = renderHeight / 2f - viewportOffsetY
        val imageRect = RectF(
            centerX - imageWidth / 2f,
            centerY - imageHeight / 2f,
            centerX + imageWidth / 2f,
            centerY + imageHeight / 2f,
        )
        imagePaint.alpha = (255f * imageOpacity * drawableAlpha / 255f).roundToInt()
        imagePaint.colorFilter = colorFilter
        canvas.drawBitmap(bitmap, null, imageRect, imagePaint)
        canvas.restoreToCount(checkpoint)

        if (strokeColor != null && strokeWidth > 0f) {
            strokePaint.color = strokeColor
            strokePaint.alpha = drawableAlpha
            strokePaint.strokeWidth = strokeWidth
            strokePaint.colorFilter = colorFilter
            val inset = strokeWidth / 2f
            val strokeRect = RectF(rect).apply { inset(inset, inset) }
            if (cornerRadius > 0f) {
                canvas.drawRoundRect(strokeRect, (cornerRadius - inset).coerceAtLeast(0f), (cornerRadius - inset).coerceAtLeast(0f), strokePaint)
            } else canvas.drawRect(strokeRect, strokePaint)
        }
    }

    fun setImageOpacity(value: Float) {
        imageOpacity = value.coerceIn(0f, 1f)
        invalidateSelf()
    }

    fun setViewportOffset(x: Float, y: Float) {
        viewportOffsetX = x
        viewportOffsetY = y
        invalidateSelf()
    }

    override fun setAlpha(alpha: Int) {
        drawableAlpha = alpha.coerceIn(0, 255)
        invalidateSelf()
    }

    override fun setColorFilter(filter: ColorFilter?) {
        colorFilter = filter
        invalidateSelf()
    }

    @Deprecated("Deprecated in Android graphics API")
    override fun getOpacity(): Int = if (drawableAlpha == 255 && Color.alpha(baseColor) == 255) PixelFormat.OPAQUE else PixelFormat.TRANSLUCENT
}

private class ComposerGlassDrawable(
    private val fillColors: IntArray,
    private val highlightColor: Int,
    private val borderColor: Int,
    private val cornerRadius: Float,
    private val sheenStrength: Float,
) : Drawable() {
    private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val highlightPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val reflectionPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val borderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
    private val rect = RectF()
    private val borderRect = RectF()
    private val clipPath = Path()
    private var borderInset = 0f
    private var drawableAlpha = 255
    private var colorFilter: ColorFilter? = null

    override fun onBoundsChange(bounds: Rect) {
        rect.set(bounds)
        clipPath.reset()
        if (rect.isEmpty) return
        clipPath.addRoundRect(rect, cornerRadius, cornerRadius, Path.Direction.CW)
        fillPaint.shader = LinearGradient(
            rect.left, rect.top, rect.right, rect.bottom,
            fillColors, null, Shader.TileMode.CLAMP,
        )
        highlightPaint.shader = RadialGradient(
            rect.left + rect.width() * .46f, rect.top - rect.height() * .08f,
            max(rect.width() * .76f, rect.height() * .65f),
            intArrayOf(withAlpha(highlightColor, sheenStrength), withAlpha(highlightColor, sheenStrength * .32f), Color.TRANSPARENT),
            floatArrayOf(0f, .56f, 1f), Shader.TileMode.CLAMP,
        )
        reflectionPaint.shader = LinearGradient(
            rect.left, rect.top, rect.right, rect.top + rect.height() * .34f,
            intArrayOf(withAlpha(highlightColor, sheenStrength * .6f), withAlpha(highlightColor, sheenStrength * .15f), Color.TRANSPARENT),
            floatArrayOf(0f, .35f, 1f), Shader.TileMode.CLAMP,
        )
        val strokeWidth = (cornerRadius / 27f).coerceAtLeast(1f)
        borderInset = strokeWidth / 2f
        borderRect.set(rect)
        borderRect.inset(borderInset, borderInset)
        borderPaint.strokeWidth = strokeWidth
    }

    override fun draw(canvas: Canvas) {
        if (rect.isEmpty) return
        fillPaint.alpha = drawableAlpha
        fillPaint.colorFilter = colorFilter
        canvas.drawRoundRect(rect, cornerRadius, cornerRadius, fillPaint)

        val checkpoint = canvas.save()
        canvas.clipPath(clipPath)
        highlightPaint.alpha = drawableAlpha
        highlightPaint.colorFilter = colorFilter
        canvas.drawRect(rect, highlightPaint)

        reflectionPaint.alpha = drawableAlpha
        reflectionPaint.colorFilter = colorFilter
        canvas.drawRoundRect(rect, cornerRadius, cornerRadius, reflectionPaint)
        canvas.restoreToCount(checkpoint)

        borderPaint.color = borderColor
        borderPaint.alpha = (Color.alpha(borderColor) * drawableAlpha / 255f).roundToInt()
        borderPaint.colorFilter = colorFilter
        canvas.drawRoundRect(borderRect, cornerRadius - borderInset, cornerRadius - borderInset, borderPaint)
    }

    override fun setAlpha(alpha: Int) {
        drawableAlpha = alpha.coerceIn(0, 255)
        invalidateSelf()
    }

    override fun setColorFilter(filter: ColorFilter?) {
        colorFilter = filter
        invalidateSelf()
    }

    @Deprecated("Deprecated in Android graphics API")
    override fun getOpacity(): Int = PixelFormat.TRANSLUCENT

    override fun getOutline(outline: Outline) {
        outline.setRoundRect(bounds, cornerRadius)
        outline.alpha = .92f
    }

    private fun withAlpha(color: Int, fraction: Float): Int = Color.argb(
        (Color.alpha(color) * fraction).roundToInt().coerceIn(0, 255),
        Color.red(color), Color.green(color), Color.blue(color),
    )
}

private class ComposerGlowDrawable(
    private val color: Int,
    private val cornerRadius: Float,
    private val centerOpacity: Float,
) : Drawable() {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val rect = RectF()
    private val clipPath = Path()
    private var drawableAlpha = 0

    fun currentIntensity(): Float = drawableAlpha / 255f

    fun setIntensity(value: Float) {
        val nextAlpha = (value.coerceIn(0f, 1f) * 255).roundToInt()
        if (drawableAlpha == nextAlpha) return
        drawableAlpha = nextAlpha
        invalidateSelf()
    }

    override fun onBoundsChange(bounds: Rect) {
        rect.set(bounds)
        clipPath.reset()
        if (rect.isEmpty) return
        clipPath.addRoundRect(rect, cornerRadius, cornerRadius, Path.Direction.CW)
        paint.shader = RadialGradient(
            rect.centerX(), rect.top, max(rect.width() * .92f, rect.height() * 1.15f),
            intArrayOf(withAlpha(color, centerOpacity), withAlpha(color, centerOpacity * .44f), Color.TRANSPARENT),
            floatArrayOf(0f, .43f, 1f), Shader.TileMode.CLAMP,
        )
    }

    override fun draw(canvas: Canvas) {
        if (rect.isEmpty || drawableAlpha == 0) return
        val checkpoint = canvas.save()
        canvas.clipPath(clipPath)
        paint.alpha = drawableAlpha
        canvas.drawRect(rect, paint)
        canvas.restoreToCount(checkpoint)
    }

    override fun setAlpha(alpha: Int) {
        val nextAlpha = alpha.coerceIn(0, 255)
        if (drawableAlpha == nextAlpha) return
        drawableAlpha = nextAlpha
        invalidateSelf()
    }

    override fun setColorFilter(filter: ColorFilter?) {
        paint.colorFilter = filter
        invalidateSelf()
    }

    @Deprecated("Deprecated in Android graphics API")
    override fun getOpacity(): Int = PixelFormat.TRANSLUCENT

    private fun withAlpha(color: Int, fraction: Float): Int = Color.argb(
        (Color.alpha(color) * fraction).roundToInt().coerceIn(0, 255),
        Color.red(color), Color.green(color), Color.blue(color),
    )
}

class MainActivity : Activity() {
    // The legacy-theme key remains "lollipop" for preference compatibility, but
    // its appearance now follows Android 2.3 Gingerbread rather than Material.
    private val PIXEL_BACKGROUND = Color.rgb(7, 15, 28)
    private val PIXEL_PANEL = Color.rgb(15, 27, 43)
    private val PIXEL_PANEL_INSET = Color.rgb(34, 50, 70)
    private val PIXEL_BORDER = Color.rgb(102, 121, 146)
    private val PIXEL_BORDER_LIGHT = Color.rgb(224, 222, 207)
    private val PIXEL_BORDER_SHADOW = Color.rgb(53, 68, 88)
    private val PIXEL_TEXT = Color.rgb(244, 240, 225)
    private val PIXEL_CREAM = Color.rgb(244, 232, 203)
    private val PIXEL_INK = Color.rgb(20, 30, 43)
    private val PIXEL_BLUE = Color.rgb(29, 136, 238)
    private val PIXEL_GREEN = Color.rgb(74, 203, 111)
    private val PIXEL_RED = Color.rgb(236, 91, 91)
    private val pixelFrameBitmapCache = mutableMapOf<Int, Bitmap>()
    private val pixelIconResourceIds = setOf(
        R.drawable.pixel_about, R.drawable.pixel_chat, R.drawable.pixel_check,
        R.drawable.pixel_connection, R.drawable.pixel_delete, R.drawable.pixel_display,
        R.drawable.pixel_edit, R.drawable.pixel_file_add, R.drawable.pixel_folder,
        R.drawable.pixel_language, R.drawable.pixel_match, R.drawable.pixel_notifications,
        R.drawable.pixel_pause, R.drawable.pixel_refresh, R.drawable.pixel_search,
        R.drawable.pixel_send, R.drawable.pixel_settings, R.drawable.pixel_terminal,
        R.drawable.pixel_theme,
    )
    private val pixelTypeface: Typeface by lazy(LazyThreadSafetyMode.NONE) {
        runCatching {
            val assetPath = "fonts/FusionPixel12pxProportionalZhHans.ttf"
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val pixelFont = android.graphics.fonts.Font.Builder(assets, assetPath)
                    .setWeight(android.graphics.fonts.FontStyle.FONT_WEIGHT_NORMAL)
                    .build()
                val pixelFamily = android.graphics.fonts.FontFamily.Builder(pixelFont).build()
                Typeface.CustomFallbackBuilder(pixelFamily)
                    .setSystemFallback("sans-serif")
                    .setStyle(android.graphics.fonts.FontStyle(
                        android.graphics.fonts.FontStyle.FONT_WEIGHT_NORMAL,
                        android.graphics.fonts.FontStyle.FONT_SLANT_UPRIGHT,
                    ))
                    .build()
            } else Typeface.createFromAsset(assets, assetPath)
        }.getOrElse { Typeface.create("sans-serif", Typeface.NORMAL) }
    }
    private val pixelTheme get() = themeName == "pixel"
    private val retroTheme get() = themeName == "lollipop" || pixelTheme
    private val LOLLIPOP_PRIMARY: Int get() = if (pixelTheme) PIXEL_BLUE else Color.rgb(160, 171, 174)
    private val LOLLIPOP_PRIMARY_DARK: Int get() = if (pixelTheme) PIXEL_BACKGROUND else Color.rgb(185, 185, 185)
    private val LOLLIPOP_PRIMARY_LIGHT: Int get() = if (pixelTheme) PIXEL_PANEL_INSET else Color.rgb(48, 60, 68)
    private val LOLLIPOP_TEXT_SECONDARY: Int get() = if (pixelTheme) Color.rgb(190, 201, 216) else Color.rgb(184, 190, 188)
    private val ANDROID1_TITLE_TEXT: Int get() = if (pixelTheme) PIXEL_TEXT else Color.rgb(28, 28, 28)
    private val ANDROID1_ADDED_COLOR: Int get() = if (pixelTheme) PIXEL_GREEN else Color.rgb(145, 151, 111)
    private val ANDROID1_DELETED_COLOR: Int get() = if (pixelTheme) PIXEL_RED else Color.rgb(177, 99, 92)
    private val android1Typeface: Typeface by lazy {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) runCatching {
            val regular = android.graphics.fonts.Font.Builder(assets, "fonts/DroidSans.ttf")
                .setWeight(android.graphics.fonts.FontStyle.FONT_WEIGHT_NORMAL)
                .build()
            val bold = android.graphics.fonts.Font.Builder(assets, "fonts/DroidSans-Bold.ttf")
                .setWeight(android.graphics.fonts.FontStyle.FONT_WEIGHT_BOLD)
                .build()
            val latin = android.graphics.fonts.FontFamily.Builder(regular).addFont(bold).build()
            val cjkFont = android.graphics.fonts.Font.Builder(assets, "fonts/DroidSansFallback.ttf").build()
            val cjk = android.graphics.fonts.FontFamily.Builder(cjkFont).build()
            Typeface.CustomFallbackBuilder(latin)
                .addCustomFallback(cjk)
                .setSystemFallback("sans-serif")
                .setStyle(android.graphics.fonts.FontStyle(
                    android.graphics.fonts.FontStyle.FONT_WEIGHT_NORMAL,
                    android.graphics.fonts.FontStyle.FONT_SLANT_UPRIGHT,
                ))
                .build()
        }.getOrElse { Typeface.createFromAsset(assets, "fonts/DroidSans.ttf") }
        else Typeface.createFromAsset(assets, "fonts/DroidSans.ttf")
    }
    private val android1BoldTypeface: Typeface by lazy {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) Typeface.create(android1Typeface, Typeface.BOLD)
        else Typeface.createFromAsset(assets, "fonts/DroidSans-Bold.ttf")
    }
    private val prefs by lazy { getSharedPreferences(PREFS, MODE_PRIVATE) }
    private val connectionChatSelections by lazy {
        ConnectionChatSelections(
            read = { key -> prefs.getString(key, null) },
            write = { values ->
                val editor = prefs.edit()
                values.forEach { (key, value) -> editor.putString(key, value) }
                editor.apply()
            },
        )
    }
    private val themeName: String get() = (prefs.getString(KEY_THEME, if (prefs.getBoolean(KEY_LIGHT_THEME, false)) "light" else "dark") ?: "dark")
        .let { if (it == "oreo" || it == "gingerbread" || it == "android23") "lollipop" else it }
    private val lightTheme get() = when (themeName) {
        "light", "warm" -> true
        "pixel" -> false
        "custom" -> Color.luminance(parseThemeColor(KEY_CUSTOM_BACKGROUND, DEFAULT_CUSTOM_BACKGROUND)) > .46f
        else -> false
    }
    private val DARK: Int get() = when (themeName) {
        "light" -> Color.rgb(247, 248, 250)
        "warm" -> Color.rgb(247, 240, 230)
        "lollipop" -> Color.rgb(19, 22, 23)
        "pixel" -> PIXEL_BACKGROUND
        "custom" -> parseThemeColor(KEY_CUSTOM_BACKGROUND, DEFAULT_CUSTOM_BACKGROUND)
        else -> Color.rgb(16, 17, 20)
    }
    private val PANEL: Int get() = when (themeName) {
        "warm" -> Color.rgb(255, 250, 243)
        "lollipop" -> Color.rgb(29, 33, 34)
        "pixel" -> PIXEL_PANEL
        "custom" -> colorWithAlpha(parseThemeColor(KEY_CUSTOM_BACKGROUND, DEFAULT_CUSTOM_BACKGROUND), .9f)
        else -> if (lightTheme) Color.rgb(255, 255, 255) else Color.rgb(23, 25, 30)
    }
    private val OPAQUE_PANEL: Int get() = when (themeName) {
        "custom" -> parseThemeColor(KEY_CUSTOM_BACKGROUND, DEFAULT_CUSTOM_BACKGROUND)
        else -> PANEL
    }
    private val PANEL_INSET: Int get() = when (themeName) {
        "warm" -> Color.rgb(241, 231, 216)
        "lollipop" -> Color.rgb(39, 44, 45)
        "pixel" -> PIXEL_PANEL_INSET
        "custom" -> colorWithAlpha(parseThemeColor(KEY_CUSTOM_BACKGROUND, DEFAULT_CUSTOM_BACKGROUND), .78f)
        else -> if (lightTheme) Color.rgb(241, 243, 246) else Color.rgb(30, 32, 38)
    }
    private val BORDER: Int get() = when (themeName) {
        "warm" -> Color.rgb(225, 211, 194)
        "lollipop" -> Color.rgb(73, 79, 80)
        "pixel" -> PIXEL_BORDER
        "custom" -> colorWithAlpha(parseThemeColor(KEY_CUSTOM_TEXT, DEFAULT_CUSTOM_TEXT), .3f)
        else -> if (lightTheme) Color.rgb(213, 217, 224) else Color.rgb(52, 55, 63)
    }
    private val USER_BUBBLE: Int get() = when (themeName) {
        "warm" -> Color.rgb(240, 226, 208)
        "lollipop" -> Color.rgb(39, 51, 59)
        "pixel" -> Color.rgb(35, 55, 80)
        "custom" -> colorWithAlpha(parseThemeColor(KEY_CUSTOM_BACKGROUND, DEFAULT_CUSTOM_BACKGROUND), .68f)
        else -> if (lightTheme) Color.rgb(232, 236, 244) else Color.rgb(29, 31, 37)
    }
    private val TEXT: Int get() = when (themeName) {
        "warm" -> Color.rgb(66, 53, 40)
        "lollipop" -> Color.rgb(237, 239, 236)
        "pixel" -> PIXEL_TEXT
        "custom" -> parseThemeColor(KEY_CUSTOM_TEXT, DEFAULT_CUSTOM_TEXT)
        else -> if (lightTheme) Color.rgb(35, 38, 43) else Color.rgb(239, 241, 246)
    }
    private val SUBTLE: Int get() = when (themeName) {
        "warm" -> Color.rgb(109, 91, 71)
        "lollipop" -> Color.rgb(190, 195, 193)
        "pixel" -> Color.rgb(199, 207, 220)
        "custom" -> colorWithAlpha(parseThemeColor(KEY_CUSTOM_TEXT, DEFAULT_CUSTOM_TEXT), .84f)
        else -> if (lightTheme) Color.rgb(77, 83, 93) else Color.rgb(194, 198, 208)
    }
    private val MUTED: Int get() = when (themeName) {
        "warm" -> Color.rgb(139, 121, 100)
        "lollipop" -> Color.rgb(142, 149, 147)
        "pixel" -> Color.rgb(154, 169, 189)
        "custom" -> colorWithAlpha(parseThemeColor(KEY_CUSTOM_TEXT, DEFAULT_CUSTOM_TEXT), .64f)
        else -> if (lightTheme) Color.rgb(105, 112, 123) else Color.rgb(139, 145, 156)
    }
    private val ACCENT: Int get() = when {
        currentMode == ChatEngines.ANTIGRAVITY -> brandIconTint(ChatEngines.ANTIGRAVITY)
        currentMode == ChatEngines.DEEPSEEK -> brandIconTint(ChatEngines.DEEPSEEK)
        currentMode == "claude-code" -> if (lightTheme) Color.rgb(205, 102, 67) else Color.rgb(240, 141, 108)
        themeName == "lollipop" -> Color.rgb(111, 157, 197)
        pixelTheme -> PIXEL_BLUE
        themeName == "warm" -> Color.rgb(146, 114, 83)
        themeName == "custom" -> parseThemeColor(KEY_CUSTOM_TEXT, DEFAULT_CUSTOM_TEXT)
        lightTheme -> Color.rgb(75, 96, 157)
        else -> Color.rgb(170, 186, 255)
    }
    private val CODEX_MODE_ACCENT: Int get() = if (themeName == "lollipop") Color.rgb(111, 157, 197) else if (pixelTheme) PIXEL_BLUE else if (lightTheme) Color.rgb(57, 75, 132) else Color.rgb(199, 208, 255)
    private val CODEX_MODE_ACCENT_FOREGROUND: Int get() = when (themeName) {
        "lollipop" -> Color.rgb(28, 31, 33)
        "pixel" -> Color.WHITE
        else -> if (lightTheme) Color.WHITE else Color.rgb(24, 27, 37)
    }
    private val ACCENT_WARM: Int get() = if (lightTheme) Color.rgb(205, 102, 67) else Color.rgb(240, 141, 108)
    private val CLAUDE_MODE_ACCENT = Color.rgb(238, 140, 109)
    private val DARK_THEME_CODEX_ACCENT = Color.rgb(170, 186, 255)
    private val DARK_THEME_CLAUDE_ACCENT = Color.rgb(240, 141, 108)
    private val CODEX_USER_MESSAGE_FILL: Int get() = when (themeName) {
        "lollipop" -> Color.rgb(43, 56, 65)
        "pixel" -> Color.rgb(37, 61, 89)
        else -> Color.rgb(159, 166, 203)
    }
    private val CLAUDE_USER_MESSAGE_FILL = Color.rgb(110, 69, 57)
    private val CODEX_USER_MESSAGE_TEXT: Int get() = when (themeName) {
        "lollipop" -> Color.rgb(230, 235, 238)
        "pixel" -> PIXEL_TEXT
        else -> Color.rgb(24, 27, 37)
    }
    private val CLAUDE_USER_MESSAGE_TEXT = Color.WHITE
    private val CLAUDE_USER_MESSAGE_SURFACE: Int get() = if (retroTheme) Color.rgb(75, 48, 39) else CLAUDE_USER_MESSAGE_FILL
    private val CLAUDE_USER_MESSAGE_FOREGROUND: Int get() = if (retroTheme) Color.rgb(255, 224, 209) else CLAUDE_USER_MESSAGE_TEXT
    private val USER_MESSAGE_SURFACE: Int get() = when (currentMode) {
        ChatEngines.ANTIGRAVITY -> if (lightTheme) Color.rgb(220, 235, 255) else Color.rgb(37, 66, 100)
        ChatEngines.DEEPSEEK -> if (pixelTheme) Color.rgb(38, 75, 126) else Color.rgb(172, 195, 255)
        "claude-code" -> CLAUDE_USER_MESSAGE_SURFACE
        else -> CODEX_USER_MESSAGE_FILL
    }
    private val USER_MESSAGE_FOREGROUND: Int get() = when (currentMode) {
        ChatEngines.ANTIGRAVITY -> if (lightTheme) Color.rgb(24, 42, 66) else Color.rgb(228, 239, 255)
        ChatEngines.DEEPSEEK -> if (pixelTheme) PIXEL_TEXT else Color.rgb(24, 27, 37)
        "claude-code" -> CLAUDE_USER_MESSAGE_FOREGROUND
        else -> CODEX_USER_MESSAGE_TEXT
    }
    private val ASSISTANT_NAME_ACCENT: Int get() = when {
        currentMode == ChatEngines.ANTIGRAVITY -> brandIconTint(ChatEngines.ANTIGRAVITY)
        currentMode == ChatEngines.DEEPSEEK -> brandIconTint(ChatEngines.DEEPSEEK)
        themeName == "warm" || themeName == "custom" -> if (currentMode == "claude-code") DARK_THEME_CLAUDE_ACCENT else DARK_THEME_CODEX_ACCENT
        else -> ACCENT
    }
    private val WARNING: Int get() = when {
        pixelTheme -> Color.rgb(201, 208, 219)
        themeName == "lollipop" -> Color.rgb(169, 178, 180)
        lightTheme -> Color.rgb(135, 91, 28)
        else -> Color.rgb(232, 190, 112)
    }
    private val ERROR: Int get() = if (lightTheme) Color.rgb(173, 48, 57) else Color.rgb(229, 135, 142)
    private val appDisplayName: String get() = getString(R.string.app_name)
    private var tokenUsagePanel: TokenUsagePanel? = null
    private val handler = Handler(Looper.getMainLooper())
    private val io: ExecutorService = Executors.newFixedThreadPool(3)
    private val attachmentIo: ExecutorService = Executors.newSingleThreadExecutor()
    private var imagePreviewDialog: Dialog? = null
    private val sidebarIo: ExecutorService = Executors.newSingleThreadExecutor()
    private val translationIo: ExecutorService = Executors.newFixedThreadPool(3)
    private val translationSendIo: ExecutorService = Executors.newFixedThreadPool(2)
    private val socketClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .pingInterval(15, TimeUnit.SECONDS)
        .build()
    private val messageImageCache = object : LruCache<String, Bitmap>(24 * 1024) {
        override fun sizeOf(key: String, value: Bitmap): Int = (value.byteCount / 1024).coerceAtLeast(1)
    }
    private val pixelTextBitmapCache = object : LruCache<String, Bitmap>(8 * 1024) {
        override fun sizeOf(key: String, value: Bitmap): Int = (value.byteCount / 1024).coerceAtLeast(1)
    }
    private val pixelTextDrawFilter = PaintFlagsDrawFilter(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG, 0)
    private var nextPixelTextViewId = 0L

    @Suppress("DEPRECATION")
    private inner class PixelRasterTextView(context: Context, private val cacheId: Long) : TextView(context) {
        private var rasterRevision = 0L
        private var activeCacheKey: String? = null
        private val nearestNeighborPaint = Paint().apply {
            isAntiAlias = false
            isFilterBitmap = false
            isDither = false
        }
        private val destination = Rect()

        private fun invalidateRaster() {
            activeCacheKey?.let(pixelTextBitmapCache::remove)
            activeCacheKey = null
            rasterRevision++
        }

        override fun invalidate() {
            invalidateRaster()
            super.invalidate()
        }

        override fun invalidate(dirty: Rect?) {
            invalidateRaster()
            super.invalidate(dirty)
        }

        override fun invalidate(left: Int, top: Int, right: Int, bottom: Int) {
            invalidateRaster()
            super.invalidate(left, top, right, bottom)
        }

        override fun onSizeChanged(width: Int, height: Int, oldWidth: Int, oldHeight: Int) {
            invalidateRaster()
            super.onSizeChanged(width, height, oldWidth, oldHeight)
        }

        override fun onDraw(canvas: Canvas) {
            if (width <= 0 || height <= 0) {
                super.onDraw(canvas)
                return
            }

            val rasterWidth = ceil(width * PIXEL_TEXT_RASTER_SCALE).toInt().coerceAtLeast(1)
            val rasterHeight = ceil(height * PIXEL_TEXT_RASTER_SCALE).toInt().coerceAtLeast(1)
            val key = "$cacheId:$rasterRevision:${rasterWidth}x$rasterHeight:${text?.hashCode()}:${textSize}:${paint.color}:${typeface?.hashCode()}:${paint.shader?.hashCode()}:${gravity}:${maxLines}:${paddingLeft},${paddingTop},${paddingRight},${paddingBottom}"
            val bitmap = pixelTextBitmapCache.get(key) ?: runCatching {
                Bitmap.createBitmap(rasterWidth, rasterHeight, Bitmap.Config.ARGB_8888).also { raster ->
                    val lowResolutionCanvas = Canvas(raster)
                    lowResolutionCanvas.setDrawFilter(pixelTextDrawFilter)
                    lowResolutionCanvas.scale(PIXEL_TEXT_RASTER_SCALE, PIXEL_TEXT_RASTER_SCALE)
                    super.onDraw(lowResolutionCanvas)
                    activeCacheKey = key
                    pixelTextBitmapCache.put(key, raster)
                }
            }.getOrNull()

            if (bitmap == null) {
                super.onDraw(canvas)
                return
            }
            destination.set(0, 0, width, height)
            canvas.drawBitmap(bitmap, null, destination, nearestNeighborPaint)
        }
    }

    private var endpoint = ""
    private var token = ""
    private data class TranslationRequestSpec(
        val endpoint: String, val token: String, val provider: String, val profileId: String?,
        val style: String, val source: String, val target: String, val text: String,
    )
    private data class TranslationProfileChoice(
        val provider: String, val id: String, val name: String, val model: String,
    ) {
        val key: String get() = "$provider\u0000$id"
    }
    private data class AssistantTranslationTarget(
        val holder: LinearLayout, val original: LinearLayout, val text: String, val width: Int,
        var expanded: Boolean = false,
    )
    private var translationConfiguration: JSONObject? = null
    private var translationConfigurationEndpoint = ""
    private var translationConfigurationStatus: String? = null
    private var translationConfigurationError = false
    private var translationRefreshGeneration = 0L
    private var translationRevision = 0L
    private var translationSettingsBody: LinearLayout? = null
    private var translationDisplayDirty = false
    private var translationPreviewView: TextView? = null
    private var translationPreviewRunnable: Runnable? = null
    private var translationPreviewKey = ""
    private var translationPreviewValue: String? = null
    private var translationSendGeneration = 0L
    private var translationSendPending = false
    private val assistantTranslationCache = object : LinkedHashMap<String, String>(32, .75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, String>?): Boolean = size > 80
    }
    private val assistantTranslationErrors = mutableMapOf<String, String>()
    private val assistantTranslationPending = mutableSetOf<String>()
    private val assistantTranslationSpecs = mutableMapOf<String, TranslationRequestSpec>()
    private val assistantTranslationTargets = mutableMapOf<String, MutableList<AssistantTranslationTarget>>()
    private val assistantTranslationScan = Runnable { requestVisibleAssistantTranslations() }
    private var translatedInputThreadId: String? = null
    private var translatedInputEntries = JSONArray()
    private var translatedInputMarker = ""
    private var translatedInputFetchInFlight = false
    private data class AndroidUpdateDownloadSnapshot(val status: Int, val reason: Int, val bytes: Long, val total: Long)
    private data class AndroidUpdateDownloadUi(
        val id: Long, val dialog: Dialog, val status: TextView, val progress: ProgressBar, val details: TextView,
    )
    private var updateDownloadUi: AndroidUpdateDownloadUi? = null
    private var updateDownloadHidden = false
    private var updateDownloadVerifyingId = -1L
    private var updateDownloadPromptedId = -1L
    private var pendingUpdateInstallId = -1L
    private val updateDownloadPoll = object : Runnable {
        override fun run() = checkPendingUpdateDownload()
    }
    private data class ConnectionProfile(val id: String, val name: String, val endpoint: String, val token: String)
    private data class UnconfirmedSubmission(
        val threadId: String,
        val payload: JSONObject,
        val files: List<JSONObject>,
        val scope: String,
        val endpoint: String,
        val restoreDraftOnFailure: Boolean = true,
    )
    private val connectionProfiles = mutableListOf<ConnectionProfile>()
    private var pendingQrConnectionName = ""
    private var qrPairingInProgress = false
    private var qrPairingDialog: Dialog? = null
    private val qrPairingClient by lazy { PairingLinkClient() }
    private val draftFilesByScope = mutableMapOf<String, MutableList<JSONObject>>()
    private val pendingUserMessages = mutableMapOf<String, MutableList<JSONObject>>()
    private val unconfirmedSubmissions = mutableMapOf<String, UnconfirmedSubmission>()
    private val remoteUserMessageOverlays = mutableMapOf<String, LinkedHashMap<String, JSONObject>>()
    private val finishedTurnStates = linkedMapOf<String, JSONObject>()
    private val pendingLiveTurnIds = mutableMapOf<String, String>()
    private val threadFileChanges = ThreadFileChanges()

    private val nativeChatUi: NativeChatUi by lazy {
        object : NativeChatUi {
            override val context get() = this@MainActivity
            override val lightTheme get() = this@MainActivity.lightTheme
            override val retroTheme get() = this@MainActivity.retroTheme
            override val pixelTheme get() = this@MainActivity.pixelTheme
            override val TEXT get() = this@MainActivity.TEXT
            override val MUTED get() = this@MainActivity.MUTED
            override val SUBTLE get() = this@MainActivity.SUBTLE
            override val ACCENT get() = this@MainActivity.ACCENT
            override val ERROR get() = this@MainActivity.ERROR
            override val WARNING get() = this@MainActivity.WARNING
            override val PANEL get() = this@MainActivity.PANEL
            override val PANEL_INSET get() = this@MainActivity.PANEL_INSET
            override val BORDER get() = this@MainActivity.BORDER
            override val ANDROID1_ADDED_COLOR get() = this@MainActivity.ANDROID1_ADDED_COLOR
            override val ANDROID1_DELETED_COLOR get() = this@MainActivity.ANDROID1_DELETED_COLOR
            override val LOLLIPOP_PRIMARY_LIGHT get() = this@MainActivity.LOLLIPOP_PRIMARY_LIGHT
            override val PIXEL_INK get() = this@MainActivity.PIXEL_INK
            override val CLAUDE_MODE_ACCENT get() = this@MainActivity.CLAUDE_MODE_ACCENT
            override val pixelIconResourceIds get() = this@MainActivity.pixelIconResourceIds
            override fun dp(value: Int) = this@MainActivity.dp(value)
            override fun tr(value: String) = this@MainActivity.tr(value)
            override fun label(value: String, size: Int, color: Int, bold: Boolean, translateUi: Boolean, pixelize: Boolean) =
                this@MainActivity.label(value, size, color, bold, translateUi, pixelize)
            override fun rounded(color: Int, radius: Int, strokeColor: Int?, strokeWidth: Int) =
                this@MainActivity.rounded(color, radius, strokeColor, strokeWidth)
            override fun blendColors(first: Int, second: Int, ratio: Float) = this@MainActivity.blendColors(first, second, ratio)
            override fun themedTypeface(bold: Boolean) = this@MainActivity.themedTypeface(bold)
            override fun iconResource(icon: String) = this@MainActivity.iconResource(icon)
            override fun iconTint(icon: String) = this@MainActivity.iconTint(icon)
            override fun fileDisplayIconResource(path: String) = this@MainActivity.fileDisplayIconResource(path)
            override fun retroIconTint(color: Int) = this@MainActivity.retroIconTint(color)
            override fun iconButton(icon: String, description: String, action: () -> Unit) =
                this@MainActivity.iconButton(icon, description, action)
            override fun setImageResource(view: ImageView, resource: Int) {
                this@MainActivity.run { view.setPixelAwareImageResource(resource) }
            }
        }
    }
    private val messageBubble by lazy { MessageBubble(nativeChatUi) }
    private val conversationSidebar by lazy { ConversationSidebar(nativeChatUi) }
    private val composerQueue by lazy { ComposerQueue(nativeChatUi) }
    private val questionControls by lazy { QuestionControls(nativeChatUi) }
    private val requestCard by lazy { RequestCard(nativeChatUi) }
    private val fileChangesCard by lazy { FileChangesCard(nativeChatUi, { messageScroll }, expandedFileChangeIds,
        ::showDiffPreview, ::insertWorkspacePathIntoComposer) }
    private var turnLifecycleGeneration = 0L
    private var threadListRefreshScheduled = false
    private var lastThreadListRefreshAt = 0L
    private var threadListRequestId = 0L
    private var threadListReadInFlight = false
    private var threadListRefreshPending = false
    private var threadListRefreshPendingShowErrors = false
    private var threadListCancellation: RemoteApiCancellation? = null
    private var threadListLoading = false
    private var threadListLoadError: String? = null
    private var activeConnectionId = ""
    @Volatile private var connectionGeneration = 0L
    @Volatile private var backgroundThreadDirty = false
    @Volatile private var backgroundListDirty = false
    @Volatile private var backgroundQueueDirty = false
    private var currentMode = "codex"
    private var activeThreadId: String? = null
    private var activeThread: JSONObject? = null
    private val displayedThreadTitles = mutableMapOf<String, String>()
    private var runtime = JSONObject()
    private var threads = JSONArray()
    internal var models = JSONArray()
    private var queuedMessages = JSONArray()
    private var syncRevisions = mutableMapOf<String, String>()
    private val threadReadsInFlight = mutableSetOf<String>()
    private val pendingThreadReads = mutableSetOf<String>()
    private val pinnedThreadIds = mutableSetOf<String>()
    private val scheduledThreadIds = mutableSetOf<String>()
    private var scheduledThreadIdsRefreshInFlight = false
    private var scheduledThreadIdsRefreshAgain = false
    private val selectedSidebarThreadIds = mutableSetOf<String>()
    private var sidebarSelectionMode = false
    private var sidebarSelectionBusy = false
    private var sidebarEngineFilter: String? = null
    private var visibleSidebarThreadIds = emptyList<String>()
    private var running = false
    private val pausedThreadKeys = mutableSetOf<String>()
    @Volatile private var foreground = false
    private var sidebarVisible = false
    private var sidebarProgress = 0f
    private var sidebarRenderDirty = true
    private var sidebarGestureActive = false
    private var sidebarAnimator: ValueAnimator? = null
    private var workspaceVisible = false
    private var workspaceProgress = 0f
    private var workspaceLoadedPath: String? = null
    private var workspaceLoadingPath: String? = null
    private var workspaceAnimator: ValueAnimator? = null
    private var workspaceGestureActive = false
    private var workspacePendingRender: (() -> Unit)? = null
    private var messageRenderDeferred = false
    private var deferredMessageScrollToEnd = false
    private var deferredMessageRequiresFullRender = false
    private val deferredMessageTurnIds = mutableSetOf<String>()
    private var settingsOverlay: View? = null
    private val expandedSettingsSections by lazy {
        prefs.getStringSet(KEY_EXPANDED_SETTINGS_SECTIONS, emptySet())?.toMutableSet() ?: mutableSetOf()
    }
    private var settingsScroll: ScrollView? = null
    private var settingsDialog: Dialog? = null
    private var updateCheckDialog: Dialog? = null
    private var settingsNotificationButton: TextView? = null
    private var notificationPermissionRequestedFromSettings = false
    private var preferencePopup: PopupWindow? = null
    private enum class ComposerPreferenceSection(val title: String) {
        MODEL("模型"), AGENT("Agent"), EFFORT("思考"), PERMISSION("权限"),
    }
    private data class ComposerPreferenceMenu(
        val view: LinearLayout,
        val tabs: Map<ComposerPreferenceSection, TextView>,
        val options: LinearLayout,
        val scroll: ScrollView,
        val scope: String,
        val queueItem: JSONObject?,
        var section: ComposerPreferenceSection = ComposerPreferenceSection.MODEL,
        var displayedSection: ComposerPreferenceSection? = null,
        var displayedChoices: List<Pair<String, String>> = emptyList(),
        var displayedSelection: String? = null,
        var displayedLabels: Triple<String, String, String>? = null,
    )
    private var composerPreferenceMenu: ComposerPreferenceMenu? = null
    private var browserScreen: BrowserScreenLayout? = null
    private var browserScreenBack: (() -> Unit)? = null
    private var browserBottomInset = 0
    private var browserControlsCollapsed = false
    private var webPreviewView: WebView? = null
    private var browserScreenCleanup: (() -> Unit)? = null
    private class BrowserPage(val view: WebView, var address: String) {
        var title = ""
        var progress = 0
        var loading = true
        var awaitingStart = false
        var error: String? = null
        var disposed = false
    }
    private val browserPages = BrowserPages<BrowserPage>()
    private var webPreviewRefresh: (() -> Unit)? = null
    private var browserDock: BrowserEdgeHandle? = null
    private var browserDockLayoutListener: View.OnLayoutChangeListener? = null
    private var browserFileCallback: ValueCallback<Array<Uri>>? = null
    private var browserFilePage: BrowserPage? = null
    private var browserFilePickerActive = false
    private val browserLibrary by lazy {
        BrowserLibrary(prefs.getString("browser_bookmarks", "[]") ?: "[]", prefs.getString("browser_history", "[]") ?: "[]")
    }
    private var pendingWebDownload: PendingWebDownload? = null
    private var pendingChatDownload: ChatFileDownload? = null
    private var chatFileActionsDialog: Dialog? = null
    private var chatLinkDialog: Dialog? = null
    private var webDownloadsDialog: Dialog? = null
    private var sidebarHost: EdgeDrawerHost? = null
    private var sidebarLongPressActive = false
    private var sidebarTouchActive = false
    private var workspaceHost: EdgeDrawerHost? = null
    private var workspaceOverlay: FrameLayout? = null
    private var workspacePanel: LinearLayout? = null
    private var workspaceScrim: View? = null
    private var workspaceLoader: ((String) -> Unit)? = null
    private var workspaceRefresher: ((String) -> Unit)? = null
    private var pendingWorkspaceUpload: WorkspaceUploadTarget? = null
    private var workspaceUploadBusy = false
    private var workspaceUploadStatusView: TextView? = null
    private var workspaceUploadBar: ProgressBar? = null
    private var workspaceUploadButton: ImageButton? = null
    private var workspaceUploadLabel = ""
    private var workspaceUploadPercent = 0
    private var workspaceUploadIndeterminate = false
    private var historyLoadingThreadId: String? = null
    private var historyLoadError: String? = null
    private var historySelectionGeneration = 0L
    private var queueExpanded = false
    private var queueTouchActive = false
    private var queueRenderDirty = false
    private var expandedOperationIds = mutableSetOf<String>()
    private val expandedHarnessMetricsIds = mutableSetOf<String>()
    private val revealedTerminalOutputLogIds = mutableSetOf<String>()
    private val operationPageIndexes = mutableMapOf<String, Int>()
    private var expandedFileChangeIds = mutableSetOf<String>()
    private var visibleHistoryTurnCount = INITIAL_VISIBLE_HISTORY_TURNS
    private var selectedFiles = mutableListOf<JSONObject>()
    private var queueEditItem: JSONObject? = null
    private var queueEditThreadId: String? = null
    private var queueEditOwnerId: String? = null
    private var queueEditPending = false
    private var queueEditGeneration = 0L
    private var queueEditRenewRunnable: Runnable? = null
    private var sendBusy = false
    private enum class ChoiceDelivery { READY, SENDING, SENT, QUEUED, FAILED }
    private data class AssistantChoiceState(
        val key: String,
        val selected: MutableList<Int>,
        val customAnswers: MutableList<String>,
        var delivery: ChoiceDelivery = ChoiceDelivery.READY,
        var focusedGroup: Int? = null,
        var cursorPosition: Int = 0,
        var pendingPayload: JSONObject? = null,
    )
    private val assistantChoiceStates = linkedMapOf<String, AssistantChoiceState>()
    private var assistantChoiceFocusedField: EditText? = null
    private var assistantChoiceFocusedKey: String? = null
    private var assistantChoiceFocusedScope: String? = null
    private var harnessQuestionFocusedField: EditText? = null
    private var harnessQuestionFocusedKey: HarnessQuestionKey? = null
    private var harnessQuestionFocusedConnection = -1L
    private var queueEditDraft = ""
    private var queueEditDraftFiles = mutableListOf<JSONObject>()
    private val queueEditPreferences = mutableMapOf<String, String?>()
    private var workspaceClipboard = mutableListOf<String>()
    private var workspaceClipboardMode = "copy"
    @Volatile private var socket: WebSocket? = null
    @Volatile private var socketConnected = false
    private var outstandingSocketPing: String? = null
    private var socketPingSentAt = 0L
    @Volatile private var lastSocketActivityAt = 0L
    private var backgroundedAt = 0L
    private val codexApprovals = CodexApprovalInbox()
    private var codexApprovalSocketReady = false
    private val harnessQuestions = HarnessQuestionInbox()
    private var harnessQuestionRefreshInFlight = false
    private var harnessQuestionsSupported = true
    private var sharedQuestionsSupported = true
    private var antigravityStatus = JSONObject()
    private var antigravityStatusRefreshInFlight = false
    private var deepseekStatus = JSONObject()
    private var deepseekStatusRefreshInFlight = false
    private val claudePermissions = ClaudePermissionInbox()
    private var claudePermissionRefreshGeneration = 0L
    private var claudePermissionRefreshInFlight = false
    private var claudePermissionRecoverySupported = true
    private var claudePermissionUiDirty = false
    private val resendActionButtons = java.util.WeakHashMap<ImageView, Unit>()
    private var terminalOverlay: LinearLayout? = null
    private var terminalPreferredHeightDp = 0
    private var terminalAvailableHeightPx = 0
    private var terminalMinimumHeightPx = 0
    private var terminalPositionListener: View.OnLayoutChangeListener? = null
    @Volatile private var terminalSocket: WebSocket? = null
    private var terminalOutput: TerminalOutputView? = null
    private var terminalOutputViewport: FrameLayout? = null
    private var terminalStatusView: TextView? = null
    private var terminalInputSink: TerminalInputSink? = null
    private var terminalHandoffButton: TextView? = null
    private var terminalHandoffHint: TextView? = null
    private var terminalKeyboardButton: TextView? = null
    private var terminalPasteButton: View? = null
    private var terminalRestartButton: TextView? = null
    private var terminalConnecting = false
    private var terminalConnectionError = false
    private var terminalConnectTimeout: Runnable? = null
    private var terminalRenderedHistoryDrop = 0L
    private val terminalShortcutButtons = mutableListOf<TextView>()
    private var terminalHandoffLoaded = false
    private var terminalHandoffSupported = false
    @Volatile private var terminalHandoffEnabled = false
    private var terminalHandoffBusy = false
    private var terminalHandoffRequestPending = false
    private var terminalHandoffReason = ""
    private var terminalHandoffGeneration = 0L
    private var terminalHandoffRevision = 0L
    private val terminalHandoffPoll = object : Runnable {
        override fun run() { refreshTerminalHandoffStatus() }
    }
    private var terminalResizeRunnable: Runnable? = null
    private var terminalRenderRunnable: Runnable? = null
    private var terminalInputFocusPending = false
    @Volatile private var terminalColumns = 88
    @Volatile private var terminalRows = 26
    private var pendingTerminalDirectory: String? = null
    private var pendingTerminalRun: String? = null
    private var terminalRunCwd: String? = null
    private var terminalShellName: String? = null
    private var terminalScreen = TerminalScreenBuffer(88, 26)
    private val terminalScreenCache = linkedMapOf<String, Pair<TerminalScreenBuffer, Boolean>>()
    private var terminalScreenKey: String? = null
    private var terminalThreadId: String? = null
    @Volatile private var terminalReady = false
    private var terminalPersistent = false
    private var terminalHandoffAvailable = false
    private var terminalImeVisible = false
    private var terminalLockedImeInset = 0
    private var terminalLockedContentBottom = 0
    private var terminalImeHiddenUntil = 0L
    private var terminalScrollInteractionRevision = 0L
    private var terminalScrollGestureActive = false
    private data class AttachmentTarget(val scope: String, val endpoint: String, val token: String, val editOwner: String?)
    private class AttachmentImport(val target: AttachmentTarget, val count: Int) {
        val cancellation = AttachmentReadCancellation()
        var status = "正在读取附件…"
    }
    private var attachmentImport: AttachmentImport? = null
    private val attachRequestActive get() = attachmentImport != null
    private var attachmentPickerTarget: AttachmentTarget? = null
    private var attachmentProgressText: TextView? = null
    private var restoreImeAfterAttachment = false
    private var pendingThreadExport: String? = null
    private val deliveredQueueIds = mutableSetOf<String>()
    private var workspaceCurrentPath = ""
    private var workspaceRootPath = ""
    private var claudeAvailable = false
    private var claudeStatusMessage = "Claude Code 不可用"
    private var claudeStatus = JSONObject()
    private var nativeRequestFocusedField: EditText? = null
    private var nativeRequestFocused: CodexApprovalRequest? = null
    private var systemInsetLeft = 0
    private var systemInsetTop = 0
    private var systemInsetRight = 0
    private var systemInsetBottom = 0
    private var chatContentBottomInset = 0
    private var imeInsetVisible = false
    private var imeFollowMessageBottom = false
    private var imeFollowScrollQueued = false
    private var messageNearBottomBeforeIme = false
    private var messageTouchActive = false
    private var messageScrollSettling = false
    private val messageScrollIdle = Runnable {
        messageScrollSettling = false
        flushDeferredMessageRender()
    }
    private var followMessageBottom = true
    private var pendingInitialBottomThreadId: String? = null
    private var bottomRestoreScheduledView: ScrollView? = null
    private var bottomRestoreScheduledSelection = -1L
    private var messageScrollTouchGeneration = 0L
    private var messageRenderScrollGeneration = 0L
    private var completionNoticeThreadId: String? = null
    private var completionNoticeEngine: String? = null
    private var completionNoticeDismissRunnable: Runnable? = null
    private var pendingCompletionNoticeThreadId: String? = null
    private var modeSwitchDismissRunnable: Runnable? = null
    private var themeBackgroundPickerActive = false
    private var previewFontAdjustment: Int? = null
    private var previewBackgroundTransparency: Int? = null
    private val themeWallpaperDrawables = mutableListOf<WeakReference<ThemeWallpaperDrawable>>()
    private var cachedThemeBackgroundUri: String? = null
    private var cachedThemeBackgroundBitmap: Bitmap? = null
    private var activeThreadRefreshScheduled = false
    private var lastActiveThreadRefreshAt = 0L
    private var liveReplyThreadId: String? = null
    private var liveReplyTurnId: String? = null
    private val liveReplyTexts = linkedMapOf<String, LiveReplyText>()
    private var liveReplyActiveItemId: String? = null
    private var liveReplyViewItemId: String? = null
    private var liveReplyView: TextView? = null
    private var liveReplyDisplayFormatter: LiveReplyDisplayFormatter? = null
    private var liveReplyFrameScheduled = false
    private val liveReplyFrame = object : Runnable {
        override fun run() {
            liveReplyFrameScheduled = false
            val itemId = liveReplyActiveItemId ?: return
            val reply = liveReplyTexts[itemId] ?: return
            if (activeThreadId != liveReplyThreadId || !foreground) {
                reply.flush()
                return
            }
            val chunk = reply.revealNext()
            if (chunk.isNotEmpty() && (liveReplyViewItemId != itemId || liveReplyView?.isAttachedToWindow != true)) {
                // A question can seal the visible prefix before the same
                // legacy item starts streaming its continuation.
                renderMessages(false, liveReplyTurnId)
            } else appendLiveReplyToView(itemId, chunk)
            scheduleLiveReplyFrame()
        }
    }
    private val historyMemoryCache = object : LinkedHashMap<String, JSONObject>(12, .75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, JSONObject>?): Boolean = size > 12
    }

    private lateinit var root: FrameLayout
    private lateinit var page: LinearLayout
    private lateinit var headerView: LinearLayout
    private lateinit var composerDock: LinearLayout
    private lateinit var composerSurface: LinearLayout
    private lateinit var composerFileChanges: LinearLayout
    private lateinit var composerFileChangesPopover: LinearLayout
    private var composerFileChangesChevron: ImageView? = null
    private var expandedComposerFileChangesTurnId: String? = null
    private var composerFileChangesCleanup: (() -> Unit)? = null
    private var composerFileChangesDetails: ScrollView? = null
    private lateinit var composerGlowDrawable: ComposerGlowDrawable
    private var composerGlowAnimator: ValueAnimator? = null
    private var composerGlowRunning = false
    private lateinit var titleView: TextView
    private var modeSwitchButtons = emptyList<ImageButton>()
    private lateinit var statusView: TextView
    private lateinit var messageScroll: ScrollView
    private lateinit var messageList: LinearLayout
    private var activeActivityText: TextView? = null
    private var activeActivityTimer: TextView? = null
    private var activityShimmerAnimator: ValueAnimator? = null
    private val turnElapsedTimer = TurnElapsedTimer()
    private var activeActivityTimerKey: TurnTimerKey? = null
    private var liveActivityItem: JSONObject? = null
    private var liveActivityItemCompleted = false
    private var liveActivityTurnId: String? = null
    private var liveActivityLabel: String? = null
    private val activityTick = object : Runnable {
        override fun run() {
            if (!running || activeActivityTimer == null) return
            val key = activeActivityTimerKey ?: return
            val nowMs = SystemClock.elapsedRealtime()
            val elapsedMillis = turnElapsedTimer.elapsedMillis(key, nowMs, RemoteApi.serverTimeMillis(key.endpoint, nowMs))
            activeActivityTimer?.text = "${tr("已用")} ${formatTurnDuration(elapsedMillis)}"
            val nextSecond = (1000L - elapsedMillis % 1000L).coerceAtLeast(16L)
            handler.postDelayed(this, nextSecond)
        }
    }
    private lateinit var welcomeTitleView: TextView
    private lateinit var scrollToBottomButton: ImageButton
    private lateinit var queuePanel: LinearLayout
    private lateinit var queueContent: LinearLayout
    private lateinit var queueViewport: ScrollView
    private lateinit var completionNotice: LinearLayout
    private lateinit var modeSwitchNotice: LinearLayout
    private lateinit var composerInput: EditText
    private lateinit var queueEditBar: LinearLayout
    private lateinit var attachmentScroll: HorizontalScrollView
    private lateinit var attachmentStrip: LinearLayout
    private lateinit var composerInputFrame: FrameLayout
    private lateinit var sidebarNewThreadButton: ImageButton
    private lateinit var sidebarCodexFilterButton: ImageButton
    private lateinit var sidebarClaudeFilterButton: ImageButton
    private lateinit var sidebarAntigravityFilterButton: ImageButton
    private lateinit var sidebarDeepseekFilterButton: ImageButton
    private lateinit var sidebarNewThreadModeHint: TextView
    private var newThreadModePickerOpen = false
    private val sidebarActionAccentViews = mutableListOf<Pair<ImageView, TextView>>()
    private lateinit var sidebarBrandMark: ImageView
    private lateinit var sendButton: ImageView
    private lateinit var composerNewline: TextView
    private var composerSendHint: TextView? = null
    private var immediateSendTipPending: Runnable? = null
    private lateinit var composerPreferenceButton: LinearLayout
    private lateinit var composerModelLabel: TextView
    private lateinit var composerEffortLabel: TextView
    private lateinit var drawer: LinearLayout
    private lateinit var drawerSearch: EditText
    private lateinit var drawerThreads: LinearLayout
    private lateinit var sidebarSelectionBar: LinearLayout
    private var welcomeAnimationText = ""
    private var welcomeCharacterIndex = 0
    private var welcomeCaretBlinkCount = 0
    private var welcomeCaretVisible = true
    private var welcomeAnimationActive = false
    private var welcomeAnimationScheduled = false
    private val welcomeTypingRunnable = object : Runnable {
        override fun run() = animateWelcomeTitleStep()
    }

    private data class EdgeDrawerHost(
        val overlay: FrameLayout,
        val scrim: View,
        val panel: LinearLayout,
        val gravity: Int,
        val wallpaper: ThemeWallpaperDrawable?,
    )

    private val socketHeartbeatRunnable = object : Runnable {
        override fun run() {
            if ((!foreground && !prefs.getBoolean(KEY_SYSTEM_NOTIFICATIONS_ENABLED, false)) || !socketConnected) return
            val now = System.currentTimeMillis()
            if (outstandingSocketPing != null && now - socketPingSentAt > 35_000) {
                socket?.cancel()
                return
            }
            val pingId = UUID.randomUUID().toString()
            if (socket?.send(JSONObject().put("type", "ping").put("id", pingId).toString()) == true) {
                outstandingSocketPing = pingId
                socketPingSentAt = now
            } else {
                socket?.cancel()
                return
            }
            handler.postDelayed(this, 20_000)
        }
    }

    private val refreshRunnable = object : Runnable {
        override fun run() {
            if (token.isNotBlank() && foreground) {
                // Metadata is a cheap backstop even when the socket appears healthy.
                refreshThreads(false)
                refreshDeepseekStatus()
                if (currentMode == ChatEngines.ANTIGRAVITY) refreshAntigravityStatus()
                if (!socketConnected) {
                    refreshActiveThread(false)
                    refreshQueue(false)
                    connectSocket()
                }
                handler.postDelayed(this, if (socketConnected) 30_000 else 15_000)
            }
        }
    }
    private val claudePermissionRecoveryRunnable = object : Runnable {
        override fun run() {
            if (!foreground || token.isBlank() || isFinishing || isDestroyed) return
            refreshClaudePermissions()
            refreshHarnessQuestions()
            handler.postDelayed(this, 5_000L)
        }
    }
    private val activeThreadRefreshRunnable = Runnable {
        activeThreadRefreshScheduled = false
        lastActiveThreadRefreshAt = android.os.SystemClock.uptimeMillis()
        refreshActiveThread(false)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        pendingQrConnectionName = savedInstanceState?.getString("qrConnectionName").orEmpty()
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
        applySystemBarTheme()

        endpoint = prefs.getString(KEY_ENDPOINT, "").orEmpty()
        token = prefs.getString(KEY_TOKEN, "").orEmpty()
        loadConnectionProfiles()
        currentMode = restoreConnectionSelection(prefs.getString(KEY_MODE, "codex")).mode
        if (endpoint.isNotBlank() && token.isNotBlank()) {
            openChatHome()
            verifySavedConnection(homeAlreadyOpen = true)
        } else showConnectionPage()
        recoverUnconfirmedSubmissions()
        intent?.takeIf { it.hasExtra(EXTRA_THREAD_ID) }?.let { launchIntent ->
            handler.post { navigateNotification(launchIntent) }
        }
    }

    private fun applySystemBarTheme() {
        val lollipop = themeName == "lollipop"
        val retro = retroTheme
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            window.attributes = window.attributes.apply {
                layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
            }
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            window.attributes = window.attributes.apply {
                layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            window.setDecorFitsSystemWindows(false)
            window.statusBarColor = if (retro) LOLLIPOP_PRIMARY_DARK else Color.TRANSPARENT
            window.navigationBarColor = when {
                lollipop -> Color.BLACK
                pixelTheme -> PIXEL_BACKGROUND
                else -> Color.TRANSPARENT
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                window.isStatusBarContrastEnforced = false
                window.isNavigationBarContrastEnforced = false
            }
        } else {
            window.statusBarColor = if (retro) LOLLIPOP_PRIMARY_DARK else DARK
            window.navigationBarColor = if (lollipop) Color.BLACK else DARK
        }
        window.decorView.setBackgroundColor(DARK)
        window.decorView.systemUiVisibility = if (lollipop) View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR else if (lightTheme) {
            View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
        } else 0
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val status = android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
            val navigation = android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
            window.insetsController?.setSystemBarsAppearance(
                (if (lollipop || lightTheme) status else 0) or (if (!lollipop && lightTheme) navigation else 0),
                status or navigation,
            )
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) window.isNavigationBarContrastEnforced = false
        if (browserScreen != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            window.statusBarColor = Color.TRANSPARENT
            window.navigationBarColor = Color.TRANSPARENT
        }
    }

    override fun onResume() {
        super.onResume()
        if (browserScreen != null) webPreviewView?.onResume()
        foreground = true
        tokenUsagePanel?.resume()
        if (claudePermissionUiDirty) refreshClaudePermissionViews()
        if (liveReplyThreadId == activeThreadId && liveReplyTexts.isNotEmpty() && ::messageList.isInitialized) {
            renderMessages(false, liveReplyTurnId)
        }
        if (pendingUpdateInstallId > 0L) {
            val installId = pendingUpdateInstallId
            pendingUpdateInstallId = -1L
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || packageManager.canRequestPackageInstalls()) {
                handler.post { openDownloadedAndroidUpdate(installId) }
            }
        }
        handler.post(updateDownloadPoll)
        if (terminalOverlay != null) refreshTerminalHandoffStatus()
        activeActivityText?.let(::startActivityShimmer)
        if (token.isNotBlank()) {
            val now = System.currentTimeMillis()
            val wasBackgrounded = backgroundedAt > 0L
            val backgroundDuration = if (wasBackgrounded) now - backgroundedAt else 0L
            val socketIsStale = lastSocketActivityAt > 0L && now - lastSocketActivityAt > 45_000L
            if (socket != null && (!socketConnected || socketIsStale)) {
                socket?.cancel()
                socket = null
                socketConnected = false
                outstandingSocketPing = null
            }
            val shouldCatchUp = wasBackgrounded &&
                (backgroundDuration > 5_000L || backgroundThreadDirty || backgroundListDirty || backgroundQueueDirty || !socketConnected)
            backgroundedAt = 0L
            connectSocket()
            startClaudePermissionRecovery()
            handler.removeCallbacks(socketHeartbeatRunnable)
            handler.postDelayed(socketHeartbeatRunnable, 20_000)
            if (shouldCatchUp) {
                if (activeThreadId != null) refreshActiveThread(false)
                refreshThreads(false)
                if (backgroundListDirty) refreshPins()
                if (activeThreadId != null) refreshQueue(false)
            }
            backgroundThreadDirty = false
            backgroundListDirty = false
            backgroundQueueDirty = false
            handler.removeCallbacks(refreshRunnable)
            handler.postDelayed(refreshRunnable, if (socketConnected) 30_000L else 15_000L)
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        outState.putString("qrConnectionName", pendingQrConnectionName)
        super.onSaveInstanceState(outState)
    }

    override fun onPause() {
        tokenUsagePanel?.pause()
        dismissComposerPreferences()
        handler.removeCallbacks(claudePermissionRecoveryRunnable)
        handler.removeCallbacks(updateDownloadPoll)
        webPreviewView?.onPause()
        activityShimmerAnimator?.cancel()
        activityShimmerAnimator = null
        persistCurrentDraft()
        if (!imeInsetVisible && browserScreen == null) parkActivityInputFocus()
        foreground = false
        handler.removeCallbacks(liveReplyFrame)
        liveReplyFrameScheduled = false
        liveReplyTexts.values.forEach { it.flush() }
        backgroundedAt = System.currentTimeMillis()
        handler.removeCallbacks(terminalHandoffPoll)
        handler.removeCallbacks(refreshRunnable)
        handler.removeCallbacks(activeThreadRefreshRunnable)
        handler.removeCallbacks(messageScrollIdle)
        messageScrollSettling = false
        activeThreadRefreshScheduled = false
        if (!prefs.getBoolean(KEY_SYSTEM_NOTIFICATIONS_ENABLED, false)) {
            handler.removeCallbacks(socketHeartbeatRunnable)
            outstandingSocketPing = null
        }
        if (socket == null && prefs.getBoolean(KEY_SYSTEM_NOTIFICATIONS_ENABLED, false)) scheduleSocketReconnect()
        super.onPause()
    }

    private fun parkActivityInputFocus() {
        if (!::root.isInitialized) return
        val focusedInput = window.currentFocus as? EditText ?: return
        if (!focusedInput.isAttachedToWindow) return
        root.isFocusableInTouchMode = true
        root.requestFocus()
    }

    override fun onDestroy() {
        attachmentImport?.cancellation?.cancel()
        attachmentImport = null
        imagePreviewDialog?.dismiss()
        qrPairingDialog?.dismiss()
        qrPairingDialog = null
        chatFileActionsDialog?.dismiss()
        chatLinkDialog?.dismiss()
        tokenUsagePanel?.close()
        tokenUsagePanel = null
        composerFileChangesCleanup?.invoke()
        composerFileChangesCleanup = null
        preferencePopup?.dismiss()
        updateCheckDialog?.let(::dismissUpdateCheckDialog)
        dismissUpdateDownloadDialog()
        clearLiveReply()
        closeWebPreview()
        activityShimmerAnimator?.cancel()
        activityShimmerAnimator = null
        composerGlowAnimator?.cancel()
        composerGlowAnimator = null
        stopQueueEditRenewal()
        handler.removeCallbacksAndMessages(null)
        val closingSocket = socket
        socket = null
        closingSocket?.close(1000, "activity destroyed")
        terminalSocket?.close(1000, "terminal closed")
        cancelThreadListRequest()
        io.shutdownNow()
        attachmentIo.shutdownNow()
        sidebarIo.shutdownNow()
        translationIo.shutdownNow()
        translationSendIo.shutdownNow()
        super.onDestroy()
    }

    @Deprecated("Native back handling is kept compatible with Android versions supported by this app")
    override fun onBackPressed() {
        when {
            settingsDialog?.isShowing == true -> settingsDialog?.dismiss()
            preferencePopup?.isShowing == true -> preferencePopup?.dismiss()
            browserScreen != null -> browserScreenBack?.invoke()
            settingsOverlay != null -> closeSettings(animated = true)
            ::composerFileChangesPopover.isInitialized && composerFileChangesPopover.visibility == View.VISIBLE -> dismissComposerFileChanges()
            terminalOverlay != null && (terminalImeVisible || System.currentTimeMillis() < terminalImeHiddenUntil) -> {
                terminalImeHiddenUntil = 0L
                terminalLockedImeInset = 0
                terminalLockedContentBottom = 0
                val input = terminalInputSink
                if (input != null) {
                    (getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager)
                        ?.hideSoftInputFromWindow(input.windowToken, 0)
                }
                root.requestApplyInsets()
            }
            terminalOverlay != null -> closeTerminal()
            workspaceVisible -> handleWorkspaceBack()
            sidebarVisible -> setSidebarVisible(false)
            queueEditItem != null -> finishQueueEdit(false)
            else -> moveTaskToBack(true)
        }
    }

    private fun loadConnectionProfiles() {
        connectionProfiles.clear()
        val saved = runCatching { JSONArray(prefs.getString(KEY_CONNECTION_PROFILES, "[]")) }.getOrDefault(JSONArray())
        for (index in 0 until saved.length()) {
            val entry = saved.optJSONObject(index) ?: continue
            val id = entry.optString("id")
            val address = entry.optString("endpoint")
            if (id.isBlank() || address.isBlank()) continue
            connectionProfiles += ConnectionProfile(id, entry.optString("name").ifBlank { connectionName(address) }, address, entry.optString("token"))
        }
        if (connectionProfiles.isEmpty() && endpoint.isNotBlank()) {
            val legacy = ConnectionProfile(UUID.randomUUID().toString(), connectionName(endpoint), endpoint, token)
            connectionProfiles += legacy
            prefs.edit().putString(KEY_LEGACY_CONNECTION_ID, legacy.id).apply()
        }
        val requestedId = prefs.getString(KEY_ACTIVE_CONNECTION_ID, null)
        val selected = connectionProfiles.firstOrNull { it.id == requestedId }
            ?: connectionProfiles.firstOrNull { it.endpoint == endpoint }
            ?: connectionProfiles.firstOrNull()
        activeConnectionId = selected?.id.orEmpty()
        if (selected != null) {
            endpoint = selected.endpoint
            token = selected.token
            persistConnectionProfiles()
        }
    }

    private fun connectionName(address: String): String = Uri.parse(address).authority?.takeIf { it.isNotBlank() } ?: address

    private fun persistConnectionProfiles() {
        val saved = JSONArray()
        connectionProfiles.forEach { profile ->
            saved.put(JSONObject().put("id", profile.id).put("name", profile.name)
                .put("endpoint", profile.endpoint).put("token", profile.token))
        }
        prefs.edit().putString(KEY_CONNECTION_PROFILES, saved.toString())
            .putString(KEY_ACTIVE_CONNECTION_ID, activeConnectionId)
            .putString(KEY_ENDPOINT, endpoint).putString(KEY_TOKEN, token).apply()
    }

    private fun saveConnectionProfile(address: String, pairedToken: String, requestedName: String = ""): String {
        val existingIndex = connectionProfiles.indexOfFirst { it.endpoint == address }
        val previous = connectionProfiles.getOrNull(existingIndex)
        val profile = ConnectionProfile(previous?.id ?: UUID.randomUUID().toString(),
            requestedName.trim().ifBlank { previous?.name ?: connectionName(address) }, address, pairedToken)
        if (existingIndex >= 0) connectionProfiles[existingIndex] = profile else connectionProfiles += profile
        return profile.id
    }

    private fun updateActiveConnectionToken(newToken: String) {
        token = newToken
        val index = connectionProfiles.indexOfFirst { it.id == activeConnectionId }
        if (index >= 0) connectionProfiles[index] = connectionProfiles[index].copy(token = newToken)
        persistConnectionProfiles()
    }

    private fun switchConnection(profileId: String, restoreSettingsScrollY: Int? = null) {
        if (queueEditPending || queueEditItem != null) { showStatus("请先结束排队消息编辑"); return }
        val profile = connectionProfiles.firstOrNull { it.id == profileId } ?: return
        if (profile.id == activeConnectionId && token == profile.token && ::composerInput.isInitialized) {
            closeSettings()
            if (restoreSettingsScrollY != null) showSettings(restoreSettingsScrollY)
            return
        }
        if (terminalOverlay != null) closeTerminal()
        persistCurrentDraft()
        rememberCurrentConnectionSelection()
        imagePreviewDialog?.dismiss()
        connectionGeneration++
        cancelThreadListRequest()
        sidebarSelectionMode = false
        selectedSidebarThreadIds.clear()
        setSendBusy(false)
        activeConnectionId = profile.id
        endpoint = profile.endpoint
        token = profile.token
        currentMode = restoreConnectionSelection(currentMode).mode
        translationConfiguration = null
        translationConfigurationEndpoint = ""
        translationConfigurationStatus = null
        translationConfigurationError = false
        translationRefreshGeneration++
        translationRevision++
        translationPreviewKey = ""
        translationPreviewValue = null
        translationSendGeneration++
        translationSendPending = false
        assistantTranslationCache.clear()
        assistantTranslationErrors.clear()
        assistantTranslationPending.clear()
        assistantTranslationSpecs.clear()
        assistantTranslationTargets.clear()
        translatedInputThreadId = null
        translatedInputEntries = JSONArray()
        translatedInputMarker = ""
        clearLiveReply()
        activeThreadId = null
        activeThread = null
        selectedFiles = draftFilesByScope[draftStorageKey()]?.toMutableList() ?: mutableListOf()
        persistConnectionProfiles()
        closeSettings()
        pinnedThreadIds.clear()
        historyMemoryCache.clear()
        messageImageCache.evictAll()
        threadReadsInFlight.clear()
        pendingThreadReads.clear()
        if (token.isBlank()) showConnectionPage("这个连接需要重新配对。") else {
            openChatHome()
            if (restoreSettingsScrollY != null) showSettings(restoreSettingsScrollY)
        }
    }

    private fun connectionScopedKey(base: String): String = ConnectionChatSelections.scopedKey(
        activeConnectionId, prefs.getString(KEY_LEGACY_CONNECTION_ID, null), base,
    )

    private fun activeThreadStorageKey(mode: String): String = connectionScopedKey("$KEY_ACTIVE_THREAD_PREFIX$mode")

    private fun rememberCurrentConnectionSelection() {
        connectionChatSelections.save(activeConnectionId, prefs.getString(KEY_LEGACY_CONNECTION_ID, null),
            currentMode, activeThreadId)
    }

    private fun restoreConnectionSelection(fallbackMode: String?): ConnectionChatSelections.Selection =
        connectionChatSelections.restore(activeConnectionId, prefs.getString(KEY_LEGACY_CONNECTION_ID, null), fallbackMode)

    private fun showConnectionPage(message: String? = null) {
        tokenUsagePanel?.close()
        tokenUsagePanel = null
        preferencePopup?.dismiss()
        closeWebPreview()
        root = FrameLayout(this)
        installThemeBackground(root)
        val scroll = ScrollView(this).apply { isFillViewport = true; isVerticalScrollBarEnabled = false }
        root.addView(scroll, FrameLayout.LayoutParams(MATCH, MATCH))
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(24), dp(26), dp(24), dp(24))
        }
        scroll.addView(card, ViewGroup.LayoutParams(MATCH, MATCH))
        val mark = ImageView(this).apply {
            setImageResource(R.drawable.devwisp)
            scaleType = ImageView.ScaleType.FIT_CENTER
            contentDescription = appDisplayName
        }
        card.addView(mark, LinearLayout.LayoutParams(dp(76), dp(76)).apply {
            gravity = Gravity.CENTER_HORIZONTAL
            bottomMargin = dp(18)
        })
        card.addView(label("${appDisplayName.uppercase(Locale.ROOT)} · ANDROID", 10, MUTED, true), widthWrap())
        card.addView(label("连接 Dev Wisp", 25, TEXT, true).apply { setPadding(0, dp(8), 0, dp(4)) }, widthWrap())
        card.addView(label("扫码或粘贴配对链接后会自动连接，无需填写地址和匹配码。配对信息保存在本机，之后会自动重连。", 13, MUTED).apply {
            setLineSpacing(dp(2).toFloat(), 1.2f)
        }, widthWrap())

        card.addView(qrPairingActions(), LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(14) })

        connectionProfiles.filter { it.token.isNotBlank() }.forEach { profile ->
            card.addView(settingsActionRow("切换到 ${profile.name}", profile.endpoint) { switchConnection(profile.id) }, widthWrap())
        }

        val status = label(message.orEmpty(), 12, if (message == null) MUTED else ERROR).apply {
            visibility = if (message.isNullOrBlank()) View.GONE else View.VISIBLE
            setPadding(0, dp(12), 0, 0)
            setLineSpacing(dp(2).toFloat(), 1.2f)
        }
        card.addView(status, widthWrap())

        val manualForm = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
        }
        val manualButton = dialogTextButton("手动输入地址和匹配码", ACCENT) {}.apply {
            background = rounded(PANEL_INSET, dp(9), BORDER, dp(1))
            setPadding(dp(12), dp(10), dp(12), dp(10))
        }
        manualButton.setOnClickListener {
            manualForm.visibility = View.VISIBLE
            manualButton.visibility = View.GONE
        }
        card.addView(manualButton, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(12) })
        card.addView(manualForm, LinearLayout.LayoutParams(MATCH, WRAP))

        manualForm.addView(label("电脑网页地址", 12, SUBTLE, true).apply { setPadding(0, dp(14), 0, dp(6)) }, widthWrap())
        val address = editField("http://192.168.x.x:26546", endpoint, InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI)
        address.setSingleLine(true)
        manualForm.addView(address, LinearLayout.LayoutParams(MATCH, dp(48)))
        manualForm.addView(label("匹配码", 12, SUBTLE, true).apply { setPadding(0, dp(13), 0, dp(6)) }, widthWrap())
        val code = editField("输入电脑终端显示的匹配码", "", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD)
        code.setSingleLine(true)
        manualForm.addView(code, LinearLayout.LayoutParams(MATCH, dp(48)))
        val connect = actionButton("检测并连接")
        manualForm.addView(connect, LinearLayout.LayoutParams(MATCH, dp(46)).apply { topMargin = dp(14) })
        manualForm.addView(label("手机需要能访问电脑上的 Dev Wisp 服务。地址和配对码只用于本机连接。", 11, MUTED).apply {
            setPadding(0, dp(18), 0, 0)
        }, widthWrap())
        connect.setOnClickListener {
            val rawEndpoint = address.text.toString()
            val pairingCode = code.text.toString().trim()
            val normalized = try {
                RemoteApi.normalizeEndpoint(rawEndpoint)
            } catch (error: Exception) {
                status.visibility = View.VISIBLE
                status.text = error.message
                return@setOnClickListener
            }
            if (pairingCode.isBlank()) {
                status.visibility = View.VISIBLE
                status.text = "请输入电脑终端显示的匹配码。"
                return@setOnClickListener
            }
            connect.isEnabled = false
            connect.text = "正在连接…"
            status.visibility = View.VISIBLE
            status.setTextColor(MUTED)
            status.text = "正在连接电脑服务并验证配对码…"
            io.execute {
                try {
                    val paired = RemoteApi(normalized).post("/api/v1/pair", JSONObject().put("code", pairingCode))
                    val newToken = paired.getString("token")
                    handler.post {
                        switchConnection(saveConnectionProfile(normalized, newToken))
                    }
                } catch (error: Exception) {
                    handler.post {
                        connect.isEnabled = true
                        connect.text = "检测并连接"
                        status.setTextColor(ERROR)
                        status.text = error.message ?: "连接失败，请确认电脑服务和匹配码。"
                    }
                }
            }
        }
        setContentView(root)
        installWindowInsets(root)
    }

    private fun qrPairingActions(onPasteBack: (() -> Unit)? = null, beforeLaunch: () -> Unit = {}): View {
        val container = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        container.addView(label("扫描 Web 端设置页面连接管理中的二维码，或从相册选择二维码图片。", 12, MUTED).apply {
            setLineSpacing(dp(2).toFloat(), 1.15f)
            setPadding(0, dp(6), 0, dp(9))
        }, widthWrap())
        val actions = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        actions.addView(dialogTextButton("扫码连接", TEXT) {
            beforeLaunch()
            startQrPairingScanner()
        }.apply { background = rounded(PANEL_INSET, dp(9), BORDER, dp(1)); isFocusable = true },
            LinearLayout.LayoutParams(0, dp(46), 1f))
        actions.addView(dialogTextButton("从相册选二维码", TEXT) {
            beforeLaunch()
            startQrPairingImagePicker()
        }.apply { background = rounded(PANEL_INSET, dp(9), BORDER, dp(1)); isFocusable = true },
            LinearLayout.LayoutParams(0, dp(46), 1f).apply { leftMargin = dp(8) })
        container.addView(actions, widthWrap())
        container.addView(dialogTextButton("粘贴配对链接", TEXT) {
            beforeLaunch()
            showPairingLinkInput(onBack = onPasteBack)
        }.apply { background = rounded(PANEL_INSET, dp(9), BORDER, dp(1)); isFocusable = true },
            LinearLayout.LayoutParams(MATCH, dp(46)).apply { topMargin = dp(8) })
        return container
    }

    private fun startQrPairingScanner(name: String = "") {
        if (qrPairingInProgress) { showToast("正在连接电脑，请稍候。"); return }
        if (!packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) {
            showToast("当前设备没有相机，请粘贴配对链接。")
            showPairingLinkInput(name)
            return
        }
        pendingQrConnectionName = name
        val integrator = IntentIntegrator(this)
            .setCaptureActivity(PairingScannerActivity::class.java)
            .setRequestCode(REQUEST_PAIRING_QR)
            .setDesiredBarcodeFormats(IntentIntegrator.QR_CODE)
            .setPrompt(tr("扫描 Web 端设置页面连接管理中的二维码"))
            .setOrientationLocked(false).setBeepEnabled(false).setBarcodeImageEnabled(false)
            .addExtra(Intents.Scan.SHOW_MISSING_CAMERA_PERMISSION_DIALOG, false)
        try { integrator.initiateScan() }
        catch (_: Exception) {
            pendingQrConnectionName = ""
            showToast("无法打开相机，请粘贴配对链接。")
            showPairingLinkInput(name)
        }
    }

    private fun startQrPairingImagePicker() {
        if (qrPairingInProgress) { showToast("正在连接电脑，请稍候。"); return }
        pendingQrConnectionName = ""
        val intent = Intent(Intent.ACTION_GET_CONTENT).apply {
            type = "image/*"
            addCategory(Intent.CATEGORY_OPENABLE)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        try { startActivityForResult(intent, REQUEST_PAIRING_QR_IMAGE) }
        catch (_: ActivityNotFoundException) { showToast("没有可用的图片选择器。") }
        catch (_: Exception) { showToast("无法打开图片选择器，请重试。") }
    }

    private fun decodePairingQrImage(uri: Uri): String {
        val bitmap = decodePairingQrBitmap(uri) ?: throw IOException("二维码图片无法读取，请重试。")
        try {
            val pixels = IntArray(Math.multiplyExact(bitmap.width, bitmap.height))
            bitmap.getPixels(pixels, 0, bitmap.width, 0, 0, bitmap.width, bitmap.height)
            val hints = mapOf(
                DecodeHintType.POSSIBLE_FORMATS to listOf(BarcodeFormat.QR_CODE),
                DecodeHintType.TRY_HARDER to true,
            )
            var source: LuminanceSource = RGBLuminanceSource(bitmap.width, bitmap.height, pixels)
            repeat(4) {
                val decoded = runCatching {
                    MultiFormatReader().decode(BinaryBitmap(HybridBinarizer(source)), hints)
                }.getOrNull()
                if (decoded != null) return decoded.text
                source = source.rotateCounterClockwise()
            }
        } finally {
            bitmap.recycle()
        }
        throw IllegalArgumentException("图片中没有可识别的二维码，请换一张清晰图片。")
    }

    private fun decodePairingQrBitmap(uri: Uri): Bitmap? {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            runCatching {
                ImageDecoder.decodeBitmap(ImageDecoder.createSource(contentResolver, uri)) { decoder, info, _ ->
                    val sourceDimension = maxOf(info.size.width, info.size.height)
                    val sampleSize = ((sourceDimension + QR_IMAGE_MAX_DIMENSION - 1) / QR_IMAGE_MAX_DIMENSION).coerceAtLeast(1)
                    decoder.setTargetSampleSize(sampleSize)
                    decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
                }
            }.getOrNull()?.let { return it }
        }

        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
        val sourceDimension = maxOf(bounds.outWidth, bounds.outHeight)
        val targetFloor = QR_IMAGE_MAX_DIMENSION * 4 / 5
        var sampleSize = 1
        while (sampleSize <= 512 && sourceDimension / (sampleSize * 2) >= targetFloor) sampleSize *= 2
        return contentResolver.openInputStream(uri)?.use {
            BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply {
                inSampleSize = sampleSize
                inPreferredConfig = Bitmap.Config.ARGB_8888
            })
        }
    }

    private fun showPairingLinkInput(name: String = "", onBack: (() -> Unit)? = null) {
        if (qrPairingInProgress) { showToast("正在连接电脑，请稍候。"); return }
        val input = editField("粘贴 Web 端生成的配对链接", "", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI).apply {
            setSingleLine(true)
            importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
        }
        showInputDialog(
            "使用配对链接", input, "继续",
            cancelLabel = if (onBack == null) "返回" else "返回配对方式",
            onCancel = onBack,
        ) {
            val link = try { PairingLink.parse(input.text.toString()) }
            catch (error: IllegalArgumentException) {
                input.error = tr(error.message.orEmpty())
                return@showInputDialog false
            }
            input.text?.clear()
            handler.post { confirmQrPairing(link, name) }
            true
        }
    }

    private fun confirmQrPairing(raw: String, name: String) {
        val link = try { PairingLink.parse(raw) } catch (error: IllegalArgumentException) {
            showToast(error.message.orEmpty()); return
        }
        confirmQrPairing(link, name)
    }

    private fun confirmQrPairing(link: PairingLink, name: String) {
        if (qrPairingInProgress || isFinishing || isDestroyed) return
        showConfirmDialog("确认连接电脑", "${tr("确认后，App 将获得这台电脑的访问权限。")}\n\n${link.endpoint}", trConnectionAction("连接")) {
            if (qrPairingInProgress) return@showConfirmDialog
            qrPairingInProgress = true
            val generation = connectionGeneration
            val settingsY = settingsScroll?.scrollY?.takeIf { settingsOverlay != null }
            val progress = Dialog(this).apply {
                requestWindowFeature(Window.FEATURE_NO_TITLE)
                setCancelable(false)
                setContentView(label("正在扫码连接电脑…", 13, TEXT).apply {
                    setPadding(dp(22), dp(22), dp(22), dp(22))
                    background = rounded(OPAQUE_PANEL, dp(14), BORDER, dp(1))
                })
                show()
                window?.setBackgroundDrawableResource(android.R.color.transparent)
            }
            qrPairingDialog = progress
            io.execute {
                val result = runCatching { qrPairingClient.redeem(link) }
                handler.post {
                    progress.dismiss()
                    if (qrPairingDialog === progress) qrPairingDialog = null
                    qrPairingInProgress = false
                    if (isFinishing || isDestroyed) return@post
                    result.onSuccess { newToken ->
                        val profile = saveConnectionProfile(link.endpoint, newToken, name)
                        // Save the durable credential before requesting status or conversation data.
                        persistConnectionProfiles()
                        if (generation == connectionGeneration) switchConnection(profile, settingsY)
                        else showToast("新电脑连接已保存，可在连接列表中切换。")
                    }.onFailure { error ->
                        showConfirmDialog("扫码连接失败", error.message ?: "扫码连接失败，请重新生成二维码后重试。", "重新扫码") {
                            startQrPairingScanner(name)
                        }
                    }
                }
            }
        }
    }

    private fun verifySavedConnection(homeAlreadyOpen: Boolean = false) {
        val generation = connectionGeneration
        val api = RemoteApi(endpoint, token)
        io.execute {
            try {
                api.get("/api/v1/codex/status")
                if (!homeAlreadyOpen) handler.post { if (generation == connectionGeneration) openChatHome() }
            } catch (error: Exception) {
                if (error is RemoteApiException && error.statusCode == 401) {
                    handler.post {
                        if (generation != connectionGeneration) return@post
                        updateActiveConnectionToken("")
                        showConnectionPage(error.message ?: "配对已失效，请重新输入匹配码。")
                    }
                } else {
                    handler.post {
                        if (generation != connectionGeneration) return@post
                        if (!homeAlreadyOpen) openChatHome()
                        showStatus("电脑服务暂时无法连接，已保留配对信息，正在重试。")
                    }
                }
            }
        }
    }

    private fun openChatHome() {
        cancelThreadListRequest()
        tokenUsagePanel?.close()
        tokenUsagePanel = null
        abandonQueueEditForHome()
        clearLiveReply()
        socket?.close(1000, "reconnecting")
        socket = null
        socketConnected = false
        outstandingSocketPing = null
        activeThreadId = null
        activeThread = null
        runtime = JSONObject()
        claudeStatus = JSONObject()
        claudeAvailable = false
        claudeStatusMessage = "Claude Code 不可用"
        threads = JSONArray()
        threadListLoading = token.isNotBlank()
        threadListLoadError = null
        scheduledThreadIds.clear()
        models = JSONArray()
        queuedMessages = JSONArray()
        remoteUserMessageOverlays.clear()
        threadFileChanges.clear()
        expandedHarnessMetricsIds.clear()
        finishedTurnStates.clear()
        pendingLiveTurnIds.clear()
        turnLifecycleGeneration++
        running = false
        codexApprovals.clear()
        claudePermissions.clear()
        harnessQuestions.clear()
        harnessQuestionRefreshInFlight = false
        harnessQuestionsSupported = true
        sharedQuestionsSupported = true
        antigravityStatus = JSONObject()
        antigravityStatusRefreshInFlight = false
        deepseekStatus = JSONObject()
        deepseekStatusRefreshInFlight = false
        claudePermissionRefreshGeneration++
        claudePermissionRefreshInFlight = false
        claudePermissionRecoverySupported = true
        claudePermissionUiDirty = false
        pendingCompletionNoticeThreadId = null
        historyLoadingThreadId = null
        historyLoadError = null
        historySelectionGeneration += 1
        visibleHistoryTurnCount = INITIAL_VISIBLE_HISTORY_TURNS
        handler.removeCallbacks(activeThreadRefreshRunnable)
        activeThreadRefreshScheduled = false
        lastActiveThreadRefreshAt = 0L
        sidebarVisible = false
        sidebarProgress = 0f
        workspaceVisible = false
        workspaceProgress = 0f
        workspaceAnimator?.cancel()
        sidebarHost = null
        workspaceHost = null
        workspaceOverlay?.visibility = View.GONE
        workspaceOverlay = null
        workspacePanel = null
        workspaceScrim = null
        workspaceLoader = null
        workspaceRefresher = null
        workspaceUploadStatusView = null
        workspaceUploadBar = null
        workspaceUploadButton = null
        workspaceLoadedPath = null
        workspaceLoadingPath = null
        workspaceCurrentPath = ""
        workspaceRootPath = ""
        workspaceGestureActive = false
        workspacePendingRender = null
        closeTerminal()
        handler.removeCallbacks(messageScrollIdle)
        messageTouchActive = false
        messageScrollSettling = false
        pendingInitialBottomThreadId = null
        bottomRestoreScheduledView = null
        bottomRestoreScheduledSelection = -1L
        messageRenderDeferred = false
        deferredMessageScrollToEnd = false
        deferredMessageRequiresFullRender = false
        deferredMessageTurnIds.clear()
        syncRevisions.clear()
        renderHome()
        restoreConnectionSelection(currentMode).threadId
            ?.let { cachedId ->
                selectThread(
                    JSONObject().put("id", cachedId).put("engine", currentMode),
                    eagerDiskCache = true,
                )
            }
        refreshRuntime()
        refreshThreads(true)
        refreshPins()
        refreshClaudeStatus()
        refreshDeepseekStatus()
        refreshAntigravityStatus()
        refreshModels()
        connectSocket()
        startClaudePermissionRecovery()
        handler.removeCallbacks(refreshRunnable)
        handler.postDelayed(refreshRunnable, 15_000L)
    }

    private fun installWindowInsets(view: View, content: View? = null) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return
        var overlaysInitialized = false
        var imeAnimationDepth = 0
        val update = { insets: WindowInsets ->
            val systemBars = insets.getInsets(
                WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout(),
            )
            val ime = insets.getInsets(WindowInsets.Type.ime())
            val keyboardVisible = insets.isVisible(WindowInsets.Type.ime()) || ime.bottom > systemBars.bottom
            val keyboardJustOpened = keyboardVisible && !imeInsetVisible
            val keyboardVisibilityChanged = keyboardVisible != imeInsetVisible
            val bottom = max(systemBars.bottom, ime.bottom)
            // The IME consumes the first back gesture, so onBackPressed may not run.
            if (keyboardVisibilityChanged && !keyboardVisible) dismissComposerPreferences()
            imeInsetVisible = keyboardVisible
            if (content == null) {
                view.setPadding(systemBars.left, systemBars.top, systemBars.right, bottom)
            } else {
                if (keyboardJustOpened && ::messageScroll.isInitialized) {
                    imeFollowMessageBottom = ::composerInput.isInitialized &&
                        composerInput.hasFocus() && messageNearBottomBeforeIme
                }
                val systemInsetsChanged = !overlaysInitialized ||
                    systemInsetLeft != systemBars.left || systemInsetTop != systemBars.top ||
                    systemInsetRight != systemBars.right || systemInsetBottom != systemBars.bottom
                systemInsetLeft = systemBars.left
                systemInsetTop = systemBars.top
                systemInsetRight = systemBars.right
                systemInsetBottom = systemBars.bottom
                browserBottomInset = bottom
                applyBrowserScreenInsets()
                if (terminalOverlay != null && terminalInputSink?.hasFocus() == true && keyboardVisible) {
                    terminalLockedImeInset = max(terminalLockedImeInset, bottom)
                } else if (terminalOverlay != null && !keyboardVisible && terminalInputSink?.hasActiveComposition != true) {
                    terminalLockedImeInset = 0
                    terminalLockedContentBottom = 0
                }
                val effectiveBottom = max(bottom, terminalLockedImeInset)
                chatContentBottomInset = effectiveBottom
                if (view.paddingLeft != 0 || view.paddingTop != 0 ||
                    view.paddingRight != 0 || view.paddingBottom != 0
                ) view.setPadding(0, 0, 0, 0)
                val contentBottom = effectiveBottom + if (keyboardVisible && queueEditItem != null) dp(8) else 0
                if (content.paddingLeft != 0 || content.paddingTop != 0 ||
                    content.paddingRight != 0 || content.paddingBottom != contentBottom
                ) {
                    content.setPadding(0, 0, 0, contentBottom)
                }
                if (keyboardVisibilityChanged) {
                    updateQueueEditLayout()
                    if (!keyboardVisible) handler.post { flushDeferredMessageRender() }
                }
                if (systemInsetsChanged) {
                    updateInsetAwareOverlays()
                    overlaysInitialized = true
                }
                val terminalKeyboardVisible = keyboardVisible && terminalInputSink?.hasFocus() == true
                terminalImeHiddenUntil = when {
                    terminalKeyboardVisible -> 0L
                    terminalImeVisible -> System.currentTimeMillis() + 500L
                    else -> terminalImeHiddenUntil
                }
                terminalImeVisible = terminalKeyboardVisible
                positionTerminalOverlay()
                if (keyboardJustOpened && imeFollowMessageBottom) {
                    scheduleImeMessageBottomFollow()
                } else if (!keyboardVisible) {
                    imeFollowMessageBottom = false
                    imeFollowScrollQueued = false
                }
            }
        }
        view.setOnApplyWindowInsetsListener { _, insets ->
            if (imeAnimationDepth == 0) update(insets)
            insets
        }
        view.setWindowInsetsAnimationCallback(object : WindowInsetsAnimation.Callback(
            WindowInsetsAnimation.Callback.DISPATCH_MODE_CONTINUE_ON_SUBTREE,
        ) {
            override fun onPrepare(animation: WindowInsetsAnimation) {
                if ((animation.typeMask and WindowInsets.Type.ime()) != 0) imeAnimationDepth++
            }

            override fun onProgress(
                insets: WindowInsets,
                runningAnimations: MutableList<WindowInsetsAnimation>,
            ): WindowInsets {
                update(insets)
                return insets
            }

            override fun onEnd(animation: WindowInsetsAnimation) {
                if ((animation.typeMask and WindowInsets.Type.ime()) != 0) {
                    imeAnimationDepth = (imeAnimationDepth - 1).coerceAtLeast(0)
                    if (imeAnimationDepth == 0) {
                        view.rootWindowInsets?.let(update)
                        if (terminalOverlay != null) {
                            terminalOutputViewport?.post { updateTerminalDimensions(forceSend = true) }
                        }
                        if (imeInsetVisible && imeFollowMessageBottom) scheduleImeMessageBottomFollow()
                    }
                }
            }
        })
        view.requestApplyInsets()
    }

    private fun updateQueueEditImeSpacing() {
        if (!::page.isInitialized) return
        val extraGap = if (imeInsetVisible && queueEditItem != null) dp(8) else 0
        val bottom = chatContentBottomInset + extraGap
        if (page.paddingLeft != 0 || page.paddingTop != 0 || page.paddingRight != 0 || page.paddingBottom != bottom) {
            page.setPadding(0, 0, 0, bottom)
        }
    }

    private fun updateQueueEditLayout() {
        updateQueuePanelVisibility()
    }

    private fun composerInputHeightKey(): String = "composer_input_height_global"

    private fun savedComposerInputHeightDp(): Int {
        val key = composerInputHeightKey()
        if (!prefs.contains(key)) {
            val legacyKey = connectionScopedKey("composer_input_height_$currentMode")
            val previousHeight = if (prefs.contains(legacyKey)) prefs.getInt(legacyKey, 72) else 72
            prefs.edit().putInt(key, previousHeight.coerceIn(45, 260)).apply()
        }
        return prefs.getInt(key, 72).coerceIn(45, 260)
    }

    private fun restoreComposerInputHeight() {
        if (!::composerInputFrame.isInitialized) return
        composerInputFrame.layoutParams = composerInputFrame.layoutParams?.apply {
            height = dp(savedComposerInputHeightDp())
        } ?: return
        composerInputFrame.requestLayout()
    }

    private fun setComposerInputHeight(heightDp: Int, save: Boolean = false) {
        if (!::composerInputFrame.isInitialized) return
        val safeHeight = heightDp.coerceIn(45, 260)
        composerInputFrame.layoutParams = composerInputFrame.layoutParams?.apply {
            height = dp(safeHeight)
        } ?: return
        composerInputFrame.requestLayout()
        if (save) prefs.edit().putInt(composerInputHeightKey(), safeHeight).apply()
    }

    private fun updateQueuePanelVisibility() {
        if (!::queuePanel.isInitialized || !::queueViewport.isInitialized) return
        val showQueue = queuePanel.childCount > 0 && queueEditItem == null && !imeInsetVisible
        queuePanel.visibility = if (showQueue) View.VISIBLE else View.GONE
        queueViewport.visibility = if (showQueue && queueExpanded) View.VISIBLE else View.GONE
    }

    private fun isMessageListNearBottom(): Boolean {
        if (!::messageScroll.isInitialized || !::messageList.isInitialized) return false
        val distanceToBottom = messageList.height - messageScroll.scrollY - messageScroll.height
        return distanceToBottom <= dp(180)
    }

    private fun restoreMessageBottomAfterLayout(threadId: String) {
        val scroll = messageScroll
        val selection = historySelectionGeneration
        if (bottomRestoreScheduledView === scroll && bottomRestoreScheduledSelection == selection) return
        val list = messageList
        val connection = connectionGeneration
        val observer = scroll.viewTreeObserver
        if (!observer.isAlive) return
        bottomRestoreScheduledView = scroll
        bottomRestoreScheduledSelection = selection
        observer.addOnPreDrawListener(object : android.view.ViewTreeObserver.OnPreDrawListener {
            override fun onPreDraw(): Boolean {
                if (observer.isAlive) observer.removeOnPreDrawListener(this)
                if (bottomRestoreScheduledView === scroll && bottomRestoreScheduledSelection == selection) {
                    bottomRestoreScheduledView = null
                    bottomRestoreScheduledSelection = -1L
                }
                if (connection != connectionGeneration || selection != historySelectionGeneration ||
                    activeThreadId != threadId || messageScroll !== scroll || messageList !== list ||
                    pendingInitialBottomThreadId != threadId || !followMessageBottom) return true
                scroll.scrollTo(0, list.height)
                updateScrollToBottomButton()
                if (historyLoadingThreadId != threadId && activeThread?.optJSONArray("turns") != null) {
                    pendingInitialBottomThreadId = null
                }
                return true
            }
        })
    }

    private fun scheduleImeMessageBottomFollow() {
        if (imeFollowScrollQueued || !::messageScroll.isInitialized || !::messageList.isInitialized) return
        imeFollowScrollQueued = true
        messageScroll.postOnAnimation {
            imeFollowScrollQueued = false
            if (imeInsetVisible && imeFollowMessageBottom) {
                messageScroll.scrollTo(0, messageList.height)
            }
        }
    }

    private fun updateInsetAwareOverlays() {
        if (::headerView.isInitialized) {
            headerView.setPadding(dp(10) + systemInsetLeft, systemInsetTop + dp(2), dp(8) + systemInsetRight, dp(2))
            headerView.layoutParams?.let { params ->
                val targetHeight = systemInsetTop + dp(44)
                if (params.height != targetHeight) {
                    params.height = targetHeight
                    headerView.layoutParams = params
                }
            }
        }
        if (::statusView.isInitialized) statusView.setPadding(dp(16) + systemInsetLeft, 0, dp(16) + systemInsetRight, dp(4))
        if (::messageScroll.isInitialized) messageScroll.setPadding(dp(12) + systemInsetLeft, dp(8), dp(12) + systemInsetRight, dp(8))
        if (::welcomeTitleView.isInitialized) welcomeTitleView.setPadding(dp(12) + systemInsetLeft, dp(24), dp(12) + systemInsetRight, dp(24))
        if (::scrollToBottomButton.isInitialized) {
            (scrollToBottomButton.layoutParams as? FrameLayout.LayoutParams)?.let { params ->
                params.rightMargin = dp(16) + systemInsetRight
                scrollToBottomButton.layoutParams = params
            }
        }
        if (::composerSurface.isInitialized) composerSurface.setPadding(
            dp(11) + systemInsetLeft,
            dp(8),
            dp(11) + systemInsetRight,
            dp(6),
        )
        positionComposerFileChanges()
        fun applyNoticeInsets(view: View) {
            (view.layoutParams as? LinearLayout.LayoutParams)?.let { params ->
                params.leftMargin = dp(12) + systemInsetLeft
                params.rightMargin = dp(12) + systemInsetRight
                view.layoutParams = params
            }
        }
        if (::completionNotice.isInitialized) applyNoticeInsets(completionNotice)
        if (::modeSwitchNotice.isInitialized) applyNoticeInsets(modeSwitchNotice)
        applyEdgeDrawerInsets(sidebarHost)
        applyEdgeDrawerInsets(workspaceHost)
        (settingsOverlay?.findViewWithTag<View>(TAG_INSET_CONTENT))?.setPadding(
            systemInsetLeft,
            systemInsetTop,
            systemInsetRight,
            systemInsetBottom,
        )
        positionTerminalOverlay()
        applyBrowserScreenInsets()
    }

    private fun renderHome() {
        expandedComposerFileChangesTurnId = null
        composerFileChangesCleanup?.invoke()
        composerFileChangesCleanup = null
        preferencePopup?.dismiss()
        closeWebPreview()
        root = ChatRootLayout(this).apply { isFocusableInTouchMode = true }
        installThemeBackground(root)
        page = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = when {
                themeName == "custom" -> ColorDrawable(Color.TRANSPARENT)
                retroTheme -> lollipopSystemBarsBackground(DARK)
                else -> ColorDrawable(DARK)
            }
        }
        root.addView(page, FrameLayout.LayoutParams(MATCH, MATCH))
        buildHeader()
        statusView = label("正在连接…", 11, MUTED).apply {
            setPadding(dp(16) + systemInsetLeft, 0, dp(16) + systemInsetRight, dp(4))
            visibility = View.GONE
        }
        page.addView(statusView, widthWrap())
        messageScroll = ScrollView(this).apply {
            isFillViewport = false
            isVerticalScrollBarEnabled = false
            overScrollMode = View.OVER_SCROLL_NEVER
            clipToPadding = false
            setPadding(dp(12) + systemInsetLeft, dp(8), dp(12) + systemInsetRight, dp(8))
        }
        messageList = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        messageScroll.addView(messageList, FrameLayout.LayoutParams(MATCH, WRAP))
        val chatArea = FrameLayout(this).apply {
            clipChildren = false
            setBackgroundColor(if (themeName == "custom") Color.TRANSPARENT else DARK)
        }
        chatArea.addView(messageScroll, FrameLayout.LayoutParams(MATCH, MATCH))
        welcomeTitleView = label("", 18, TEXT, true).apply {
            gravity = Gravity.CENTER
            textAlignment = View.TEXT_ALIGNMENT_CENTER
            breakStrategy = Layout.BREAK_STRATEGY_BALANCED
            maxLines = 2
            setPadding(dp(12) + systemInsetLeft, dp(24), dp(12) + systemInsetRight, dp(24))
            visibility = View.GONE
        }
        chatArea.addView(welcomeTitleView, FrameLayout.LayoutParams(MATCH, MATCH, Gravity.CENTER))
        scrollToBottomButton = iconButton("chevron_down", "回到底部") {
            followMessageBottom = true
            messageScroll.post { messageScroll.smoothScrollTo(0, messageList.height) }
        }.apply {
            imageTintList = retroIconTint(TEXT)
            setPadding(dp(10), dp(10), dp(10), dp(10))
            background = rounded(PANEL, dp(21), BORDER, dp(1))
            elevation = dp(3).toFloat()
            visibility = View.GONE
        }
        chatArea.addView(scrollToBottomButton, FrameLayout.LayoutParams(dp(42), dp(42), Gravity.END or Gravity.BOTTOM).apply {
            rightMargin = dp(16) + systemInsetRight
            bottomMargin = dp(12)
        })
        messageScroll.setOnScrollChangeListener { _, _, _, _, _ ->
            if (!imeInsetVisible) messageNearBottomBeforeIme = isMessageListNearBottom()
            if (messageTouchActive && !isMessageListNearBottom()) {
                followMessageBottom = false
                pendingInitialBottomThreadId = null
            }
            if (messageScrollSettling && !messageTouchActive) {
                handler.removeCallbacks(messageScrollIdle)
                handler.postDelayed(messageScrollIdle, 160L)
            }
            updateScrollToBottomButton()
            if (showTranslatedMessages()) {
                handler.removeCallbacks(assistantTranslationScan)
                handler.postDelayed(assistantTranslationScan, 180L)
            }
        }
        messageScroll.setOnTouchListener { _, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    messageTouchActive = true
                    messageScrollTouchGeneration++
                    messageScrollSettling = true
                    handler.removeCallbacks(messageScrollIdle)
                    if (imeInsetVisible) imeFollowMessageBottom = false
                    else messageNearBottomBeforeIme = isMessageListNearBottom()
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    messageTouchActive = false
                    handler.removeCallbacks(messageScrollIdle)
                    handler.postDelayed(messageScrollIdle, 160L)
                    messageScroll.post { if (isMessageListNearBottom()) followMessageBottom = true }
                }
            }
            false
        }
        page.addView(chatArea, LinearLayout.LayoutParams(MATCH, 0, 1f))
        buildQueuePanel()
        buildCompletionNotice()
        buildModeSwitchNotice()
        buildComposer()
        buildSidebar()
        setContentView(root)
        root.requestFocus()
        installWindowInsets(root, page)
        root.post { if (::root.isInitialized && workspaceOverlay == null) ensureWorkspaceBrowser() }
        renderHeader()
        renderMessages(false)
        renderQueue()
        renderSidebar(force = true)
    }

    private fun buildHeader() {
        headerView = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(10), dp(2), dp(8), dp(2))
            background = if (retroTheme) lollipopActionBarBackground() else ColorDrawable(Color.TRANSPARENT)
        }
        val menu = iconButton("menu", "打开对话列表") { setSidebarVisible(true) }.apply {
            if (retroTheme) {
                imageTintList = null
                background = android1SegmentButtonBackground()
            }
        }
        val actionSize = if (retroTheme) dp(42) else dp(40)
        if (pixelTheme) menu.setPadding(dp(5), dp(5), dp(5), dp(5))
        headerView.addView(menu, LinearLayout.LayoutParams(actionSize, actionSize))
        val titleColumn = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER_VERTICAL; setPadding(dp(4), 0, dp(4), 0) }
        val titleBaseSize = if (retroTheme) 18 else 15
        titleView = label(appDisplayName, titleBaseSize, if (retroTheme) ANDROID1_TITLE_TEXT else TEXT, true).apply { maxLines = 1; ellipsize = android.text.TextUtils.TruncateAt.END }
        titleColumn.addView(titleView, widthWrap())
        headerView.addView(titleColumn, LinearLayout.LayoutParams(0, WRAP, 1f))
        modeSwitchButtons = ChatEngines.all.filter { it != currentMode }.map { engine ->
            iconButton(engineIcon(engine), "切换到 ${ChatEngines.label(engine)}") { switchMode(engine) }.also { button ->
                setBrandIcon(button, engine, if (retroTheme) 12 else 9)
                headerView.addView(button, LinearLayout.LayoutParams(actionSize, actionSize))
            }
        }
        headerView.addView(iconButton("terminal", "打开终端") { showTerminal() }.apply {
            if (retroTheme) {
                imageTintList = null
                background = android1SegmentButtonBackground()
            }
            if (pixelTheme) setPadding(dp(5), dp(5), dp(5), dp(5))
        }, LinearLayout.LayoutParams(actionSize, actionSize))
        headerView.addView(iconButton("folder", "打开文件树") { showWorkspaceBrowser() }.apply {
            if (retroTheme) {
                imageTintList = null
                background = android1SegmentButtonBackground()
            }
            if (pixelTheme) setPadding(dp(5), dp(5), dp(5), dp(5))
        }, LinearLayout.LayoutParams(actionSize, actionSize))
        page.addView(headerView, LinearLayout.LayoutParams(MATCH, dp(if (pixelTheme) 48 else if (retroTheme) 42 else 44)))
    }

    private fun buildQueuePanel() {
        queueTouchActive = false
        queueRenderDirty = false
        queuePanel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(2), dp(2), dp(2), 0)
            visibility = View.GONE
        }
        queueContent = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
        }
        queueViewport = object : ScrollView(this) {
            override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
                val screenLimit = (resources.displayMetrics.heightPixels * .3f).roundToInt()
                val available = if (View.MeasureSpec.getMode(heightMeasureSpec) == View.MeasureSpec.UNSPECIFIED) screenLimit
                    else min(screenLimit, View.MeasureSpec.getSize(heightMeasureSpec))
                super.onMeasure(widthMeasureSpec, View.MeasureSpec.makeMeasureSpec(available, View.MeasureSpec.AT_MOST))
                // Measure real rows so image previews and font scaling count toward the two-message limit.
                val twoMessagesHeight = queueContent.paddingTop + queueContent.paddingBottom +
                    (0 until min(2, queueContent.childCount)).sumOf { index ->
                        val child = queueContent.getChildAt(index)
                        val margins = child.layoutParams as LinearLayout.LayoutParams
                        child.measuredHeight + margins.topMargin + margins.bottomMargin
                    }
                if (measuredHeight > twoMessagesHeight) {
                    super.onMeasure(widthMeasureSpec, View.MeasureSpec.makeMeasureSpec(twoMessagesHeight, View.MeasureSpec.AT_MOST))
                }
            }

            override fun dispatchTouchEvent(event: MotionEvent): Boolean {
                queueTouchActive = true
                try {
                    return super.dispatchTouchEvent(event)
                } finally {
                    val finished = event.actionMasked == MotionEvent.ACTION_UP || event.actionMasked == MotionEvent.ACTION_CANCEL
                    queueTouchActive = !finished
                    if (finished && queueRenderDirty) post { renderQueue() }
                }
            }
        }.apply {
            visibility = View.GONE
            isVerticalScrollBarEnabled = true
            scrollBarStyle = View.SCROLLBARS_INSIDE_OVERLAY
            overScrollMode = View.OVER_SCROLL_NEVER
            addView(queueContent, FrameLayout.LayoutParams(MATCH, WRAP))
        }
    }

    private fun buildCompletionNotice() {
        completionNotice = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(10), dp(6), dp(6), dp(6))
            background = rounded(PANEL, dp(12), BORDER, dp(1))
            visibility = View.GONE
            elevation = dp(3).toFloat()
        }
        page.addView(completionNotice, LinearLayout.LayoutParams(MATCH, WRAP).apply {
            leftMargin = dp(12); rightMargin = dp(12); bottomMargin = dp(5)
        })
    }

    private fun showCompletionNotice(threadId: String, engine: String) {
        if (!::completionNotice.isInitialized || engine == currentMode) return
        completionNoticeThreadId = threadId
        completionNoticeEngine = engine
        completionNotice.removeAllViews()
        val brand = ImageView(this).apply {
            setBrandIcon(this, engine)
            contentDescription = ChatEngines.label(engine)
        }
        completionNotice.addView(brand, LinearLayout.LayoutParams(dp(22), dp(22)).apply { rightMargin = dp(9) })
        val thread = findThread(threadId)
        val copy = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        copy.addView(label(thread?.let(::threadTitle)?.let { "“$it”${tr("已完成回复")}" } ?: tr("另一模式的对话已完成回复"), 12, TEXT, true, translateUi = false), widthWrap())
        copy.addView(label("${ChatEngines.label(engine)} 已完成 · 点击查看", 10, MUTED), widthWrap())
        completionNotice.addView(copy, LinearLayout.LayoutParams(0, WRAP, 1f))
        completionNotice.addView(ImageView(this).apply {
            setBrandIcon(this, currentMode)
            contentDescription = "当前${ChatEngines.label(currentMode)}模式"
        }, LinearLayout.LayoutParams(dp(19), dp(19)).apply { rightMargin = dp(3) })
        completionNotice.addView(iconButton("close", "关闭完成提示") { dismissCompletionNotice() }, LinearLayout.LayoutParams(dp(30), dp(30)))
        completionNotice.setOnClickListener {
            val target = completionNoticeThreadId?.let(::findThread)
            if (target != null) selectThread(target) else {
                pendingCompletionNoticeThreadId = completionNoticeThreadId
                refreshThreads(true)
            }
            dismissCompletionNotice()
        }
        completionNotice.visibility = View.VISIBLE
        completionNoticeDismissRunnable?.let(handler::removeCallbacks)
        completionNoticeDismissRunnable = Runnable { dismissCompletionNotice() }.also { handler.postDelayed(it, 3_500L) }
    }

    private fun dismissCompletionNotice() {
        completionNoticeDismissRunnable?.let(handler::removeCallbacks)
        completionNoticeDismissRunnable = null
        completionNoticeThreadId = null
        completionNoticeEngine = null
        if (::completionNotice.isInitialized) completionNotice.visibility = View.GONE
    }

    private fun buildModeSwitchNotice() {
        modeSwitchNotice = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(10), dp(6), dp(6), dp(6))
            background = rounded(PANEL, dp(12), BORDER, dp(1))
            visibility = View.GONE
        }
        page.addView(modeSwitchNotice, LinearLayout.LayoutParams(MATCH, WRAP).apply {
            leftMargin = dp(12); rightMargin = dp(12); bottomMargin = dp(5)
        })
    }

    private fun showModeSwitchNotice(previousMode: String, newMode: String) {
        if (!::modeSwitchNotice.isInitialized) return
        modeSwitchNotice.removeAllViews()
        listOf(previousMode, newMode).forEachIndexed { index, engine ->
            modeSwitchNotice.addView(ImageView(this).apply {
                setBrandIcon(this, engine)
                contentDescription = ChatEngines.label(engine)
            }, LinearLayout.LayoutParams(dp(19), dp(19)).apply { if (index == 0) rightMargin = dp(4) else leftMargin = dp(4) })
            if (index == 0) {
                if (retroTheme) modeSwitchNotice.addView(ImageView(this).apply {
                    setPixelAwareImageResource(iconResource("chevron_right"))
                    imageTintList = null
                }, LinearLayout.LayoutParams(dp(16), dp(16)))
                else modeSwitchNotice.addView(label("→", 13, MUTED, true), LinearLayout.LayoutParams(WRAP, WRAP))
            }
        }
        val modeLabel = ChatEngines.label(newMode)
        val copy = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(8), 0, 0, 0) }
        copy.addView(label("已切换到 $modeLabel", 12, TEXT, true), widthWrap())
        copy.addView(label("新消息将发送到当前模式", 10, MUTED), widthWrap())
        modeSwitchNotice.addView(copy, LinearLayout.LayoutParams(0, WRAP, 1f))
        modeSwitchNotice.addView(iconButton("close", "关闭模式提示") { dismissModeSwitchNotice() }, LinearLayout.LayoutParams(dp(30), dp(30)))
        modeSwitchNotice.visibility = View.VISIBLE
        modeSwitchDismissRunnable?.let(handler::removeCallbacks)
        modeSwitchDismissRunnable = Runnable { dismissModeSwitchNotice() }.also { handler.postDelayed(it, 2_800L) }
    }

    private fun dismissModeSwitchNotice() {
        modeSwitchDismissRunnable?.let(handler::removeCallbacks)
        modeSwitchDismissRunnable = null
        if (::modeSwitchNotice.isInitialized) modeSwitchNotice.visibility = View.GONE
    }

    private fun buildComposer() {
        tokenUsagePanel?.close()
        tokenUsagePanel = TokenUsagePanel(this, handler, TEXT, MUTED, BORDER, ::tr,
            { value, size, color, bold -> label(value, size, color, bold, translateUi = false) },
            { title, populate -> showBrowserDialog(title, titleSize = TokenUsagePanel.DETAILS_TITLE_SIZE, populate = populate) })
        tokenUsagePanel?.setContext(endpoint, token, currentMode, activeThreadId, running)
        if (foreground) tokenUsagePanel?.resume()
        composerGlowAnimator?.cancel()
        composerGlowAnimator = null
        composerGlowRunning = false
        composerDock = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(12), dp(2), dp(12), dp(2))
            background = ColorDrawable(Color.TRANSPARENT)
            clipChildren = false
            clipToPadding = false
        }
        composerFileChanges = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
        }
        composerDock.addView(composerFileChanges, LinearLayout.LayoutParams(MATCH, WRAP))
        composerFileChangesPopover = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
            setPadding(dp(8), dp(2), dp(8), dp(6))
            background = rounded(OPAQUE_PANEL, dp(if (retroTheme) 4 else 14), BORDER, dp(1))
            elevation = dp(6).toFloat()
        }
        root.addView(composerFileChangesPopover, FrameLayout.LayoutParams(WRAP, WRAP, Gravity.TOP or Gravity.LEFT))
        val composer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(11) + systemInsetLeft, dp(8), dp(11) + systemInsetRight, dp(6))
            composerGlowDrawable = ComposerGlowDrawable(composerGlowColor(), dp(if (retroTheme) 10 else 27).toFloat(), composerGlowOpacity())
            if (retroTheme) {
                background = if (pixelTheme) pixelFrameBackground(R.drawable.pixel_frame_strip, PANEL)
                    else rounded(PANEL, dp(2), BORDER, dp(1))
                elevation = 0f
            } else {
                background = LayerDrawable(arrayOf(composerGlassBackground(), composerGlowDrawable))
                outlineProvider = object : ViewOutlineProvider() {
                    override fun getOutline(view: View, outline: Outline) {
                        outline.setRoundRect(0, 0, view.width, view.height, dp(27).toFloat())
                        outline.alpha = if (lightTheme) .28f else .48f
                    }
                }
                elevation = dp(8).toFloat()
            }
        }
        composerSurface = composer
        composer.addView(queuePanel, LinearLayout.LayoutParams(MATCH, WRAP))
        composer.addView(queueViewport, LinearLayout.LayoutParams(MATCH, WRAP).apply { bottomMargin = dp(2) })
        queueEditBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            visibility = View.GONE
        }
        queueEditBar.addView(label("正在修改排队消息", 12, SUBTLE, true), LinearLayout.LayoutParams(0, dp(32), 1f))
        queueEditBar.addView(iconButton("close", "取消修改排队消息") { finishQueueEdit(false) }, LinearLayout.LayoutParams(dp(32), dp(32)))
        composer.addView(queueEditBar, LinearLayout.LayoutParams(MATCH, dp(32)))
        val draftInput = ComposerInputView(this).apply {
            sendScope = { "${draftStorageKey()}:${queueEditOwnerId.orEmpty()}" }
            onSendRequest = {
                if (settingsOverlay == null && browserScreen == null && !sidebarVisible) sendCurrentMessage()
            }
        }
        composerInput = editField("发送消息…", "", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES or
            InputType.TYPE_TEXT_FLAG_MULTI_LINE, draftInput).apply {
            minHeight = dp(44)
            maxLines = Int.MAX_VALUE
            gravity = Gravity.TOP or Gravity.START
            setHorizontallyScrolling(false)
            isVerticalScrollBarEnabled = false
            overScrollMode = View.OVER_SCROLL_IF_CONTENT_SCROLLS
            draftInput.sendMode = composerSendMode()
            setPadding(dp(36), dp(5), dp(2), dp(4))
            setLineSpacing(dp(2).toFloat(), 1.25f)
            background = null
            setOnFocusChangeListener { _, hasFocus ->
                if (hasFocus) {
                    dismissComposerPreferences()
                    if (!imeInsetVisible) messageNearBottomBeforeIme = isMessageListNearBottom()
                }
            }
            setOnTouchListener { view, event ->
                when (event.actionMasked) {
                    MotionEvent.ACTION_DOWN -> {
                        dismissComposerPreferences()
                        view.parent?.requestDisallowInterceptTouchEvent(true)
                        if (!imeInsetVisible) messageNearBottomBeforeIme = isMessageListNearBottom()
                    }
                    MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL ->
                        view.parent?.requestDisallowInterceptTouchEvent(false)
                }
                false
            }
            addTextChangedListener(SimpleTextWatcher { value ->
                if (translationSendPending) {
                    translationSendPending = false
                    translationSendGeneration++
                    setSendBusy(false)
                }
                if (queueEditItem == null) prefs.edit().putString(draftStorageKey(), value).apply()
                updateSendButton()
                scheduleTranslationPreview()
            })
        }
        composerInputFrame = FrameLayout(this).apply {
            clipChildren = true
            clipToPadding = true
            addView(composerInput, FrameLayout.LayoutParams(MATCH, MATCH))
            val resizeGlyph = LinearLayout(this@MainActivity).apply {
                orientation = LinearLayout.VERTICAL
                gravity = Gravity.CENTER
                isFocusable = false
                isClickable = false
                for (icon in listOf("chevron_up", "chevron_down")) {
                    addView(ImageView(this@MainActivity).apply {
                        scaleType = ImageView.ScaleType.FIT_CENTER
                        setPixelAwareImageResource(iconResource(icon))
                        imageTintList = retroIconTint(MUTED)
                    }, LinearLayout.LayoutParams(dp(12), dp(9)))
                }
            }
            val resizeHandle = FrameLayout(this@MainActivity).apply {
                contentDescription = "上下拖动调整输入框高度"
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
                isFocusable = true
                isClickable = true
                setBackground(if (retroTheme) android1SegmentButtonBackground() else rounded(Color.TRANSPARENT, dp(6)))
                addView(resizeGlyph, FrameLayout.LayoutParams(dp(24), dp(20), Gravity.CENTER))
                var dragStartY = 0f
                var dragStartHeightDp = 72
                setOnTouchListener { view, event ->
                    val density = resources.displayMetrics.density
                    when (event.actionMasked) {
                        MotionEvent.ACTION_DOWN -> {
                            view.parent?.requestDisallowInterceptTouchEvent(true)
                            val currentHeight = composerInputFrame.height.takeIf { it > 0 }
                                ?: composerInputFrame.layoutParams.height
                            dragStartY = event.rawY
                            dragStartHeightDp = (currentHeight / density).toInt()
                            true
                        }
                        MotionEvent.ACTION_MOVE -> {
                            setComposerInputHeight((dragStartHeightDp - (event.rawY - dragStartY) / density).toInt())
                            true
                        }
                        MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                            view.parent?.requestDisallowInterceptTouchEvent(false)
                            val finalHeight = (composerInputFrame.layoutParams.height / density).toInt()
                            setComposerInputHeight(finalHeight, save = true)
                            dragStartY = 0f
                            dragStartHeightDp = savedComposerInputHeightDp()
                            true
                        }
                        else -> true
                    }
                }
            }
            addView(resizeHandle, FrameLayout.LayoutParams(dp(36), dp(30), Gravity.TOP or Gravity.START))
        }
        composerInputFrame.layoutParams = LinearLayout.LayoutParams(MATCH, dp(savedComposerInputHeightDp()))
        attachmentStrip = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            clipChildren = false
            clipToPadding = false
        }
        attachmentScroll = HorizontalScrollView(this).apply {
            isHorizontalScrollBarEnabled = false
            overScrollMode = View.OVER_SCROLL_NEVER
            clipChildren = false
            clipToPadding = false
            visibility = View.GONE
            addView(attachmentStrip, FrameLayout.LayoutParams(WRAP, MATCH))
        }
        // Keep attachment previews above the editable text, matching the web composer.
        // A fixed-height horizontal strip prevents long filenames or multiple images
        // from growing the input field vertically.
        composer.addView(attachmentScroll, LinearLayout.LayoutParams(MATCH, dp(60)).apply {
            bottomMargin = dp(3)
        })
        translationPreviewView = label("", 11, SUBTLE, translateUi = false).apply {
            visibility = View.GONE
            maxLines = 4
            ellipsize = android.text.TextUtils.TruncateAt.END
            setPadding(dp(9), dp(7), dp(9), dp(7))
            background = rounded(PANEL_INSET, dp(9), BORDER, dp(1))
        }
        composer.addView(translationPreviewView, LinearLayout.LayoutParams(MATCH, WRAP).apply { bottomMargin = dp(4) })
        composer.addView(composerInputFrame, LinearLayout.LayoutParams(MATCH, dp(savedComposerInputHeightDp())))

        if (retroTheme) {
            composer.addView(View(this).apply { setBackgroundColor(BORDER) }, LinearLayout.LayoutParams(MATCH, dp(1)).apply {
                topMargin = dp(4)
                bottomMargin = dp(3)
            })
        }
        val footer = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val footerHeight = if (retroTheme) 46 else 40
        val controlHeight = dp(34)
        val preferenceInk = when (themeName) {
            "light" -> Color.rgb(65, 75, 91)
            "warm" -> Color.rgb(98, 77, 59)
            "custom" -> TEXT
            else -> if (retroTheme) SUBTLE else Color.rgb(232, 233, 237)
        }
        val preferences = ComposerPreferences(nativeChatUi).create(preferenceInk, controlHeight,
            if (retroTheme) lollipopRipple() else composerGlassControlBackground(), ::showComposerPreferences, ::resizeComposerPreferenceButton)
        composerModelLabel = preferences.model
        composerEffortLabel = preferences.effort
        composerPreferenceButton = preferences.button
        val preferenceSlot = preferences.slot
        footer.addView(preferenceSlot, LinearLayout.LayoutParams(0, dp(footerHeight), 1f).apply { rightMargin = dp(8) })
        composerNewline = label("换行", 12, preferenceInk, true).apply {
            gravity = Gravity.CENTER
            minimumWidth = dp(44)
            setPadding(dp(9), 0, dp(9), 0)
            isFocusable = true
            background = if (retroTheme) lollipopRipple() else composerGlassControlBackground()
            visibility = if (draftInput.sendMode == ComposerSendMode.ENTER) View.VISIBLE else View.GONE
            setOnClickListener {
                dismissComposerPreferences()
                draftInput.insertLineBreak()
            }
        }
        footer.addView(composerNewline, LinearLayout.LayoutParams(WRAP, controlHeight).apply { marginEnd = dp(6) })
        sendButton = ComposerActions(nativeChatUi).appendTo(footer, controlHeight,
            controlBackground = ::composerGlassControlBackground,
            sendBackground = {
                if (retroTheme) lollipopFabBackground(LOLLIPOP_PRIMARY)
                else rounded(if (lightTheme) Color.rgb(35, 38, 43) else Color.rgb(228, 230, 235), dp(17))
            },
            onSchedule = ::chooseScheduledSendTime,
            onAttach = ::chooseAttachment,
            onSend = {
                when {
                    queueEditItem != null -> finishQueueEdit(true)
                    composerInput.text.isNotBlank() || selectedFiles.isNotEmpty() -> sendCurrentMessage()
                    running -> interruptTurn()
                    activeThreadId?.let { threadTitleKey(it) in pausedThreadKeys } == true -> continueInterruptedTurn()
                    else -> sendCurrentMessage()
                }
            },
            onSendLongPress = ::sendCurrentMessageImmediately,
        )
        composer.addView(footer, LinearLayout.LayoutParams(MATCH, dp(footerHeight)))
        composerSendHint = label("点按排队 · 长按插队", 11, MUTED).apply {
            gravity = Gravity.END
            maxLines = 2
            visibility = View.GONE
            setPadding(0, dp(2), dp(2), dp(2))
            accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        }.also { composer.addView(it, LinearLayout.LayoutParams(MATCH, WRAP)) }
        composerDock.addView(composer, LinearLayout.LayoutParams(MATCH, WRAP))
        tokenUsagePanel?.composerRow()?.let { composerDock.addView(it, LinearLayout.LayoutParams(MATCH, WRAP)) }
        page.addView(composerDock, LinearLayout.LayoutParams(MATCH, WRAP))
        val overlayRoot = root
        val overlayDock = composerDock
        val overlayFiles = composerFileChangesPopover
        val fileSummary = composerFileChanges
        val positionFiles = View.OnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> positionComposerFileChanges() }
        overlayRoot.addOnLayoutChangeListener(positionFiles)
        overlayDock.addOnLayoutChangeListener(positionFiles)
        overlayFiles.addOnLayoutChangeListener(positionFiles)
        fileSummary.addOnLayoutChangeListener(positionFiles)
        composerFileChangesCleanup = {
            overlayRoot.removeOnLayoutChangeListener(positionFiles)
            overlayDock.removeOnLayoutChangeListener(positionFiles)
            overlayFiles.removeOnLayoutChangeListener(positionFiles)
            fileSummary.removeOnLayoutChangeListener(positionFiles)
        }
        if (queueEditItem != null) {
            queueEditBar.visibility = View.VISIBLE
            composerInput.hint = tr("编辑排队消息…")
        }
        renderAttachmentStrip()
        updateComposerPreferences()
        updateSendButton()
        updateComposerRunningGlow(running)
        updateComposerFileChanges()
    }

    private fun composerGlassBackground(): Drawable {
        val fills = when (themeName) {
            "pixel" -> intArrayOf(PIXEL_PANEL_INSET, PIXEL_PANEL)
            "lollipop" -> intArrayOf(
                Color.rgb(40, 45, 46),
                Color.rgb(28, 32, 33),
            )
            "light" -> intArrayOf(
                colorWithAlpha(Color.rgb(249, 251, 255), .98f),
                colorWithAlpha(Color.rgb(232, 238, 248), .97f),
            )
            "warm" -> intArrayOf(
                colorWithAlpha(Color.rgb(255, 251, 244), .94f),
                colorWithAlpha(Color.rgb(247, 237, 224), .88f),
            )
            "custom" -> intArrayOf(
                colorWithAlpha(OPAQUE_PANEL, .58f),
                colorWithAlpha(OPAQUE_PANEL, .68f),
                colorWithAlpha(OPAQUE_PANEL, .72f),
            )
            else -> intArrayOf(
                colorWithAlpha(Color.rgb(62, 63, 67), .78f),
                colorWithAlpha(Color.rgb(44, 45, 49), .86f),
                colorWithAlpha(Color.rgb(38, 39, 43), .92f),
            )
        }
        val highlight = when (themeName) {
            "pixel" -> PIXEL_BORDER_LIGHT
            "lollipop" -> Color.rgb(70, 78, 81)
            "warm" -> Color.rgb(255, 249, 238)
            "custom" -> parseThemeColor(KEY_CUSTOM_TEXT, DEFAULT_CUSTOM_TEXT)
            else -> Color.rgb(229, 234, 249)
        }
        val border = when (themeName) {
            "pixel" -> PIXEL_BORDER
            "lollipop" -> Color.rgb(84, 98, 103)
            "custom" -> colorWithAlpha(parseThemeColor(KEY_CUSTOM_TEXT, DEFAULT_CUSTOM_TEXT), .28f)
            "warm" -> Color.rgb(216, 202, 182)
            "light" -> Color.TRANSPARENT
            else -> colorWithAlpha(Color.WHITE, .17f)
        }
        val cornerRadius = when {
            pixelTheme -> 0
            retroTheme -> 10
            else -> 27
        }
        val sheen = when (themeName) {
            "light" -> .28f
            "warm" -> .48f
            "custom" -> .12f
            else -> .13f
        }
        return ComposerGlassDrawable(fills, highlight, border, dp(cornerRadius).toFloat(), sheen)
    }

    private fun composerGlassControlBackground(): Drawable {
        val colors = when (themeName) {
            "light" -> intArrayOf(colorWithAlpha(Color.WHITE, .9f), colorWithAlpha(Color.rgb(231, 236, 243), .78f))
            "warm" -> intArrayOf(colorWithAlpha(Color.rgb(255, 253, 249), .9f), colorWithAlpha(Color.rgb(236, 221, 202), .78f))
            "custom" -> intArrayOf(
                colorWithAlpha(blendColors(OPAQUE_PANEL, TEXT, .09f), .92f),
                colorWithAlpha(OPAQUE_PANEL, .86f),
            )
            else -> intArrayOf(colorWithAlpha(Color.WHITE, .14f), colorWithAlpha(Color.WHITE, .075f))
        }
        val edge = when (themeName) {
            "light" -> colorWithAlpha(Color.rgb(119, 132, 151), .18f)
            "warm" -> colorWithAlpha(Color.rgb(153, 119, 81), .19f)
            "custom" -> BORDER
            else -> colorWithAlpha(Color.WHITE, .09f)
        }
        return GradientDrawable(GradientDrawable.Orientation.TL_BR, colors).apply {
            cornerRadius = dp(22).toFloat()
            setStroke(dp(1), edge)
        }
    }

    private fun composerMenuGlassBackground(area: Rect): Drawable {
        val surface = when (themeName) {
            "light" -> Color.rgb(239, 244, 252)
            "warm" -> Color.rgb(250, 242, 232)
            "custom" -> OPAQUE_PANEL
            else -> Color.rgb(25, 29, 39)
        }
        val edge = when (themeName) {
            "light" -> colorWithAlpha(Color.rgb(102, 121, 154), .3f)
            "warm" -> colorWithAlpha(Color.rgb(145, 112, 76), .3f)
            "custom" -> BORDER
            else -> colorWithAlpha(Color.rgb(221, 230, 255), .24f)
        }
        val sheen = when (themeName) {
            "light" -> .82f
            "warm" -> .72f
            "custom" -> .21f
            else -> .19f
        }
        val glass = ComposerGlassDrawable(
            intArrayOf(colorWithAlpha(surface, .76f), colorWithAlpha(surface, .84f)),
            if (themeName == "custom") TEXT else Color.WHITE,
            edge, dp(16).toFloat(), sheen,
        )
        val backdrop = captureFrostedBackdrop(root, area, dp(26).toFloat()) ?: return glass
        return LayerDrawable(arrayOf(
            BitmapDrawable(resources, backdrop).apply {
                gravity = Gravity.FILL
                setFilterBitmap(true)
            },
            glass,
        ))
    }

    private fun composerGlowColor(): Int = when (themeName) {
        "pixel" -> PIXEL_BLUE
        "lollipop" -> Color.rgb(111, 157, 197)
        "light" -> Color.rgb(65, 88, 135)
        "warm" -> Color.rgb(143, 113, 86)
        "custom" -> parseThemeColor(KEY_CUSTOM_TEXT, DEFAULT_CUSTOM_TEXT)
        else -> Color.WHITE
    }

    private fun composerGlowOpacity(): Float = when (themeName) {
        "pixel" -> 0f
        "lollipop" -> 0f
        "light" -> .30f
        "warm", "custom" -> .29f
        else -> .38f
    }

    private fun updateComposerRunningGlow(isRunning: Boolean) {
        if (!::composerGlowDrawable.isInitialized || composerGlowRunning == isRunning) return
        composerGlowRunning = isRunning
        composerGlowAnimator?.cancel()
        composerGlowAnimator = null
        if (retroTheme) {
            composerGlowDrawable.setIntensity(0f)
            return
        }
        if (!isRunning) {
            composerGlowAnimator = ValueAnimator.ofFloat(composerGlowDrawable.currentIntensity(), 0f).apply {
                duration = 220L
                addUpdateListener { animator -> composerGlowDrawable.setIntensity(animator.animatedValue as Float) }
                start()
            }
            return
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !ValueAnimator.areAnimatorsEnabled()) {
            composerGlowDrawable.setIntensity(.68f)
            return
        }
        composerGlowDrawable.setIntensity(.24f)
        composerGlowAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = 2_800L
            repeatMode = ValueAnimator.REVERSE
            repeatCount = ValueAnimator.INFINITE
            interpolator = android.view.animation.AccelerateDecelerateInterpolator()
            addUpdateListener { animator ->
                val phase = animator.animatedValue as Float
                composerGlowDrawable.setIntensity(.24f + phase * .68f)
            }
            start()
        }
    }

    private fun buildSidebar() {
        drawer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
        }
        val brand = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(2), 0, 0, dp(2))
        }
        val brandMarkSize = dp(if (retroTheme) 40 else 36)
        sidebarBrandMark = ImageView(this).apply {
            setImageResource(R.drawable.devwisp)
            imageTintList = null
            background = null
            setPadding(0, 0, 0, 0)
            scaleType = ImageView.ScaleType.FIT_CENTER
            adjustViewBounds = true
            contentDescription = appDisplayName
        }
        brand.addView(sidebarBrandMark, LinearLayout.LayoutParams(brandMarkSize, brandMarkSize).apply { rightMargin = dp(10) })
        val brandCopy = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER_VERTICAL }
        brandCopy.addView(label(appDisplayName, if (retroTheme) 18 else 15, TEXT, true), widthWrap())
        brandCopy.addView(label("对话工作台", if (retroTheme) 12 else 10, MUTED), widthWrap())
        brand.addView(brandCopy, LinearLayout.LayoutParams(0, brandMarkSize, 1f))
        drawer.addView(brand, LinearLayout.LayoutParams(MATCH, dp(44)))

        val searchBox = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(10), 0, dp(8), 0)
            background = rounded(PANEL_INSET, dp(10), BORDER, dp(1))
        }
        val searchIcon = ImageView(this).apply {
            setPixelAwareImageResource(sidebarIconResource("search"))
            imageTintList = retroIconTint(MUTED)
            contentDescription = "搜索"
        }
        searchBox.addView(searchIcon, LinearLayout.LayoutParams(dp(18), dp(18)).apply { rightMargin = dp(8) })
        drawerSearch = EditText(this).apply {
            hint = tr("搜索聊天记录")
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_AUTO_CORRECT
            setSingleLine(true)
            textSize = adjustedTextSize(13)
            typeface = themedTypeface()
            setTag(R.id.base_text_size, 13f)
            setTextColor(TEXT)
            setHintTextColor(MUTED)
            background = null
            setPadding(0, 0, 0, 0)
            imeOptions = EditorInfo.IME_ACTION_SEARCH
            addTextChangedListener(SimpleTextWatcher { renderSidebar(force = true) })
        }
        searchBox.addView(drawerSearch, LinearLayout.LayoutParams(0, MATCH, 1f))
        searchBox.addView(sidebarIconButton("close", "清除搜索") { drawerSearch.setText("") }.apply {
            setPadding(dp(10), dp(10), dp(10), dp(10))
            visibility = View.GONE
            tag = "sidebar_search_clear"
        }, LinearLayout.LayoutParams(dp(32), dp(32)))
        drawerSearch.addTextChangedListener(SimpleTextWatcher { value ->
            searchBox.findViewWithTag<View>("sidebar_search_clear")?.visibility = if (value.isBlank()) View.GONE else View.VISIBLE
        })
        val searchRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        searchRow.addView(searchBox, LinearLayout.LayoutParams(0, MATCH, 4f))
        sidebarNewThreadButton = ImageButton(this).apply {
            setPixelAwareImageResource(R.drawable.ic_new_chat)
            scaleType = ImageView.ScaleType.CENTER_INSIDE
            setPadding(dp(5), dp(5), dp(5), dp(5))
            isClickable = true
            isFocusable = true
            contentDescription = tr("新建对话")
            tooltipText = contentDescription
            foreground = null
            stateListAnimator = null
            setDefaultFocusHighlightEnabled(false)
            setOnClickListener { setNewThreadModePickerOpen(!newThreadModePickerOpen) }
        }
        searchRow.addView(sidebarNewThreadButton, LinearLayout.LayoutParams(0, MATCH, 1f).apply { leftMargin = dp(8) })
        drawer.addView(searchRow, LinearLayout.LayoutParams(MATCH, dp(if (retroTheme) 36 else 34)).apply { topMargin = dp(9) })

        val engineFilters = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.START or Gravity.CENTER_VERTICAL
        }
        sidebarCodexFilterButton = sidebarEngineFilterButton("codex")
        sidebarClaudeFilterButton = sidebarEngineFilterButton("claude-code")
        sidebarAntigravityFilterButton = sidebarEngineFilterButton(ChatEngines.ANTIGRAVITY)
        sidebarDeepseekFilterButton = sidebarEngineFilterButton(ChatEngines.DEEPSEEK)
        engineFilters.addView(sidebarCodexFilterButton, LinearLayout.LayoutParams(dp(36), dp(36)))
        engineFilters.addView(sidebarClaudeFilterButton, LinearLayout.LayoutParams(dp(36), dp(36)).apply { leftMargin = dp(4) })
        engineFilters.addView(sidebarDeepseekFilterButton, LinearLayout.LayoutParams(dp(36), dp(36)).apply { leftMargin = dp(4) })
        engineFilters.addView(sidebarAntigravityFilterButton, LinearLayout.LayoutParams(dp(36), dp(36)).apply { leftMargin = dp(4) })
        drawer.addView(engineFilters, LinearLayout.LayoutParams(MATCH, dp(36)).apply { topMargin = dp(7) })
        sidebarNewThreadModeHint = label("选择创建新会话的模式", 12, MUTED).apply {
            gravity = Gravity.CENTER
            visibility = View.GONE
            alpha = 0f
            contentDescription = tr("选择创建新会话的模式")
        }
        drawer.addView(sidebarNewThreadModeHint, LinearLayout.LayoutParams(MATCH, WRAP).apply {
            topMargin = dp(1)
            bottomMargin = dp(3)
        })
        updateSidebarModeAccent()

        val recentHeading = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(3), 0, 0, 0)
        }
        if (retroTheme) recentHeading.addView(ImageView(this).apply {
            setPixelAwareImageResource(iconResource("history"))
            imageTintList = null
            contentDescription = "聊天记录"
        }, LinearLayout.LayoutParams(dp(17), dp(17)).apply { rightMargin = dp(6) })
        recentHeading.addView(label("聊天记录", if (pixelTheme) 12 else 11, MUTED, true).apply {
            tag = "sidebar_thread_heading"
        }, LinearLayout.LayoutParams(0, dp(34), 1f))
        recentHeading.addView(label("选择", if (pixelTheme) 12 else 11, SUBTLE, true).apply {
            tag = "sidebar_selection_toggle"
            gravity = Gravity.CENTER
            isClickable = true
            contentDescription = tr("批量选择聊天")
            setOnClickListener {
                if (sidebarSelectionBusy) return@setOnClickListener
                sidebarSelectionMode = !sidebarSelectionMode
                selectedSidebarThreadIds.clear()
                renderSidebar(force = true)
            }
        }, LinearLayout.LayoutParams(dp(48), dp(34)))
        recentHeading.addView(sidebarIconButton("refresh", "刷新对话列表") { refreshThreads(true); refreshPins() }, LinearLayout.LayoutParams(dp(34), dp(34)))
        drawer.addView(recentHeading, LinearLayout.LayoutParams(MATCH, dp(if (retroTheme) 40 else 36)).apply { topMargin = dp(8) })
        sidebarSelectionBar = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
        }
        drawer.addView(sidebarSelectionBar, LinearLayout.LayoutParams(MATCH, WRAP))
        val threadScroll = ScrollView(this).apply {
            isVerticalScrollBarEnabled = false
            overScrollMode = View.OVER_SCROLL_NEVER
        }
        drawerThreads = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(0, dp(2), 0, 0) }
        threadScroll.addView(drawerThreads)
        drawer.addView(threadScroll, LinearLayout.LayoutParams(MATCH, 0, 1f))

        tokenUsagePanel?.sidebarRow()?.let { drawer.addView(it, LinearLayout.LayoutParams(MATCH, WRAP)) }
        val footerDivider = View(this).apply { setBackgroundColor(BORDER) }
        drawer.addView(footerDivider, LinearLayout.LayoutParams(MATCH, dp(1)).apply { topMargin = dp(8); bottomMargin = dp(5) })
        val footer = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        val footerHeight = if (pixelTheme) 68 else 44
        footer.addView(sidebarAction("设置", "settings") { showSettings() }, LinearLayout.LayoutParams(0, dp(footerHeight), 1f))
        footer.addView(sidebarAction("浏览器", "globe") {
            setSidebarVisible(false)
            if (browserPages.active != null) showWebPreview() else showWebAddressDialog("") { url ->
                if (newBrowserPage(url) != null) showWebPreview()
            }
        }, LinearLayout.LayoutParams(0, dp(footerHeight), 1f))
        footer.addView(sidebarAction("切换配置", "link") { showConnectionPicker() }, LinearLayout.LayoutParams(0, dp(footerHeight), 1f))
        footer.addView(sidebarAction("重连", "refresh") { reconnect() }, LinearLayout.LayoutParams(0, dp(footerHeight), 1f))
        drawer.addView(footer, LinearLayout.LayoutParams(MATCH, dp(footerHeight)))

        sidebarHost = createEdgeDrawer(drawer, Gravity.START) { setSidebarVisible(false) }
        updateInsetAwareOverlays()
        renderSidebar(force = true)
    }

    private fun createEdgeDrawer(panel: LinearLayout, gravity: Int, close: () -> Unit): EdgeDrawerHost {
        val overlay = FrameLayout(this).apply {
            visibility = View.GONE
            elevation = dp(16).toFloat()
            clipChildren = false
        }
        val scrim = View(this).apply {
            setBackgroundColor(Color.argb(112, 0, 0, 0))
            alpha = 0f
            setOnClickListener { close() }
        }
        overlay.addView(scrim, FrameLayout.LayoutParams(MATCH, MATCH))
        val availableWidth = root.width.takeIf { it > 0 } ?: resources.displayMetrics.widthPixels
        val panelWidth = min(dp(300), (availableWidth * .78f).toInt())
            .coerceAtLeast(dp(248))
            .coerceAtMost((availableWidth - dp(28)).coerceAtLeast(dp(220)))
        val wallpaper = if (retroTheme) null else wallpaperBackground(
            OPAQUE_PANEL,
            viewportWidthPx = availableWidth,
            viewportHeightPx = root.height.takeIf { it > 0 } ?: resources.displayMetrics.heightPixels,
        ) as? ThemeWallpaperDrawable
        panel.apply {
            background = when {
                pixelTheme -> pixelFrameBackground(R.drawable.pixel_frame_panel, PANEL)
                retroTheme -> ColorDrawable(PANEL)
                else -> wallpaper ?: ColorDrawable(OPAQUE_PANEL)
            }
            elevation = dp(if (pixelTheme) 0 else if (retroTheme) 8 else 5).toFloat()
            setLayerType(View.LAYER_TYPE_HARDWARE, null)
        }
        overlay.addView(panel, FrameLayout.LayoutParams(panelWidth, MATCH, gravity))
        root.addView(overlay, FrameLayout.LayoutParams(MATCH, MATCH))
        return EdgeDrawerHost(overlay, scrim, panel, gravity, wallpaper).also { applyEdgeDrawerProgress(it, 0f, false) }
    }

    private fun applyEdgeDrawerInsets(host: EdgeDrawerHost?) {
        host ?: return
        val isStart = host.gravity == Gravity.START
        host.panel.setPadding(
            dp(12) + if (isStart) systemInsetLeft else 0,
            dp(6) + systemInsetTop,
            dp(12) + if (isStart) 0 else systemInsetRight,
            dp(6) + systemInsetBottom,
        )
    }

    private fun applyEdgeDrawerProgress(host: EdgeDrawerHost, progress: Float, requestedVisible: Boolean) {
        val clamped = progress.coerceIn(0f, 1f)
        val width = host.panel.width.takeIf { it > 0 } ?: host.panel.layoutParams?.width ?: dp(280)
        val direction = if (host.gravity == Gravity.START) -1f else 1f
        host.panel.translationX = direction * width * (1f - clamped)
        val screenX = if (host.gravity == Gravity.START) {
            host.panel.translationX
        } else {
            root.width - width + host.panel.translationX
        }
        host.wallpaper?.setViewportOffset(screenX, host.panel.top.toFloat() + host.panel.translationY)
        host.scrim.alpha = clamped
        if (clamped > .001f) host.overlay.visibility = View.VISIBLE
        else if (!requestedVisible) host.overlay.visibility = View.GONE
    }

    private fun edgeDrawerAnimator(
        host: EdgeDrawerHost,
        from: Float,
        to: Float,
        requestedVisible: () -> Boolean,
        update: (Float) -> Unit,
        finished: () -> Unit,
    ): ValueAnimator = ValueAnimator.ofFloat(from, to).apply {
        duration = 190L
        interpolator = DecelerateInterpolator()
        addUpdateListener { update(it.animatedValue as Float) }
        addListener(object : android.animation.AnimatorListenerAdapter() {
            override fun onAnimationEnd(animation: android.animation.Animator) {
                if (!requestedVisible() && to <= .001f) host.overlay.visibility = View.GONE
                finished()
            }
        })
    }

    private fun sidebarAction(title: String, icon: String, action: () -> Unit): View = LinearLayout(this).apply {
        val actionColor = if (pixelTheme) PIXEL_TEXT else SUBTLE
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER
        setPadding(dp(1), dp(2), dp(1), dp(2))
        clipChildren = false
        clipToPadding = false
        background = if (retroTheme) android1SegmentButtonBackground() else rounded(Color.TRANSPARENT, dp(8))
        isClickable = true
        isFocusable = true
        contentDescription = tr(title)
        setOnClickListener { action() }
        val iconView = ImageView(this@MainActivity).apply {
            setPixelAwareImageResource(sidebarIconResource(icon))
            imageTintList = retroIconTint(actionColor)
        }
        val labelView = label(title, if (pixelTheme) 12 else 11, actionColor, true, pixelize = false).apply {
            setSingleLine(true)
            ellipsize = android.text.TextUtils.TruncateAt.END
            gravity = Gravity.CENTER
            if (pixelTheme) {
                // Respect the active UI font scale so larger text cannot clip.
                includeFontPadding = true
                minHeight = dp(24)
            }
        }
        sidebarActionAccentViews += iconView to labelView
        val iconSize = if (pixelTheme) 22 else 17
        addView(iconView, LinearLayout.LayoutParams(dp(iconSize), dp(iconSize)))
        addView(labelView, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(2) })
    }

    private fun renderHeader() {
        tokenUsagePanel?.setContext(endpoint, token, currentMode, activeThreadId, running)
        if (!::titleView.isInitialized) return
        val title = activeThread?.let { threadTitle(it) }
            ?: if (activeThreadId == null) "新对话" else appDisplayName
        titleView.text = title
        titleView.setTextColor(if (retroTheme) ANDROID1_TITLE_TEXT else TEXT)
        modeSwitchButtons.zip(ChatEngines.all.filter { it != currentMode }).forEach { (button, engine) ->
            setBrandIcon(button, engine, if (retroTheme) 12 else 9)
            val description = tr("切换到 ${ChatEngines.label(engine)}")
            button.contentDescription = description
            button.tooltipText = description
            button.setOnClickListener { switchMode(engine) }
        }
        updateSidebarBrand()
        updateSidebarModeAccent()
        val readiness = EngineStatus.readiness(currentMode, runtime, claudeStatus, deepseekStatus, antigravityStatus)
        statusView.visibility = if (readiness.ready) View.GONE else View.VISIBLE
        statusView.text = tr(readiness.message)
        statusView.setTextColor(if (readiness.ready) MUTED else WARNING)
        statusView.setOnClickListener {
            when (currentMode) {
                "claude-code" -> refreshClaudeStatus()
                ChatEngines.DEEPSEEK -> refreshDeepseekStatus()
                ChatEngines.ANTIGRAVITY -> refreshAntigravityStatus()
                else -> refreshRuntime()
            }
        }
        updateSendButton()
        updateComposerPreferences()
    }

    private fun engineIcon(engine: String): String = when (engine) {
        ChatEngines.ANTIGRAVITY -> "antigravity"
        ChatEngines.DEEPSEEK -> "deepseek"
        "claude-code" -> "claude"
        else -> "codex"
    }

    private fun updateSidebarBrand() {
        if (!::sidebarBrandMark.isInitialized) return
        sidebarBrandMark.setImageResource(R.drawable.devwisp)
        sidebarBrandMark.imageTintList = null
        sidebarBrandMark.contentDescription = appDisplayName
    }

    private fun threadTitleKey(threadId: String) = "$activeConnectionId:$threadId"

    private fun knownEmptyThreadsKey() = connectionScopedKey("known_empty_thread_ids")

    private fun isKnownEmptyThread(threadId: String): Boolean =
        prefs.getStringSet(knownEmptyThreadsKey(), emptySet())?.contains(threadId) == true

    private fun markKnownEmptyThread(threadId: String) {
        if (threadId.isBlank()) return
        val key = knownEmptyThreadsKey()
        val ids = prefs.getStringSet(key, emptySet())?.toMutableSet() ?: mutableSetOf()
        ids.add(threadId)
        prefs.edit().putStringSet(key, ids).apply()
    }

    private fun clearKnownEmptyThread(threadId: String) {
        val key = knownEmptyThreadsKey()
        val ids = prefs.getStringSet(key, emptySet())?.toMutableSet() ?: return
        if (ids.remove(threadId)) prefs.edit().putStringSet(key, ids).apply()
    }

    private fun threadTitle(thread: JSONObject): String {
        val title = listOf(thread.optString("name"), thread.optString("preview"))
            .firstOrNull { it.isNotBlank() && it != "null" } ?: "新对话"
        val threadId = thread.optString("id")
        if (threadId.isBlank()) return title
        val key = threadTitleKey(threadId)
        displayedThreadTitles[key]?.let { return it }
        if (title != "新对话" && title != threadId) displayedThreadTitles[key] = title
        return title
    }

    private fun updateSidebarModeAccent() {
        if (!::sidebarNewThreadButton.isInitialized) return
        val claudeMode = currentMode == "claude-code"
        val fill = if (currentMode in listOf(ChatEngines.DEEPSEEK, ChatEngines.ANTIGRAVITY)) brandIconTint(currentMode) else if (claudeMode) CLAUDE_MODE_ACCENT else CODEX_MODE_ACCENT
        val foreground = if (currentMode in listOf(ChatEngines.DEEPSEEK, ChatEngines.ANTIGRAVITY)) (if (lightTheme) Color.WHITE else Color.rgb(24, 27, 37)) else if (claudeMode) Color.rgb(24, 27, 37) else CODEX_MODE_ACCENT_FOREGROUND
        val newThreadShape = rounded(fill, dp(if (retroTheme) 2 else 10))
        sidebarNewThreadButton.background = when {
            pixelTheme -> pixelSidebarNewThreadBackground()
            retroTheme -> lollipopRipple(android1MetalButtonBackground())
            else -> newThreadShape
        }
        sidebarNewThreadButton.elevation = if (retroTheme && !pixelTheme) dp(2).toFloat() else 0f
        val newThreadForeground = when {
            pixelTheme -> PIXEL_INK
            retroTheme -> ANDROID1_TITLE_TEXT
            else -> foreground
        }
        sidebarNewThreadButton.imageTintList = ColorStateList.valueOf(newThreadForeground)
        sidebarNewThreadButton.isSelected = newThreadModePickerOpen
        val actionColor = if (pixelTheme) PIXEL_TEXT else SUBTLE
        sidebarActionAccentViews.forEach { (icon, label) ->
            icon.imageTintList = retroIconTint(actionColor)
            label.setTextColor(actionColor)
        }
        if (::sidebarCodexFilterButton.isInitialized && ::sidebarClaudeFilterButton.isInitialized) {
            updateSidebarEngineFilterButtons()
        }
    }

    private fun sidebarEngineFilterButton(engine: String): ImageButton = ImageButton(this).apply {
        setBrandIcon(this, engine, 8)
        scaleType = ImageView.ScaleType.FIT_CENTER
        isFocusable = true
        isClickable = true
        setOnClickListener {
            if (newThreadModePickerOpen) {
                newThreadEngineUnavailableMessage(engine)?.let { message ->
                    showToast(message)
                    return@setOnClickListener
                }
                setNewThreadModePickerOpen(false)
                createThread(engine)
            } else {
                sidebarEngineFilter = if (sidebarEngineFilter == engine) null else engine
                updateSidebarEngineFilterButtons()
                renderSidebar(force = true)
            }
        }
    }

    private fun sidebarEngineFilterDescription(engine: String, active: Boolean): String = when {
        engine == ChatEngines.ANTIGRAVITY && active -> "取消 Antigravity 筛选，显示全部聊天"
        engine == ChatEngines.ANTIGRAVITY -> "只显示 Antigravity 对话"
        engine == ChatEngines.DEEPSEEK && active -> "取消 DeepSeek 筛选，显示全部聊天"
        engine == ChatEngines.DEEPSEEK -> "只显示 DeepSeek 对话"
        engine == "claude-code" && active -> "取消 Claude 筛选，显示全部聊天"
        engine == "claude-code" -> "只显示 Claude 对话"
        active -> "取消 Codex 筛选，显示全部聊天"
        else -> "只显示 Codex 对话"
    }

    private fun updateSidebarEngineFilterButtons() {
        listOf("codex" to sidebarCodexFilterButton, "claude-code" to sidebarClaudeFilterButton, ChatEngines.DEEPSEEK to sidebarDeepseekFilterButton, ChatEngines.ANTIGRAVITY to sidebarAntigravityFilterButton).forEach { (engine, button) ->
            val active = !newThreadModePickerOpen && sidebarEngineFilter == engine
            val tint = brandIconTint(engine)
            val unavailable = if (newThreadModePickerOpen) newThreadEngineUnavailableMessage(engine) else null
            val description = if (newThreadModePickerOpen) {
                tr("新建 ${ChatEngines.label(engine)} 对话") + (unavailable?.let { ": ${tr(it)}" } ?: "")
            } else tr(sidebarEngineFilterDescription(engine, active))
            button.imageTintList = if (engine == ChatEngines.ANTIGRAVITY) null else ColorStateList.valueOf(tint)
            button.contentDescription = description
            button.tooltipText = description
            button.isSelected = active
            button.alpha = if (unavailable == null) 1f else .55f
            button.stateListAnimator = null
            button.background = when {
                pixelTheme -> {
                    val resting = pixelFrameBackground(
                        if (active) R.drawable.pixel_frame_active else R.drawable.pixel_frame_square,
                        if (active) colorWithAlpha(tint, .20f) else PIXEL_PANEL_INSET,
                    )
                    android.graphics.drawable.StateListDrawable().apply {
                        val pressed = pixelBlockBackground(if (active) colorWithAlpha(tint, .30f) else PIXEL_PANEL_INSET)
                        addState(intArrayOf(android.R.attr.state_pressed), pressed)
                        addState(intArrayOf(android.R.attr.state_focused), pressed)
                        addState(intArrayOf(), resting)
                    }
                }
                retroTheme -> lollipopRipple(
                    if (active) rounded(
                        if (engine == "claude-code") Color.rgb(248, 233, 226) else LOLLIPOP_PRIMARY_LIGHT,
                        0,
                        colorWithAlpha(tint, .45f),
                        dp(1),
                    ) else ColorDrawable(Color.TRANSPARENT),
                    colorWithAlpha(tint, .2f),
                )
                else -> {
                    val resting = if (active) rounded(
                        colorWithAlpha(tint, if (lightTheme) .14f else .20f),
                        dp(7),
                        colorWithAlpha(tint, .4f),
                        dp(1),
                    ) else rounded(Color.TRANSPARENT, dp(7))
                    android.graphics.drawable.RippleDrawable(
                        ColorStateList.valueOf(colorWithAlpha(tint, .18f)),
                        resting,
                        rounded(Color.WHITE, dp(7)),
                    )
                }
            }
        }
    }

    private fun threadLastActiveMillis(thread: JSONObject): Long {
        val value = firstJsonValue(thread, "updatedAt", "updated_at", "lastMessageAt", "last_message_at", "createdAt", "created_at")
        return when (value) {
            is Number -> value.toLong().let { if (it in -9_999_999_999L..9_999_999_999L) it * 1000L else it }
            is String -> value.toLongOrNull()?.let { if (it in -9_999_999_999L..9_999_999_999L) it * 1000L else it }
                ?: runCatching { Instant.parse(value).toEpochMilli() }.getOrNull()
                ?: runCatching { OffsetDateTime.parse(value).toInstant().toEpochMilli() }.getOrNull()
                ?: 0L
            else -> 0L
        }
    }

    private fun sidebarDateSection(thread: JSONObject): String {
        if (thread.optString("id") in pinnedThreadIds) return "置顶"
        val updatedAt = threadLastActiveMillis(thread)
        if (updatedAt <= 0L) return "更早"
        val zone = ZoneId.systemDefault()
        val days = (LocalDate.now(zone).toEpochDay() - Instant.ofEpochMilli(updatedAt).atZone(zone).toLocalDate().toEpochDay()).coerceAtLeast(0)
        return when {
            days == 0L -> "今天"
            days < 7L -> "最近 7 天"
            days < 15L -> "15 天内"
            days < 30L -> "30 天内"
            else -> "更早"
        }
    }

    private fun bulkSelectedThreads(): List<JSONObject> = (0 until threads.length()).mapNotNull { threads.optJSONObject(it) }
        .filter { it.optString("id") in selectedSidebarThreadIds }

    private fun sidebarSelectionAction(title: String, color: Int = SUBTLE, action: () -> Unit): TextView =
        label(title, 11, color, true).apply {
            gravity = Gravity.CENTER
            isClickable = true
            isFocusable = true
            setOnClickListener { if (!sidebarSelectionBusy) action() }
        }

    private fun renderSidebarSelectionBar() {
        if (!::sidebarSelectionBar.isInitialized) return
        drawer.findViewWithTag<TextView>("sidebar_selection_toggle")?.apply {
            text = tr(if (sidebarSelectionMode) "取消" else "选择")
            contentDescription = tr(if (sidebarSelectionMode) "取消批量选择聊天" else "批量选择聊天")
        }
        sidebarSelectionBar.removeAllViews()
        sidebarSelectionBar.visibility = if (sidebarSelectionMode) View.VISIBLE else View.GONE
        if (!sidebarSelectionMode) return
        val count = bulkSelectedThreads().size
        val top = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        top.addView(label("已选 $count 个聊天", 11, MUTED), LinearLayout.LayoutParams(0, dp(32), 1f))
        top.addView(sidebarSelectionAction("全选") {
            selectedSidebarThreadIds.addAll(visibleSidebarThreadIds)
            renderSidebar(force = true)
        }, LinearLayout.LayoutParams(dp(48), dp(32)))
        top.addView(sidebarSelectionAction("清空") {
            selectedSidebarThreadIds.clear()
            renderSidebar(force = true)
        }, LinearLayout.LayoutParams(dp(48), dp(32)))
        sidebarSelectionBar.addView(top, LinearLayout.LayoutParams(MATCH, dp(32)))
        val actions = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        actions.addView(sidebarSelectionAction("置顶", ACCENT) { bulkPinSelectedThreads() }, LinearLayout.LayoutParams(0, dp(35), 1f))
        actions.addView(sidebarSelectionAction("删除", ERROR) { bulkDeleteSelectedThreads() }, LinearLayout.LayoutParams(0, dp(35), 1f))
        sidebarSelectionBar.addView(actions, LinearLayout.LayoutParams(MATCH, dp(35)))
    }

    private fun bulkPinSelectedThreads() {
        val selected = bulkSelectedThreads()
        if (selected.isEmpty()) return
        val ids = selected.map { it.optString("id") }
        val generation = connectionGeneration
        val api = RemoteApi(endpoint, token)
        sidebarSelectionBusy = true
        io.execute {
            val completed = mutableListOf<String>()
            ids.forEach { id ->
                runCatching {
                    api.post("/api/v1/codex/threads/${RemoteApi.encodePath(id)}/pin", JSONObject().put("pinned", true))
                }.onSuccess { completed += id }
            }
            handler.post {
                sidebarSelectionBusy = false
                if (generation != connectionGeneration) return@post
                pinnedThreadIds.addAll(completed)
                selectedSidebarThreadIds.removeAll(completed.toSet())
                if (selectedSidebarThreadIds.isEmpty()) sidebarSelectionMode = false
                renderSidebar(force = true)
                if (completed.size != ids.size) showStatus("${ids.size - completed.size} 个聊天置顶失败")
            }
        }
    }

    private fun bulkDeleteSelectedThreads() {
        val selected = bulkSelectedThreads()
        if (selected.isEmpty()) return
        val ids = selected.map { it.optString("id") }
        val selectedModes = selected.associate { it.optString("id") to it.optString("engine", "codex") }
        showConfirmDialog("批量删除聊天", "删除选中的 ${ids.size} 个聊天？此操作无法撤销。", "删除", destructive = true) {
            val generation = connectionGeneration
            val api = RemoteApi(endpoint, token)
            sidebarSelectionBusy = true
            io.execute {
                val completed = mutableListOf<String>()
                ids.forEach { id ->
                    runCatching { api.delete("/api/v1/codex/threads/${RemoteApi.encodePath(id)}") }
                        .onSuccess { completed += id }
                }
                handler.post {
                    sidebarSelectionBusy = false
                    if (generation != connectionGeneration) return@post
                    val removed = completed.toSet()
                    selectedSidebarThreadIds.removeAll(removed)
                    pinnedThreadIds.removeAll(removed)
                    removed.forEach { id ->
                        clearKnownEmptyThread(id)
                        syncRevisions.remove(id)
                        displayedThreadTitles.remove(threadTitleKey(id))
                        pausedThreadKeys.remove(threadTitleKey(id))
                        val engine = selectedModes[id] ?: "codex"
                        draftFilesByScope.remove(connectionScopedKey("draft_${engine}_$id"))
                        pendingUserMessages.remove(connectionScopedKey("draft_${engine}_$id"))
                        prefs.edit().remove(connectionScopedKey("harness_question_replies_$id")).apply()
                    }
                    if (activeThreadId?.let { it in removed } == true) {
                        prefs.edit().remove(activeThreadStorageKey(currentMode)).apply()
                        clearLiveReply()
                        activeThreadId = null
                        activeThread = null
                        rememberCurrentConnectionSelection()
                        queuedMessages = JSONArray()
                        running = false
                        selectedFiles.clear()
                        composerInput.setText("")
                        renderAttachmentStrip()
                        renderQueue()
                        renderMessages(false)
                        renderHeader()
                    }
                    threads = JSONArray().also { result ->
                        for (index in 0 until threads.length()) {
                            threads.optJSONObject(index)?.takeIf { it.optString("id") !in removed }?.let(result::put)
                        }
                    }
                    if (selectedSidebarThreadIds.isEmpty()) sidebarSelectionMode = false
                    renderSidebar(force = true)
                    refreshThreads(false)
                    if (completed.size != ids.size) showStatus("${ids.size - completed.size} 个聊天删除失败")
                }
            }
        }
    }

    private fun renderSidebar(force: Boolean = false) {
        if (!::drawerThreads.isInitialized) return
        updateSidebarModeAccent()
        if (!force && !sidebarRenderDirty) return
        if (sidebarGestureActive || sidebarAnimator?.isRunning == true || sidebarTouchActive ||
            (sidebarVisible && preferencePopup?.isShowing == true)
        ) {
            sidebarRenderDirty = true
            return
        }
        sidebarRenderDirty = false
        drawerThreads.removeAllViews()
        val query = if (::drawerSearch.isInitialized) drawerSearch.text.toString().trim().lowercase(Locale.ROOT) else ""
        val heading = when {
            query.isNotBlank() -> "搜索结果"
            sidebarEngineFilter == "codex" -> "Codex 对话"
            sidebarEngineFilter == "claude-code" -> "Claude 对话"
            sidebarEngineFilter == ChatEngines.ANTIGRAVITY -> "Antigravity 对话"
            sidebarEngineFilter == ChatEngines.DEEPSEEK -> "DeepSeek 对话"
            else -> "聊天记录"
        }
        drawer.findViewWithTag<TextView>("sidebar_thread_heading")?.text = tr(heading)
        val filtered = mutableListOf<JSONObject>()
        for (index in 0 until threads.length()) {
            val thread = threads.optJSONObject(index) ?: continue
            val engine = thread.optString("engine", "codex")
            if (sidebarEngineFilter != null && engine != sidebarEngineFilter) continue
            val title = threadTitle(thread)
            val preview = thread.optString("preview").lowercase(Locale.ROOT)
            if (query.isNotBlank() && !title.lowercase(Locale.ROOT).contains(query) && !preview.contains(query)) continue
            filtered += thread
        }
        filtered.sortWith(compareByDescending<JSONObject> { pinnedThreadIds.contains(it.optString("id")) }
            .thenByDescending { threadLastActiveMillis(it) })
        val visibleThreads = filtered.take(MAX_VISIBLE_SIDEBAR_THREADS)
        visibleSidebarThreadIds = visibleThreads.map { it.optString("id") }
        renderSidebarSelectionBar()
        if (filtered.isEmpty()) {
            val empty = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                gravity = Gravity.CENTER
                setPadding(dp(12), dp(28), dp(12), dp(28))
            }
            empty.addView(ImageView(this).apply {
                val emptyEngine = sidebarEngineFilter ?: currentMode
                setBrandIcon(this, emptyEngine)
                alpha = .55f
            }, LinearLayout.LayoutParams(dp(24), dp(24)).apply { bottomMargin = dp(9) })
            val emptyLabel = when {
                threadListLoading -> "正在加载聊天记录…"
                threadListLoadError != null -> "聊天记录暂时没有加载出来"
                query.isNotBlank() -> "没有匹配的对话"
                sidebarEngineFilter != null -> "该模式暂无对话"
                else -> "暂无对话"
            }
            empty.addView(label(emptyLabel, 12, MUTED).apply { gravity = Gravity.CENTER }, widthWrap())
            if (!threadListLoading && threadListLoadError != null) {
                empty.addView(label(threadListLoadError.orEmpty(), 10, MUTED).apply {
                    gravity = Gravity.CENTER
                    maxLines = 3
                    setPadding(0, dp(5), 0, dp(8))
                }, LinearLayout.LayoutParams(MATCH, WRAP))
                empty.addView(actionButton("重试加载").apply {
                    setOnClickListener { refreshThreads(true) }
                }, LinearLayout.LayoutParams(WRAP, dp(36)))
            }
            drawerThreads.addView(empty, widthWrap())
        }
        val sections = linkedMapOf<String, MutableList<JSONObject>>()
        listOf("置顶", "今天", "最近 7 天", "15 天内", "30 天内", "更早").forEach { sections[it] = mutableListOf() }
        visibleThreads.forEach { thread -> sections.getValue(sidebarDateSection(thread)).add(thread) }
        sections.forEach { (section, entries) ->
            if (entries.isEmpty()) return@forEach
            drawerThreads.addView(label(section, if (pixelTheme) 12 else 11, MUTED, true).apply {
                setPadding(dp(9), dp(if (retroTheme) 13 else 11), 0, dp(5))
            }, LinearLayout.LayoutParams(MATCH, WRAP))
            entries.forEach { thread ->
            val id = thread.optString("id")
            val engine = thread.optString("engine", "codex")
            val selected = if (sidebarSelectionMode) id in selectedSidebarThreadIds else id == activeThreadId
            val selectedAccent = brandIconTint(engine)
            val rowBackground = if (retroTheme) {
                    if (pixelTheme && selected) pixelFrameBackground(R.drawable.pixel_frame_active, Color.rgb(25, 43, 64))
                    else if (selected) ColorDrawable(if (engine == "claude-code") Color.rgb(70, 45, 37) else LOLLIPOP_PRIMARY_LIGHT) else lollipopRipple()
                } else if (selected) rounded(PANEL_INSET, dp(9), colorWithAlpha(selectedAccent, if (lightTheme) .52f else .42f), dp(1)) else rounded(Color.TRANSPARENT, dp(9))
            val row = conversationSidebar.threadRow(engine, threadTitle(thread), selected, sidebarSelectionMode,
                id in scheduledThreadIds, selectedAccent, rowBackground, { view, mode -> setBrandIcon(view, mode) })
            val choose = {
                if (id in selectedSidebarThreadIds) selectedSidebarThreadIds.remove(id) else selectedSidebarThreadIds.add(id)
                renderSidebar(force = true)
            }
            row.setOnClickListener { if (sidebarSelectionMode) choose() else selectThread(thread) }
            row.setOnLongClickListener { if (sidebarSelectionMode) choose() else showThreadActions(row, thread); true }
            var downX = 0f
            var downY = 0f
            var longPressed = false
            var pressTask: Runnable? = null
            val pressSlop = ViewConfiguration.get(this).scaledTouchSlop * 1.5f
            row.setOnTouchListener { view, event ->
                when (event.actionMasked) {
                    MotionEvent.ACTION_DOWN -> {
                        sidebarTouchActive = true
                        downX = event.x
                        downY = event.y
                        longPressed = false
                        pressTask?.let(handler::removeCallbacks)
                        pressTask = Runnable {
                            if (view.isAttachedToWindow) {
                                longPressed = true
                                sidebarLongPressActive = true
                                view.performHapticFeedback(android.view.HapticFeedbackConstants.LONG_PRESS)
                            }
                        }.also { handler.postDelayed(it, ViewConfiguration.getLongPressTimeout().toLong()) }
                        view.parent?.requestDisallowInterceptTouchEvent(true)
                        true
                    }
                    MotionEvent.ACTION_MOVE -> {
                        if (!longPressed && (abs(event.x - downX) > pressSlop || abs(event.y - downY) > pressSlop)) {
                            pressTask?.let(handler::removeCallbacks)
                            pressTask = null
                            sidebarTouchActive = false
                            view.parent?.requestDisallowInterceptTouchEvent(false)
                        }
                        true
                    }
                    MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                        pressTask?.let(handler::removeCallbacks)
                        pressTask = null
                        view.parent?.requestDisallowInterceptTouchEvent(false)
                        sidebarLongPressActive = false
                        sidebarTouchActive = false
                        if (event.actionMasked == MotionEvent.ACTION_UP) {
                            if (longPressed) view.performLongClick()
                            else if (abs(event.x - downX) <= pressSlop && abs(event.y - downY) <= pressSlop) view.performClick()
                        }
                        if (sidebarRenderDirty && preferencePopup?.isShowing != true) view.post { renderSidebar(force = true) }
                        true
                    }
                    else -> true
                }
            }
            drawerThreads.addView(row, LinearLayout.LayoutParams(MATCH, WRAP).apply { bottomMargin = dp(5) })
            }
        }
        if (filtered.size > MAX_VISIBLE_SIDEBAR_THREADS) {
            drawerThreads.addView(label("继续输入名称可搜索其余对话", 11, MUTED).apply {
                gravity = Gravity.CENTER
                setPadding(dp(8), dp(10), dp(8), dp(10))
            }, widthWrap())
        }
    }

    private fun setSidebarVisible(visible: Boolean) {
        if (visible) dismissComposerPreferences()
        if (!visible && newThreadModePickerOpen) setNewThreadModePickerOpen(false)
        if (!::drawer.isInitialized) return
        val host = sidebarHost ?: return
        if (visible && (imeInsetVisible || window.currentFocus is EditText)) {
            val focused = window.currentFocus
            (getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager)
                ?.hideSoftInputFromWindow((focused ?: composerInput).windowToken, 0)
            parkActivityInputFocus()
        }
        if (visible && workspaceVisible) setWorkspaceVisible(false)
        sidebarVisible = visible
        if (visible) renderSidebar()
        sidebarAnimator?.cancel()
        val start = sidebarProgress
        val target = if (visible) 1f else 0f
        if (start == target) {
            updateSidebarProgress(target)
            if (!visible) host.overlay.visibility = View.GONE
            return
        }
        if (visible) host.overlay.visibility = View.VISIBLE
        sidebarAnimator = edgeDrawerAnimator(host, start, target, { sidebarVisible }, ::updateSidebarProgress) {
            sidebarAnimator = null
            if (sidebarRenderDirty && !sidebarGestureActive) renderSidebar(force = true)
            flushDeferredMessageRender()
        }.also { it.start() }
    }

    private fun updateSidebarProgress(progress: Float) {
        sidebarProgress = progress.coerceIn(0f, 1f)
        val host = sidebarHost ?: return
        applyEdgeDrawerProgress(host, sidebarProgress, sidebarVisible)
    }

    private inner class ChatRootLayout(context: Context) : FrameLayout(context) {
        private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop
        private var startX = 0f
        private var startY = 0f
        private var startProgress = 0f
        private var swipeTarget: String? = null
        private var interceptingSwipe = false
        private var selectableTextGesture = false
        private var edgeSwipeOrigin = false
        private var velocityTracker: VelocityTracker? = null

        override fun dispatchKeyEventPreIme(event: KeyEvent): Boolean {
            if (event.keyCode == KeyEvent.KEYCODE_BACK && ::composerFileChangesPopover.isInitialized &&
                composerFileChangesPopover.visibility == View.VISIBLE) {
                if (event.action == KeyEvent.ACTION_UP && !event.isCanceled) dismissComposerFileChanges()
                return true
            }
            if (event.keyCode == KeyEvent.KEYCODE_BACK && composerPreferenceMenu != null) {
                if (event.action == KeyEvent.ACTION_UP && !event.isCanceled) {
                    dismissComposerPreferences()
                    (getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager)
                        ?.hideSoftInputFromWindow(windowToken, 0)
                }
                // Do not let this same back press also navigate away from the chat.
                return true
            }
            return super.dispatchKeyEventPreIme(event)
        }

        override fun dispatchTouchEvent(event: MotionEvent): Boolean {
            if (browserScreen != null) {
                clearSwipeTracking()
                return super.dispatchTouchEvent(event)
            }
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    sidebarLongPressActive = false
                    if (::composerFileChangesPopover.isInitialized && composerFileChangesPopover.visibility == View.VISIBLE &&
                        !touchesComposerFileChanges(composerFileChangesPopover, event) &&
                        !touchesComposerFileChanges(composerFileChanges, event)) dismissComposerFileChanges()
                    if (composerPreferenceMenu != null && touchesChatMessageArea(event.x, event.y)) {
                        dismissComposerPreferences()
                    }
                    startX = event.x
                    startY = event.y
                    velocityTracker?.recycle()
                    velocityTracker = VelocityTracker.obtain().apply { addMovement(event) }
                    selectableTextGesture = touchesSelectableText(event.x, event.y)
                    edgeSwipeOrigin = event.x <= dp(40) || event.x >= width - dp(40)
                    swipeTarget = when {
                        settingsOverlay != null || terminalOverlay != null -> null
                        sidebarVisible || sidebarProgress > .02f -> if (event.x <= (drawer.width.takeIf { it > 0 } ?: dp(320))) "sidebar" else null
                        workspaceVisible || workspaceProgress > .02f -> "workspace"
                        !isChatSwipeOrigin(event.y) -> null
                        isGestureProtectedTouchTarget(event.x, event.y) -> null
                        edgeSwipeOrigin && event.x < width / 2f -> "sidebar"
                        edgeSwipeOrigin -> "workspace"
                        event.x < width / 2f -> "sidebar"
                        event.x >= width / 2f -> "workspace"
                        else -> null
                    }
                    startProgress = if (swipeTarget == "workspace") workspaceProgress else sidebarProgress
                    interceptingSwipe = false
                    return super.dispatchTouchEvent(event)
                }
                MotionEvent.ACTION_MOVE -> {
                    velocityTracker?.addMovement(event)
                    if (!interceptingSwipe && beginSwipeIfNeeded(event)) return true
                    if (interceptingSwipe) {
                        updateSwipeProgress(event)
                        return true
                    }
                }
                MotionEvent.ACTION_UP -> {
                    velocityTracker?.addMovement(event)
                    if (interceptingSwipe) {
                        updateSwipeProgress(event)
                        finishInterceptedSwipe(event, cancelled = false)
                        return true
                    }
                }
                MotionEvent.ACTION_CANCEL -> {
                    if (interceptingSwipe) {
                        finishInterceptedSwipe(event, cancelled = true)
                        return true
                    }
                }
            }
            val handled = super.dispatchTouchEvent(event)
            if (event.actionMasked == MotionEvent.ACTION_UP || event.actionMasked == MotionEvent.ACTION_CANCEL) clearSwipeTracking()
            return handled
        }

        private fun beginSwipeIfNeeded(event: MotionEvent): Boolean {
            val target = swipeTarget ?: return false
            if (browserDock?.isHandlingDragGesture == true) return false
            if (sidebarLongPressActive) return false
            if (selectableTextGesture && event.eventTime - event.downTime >= ViewConfiguration.getLongPressTimeout()) return false
            val dx = event.x - startX
            val dy = event.y - startY
            val horizontal = abs(dx) > touchSlop && abs(dx) > abs(dy) * (if (edgeSwipeOrigin) .85f else 1.25f)
            val isOpen = if (target == "workspace") workspaceVisible else sidebarVisible
            val opens = !isOpen && if (target == "workspace") dx < -touchSlop else dx > touchSlop
            val closes = isOpen && if (target == "workspace") dx > touchSlop else dx < -touchSlop
            if (!horizontal || (!opens && !closes)) return false

            interceptingSwipe = true
            if (target == "workspace") {
                workspaceAnimator?.removeAllListeners()
                workspaceAnimator?.cancel()
                workspaceAnimator = null
                workspaceGestureActive = true
                if (opens) prepareWorkspaceForGesture()
            } else {
                sidebarGestureActive = true
                sidebarAnimator?.cancel()
                sidebarAnimator = null
                if (opens) {
                    sidebarHost?.overlay?.visibility = View.VISIBLE
                }
            }

            val cancel = MotionEvent.obtain(event)
            cancel.setAction(MotionEvent.ACTION_CANCEL)
            super.dispatchTouchEvent(cancel)
            cancel.recycle()
            updateSwipeProgress(event)
            return true
        }

        private fun updateSwipeProgress(event: MotionEvent) {
            val target = swipeTarget ?: return
            if (target == "workspace") {
                val panelWidth = workspacePanel?.width?.takeIf { it > 0 } ?: dp(320)
                updateWorkspaceProgress(startProgress - (event.x - startX) / panelWidth)
            } else {
                val drawerWidth = drawer.width.takeIf { it > 0 } ?: dp(320)
                updateSidebarProgress(startProgress + (event.x - startX) / drawerWidth)
            }
        }

        private fun finishInterceptedSwipe(event: MotionEvent, cancelled: Boolean) {
            val target = swipeTarget
            if (target == "workspace") {
                if (cancelled) {
                    setWorkspaceVisible(startProgress >= .5f)
                } else {
                    velocityTracker?.computeCurrentVelocity(1000)
                    val velocity = velocityTracker?.xVelocity ?: 0f
                    val fastSwipe = abs(velocity) > dp(450)
                    val shouldOpen = if (fastSwipe) velocity < 0 else workspaceProgress >= .25f
                    val swipedBack = workspaceVisible && event.x - startX > touchSlop
                    if (swipedBack && workspaceCurrentPath.isNotBlank()) handleWorkspaceBack()
                    else if (workspaceVisible && !shouldOpen) setWorkspaceVisible(false)
                    else setWorkspaceVisible(shouldOpen)
                }
            } else if (target == "sidebar") {
                val shouldOpen = if (cancelled) {
                    startProgress >= .5f
                } else {
                    velocityTracker?.computeCurrentVelocity(1000)
                    val velocity = velocityTracker?.xVelocity ?: 0f
                    if (abs(velocity) > dp(450)) velocity > 0 else sidebarProgress >= .25f
                }
                sidebarVisible = shouldOpen
                setSidebarVisible(shouldOpen)
                sidebarGestureActive = false
                if (sidebarAnimator == null && sidebarRenderDirty) renderSidebar(force = true)
                if (sidebarAnimator == null) flushDeferredMessageRender()
            }
            clearSwipeTracking()
        }

        private fun clearSwipeTracking() {
            interceptingSwipe = false
            swipeTarget = null
            selectableTextGesture = false
            edgeSwipeOrigin = false
            velocityTracker?.recycle()
            velocityTracker = null
        }

        private fun isGestureProtectedTouchTarget(x: Float, y: Float): Boolean {
            var target = deepestTouchTarget(this, x, y)
            while (target != null && target !== this) {
                if (target is EditText || target is SeekBar || target is HorizontalScrollView ||
                    ::queueViewport.isInitialized && target === queueViewport ||
                    ::composerFileChangesPopover.isInitialized && target === composerFileChangesPopover) return true
                target = target.parent as? View
            }
            return false
        }

        private fun touchesSelectableText(x: Float, y: Float): Boolean {
            var target = deepestTouchTarget(this, x, y)
            while (target != null && target !== this) {
                if (target is TextView && target.isTextSelectable) return true
                target = target.parent as? View
            }
            return false
        }

        private fun touchesChatMessageArea(x: Float, y: Float): Boolean {
            if (!::messageScroll.isInitialized || !messageScroll.isShown) return false
            val rootLocation = IntArray(2)
            val chatLocation = IntArray(2)
            getLocationOnScreen(rootLocation)
            messageScroll.getLocationOnScreen(chatLocation)
            val screenX = rootLocation[0] + x
            val screenY = rootLocation[1] + y
            return screenX >= chatLocation[0] && screenX < chatLocation[0] + messageScroll.width &&
                screenY >= chatLocation[1] && screenY < chatLocation[1] + messageScroll.height
        }

        private fun deepestTouchTarget(view: View, localX: Float, localY: Float): View? {
            if (view.visibility != View.VISIBLE || localX < 0f || localY < 0f ||
                localX >= view.width || localY >= view.height
            ) return null
            if (view is ViewGroup) {
                for (index in view.childCount - 1 downTo 0) {
                    val child = view.getChildAt(index)
                    val childX = localX + view.scrollX - child.left - child.translationX
                    val childY = localY + view.scrollY - child.top - child.translationY
                    deepestTouchTarget(child, childX, childY)?.let { return it }
                }
            }
            return view
        }

        private fun isChatSwipeOrigin(y: Float): Boolean = y >= dp(48) && y <= height - dp(145)
    }

    private fun refreshRuntime() {
        val generation = connectionGeneration
        val api = RemoteApi(endpoint, token)
        runApi({ api.get("/api/v1/codex/status") }, { result ->
            if (generation != connectionGeneration) return@runApi
            runtime = result
            renderHeader()
        }, { error -> if (generation == connectionGeneration) showStatus(error.message ?: "Codex 连接失败") })
    }

    private fun antigravityModelChoices(): List<Pair<String, String>> =
        AntigravityMode.modelOptions(AntigravityMode.parseStatus(antigravityStatus))

    private fun antigravityEffortChoices(): List<Pair<String, String>> =
        AntigravityMode.effortOptions(AntigravityMode.parseStatus(antigravityStatus), preference("antigravityModel"))
            .map { (value, _) -> value to if (value == "default") "CLI 默认思考等级" else effortLabel(value) }

    private fun antigravityModelLabel(value: String?): String =
        antigravityModelChoices().firstOrNull { it.first == (value ?: "default") }?.second ?: value ?: "CLI 默认模型"

    private fun refreshAntigravityStatus() {
        if (token.isBlank() || antigravityStatusRefreshInFlight) return
        val generation = connectionGeneration
        val api = RemoteApi(endpoint, token)
        antigravityStatusRefreshInFlight = true
        io.execute {
            val result = runCatching {
                api.get("/api/v1/antigravity/status")
            }
            handler.post {
                if (generation != connectionGeneration || isFinishing || isDestroyed) return@post
                antigravityStatusRefreshInFlight = false
                result.onSuccess { antigravityStatus = it }.onFailure { error ->
                    antigravityStatus = JSONObject(antigravityStatus.toString()).put("available", false).put("stale", true)
                        .put("error", if (error is RemoteApiException && error.statusCode == 404)
                            tr("电脑端版本暂不支持 Antigravity，请先更新电脑端") else error.message ?: tr("Antigravity 检查失败"))
                }
                renderHeader()
            }
        }
    }

    private fun validateAntigravityDraft(files: List<JSONObject> = selectedFiles): Boolean {
        if (currentMode != ChatEngines.ANTIGRAVITY) return true
        val status = AntigravityMode.parseStatus(antigravityStatus)
        if (!status.available || status.authenticated != true) {
            showStatus("请在电脑端检查 Antigravity 服务并登录")
            refreshAntigravityStatus()
            return false
        }
        val model = preference("antigravityModel")
        if (model != null && model != "default" && status.models.none { it.model == model }) {
            showStatus("Antigravity 模型已不可用，请重新选择模型")
            return false
        }
        val effort = preference("antigravityEffort")
        if (effort != null && effort != "default" && AntigravityMode.validatedEffort(status, model, effort) != effort) {
            showStatus("当前模型不支持此思考等级，请重新选择")
            return false
        }
        val selected = AntigravityMode.selectedModel(status, model)
        if (files.any { it.optString("kind") == "image" } && selected != null && "image" !in selected.inputModalities) {
            showStatus("当前 Antigravity 模型不支持图片附件")
            return false
        }
        return true
    }

    private fun refreshDeepseekStatus() {
        if (token.isBlank() || deepseekStatusRefreshInFlight) return
        val generation = connectionGeneration
        val api = RemoteApi(endpoint, token)
        deepseekStatusRefreshInFlight = true
        io.execute {
            val result = runCatching { api.get("/api/v1/deepseek/status") }
            handler.post {
                if (generation != connectionGeneration || isFinishing || isDestroyed) return@post
                deepseekStatusRefreshInFlight = false
                result.onSuccess { deepseekStatus = it }.onFailure {
                    deepseekStatus = JSONObject().put("available", false).put("error",
                        if (it is RemoteApiException && it.statusCode == 404) "电脑端版本暂不支持 DeepSeek，请先更新电脑端" else it.message)
                }
                renderHeader()
            }
        }
    }

    private fun refreshModels() {
        val generation = connectionGeneration
        val api = RemoteApi(endpoint, token)
        io.execute {
            try {
                val result = api.getArray("/api/v1/codex/models")
                handler.post { if (generation == connectionGeneration) { models = result; updateComposerPreferences() } }
            } catch (_: Exception) { }
        }
    }

    private fun refreshPins() {
        val generation = connectionGeneration
        val api = RemoteApi(endpoint, token)
        io.execute {
            try {
                val result = api.get("/api/v1/codex/pins").optJSONArray("thread_ids") ?: JSONArray()
                handler.post {
                    if (generation != connectionGeneration) return@post
                    pinnedThreadIds.clear()
                    for (index in 0 until result.length()) pinnedThreadIds += result.optString(index)
                    renderSidebar(force = true)
                }
            } catch (_: Exception) { }
        }
    }

    private fun refreshScheduledThreadIds() {
        if (token.isBlank()) return
        if (scheduledThreadIdsRefreshInFlight) {
            scheduledThreadIdsRefreshAgain = true
            return
        }
        scheduledThreadIdsRefreshInFlight = true
        val generation = connectionGeneration
        val api = RemoteApi(endpoint, token)
        io.execute {
            val result = runCatching { api.get("/api/v1/codex/queue/scheduled-thread-ids").optJSONArray("thread_ids") }.getOrNull()
            handler.post {
                scheduledThreadIdsRefreshInFlight = false
                if (generation == connectionGeneration && result != null) {
                    val next = (0 until result.length()).mapTo(mutableSetOf()) { result.optString(it) }
                    if (next != scheduledThreadIds) {
                        scheduledThreadIds.clear()
                        scheduledThreadIds.addAll(next)
                        renderSidebar(force = true)
                    }
                }
                if (scheduledThreadIdsRefreshAgain) {
                    scheduledThreadIdsRefreshAgain = false
                    refreshScheduledThreadIds()
                }
            }
        }
    }

    private fun refreshClaudeStatus() {
        val generation = connectionGeneration
        val api = RemoteApi(endpoint, token)
        io.execute {
            try {
                val result = api.get("/api/v1/claude/status")
                handler.post {
                    if (generation != connectionGeneration) return@post
                    claudeAvailable = result.optBoolean("available")
                    claudeStatus = result
                    claudeStatusMessage = (result.opt("error") as? String)?.takeIf { it.isNotBlank() } ?: "Claude Code 不可用"
                    renderHeader()
                }
            } catch (error: Exception) {
                handler.post { if (generation == connectionGeneration) {
                    claudeAvailable = false; claudeStatusMessage = error.message ?: "Claude Code 不可用"
                    claudeStatus = JSONObject().put("available", false).put("error", claudeStatusMessage)
                    renderHeader()
                } }
            }
        }
    }

    private fun refreshThreads(showErrors: Boolean) {
        if (token.isBlank()) return
        refreshScheduledThreadIds()
        lastThreadListRefreshAt = android.os.SystemClock.uptimeMillis()
        if (threadListReadInFlight) {
            threadListRefreshPending = true
            threadListRefreshPendingShowErrors = threadListRefreshPendingShowErrors || showErrors
            return
        }
        val generation = connectionGeneration
        val requestId = ++threadListRequestId
        val requestEndpoint = endpoint
        val requestToken = token
        val cancellation = RemoteApiCancellation()
        threadListCancellation = cancellation
        threadListReadInFlight = true
        threadListLoadError = null
        threadListLoading = threads.length() == 0
        if (threadListLoading) renderSidebar(force = true)
        sidebarIo.execute {
            val response = runCatching {
                RemoteApi(requestEndpoint, requestToken, cancellation).getArray("/api/v1/codex/threads")
            }
            handler.post {
                if (requestId != threadListRequestId) return@post
                threadListReadInFlight = false
                threadListCancellation = null
                val refreshAgain = threadListRefreshPending
                val refreshAgainWithErrors = threadListRefreshPendingShowErrors
                threadListRefreshPending = false
                threadListRefreshPendingShowErrors = false
                if (generation != connectionGeneration) return@post
                threadListLoading = false
                response.onSuccess { resultArray ->
                    threadListLoadError = null
                    threads = resultArray
                    pendingCompletionNoticeThreadId?.let { completedId ->
                        pendingCompletionNoticeThreadId = null
                        val completed = findThread(completedId)
                        val engine = completed?.optString("engine")
                        if (engine != null && engine != currentMode && completedId != activeThreadId) {
                            showCompletionNotice(completedId, engine)
                        }
                    }
                    renderSidebar(force = true)
                    val selected = activeThreadId
                    if (selected != null) {
                        val latest = findThread(selected)
                        if (latest != null) {
                            val current = activeThread ?: JSONObject().put("id", selected).also { activeThread = it }
                            current.put("name", latest.optString("name"))
                            current.put("preview", latest.optString("preview"))
                            current.put("cwd", latest.optString("cwd"))
                            // Sidebar metadata must not replace the lifecycle of loaded history.
                            if (current.optJSONArray("turns") == null) {
                                latest.optJSONObject("status")?.let { current.put("status", it) }
                            }
                            val latestRevision = latest.optString("historyRevision")
                            if ((latestRevision.isNotBlank() && latestRevision != current.optString("historyRevision")) ||
                                (latestRevision.isBlank() && latest.opt("updatedAt") != current.opt("updatedAt"))) {
                                clearKnownEmptyThread(selected)
                                scheduleActiveThreadRefresh()
                            }
                            renderHeader()
                        }
                    } else if (showErrors && resultArray.length() > 0 && !restoreConnectionSelection(currentMode).explicitlyEmpty) {
                        val first = (0 until resultArray.length()).mapNotNull { resultArray.optJSONObject(it) }
                            .filter { it.optString("engine", "codex") == currentMode }
                            .firstOrNull { it.optString("id") == prefs.getString(activeThreadStorageKey(currentMode), null) }
                            ?: (0 until resultArray.length()).mapNotNull { resultArray.optJSONObject(it) }
                                .firstOrNull { it.optString("engine", "codex") == currentMode }
                        if (first != null) selectThread(first)
                    }
                }.onFailure { error ->
                    threadListLoadError = error.message ?: "读取对话列表失败"
                    renderSidebar(force = true)
                    if (showErrors) showStatus(threadListLoadError.orEmpty())
                }
                if (refreshAgain) refreshThreads(refreshAgainWithErrors)
            }
        }
    }

    private fun cancelThreadListRequest() {
        threadListRequestId++
        threadListCancellation?.cancel()
        threadListCancellation = null
        threadListReadInFlight = false
        threadListRefreshPending = false
        threadListRefreshPendingShowErrors = false
        threadListLoading = false
    }

    private fun findThread(id: String): JSONObject? = (0 until threads.length())
        .mapNotNull { threads.optJSONObject(it) }
        .firstOrNull { it.optString("id") == id }

    private fun scheduleThreadListRefresh() {
        if (!foreground) { backgroundListDirty = true; return }
        if (threadListRefreshScheduled) return
        val generation = connectionGeneration
        threadListRefreshScheduled = true
        val elapsed = android.os.SystemClock.uptimeMillis() - lastThreadListRefreshAt
        handler.postDelayed({
            threadListRefreshScheduled = false
            if (generation == connectionGeneration && foreground) refreshThreads(false)
            else backgroundListDirty = true
        }, (5_000L - elapsed).coerceAtLeast(500L))
    }

    private fun selectThread(thread: JSONObject, eagerDiskCache: Boolean = false) {
        if (queueEditPending || queueEditItem != null) { showStatus("请先保存或取消排队消息编辑"); return }
        val id = thread.optString("id")
        if (id.isBlank()) return
        dismissComposerPreferences()
        if (terminalOverlay != null && terminalThreadId != id) closeTerminal()
        val existingHistory = activeThread?.takeIf { activeThreadId == id && it.optJSONArray("turns") != null }
        val memoryHistory = historyMemoryCache[id]
        val diskHistory = if (eagerDiskCache && existingHistory == null && memoryHistory == null) {
            readThreadHistoryCache(id, MAX_EAGER_HISTORY_CACHE_BYTES)
        } else null
        persistCurrentDraft()
        if (activeThreadId != id) {
            imagePreviewDialog?.dismiss()
            dismissComposerFileChanges()
            clearLiveActivity()
            clearLiveReply()
        }
        activeThreadId = id
        activeThread = existingHistory ?: memoryHistory ?: diskHistory?.first ?: thread
        if (diskHistory != null) {
            historyMemoryCache[id] = diskHistory.first
            diskHistory.second.takeIf { it.isNotBlank() }?.let { syncRevisions.putIfAbsent(id, it) }
        }
        workspaceLoadedPath = null
        workspaceLoadingPath = null
        val hasCachedHistory = activeThread?.optJSONArray("turns") != null
        val hasLoadedTurns = (activeThread?.optJSONArray("turns")?.length() ?: 0) > 0
        if (hasLoadedTurns) clearKnownEmptyThread(id)
        val knownEmptyThread = !hasLoadedTurns && isKnownEmptyThread(id)
        historyLoadingThreadId = if (hasCachedHistory || knownEmptyThread) null else id
        historyLoadError = null
        historySelectionGeneration += 1
        visibleHistoryTurnCount = INITIAL_VISIBLE_HISTORY_TURNS
        currentMode = thread.optString("engine", "codex")
        restoreComposerInputHeight()
        rememberCurrentConnectionSelection()
        running = isThreadRunning(activeThread ?: thread)
        queuedMessages = JSONArray()
        setSidebarVisible(false)
        renderHeader()
        renderSidebar(force = true)
        composerInput.setText(prefs.getString(draftStorageKey(), ""))
        restoreCurrentDraftFiles()
        followMessageBottom = true
        pendingInitialBottomThreadId = id
        renderMessages(true)
        translatedInputThreadId = null
        translatedInputEntries = JSONArray()
        translatedInputMarker = ""
        requestTranslatedInputMetadata(force = true, retryOnce = true)
        if (!knownEmptyThread) {
            if (hasCachedHistory) refreshActiveThread(false) else loadThreadHistoryCacheThenRefresh(id)
        }
        refreshQueue(true)
        refreshClaudePermissions()
        socket?.send(JSONObject().put("type", "thread.subscribe").put("thread_id", id).toString())
    }

    private fun loadThreadHistoryCacheThenRefresh(threadId: String) {
        val generation = historySelectionGeneration
        val connection = connectionGeneration
        io.execute {
            if (connection != connectionGeneration) return@execute
            val cached = readThreadHistoryCache(threadId)
            handler.post {
                if (connection != connectionGeneration || activeThreadId != threadId || historySelectionGeneration != generation) return@post
                val cachedThread = cached?.first
                if (cachedThread != null) {
                    if ((activeThread?.optJSONArray("turns")?.length() ?: 0) == 0) activeThread = cachedThread
                    historyMemoryCache[threadId] = cachedThread
                    cached.second?.takeIf { it.isNotBlank() }?.let { syncRevisions.putIfAbsent(threadId, it) }
                    historyLoadingThreadId = null
                    historyLoadError = null
                    running = isThreadRunning(activeThread ?: cachedThread)
                    renderHeader()
                    renderMessages(false)
                    refreshActiveThread(false)
                } else {
                    refreshActiveThread(true)
                }
            }
        }
    }

    private fun historyCacheDirectory(): File = File(filesDir, "thread_history_cache_v2")

    private fun historyCacheFile(threadId: String, profileId: String = activeConnectionId): File {
        val cacheId = if (profileId.isBlank() || profileId == prefs.getString(KEY_LEGACY_CONNECTION_ID, null)) threadId
            else "${profileId}_$threadId"
        val digest = MessageDigest.getInstance("SHA-256").digest(cacheId.toByteArray(StandardCharsets.UTF_8))
            .joinToString("") { (it.toInt() and 0xff).toString(16).padStart(2, '0') }
        return File(historyCacheDirectory(), "$digest.json.gz")
    }

    private fun readThreadHistoryCache(
        threadId: String,
        maxCompressedBytes: Long = MAX_SINGLE_HISTORY_CACHE_BYTES,
    ): Pair<JSONObject, String>? {
        return try {
            val file = historyCacheFile(threadId)
            if (!file.isFile || file.length() <= 0L || file.length() > maxCompressedBytes) return null
            val json = GZIPInputStream(FileInputStream(file)).use { input -> readHistoryCachePayload(input) } ?: return null
            val wrapper = JSONObject(String(json, StandardCharsets.UTF_8))
            val thread = wrapper.optJSONObject("thread") ?: return null
            if (wrapper.optString("threadId") != threadId || thread.optString("id") != threadId || thread.optJSONArray("turns") == null) return null
            file.setLastModified(System.currentTimeMillis())
            // Show the cached conversation immediately, then fetch metadata
            // once for caches written before structured questions were kept.
            thread to if (wrapper.optInt("questionMetadataVersion") == 1) wrapper.optString("revision") else ""
        } catch (_: Exception) {
            null
        }
    }

    private fun writeThreadHistoryCache(threadId: String, thread: JSONObject, revision: String?, profileId: String = activeConnectionId) {
        try {
            var partial = false
            var threadSnapshot = historyCacheSnapshot(thread, null)
            if (!jsonFitsHistoryCache(threadSnapshot)) {
                partial = true
                val fallbackLimits = listOf(DEFAULT_VISIBLE_HISTORY_TURNS, 6, 3, 1).distinct()
                threadSnapshot = fallbackLimits.asSequence()
                    .map { limit -> historyCacheSnapshot(thread, limit) }
                    .firstOrNull(::jsonFitsHistoryCache)
                    ?: return
            }
            val directory = historyCacheDirectory()
            if (!directory.exists() && !directory.mkdirs()) return
            val file = historyCacheFile(threadId, profileId)
            val temporary = File(directory, "${file.name}.tmp")
            temporary.delete()
            val wrapper = JSONObject()
                .put("threadId", threadId)
                .put("revision", if (partial) "" else revision.orEmpty())
                .put("partial", partial)
                .put("questionMetadataVersion", 1)
                .put("thread", threadSnapshot)
            val payload = wrapper.toString().toByteArray(StandardCharsets.UTF_8)
            if (payload.size > MAX_HISTORY_CACHE_JSON_BYTES) return
            GZIPOutputStream(FileOutputStream(temporary)).use { output ->
                output.write(payload)
            }
            if (temporary.length() <= 0L || temporary.length() > MAX_SINGLE_HISTORY_CACHE_BYTES) {
                temporary.delete()
                return
            }
            if (!temporary.renameTo(file)) {
                file.delete()
                if (!temporary.renameTo(file)) {
                    temporary.delete()
                    return
                }
            }
            file.setLastModified(System.currentTimeMillis())
            pruneThreadHistoryCache(file)
        } catch (_: Exception) { }
    }

    private fun historyCacheSnapshot(thread: JSONObject, recentTurnLimit: Int?): JSONObject {
        val copy = shallowCopyObject(thread, setOf("historySync", "turns", "devwispWorkspaceChanges"))
        val sourceTurns = thread.optJSONArray("turns") ?: JSONArray()
        val firstTurn = recentTurnLimit?.let { (sourceTurns.length() - it).coerceAtLeast(0) } ?: 0
        val turns = JSONArray()
        val retainedTurnIds = mutableSetOf<String>()
        for (turnIndex in firstTurn until sourceTurns.length()) {
            val sourceTurn = sourceTurns.optJSONObject(turnIndex) ?: continue
            val turn = shallowCopyObject(sourceTurn, setOf("items"))
            sourceTurn.optString("id").takeIf { it.isNotBlank() && it != "null" }?.let(retainedTurnIds::add)
            val sourceItems = sourceTurn.optJSONArray("items") ?: JSONArray()
            val items = JSONArray()
            for (itemIndex in 0 until sourceItems.length()) {
                val sourceItem = sourceItems.optJSONObject(itemIndex) ?: continue
                if (normalizedType(sourceItem.optString("type")) != "usermessage") {
                    items.put(sourceItem)
                    continue
                }
                val sourceContent = sourceItem.optJSONArray("content")
                if (sourceContent == null) {
                    items.put(sourceItem)
                    continue
                }
                var contentChanged = false
                val content = JSONArray()
                for (partIndex in 0 until sourceContent.length()) {
                    val sourcePart = sourceContent.optJSONObject(partIndex)
                    if (sourcePart == null) {
                        content.put(sourceContent.opt(partIndex))
                        continue
                    }
                    val localImage = normalizedType(sourcePart.optString("type")) == "localimage"
                    if (localImage && sourcePart.has("data")) {
                        content.put(shallowCopyObject(sourcePart, setOf("data")))
                        contentChanged = true
                    } else content.put(sourcePart)
                }
                items.put(if (contentChanged) shallowCopyObject(sourceItem, setOf("content")).put("content", content) else sourceItem)
            }
            turns.put(turn.put("items", items))
        }
        copy.put("turns", turns)
        if (recentTurnLimit != null && sourceTurns.length() > turns.length()) {
            copy.put("historyPartial", true)
            copy.put("totalTurns", sourceTurns.length())
        }

        val sourceChanges = thread.optJSONObject("devwispWorkspaceChanges")
        if (sourceChanges != null) {
            if (recentTurnLimit == null) copy.put("devwispWorkspaceChanges", sourceChanges)
            else {
                val changes = JSONObject()
                retainedTurnIds.forEach { turnId -> if (sourceChanges.has(turnId)) changes.put(turnId, sourceChanges.opt(turnId)) }
                copy.put("devwispWorkspaceChanges", changes)
            }
        }
        return copy
    }

    private fun readHistoryCachePayload(input: InputStream): ByteArray? {
        val output = ByteArrayOutputStream()
        val buffer = ByteArray(16 * 1024)
        var total = 0
        while (true) {
            val count = input.read(buffer)
            if (count < 0) break
            total += count
            if (total > MAX_HISTORY_CACHE_JSON_BYTES) return null
            output.write(buffer, 0, count)
        }
        return output.toByteArray()
    }

    private fun pruneThreadHistoryCache(current: File) {
        val files = historyCacheDirectory().listFiles()?.filter { it.isFile && it.name.endsWith(".json.gz") }
            ?.sortedByDescending { it.lastModified() } ?: return
        var retainedCount = 0
        var retainedBytes = 0L
        files.forEach { file ->
            val exceedsLimit = retainedCount >= MAX_CACHED_THREADS || retainedBytes + file.length() > MAX_TOTAL_HISTORY_CACHE_BYTES
            if (exceedsLimit && file != current) {
                file.delete()
            } else {
                retainedCount++
                retainedBytes += file.length()
            }
        }
    }

    private fun refreshActiveThread(showLoading: Boolean, fullHistory: Boolean = false) {
        val threadId = activeThreadId ?: return
        if (isKnownEmptyThread(threadId) && (activeThread?.optJSONArray("turns")?.length() ?: 0) == 0) return
        val connection = connectionGeneration
        val profileId = activeConnectionId
        val lifecycleGeneration = turnLifecycleGeneration
        val fileChangesRevision = threadFileChanges.revision
        val previousHistory = activeThread
        val api = RemoteApi(endpoint, token)
        if (showLoading && (activeThread?.optJSONArray("turns")?.length() ?: 0) == 0) {
            historyLoadingThreadId = threadId
            historyLoadError = null
            renderMessages(false)
        }
        if (!threadReadsInFlight.add(threadId)) {
            pendingThreadReads.add(threadId)
            return
        }
        val revision = syncRevisions[threadId].takeUnless { fullHistory }
        val boundedHistory = !fullHistory && (
            activeThread?.optJSONArray("turns") == null ||
                activeThread?.optBoolean("historyPartial", false) == true ||
                activeThread?.optBoolean("historyWindowed", false) == true
        )
        io.execute {
            try {
                val encodedId = RemoteApi.encodePath(threadId)
                val lightweightQuery = buildString {
                    append("?include_images=false")
                    if (!revision.isNullOrBlank()) append("&since=${RemoteApi.encodePath(revision)}")
                    if (boundedHistory) append("&tail_turns=$DEFAULT_VISIBLE_HISTORY_TURNS")
                }
                var response = api.get("/api/v1/codex/threads/$encodedId$lightweightQuery")
                if (connection != connectionGeneration) return@execute
                val changedTurnIds = if (revision != null) {
                    val changedTurns = response.optJSONArray("turns") ?: JSONArray()
                    (0 until changedTurns.length()).mapNotNull { changedTurns.optJSONObject(it)?.optString("id")?.takeIf(String::isNotBlank) }
                } else emptyList()
                val merged = if (revision != null) mergeHistory(threadId, previousHistory, response, revision) else response
                val responseIsCompleteWindow = revision != null && response.has("turns") &&
                    response.optJSONObject("historySync")?.optString("baseRevision").orEmpty().isBlank()
                if (merged == null && !responseIsCompleteWindow) {
                    response = api.get(buildString {
                        append("/api/v1/codex/threads/$encodedId?include_images=false")
                        if (boundedHistory) append("&tail_turns=$DEFAULT_VISIBLE_HISTORY_TURNS")
                    })
                }
                val resolved = merged ?: response
                val usedDelta = revision != null && merged != null
                val resolvedTurns = resolved.optJSONArray("turns") ?: JSONArray()
                val lastTurnId = resolvedTurns.optJSONObject(resolvedTurns.length() - 1)?.optString("id")
                val workspaceChanged = response.optJSONObject("historySync")?.optJSONArray("workspaceTurnIds")?.length()?.let { it > 0 } == true
                val incrementalTurnId = (changedTurnIds.singleOrNull() ?: lastTurnId?.takeIf { workspaceChanged && changedTurnIds.isEmpty() })
                    ?.takeIf { usedDelta && it == lastTurnId }
                val historyChanged = !usedDelta || changedTurnIds.isNotEmpty() || workspaceChanged
                val sync = resolved.optJSONObject("historySync") ?: response.optJSONObject("historySync")
                val newRevision = sync?.optString("revision")?.takeIf { !it.isNullOrBlank() && it != "null" }
                if (resolved.optString("id") != threadId) throw IOException("服务器返回了不匹配的聊天记录。")
                if (connection != connectionGeneration) return@execute
                handler.post {
                    if (connection != connectionGeneration) return@post
                    finishThreadRead(threadId)
                    if (activeThreadId != threadId) return@post
                    if (lifecycleGeneration != turnLifecycleGeneration || !reconcileLiveHistory(resolved)) {
                        scheduleActiveThreadRefresh()
                        return@post
                    }
                    if (newRevision != null) syncRevisions[threadId] = newRevision
                    val fileChangesChanged = threadFileChanges.reconcileHistory(resolved, fileChangesRevision)
                    activeThread = resolved
                    historyMemoryCache[threadId] = resolved
                    val wasLoadingHistory = historyLoadingThreadId == threadId
                    historyLoadingThreadId = null
                    historyLoadError = null
                    val wasRunning = running
                    running = isThreadRunning(resolved)
                    if (!running) clearLiveActivity()
                    retireLiveReplyWhenHistoryCaughtUp(resolved)
                    renderHeader()
                    if (historyChanged || fileChangesChanged || wasLoadingHistory || wasRunning != running)
                        renderMessages(false, if (wasLoadingHistory || wasRunning != running) null else incrementalTurnId)
                    if (historyChanged || wasLoadingHistory) requestTranslatedInputMetadata(retryOnce = true)
                    updateComposerFileChanges()
                    io.execute { writeThreadHistoryCache(threadId, resolved, newRevision, profileId) }
                }
            } catch (error: Exception) {
                handler.post {
                    if (connection != connectionGeneration) return@post
                    finishThreadRead(threadId)
                    if (activeThreadId != threadId) return@post
                    historyLoadingThreadId = null
                    historyLoadError = error.message ?: "读取对话失败"
                    if (showLoading) showStatus(historyLoadError!!)
                    renderMessages(false)
                }
            }
        }
    }

    private fun finishThreadRead(threadId: String) {
        threadReadsInFlight.remove(threadId)
        if (pendingThreadReads.remove(threadId) && activeThreadId == threadId) scheduleActiveThreadRefresh()
    }

    private fun scheduleActiveThreadRefresh() {
        if (!foreground) { backgroundThreadDirty = true; return }
        if (activeThreadRefreshScheduled) return
        val elapsed = android.os.SystemClock.uptimeMillis() - lastActiveThreadRefreshAt
        val delay = (900L - elapsed).coerceAtLeast(0L)
        activeThreadRefreshScheduled = true
        handler.postDelayed(activeThreadRefreshRunnable, delay)
    }

    private fun clearLiveReply() {
        handler.removeCallbacks(liveReplyFrame)
        liveReplyFrameScheduled = false
        liveReplyThreadId = null
        liveReplyTurnId = null
        liveReplyTexts.clear()
        liveReplyActiveItemId = null
        liveReplyViewItemId = null
        liveReplyView = null
        liveReplyDisplayFormatter = null
    }

    private fun scheduleLiveReplyFrame() {
        if (liveReplyFrameScheduled || !foreground) return
        val reply = liveReplyTexts[liveReplyActiveItemId] ?: return
        if (!reply.hasPendingText) return
        liveReplyFrameScheduled = true
        handler.postDelayed(liveReplyFrame, 24L)
    }

    private fun appendLiveReplyToView(itemId: String, chunk: String) {
        if (chunk.isEmpty()) return
        val view = liveReplyView?.takeIf { liveReplyViewItemId == itemId && it.isAttachedToWindow } ?: return
        val displayChunk = liveReplyDisplayFormatter?.append(chunk) ?: return
        if (displayChunk.isEmpty()) return
        view.append(displayChunk)
        if (followMessageBottom && !messageTouchActive && ::messageScroll.isInitialized) {
            val scroll = messageScroll
            val threadId = liveReplyThreadId
            scroll.post {
                if (scroll === messageScroll && activeThreadId == threadId && followMessageBottom && !messageTouchActive) {
                    scroll.scrollTo(0, messageList.height)
                }
            }
        }
    }

    private fun historyLiveReplyItem(thread: JSONObject?, turnId: String, itemId: String): JSONObject? {
        val turns = thread?.optJSONArray("turns") ?: return null
        for (turnIndex in turns.length() - 1 downTo 0) {
            val turn = turns.optJSONObject(turnIndex) ?: continue
            if (turn.optString("id") != turnId) continue
            val items = turn.optJSONArray("items") ?: return null
            for (itemIndex in items.length() - 1 downTo 0) {
                val item = items.optJSONObject(itemIndex) ?: continue
                if (item.optString("id") == itemId && normalizedType(item.optString("type")) == "agentmessage") {
                    return item
                }
            }
            break
        }
        return null
    }

    private fun historyLiveReplyText(thread: JSONObject?, turnId: String, itemId: String): String =
        historyLiveReplyItem(thread, turnId, itemId)?.let { messageText(it, "assistant") }.orEmpty()

    private fun receiveLiveReplyDelta(params: JSONObject) {
        val delta = params.optString("delta")
        if (delta.isEmpty()) return
        val threadId = eventThreadId(params) ?: activeThreadId ?: return
        if (threadId != activeThreadId || !foreground) return
        val turnId = eventTurnId(params).orEmpty().ifBlank { liveActivityTurnId.orEmpty() }
        if (turnId.isBlank()) return
        if (liveReplyThreadId != threadId || liveReplyTurnId != turnId) clearLiveReply()
        liveReplyThreadId = threadId
        liveReplyTurnId = turnId
        val itemId = params.optString("itemId").ifBlank { "agent-message-live" }
        val existing = liveReplyTexts[itemId]
        val firstDelta = existing == null
        val reply = existing ?: LiveReplyText(historyLiveReplyText(activeThread, turnId, itemId)).also {
            liveReplyTexts[itemId] = it
        }
        if (firstDelta && liveReplyActiveItemId != null && liveReplyActiveItemId != itemId) {
            liveReplyTexts[liveReplyActiveItemId]?.complete()
        }
        liveReplyActiveItemId = itemId
        // The first event can arrive after a history read already captured it.
        if (!firstDelta || !reply.targetText.endsWith(delta)) reply.append(delta)
        if (firstDelta) reply.revealNext()
        if (firstDelta || (liveReplyViewItemId != itemId && reply.visibleText.isNotBlank() && !messageRenderDeferred)) {
            renderMessages(false, turnId)
        }
        scheduleLiveReplyFrame()
    }

    private fun completeLiveReplyItem(turnId: String, item: JSONObject) {
        if (liveReplyTurnId != turnId) return
        val itemId = item.optString("id")
        val reply = liveReplyTexts[itemId] ?: return
        reply.complete(messageText(item, "assistant"))
        if (liveReplyActiveItemId == itemId) {
            handler.removeCallbacks(liveReplyFrame)
            liveReplyFrameScheduled = false
            liveReplyActiveItemId = null
        }
        renderMessages(false, turnId)
    }

    private fun completeLiveReplyTurn(turnId: String) {
        if (liveReplyTurnId != turnId) return
        handler.removeCallbacks(liveReplyFrame)
        liveReplyFrameScheduled = false
        liveReplyTexts.values.forEach { it.complete() }
        liveReplyActiveItemId = null
    }

    private fun renderTurnsWithLiveReply(historyTurns: JSONArray): JSONArray {
        val turnId = liveReplyTurnId ?: return historyTurns
        if (liveReplyThreadId != activeThreadId || liveReplyTexts.isEmpty()) return historyTurns
        fun patchedTurn(turn: JSONObject): JSONObject {
            val originalItems = turn.optJSONArray("items") ?: JSONArray()
            val items = JSONArray()
            val seen = mutableSetOf<String>()
            for (index in 0 until originalItems.length()) {
                val item = originalItems.optJSONObject(index) ?: continue
                val itemId = item.optString("id")
                val reply = liveReplyTexts[itemId]?.takeIf { normalizedType(item.optString("type")) == "agentmessage" }
                if (reply == null) {
                    items.put(item)
                    continue
                }
                seen += itemId
                if (reply.acceptSnapshot(messageText(item, "assistant")) && liveReplyActiveItemId == itemId) scheduleLiveReplyFrame()
                items.put(shallowCopyObject(item).put("text", reply.visibleText).put("_liveReplyItemId", itemId))
            }
            liveReplyTexts.forEach { (itemId, reply) ->
                if (itemId !in seen && reply.visibleText.isNotEmpty()) {
                    items.put(JSONObject().put("id", itemId).put("type", "agentMessage")
                        .put("status", if (reply.completed) "completed" else "inProgress")
                        .put("text", reply.visibleText).put("_liveReplyItemId", itemId))
                }
            }
            return shallowCopyObject(turn).put("items", items)
        }
        val turns = JSONArray()
        var found = false
        for (index in 0 until historyTurns.length()) {
            val turn = historyTurns.optJSONObject(index) ?: continue
            if (turn.optString("id") == turnId) {
                turns.put(patchedTurn(turn))
                found = true
            } else turns.put(turn)
        }
        if (!found) turns.put(patchedTurn(JSONObject().put("id", turnId).put("status", "inProgress")))
        return turns
    }

    private fun retireLiveReplyWhenHistoryCaughtUp(thread: JSONObject) {
        if (running || liveReplyThreadId != thread.optString("id")) return
        val turnId = liveReplyTurnId ?: return
        val allPresent = liveReplyTexts.all { (itemId, reply) ->
            val item = historyLiveReplyItem(thread, turnId, itemId)
            val snapshot = item?.let { messageText(it, "assistant") }.orEmpty()
            if (snapshot.isEmpty()) false
            else if (item?.optString("status")?.lowercase(Locale.ROOT) in setOf("completed", "finished", "done")) {
                reply.complete(snapshot)
                true
            } else snapshot.startsWith(reply.targetText)
        }
        if (allPresent) clearLiveReply()
    }

    private fun mergeHistory(threadId: String, previous: JSONObject?, delta: JSONObject, baseRevision: String): JSONObject? {
        val old = previous ?: return null
        val sync = delta.optJSONObject("historySync") ?: return if (delta.has("turns")) delta else null
        if (sync.optString("baseRevision") != baseRevision) return null
        val oldTurnsArray = old.optJSONArray("turns") ?: JSONArray()
        val deltaTurnsArray = delta.optJSONArray("turns") ?: JSONArray()
        val turns = linkedMapOf<String, JSONObject>()
        for (index in 0 until oldTurnsArray.length()) {
            oldTurnsArray.optJSONObject(index)?.let { turn -> turns[turn.optString("id")] = turn }
        }
        val itemIds = sync.optJSONObject("itemIds") ?: return null
        for (index in 0 until deltaTurnsArray.length()) {
            val changed = deltaTurnsArray.optJSONObject(index) ?: continue
            val id = changed.optString("id")
            val order = itemIds.optJSONArray(id) ?: return null
            val previousTurn = turns[id]
            val items = linkedMapOf<String, JSONObject>()
            val oldItems = previousTurn?.optJSONArray("items") ?: JSONArray()
            for (itemIndex in 0 until oldItems.length()) {
                oldItems.optJSONObject(itemIndex)?.let { items[it.optString("id")] = it }
            }
            val changedItems = changed.optJSONArray("items") ?: JSONArray()
            for (itemIndex in 0 until changedItems.length()) {
                changedItems.optJSONObject(itemIndex)?.let { items[it.optString("id")] = it }
            }
            val ordered = JSONArray()
            for (itemIndex in 0 until order.length()) {
                val item = items[order.optString(itemIndex)] ?: return null
                ordered.put(item)
            }
            turns[id] = shallowCopyObject(changed).put("items", ordered)
        }
        val order = sync.optJSONArray("turnIds") ?: return null
        val partialHistory = old.optBoolean("historyPartial", false)
        val firstOrderIndex = if (partialHistory) (order.length() - DEFAULT_VISIBLE_HISTORY_TURNS).coerceAtLeast(0) else 0
        val mergedTurns = JSONArray()
        val retainedTurnIds = mutableSetOf<String>()
        for (index in firstOrderIndex until order.length()) {
            val turnId = order.optString(index)
            mergedTurns.put(turns[turnId] ?: return null)
            retainedTurnIds += turnId
        }
        val result = shallowCopyObject(delta).put("turns", mergedTurns)
        val oldChanges = old.optJSONObject("devwispWorkspaceChanges") ?: JSONObject()
        val changes = shallowCopyObject(oldChanges)
        val freshChanges = delta.optJSONObject("devwispWorkspaceChanges") ?: JSONObject()
        val workspaceOrder = sync.optJSONArray("workspaceTurnIds")
        if (workspaceOrder != null) {
            for (index in 0 until workspaceOrder.length()) {
                val key = workspaceOrder.optString(index)
                if (freshChanges.has(key)) changes.put(key, freshChanges.get(key))
            }
        }
        if (partialHistory) {
            val boundedChanges = JSONObject()
            retainedTurnIds.forEach { turnId -> if (changes.has(turnId)) boundedChanges.put(turnId, changes.opt(turnId)) }
            result.put("devwispWorkspaceChanges", boundedChanges)
            result.put("historyPartial", true)
            result.put("totalTurns", delta.optInt("totalTurns", old.optInt("totalTurns", order.length())))
        } else result.put("devwispWorkspaceChanges", changes)
        return result
    }

    private fun refreshQueue(showErrors: Boolean) {
        val threadId = activeThreadId ?: return
        val connection = connectionGeneration
        val api = RemoteApi(endpoint, token)
        io.execute {
            try {
                val response = api.get("/api/v1/codex/queue/${RemoteApi.encodePath(threadId)}")
                val next = response.optJSONArray("queue") ?: JSONArray()
                handler.post {
                    if (connection != connectionGeneration || activeThreadId != threadId) return@post
                    queuedMessages = withoutDeliveredQueueItems(next)
                    if (response.optBoolean("paused", false)) pausedThreadKeys += threadTitleKey(threadId)
                    else pausedThreadKeys.remove(threadTitleKey(threadId))
                    renderQueue()
                    updateSendButton()
                    refreshScheduledThreadIds()
                }
            } catch (error: Exception) {
                if (showErrors) handler.post { if (connection == connectionGeneration) showStatus(error.message ?: "读取排队消息失败") }
            }
        }
    }

    private fun updateWelcomeTitle(visible: Boolean) {
        if (!::welcomeTitleView.isInitialized) return
        if (!visible) {
            welcomeTitleView.visibility = View.GONE
            welcomeAnimationActive = false
            welcomeAnimationScheduled = false
            handler.removeCallbacks(welcomeTypingRunnable)
            return
        }

        val text = when (currentMode) {
            ChatEngines.ANTIGRAVITY -> "与 Antigravity 完成一个伟大项目"
            ChatEngines.DEEPSEEK -> "与 DeepSeek 完成一个伟大项目"
            "claude-code" -> "与 Claude Code 完成一个伟大项目"
            else -> "与 Codex 完成一个伟大项目"
        }
        welcomeTitleView.visibility = View.VISIBLE
        val localizedText = tr(text)
        welcomeTitleView.contentDescription = localizedText
        if (!welcomeAnimationActive || welcomeAnimationText != localizedText) {
            handler.removeCallbacks(welcomeTypingRunnable)
            welcomeAnimationText = localizedText
            welcomeCharacterIndex = 0
            welcomeCaretBlinkCount = 0
            welcomeCaretVisible = true
            welcomeAnimationActive = true
            welcomeAnimationScheduled = false
            welcomeTitleView.text = "_"
        }
        if (!welcomeAnimationScheduled) scheduleWelcomeTitleStep(160L)
    }

    private fun scheduleWelcomeTitleStep(delayMillis: Long) {
        welcomeAnimationScheduled = true
        handler.postDelayed(welcomeTypingRunnable, delayMillis)
    }

    private fun animateWelcomeTitleStep() {
        welcomeAnimationScheduled = false
        if (!welcomeAnimationActive || !::welcomeTitleView.isInitialized || welcomeTitleView.visibility != View.VISIBLE) return

        if (welcomeCharacterIndex < welcomeAnimationText.length) {
            welcomeCharacterIndex += 1
            welcomeTitleView.text = welcomeAnimationText.substring(0, welcomeCharacterIndex) + "_"
            scheduleWelcomeTitleStep(if (welcomeCharacterIndex == welcomeAnimationText.length) 440L else 72L)
            return
        }

        if (welcomeCaretBlinkCount < 3) {
            welcomeCaretVisible = !welcomeCaretVisible
            if (welcomeCaretVisible) welcomeCaretBlinkCount += 1
            welcomeTitleView.text = welcomeAnimationText + if (welcomeCaretVisible) "_" else " "
            scheduleWelcomeTitleStep(320L)
            return
        }

        welcomeCharacterIndex = 0
        welcomeCaretBlinkCount = 0
        welcomeCaretVisible = true
        welcomeTitleView.text = "_"
        scheduleWelcomeTitleStep(220L)
    }

    private fun renderMessages(scrollToEnd: Boolean, incrementalTurnId: String? = null) {
        if (!::messageList.isInitialized) return
        if (sidebarVisible || workspaceVisible || sidebarGestureActive || workspaceGestureActive || sidebarAnimator?.isRunning == true || workspaceAnimator?.isRunning == true || messageScrollSettling || isEditingAssistantAnswer()) {
            messageRenderDeferred = true
            deferredMessageScrollToEnd = deferredMessageScrollToEnd || scrollToEnd
            if (incrementalTurnId == null) deferredMessageRequiresFullRender = true else deferredMessageTurnIds.add(incrementalTurnId)
            return
        }
        val renderStartedAt = SystemClock.uptimeMillis()
        nativeRequestFocusedField = null
        nativeRequestFocused = null
        liveReplyView = null
        liveReplyViewItemId = null
        liveReplyDisplayFormatter = null
        val previousScrollY = messageScroll.scrollY
        val wasNearEnd = followMessageBottom && isMessageListNearBottom()
        val restoreChoiceKey = assistantChoiceFocusedKey
            ?.takeIf { assistantChoiceFocusedField?.hasFocus() == true && imeInsetVisible }
        val restoreChoiceGroup = assistantChoiceStates[restoreChoiceKey]?.focusedGroup
        assistantChoiceFocusedField = null
        if (scrollToEnd) followMessageBottom = true
        val thread = activeThread
        val replyStorageKey = activeThreadId?.let { connectionScopedKey("harness_question_replies_$it") }
        val savedReplies = replyStorageKey?.let { runCatching { JSONArray(prefs.getString(it, "[]")) }.getOrNull() } ?: JSONArray()
        val liveTurns = renderTurnsWithLiveReply(thread?.optJSONArray("turns") ?: JSONArray())
        val questionOverlays = JSONArray(remoteUserMessageOverlays[activeThreadId]?.values.orEmpty()
            .filter { it.optString("id").startsWith("user-question-") }
            .map { shallowCopyObject(it).put("turnId", it.optString("_turnId")) })
        val (withSavedReplies, remainingReplies) = HarnessQuestionReplies.merge(liveTurns, savedReplies)
        val turns = HarnessQuestionReplies.merge(withSavedReplies, questionOverlays).first
        if (replyStorageKey != null && savedReplies.length() != remainingReplies.length()) {
            if (remainingReplies.length() == 0) prefs.edit().remove(replyStorageKey).apply()
            else prefs.edit().putString(replyStorageKey, remainingReplies.toString()).apply()
        }
        val runningTurnId = currentRunningTurnId()
        val incrementalTurnIndex = incrementalTurnId?.let { requestedId ->
            (0 until turns.length()).firstOrNull { turns.optJSONObject(it)?.optString("id") == requestedId }
        }
        val useIncrementalRender = incrementalTurnIndex != null && incrementalTurnIndex == turns.length() - 1 && messageList.childCount > 0
        val effectiveIncrementalTurnId = incrementalTurnId?.takeIf { useIncrementalRender }
        if (effectiveIncrementalTurnId == null) {
            messageList.removeAllViews()
            assistantTranslationTargets.clear()
            assistantTranslationSpecs.clear()
        } else {
            val turnTag = "$TAG_MESSAGE_TURN_PREFIX$effectiveIncrementalTurnId"
            for (childIndex in messageList.childCount - 1 downTo 0) {
                val tag = messageList.getChildAt(childIndex).tag
                if (tag == turnTag || tag == TAG_MESSAGE_DYNAMIC ||
                    (tag is String && tag.startsWith("${TAG_MESSAGE_TURN_PREFIX}pending-"))) messageList.removeViewAt(childIndex)
            }
        }
        val messages = mutableListOf<Pair<String, JSONObject>>()
        val turnsById = mutableMapOf<String, JSONObject>()
        val harnessMetricsByTurn = mutableMapOf<String, HarnessRunMetrics>()
        val assistantTextBuilders = java.util.IdentityHashMap<JSONObject, StringBuilder>()
        val timelineTextBuilders = java.util.IdentityHashMap<JSONObject, StringBuilder>()
        val firstVisibleTurnIndex = effectiveIncrementalTurnId?.let { incrementalTurnIndex!! }
            ?: (turns.length() - visibleHistoryTurnCount).coerceAtLeast(0)
        val lastVisibleTurnIndex = effectiveIncrementalTurnId?.let { incrementalTurnIndex!! + 1 } ?: turns.length()
        for (turnIndex in firstVisibleTurnIndex until lastVisibleTurnIndex) {
            val turn = turns.optJSONObject(turnIndex) ?: continue
            val turnId = turn.optString("id").takeIf { it.isNotBlank() && it != "null" } ?: "history-turn-$turnIndex"
            turnsById[turnId] = turn
            val turnMessageStart = messages.size
            val harnessMetrics = if (currentMode == ChatEngines.DEEPSEEK) HarnessRunMetrics.fromTurn(turn) else null
            if (harnessMetrics != null) harnessMetricsByTurn[turnId] = harnessMetrics
            val items = turn.optJSONArray("items") ?: JSONArray()
            var assistantInTurn: JSONObject? = null
            for (itemIndex in 0 until items.length()) {
                val item = items.optJSONObject(itemIndex) ?: continue
                when (normalizedType(item.optString("type"))) {
                    "usermessage" -> {
                        val hasImage = item.optJSONArray("content")?.let { content ->
                            (0 until content.length()).any { index ->
                                normalizedType(content.optJSONObject(index)?.optString("type").orEmpty()) in setOf("image", "localimage")
                            }
                        } == true
                        if (messageText(item, "user").isNotBlank() || hasImage) {
                            messages += "user" to shallowCopyObject(item)
                                .put("_turnId", turnId)
                                .put("_displayTime", messageTime(item, turn, false))
                        }
                        assistantInTurn = null
                    }
                    "agentmessage" -> {
                        val text = messageText(item, "assistant")
                        val messageModel = assistantMetadataField(item, turn, "model")
                        val messageEffort = assistantMetadataField(item, turn, "effort", "reasoningEffort", "reasoning_effort")
                        if (assistantMessageQuestions(item).isNotEmpty()) {
                            // A question is a separate interactive item. Later
                            // commentary must not overwrite its identity/data.
                            assistantInTurn = null
                            messages += "assistant" to shallowCopyObject(item)
                                .put("_turnId", turnId)
                                .put("_displayTime", messageTime(item, turn, true))
                                .putOpt("_model", messageModel)
                                .putOpt("_effort", messageEffort)
                            continue
                        }
                        if (text.isNotBlank()) {
                            val message = assistantInTurn ?: shallowCopyObject(item)
                                .put("_turnId", turnId)
                                .put("_duration", turn.optLong("durationMs", 0))
                                .put("_displayTime", messageTime(item, turn, true))
                                .putOpt("_model", messageModel)
                                .putOpt("_effort", messageEffort)
                                .put("_activityTimeline", JSONArray())
                                .also {
                                    assistantTextBuilders[it] = StringBuilder()
                                    assistantInTurn = it
                                    messages += "assistant" to it
                                }
                            if (message.optString("_model").isBlank()) message.putOpt("_model", messageModel)
                            if (message.optString("_effort").isBlank()) message.putOpt("_effort", messageEffort)
                            item.optString("_liveReplyItemId").takeIf { it.isNotBlank() && liveReplyTexts[it]?.completed == false }
                                ?.let { message.put("_liveReplyItemId", it)
                                    .put("_liveReplyPrefixLength", item.optInt("_liveReplyPrefixLength")) }
                            val assistantBuilder = assistantTextBuilders.getOrPut(message) { StringBuilder() }
                            if (assistantBuilder.isNotEmpty()) assistantBuilder.append("\n\n")
                            assistantBuilder.append(text)
                            val timeline = message.optJSONArray("_activityTimeline") ?: JSONArray().also { message.put("_activityTimeline", it) }
                            val lastBlock = timeline.optJSONObject(timeline.length() - 1)
                            val messageBlock = if (lastBlock?.optString("type") == "message") {
                                lastBlock
                            } else {
                                JSONObject().put("type", "message").also { timeline.put(it) }
                            }
                            val timelineBuilder = timelineTextBuilders.getOrPut(messageBlock) {
                                StringBuilder(messageBlock.optString("text"))
                            }
                            if (timelineBuilder.isNotEmpty()) timelineBuilder.append("\n\n")
                            timelineBuilder.append(text)
                        }
                    }
                    "reasoning", "plan", "harnesstelemetry" -> Unit
                    else -> {
                        val operation = shallowCopyObject(item).put("_turnId", turnId).put("_activityIndex", itemIndex)
                        val assistantTimeline = assistantInTurn?.optJSONArray("_activityTimeline")
                        if (assistantTimeline != null) {
                            assistantTimeline.put(JSONObject().put("type", "operation").put("item", operation))
                        } else {
                            messages += "operation" to operation
                        }
                    }
                }
            }
            if (harnessMetrics != null && (turnMessageStart until messages.size).none { messages[it].first == "assistant" }) {
                messages += "assistant" to JSONObject().put("id", "harness-$turnId").put("_turnId", turnId)
                    .put("text", "").put("_activityTimeline", JSONArray())
                    .put("_displayTime", messageTime(JSONObject(), turn, true))
                    .put("_duration", turn.optLong("durationMs", 0))
                    .putOpt("_model", assistantMetadataField(JSONObject(), turn, "model"))
                    .putOpt("_effort", assistantMetadataField(JSONObject(), turn, "effort", "reasoningEffort", "reasoning_effort"))
            }
        }
        messages.forEach { (role, message) ->
            if (role != "assistant") return@forEach
            assistantTextBuilders[message]?.let { message.put("text", it.toString()) }
            val timeline = message.optJSONArray("_activityTimeline") ?: return@forEach
            for (index in 0 until timeline.length()) {
                val block = timeline.optJSONObject(index) ?: continue
                timelineTextBuilders[block]?.let { block.put("text", it.toString()) }
            }
        }
        appendRemoteUserMessageOverlays(messages)
        appendPendingUserMessages(messages)
        val lastAssistantByTurn = mutableMapOf<String, JSONObject>()
        messages.forEach { (role, item) -> if (role == "assistant") lastAssistantByTurn[item.optString("_turnId")] = item }
        val lastConversationMessageIndex = messages.indexOfLast { (role, _) -> role == "user" || role == "assistant" }
        val lastUserMessageIndex = messages.indexOfLast { (role, _) -> role == "user" }
        val hasConversationMessages = messages.any { it.first == "user" || it.first == "assistant" }
        val showWelcomeTitle = effectiveIncrementalTurnId == null && !hasConversationMessages && (
            activeThreadId == null || (
                historyLoadingThreadId != activeThreadId &&
                    historyLoadError.isNullOrBlank() &&
                    turns.length() == 0
                )
            )
        updateWelcomeTitle(showWelcomeTitle)
        if (effectiveIncrementalTurnId == null && !hasConversationMessages && activeThreadId != null) {
            when {
                historyLoadingThreadId == activeThreadId -> {
                    messageList.addView(label("正在加载聊天记录…", 13, MUTED).apply {
                        gravity = Gravity.CENTER
                        setPadding(dp(14), dp(40), dp(14), dp(30))
                    }, LinearLayout.LayoutParams(MATCH, WRAP))
                }
                !historyLoadError.isNullOrBlank() -> {
                    val loadError = LinearLayout(this).apply {
                        orientation = LinearLayout.VERTICAL
                        gravity = Gravity.CENTER
                        setPadding(dp(18), dp(32), dp(18), dp(24))
                    }
                    loadError.addView(label("聊天记录暂时没有加载出来", 15, TEXT, true).apply { gravity = Gravity.CENTER }, widthWrap())
                    loadError.addView(label(historyLoadError.orEmpty(), 11, MUTED).apply {
                        gravity = Gravity.CENTER
                        setPadding(0, dp(6), 0, dp(12))
                        maxLines = 4
                    }, widthWrap())
                    loadError.addView(actionButton("重试加载").apply { setOnClickListener { refreshActiveThread(true) } }, LinearLayout.LayoutParams(WRAP, dp(38)))
                    messageList.addView(loadError, LinearLayout.LayoutParams(MATCH, WRAP))
                }
                turns.length() == 0 -> {
                    Unit
                }
            }
        }

        val remoteHiddenTurnCount = if (thread?.optBoolean("historyPartial", false) == true) {
            (thread.optInt("totalTurns", turns.length()) - turns.length()).coerceAtLeast(0)
        } else 0
        if (effectiveIncrementalTurnId == null && (firstVisibleTurnIndex > 0 || remoteHiddenTurnCount > 0)) {
            val hiddenTurnCount = remoteHiddenTurnCount + firstVisibleTurnIndex
            messageList.addView(label(if (remoteHiddenTurnCount > 0) "加载更早的 $hiddenTurnCount 轮对话" else "显示更早的 $hiddenTurnCount 轮对话", 11, ACCENT, true).apply {
                gravity = Gravity.CENTER
                setPadding(dp(12), dp(10), dp(12), dp(10))
                background = rounded(PANEL_INSET, dp(9), BORDER, dp(1))
                setOnClickListener {
                    if (remoteHiddenTurnCount > 0) {
                        text = "正在加载更早的对话…"
                        isEnabled = false
                        visibleHistoryTurnCount += DEFAULT_VISIBLE_HISTORY_TURNS
                        refreshActiveThread(false, fullHistory = true)
                    } else {
                        val previousHeight = messageList.height
                        val previousScrollY = messageScroll.scrollY
                        visibleHistoryTurnCount += DEFAULT_VISIBLE_HISTORY_TURNS
                        renderMessages(false)
                        messageScroll.post {
                            messageScroll.scrollTo(0, previousScrollY + (messageList.height - previousHeight).coerceAtLeast(0))
                        }
                    }
                }
            }, LinearLayout.LayoutParams(MATCH, WRAP).apply {
                leftMargin = dp(4)
                rightMargin = dp(4)
                bottomMargin = dp(8)
            })
        }

        val renderedFileChangeTurns = mutableSetOf<String>()
        val usedTranslatedRequestIds = mutableSetOf<String>()
        val directUserMessageIds = messages.asSequence().filter { it.first == "user" }
            .map { it.second.optString("id") }.filter { it.isNotBlank() }.toSet()
        val translatedByRequestId = HashMap<String, JSONObject>()
        val translatedByTurnAndText = HashMap<String, MutableList<JSONObject>>()
        if (translatedInputThreadId == activeThreadId) {
            for (index in 0 until translatedInputEntries.length()) {
                val entry = translatedInputEntries.optJSONObject(index) ?: continue
                entry.optString("requestId").takeIf { it.isNotBlank() }?.let { translatedByRequestId[it] = entry }
                translatedByTurnAndText.getOrPut("${entry.optString("turnId")}\u0000${entry.optString("sentText")}") {
                    mutableListOf()
                }.add(entry)
            }
        }
        fun appendTurnSummary(turnId: String) {
            if (!renderedFileChangeTurns.add(turnId)) return
            if (turnId == runningTurnId) return
            val entries = fileChangesForTurn(turnId, turnsById[turnId], thread)
            addFileChangeSummary(turnId, entries)
        }
        var messageIndex = 0
        while (messageIndex < messages.size) {
            val (role, item) = messages[messageIndex]
            if (role == "operation") {
                val turnId = item.optString("_turnId")
                val groupedOperations = mutableListOf<JSONObject>()
                while (messageIndex < messages.size) {
                    val (nextRole, nextItem) = messages[messageIndex]
                    if (nextRole != "operation" || nextItem.optString("_turnId") != turnId) break
                    groupedOperations += nextItem
                    messageIndex++
                }
                addOperationLog(turnId, groupedOperations)
                if (messageIndex == messages.size || messages[messageIndex].second.optString("_turnId") != turnId) appendTurnSummary(turnId)
                continue
            }
            val viewportWidth = messageScroll.width.takeIf { it > 0 }
                ?: root.width.takeIf { it > 0 }
                ?: resources.displayMetrics.widthPixels
            val availableWidth = (viewportWidth - messageScroll.paddingLeft - messageScroll.paddingRight - dp(4)).coerceAtLeast(dp(160))
            val maxBubbleWidth = (availableWidth * if (role == "user") .92f else .98f).toInt()
            val row = messageBubble.row(role == "user")
            val bubble = messageBubble.body(role == "user", USER_MESSAGE_SURFACE)
            if (role == "assistant") {
                val duration = item.optLong("_duration", 0L).takeIf { it > 0L }?.let {
                    "${tr("用时")} ${formatTurnDuration(it)}"
                }
                bubble.addView(messageBubble.assistantMeta(assistantNameView(currentMode), item.optString("_displayTime"), duration),
                    LinearLayout.LayoutParams((maxBubbleWidth - dp(6)).coerceAtLeast(dp(120)), WRAP))
            }
            val rawText = messageText(item, role)
            val explicitQuestions = if (role == "assistant") assistantMessageQuestions(item) else emptyList()
            val choiceGroups = if (explicitQuestions.isNotEmpty()) explicitQuestions
            else if (role == "assistant" && messageIndex == lastConversationMessageIndex &&
                !running && !isThreadRunning(thread ?: JSONObject()) &&
                item.optString("_turnId") == turns.optJSONObject(turns.length() - 1)?.optString("id")) {
                MessageChoices.parse(rawText)
            } else emptyList()
            val firstChoiceOffset = choiceGroups.firstOrNull()?.question?.let { rawText.indexOf(it) } ?: -1
            val hideChoiceText = explicitQuestions.isNotEmpty() || (firstChoiceOffset >= 0 && rawText.take(firstChoiceOffset)
                .replace(Regex("""[\s#>*_\d.)、-]"""), "").isEmpty())
            val originalUserText = if (role == "user") originalUserMessageText(item, rawText,
                usedTranslatedRequestIds, directUserMessageIds, translatedByRequestId, translatedByTurnAndText) else null
            val parsedUserText = if (role == "user") parseUserMessageText(rawText) else null
            val text = if (role == "user" && !showTranslatedMessages() && originalUserText != null)
                parseUserMessageText(originalUserText).visibleText else parsedUserText?.visibleText ?: rawText
            val documentAttachments = parsedUserText?.documentAttachments.orEmpty()
            val assistantTranslationEligible = role == "assistant" && showTranslatedMessages() &&
                !hideChoiceText && choiceGroups.isEmpty() && text.isNotBlank() && text.length <= 30_000 &&
                containsEnglish(text) && (!running || item.optString("_turnId") != turns.optJSONObject(turns.length() - 1)?.optString("id"))
            val hasImage = item.optJSONArray("content")?.let { parts ->
                (0 until parts.length()).any { index ->
                    normalizedType(parts.optJSONObject(index)?.optString("type").orEmpty()) in setOf("image", "localimage")
                }
            } == true
            if (role == "assistant" && item.optJSONArray("_activityTimeline") != null) {
                addAssistantTimeline(bubble, item, (maxBubbleWidth - dp(6)).coerceAtLeast(dp(120)),
                    hideChoiceText || assistantTranslationEligible)
                if (assistantTranslationEligible) addAssistantTranslation(bubble, text,
                    (maxBubbleWidth - dp(6)).coerceAtLeast(dp(120)))
            } else if (text.isNotBlank() || documentAttachments.isNotEmpty() || !hasImage) {
                if (role == "assistant") {
                    if (!hideChoiceText) {
                        val width = (maxBubbleWidth - dp(6)).coerceAtLeast(dp(120))
                        if (assistantTranslationEligible) addAssistantTranslation(bubble, text, width)
                        else addAssistantMarkdown(bubble, text, width)
                    }
                } else {
                    addTextDocumentAttachmentCards(bubble, documentAttachments, maxBubbleWidth)
                    val contentColor = USER_MESSAGE_FOREGROUND
                    val visibleContent = when {
                        text.isNotBlank() -> text
                        documentAttachments.isNotEmpty() || hasImage -> ""
                        else -> tr("（附件消息）")
                    }
                    val content = label(visibleContent, 14, contentColor, translateUi = false).apply {
                        setTextIsSelectable(true)
                        setLineSpacing(dp(3).toFloat(), 1.3f)
                        typeface = themedTypeface()
                        setHorizontallyScrolling(false)
                        breakStrategy = android.text.Layout.BREAK_STRATEGY_SIMPLE
                        hyphenationFrequency = android.text.Layout.HYPHENATION_FREQUENCY_NONE
                        maxWidth = (maxBubbleWidth - dp(22)).coerceAtLeast(dp(120))
                    }
                    if (visibleContent.isNotBlank()) {
                        Linkify.addLinks(content, Linkify.WEB_URLS)
                        content.setLinkTextColor(ACCENT)
                        enableChatLinkClicks(content)
                        val maxTextWidth = (maxBubbleWidth - bubble.paddingLeft - bubble.paddingRight).coerceAtLeast(dp(80))
                        val contentWidth = naturalTextBlockWidth(content, visibleContent, maxTextWidth)
                        bubble.addView(content, LinearLayout.LayoutParams(contentWidth, WRAP))
                    }
                }
            }
            addMessageImages(bubble, item, maxBubbleWidth)
            if (role == "user") {
                val messageColumn = LinearLayout(this).apply {
                    orientation = LinearLayout.VERTICAL
                    gravity = Gravity.END
                }
                messageColumn.addView(bubble, LinearLayout.LayoutParams(WRAP, WRAP))
                if (item.optBoolean("_pending", false)) {
                    messageColumn.addView(pendingStateLabel(item), LinearLayout.LayoutParams(WRAP, WRAP))
                }
                if (originalUserText != null) {
                    val alternateText = if (showTranslatedMessages()) originalUserText else parsedUserText?.visibleText ?: rawText
                    messageBubble.appendAlternate(messageColumn, alternateText,
                        if (showTranslatedMessages()) "查看中文原文" else "查看英文发送内容")
                }
                val actionThreadId = activeThreadId
                val actionConnection = connectionGeneration
                val actionsBinding = messageBubble.userActions(item.optString("_displayTime"),
                    onCopy = if (text.isNotBlank()) ({ copyChatText("聊天消息", text) }) else null,
                    onResend = if (!item.optBoolean("_pending", false) && actionThreadId != null) ({
                        if (actionConnection == connectionGeneration && actionThreadId == activeThreadId) {
                            resendUserMessage(item, rawText, originalUserText)
                        }
                    }) else null,
                    resendEnabled = !sendBusy && !queueEditPending && queueEditItem == null,
                )
                actionsBinding.resend?.let { resendActionButtons[it] = Unit }
                val actions = actionsBinding.view
                if (actions.childCount > 0) messageColumn.addView(actions,
                    LinearLayout.LayoutParams(WRAP, WRAP).apply { topMargin = dp(2) })
                row.addView(messageColumn, LinearLayout.LayoutParams(WRAP, WRAP))
            } else {
                val messageColumn = LinearLayout(this).apply {
                    orientation = LinearLayout.VERTICAL
                    gravity = Gravity.START
                }
                messageColumn.addView(bubble, LinearLayout.LayoutParams(WRAP, WRAP))
                if (!assistantTranslationEligible && item.optString("_liveReplyItemId").isBlank()) messageCopyAction(text)?.let { action ->
                    messageColumn.addView(action, LinearLayout.LayoutParams(WRAP, dp(30)).apply { topMargin = dp(2) })
                }
                if (choiceGroups.isNotEmpty()) {
                    val choiceKey = listOf(activeConnectionId, currentMode, activeThreadId.orEmpty(),
                        item.optString("_turnId"), item.optString("id"),
                        choiceGroups.map { it.question to it.options }.hashCode().toString()).joinToString(":")
                    val currentQuestion = messageIndex > lastUserMessageIndex &&
                        item.optString("_turnId") == turns.optJSONObject(turns.length() - 1)?.optString("id")
                    messageColumn.addView(assistantChoiceCard(choiceGroups, choiceKey,
                        (maxBubbleWidth - dp(6)).coerceAtLeast(dp(120)),
                        restoreChoiceGroup.takeIf { restoreChoiceKey == choiceKey },
                        item.optString("_turnId"), item.optString("id"),
                        currentQuestion, explicitQuestions.isNotEmpty()),
                        LinearLayout.LayoutParams(WRAP, WRAP).apply { topMargin = dp(8); gravity = Gravity.CENTER_HORIZONTAL })
                }
                val turnComplete = !running || item.optString("_turnId") != turns.optJSONObject(turns.length() - 1)?.optString("id")
                val metricsTurnId = item.optString("_turnId")
                if (lastAssistantByTurn[metricsTurnId] === item) harnessMetricsByTurn[metricsTurnId]?.let { metrics ->
                    messageColumn.addView(harnessRunDetailsView(metricsTurnId, metrics),
                        LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(3) })
                }
                if (turnComplete) {
                    val model = item.optString("_model").takeIf { it.isNotBlank() && it != "null" }
                    val effort = item.optString("_effort").takeIf { it.isNotBlank() && it != "null" }
                    if (model != null || effort != null) {
                        val details = listOfNotNull(
                            model?.let { "${tr("模型")} ${assistantModelDisplay(it)}" },
                            effort?.let { "${tr("思考")} ${assistantEffortDisplay(it)}" },
                        ).joinToString(" · ")
                        messageColumn.addView(label(details, 10, MUTED, translateUi = false).apply {
                            maxLines = 2
                            ellipsize = android.text.TextUtils.TruncateAt.END
                            setPadding(dp(3), dp(3), dp(3), 0)
                        }, LinearLayout.LayoutParams(WRAP, WRAP))
                    }
                }
                row.addView(messageColumn, LinearLayout.LayoutParams(MATCH, WRAP))
            }
            val turnId = item.optString("_turnId")
            row.tag = "$TAG_MESSAGE_TURN_PREFIX$turnId"
            if (item.optBoolean("_animate", false)) {
                row.alpha = 0f
                row.translationY = dp(6).toFloat()
                row.animate().alpha(1f).translationY(0f).setDuration(170).start()
                item.put("_animate", false)
            }
            messageList.addView(row, LinearLayout.LayoutParams(MATCH, WRAP))

            messageIndex++
            if (messageIndex == messages.size || messages[messageIndex].second.optString("_turnId") != turnId) appendTurnSummary(turnId)
        }
        turnsById.keys.forEach(::appendTurnSummary)
        renderBackgroundCodexRequests()
        codexApprovals.forThread(activeThreadId, currentMode).forEach { request ->
            if (request.method in setOf(CodexRequestForms.TOOL_QUESTIONS, CodexRequestForms.MCP)) renderCodexRequestForm(request)
            else renderApproval(request)
        }
        claudePermissions.forThread(activeThreadId).forEach(::renderClaudePermission)
        harnessQuestions.forThread(activeThreadId).forEach(::renderHarnessQuestion)
        activityShimmerAnimator?.cancel()
        activityShimmerAnimator = null
        val loadingActiveHistory = activeThreadId != null && historyLoadingThreadId == activeThreadId
        if (running && !loadingActiveHistory && !(messages.isEmpty() && !historyLoadError.isNullOrBlank())) {
            val activityColor = if (lightTheme) Color.rgb(80, 80, 80) else Color.rgb(180, 180, 180)
            val activityIconColor = if (lightTheme) Color.rgb(80, 80, 80) else Color.WHITE
            val activity = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(dp(12), dp(8), dp(12), dp(8))
                if (pixelTheme) background = pixelFrameBackground(R.drawable.pixel_frame_active, PANEL)
                tag = TAG_MESSAGE_DYNAMIC
            }
            activity.addView(LevelBarsView(this, activityIconColor).apply {
                contentDescription = "正在思考"
            }, LinearLayout.LayoutParams(dp(16), dp(16)).apply { rightMargin = dp(7) })
            val lastTurn = TurnTiming.activeTurn(turns, pendingLiveTurnIds[activeThreadId])
            val turnId = lastTurn.optString("id")
            activeActivityTimerKey = observeTurnTimer(activeThreadId.orEmpty(), turnId, lastTurn)
            val lastItems = lastTurn.optJSONArray("items") ?: JSONArray()
            val activityText = activityLineText(turnId, lastItems)
            activeActivityText = label(activityText, 12, activityColor).apply {
                maxLines = 1
                ellipsize = android.text.TextUtils.TruncateAt.END
            }
            activity.addView(activeActivityText, LinearLayout.LayoutParams(0, WRAP, 1f))
            activeActivityTimer = label("${tr("已用")} ${formatTurnDuration(0L)}", 10, activityColor, translateUi = false).apply {
                setPadding(dp(8), 0, 0, 0)
                contentDescription = "本轮思考时间"
            }
            activity.addView(activeActivityTimer, LinearLayout.LayoutParams(WRAP, WRAP))
            messageList.addView(activity, LinearLayout.LayoutParams(MATCH, WRAP))
            activeActivityText?.let(::startActivityShimmer)
            handler.removeCallbacks(activityTick)
            handler.post(activityTick)
        } else {
            handler.removeCallbacks(activityTick)
            activeActivityText = null
            activeActivityTimer = null
            activeActivityTimerKey = null
        }
        val renderedScroll = messageScroll
        val renderedList = messageList
        val renderedThreadId = activeThreadId
        val renderedConnection = connectionGeneration
        val renderedSelection = historySelectionGeneration
        val renderedTouchGeneration = messageScrollTouchGeneration
        val renderedScrollGeneration = ++messageRenderScrollGeneration
        val restoreInitialBottom = renderedThreadId != null && pendingInitialBottomThreadId == renderedThreadId && followMessageBottom
        if (restoreInitialBottom) restoreMessageBottomAfterLayout(renderedThreadId)
        renderedScroll.post {
            if (renderedConnection != connectionGeneration || renderedSelection != historySelectionGeneration ||
                renderedThreadId != activeThreadId || renderedScroll !== messageScroll || renderedList !== messageList ||
                renderedTouchGeneration != messageScrollTouchGeneration ||
                renderedScrollGeneration != messageRenderScrollGeneration) return@post
            val shouldFollowBottom = scrollToEnd || wasNearEnd || restoreInitialBottom
            if (shouldFollowBottom && followMessageBottom) renderedScroll.scrollTo(0, renderedList.height)
            else if (!shouldFollowBottom) renderedScroll.scrollTo(0, previousScrollY)
            updateScrollToBottomButton()
            if (showTranslatedMessages()) requestVisibleAssistantTranslations()
        }
        updateComposerRunningGlow(running)
        updateComposerFileChanges()
        val renderDurationMs = SystemClock.uptimeMillis() - renderStartedAt
        if (renderDurationMs > 48L) {
            android.util.Log.w("DevWispRender", "chat render took ${renderDurationMs}ms; incremental=${effectiveIncrementalTurnId != null}; rows=${messageList.childCount}")
        }
    }

    private fun startActivityShimmer(view: TextView) {
        activityShimmerAnimator?.cancel()
        activityShimmerAnimator = null
        if (!foreground) return
        view.post {
            if (!foreground || activeActivityText !== view || !view.isAttachedToWindow) return@post
            activityShimmerAnimator?.cancel()
            val base = if (lightTheme) Color.rgb(105, 105, 105) else Color.rgb(155, 155, 155)
            val highlight = if (lightTheme) Color.BLACK else Color.WHITE
            val sweepWidth = minOf(view.width.toFloat(), view.paint.measureText(view.text.toString()))
                .coerceAtLeast(dp(48).toFloat())
            val gradient = LinearGradient(
                0f, 0f, sweepWidth, 0f,
                intArrayOf(base, base, highlight, base, base),
                floatArrayOf(0f, .35f, .5f, .65f, 1f),
                Shader.TileMode.CLAMP,
            )
            val matrix = Matrix()
            view.paint.shader = gradient
            activityShimmerAnimator = ValueAnimator.ofFloat(-1f, 1f).apply {
                duration = 2600L
                repeatCount = ValueAnimator.INFINITE
                interpolator = android.view.animation.LinearInterpolator()
                addUpdateListener { animator ->
                    matrix.setTranslate((animator.animatedValue as Float) * sweepWidth, 0f)
                    gradient.setLocalMatrix(matrix)
                    view.invalidate()
                }
                start()
            }
        }
    }

    private fun updateScrollToBottomButton() {
        if (!::scrollToBottomButton.isInitialized || !::messageScroll.isInitialized || !::messageList.isInitialized) return
        val distanceToBottom = messageList.height - messageScroll.scrollY - messageScroll.height
        scrollToBottomButton.visibility = if (distanceToBottom > dp(96)) View.VISIBLE else View.GONE
    }

    private fun addPendingUserMessage(scope: String, payload: JSONObject, files: List<JSONObject>,
                                      state: String = "发送中…", accepted: Boolean = false,
                                      displayImmediately: Boolean = true, captureKnownIds: Boolean = true) {
        val knownIds = JSONArray()
        activeThread?.takeIf { captureKnownIds && draftStorageKey() == scope }?.optJSONArray("turns")?.let { turns ->
            for (turnIndex in 0 until turns.length()) {
                val items = turns.optJSONObject(turnIndex)?.optJSONArray("items") ?: continue
                for (itemIndex in 0 until items.length()) {
                    val item = items.optJSONObject(itemIndex) ?: continue
                    if (normalizedType(item.optString("type")) == "usermessage") {
                        item.optString("id").takeIf { it.isNotBlank() }?.let(knownIds::put)
                    }
                }
            }
        }
        val content = JSONArray()
        payload.optString("requestText").ifBlank { payload.optString("text") }
            .takeIf { it.isNotBlank() }?.let { content.put(JSONObject().put("type", "text").put("text", it)) }
        files.filter { it.optString("kind") == "image" }.forEach { file ->
            content.put(JSONObject().put("type", "localImage")
                .put("data", file.optString("thumbnail").ifBlank { file.optString("data") })
                .put("name", file.optString("name")))
        }
        val item = JSONObject().put("id", payload.optString("id"))
            .put("content", content).put("_turnId", "pending-${payload.optString("id")}")
            .putOpt("originalText", payload.optString("originalText").takeIf { it.isNotBlank() })
            .put("_displayTime", formatMessageTime(payload.optString("createdAt")))
            .put("_matchText", payload.optString("requestText").trim())
            .put("_imageCount", files.count { it.optString("kind") == "image" })
            .put("_knownUserIds", knownIds).put("_pending", true)
            .put("_pendingState", state).put("_accepted", accepted).put("_animate", displayImmediately)
        pendingUserMessages.getOrPut(scope) { mutableListOf() }.add(item)
        if (displayImmediately && draftStorageKey() == scope) appendPendingBubble(item)
    }

    private fun appendPendingBubble(item: JSONObject) {
        if (!::messageList.isInitialized) return
        updateWelcomeTitle(false)
        val viewportWidth = messageScroll.width.takeIf { it > 0 }
            ?: root.width.takeIf { it > 0 } ?: resources.displayMetrics.widthPixels
        val maxBubbleWidth = ((viewportWidth - messageScroll.paddingLeft - messageScroll.paddingRight - dp(4)) * .92f).toInt()
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.END
            setPadding(dp(2), dp(5), dp(2), dp(5))
            tag = "$TAG_MESSAGE_TURN_PREFIX${item.optString("_turnId")}"
            alpha = 0f
            translationY = dp(6).toFloat()
        }
        val column = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; gravity = Gravity.END }
        val bubble = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(11), dp(7), dp(11), dp(7))
            background = rounded(USER_MESSAGE_SURFACE, dp(if (retroTheme) 5 else 12))
        }
        val rawText = messageText(item, "user")
        val parsedText = parseUserMessageText(rawText)
        val text = if (!showTranslatedMessages()) item.optString("originalText").takeIf { it.isNotBlank() }
            ?: parsedText.visibleText else parsedText.visibleText
        addTextDocumentAttachmentCards(bubble, parsedText.documentAttachments, maxBubbleWidth)
        if (text.isNotBlank()) {
            val content = label(text, 14, USER_MESSAGE_FOREGROUND, translateUi = false).apply {
                setTextIsSelectable(true)
                maxWidth = (maxBubbleWidth - dp(22)).coerceAtLeast(dp(120))
                setLineSpacing(dp(2).toFloat(), 1.08f)
            }
            bubble.addView(content, LinearLayout.LayoutParams(
                naturalTextBlockWidth(content, text, (maxBubbleWidth - dp(22)).coerceAtLeast(dp(80))), WRAP))
        }
        addMessageImages(bubble, item, maxBubbleWidth)
        column.addView(bubble, LinearLayout.LayoutParams(WRAP, WRAP))
        column.addView(pendingStateLabel(item), LinearLayout.LayoutParams(WRAP, WRAP))
        row.addView(column, LinearLayout.LayoutParams(WRAP, WRAP))
        messageList.addView(row, LinearLayout.LayoutParams(MATCH, WRAP))
        row.animate().alpha(1f).translationY(0f).setDuration(170).start()
        item.put("_animate", false)
        followMessageBottom = true
        messageScroll.post { messageScroll.smoothScrollTo(0, messageList.height) }
    }

    private fun appendPendingUserMessages(messages: MutableList<Pair<String, JSONObject>>) {
        val scope = draftStorageKey()
        val pending = pendingUserMessages[scope] ?: return
        val claimed = mutableSetOf<String>()
        val realUsers = messages.filter { it.first == "user" }.map { it.second }
        val remaining = pending.filterNot { local ->
            if (!local.optBoolean("_accepted", false)) return@filterNot false
            val known = local.optJSONArray("_knownUserIds")
            realUsers.any { real ->
                val id = real.optString("id")
                if (id.isBlank() || id in claimed || (0 until (known?.length() ?: 0)).any { known?.optString(it) == id }) return@any false
                val realText = messageText(real, "user").trim()
                val matchText = local.optString("_matchText")
                val realImages = real.optJSONArray("content")?.let { parts ->
                    (0 until parts.length()).count { index ->
                        normalizedType(parts.optJSONObject(index)?.optString("type").orEmpty()) in setOf("image", "localimage")
                    }
                } ?: 0
                val sameMessage = id == local.optString("id") ||
                    (matchText.isNotBlank() && realText == matchText) ||
                    (matchText.isBlank() && local.optInt("_imageCount") > 0 && realImages >= local.optInt("_imageCount"))
                if (sameMessage) claimed += id
                sameMessage
            }
        }
        if (remaining.isEmpty()) pendingUserMessages.remove(scope) else pendingUserMessages[scope] = remaining.toMutableList()
        pending.filterNot { it in remaining }.forEach { item ->
            val requestId = item.optString("id")
            unconfirmedSubmissions.remove(requestId)
            io.execute { removeSavedUnconfirmedSubmission(requestId) }
        }
        remaining.forEach { messages += "user" to it }
    }

    private fun rememberRemoteUserMessage(threadId: String, turnId: String?, item: JSONObject): Boolean {
        if (threadId != activeThreadId || normalizedType(item.optString("type")) != "usermessage") return false
        val itemId = item.optString("id").takeIf { it.isNotBlank() && it != "null" } ?: return false
        val text = messageText(item, "user").trim()
        val imageCount = item.optJSONArray("content")?.let { content ->
            (0 until content.length()).count { index ->
                normalizedType(content.optJSONObject(index)?.optString("type").orEmpty()) in setOf("image", "localimage")
            }
        } ?: 0
        if (text.isBlank() && imageCount == 0) return false

        val existingTurns = activeThread?.optJSONArray("turns")
        if (existingTurns != null && (0 until existingTurns.length()).any { turnIndex ->
                val items = existingTurns.optJSONObject(turnIndex)?.optJSONArray("items") ?: return@any false
                (0 until items.length()).any { items.optJSONObject(it)?.optString("id") == itemId }
            }) {
            remoteUserMessageOverlays[threadId]?.remove(itemId)
            return false
        }

        val pending = pendingUserMessages[draftStorageKey()].orEmpty()
        val alreadyShownLocally = pending.any { local ->
            val expectedText = local.optString("_matchText").trim()
            (expectedText.isNotBlank() && expectedText == text) ||
                (expectedText.isBlank() && local.optInt("_imageCount") > 0 && imageCount >= local.optInt("_imageCount"))
        }
        if (alreadyShownLocally) return false

        val resolvedTurnId = turnId?.takeIf { it.isNotBlank() && it != "null" }
            ?: liveActivityTurnId?.takeIf { it.isNotBlank() }
        val overlay = shallowCopyObject(item).put("_displayTime", messageTime(item, JSONObject(), false).ifBlank { currentMessageTime() })
        resolvedTurnId?.let { overlay.put("_turnId", it) }
        val overlays = remoteUserMessageOverlays.getOrPut(threadId) { linkedMapOf() }
        overlays[itemId] = overlay
        while (overlays.size > 16) overlays.remove(overlays.keys.first())
        return true
    }

    private fun appendRemoteUserMessageOverlays(messages: MutableList<Pair<String, JSONObject>>) {
        val threadId = activeThreadId ?: return
        val overlays = remoteUserMessageOverlays[threadId] ?: return
        val iterator = overlays.entries.iterator()
        while (iterator.hasNext()) {
            val (itemId, item) = iterator.next()
            val turns = activeThread?.optJSONArray("turns") ?: JSONArray()
            val confirmed = (0 until turns.length()).any { index ->
                val items = turns.optJSONObject(index)?.optJSONArray("items") ?: return@any false
                (0 until items.length()).any { items.optJSONObject(it)?.optString("id") == itemId }
            }
            if (itemId.startsWith("user-question-") && !confirmed) continue // Already inserted before assistant messages are grouped.
            if (confirmed || messages.any { (role, message) -> role == "user" && message.optString("id") == itemId }) {
                iterator.remove()
                continue
            }
            val turnId = item.optString("_turnId")
            val sameTurnIndex = if (turnId.isBlank()) -1 else messages.indexOfFirst { (role, message) ->
                role == "assistant" && message.optString("_turnId") == turnId
            }
            val renderedItem = shallowCopyObject(item)
            if (sameTurnIndex >= 0) messages.add(sameTurnIndex, "user" to renderedItem)
            else messages += "user" to renderedItem
        }
        if (overlays.isEmpty()) remoteUserMessageOverlays.remove(threadId)
    }

    private fun removePendingUserMessage(scope: String, requestId: String) {
        unconfirmedSubmissions.remove(requestId)
        io.execute { removeSavedUnconfirmedSubmission(requestId) }
        pendingUserMessages[scope]?.removeAll { it.optString("id") == requestId }
        if (pendingUserMessages[scope]?.isEmpty() == true) pendingUserMessages.remove(scope)
        if (draftStorageKey() == scope && ::messageList.isInitialized) {
            val tag = TAG_MESSAGE_TURN_PREFIX + "pending-" + requestId
            for (index in messageList.childCount - 1 downTo 0) {
                if (messageList.getChildAt(index).tag == tag) messageList.removeViewAt(index)
            }
            messageScroll.post { updateScrollToBottomButton() }
        }
    }

    private fun markPendingUserMessageAccepted(scope: String, requestId: String) {
        unconfirmedSubmissions.remove(requestId)
        io.execute { removeSavedUnconfirmedSubmission(requestId) }
        updatePendingUserMessageState(scope, requestId, "同步中…", accepted = true)
    }

    private fun pendingStateLabel(item: JSONObject): TextView = label(item.optString("_pendingState", "发送中…"), 10, MUTED).apply {
        gravity = Gravity.END
        setPadding(0, dp(3), dp(2), 0)
        val requestId = item.optString("id")
        isEnabled = unconfirmedSubmissions.containsKey(requestId)
        if (isEnabled) {
            minimumHeight = dp(32)
            setPadding(dp(8), dp(5), dp(8), dp(5))
        }
        setOnClickListener { retryUnconfirmedSubmission(requestId) }
    }

    private fun updatePendingUserMessageState(scope: String, requestId: String, state: String, accepted: Boolean) {
        pendingUserMessages[scope]?.firstOrNull { it.optString("id") == requestId }?.apply {
            put("_accepted", accepted)
            put("_pendingState", state)
        }
        if (draftStorageKey() != scope || !::messageList.isInitialized) return
        val tag = TAG_MESSAGE_TURN_PREFIX + "pending-" + requestId
        for (index in messageList.childCount - 1 downTo 0) {
            val row = messageList.getChildAt(index)
            if (row.tag != tag) continue
            val column = (row as? ViewGroup)?.getChildAt(0) as? ViewGroup
            val status = column?.getChildAt(1) as? TextView
            status?.text = state
            status?.isEnabled = unconfirmedSubmissions.containsKey(requestId)
            if (status?.isEnabled == true) {
                status.minimumHeight = dp(32)
                status.setPadding(dp(8), dp(5), dp(8), dp(5))
            }
        }
    }

    private fun retryUnconfirmedSubmission(requestId: String) {
        val pending = unconfirmedSubmissions[requestId] ?: return
        if (sendBusy) return
        if (draftStorageKey() != pending.scope || endpoint != pending.endpoint) {
            showStatus("请切回原聊天后重试发送")
            return
        }
        updatePendingUserMessageState(pending.scope, requestId, "正在重新确认…", accepted = true)
        submitPayload(pending.threadId, pending.payload, pending.files, pending.scope,
            connectionGeneration, endpoint, token, restoreDraftOnFailure = pending.restoreDraftOnFailure)
    }

    private fun unconfirmedSubmissionFile(requestId: String): File {
        val digest = MessageDigest.getInstance("SHA-256")
            .digest(requestId.toByteArray(StandardCharsets.UTF_8))
            .joinToString("") { (it.toInt() and 0xff).toString(16).padStart(2, '0') }
        return File(File(filesDir, "unconfirmed_submissions"), "$digest.json")
    }

    private fun saveUnconfirmedSubmission(submission: UnconfirmedSubmission): Boolean = try {
        val requestId = submission.payload.optString("id")
        val file = unconfirmedSubmissionFile(requestId)
        if (!file.parentFile.exists() && !file.parentFile.mkdirs()) throw IOException("无法创建待确认消息目录")
        val wrapper = JSONObject()
            .put("threadId", submission.threadId)
            .put("scope", submission.scope)
            .put("endpoint", submission.endpoint)
            .put("restoreDraftOnFailure", submission.restoreDraftOnFailure)
            .put("payload", submission.payload)
            .put("files", JSONArray(submission.files))
        val temporary = File(file.parentFile, file.name + ".tmp")
        FileOutputStream(temporary).use { output ->
            output.write(wrapper.toString().toByteArray(StandardCharsets.UTF_8))
        }
        if (!temporary.renameTo(file)) {
            file.delete()
            if (!temporary.renameTo(file)) throw IOException("无法保存待确认消息")
        }
        true
    } catch (_: Exception) {
        false
    }

    private fun removeSavedUnconfirmedSubmission(requestId: String) {
        runCatching { unconfirmedSubmissionFile(requestId).delete() }
    }

    private fun recoverUnconfirmedSubmissions() {
        io.execute {
            val directory = File(filesDir, "unconfirmed_submissions")
            val recovered = directory.listFiles()?.filter { it.isFile && it.name.endsWith(".json") }
                ?.mapNotNull { file ->
                    runCatching {
                        val wrapper = JSONObject(file.readText(Charsets.UTF_8))
                        val payload = wrapper.getJSONObject("payload")
                        val files = wrapper.optJSONArray("files") ?: JSONArray()
                        val requestId = payload.getString("id")
                        val submission = UnconfirmedSubmission(
                            wrapper.getString("threadId"), payload,
                            (0 until files.length()).mapNotNull(files::optJSONObject),
                            wrapper.getString("scope"), wrapper.getString("endpoint"),
                            wrapper.optBoolean("restoreDraftOnFailure", true),
                        )
                        requestId to submission
                    }.getOrNull()
                }.orEmpty()
            if (recovered.isEmpty()) return@execute
            handler.post {
                var rerender = false
                recovered.forEach { (requestId, submission) ->
                    if (requestId in unconfirmedSubmissions ||
                        pendingUserMessages[submission.scope]?.any { it.optString("id") == requestId } == true) return@forEach
                    unconfirmedSubmissions[requestId] = submission
                    addPendingUserMessage(submission.scope, submission.payload, submission.files,
                        state = "上次发送未确认 · 点此重试", accepted = true,
                        displayImmediately = false, captureKnownIds = false)
                    if (draftStorageKey() == submission.scope) rerender = true
                }
                if (rerender) renderMessages(false)
            }
        }
    }

    private fun runningActivityText(operation: JSONObject?): String {
        if (operation == null) return "正在思考"
        val type = normalizedType(operation.optString("type"))
        val operationName = operationLabel(operation)
        val statusLabel = when (operationName) {
            "思考" -> "正在思考"
            "整理计划" -> "正在整理执行计划"
            "生成回复" -> "正在生成回复"
            "查看文件" -> "正在读取"
            "搜索文件" -> "正在搜索文件"
            "执行命令" -> "正在运行"
            "在远端终端执行" -> "正在运行"
            "读取远端终端" -> "正在读取"
            "中断远端命令" -> "正在运行"
            "修改文件" -> "正在修改文件"
            "搜索资料" -> "正在搜索文件"
            "查看图片" -> "正在查看图片"
            "生成图片" -> "正在生成图片"
            "读取技能" -> when (type) {
                "mcptoolcall" -> "正在调用 MCP 工具"
                "collabagenttoolcall" -> "正在协调子任务"
                else -> "正在调用工具"
            }
            "运行子任务" -> if (type == "collabagenttoolcall") "正在协调子任务" else "正在运行子任务"
            "调用 MCP 工具" -> "正在调用 MCP 工具"
            "调用工具" -> "正在调用工具"
            else -> "正在处理"
        }
        val detail = when {
            type == "filechange" -> operation.optJSONArray("changes")?.length()
                ?.takeIf { it > 0 }?.let { "$it 个文件" }
            type == "commandexecution" && operationName == "查看文件" -> operationDisplayPath(operation)
            type == "mcptoolcall" -> listOf(operation.optString("server"), operation.optString("tool"))
                .filter(String::isNotBlank).joinToString(" · ").takeIf(String::isNotBlank)
            type == "dynamictoolcall" -> listOf(operation.optString("tool"), operation.optString("name"))
                .firstOrNull(String::isNotBlank)
            else -> operationDisplayPath(operation) ?: operationDetail(operation).takeIf(String::isNotBlank)
        }
        return detail?.let { "$statusLabel $it" } ?: statusLabel
    }

    private fun latestRunningActivityItem(items: JSONArray?, excludedItemId: String?, operationOnly: Boolean?): JSONObject? {
        if (items == null) return null
        for (index in items.length() - 1 downTo 0) {
            val item = items.optJSONObject(index) ?: continue
            if (normalizedType(item.optString("type")) == "usermessage") continue
            if (!excludedItemId.isNullOrBlank() && item.optString("id") == excludedItemId) continue
            if (operationOnly != null && isOperationActivityItem(item) != operationOnly) continue
            if (normalizedOperationStatus(item) == "running") return item
        }
        return null
    }

    private fun isOperationActivityItem(item: JSONObject): Boolean = normalizedType(item.optString("type")) in setOf(
        "commandexecution", "filechange", "mcptoolcall", "dynamictoolcall", "collabagenttoolcall",
        "websearch", "imageview", "imagegeneration", "subagentactivity",
    )

    private fun activityLabelForItem(item: JSONObject?): String {
        if (item == null) return "正在思考"
        if (isRemoteTerminalOperation(item)) return when (operationLabel(item)) {
            "读取远端终端" -> "正在读取远端终端"
            "中断远端命令" -> "正在中断远端命令"
            else -> "正在远端终端执行"
        }
        return when (normalizedType(item.optString("type"))) {
            "reasoning" -> "正在思考"
            "plan" -> "正在整理执行计划"
            "agentmessage" -> "正在生成回复"
            "commandexecution" -> "正在执行命令"
            "filechange" -> "正在修改文件"
            "mcptoolcall" -> "正在调用 MCP 工具"
            "dynamictoolcall" -> "正在调用工具"
            "websearch" -> "正在搜索资料"
            "imageview" -> "正在查看图片"
            "imagegeneration" -> "正在生成图片"
            "collabagenttoolcall" -> "正在协调子任务"
            "subagentactivity" -> "正在运行子任务"
            else -> "正在处理"
        }
    }

    private fun activityLineText(turnId: String, items: JSONArray?): String {
        val liveMatchesTurn = liveActivityTurnId == turnId
        val completedLiveItemId = liveActivityItem
            ?.takeIf { liveMatchesTurn && liveActivityItemCompleted }
            ?.optString("id")
            ?.takeIf(String::isNotBlank)
        val liveItem = liveActivityItem?.takeIf { liveMatchesTurn && !liveActivityItemCompleted }
        val activeOperation = liveItem?.takeIf(::isOperationActivityItem)
            ?: latestRunningActivityItem(items, completedLiveItemId, operationOnly = true)
        if (activeOperation != null) return runningActivityText(activeOperation)
        if (liveMatchesTurn && !liveActivityLabel.isNullOrBlank()) return liveActivityLabel.orEmpty()
        if (liveItem != null) return activityLabelForItem(liveItem)
        return activityLabelForItem(latestRunningActivityItem(items, null, operationOnly = false))
    }

    private fun updateActiveActivityText() {
        val turns = activeThread?.optJSONArray("turns")
        val turn = turns?.let { allTurns ->
            if (!liveActivityTurnId.isNullOrBlank()) {
                (0 until allTurns.length()).mapNotNull { allTurns.optJSONObject(it) }
                    .lastOrNull { it.optString("id") == liveActivityTurnId }
            } else allTurns.optJSONObject(allTurns.length() - 1)
        }
        val turnId = turn?.optString("id").orEmpty().ifBlank { liveActivityTurnId.orEmpty() }
        activeActivityText?.let { textView ->
            textView.text = tr(activityLineText(turnId, turn?.optJSONArray("items")))
            startActivityShimmer(textView)
        }
    }

    private var assistantMarkdownAppearance = ""
    private var assistantMarkdownCache: Markwon? = null
    private val localInstallerLink = Regex("""\[([^\]]+)]\(<?(/[^)>\n]+\.(?:apk|exe|msi|dmg))>?\)""", RegexOption.IGNORE_CASE)


    private fun messageContent(): MessageContent {
        val scope = chatFileScope()
        return MessageContent(nativeChatUi, assistantMarkdown, { enableChatLinkClicks(it, scope) }, ::copyActionButton)
    }

    private fun addAssistantMarkdown(container: LinearLayout, text: String, maximumWidth: Int) =
        messageContent().addAssistantMarkdown(container, text, maximumWidth, currentMode == "claude-code")


    private fun addAssistantTranslation(container: LinearLayout, english: String, width: Int) {
        val original = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
        }
        addAssistantMarkdown(original, english, width)
        container.addView(original, LinearLayout.LayoutParams(MATCH, WRAP))
        val holder = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(9), dp(7), dp(9), dp(7))
            background = rounded(PANEL_INSET, dp(9), BORDER, dp(1))
        }
        container.addView(holder, LinearLayout.LayoutParams(width, WRAP).apply { topMargin = dp(6) })
        val spec = translationSpec(english, "en", "zh")
        val key = translationKey(spec)
        assistantTranslationSpecs[key] = spec
        val target = AssistantTranslationTarget(holder, original, english, width)
        assistantTranslationTargets.getOrPut(key) { mutableListOf() }.add(target)
        renderAssistantTranslationTarget(key, target)
    }

    private fun renderAssistantTranslationTarget(key: String, target: AssistantTranslationTarget) {
        AssistantTranslation(nativeChatUi).render(target.holder, target.original, target.width,
            assistantTranslationCache[key], assistantTranslationErrors[key], target.expanded,
            ::addAssistantMarkdown, ::messageCopyAction,
            onToggleOriginal = {
                target.expanded = !target.expanded
                renderAssistantTranslationTarget(key, target)
            },
            onRetry = {
                assistantTranslationErrors.remove(key)
                renderAssistantTranslationTarget(key, target)
                requestVisibleAssistantTranslations()
            })
    }


    private fun requestVisibleAssistantTranslations() {
        if (!showTranslatedMessages() || settingsOverlay != null || !::messageScroll.isInitialized) return
        for ((key, targets) in assistantTranslationTargets) {
            targets.removeAll { !it.holder.isAttachedToWindow }
            if (targets.isEmpty() || key in assistantTranslationCache || key in assistantTranslationErrors ||
                key in assistantTranslationPending) continue
            if (assistantTranslationPending.size >= 2) break
            val visible = targets.any { it.holder.getGlobalVisibleRect(Rect()) }
            if (!visible) continue
            val spec = assistantTranslationSpecs[key] ?: continue
            val connection = connectionGeneration
            assistantTranslationPending += key
            translationIo.execute {
                val result = runCatching { translateText(spec) }
                handler.post {
                    assistantTranslationPending.remove(key)
                    if (isFinishing || isDestroyed || connection != connectionGeneration) return@post
                    result.onSuccess { assistantTranslationCache[key] = it }
                        .onFailure { assistantTranslationErrors[key] = it.message ?: "翻译失败。" }
                    assistantTranslationTargets[key]?.filter { it.holder.isAttachedToWindow }
                        ?.forEach { renderAssistantTranslationTarget(key, it) }
                    requestVisibleAssistantTranslations()
                }
            }
        }
    }

    private fun selectableMarkdownText(maximumWidth: Int) = messageContent().selectableMarkdownText(maximumWidth)










    private fun messageCopyAction(text: String): View? =
        text.takeIf { it.isNotBlank() }?.let { copyActionButton("复制消息", "聊天消息", it) }

    private fun resendUserMessage(item: JSONObject, rawText: String, originalText: String?) {
        if (sendBusy || queueEditPending || queueEditItem != null) return
        val threadId = activeThreadId ?: return
        val connection = connectionGeneration
        val requestEndpoint = endpoint
        val requestToken = token
        val scope = draftStorageKey()
        val cwd = activeThread?.optString("cwd")?.takeIf { it.isNotBlank() && it != "null" }
        setSendBusy(true)
        io.execute {
            try {
                val content = MessageResend.restore(rawText, item) { path ->
                    val query = buildString {
                        append("?path=${Uri.encode(workspaceImageRequestPath(cwd, path))}")
                        if (cwd != null) append("&cwd=${Uri.encode(cwd)}")
                    }
                    RemoteApi(requestEndpoint, requestToken).get("/api/v1/codex/workspace/image$query")
                }
                handler.post {
                    if (connection != connectionGeneration || isFinishing || isDestroyed) return@post
                    if (draftStorageKey() != scope) {
                        setSendBusy(false)
                        showStatus("聊天已切换，未重新发送消息")
                        return@post
                    }
                    if (content.text.isBlank() && content.files.isEmpty()) {
                        setSendBusy(false)
                        return@post
                    }
                    if (!validateAntigravityDraft(content.files)) { setSendBusy(false); return@post }
                    val payload = queuedPayload(content.text, UUID.randomUUID().toString(), content.files)
                    originalText?.takeIf { it.isNotBlank() && it != "null" }?.let { payload.put("originalText", it) }
                    if (!shouldQueueMessage(threadId)) addPendingUserMessage(scope, payload, content.files)
                    submitPayload(threadId, payload, content.files, scope, connection, requestEndpoint, requestToken,
                        restoreDraftOnFailure = false)
                }
            } catch (error: Exception) {
                handler.post {
                    if (connection != connectionGeneration || isFinishing || isDestroyed) return@post
                    setSendBusy(false)
                    showStatus(error.message ?: "重新发送失败，原消息和草稿已保留")
                }
            }
        }
    }

    private fun copyActionButton(actionLabel: String, clipboardLabel: String, text: String): View =
        LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
            setPadding(dp(5), 0, dp(7), 0)
            minimumWidth = dp(40)
            minimumHeight = dp(30)
            background = lollipopRipple()
            isClickable = true
            isFocusable = true
            contentDescription = tr(actionLabel)
            tooltipText = tr(actionLabel)
            setOnClickListener { copyChatText(clipboardLabel, text) }

            addView(ImageView(this@MainActivity).apply {
                setPixelAwareImageResource(iconResource("copy"))
                imageTintList = if (retroTheme) null else ColorStateList.valueOf(iconTint("copy"))
                scaleType = ImageView.ScaleType.FIT_CENTER
            }, LinearLayout.LayoutParams(dp(15), dp(15)))
            addView(label(actionLabel, 10, MUTED), LinearLayout.LayoutParams(WRAP, WRAP).apply { leftMargin = dp(4) })
        }

    private fun copyChatText(clipboardLabel: String, text: String) {
        if (text.isBlank()) return
        val clipboard = getSystemService(ClipboardManager::class.java) ?: return
        clipboard.setPrimaryClip(ClipData.newPlainText(tr(clipboardLabel), text))
        showToast("已复制")
    }

    private fun displayLocalInstallerPaths(text: String): String = localInstallerLink.replace(text) { match ->
        "${match.groupValues[1]}：${match.groupValues[2]}"
    }

    private fun enableChatLinkClicks(textView: TextView, fileScope: ChatFileScope? = null) {
        // Bind both touch and accessibility activation to the source computer/conversation.
        val links = textView.text as? Spannable
        if (links != null) {
            links.getSpans(0, links.length, URLSpan::class.java).forEach { original ->
                val path = fileScope?.let { MessageFileReferences.localPath(original.url, explicit = true) }
                val target = path?.let { MessageFileReferences.target(it, fileScope?.cwd) }
                val webUrl = BrowserNavigation.webUrl(normalizeWebUrl(original.url).orEmpty())
                if (path == null && webUrl == null) return@forEach
                val replacement = object : URLSpan(original.url) {
                    override fun onClick(widget: View) {
                        if (path != null && fileScope != null) {
                            if (target != null) showChatFileActions(ChatFileDownload(fileScope, target))
                            else showStatus("无法确定文件位置，请使用完整路径")
                        } else if (webUrl != null) showChatLinkOptions(webUrl)
                    }
                    override fun updateDrawState(paint: android.text.TextPaint) {
                        original.updateDrawState(paint)
                        paint.color = ACCENT
                    }
                }
                val start = links.getSpanStart(original)
                val end = links.getSpanEnd(original)
                val flags = links.getSpanFlags(original)
                links.removeSpan(original)
                links.setSpan(replacement, start, end, flags)
            }
        }
        textView.linksClickable = true
        textView.movementMethod = object : LinkMovementMethod() {
            private var pressedUrl: URLSpan? = null
            private var touchStartX = 0f
            private var touchStartY = 0f

            override fun onTouchEvent(widget: TextView, buffer: Spannable, event: MotionEvent): Boolean {
                when (event.actionMasked) {
                    MotionEvent.ACTION_DOWN -> {
                        touchStartX = event.x
                        touchStartY = event.y
                        pressedUrl = urlSpanAt(widget, buffer, event)
                    }
                    MotionEvent.ACTION_UP -> {
                        val candidate = urlSpanAt(widget, buffer, event)
                        val stayedOnLink = pressedUrl != null && candidate?.url == pressedUrl?.url
                        val touchSlop = ViewConfiguration.get(widget.context).scaledTouchSlop
                        val stayedInPlace = kotlin.math.abs(event.x - touchStartX) <= touchSlop &&
                            kotlin.math.abs(event.y - touchStartY) <= touchSlop
                        if (stayedOnLink && stayedInPlace) {
                            if (fileScope != null && MessageFileReferences.localPath(candidate?.url.orEmpty(), explicit = true) != null) {
                                pressedUrl = null
                                Selection.removeSelection(buffer)
                                candidate?.onClick(widget)
                                return true
                            }
                            val webUrl = BrowserNavigation.webUrl(normalizeWebUrl(candidate?.url.orEmpty()).orEmpty())
                            if (webUrl != null) {
                                pressedUrl = null
                                Selection.removeSelection(buffer)
                                showChatLinkOptions(webUrl)
                                return true
                            }
                        }
                    }
                }
                val handled = try {
                    super.onTouchEvent(widget, buffer, event)
                } catch (_: ActivityNotFoundException) {
                    Toast.makeText(this@MainActivity, "没有可用的应用打开此链接", Toast.LENGTH_SHORT).show()
                    true
                }
                if (event.actionMasked == MotionEvent.ACTION_UP || event.actionMasked == MotionEvent.ACTION_CANCEL) pressedUrl = null
                return handled
            }
        }
    }

    private fun urlSpanAt(textView: TextView, text: Spannable, event: MotionEvent): URLSpan? {
        if (text.isEmpty()) return null
        val layout = textView.layout ?: return null
        val x = event.x - textView.totalPaddingLeft + textView.scrollX
        val y = event.y - textView.totalPaddingTop + textView.scrollY
        if (x < 0 || y < 0 || y > layout.height) return null
        val line = layout.getLineForVertical(y.toInt())
        val offset = layout.getOffsetForHorizontal(line, x).coerceIn(0, text.length - 1)
        return text.getSpans(offset, offset + 1, URLSpan::class.java)
            .firstOrNull { offset >= text.getSpanStart(it) && offset < text.getSpanEnd(it) }
    }

    private fun normalizeWebUrl(value: String): String? {
        val address = value.trim()
        if (address.isBlank()) return null
        if (address.startsWith("//")) return "https:$address"
        val scheme = runCatching { Uri.parse(address).scheme?.lowercase(Locale.ROOT) }.getOrNull()
        return when (scheme) {
            "http", "https" -> address
            null -> if (Patterns.WEB_URL.matcher(address).matches()) "https://$address" else null
            else -> null
        }
    }

    private fun showChatLinkOptions(rawUrl: String) {
        val url = BrowserNavigation.webUrl(normalizeWebUrl(rawUrl).orEmpty()) ?: return
        chatLinkDialog?.dismiss()
        val dialog = showBrowserDialog("打开链接") { body, picker ->
            body.addView(label(url, 12, SUBTLE, translateUi = false).apply {
                maxLines = 3
                ellipsize = android.text.TextUtils.TruncateAt.MIDDLE
                setPadding(dp(10), 0, dp(10), dp(10))
            }, LinearLayout.LayoutParams(MATCH, WRAP))
            body.addView(browserActionRow("globe", "内置浏览器打开") {
                picker.dismiss()
                openWebPreview(url)
            }, LinearLayout.LayoutParams(MATCH, WRAP))
            body.addView(browserActionRow("open", "系统浏览器打开") {
                picker.dismiss()
                openExternalChatLink(url)
            }, LinearLayout.LayoutParams(MATCH, WRAP))
        }
        chatLinkDialog = dialog
        dialog.setOnDismissListener { if (chatLinkDialog === dialog) chatLinkDialog = null }
    }

    private data class PendingWebDownload(
        val url: String,
        val userAgent: String?,
        val contentDisposition: String?,
        val mimeType: String?,
        val referer: String?,
    )

    private data class ChatFileScope(
        val connection: Long,
        val endpoint: String,
        val token: String,
        val threadId: String?,
        val mode: String,
        val cwd: String?,
    )

    private data class ChatFileDownload(val scope: ChatFileScope, val target: MessageFileReferences.Target)

    private fun chatFileScope() = ChatFileScope(connectionGeneration, endpoint, token,
        activeThreadId, currentMode, activeThread?.optString("cwd")?.takeIf { it.isNotBlank() && it != "null" })

    private fun chatFileScopeIsCurrent(scope: ChatFileScope) = !isFinishing && !isDestroyed &&
        scope.connection == connectionGeneration && scope.endpoint == endpoint && scope.token == token &&
        scope.threadId == activeThreadId && scope.mode == currentMode

    private fun chatDownloadKey(download: ChatFileDownload) =
        listOf(download.scope.endpoint, download.target.cwd.orEmpty(), download.target.path).joinToString("\n")

    private fun showChatFileActions(file: ChatFileDownload) {
        if (!chatFileScopeIsCurrent(file.scope)) return
        chatFileActionsDialog?.dismiss()
        val dialog = Dialog(this)
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE)
        val canOpen = MessageFileReferences.canPreview(file.target.name)
        val content = ChatFileActions(nativeChatUi).create(file.target.name, file.target.path, canOpen,
            onOpen = {
                dialog.dismiss()
                if (canOpen && chatFileScopeIsCurrent(file.scope)) {
                    showFilePreview(file.target.path, file.target.cwd, file.scope)
                }
            },
            onDownload = {
                dialog.dismiss()
                beginChatFileDownload(file)
            },
            onClose = { dialog.dismiss() })
        dialog.setContentView(content)
        dialog.setOnDismissListener { if (chatFileActionsDialog === dialog) chatFileActionsDialog = null }
        chatFileActionsDialog = dialog
        dialog.show()
        dialog.window?.apply {
            setBackgroundDrawableResource(android.R.color.transparent)
            setLayout(min(dp(340), resources.displayMetrics.widthPixels - dp(32)), WRAP)
            setGravity(Gravity.CENTER)
        }
    }

    private fun beginChatFileDownload(download: ChatFileDownload) {
        if (!chatFileScopeIsCurrent(download.scope)) return
        if (ChatFileDownloads.get(this).findActive(chatDownloadKey(download)) != null) {
            showWebDownloadsDialog()
            return
        }
        if (pendingChatDownload == download) return
        if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.P &&
            checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
            pendingChatDownload = download
            requestPermissions(arrayOf(Manifest.permission.WRITE_EXTERNAL_STORAGE), REQUEST_WEB_DOWNLOAD_STORAGE)
            return
        }
        val scope = download.scope
        val target = download.target
        val extension = target.name.substringAfterLast('.', "").lowercase(Locale.ROOT)
        val mime = android.webkit.MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension)
            ?: "application/octet-stream"
        ChatFileDownloads.get(this).start(chatDownloadKey(download), target.name, mime) {
            val body = JSONObject().put("path", target.path)
            target.cwd?.let { body.put("cwd", it) }
            val response = RemoteApi(scope.endpoint, scope.token).post("/api/v1/codex/workspace/download", body)
            MessageFileReferences.ticketUrl(scope.endpoint, response.optString("url"))
        }
        showWebDownloadsDialog()
    }

    private data class WebDownloadRateSample(val bytes: Long, val timestamp: Long)

    private data class WebDownloadRowUi(
        val container: LinearLayout,
        val title: TextView,
        val details: TextView,
        val progress: ProgressBar,
        val deleteButton: ImageButton,
    )

    private fun showWebAddressDialog(currentAddress: String, onLoad: (String) -> Unit) {
        val addressInput = EditText(this).apply {
            setTextColor(TEXT)
            setHintTextColor(MUTED)
            textSize = adjustedTextSize(14)
            setTag(R.id.base_text_size, 14f)
            typeface = themedTypeface()
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            imeOptions = EditorInfo.IME_ACTION_GO
            setSingleLine(true)
            setSelectAllOnFocus(true)
            hint = tr("输入网址或搜索")
            setText(currentAddress)
            background = browserFieldBackground()
            setPadding(dp(12), dp(8), dp(12), dp(8))
        }
        val dialog = showBrowserDialog("输入网址或搜索") { body, sheet ->
            body.addView(addressInput, LinearLayout.LayoutParams(MATCH, dp(48)))
            val submit = {
                val target = BrowserNavigation.resolve(addressInput.text.toString(), browserSearchEngine())
                if (target == null) {
                    addressInput.error = tr("请输入搜索词或有效的 HTTP(S) 网址")
                } else {
                    sheet.dismiss()
                    onLoad(target)
                }
            }
            body.addView(browserActionRow("chevron_right", "前往", ACCENT, trailing = null) { submit() },
                LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(8) })
            body.addView(browserActionRow("bookmark", "收藏夹") { sheet.dismiss(); showBrowserLibrary(true) }, LinearLayout.LayoutParams(MATCH, WRAP))
            body.addView(browserActionRow("history", "浏览历史") { sheet.dismiss(); showBrowserLibrary(false) }, LinearLayout.LayoutParams(MATCH, WRAP))
            addressInput.setOnEditorActionListener { _, action, _ ->
                if (action == EditorInfo.IME_ACTION_GO) { submit(); true } else false
            }
        }
        dialog.window?.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE or WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
        addressInput.requestFocus()
        addressInput.post {
            if (dialog.isShowing && addressInput.hasFocus()) {
                addressInput.selectAll()
                (getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager)
                    ?.showSoftInput(addressInput, InputMethodManager.SHOW_IMPLICIT)
            }
        }
    }

    private fun beginWebDownload(url: String, userAgent: String?, contentDisposition: String?, mimeType: String?, referer: String?) {
        val scheme = runCatching { Uri.parse(url).scheme?.lowercase(Locale.ROOT) }.getOrNull()
        if (scheme !in setOf("http", "https")) {
            showToast("此网页的下载链接暂不支持")
            return
        }
        val download = PendingWebDownload(url, userAgent, contentDisposition, mimeType, referer)
        if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.P &&
            checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED
        ) {
            pendingWebDownload = download
            requestPermissions(arrayOf(Manifest.permission.WRITE_EXTERNAL_STORAGE), REQUEST_WEB_DOWNLOAD_STORAGE)
            return
        }
        enqueueWebDownload(download)
    }

    private fun enqueueWebDownload(download: PendingWebDownload) {
        val manager = getSystemService(Context.DOWNLOAD_SERVICE) as? DownloadManager
        if (manager == null) {
            showToast("系统下载服务不可用")
            return
        }
        val fileName = URLUtil.guessFileName(download.url, download.contentDisposition, download.mimeType)
        val request = DownloadManager.Request(Uri.parse(download.url)).apply {
            setTitle(fileName)
            setDescription(tr("网页文件下载"))
            setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
            setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName)
            download.mimeType?.takeIf { it.isNotBlank() }?.let { setMimeType(it) }
            download.userAgent?.takeIf { it.isNotBlank() }?.let { addRequestHeader("User-Agent", it) }
            CookieManager.getInstance().getCookie(download.url)?.takeIf { it.isNotBlank() }?.let {
                addRequestHeader("Cookie", it)
            }
            download.referer?.takeIf { it.isNotBlank() }?.let { addRequestHeader("Referer", it) }
        }
        runCatching { manager.enqueue(request) }
            .onSuccess { showToast("${tr("已开始下载")}：$fileName") }
            .onFailure { showToast("${tr("下载启动失败")}：${it.message ?: tr("请稍后重试")}") }
    }

    private fun showWebDownloadsDialog() {
        if (webDownloadsDialog?.isShowing == true) return
        val manager = getSystemService(Context.DOWNLOAD_SERVICE) as? DownloadManager
        val chatDownloads = ChatFileDownloads.get(this)
        val rows = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val emptyState = label("暂无下载。聊天和网页中的文件下载会显示在这里。", 13, MUTED).apply {
            gravity = Gravity.CENTER
            setPadding(dp(18), dp(34), dp(18), dp(34))
        }
        rows.addView(emptyState, LinearLayout.LayoutParams(MATCH, WRAP))
        val dialog = showBrowserDialog("下载") { body, _ -> body.addView(rows, LinearLayout.LayoutParams(MATCH, WRAP)) }
        webDownloadsDialog = dialog
        val rowViews = mutableMapOf<Long, WebDownloadRowUi>()
        val samples = mutableMapOf<Long, WebDownloadRateSample>()

        fun renderRow(id: Long, title: String, status: Int, bytes: Long, total: Long, statusText: String,
                      open: (() -> Unit)?, action: (() -> Unit)?, cancel: Boolean = false) {
            val now = SystemClock.elapsedRealtime()
            val previous = samples[id]
            val rate = if (previous != null && now > previous.timestamp)
                ((bytes - previous.bytes).coerceAtLeast(0L) * 1000L / (now - previous.timestamp)) else 0L
            samples[id] = WebDownloadRateSample(bytes, now)
            val row = rowViews.getOrPut(id) {
                val titleView = label("", 13, TEXT, translateUi = false).apply { maxLines = 2; ellipsize = android.text.TextUtils.TruncateAt.END }
                val detailsView = label("", 11, MUTED, translateUi = false)
                val progressView = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
                    max = 100
                    progressTintList = ColorStateList.valueOf(ACCENT)
                    progressBackgroundTintList = ColorStateList.valueOf(blendColors(BORDER, PANEL, .35f))
                }
                val actionButton = iconButton("delete", "删除下载文件") {}.apply { setPadding(dp(12), dp(12), dp(12), dp(12)) }
                val heading = LinearLayout(this).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER_VERTICAL
                    minimumHeight = dp(44)
                    addView(titleView, LinearLayout.LayoutParams(0, WRAP, 1f))
                    addView(actionButton, LinearLayout.LayoutParams(dp(44), dp(44)))
                }
                val card = LinearLayout(this).apply {
                    orientation = LinearLayout.VERTICAL
                    setPadding(dp(12), dp(12), dp(12), dp(12))
                    background = browserControlBackground(blendColors(OPAQUE_PANEL, TEXT, .035f), 14)
                    addView(heading, LinearLayout.LayoutParams(MATCH, WRAP))
                    addView(detailsView, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(4) })
                    addView(progressView, LinearLayout.LayoutParams(MATCH, dp(3)).apply { topMargin = dp(7) })
                }
                rows.addView(card, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(8) })
                WebDownloadRowUi(card, titleView, detailsView, progressView, actionButton)
            }
            row.title.text = title
            val totalText = if (total >= 0) formatDownloadSize(total) else tr("大小未知")
            val speedText = if (status == DownloadManager.STATUS_RUNNING)
                " · ${if (previous != null) formatDownloadRate(rate) else tr("计算速度中…")}" else ""
            val percent = if (total > 0) " · ${(bytes.toDouble() * 100 / total).toInt().coerceIn(0, 100)}%" else ""
            row.details.text = "${tr(statusText)} · ${formatDownloadSize(bytes)} / $totalText$percent$speedText"
            row.progress.isIndeterminate = total <= 0 && status in setOf(DownloadManager.STATUS_PENDING, DownloadManager.STATUS_RUNNING)
            row.progress.progress = if (total > 0) (bytes.toDouble() * 100 / total).toInt().coerceIn(0, 100) else 0
            row.container.contentDescription = if (open != null) "${tr("打开下载文件")} · $title" else title
            row.container.setOnClickListener(if (open != null) View.OnClickListener { open() } else null)
            row.container.isClickable = open != null
            row.container.isFocusable = open != null
            row.deleteButton.visibility = if (action == null) View.GONE else View.VISIBLE
            row.deleteButton.setPixelAwareImageResource(iconResource(if (cancel) "close" else "delete"))
            row.deleteButton.contentDescription = "${tr(if (cancel) "取消下载" else "删除下载文件")} · $title"
            row.deleteButton.setOnClickListener { action?.invoke() }
        }

        val updateDownloads = object : Runnable {
            override fun run() {
                if (!dialog.isShowing) return
                val visibleIds = mutableSetOf<Long>()
                val records = chatDownloads.records()
                val registeredIds = records.mapNotNull { it.legacyManagerId }.toSet()
                runCatching { manager?.query(DownloadManager.Query()) }.getOrNull()?.use { cursor ->
                    while (cursor.moveToNext()) {
                        fun long(name: String) = cursor.getLong(cursor.getColumnIndexOrThrow(name))
                        fun string(name: String) = cursor.getString(cursor.getColumnIndexOrThrow(name)).orEmpty()
                        val id = long(DownloadManager.COLUMN_ID)
                        if (id in registeredIds) continue
                        visibleIds.add(id)
                        val status = long(DownloadManager.COLUMN_STATUS).toInt()
                        val reason = long(DownloadManager.COLUMN_REASON).toInt()
                        val title = string(DownloadManager.COLUMN_TITLE).ifBlank { tr("网页文件下载") }
                        val mime = string(DownloadManager.COLUMN_MEDIA_TYPE)
                        val state = when (status) {
                            DownloadManager.STATUS_PENDING -> "等待下载"
                            DownloadManager.STATUS_RUNNING -> "正在下载"
                            DownloadManager.STATUS_PAUSED -> when (reason) {
                                DownloadManager.PAUSED_WAITING_TO_RETRY -> "网络波动，稍后重试"
                                DownloadManager.PAUSED_WAITING_FOR_NETWORK -> "等待网络"
                                DownloadManager.PAUSED_QUEUED_FOR_WIFI -> "等待 Wi-Fi"
                                else -> "已暂停"
                            }
                            DownloadManager.STATUS_SUCCESSFUL -> "下载完成 · 点击打开"
                            DownloadManager.STATUS_FAILED -> "${tr("下载失败")} ($reason)"
                            else -> "状态未知"
                        }
                        val historical = status == DownloadManager.STATUS_SUCCESSFUL || status == DownloadManager.STATUS_FAILED
                        renderRow(id, title, status, long(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR),
                            long(DownloadManager.COLUMN_TOTAL_SIZE_BYTES), state,
                            if (status == DownloadManager.STATUS_SUCCESSFUL && manager != null) ({ openDownloadedWebFile(manager, id, mime) }) else null,
                            if (historical && manager != null) ({ deleteDownloadedWebFile(manager, id, title) {} }) else null)
                    }
                }
                records.forEach { record ->
                    visibleIds.add(record.id)
                    val status = when (record.phase) {
                        ChatDownloadPhase.CONNECTING -> DownloadManager.STATUS_PENDING
                        ChatDownloadPhase.DOWNLOADING -> DownloadManager.STATUS_RUNNING
                        ChatDownloadPhase.COMPLETE -> DownloadManager.STATUS_SUCCESSFUL
                        else -> DownloadManager.STATUS_FAILED
                    }
                    val state = when (record.phase) {
                        ChatDownloadPhase.CONNECTING -> "正在连接下载…"
                        ChatDownloadPhase.DOWNLOADING -> "正在下载"
                        ChatDownloadPhase.COMPLETE -> "下载完成 · 点击打开"
                        ChatDownloadPhase.CANCELED -> "已取消下载"
                        ChatDownloadPhase.FAILED -> record.error ?: "文件下载失败，请点击原文件重试"
                    }
                    renderRow(record.id, record.name, status, record.bytes, record.total, state,
                        if (record.phase == ChatDownloadPhase.COMPLETE) ({
                            runCatching {
                                val intent = Intent(Intent.ACTION_VIEW).apply {
                                    setDataAndType(Uri.parse(record.uri), record.mime)
                                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                                }
                                startActivity(intent)
                            }.onFailure { showToast("没有可用的应用打开此文件") }
                        }) else null,
                        if (record.active) ({ chatDownloads.cancel(record.id) }) else ({
                            showConfirmDialog("删除下载文件", "${tr("将同时删除下载记录及已下载的文件，无法恢复。")}\n\n${record.name}", "删除", destructive = true) {
                                runApi({ chatDownloads.delete(record.id) },
                                    { showToast("已删除下载项") }, { showToast("删除下载失败，请稍后重试") })
                            }
                        }), record.active)
                }
                emptyState.visibility = if (visibleIds.isEmpty()) View.VISIBLE else View.GONE
                (rowViews.keys - visibleIds).forEach { id -> rows.removeView(rowViews.remove(id)?.container); samples.remove(id) }
                handler.postDelayed(this, 500L)
            }
        }
        dialog.setOnDismissListener {
            handler.removeCallbacks(updateDownloads)
            if (webDownloadsDialog === dialog) webDownloadsDialog = null
        }
        handler.post(updateDownloads)
    }

    private fun deleteDownloadedWebFile(manager: DownloadManager, id: Long, title: String, onDeleted: () -> Unit) {
        showConfirmDialog("删除下载文件", "${tr("将同时删除下载记录及已下载的文件，无法恢复。")}\n\n$title", "删除", destructive = true) {
            // Re-read the app-owned record after confirmation; never cancel an active download here.
            runCatching {
                val cursor = manager.query(DownloadManager.Query().setFilterById(id))
                    ?: throw IOException("Download service did not return a cursor")
                val status = cursor.use {
                    if (cursor.moveToFirst()) cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS)) else null
                }
                when (status) {
                    null -> 0
                    DownloadManager.STATUS_SUCCESSFUL, DownloadManager.STATUS_FAILED -> manager.remove(id)
                    else -> -1
                }
            }.onSuccess { removed ->
                when {
                    removed > 0 -> { onDeleted(); showToast("已删除下载项") }
                    removed == 0 -> { onDeleted(); showToast("下载项已不存在") }
                    else -> showToast("下载仍在进行，请完成后再删除")
                }
            }.onFailure { showToast("删除下载失败，请稍后重试") }
        }
    }

    private fun formatDownloadSize(bytes: Long): String {
        if (bytes < 1024L) return "$bytes B"
        val units = arrayOf("KB", "MB", "GB", "TB")
        var value = bytes.toDouble()
        var unit = -1
        do {
            value /= 1024.0
            unit++
        } while (value >= 1024.0 && unit < units.lastIndex)
        return String.format(Locale.getDefault(), "%.1f %s", value, units[unit])
    }

    private fun formatDownloadRate(bytesPerSecond: Long): String = "${formatDownloadSize(bytesPerSecond)}/s"

    private fun openDownloadedWebFile(manager: DownloadManager, id: Long, mimeType: String) {
        val uri = manager.getUriForDownloadedFile(id)
        if (uri == null) {
            showToast("找不到已下载的文件")
            return
        }
        val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, mimeType.ifBlank { "*/*" })
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        runCatching { startActivity(intent) }
            .onFailure { showToast("没有可用的应用打开此文件") }
    }

    private fun applyBrowserScreenInsets() {
        val screen = browserScreen ?: return
        // Older Android versions already fit this Activity inside the system bars and IME.
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return
        screen.keyboardVisible = imeInsetVisible
        val bottom = max(systemInsetBottom, browserBottomInset)
        if (screen.paddingLeft != systemInsetLeft || screen.paddingTop != systemInsetTop ||
            screen.paddingRight != systemInsetRight || screen.paddingBottom != bottom
        ) screen.setPadding(systemInsetLeft, systemInsetTop, systemInsetRight, bottom)
    }

    private fun browserSearchEngine(): BrowserSearchEngine = BrowserSearchEngine.entries.firstOrNull {
        it.name == prefs.getString("browser_search_engine", BrowserSearchEngine.GOOGLE.name)
    } ?: BrowserSearchEngine.GOOGLE

    private fun persistBrowserLibrary() {
        prefs.edit().putString("browser_bookmarks", browserLibrary.encode(browserLibrary.bookmarks))
            .putString("browser_history", browserLibrary.encode(browserLibrary.history)).apply()
    }

    private fun toggleBrowserBookmark(page: BrowserPage) {
        if (page.disposed || BrowserNavigation.webUrl(page.address) == null) return
        val added = browserLibrary.toggleBookmark(page.address, page.title)
        persistBrowserLibrary()
        webPreviewRefresh?.invoke()
        showToast(if (added) "已收藏网页" else "已取消收藏")
    }

    private fun newBrowserPage(url: String, load: Boolean = true): BrowserPage? {
        if (browserPages.items.size >= 8) {
            showToast("最多保留 8 个网页，请先关闭不需要的页面")
            return null
        }
        val view = WebView(this).apply {
            setBackgroundColor(Color.WHITE)
            scrollBarStyle = View.SCROLLBARS_INSIDE_OVERLAY
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                allowFileAccess = false
                allowContentAccess = false
                javaScriptCanOpenWindowsAutomatically = false
                setSupportMultipleWindows(true)
                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            }
        }
        val page = BrowserPage(view, url)
        browserPages.add(page)
        fun refresh() {
            if (page.disposed) return
            if (browserPages.active === page) webPreviewRefresh?.invoke()
            updateBrowserDock()
        }
        view.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView, newProgress: Int) {
                if (page.disposed) return
                page.progress = newProgress
                if (newProgress == 100) page.loading = false
                refresh()
            }

            override fun onReceivedTitle(view: WebView, title: String?) {
                if (page.disposed) return
                page.title = title.orEmpty()
                refresh()
            }

            override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: android.os.Message): Boolean {
                if (page.disposed || !isUserGesture) return false
                val transport = resultMsg.obj as? WebView.WebViewTransport ?: return false
                val child = newBrowserPage("about:blank", load = false) ?: return false
                showWebPreview()
                transport.webView = child.view
                resultMsg.sendToTarget()
                return true
            }

            override fun onCloseWindow(window: WebView) { closeBrowserPage(page) }

            override fun onShowFileChooser(webView: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                if (page.disposed) return false
                // One system picker at a time: a late result must not reach another page.
                if (browserFilePickerActive) { callback.onReceiveValue(null); return true }
                browserFilePickerActive = true
                browserFileCallback = callback
                browserFilePage = page
                try {
                    startActivityForResult(params.createIntent(), REQUEST_BROWSER_FILE)
                } catch (_: ActivityNotFoundException) {
                    browserFileCallback = null
                    browserFilePage = null
                    browserFilePickerActive = false
                    callback.onReceiveValue(null)
                    showToast("没有可用的文件选择器")
                }
                return true
            }
        }
        view.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (page.disposed) return true
                if (request.url.scheme?.lowercase(Locale.ROOT) in setOf("http", "https")) return false
                if (!request.isForMainFrame || !request.hasGesture()) return true
                return routeWebPreviewNavigation(request.url)
            }

            override fun onPageStarted(view: WebView, address: String?, favicon: Bitmap?) {
                if (page.disposed) return
                page.address = address ?: page.address
                page.awaitingStart = false
                page.error = null
                page.loading = true
                page.progress = 0
                refresh()
            }

            override fun onPageFinished(view: WebView, address: String?) {
                if (page.disposed || address != null && !isCurrentBrowserRequest(page, view, address)) return
                if (page.error == null) page.address = view.url ?: address ?: page.address
                page.title = view.title.orEmpty()
                page.loading = false
                page.progress = 100
                if (page.error == null) {
                    browserLibrary.visit(page.address, page.title)
                    persistBrowserLibrary()
                }
                refresh()
            }

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (page.disposed || !request.isForMainFrame || !isCurrentBrowserRequest(page, view, request.url.toString())) return
                page.address = request.url.toString()
                page.error = tr(when (error.errorCode) {
                    ERROR_TIMEOUT -> "连接超时，请确认网络和内网通道可用后重试"
                    ERROR_CONNECT, ERROR_IO -> "无法连接此地址，请确认服务和内网通道可用后重试"
                    ERROR_HOST_LOOKUP -> "无法解析网址，请检查地址和网络后重试"
                    else -> "网页加载失败，请检查网络后重试"
                })
                android.util.Log.w("DevWispBrowser", "Main-frame load failed: code=${error.errorCode}, " +
                    "origin=${request.url.scheme}://${request.url.host}:${request.url.port}")
                page.loading = false
                refresh()
            }

            override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: android.net.http.SslError) {
                handler.cancel()
                if (page.disposed || !isCurrentBrowserRequest(page, view, error.url)) return
                page.error = tr("网页证书验证失败，已停止加载")
                page.loading = false
                refresh()
            }
        }
        view.setDownloadListener { downloadUrl, userAgent, contentDisposition, mimeType, _ ->
            if (!page.disposed) beginWebDownload(downloadUrl, userAgent, contentDisposition, mimeType, page.address)
        }
        if (load) loadBrowserPage(page, url)
        return page
    }

    private fun isCurrentBrowserRequest(page: BrowserPage, view: WebView, address: String): Boolean {
        val key = BrowserNavigation.documentKey(address) ?: return false
        return key == BrowserNavigation.documentKey(page.address) ||
            !page.awaitingStart && key == BrowserNavigation.documentKey(view.url.orEmpty())
    }

    private fun loadBrowserPage(page: BrowserPage, address: String = page.address, reload: Boolean = false) {
        if (page.disposed) return
        page.address = address
        page.error = null
        page.loading = true
        page.awaitingStart = true
        page.progress = 0
        if (browserPages.active === page) webPreviewRefresh?.invoke()
        if (reload) page.view.reload() else page.view.loadUrl(address)
    }

    private fun disposeBrowserPage(page: BrowserPage) {
        if (page.disposed) return
        page.disposed = true
        if (browserFilePage === page) {
            browserFileCallback?.onReceiveValue(null)
            browserFileCallback = null
            browserFilePage = null
        }
        (page.view.parent as? ViewGroup)?.removeView(page.view)
        page.view.onPause()
        page.view.stopLoading()
        page.view.setDownloadListener(null)
        page.view.webChromeClient = null
        page.view.webViewClient = WebViewClient()
        page.view.removeAllViews()
        page.view.destroy()
    }

    private fun closeBrowserPage(page: BrowserPage) {
        if (!browserPages.remove(page)) return
        if (webPreviewView === page.view) webPreviewView = null
        disposeBrowserPage(page)
        if (browserPages.active == null) closeWebPreview() else {
            webPreviewRefresh?.invoke()
            updateBrowserDock()
        }
    }

    private fun removeBrowserDock() {
        browserDock?.let { (it.parent as? ViewGroup)?.removeView(it) }
        browserDock = null
        browserDockLayoutListener?.let {
            root.removeOnLayoutChangeListener(it)
            composerDock.removeOnLayoutChangeListener(it)
        }
        browserDockLayoutListener = null
    }

    /** Keep the larger touch target invisible; feedback belongs only to the narrow edge face. */
    private inner class BrowserEdgeHandle(
        icon: String,
        description: String,
        caption: String? = null,
    ) : FrameLayout(this@MainActivity) {
        var isHandlingDragGesture = false
            private set
        private var repositionAction: (() -> Unit)? = null
        private val face = LinearLayout(this@MainActivity).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            background = android.graphics.drawable.StateListDrawable().apply {
                addState(intArrayOf(-android.R.attr.state_enabled), rounded(OPAQUE_PANEL, dp(14), BORDER, dp(1)))
                addState(intArrayOf(android.R.attr.state_pressed), rounded(blendColors(OPAQUE_PANEL, ACCENT, .08f), dp(14), BORDER, dp(1)))
                addState(intArrayOf(android.R.attr.state_focused), rounded(blendColors(OPAQUE_PANEL, ACCENT, .04f), dp(14), ACCENT, dp(1)))
                addState(intArrayOf(), rounded(OPAQUE_PANEL, dp(14), BORDER, dp(1)))
            }
            isDuplicateParentStateEnabled = true
            elevation = 0f
            translationZ = 0f
            stateListAnimator = null
            outlineProvider = null
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
            addView(browserIconView(icon), LinearLayout.LayoutParams(dp(18), dp(18)))
            if (caption != null) addView(label(caption, 11, TEXT, true).apply {
                includeFontPadding = false
                gravity = Gravity.CENTER
                maxLines = 1
                setAutoSizeTextTypeUniformWithConfiguration(9, 12, 1, android.util.TypedValue.COMPLEX_UNIT_SP)
            }, LinearLayout.LayoutParams(MATCH, dp(20)))
        }

        init {
            background = ColorDrawable(Color.TRANSPARENT)
            elevation = 0f
            translationZ = 0f
            stateListAnimator = null
            outlineProvider = null
            setDefaultFocusHighlightEnabled(false)
            minimumWidth = dp(44)
            minimumHeight = dp(56)
            isFocusable = true
            isClickable = true
            contentDescription = tr(description)
            tooltipText = contentDescription
            addView(face, FrameLayout.LayoutParams(MATCH, dp(44), Gravity.CENTER))
            accessibilityDelegate = object : View.AccessibilityDelegate() {
                override fun onInitializeAccessibilityNodeInfo(host: View, info: AccessibilityNodeInfo) {
                    super.onInitializeAccessibilityNodeInfo(host, info)
                    info.className = Button::class.java.name
                }
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                addOnLayoutChangeListener { view, _, _, _, _, _, _, _, _ ->
                    view.systemGestureExclusionRects = listOf(Rect(0, 0, view.width, view.height))
                }
            }
        }

        fun reposition() { repositionAction?.invoke() }

        fun enableDragging(
            preferencePrefix: String,
            defaultFraction: Float = .5f,
            bounds: () -> Rect,
        ) {
            var onRight = prefs.getBoolean("${preferencePrefix}_right", false)
            var fraction = prefs.getFloat("${preferencePrefix}_fraction", defaultFraction)
                .takeIf { it.isFinite() }?.coerceIn(0f, 1f) ?: defaultFraction
            var dragging = false
            var cancelled = false
            var downX = 0f
            var downY = 0f
            var startLeft = 0
            var startTop = 0
            val touchSlop = ViewConfiguration.get(context).scaledTouchSlop

            fun limits(): Rect {
                val area = bounds()
                val container = parent as View
                val params = layoutParams as FrameLayout.LayoutParams
                val maxX = (container.width - params.width).coerceAtLeast(0)
                val maxY = (container.height - params.height).coerceAtLeast(0)
                // Some devices intercept taps near the edge even inside gesture exclusion rects.
                // Keep the icon and its center hit area inside the usable part of the window.
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    val gestures = rootWindowInsets?.getInsets(WindowInsets.Type.systemGestures())
                    if (gestures != null) {
                        val location = IntArray(2)
                        container.getLocationInWindow(location)
                        val reach = params.width / 2 - dp(8)
                        area.left = max(area.left, gestures.left - location[0] - reach)
                        area.right = min(area.right, rootView.width - location[0] - gestures.right + reach)
                    }
                }
                val left = area.left.coerceIn(0, maxX)
                val top = area.top.coerceIn(0, maxY)
                return Rect(left, top, (area.right - params.width).coerceIn(left, maxX),
                    (area.bottom - params.height).coerceIn(top, maxY))
            }

            fun position() {
                val container = parent as? View ?: return
                if (container.width == 0 || container.height == 0 || dragging) return
                val area = limits()
                val params = layoutParams as FrameLayout.LayoutParams
                val left = if (onRight) area.right else area.left
                val top = area.top + ((area.bottom - area.top) * fraction).roundToInt()
                if (params.leftMargin != left || params.topMargin != top) {
                    params.leftMargin = left
                    params.topMargin = top
                    layoutParams = params
                }
            }

            fun cancelNativePress(event: MotionEvent) {
                val cancel = MotionEvent.obtain(event)
                cancel.action = MotionEvent.ACTION_CANCEL
                onTouchEvent(cancel)
                cancel.recycle()
            }

            repositionAction = ::position
            setOnTouchListener { view, event ->
                when (event.actionMasked) {
                    MotionEvent.ACTION_DOWN -> {
                        val params = view.layoutParams as FrameLayout.LayoutParams
                        downX = event.rawX
                        downY = event.rawY
                        startLeft = params.leftMargin
                        startTop = params.topMargin
                        dragging = false
                        cancelled = false
                        isHandlingDragGesture = true
                        view.parent?.requestDisallowInterceptTouchEvent(true)
                        false // Native handling preserves both tap and long-press behavior.
                    }
                    MotionEvent.ACTION_MOVE -> {
                        val dx = event.rawX - downX
                        val dy = event.rawY - downY
                        if (!cancelled && !dragging && (abs(dx) > touchSlop || abs(dy) > touchSlop)) {
                            dragging = true
                            cancelNativePress(event)
                        }
                        if (dragging && !cancelled) {
                            val area = limits()
                            val params = view.layoutParams as FrameLayout.LayoutParams
                            params.leftMargin = (startLeft + dx).roundToInt().coerceIn(area.left, area.right)
                            params.topMargin = (startTop + dy).roundToInt().coerceIn(area.top, area.bottom)
                            view.layoutParams = params
                        }
                        dragging || cancelled
                    }
                    MotionEvent.ACTION_POINTER_DOWN -> {
                        cancelled = true
                        dragging = false
                        cancelNativePress(event)
                        position()
                        true
                    }
                    MotionEvent.ACTION_UP -> {
                        val consumed = dragging || cancelled
                        if (dragging && !cancelled) {
                            val area = limits()
                            val params = view.layoutParams as FrameLayout.LayoutParams
                            onRight = params.leftMargin > (area.left + area.right) / 2f
                            fraction = if (area.bottom > area.top) ((params.topMargin - area.top).toFloat() / (area.bottom - area.top)).coerceIn(0f, 1f) else defaultFraction
                            prefs.edit().putBoolean("${preferencePrefix}_right", onRight).putFloat("${preferencePrefix}_fraction", fraction).apply()
                        }
                        dragging = false
                        isHandlingDragGesture = false
                        position()
                        view.parent?.requestDisallowInterceptTouchEvent(false)
                        consumed
                    }
                    MotionEvent.ACTION_CANCEL -> {
                        dragging = false
                        cancelled = true
                        isHandlingDragGesture = false
                        position()
                        view.parent?.requestDisallowInterceptTouchEvent(false)
                        false
                    }
                    else -> cancelled
                }
            }
            position()
        }
    }

    private fun updateBrowserDock() {
        if (!::root.isInitialized || !::composerDock.isInitialized) return
        if (browserPages.active == null || browserScreen != null) {
            removeBrowserDock()
            return
        }
        val chip = browserDock ?: BrowserEdgeHandle("globe", "恢复网页").apply {
            setOnClickListener { showWebPreview() }
            setOnLongClickListener { showBrowserPages(); true }
            browserDock = this
            root.addView(this, FrameLayout.LayoutParams(dp(44), dp(56), Gravity.TOP or Gravity.LEFT))
            enableDragging("browser_chat_handle", defaultFraction = 1f, bounds = { browserDockBounds() })
            val listener = View.OnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> positionBrowserDock() }
            browserDockLayoutListener = listener
            root.addOnLayoutChangeListener(listener)
            composerDock.addOnLayoutChangeListener(listener)
        }
        val page = browserPages.active ?: return
        chip.contentDescription = "${tr("恢复网页")} · ${browserPages.items.size} · ${page.title.ifBlank { page.address }} · ${tr("拖动调整位置，松手贴边")}"
        chip.tooltipText = "${tr("恢复网页")} · ${tr("拖动调整位置，松手贴边")}"
        positionBrowserDock()
    }

    private fun positionBrowserDock() {
        browserDock?.reposition()
    }

    private fun browserDockBounds(): Rect {
        val rootLocation = IntArray(2)
        val composerLocation = IntArray(2)
        root.getLocationOnScreen(rootLocation)
        composerDock.getLocationOnScreen(composerLocation)
        val bottom = min(root.height - systemInsetBottom - dp(8), composerLocation[1] - rootLocation[1] - dp(8))
        return Rect(systemInsetLeft, systemInsetTop + dp(8), root.width - systemInsetRight, bottom)
    }

    private fun minimizeWebPreview() {
        browserScreenCleanup?.invoke()
        updateBrowserDock()
    }

    private fun openWebPreview(rawUrl: String) {
        val url = BrowserNavigation.webUrl(normalizeWebUrl(rawUrl) ?: "") ?: return openExternalChatLink(rawUrl)
        val existing = browserPages.items.firstOrNull { it.address == url }
        if (existing != null) {
            browserPages.select(existing)
            if (existing.error != null) loadBrowserPage(existing, url)
        } else if (newBrowserPage(url) == null) return
        showWebPreview()
    }

    private fun browserControlBackground(fill: Int = Color.TRANSPARENT, radius: Int = 12): Drawable {
        val states = android.graphics.drawable.StateListDrawable().apply {
            addState(intArrayOf(-android.R.attr.state_enabled), rounded(fill, dp(radius)))
            addState(intArrayOf(android.R.attr.state_pressed), rounded(blendColors(OPAQUE_PANEL, ACCENT, .18f), dp(radius)))
            addState(intArrayOf(android.R.attr.state_focused), rounded(blendColors(OPAQUE_PANEL, ACCENT, .12f), dp(radius), ACCENT, dp(1)))
            addState(intArrayOf(android.R.attr.state_selected), rounded(blendColors(OPAQUE_PANEL, ACCENT, .12f), dp(radius)))
            addState(intArrayOf(), rounded(fill, dp(radius)))
        }
        return if (pixelTheme) states else android.graphics.drawable.RippleDrawable(
            ColorStateList.valueOf(colorWithAlpha(ACCENT, .16f)), states, rounded(Color.WHITE, dp(radius)),
        )
    }

    private fun browserFieldBackground(): Drawable = android.graphics.drawable.StateListDrawable().apply {
        addState(intArrayOf(android.R.attr.state_focused), rounded(blendColors(OPAQUE_PANEL, ACCENT, .04f), dp(12), ACCENT, dp(1)))
        addState(intArrayOf(), rounded(blendColors(OPAQUE_PANEL, TEXT, .04f), dp(12), BORDER, dp(1)))
    }

    private fun browserIconView(icon: String, tint: Int = SUBTLE): ImageView = ImageView(this).apply {
        val resource = when {
            !retroTheme && icon == "chat" -> R.drawable.ic_insert_conversation
            !retroTheme && icon == "history" -> R.drawable.ic_browser_history
            !retroTheme && icon == "share" -> R.drawable.ic_browser_share
            !retroTheme && icon == "alert" -> R.drawable.ic_alert
            else -> iconResource(if (icon == "share") "open" else icon)
        }
        setPixelAwareImageResource(resource)
        imageTintList = if (retroTheme && resource !in setOf(R.drawable.ic_browser_bookmark, R.drawable.ic_browser_bookmark_filled)) null
            else ColorStateList.valueOf(tint)
        scaleType = ImageView.ScaleType.FIT_CENTER
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    private fun browserIconButton(icon: String, description: String, action: () -> Unit): ImageButton =
        iconButton(icon, description, action).apply {
            setPadding(dp(12), dp(12), dp(12), dp(12))
            background = browserControlBackground()
            minimumWidth = dp(44)
            minimumHeight = dp(44)
            tooltipText = tr(description)
        }

    private fun browserAddressLabel(address: String): String =
        if (address == "about:blank" || address.isBlank()) tr("输入网址或搜索")
        else address.removePrefix("https://").removePrefix("http://")

    private fun showWebPreview() {
        if (browserPages.active == null) return
        if (browserScreen != null) {
            webPreviewRefresh?.invoke()
            return
        }
        if (!::root.isInitialized || root.width <= 0) {
            return
        }

        dismissComposerPreferences()
        val focused = window.currentFocus
        if (focused is EditText) {
            (getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager)
                ?.hideSoftInputFromWindow(focused.windowToken, 0)
        }
        parkActivityInputFocus()

        val panel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = ColorDrawable(OPAQUE_PANEL)
            isFocusableInTouchMode = true
        }
        val toolbar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            minimumHeight = dp(52)
        }
        val addressTitle = label("", 13, TEXT, true, translateUi = false).apply {
            maxLines = 1
            ellipsize = android.text.TextUtils.TruncateAt.END
            includeFontPadding = false
        }
        val addressView = label("", 11, SUBTLE, translateUi = false).apply {
            maxLines = 1
            ellipsize = android.text.TextUtils.TruncateAt.MIDDLE
            includeFontPadding = false
        }
        val addressDisplay = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(10), dp(6), dp(10), dp(6))
            minimumHeight = dp(52)
            background = browserControlBackground(blendColors(OPAQUE_PANEL, TEXT, .045f), 16)
            isClickable = true
            isFocusable = true
            contentDescription = tr("输入网址或搜索")
            addView(browserIconView("globe", MUTED), LinearLayout.LayoutParams(dp(20), dp(20)).apply { marginEnd = dp(9) })
            addView(LinearLayout(this@MainActivity).apply {
                orientation = LinearLayout.VERTICAL
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
                addView(addressTitle, LinearLayout.LayoutParams(MATCH, WRAP))
                addView(addressView, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(3) })
            }, LinearLayout.LayoutParams(0, WRAP, 1f))
        }
        val addressInput = EditText(this).apply {
            setTextColor(TEXT)
            setHintTextColor(MUTED)
            textSize = adjustedTextSize(14)
            setTag(R.id.base_text_size, 14f)
            typeface = themedTypeface(false)
            gravity = Gravity.CENTER_VERTICAL
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            imeOptions = EditorInfo.IME_ACTION_GO or EditorInfo.IME_FLAG_NO_EXTRACT_UI
            setSingleLine(true)
            setSelectAllOnFocus(true)
            hint = tr("输入网址或搜索")
            contentDescription = tr("输入网址或搜索")
            background = rounded(blendColors(OPAQUE_PANEL, ACCENT, .06f), dp(16), ACCENT, dp(1))
            setPadding(dp(12), dp(6), dp(12), dp(6))
            visibility = View.GONE
        }
        val addressArea = FrameLayout(this).apply {
            minimumHeight = dp(52)
            addView(addressDisplay, FrameLayout.LayoutParams(MATCH, WRAP))
            addView(addressInput, FrameLayout.LayoutParams(MATCH, MATCH))
        }
        var editingPage: BrowserPage? = null
        val progress = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            progress = 0
            progressTintList = ColorStateList.valueOf(ACCENT)
            progressBackgroundTintList = ColorStateList.valueOf(Color.TRANSPARENT)
            visibility = View.INVISIBLE
        }
        val backButton = browserIconButton("back", "网页后退") { webPreviewView?.let { if (it.canGoBack()) it.goBack() } }
        val forwardButton = browserIconButton("chevron_right", "网页前进") { webPreviewView?.let { if (it.canGoForward()) it.goForward() } }
        val refreshButton = browserIconButton("refresh", "刷新网页") {
            browserPages.active?.let { page ->
                if (page.loading) {
                    page.view.stopLoading()
                    page.loading = false
                    page.progress = 100
                    webPreviewRefresh?.invoke()
                } else {
                    val retryFailedAddress = page.error != null
                    loadBrowserPage(page, reload = !retryFailedAddress)
                }
            }
        }
        val downloadButton = browserIconButton("download", "查看下载") { showWebDownloadsDialog() }
        val bookmarkButton = browserIconButton("bookmark", "收藏网页") {
            browserPages.active?.let(::toggleBrowserBookmark)
        }
        val moreButton = browserIconButton("more", "网页工具") { showBrowserTools() }
        val tabsCount = label("1", 11, TEXT, true, translateUi = false).apply {
            gravity = Gravity.CENTER
            includeFontPadding = false
            background = rounded(blendColors(OPAQUE_PANEL, TEXT, .02f), dp(5), SUBTLE, dp(2))
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }
        val tabsButton = FrameLayout(this).apply {
            background = browserControlBackground()
            isFocusable = true
            contentDescription = tr("网页列表")
            tooltipText = tr("网页列表")
            setOnClickListener { showBrowserPages() }
            addView(tabsCount, FrameLayout.LayoutParams(dp(23), dp(25), Gravity.CENTER))
        }
        fun toolbarAction(icon: String, title: String) = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            minimumHeight = dp(52)
            minimumWidth = dp(52)
            setPadding(dp(6), dp(4), dp(6), dp(4))
            isFocusable = true
            background = browserControlBackground()
            contentDescription = tr(title)
            addView(browserIconView(icon), LinearLayout.LayoutParams(dp(20), dp(20)))
            addView(label(title, 11, TEXT, true).apply {
                includeFontPadding = false
                gravity = Gravity.CENTER
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            }, LinearLayout.LayoutParams(WRAP, WRAP).apply { topMargin = dp(3) })
        }
        val returnToChat = toolbarAction("chat", "回聊天").apply {
            tooltipText = tr("返回聊天并保留网页")
            setOnClickListener { minimizeWebPreview() }
        }
        val hideToolbar = toolbarAction("chevron_down", "隐藏工具栏")
        val cancelAddressButton = browserIconButton("close", "取消编辑网址") {}.apply { visibility = View.GONE }
        val goAddressButton = browserIconButton("chevron_right", "前往") {}.apply {
            visibility = View.GONE
            imageTintList = ColorStateList.valueOf(ACCENT)
        }
        toolbar.addView(addressArea, LinearLayout.LayoutParams(0, WRAP, 1f).apply { marginEnd = dp(4) })
        toolbar.addView(returnToChat, LinearLayout.LayoutParams(WRAP, WRAP))
        toolbar.addView(hideToolbar, LinearLayout.LayoutParams(WRAP, WRAP))
        toolbar.addView(cancelAddressButton, LinearLayout.LayoutParams(dp(44), dp(44)))
        toolbar.addView(goAddressButton, LinearLayout.LayoutParams(dp(44), dp(44)))
        val navigation = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val navigationButtons = listOf(backButton, forwardButton, refreshButton, bookmarkButton, tabsButton, downloadButton, moreButton)
        navigation.minimumWidth = dp(44 * navigationButtons.size)
        navigationButtons.forEach { button ->
            button.minimumWidth = dp(44)
            navigation.addView(button, LinearLayout.LayoutParams(0, dp(48), 1f))
        }
        val navigationScroll = HorizontalScrollView(this).apply {
            isFillViewport = true
            isHorizontalScrollBarEnabled = false
            addView(navigation, FrameLayout.LayoutParams(WRAP, MATCH))
        }
        val browserControls = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = ColorDrawable(OPAQUE_PANEL)
            addView(View(this@MainActivity).apply { setBackgroundColor(blendColors(OPAQUE_PANEL, TEXT, .1f)) }, LinearLayout.LayoutParams(MATCH, dp(1)))
            addView(progress, LinearLayout.LayoutParams(MATCH, dp(2)))
            addView(toolbar, LinearLayout.LayoutParams(MATCH, WRAP).apply {
                setMargins(dp(10), dp(5), dp(6), dp(2))
            })
            addView(navigationScroll, LinearLayout.LayoutParams(MATCH, dp(48)).apply {
                setMargins(dp(6), 0, dp(6), dp(4))
            })
        }
        val showToolbar = BrowserEdgeHandle("chevron_up", "展开浏览器工具栏", "工具栏").apply {
            contentDescription = "${tr("展开浏览器工具栏")} · ${tr("可拖动到两侧，避开网页按钮")}"
            tooltipText = contentDescription
        }
        fun finishAddressEditing() {
            if (editingPage == null) return
            editingPage = null
            (getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager)
                ?.hideSoftInputFromWindow(addressInput.windowToken, 0)
            addressInput.error = null
            addressInput.clearFocus()
            addressInput.visibility = View.GONE
            addressDisplay.visibility = View.VISIBLE
            returnToChat.visibility = View.VISIBLE
            hideToolbar.visibility = View.VISIBLE
            cancelAddressButton.visibility = View.GONE
            goAddressButton.visibility = View.GONE
            addressView.text = browserAddressLabel(browserPages.active?.address.orEmpty())
            panel.requestFocus()
        }
        fun setControlsCollapsed(collapsed: Boolean) {
            if (collapsed) finishAddressEditing()
            browserControlsCollapsed = collapsed
            browserControls.visibility = if (collapsed) View.GONE else View.VISIBLE
            showToolbar.visibility = if (collapsed) View.VISIBLE else View.GONE
            if (collapsed) showToolbar.reposition()
        }
        hideToolbar.setOnClickListener { setControlsCollapsed(true) }
        showToolbar.setOnClickListener { setControlsCollapsed(false) }
        setControlsCollapsed(browserControlsCollapsed)
        browserScreenBack = {
            when {
                editingPage != null -> finishAddressEditing()
                webPreviewView?.canGoBack() == true -> webPreviewView?.goBack()
                browserControlsCollapsed -> setControlsCollapsed(false)
                else -> showToast("已经是第一个网页")
            }
        }
        fun submitAddress() {
            val page = editingPage ?: return
            if (page.disposed || browserPages.active !== page) {
                finishAddressEditing()
                return
            }
            val target = BrowserNavigation.resolve(addressInput.text.toString(), browserSearchEngine())
            if (target == null) {
                addressInput.error = tr("请输入搜索词或有效的 HTTP(S) 网址")
                return
            }
            finishAddressEditing()
            loadBrowserPage(page, target)
        }
        addressDisplay.setOnClickListener {
            val page = browserPages.active ?: return@setOnClickListener
            editingPage = page
            addressInput.setText(page.address.takeUnless { it == "about:blank" }.orEmpty())
            addressDisplay.visibility = View.GONE
            addressInput.visibility = View.VISIBLE
            returnToChat.visibility = View.GONE
            hideToolbar.visibility = View.GONE
            cancelAddressButton.visibility = View.VISIBLE
            goAddressButton.visibility = View.VISIBLE
            addressInput.requestFocus()
            addressInput.selectAll()
            addressInput.post {
                if (editingPage === page && addressInput.hasFocus() && browserScreen != null) {
                    (getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager)
                        ?.showSoftInput(addressInput, InputMethodManager.SHOW_IMPLICIT)
                }
            }
        }
        cancelAddressButton.setOnClickListener { finishAddressEditing() }
        goAddressButton.setOnClickListener { submitAddress() }
        addressInput.setOnEditorActionListener { _, action, event ->
            if (action == EditorInfo.IME_ACTION_GO || event?.keyCode == KeyEvent.KEYCODE_ENTER) {
                if (event == null || event.action == KeyEvent.ACTION_UP) submitAddress()
                true
            } else false
        }
        addressInput.setOnKeyListener { _, key, event ->
            if (key == KeyEvent.KEYCODE_ESCAPE) {
                if (event.action == KeyEvent.ACTION_UP) finishAddressEditing()
                true
            } else false
        }
        val webContent = FrameLayout(this)
        val pageContent = FrameLayout(this).apply {
            addView(webContent, FrameLayout.LayoutParams(MATCH, MATCH))
            addView(showToolbar, FrameLayout.LayoutParams(dp(56), dp(56), Gravity.TOP or Gravity.LEFT))
        }
        showToolbar.enableDragging("browser_handle", bounds = { Rect(0, 0, pageContent.width, pageContent.height) })
        pageContent.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> showToolbar.reposition() }
        val failureContent = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(dp(28), dp(16), dp(28), dp(16))
            background = ColorDrawable(OPAQUE_PANEL)
        }
        failureContent.addView(FrameLayout(this).apply {
            background = rounded(blendColors(OPAQUE_PANEL, ACCENT, .09f), dp(20))
            addView(browserIconView("globe", ACCENT), FrameLayout.LayoutParams(dp(28), dp(28), Gravity.CENTER))
        }, LinearLayout.LayoutParams(dp(64), dp(64)).apply { bottomMargin = dp(18) })
        failureContent.addView(label("暂时无法打开网页", 17, TEXT, true).apply { gravity = Gravity.CENTER }, LinearLayout.LayoutParams(MATCH, WRAP))
        val failureText = label("", 13, SUBTLE).apply { gravity = Gravity.CENTER; maxLines = 4 }
        failureContent.addView(failureText, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(8) })
        failureContent.addView(label("重新加载", 13, ACCENT, true).apply {
            gravity = Gravity.CENTER
            setPadding(dp(24), 0, dp(24), 0)
            background = browserControlBackground(blendColors(OPAQUE_PANEL, ACCENT, .12f))
            isFocusable = true
            setOnClickListener {
                browserPages.active?.let { loadBrowserPage(it) }
            }
        }, LinearLayout.LayoutParams(WRAP, dp(44)).apply { topMargin = dp(20) })
        failureContent.addView(label("系统浏览器打开", 13, ACCENT, true).apply {
            gravity = Gravity.CENTER
            setPadding(dp(24), 0, dp(24), 0)
            background = browserControlBackground()
            isFocusable = true
            setOnClickListener { browserPages.active?.let { openExternalChatLink(it.address) } }
        }, LinearLayout.LayoutParams(WRAP, dp(44)).apply { topMargin = dp(8) })
        val failurePanel = ScrollView(this).apply {
            isFillViewport = true
            isVerticalScrollBarEnabled = false
            background = ColorDrawable(OPAQUE_PANEL)
            visibility = View.GONE
            addView(failureContent, FrameLayout.LayoutParams(MATCH, WRAP))
        }

        panel.addView(pageContent, LinearLayout.LayoutParams(MATCH, 0, 1f))
        panel.addView(browserControls, LinearLayout.LayoutParams(MATCH, WRAP))

        val screenRoot = root
        val screen = BrowserScreenLayout(this, window).apply {
            setBackgroundColor(OPAQUE_PANEL)
            elevation = dp(24).toFloat()
            isClickable = true
            isFocusableInTouchMode = true
            addView(panel, FrameLayout.LayoutParams(MATCH, MATCH))
        }
        browserScreen = screen
        applySystemBarTheme()
        val platformBackCallback = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            android.window.OnBackInvokedCallback { browserScreenBack?.invoke() }
        } else null

        val refresh: () -> Unit = refresh@{
            val page = browserPages.active ?: return@refresh
            if (editingPage != null && editingPage !== page) finishAddressEditing()
            val webView = page.view
            if (webPreviewView !== webView) {
                webPreviewView?.apply { clearMatches(); onPause() }
                webContent.removeAllViews()
                (webView.parent as? ViewGroup)?.removeView(webView)
                webContent.addView(webView, FrameLayout.LayoutParams(MATCH, MATCH))
                webContent.addView(failurePanel, FrameLayout.LayoutParams(MATCH, MATCH))
                webPreviewView = webView
                if (foreground) webView.onResume() else webView.onPause()
            }
            addressTitle.text = page.title.takeIf { it.isNotBlank() && it != "about:blank" } ?: tr("网页浏览")
            addressView.text = browserAddressLabel(page.address)
            addressDisplay.contentDescription = "${tr("输入网址或搜索")} · ${addressTitle.text} · ${page.address}"
            val bookmarked = browserLibrary.isBookmarked(page.address)
            bookmarkButton.setPixelAwareImageResource(iconResource(if (bookmarked) "bookmark_filled" else "bookmark"))
            bookmarkButton.imageTintList = ColorStateList.valueOf(if (bookmarked) ACCENT else SUBTLE)
            bookmarkButton.isSelected = bookmarked
            bookmarkButton.contentDescription = tr(if (bookmarked) "取消收藏网页" else "收藏网页")
            bookmarkButton.tooltipText = bookmarkButton.contentDescription
            bookmarkButton.isEnabled = BrowserNavigation.webUrl(page.address) != null
            bookmarkButton.alpha = if (bookmarkButton.isEnabled) 1f else .45f
            tabsCount.text = browserPages.items.size.toString()
            tabsButton.contentDescription = "${tr("网页列表")} · ${browserPages.items.size}"
            backButton.isEnabled = webView.canGoBack()
            backButton.alpha = if (backButton.isEnabled) 1f else .45f
            forwardButton.isEnabled = webView.canGoForward()
            forwardButton.alpha = if (forwardButton.isEnabled) 1f else .45f
            refreshButton.setPixelAwareImageResource(iconResource(if (page.loading) "stop" else "refresh"))
            refreshButton.contentDescription = tr(if (page.loading) "停止加载" else "刷新网页")
            refreshButton.tooltipText = refreshButton.contentDescription
            progress.progress = page.progress
            progress.visibility = if (page.loading) View.VISIBLE else View.INVISIBLE
            failurePanel.visibility = if (page.error == null) View.GONE else View.VISIBLE
            failureText.text = page.error.orEmpty()
        }
        webPreviewRefresh = refresh

        removeBrowserDock()
        val underlays = (0 until screenRoot.childCount).map { index ->
            val child = screenRoot.getChildAt(index)
            Triple(child, child.visibility, child.importantForAccessibility)
        }
        underlays.forEach { (view, visibility, _) ->
            if (visibility == View.VISIBLE) view.visibility = View.INVISIBLE
            view.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        }
        var cleanedUp = false
        val cleanup = {
            if (!cleanedUp) {
                cleanedUp = true
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && platformBackCallback != null) {
                    onBackInvokedDispatcher.unregisterOnBackInvokedCallback(platformBackCallback)
                }
                (getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager)
                    ?.hideSoftInputFromWindow(screen.windowToken, 0)
                finishAddressEditing()
                webPreviewView?.apply {
                    (parent as? ViewGroup)?.removeView(this)
                    clearMatches()
                    onPause()
                }
                (screen.parent as? ViewGroup)?.removeView(screen)
                underlays.forEach { (view, visibility, accessibility) ->
                    if (view.parent === screenRoot) {
                        if (visibility == View.VISIBLE && view.visibility == View.INVISIBLE) view.visibility = View.VISIBLE
                        view.importantForAccessibility = accessibility
                    }
                }
                if (browserScreen === screen) {
                    webPreviewView = null
                    browserScreen = null
                    browserScreenBack = null
                    browserScreenCleanup = null
                    webPreviewRefresh = null
                    applySystemBarTheme()
                }
                screenRoot.requestFocus()
                screenRoot.requestApplyInsets()
            }
        }
        browserScreenCleanup = cleanup
        screenRoot.addView(screen, FrameLayout.LayoutParams(MATCH, MATCH))
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && platformBackCallback != null) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, platformBackCallback)
        }
        applyBrowserScreenInsets()
        screen.requestApplyInsets()
        panel.requestFocus()
        refresh()
    }

    private fun showBrowserDialog(title: String, titleSize: Int = 18, populate: (LinearLayout, Dialog) -> Unit): Dialog {
        val dialog = Dialog(this)
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE)
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(12), dp(16), dp(16))
            background = rounded(OPAQUE_PANEL, dp(24), BORDER, dp(1))
            addView(LinearLayout(this@MainActivity).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                minimumHeight = dp(52)
                addView(label(title, titleSize, TEXT, true).apply {
                    maxLines = 2
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) isAccessibilityHeading = true
                }, LinearLayout.LayoutParams(0, WRAP, 1f))
                addView(browserIconButton("close", "关闭") { dialog.dismiss() }, LinearLayout.LayoutParams(dp(44), dp(44)))
            }, LinearLayout.LayoutParams(MATCH, WRAP).apply { bottomMargin = dp(8) })
        }
        val body = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val scroll = object : ScrollView(this) {
            override fun onMeasure(widthSpec: Int, heightSpec: Int) {
                val viewportHeight = root.height.takeIf { it > 0 } ?: resources.displayMetrics.heightPixels
                val maxHeight = (viewportHeight * .62f).roundToInt()
                val available = if (View.MeasureSpec.getMode(heightSpec) == View.MeasureSpec.UNSPECIFIED) maxHeight
                    else min(maxHeight, View.MeasureSpec.getSize(heightSpec))
                super.onMeasure(widthSpec, View.MeasureSpec.makeMeasureSpec(available, View.MeasureSpec.AT_MOST))
            }
        }.apply {
            isVerticalScrollBarEnabled = false
            clipToPadding = false
            addView(body)
        }
        card.addView(scroll, LinearLayout.LayoutParams(MATCH, WRAP))
        populate(body, dialog)
        dialog.setContentView(card)
        dialog.setCanceledOnTouchOutside(true)
        dialog.show()
        dialog.window?.apply {
            setBackgroundDrawableResource(android.R.color.transparent)
            setLayout(min(dp(520), resources.displayMetrics.widthPixels - systemInsetLeft - systemInsetRight - dp(16)), WRAP)
            setGravity(Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL)
            attributes = attributes.apply { y = dp(8); dimAmount = .38f }
            addFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND)
            setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
        }
        return dialog
    }

    private fun browserActionRow(
        icon: String,
        title: String,
        color: Int = TEXT,
        selected: Boolean = false,
        trailing: String? = "chevron_right",
        onClick: () -> Unit,
    ): LinearLayout = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        minimumHeight = dp(52)
        setPadding(dp(10), dp(8), dp(10), dp(8))
        background = browserControlBackground()
        isFocusable = true
        isSelected = selected
        contentDescription = tr(title)
        setOnClickListener { onClick() }
        addView(FrameLayout(this@MainActivity).apply {
            background = rounded(blendColors(OPAQUE_PANEL, color, .065f), dp(10))
            addView(browserIconView(icon, if (selected) ACCENT else color), FrameLayout.LayoutParams(dp(18), dp(18), Gravity.CENTER))
        }, LinearLayout.LayoutParams(dp(32), dp(32)).apply { marginEnd = dp(12) })
        addView(label(title, 14, if (selected) ACCENT else color, selected).apply {
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }, LinearLayout.LayoutParams(0, WRAP, 1f))
        trailing?.let {
            addView(browserIconView(it, if (selected) ACCENT else MUTED), LinearLayout.LayoutParams(dp(18), dp(18)).apply { marginStart = dp(8) })
        }
    }

    private fun browserEmptyState(bookmarks: Boolean): View = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER
        setPadding(dp(16), dp(24), dp(16), dp(28))
        addView(FrameLayout(this@MainActivity).apply {
            background = rounded(blendColors(OPAQUE_PANEL, ACCENT, .08f), dp(18))
            addView(browserIconView(if (bookmarks) "bookmark" else "history", ACCENT), FrameLayout.LayoutParams(dp(26), dp(26), Gravity.CENTER))
        }, LinearLayout.LayoutParams(dp(56), dp(56)))
        addView(label(if (bookmarks) "还没有收藏网页" else "还没有浏览记录", 15, TEXT, true).apply {
            gravity = Gravity.CENTER
        }, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(16) })
        addView(label(if (bookmarks) "点底部的星标，常用网页就在这里" else "打开过的网页会显示在这里", 13, SUBTLE).apply {
            gravity = Gravity.CENTER
        }, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(6) })
    }

    private fun browserEntryRow(title: String, url: String, active: Boolean = false, onOpen: () -> Unit): LinearLayout =
        LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = rounded(blendColors(OPAQUE_PANEL, if (active) ACCENT else TEXT, if (active) .09f else .035f), dp(14),
                if (active) colorWithAlpha(ACCENT, .4f) else colorWithAlpha(BORDER, .65f), dp(1))
            val text = LinearLayout(this@MainActivity).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                minimumHeight = dp(68)
                setPadding(dp(12), dp(10), dp(8), dp(10))
                background = browserControlBackground()
                isClickable = true
                isFocusable = true
                isSelected = active
                contentDescription = "${title.ifBlank { url }} $url"
                setOnClickListener { onOpen() }
                addView(FrameLayout(this@MainActivity).apply {
                    background = rounded(blendColors(OPAQUE_PANEL, if (active) ACCENT else TEXT, .07f), dp(11))
                    addView(browserIconView(if (active) "check" else "globe", if (active) ACCENT else MUTED),
                        FrameLayout.LayoutParams(dp(19), dp(19), Gravity.CENTER))
                }, LinearLayout.LayoutParams(dp(36), dp(36)).apply { marginEnd = dp(10) })
                addView(LinearLayout(this@MainActivity).apply {
                    orientation = LinearLayout.VERTICAL
                    importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
                    addView(label(title.takeIf { it.isNotBlank() && it != "about:blank" } ?: browserAddressLabel(url), 14, TEXT, active, translateUi = false).apply {
                        maxLines = 1
                        ellipsize = android.text.TextUtils.TruncateAt.END
                        includeFontPadding = false
                    }, LinearLayout.LayoutParams(MATCH, WRAP))
                    addView(label(browserAddressLabel(url), 11, SUBTLE, translateUi = false).apply {
                        maxLines = 1
                        ellipsize = android.text.TextUtils.TruncateAt.MIDDLE
                        includeFontPadding = false
                    }, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(5) })
                }, LinearLayout.LayoutParams(0, WRAP, 1f))
            }
            addView(text, LinearLayout.LayoutParams(0, WRAP, 1f))
        }

    private fun showBrowserPages() {
        showBrowserDialog("网页列表") { body, dialog ->
            body.addView(browserActionRow("add", "新建网页", ACCENT) {
                dialog.dismiss()
                showWebAddressDialog("") { url -> if (newBrowserPage(url) != null) showWebPreview() }
            }, LinearLayout.LayoutParams(MATCH, WRAP).apply { bottomMargin = dp(4) })
            browserPages.items.toList().forEach { page ->
                val row = browserEntryRow(page.title, page.address, page === browserPages.active) {
                    dialog.dismiss()
                    if (browserPages.select(page)) showWebPreview()
                }
                row.addView(browserIconButton("close", "关闭网页") {
                    dialog.dismiss()
                    closeBrowserPage(page)
                    if (browserPages.items.isNotEmpty()) showBrowserPages()
                }.apply {
                    contentDescription = "${tr("关闭网页")} · ${page.title.ifBlank { page.address }}"
                }, LinearLayout.LayoutParams(dp(44), dp(44)).apply { marginEnd = dp(4) })
                body.addView(row, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(8) })
            }
            if (browserPages.items.isNotEmpty()) body.addView(browserActionRow("delete", "关闭全部网页", ERROR, trailing = null) {
                dialog.dismiss()
                showConfirmDialog("关闭全部网页", "关闭后将丢失网页中的未提交内容", "关闭全部网页", true) { closeWebPreview() }
            }, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(12) })
        }
    }

    private fun showBrowserLibrary(bookmarks: Boolean) {
        val entries = if (bookmarks) browserLibrary.bookmarks else browserLibrary.history
        showBrowserDialog(if (bookmarks) "收藏夹" else "浏览历史") { body, dialog ->
            if (entries.isEmpty()) body.addView(browserEmptyState(bookmarks), LinearLayout.LayoutParams(MATCH, WRAP))
            entries.toList().forEach { entry ->
                val row = browserEntryRow(entry.title, entry.url) { dialog.dismiss(); openWebPreview(entry.url) }
                row.addView(browserIconButton("delete", "删除记录") {
                    entries.remove(entry)
                    persistBrowserLibrary()
                    webPreviewRefresh?.invoke()
                    body.removeView(row)
                    if (entries.isEmpty()) {
                        body.removeAllViews()
                        body.addView(browserEmptyState(bookmarks), LinearLayout.LayoutParams(MATCH, WRAP))
                    }
                }, LinearLayout.LayoutParams(dp(44), dp(44)).apply { marginEnd = dp(4) })
                body.addView(row, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(8) })
            }
            if (entries.isNotEmpty()) body.addView(browserActionRow("delete", if (bookmarks) "清空收藏夹" else "清空浏览历史", ERROR, trailing = null) {
                dialog.dismiss()
                showConfirmDialog(if (bookmarks) "清空收藏夹" else "清空浏览历史", "记录仅保存在这台设备上，清空后无法恢复", "清空", true) {
                    entries.clear()
                    persistBrowserLibrary()
                    webPreviewRefresh?.invoke()
                }
            }, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(12) })
        }
    }

    private fun showBrowserTools() {
        val page = browserPages.active ?: return
        val actions = listOf(
            if (browserLibrary.isBookmarked(page.address)) "取消收藏网页" else "收藏网页",
            "收藏夹", "浏览历史", "页内查找", "复制网址", "分享网页", "用浏览器打开", "搜索引擎",
        )
        val bookmarked = browserLibrary.isBookmarked(page.address)
        val icons = listOf(if (bookmarked) "bookmark_filled" else "bookmark", "bookmark", "history", "search", "copy", "share", "open", "settings")
        showBrowserDialog("网页工具") { body, dialog ->
            actions.forEachIndexed { index, title ->
                if (index == 3) body.addView(View(this).apply { setBackgroundColor(colorWithAlpha(BORDER, .6f)) },
                    LinearLayout.LayoutParams(MATCH, dp(1)).apply { setMargins(dp(10), dp(8), dp(10), dp(8)) })
                body.addView(browserActionRow(icons[index], title, if (index == 0 && bookmarked) ACCENT else TEXT) action@{
                    dialog.dismiss()
                    if (page.disposed) return@action
                    when (index) {
                        0 -> toggleBrowserBookmark(page)
                        1 -> showBrowserLibrary(true)
                        2 -> showBrowserLibrary(false)
                        3 -> showBrowserFind(page)
                        4 -> copyChatText("网页地址", page.address)
                        5 -> runCatching {
                            startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).apply {
                                type = "text/plain"
                                putExtra(Intent.EXTRA_TEXT, page.address)
                                putExtra(Intent.EXTRA_SUBJECT, page.title)
                            }, tr("分享网页")))
                        }.onFailure { showToast("没有可用的应用打开此链接") }
                        6 -> openExternalChatLink(page.address)
                        7 -> showBrowserDialog("搜索引擎") { choices, engineDialog ->
                            BrowserSearchEngine.entries.forEach { engine ->
                                val selected = engine == browserSearchEngine()
                                choices.addView(browserActionRow("search", engine.label, selected = selected, trailing = if (selected) "check" else null) {
                                    prefs.edit().putString("browser_search_engine", engine.name).apply()
                                    engineDialog.dismiss()
                                }, LinearLayout.LayoutParams(MATCH, WRAP))
                            }
                        }
                    }
                }, LinearLayout.LayoutParams(MATCH, WRAP))
            }
        }
    }

    private fun showBrowserFind(page: BrowserPage) {
        val input = editField("页内查找", "", InputType.TYPE_CLASS_TEXT).apply {
            setSingleLine(true)
            imeOptions = EditorInfo.IME_ACTION_SEARCH
            background = browserFieldBackground()
        }
        val status = label("", 12, MUTED)
        val dialog = showBrowserDialog("页内查找") { body, _ ->
            body.addView(input, LinearLayout.LayoutParams(MATCH, dp(48)))
            body.addView(status, LinearLayout.LayoutParams(MATCH, dp(32)))
            val controls = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
            controls.addView(browserActionRow("back", "上一个", trailing = null) { if (!page.disposed) page.view.findNext(false) }, LinearLayout.LayoutParams(0, WRAP, 1f))
            controls.addView(browserActionRow("chevron_right", "下一个", trailing = null) { if (!page.disposed) page.view.findNext(true) }, LinearLayout.LayoutParams(0, WRAP, 1f))
            body.addView(controls)
        }
        page.view.setFindListener { active, total, done ->
            if (!page.disposed && dialog.isShowing && done) status.text = "${tr("匹配")} · ${if (total > 0) active + 1 else 0} / $total"
        }
        input.addTextChangedListener(object : android.text.TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
                if (!page.disposed) page.view.findAllAsync(s.toString())
            }
            override fun afterTextChanged(s: android.text.Editable?) {}
        })
        input.setOnEditorActionListener { _, action, _ ->
            if (action == EditorInfo.IME_ACTION_SEARCH && !page.disposed) { page.view.findNext(true); true } else false
        }
        dialog.setOnDismissListener {
            if (!page.disposed) { page.view.setFindListener(null); page.view.clearMatches() }
        }
        input.requestFocus()
        dialog.window?.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE or WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
    }

    private fun routeWebPreviewNavigation(uri: Uri): Boolean {
        return when (uri.scheme?.lowercase(Locale.ROOT)) {
            "http", "https" -> false
            "javascript", "file", "content", "data", "blob", "about" -> true
            else -> {
                openExternalChatLink(uri.toString())
                true
            }
        }
    }

    private fun openExternalChatLink(value: String) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(value)))
        } catch (_: ActivityNotFoundException) {
            showToast("没有可用的应用打开此链接")
        }
    }

    private fun closeWebPreview() {
        browserScreenCleanup?.invoke()
        browserPages.clear().forEach(::disposeBrowserPage)
        webPreviewView = null
        browserControlsCollapsed = false
        removeBrowserDock()
    }

    private val assistantMarkdown: Markwon
        get() {
            val appearance = "$TEXT:$PANEL_INSET:$BORDER:$ACCENT:$currentMode"
            assistantMarkdownCache?.takeIf { assistantMarkdownAppearance == appearance }?.let { return it }
            return Markwon.builder(this)
                .usePlugin(object : AbstractMarkwonPlugin() {
                    override fun configureTheme(builder: MarkwonTheme.Builder) {
                        builder.linkColor(ACCENT)
                            .blockMargin(dp(if (currentMode == "claude-code") 8 else 12))
                            .blockQuoteColor(MUTED)
                            .blockQuoteWidth(dp(2))
                            .codeTextColor(TEXT)
                            .codeBlockTextColor(TEXT)
                            .codeBackgroundColor(colorWithAlpha(PANEL_INSET, .55f))
                            .codeBlockBackgroundColor(PANEL_INSET)
                            .codeBlockMargin(dp(9))
                            .headingBreakHeight(dp(4))
                    }
                })
                .usePlugin(TablePlugin.create { table ->
                    table.tableCellPadding(dp(7))
                        .tableBorderColor(BORDER)
                        .tableBorderWidth(dp(1))
                        .tableHeaderRowBackgroundColor(PANEL_INSET)
                        .tableOddRowBackgroundColor(PANEL)
                        .tableEvenRowBackgroundColor(PANEL_INSET)
                })
                .usePlugin(LinkifyPlugin.create(Linkify.WEB_URLS))
                .build().also { assistantMarkdownCache = it; assistantMarkdownAppearance = appearance }
        }

    private fun assistantMessageQuestions(item: JSONObject): List<MessageChoiceGroup> {
        val questions = item.optJSONArray("questions")
        if (questions != null) {
            val groups = (0 until questions.length()).mapNotNull { index ->
                val question = questions.optJSONObject(index) ?: return@mapNotNull null
                val title = question.optString("title").ifBlank { question.optString("question") }.trim()
                if (title.isEmpty()) return@mapNotNull null
                val options = question.optJSONArray("options") ?: JSONArray()
                val labels = mutableListOf<String>()
                val descriptions = mutableListOf<String>()
                for (optionIndex in 0 until options.length()) {
                    val option = options.opt(optionIndex)
                    val label = (if (option is JSONObject) option.optString("label") else option as? String).orEmpty().trim()
                    if (label.isEmpty()) continue
                    labels += label
                    descriptions += (option as? JSONObject)?.optString("description").orEmpty()
                }
                MessageChoiceGroup(title, labels, descriptions)
            }
            if (groups.isNotEmpty()) return groups
        }
        // Older backends retained the native tool-call ID but dropped questions.
        return if (item.optString("id").startsWith("call_")) MessageChoices.parsePrompt(messageText(item, "assistant"))
            else emptyList()
    }

    private fun isEditingAssistantAnswer(): Boolean {
        val nativeRequest = nativeRequestFocused
        if (nativeRequestFocusedField?.let { it.isAttachedToWindow && it.hasFocus() } == true && imeInsetVisible &&
            nativeRequest != null && nativeRequest.belongsTo(activeThreadId, currentMode) &&
            codexApprovals.isCurrent(nativeRequest) && !codexApprovals.isSubmitting(nativeRequest.key)) return true
        val harnessField = harnessQuestionFocusedField
        val harnessKey = harnessQuestionFocusedKey
        if (harnessField?.isAttachedToWindow == true && harnessField.hasFocus() && imeInsetVisible &&
            harnessQuestionFocusedConnection == connectionGeneration && harnessKey != null && harnessKey.threadId == activeThreadId &&
            harnessQuestions.request(harnessKey) != null && !harnessQuestions.isSubmitting(harnessKey)) return true
        val field = assistantChoiceFocusedField ?: return false
        return field.isAttachedToWindow && field.hasFocus() && imeInsetVisible &&
            assistantChoiceFocusedScope == draftStorageKey() &&
            assistantChoiceStates[assistantChoiceFocusedKey]?.delivery in setOf(ChoiceDelivery.READY, ChoiceDelivery.FAILED)
    }

    private fun questionCard(heading: String = "快速选择") = questionControls.questionCard(heading)


    private fun questionOption(option: String, description: String?, onClick: () -> Unit) =
        questionControls.questionOption(option, description, onClick)


    private fun updateQuestionOption(row: LinearLayout, check: ImageView, option: String, selected: Boolean, editable: Boolean) =
        questionControls.updateQuestionOption(row, check, option, selected, editable)


    private fun questionSubmitButton(title: String = "发送并继续") = questionControls.questionSubmitButton(title)


    private fun addNativeQuestionCard(threadId: String, box: LinearLayout) {
        val viewportWidth = messageScroll.width.takeIf { it > 0 } ?: resources.displayMetrics.widthPixels
        val maximumWidth = ((viewportWidth - messageScroll.paddingLeft - messageScroll.paddingRight - dp(4)) * .92f).toInt()
        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            tag = TAG_MESSAGE_DYNAMIC
            addView(assistantNameView(ChatEngines.fromThreadId(threadId)), widthWrap())
            addView(box, LinearLayout.LayoutParams(maximumWidth.coerceAtLeast(dp(120)), WRAP).apply {
                topMargin = dp(8); gravity = Gravity.CENTER_HORIZONTAL
            })
        }
        messageList.addView(column, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(7); bottomMargin = dp(7) })
    }

    private fun isAssistantQuestionCurrent(threadId: String, turnId: String, itemId: String): Boolean {
        if (activeThreadId != threadId) return false
        val turns = activeThread?.optJSONArray("turns") ?: return false
        val turn = turns.optJSONObject(turns.length() - 1) ?: return false
        if (turn.optString("id") != turnId) return false
        val items = turn.optJSONArray("items") ?: return false
        val questionIndex = (0 until items.length()).indexOfFirst { items.optJSONObject(it)?.optString("id") == itemId }
        return questionIndex >= 0 && (questionIndex + 1 until items.length()).none {
            normalizedType(items.optJSONObject(it)?.optString("type").orEmpty()) == "usermessage"
        }
    }

    private fun assistantChoiceCard(groups: List<MessageChoiceGroup>, key: String, maximumWidth: Int,
                                    restoreFocusGroup: Int?, turnId: String, itemId: String,
                                    currentQuestion: Boolean, asynchronous: Boolean): LinearLayout {
        val replyThreadId = activeThreadId.orEmpty()
        val replyConnection = connectionGeneration
        val replyScope = draftStorageKey()
        val state = assistantChoiceStates[key]?.takeIf { it.selected.size == groups.size && it.customAnswers.size == groups.size }
            ?: AssistantChoiceState(key, MutableList(groups.size) { -1 }, MutableList(groups.size) { "" })
                .also {
                    assistantChoiceStates[key] = it
                    if (assistantChoiceStates.size > 64) assistantChoiceStates.remove(assistantChoiceStates.keys.first())
                }
        val card = questionCard().apply { minimumWidth = maximumWidth }
        val optionRows = mutableListOf<List<Pair<LinearLayout, ImageView>>>()
        val customFields = mutableListOf<EditText>()
        val submitButton = questionSubmitButton()
        val notice = label("发送后 AI 会继续回复", 11, MUTED)

        fun updateSelection() {
            val canSubmit = currentQuestion && state.delivery in setOf(ChoiceDelivery.READY, ChoiceDelivery.FAILED)
            // Retry an uncertain delivery with the exact same payload/ID.
            val editable = canSubmit && state.pendingPayload == null
            optionRows.forEachIndexed { groupIndex, rows ->
                rows.forEachIndexed { optionIndex, (row, check) ->
                    val selected = state.selected[groupIndex] == optionIndex
                    updateQuestionOption(row, check, groups[groupIndex].options[optionIndex], selected, editable)
                }
            }
            customFields.forEachIndexed { index, field ->
                field.isEnabled = editable
                field.visibility = if (currentQuestion || state.customAnswers[index].isNotBlank()) View.VISIBLE else View.GONE
                field.background = rounded(PANEL, dp(7), if (state.selected[index] == -2) ACCENT else BORDER, dp(1))
            }
            submitButton.text = tr(if (state.delivery == ChoiceDelivery.SENDING) "正在发送答案…" else "发送并继续")
            submitButton.visibility = if (currentQuestion) View.VISIBLE else View.GONE
            submitButton.isEnabled = canSubmit && state.selected.indices.all { index ->
                state.selected[index] >= 0 || state.selected[index] == -2 && state.customAnswers[index].isNotBlank()
            }
            submitButton.alpha = if (submitButton.isEnabled) 1f else .5f
            submitButton.background = rounded(blendColors(PANEL_INSET, ACCENT, .17f), dp(7), ACCENT, dp(1))
            notice.text = tr(if (!currentQuestion && state.delivery == ChoiceDelivery.READY) "该问题已有后续消息" else when (state.delivery) {
                ChoiceDelivery.READY -> "发送后 AI 会继续回复"
                ChoiceDelivery.SENDING -> "正在发送答案…"
                ChoiceDelivery.SENT -> "答案已发送，AI 正在继续回复"
                ChoiceDelivery.QUEUED -> "答案已加入排队，等待发送"
                ChoiceDelivery.FAILED -> "发送失败，可重试"
            })
        }

        groups.forEachIndexed { groupIndex, group ->
            card.addView(label(group.question, 13, TEXT, true, translateUi = false).apply {
                setLineSpacing(dp(2).toFloat(), 1.15f)
            }, LinearLayout.LayoutParams(MATCH, WRAP).apply {
                topMargin = if (groupIndex == 0) 0 else dp(10)
                bottomMargin = dp(6)
            })
            val rows = mutableListOf<Pair<LinearLayout, ImageView>>()
            group.options.forEachIndexed { optionIndex, option ->
                val (row, check) = questionOption(option, group.descriptions.getOrNull(optionIndex)) {
                    if (!currentQuestion || state.pendingPayload != null ||
                        state.delivery !in setOf(ChoiceDelivery.READY, ChoiceDelivery.FAILED)) return@questionOption
                    val deselect = state.selected[groupIndex] == optionIndex
                    customFields.getOrNull(groupIndex)?.clearFocus()
                    customFields.getOrNull(groupIndex)?.setText("")
                    state.selected[groupIndex] = if (deselect) -1 else optionIndex
                    state.delivery = ChoiceDelivery.READY
                    updateSelection()
                }
                card.addView(row, LinearLayout.LayoutParams(MATCH, WRAP).apply { bottomMargin = dp(6) })
                rows += row to check
            }
            optionRows += rows
            val customField = editField(if (group.options.isEmpty()) "填写你的回答…" else "其他答案（没有合适选项时填写）", state.customAnswers[groupIndex],
                InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE).apply {
                minHeight = dp(40)
                maxLines = 4
                fun selectCustomAnswer() {
                    if (!currentQuestion || state.pendingPayload != null ||
                        state.delivery !in setOf(ChoiceDelivery.READY, ChoiceDelivery.FAILED)) return
                    state.selected[groupIndex] = -2
                    state.delivery = ChoiceDelivery.READY
                    updateSelection()
                }
                setOnClickListener { selectCustomAnswer() }
                setOnFocusChangeListener { _, hasFocus ->
                    if (hasFocus) {
                        selectCustomAnswer()
                        state.focusedGroup = groupIndex
                        state.cursorPosition = selectionStart
                        assistantChoiceFocusedField = this
                        assistantChoiceFocusedKey = key
                        assistantChoiceFocusedScope = replyScope
                    } else {
                        handler.post { if (!isEditingAssistantAnswer()) flushDeferredMessageRender() }
                    }
                }
                addTextChangedListener(SimpleTextWatcher { value ->
                    state.customAnswers[groupIndex] = value
                    state.cursorPosition = selectionStart
                    if (value.isNotBlank()) state.selected[groupIndex] = -2
                    else if (state.selected[groupIndex] == -2) state.selected[groupIndex] = -1
                    if (state.delivery == ChoiceDelivery.FAILED) state.delivery = ChoiceDelivery.READY
                    updateSelection()
                })
            }
            customFields += customField
            card.addView(customField, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(1) })
            if (restoreFocusGroup == groupIndex && state.focusedGroup == groupIndex) {
                customField.post {
                    if (assistantChoiceStates[key] === state && customField.isAttachedToWindow) {
                        customField.requestFocus()
                        customField.setSelection(state.cursorPosition.coerceIn(0, customField.text.length))
                    }
                }
            }
        }
        submitButton.setOnClickListener {
            if (!submitButton.isEnabled) return@setOnClickListener
            customFields.firstOrNull { it.hasFocus() }?.let { field ->
                android.view.inputmethod.BaseInputConnection.removeComposingSpans(field.text)
                (getSystemService(INPUT_METHOD_SERVICE) as? InputMethodManager)
                    ?.hideSoftInputFromWindow(field.windowToken, 0)
                field.clearFocus()
            }
            val reply = MessageChoices.formatReply(groups, state.selected, state.customAnswers)
            state.delivery = ChoiceDelivery.SENDING
            updateSelection()
            if (!sendAssistantChoiceReply(key, replyThreadId, turnId, itemId, replyConnection, reply, asynchronous) { delivered ->
                    state.delivery = when (delivered) {
                        true -> ChoiceDelivery.SENT
                        false -> ChoiceDelivery.QUEUED
                        null -> ChoiceDelivery.FAILED
                    }
                    if (assistantChoiceStates[key] === state && activeThreadId == replyThreadId &&
                        connectionGeneration == replyConnection) renderMessages(false)
                }) {
                state.delivery = ChoiceDelivery.READY
                updateSelection()
                notice.text = tr("问题已更新或正在编辑消息，请稍后重试")
            }
        }
        card.addView(submitButton, LinearLayout.LayoutParams(WRAP, WRAP).apply { topMargin = dp(10) })
        card.addView(notice, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(7) })
        updateSelection()
        return card
    }

    private fun sendAssistantChoiceReply(key: String, threadId: String, turnId: String, itemId: String,
                                        replyConnection: Long, reply: String, asynchronous: Boolean,
                                        onResult: (Boolean?) -> Unit): Boolean {
        val state = assistantChoiceStates[key] ?: return false
        if (replyConnection != connectionGeneration || !isAssistantQuestionCurrent(threadId, turnId, itemId) ||
            queueEditPending || queueEditItem != null || sendBusy ||
            !asynchronous && (running || isThreadRunning(activeThread ?: JSONObject()))) return false
        val scope = draftStorageKey()
        val payload = state.pendingPayload ?: queuedPayload(reply, UUID.randomUUID().toString(), emptyList())
            .also { state.pendingPayload = it }
        addPendingUserMessage(scope, payload, emptyList())
        submitPayload(threadId, payload, emptyList(), scope, connectionGeneration, endpoint, token, onResult,
            sendImmediately = asynchronous && ChatEngines.fromThreadId(threadId) != ChatEngines.ANTIGRAVITY)
        return true
    }

    private fun addAssistantTimeline(container: LinearLayout, message: JSONObject, maximumWidth: Int, hideMessageText: Boolean = false) {
        val timeline = message.optJSONArray("_activityTimeline") ?: return
        val pendingOperations = mutableListOf<JSONObject>()
        val turnId = message.optString("_turnId")
        val liveItemId = message.optString("_liveReplyItemId")
        val liveReply = liveReplyTexts[liveItemId]?.takeIf { !it.completed && liveReplyTurnId == turnId }
        val lastMessageIndex = (timeline.length() - 1 downTo 0).firstOrNull {
            timeline.optJSONObject(it)?.optString("type") == "message"
        }

        fun flushOperations() {
            if (pendingOperations.isEmpty()) return
            container.addView(operationLogView(turnId, pendingOperations.toList(), maximumWidth), LinearLayout.LayoutParams(WRAP, WRAP))
            pendingOperations.clear()
        }

        for (index in 0 until timeline.length()) {
            val block = timeline.optJSONObject(index) ?: continue
            when (block.optString("type")) {
                "message" -> {
                    flushOperations()
                    val text = block.optString("text")
                    if (text.isBlank() || hideMessageText) continue
                    val visible = liveReply?.visibleText?.drop(message.optInt("_liveReplyPrefixLength")).orEmpty()
                    if (index == lastMessageIndex && visible.isNotEmpty() && text.endsWith(visible)) {
                        val previous = text.dropLast(visible.length)
                        if (previous.isNotBlank()) addAssistantMarkdown(container, previous, maximumWidth)
                        val formatter = LiveReplyDisplayFormatter()
                        val view = selectableMarkdownText(maximumWidth).apply { setText(formatter.append(visible)) }
                        container.addView(view, LinearLayout.LayoutParams(WRAP, WRAP))
                        liveReplyView = view
                        liveReplyViewItemId = liveItemId
                        liveReplyDisplayFormatter = formatter
                    } else addAssistantMarkdown(container, text, maximumWidth)
                }
                "operation" -> block.optJSONObject("item")?.let { operation ->
                    pendingOperations.add(operation)
                }
            }
        }
        flushOperations()
    }

    private fun harnessRunDetailsView(turnId: String, metrics: HarnessRunMetrics): LinearLayout {
        val key = listOf(activeConnectionId, activeThreadId.orEmpty(), turnId).joinToString("\u0000")
        return HarnessTurnDetails(nativeChatUi).create(key, metrics, expandedHarnessMetricsIds,
            if (appLanguage == "en") Locale.US else Locale.SIMPLIFIED_CHINESE) { header, toggle ->
            val scroll = messageScroll
            val previousY = scroll.scrollY
            followMessageBottom = false
            imeFollowMessageBottom = false
            pendingInitialBottomThreadId = null
            messageRenderScrollGeneration++
            val touchGeneration = ++messageScrollTouchGeneration
            toggle()
            scroll.post {
                if (header.isAttachedToWindow && messageScroll === scroll && messageScrollTouchGeneration == touchGeneration) {
                    scroll.scrollTo(scroll.scrollX, previousY)
                    updateScrollToBottomButton()
                }
            }
        }
    }


    private fun addOperationLog(turnId: String, operations: List<JSONObject>) {
        val viewportWidth = messageScroll.width.takeIf { it > 0 } ?: root.width.takeIf { it > 0 } ?: resources.displayMetrics.widthPixels
        val maxWidth = (viewportWidth - messageScroll.paddingLeft - messageScroll.paddingRight - dp(8)).coerceAtLeast(dp(160))
        messageList.addView(operationLogView(turnId, operations, maxWidth).apply {
            tag = "$TAG_MESSAGE_TURN_PREFIX$turnId"
        }, widthWrap())
    }

    private fun operationDisplayPath(operation: JSONObject): String? {
        val path = operationPaths(operation).firstOrNull() ?: run {
            val command = operation.optString("command")
            if (!VIEW_COMMAND_PATTERN.containsMatchIn(command)) null else
                Regex("(?:^|\\s)(?:cat|sed|head|tail)\\s+(?:-n\\s+['\"]?[^'\"\\s]+['\"]?\\s+)?['\"]?([^'\"\\s;|]+)")
                    .find(command)?.groupValues?.getOrNull(1)?.takeUnless { it.startsWith("-") }
        }
        return path?.substringAfterLast('/')?.takeIf { it.isNotBlank() }
    }

    private fun clearLiveActivity() {
        liveActivityItem = null
        liveActivityItemCompleted = false
        liveActivityTurnId = null
        liveActivityLabel = null
    }

    private fun inlineFileChangeView(entry: FileChangeEntry, compact: Boolean = false) =
        fileChangesCard.inlineFileChangeView(entry, compact)


    private fun operationLogView(turnId: String, operations: List<JSONObject>, maximumWidth: Int): LinearLayout {
        val entries = operations.map { operation ->
            ActivityTimelineContent.Entry(operation.optString("_activityIndex").takeIf { it.isNotBlank() }
                ?: operation.optString("id").takeIf { it.isNotBlank() } ?: "empty",
                normalizedOperationStatus(operation), if (isRemoteTerminalOperation(operation)) operation.optString("terminalOutput") else "") {
                val paths = operationPaths(operation)
                val files = if (normalizedType(operation.optString("type")) == "filechange") parseFileChanges(operation.opt("changes")) else emptyList()
                ActivityTimelineContent.Details(operationLabel(operation), if (files.isNotEmpty()) "" else operationDetail(operation, paths),
                    paths, paths.firstOrNull()?.let(::isWorkspaceImagePath) == true, files)
            }
        }
        return ActivityTimelineContent(nativeChatUi, expandedOperationIds, revealedTerminalOutputLogIds, operationPageIndexes,
            OPERATION_LOG_PAGE_SIZE, fileChangesCard, ::codexBrandAccent, { showFilePreview(it, null) }).create(turnId, entries, maximumWidth)
    }



    private fun normalizedOperationStatus(operation: JSONObject): String {
        val status = operation.optString("status").replace("-", "").replace("_", "").lowercase(Locale.ROOT)
        return when (status) {
            "inprogress", "running", "started" -> "running"
            "failed", "error" -> "failed"
            "interrupted", "cancelled", "canceled", "declined" -> "stopped"
            else -> "completed"
        }
    }

    private fun operationLabel(operation: JSONObject): String {
        val type = normalizedType(operation.optString("type"))
        if (isRemoteTerminalOperation(operation)) {
            val tool = listOf(operation.optString("tool"), operation.optString("name"))
                .joinToString(" ").lowercase(Locale.ROOT)
            return when {
                "interrupt_command" in tool -> "中断远端命令"
                "read_terminal" in tool -> "读取远端终端"
                else -> "在远端终端执行"
            }
        }
        if (type == "commandexecution") {
            val command = operation.optString("command")
            return when {
                SEARCH_COMMAND_PATTERN.containsMatchIn(command) -> "搜索文件"
                VIEW_COMMAND_PATTERN.containsMatchIn(command) -> "查看文件"
                else -> "执行命令"
            }
        }
        if (type in setOf("mcptoolcall", "dynamictoolcall", "collabagenttoolcall")) {
            val toolType = listOf(operation.optString("server"), operation.optString("tool"), operation.optString("name"))
                .filter(String::isNotBlank)
                .joinToString(" ")
            return when {
                SEARCH_TOOL_PATTERN.containsMatchIn(toolType) -> "搜索文件"
                FILE_TOOL_PATTERN.containsMatchIn(toolType) && !SKILL_TOOL_PATTERN.containsMatchIn(toolType) -> "查看文件"
                SKILL_TOOL_PATTERN.containsMatchIn(toolType) -> "读取技能"
                type == "collabagenttoolcall" -> "运行子任务"
                type == "mcptoolcall" -> "调用 MCP 工具"
                else -> "调用工具"
            }
        }
        return when (type) {
            "filechange" -> "修改文件"
            "subagentactivity" -> "运行子任务"
            "websearch" -> "搜索资料"
            "imageview" -> "查看图片"
            "imagegeneration" -> "生成图片"
            "reasoning" -> "思考"
            "plan" -> "整理计划"
            "agentmessage" -> "生成回复"
            else -> operation.optString("description").ifBlank { "处理任务" }
        }
    }

    private fun operationDetail(operation: JSONObject, knownPaths: List<String>? = null): String {
        val type = normalizedType(operation.optString("type"))
        val raw = if (isRemoteTerminalOperation(operation) && operation.optString("terminalCommand").isNotBlank()) {
            operation.optString("terminalCommand")
        } else when (type) {
            "commandexecution" -> operation.optString("command")
            "websearch" -> operation.optString("query")
            "filechange" -> (knownPaths ?: operationPaths(operation)).take(3).joinToString("、")
            else -> listOf(operation.optString("server"), operation.optString("tool"), operation.optString("name"), operation.optString("path"))
                .firstOrNull { it.isNotBlank() }.orEmpty()
        }
        return raw.replace(CONTROL_CHARACTER_PATTERN, " ")
            .replace(WHITESPACE_PATTERN, " ")
            .trim()
            .let { if (it.length > 120) it.take(119) + "…" else it }
    }

    private fun isRemoteTerminalOperation(operation: JSONObject): Boolean =
        normalizedType(operation.optString("type")) in setOf("mcptoolcall", "dynamictoolcall", "collabagenttoolcall") &&
            listOf(operation.optString("server"), operation.optString("tool"), operation.optString("name"))
                .any {
                    val tool = it.lowercase(Locale.ROOT)
                    "devwisp_terminal" in tool || "code_remote_terminal" in tool
                }

    private fun operationPaths(value: Any?, depth: Int = 0, output: LinkedHashSet<String> = linkedSetOf()): List<String> {
        if (depth > 4 || value == null || output.size >= 8) return output.toList()
        when (value) {
            is JSONObject -> {
                val keys = value.keys()
                while (keys.hasNext() && output.size < 8) {
                    val key = keys.next()
                    val entry = value.opt(key)
                    if (key.lowercase(Locale.ROOT) in OPERATION_PATH_KEYS && entry is String && entry.isNotBlank()) {
                        output += entry.trim()
                    } else if (entry is JSONObject || entry is JSONArray) operationPaths(entry, depth + 1, output)
                }
            }
            is JSONArray -> for (index in 0 until value.length()) operationPaths(value.opt(index), depth + 1, output)
        }
        return output.toList()
    }

    private fun parseUserMessageText(rawText: String): ParsedUserMessageText {
        val attachments = mutableListOf<TextDocumentAttachmentPreview>()
        val visibleText = USER_DOCUMENT_ATTACHMENT_PATTERN.replace(rawText) { match ->
            attachments += TextDocumentAttachmentPreview(
                name = match.groupValues[1].trim(),
                content = match.groupValues[2],
                characterCount = match.groupValues[2].length,
            )
            ""
        }.replace(USER_MESSAGE_EXTRA_NEWLINES_PATTERN, "\n\n").trim()
        return ParsedUserMessageText(visibleText, attachments)
    }

    private fun addTextDocumentAttachmentCards(
        container: LinearLayout,
        attachments: List<TextDocumentAttachmentPreview>,
        maximumBubbleWidth: Int,
    ) {
        if (attachments.isEmpty()) return
        val maximumCardWidth = (maximumBubbleWidth - container.paddingLeft - container.paddingRight).coerceAtLeast(dp(120))
        attachments.forEach { attachment ->
            val horizontalPadding = dp(if (pixelTheme) 8 else 10)
            val iconSize = dp(23)
            val iconGap = dp(8)
            val infoMaxWidth = (maximumCardWidth - horizontalPadding * 2 - iconSize - iconGap).coerceAtLeast(dp(64))
            val characterLabel = "${java.text.NumberFormat.getIntegerInstance(Locale.CHINA).format(attachment.characterCount)} 个字符"
            val title = label(attachment.name, 12, TEXT, bold = true, translateUi = false).apply {
                maxLines = 1
                ellipsize = android.text.TextUtils.TruncateAt.END
                maxWidth = infoMaxWidth
            }
            val detail = label(characterLabel, 10, MUTED, translateUi = false).apply {
                maxLines = 1
                ellipsize = android.text.TextUtils.TruncateAt.END
                maxWidth = infoMaxWidth
            }
            val desiredInfoWidth = max(title.paint.measureText(attachment.name).toInt(), detail.paint.measureText(characterLabel).toInt())
                .coerceAtMost(infoMaxWidth)
            val cardWidth = (horizontalPadding * 2 + iconSize + iconGap + desiredInfoWidth).coerceAtMost(maximumCardWidth)
            val card = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(horizontalPadding, dp(7), horizontalPadding, dp(7))
                isClickable = true
                isFocusable = true
                contentDescription = "打开文档 ${attachment.name}"
                foreground = lollipopRipple()
                setOnClickListener { showTextDocumentPreview(attachment) }
                background = if (pixelTheme) pixelFrameBackground(R.drawable.pixel_frame_square, PANEL_INSET)
                    else rounded(PANEL_INSET, dp(if (retroTheme) 4 else 8), BORDER, dp(1))
            }
            card.addView(ImageView(this).apply {
                setPixelAwareImageResource(fileDisplayIconResource(attachment.name))
                scaleType = ImageView.ScaleType.FIT_CENTER
                if (!retroTheme) imageTintList = null
            }, LinearLayout.LayoutParams(iconSize, iconSize).apply { rightMargin = iconGap })
            card.addView(LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                gravity = Gravity.CENTER_VERTICAL
                addView(title, LinearLayout.LayoutParams(desiredInfoWidth, WRAP))
                addView(detail, LinearLayout.LayoutParams(desiredInfoWidth, WRAP).apply { topMargin = dp(1) })
            }, LinearLayout.LayoutParams(desiredInfoWidth, WRAP))
            container.addView(card, LinearLayout.LayoutParams(cardWidth, WRAP).apply {
                topMargin = dp(5)
            })
        }
    }

    private fun showTextDocumentPreview(attachment: TextDocumentAttachmentPreview) {
        val dialog = Dialog(this)
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE)
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(if (retroTheme) 0 else dp(12), if (retroTheme) 0 else dp(9), if (retroTheme) 0 else dp(12), dp(8))
            background = rounded(OPAQUE_PANEL, dp(14), BORDER, dp(1))
        }
        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            if (retroTheme) {
                setPadding(dp(12), 0, dp(4), 0)
                background = lollipopActionBarBackground()
            }
        }
        header.addView(ImageView(this).apply {
            setPixelAwareImageResource(fileDisplayIconResource(attachment.name))
            contentDescription = fileGlyph(attachment.name)
        }, LinearLayout.LayoutParams(dp(22), dp(22)).apply { rightMargin = dp(8) })
        header.addView(label(attachment.name, if (retroTheme) 17 else 14, if (retroTheme) ANDROID1_TITLE_TEXT else TEXT, true, translateUi = false).apply {
            maxLines = 1
            ellipsize = android.text.TextUtils.TruncateAt.MIDDLE
        }, LinearLayout.LayoutParams(0, dp(42), 1f))
        header.addView(iconButton("close", "关闭文档预览") { dialog.dismiss() }.apply {
            if (retroTheme) {
                imageTintList = null
                background = android1SegmentButtonBackground()
            }
        }, LinearLayout.LayoutParams(dp(if (retroTheme) 48 else 32), dp(if (retroTheme) 48 else 32)))
        layout.addView(header, LinearLayout.LayoutParams(MATCH, if (retroTheme) dp(48) else WRAP))
        layout.addView(label("${java.text.NumberFormat.getIntegerInstance(Locale.CHINA).format(attachment.characterCount)} 个字符", 10, MUTED, translateUi = false).apply {
            setPadding(dp(4), dp(2), dp(4), dp(5))
        }, LinearLayout.LayoutParams(MATCH, WRAP))
        val markdownContent = label("", 14, TEXT, translateUi = false).apply {
            setTextIsSelectable(true)
            setLineSpacing(dp(3).toFloat(), 1.3f)
            typeface = themedTypeface()
            setHorizontallyScrolling(false)
            breakStrategy = android.text.Layout.BREAK_STRATEGY_SIMPLE
            hyphenationFrequency = android.text.Layout.HYPHENATION_FREQUENCY_NONE
            setPadding(dp(5), dp(7), dp(5), dp(12))
        }
        val pages = TextPreviewPages(attachment.content)
        fun showPage(index: Int) {
            val page = pages.page(index)
            if (page.isBlank()) markdownContent.text = tr("此文档没有可预览的文本")
            else if (pages.count > 1) markdownContent.text = page
            else {
                assistantMarkdown.setMarkdown(markdownContent, displayLocalInstallerPaths(page))
                enableChatLinkClicks(markdownContent)
            }
        }
        showPage(0)
        val scroll = ScrollView(this).apply {
            isVerticalScrollBarEnabled = false
            overScrollMode = View.OVER_SCROLL_NEVER
            addView(markdownContent, FrameLayout.LayoutParams(MATCH, WRAP))
        }
        if (pages.count > 1) {
            var pageIndex = 0
            val position = label("1 / ${pages.count}", 11, MUTED, translateUi = false).apply { gravity = Gravity.CENTER }
            val previous = iconButton("chevron_left", "上一页") {}
            val next = iconButton("chevron_right", "下一页") {}
            fun updatePage() {
                showPage(pageIndex)
                position.text = "${pageIndex + 1} / ${pages.count}"
                previous.isEnabled = pageIndex > 0
                next.isEnabled = pageIndex < pages.count - 1
                previous.alpha = if (previous.isEnabled) 1f else .4f
                next.alpha = if (next.isEnabled) 1f else .4f
                scroll.scrollTo(0, 0)
            }
            previous.setOnClickListener { if (pageIndex > 0) { pageIndex--; updatePage() } }
            next.setOnClickListener { if (pageIndex < pages.count - 1) { pageIndex++; updatePage() } }
            layout.addView(LinearLayout(this).apply {
                gravity = Gravity.CENTER_VERTICAL
                addView(previous, LinearLayout.LayoutParams(dp(44), dp(44)))
                addView(position, LinearLayout.LayoutParams(0, dp(44), 1f))
                addView(next, LinearLayout.LayoutParams(dp(44), dp(44)))
            }, LinearLayout.LayoutParams(MATCH, WRAP))
            updatePage()
        }
        layout.addView(scroll, LinearLayout.LayoutParams(MATCH, 0, 1f).apply { topMargin = dp(3) })
        dialog.setContentView(layout)
        dialog.window?.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN)
        dialog.show()
        dialog.window?.apply {
            setBackgroundDrawableResource(android.R.color.transparent)
            setLayout(MATCH, (resources.displayMetrics.heightPixels * .88f).toInt())
            setGravity(Gravity.BOTTOM)
        }
    }

    private fun addMessageImages(container: LinearLayout, item: JSONObject, maxBubbleWidth: Int) {
        val content = item.optJSONArray("content") ?: return
        val imageWidth = (maxBubbleWidth - container.paddingLeft - container.paddingRight).coerceAtLeast(dp(120))
        val gallery = mutableListOf<ImagePreviewEntry>()
        val requestEndpoint = endpoint
        val requestToken = token
        val cwd = activeThread?.optString("cwd")?.takeIf { it.isNotBlank() && it != "null" }
        val maximumDimension = fullImagePreviewMaximumDimension()
        for (index in 0 until content.length()) {
            val part = content.optJSONObject(index) ?: continue
            val type = normalizedType(part.optString("type"))
            val name = part.optString("name")
            val dataValue = if (type == "image") part.optString("image_url") else if (type == "localimage") part.optString("data") else ""
            val data = dataValue.substringAfter("base64,", dataValue)
            if (data.isBlank()) {
                if (type == "localimage") {
                    part.optString("path").takeIf { it.isNotBlank() && it != "null" }?.let { path ->
                        val requestPath = workspaceImageRequestPath(cwd, path)
                        val cacheKey = "path:$requestEndpoint:${cwd.orEmpty()}:$requestPath"
                        val query = buildString {
                            append("?path=${Uri.encode(requestPath)}")
                            if (!cwd.isNullOrBlank()) append("&cwd=${Uri.encode(cwd)}")
                        }
                        val galleryIndex = gallery.size
                        gallery += ImagePreviewEntry(name, { messageImageCache.get(cacheKey) }) { cancellation ->
                            val response = RemoteApi(requestEndpoint, requestToken, cancellation)
                                .get("/api/v1/codex/workspace/image$query")
                            cancellation.throwIfCancelled()
                            decodeBase64Image(response.optString("data"), maximumDimension)
                        }
                        addRemoteMessageImage(container, path, imageWidth) {
                            showImageGallery(gallery, galleryIndex)
                        }
                    }
                }
                continue
            }
            if (data.length > MAX_INLINE_IMAGE_BASE64_CHARS) {
                container.addView(label("图片过大，已跳过内嵌预览", 11, WARNING).apply {
                    setPadding(0, dp(5), 0, dp(3))
                }, widthWrap())
                continue
            }
            try {
                val cacheKey = "${item.optString("id")}:$index:${data.length}:${data.take(48).hashCode()}"
                val bitmap = messageImageCache.get(cacheKey) ?: run {
                    val bytes = android.util.Base64.decode(data, android.util.Base64.DEFAULT)
                    decodeSampledBitmap(bytes, MESSAGE_IMAGE_THUMBNAIL_MAX_DIMENSION)?.also { messageImageCache.put(cacheKey, it) }
                } ?: continue
                val galleryIndex = gallery.size
                gallery += ImagePreviewEntry(name, { messageImageCache.get(cacheKey) }) { cancellation ->
                    cancellation.throwIfCancelled()
                    decodeBase64Image(data, maximumDimension)
                }
                val image = ImageView(this).apply {
                    setImageBitmap(bitmap)
                    scaleType = ImageView.ScaleType.CENTER_CROP
                    background = rounded(USER_BUBBLE, dp(8))
                    contentDescription = name.ifBlank { tr("图片") }
                    setOnClickListener { showImageGallery(gallery, galleryIndex) }
                }
                container.addView(image, LinearLayout.LayoutParams(imageWidth, dp(190)).apply { topMargin = dp(5) })
            } catch (_: IllegalArgumentException) { }
            catch (_: OutOfMemoryError) { messageImageCache.evictAll() }
        }
    }

    private fun addRemoteMessageImage(container: LinearLayout, path: String, imageWidth: Int, onPreview: () -> Unit) {
        val cwd = activeThread?.optString("cwd")?.takeIf { it.isNotBlank() && it != "null" }
        val requestPath = workspaceImageRequestPath(cwd, path)
        val requestEndpoint = endpoint
        val requestToken = token
        val cacheKey = "path:$requestEndpoint:${cwd.orEmpty()}:$requestPath"
        val holder = FrameLayout(this).apply {
            background = rounded(USER_BUBBLE, dp(8))
            clipToOutline = true
        }
        val image = ImageView(this).apply {
            scaleType = ImageView.ScaleType.CENTER_CROP
            visibility = View.INVISIBLE
        }
        holder.addView(image, FrameLayout.LayoutParams(MATCH, MATCH))
        val progress = LevelBarsView(this, MUTED)
        holder.addView(progress, FrameLayout.LayoutParams(dp(24), dp(24), Gravity.CENTER))
        container.addView(holder, LinearLayout.LayoutParams(imageWidth, dp(190)).apply { topMargin = dp(5) })
        var failureView: View? = null

        fun display(bitmap: Bitmap) {
            image.setImageBitmap(bitmap)
            image.visibility = View.VISIBLE
            progress.visibility = View.GONE
            image.setOnClickListener { onPreview() }
        }

        messageImageCache.get(cacheKey)?.let {
            display(it)
            return
        }
        lateinit var loadImage: () -> Unit
        loadImage = {
            failureView?.let(holder::removeView)
            failureView = null
            progress.visibility = View.VISIBLE
            io.execute {
                try {
                    val query = buildString {
                        append("?path=${Uri.encode(requestPath)}")
                        if (!cwd.isNullOrBlank()) append("&cwd=${Uri.encode(cwd)}")
                    }
                    val response = RemoteApi(requestEndpoint, requestToken).get("/api/v1/codex/workspace/image$query")
                    val encoded = response.optString("data")
                    if (encoded.isBlank() || encoded.length > MAX_FILE_PREVIEW_BASE64_CHARS) throw IOException("图片过大")
                    val bitmap = decodeSampledBitmap(android.util.Base64.decode(encoded, android.util.Base64.DEFAULT), MESSAGE_IMAGE_THUMBNAIL_MAX_DIMENSION)
                        ?: throw IOException("图片内容无法解析")
                    messageImageCache.put(cacheKey, bitmap)
                    handler.post { if (holder.isAttachedToWindow) display(bitmap) }
                } catch (error: Exception) {
                    handler.post {
                        if (!holder.isAttachedToWindow) return@post
                        progress.visibility = View.GONE
                        failureView = LinearLayout(this).apply {
                            orientation = LinearLayout.VERTICAL
                            gravity = Gravity.CENTER
                            addView(label("图片无法加载", 11, MUTED).apply { gravity = Gravity.CENTER }, widthWrap())
                            addView(label("点按重试 · ${error.message ?: ""}", 10, ACCENT).apply {
                                gravity = Gravity.CENTER
                                setOnClickListener { loadImage() }
                            }, widthWrap())
                        }
                        holder.addView(failureView, FrameLayout.LayoutParams(MATCH, MATCH))
                    }
                } catch (_: OutOfMemoryError) {
                    messageImageCache.evictAll()
                    handler.post { if (holder.isAttachedToWindow) progress.visibility = View.GONE }
                }
            }
        }
        loadImage()
    }

    private fun decodeSampledBitmap(bytes: ByteArray, maximumDimension: Int): Bitmap? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return decodeImageDecoderSampled(bytes, maximumDimension)
        val sourceMaximumDimension = maxOf(bounds.outWidth, bounds.outHeight)
        val targetFloor = (maximumDimension * 0.8f).toInt().coerceAtLeast(1)
        var sampleSize = 1
        while (sampleSize <= 512 && sourceMaximumDimension / (sampleSize * 2) >= targetFloor) {
            sampleSize *= 2
        }
        return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply {
            inSampleSize = sampleSize
            inPreferredConfig = Bitmap.Config.ARGB_8888
        }) ?: decodeImageDecoderSampled(bytes, maximumDimension)
    }

    private fun decodeImageDecoderSampled(bytes: ByteArray, maximumDimension: Int): Bitmap? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return null
        return runCatching {
            val source = android.graphics.ImageDecoder.createSource(java.nio.ByteBuffer.wrap(bytes))
            android.graphics.ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
                val sourceMaximum = maxOf(info.size.width, info.size.height)
                val sample = (sourceMaximum / maximumDimension.coerceAtLeast(1)).coerceAtLeast(1)
                decoder.setTargetSampleSize(sample)
                decoder.allocator = android.graphics.ImageDecoder.ALLOCATOR_SOFTWARE
            }
        }.getOrNull()
    }

    private fun naturalTextBlockWidth(textView: TextView, value: String, maxWidth: Int): Int {
        if (value.isEmpty()) return dp(1).coerceAtMost(maxWidth)
        val layout = StaticLayout.Builder.obtain(value, 0, value.length, textView.paint, maxWidth)
            .setAlignment(Layout.Alignment.ALIGN_NORMAL)
            .setTextDirection(TextDirectionHeuristics.FIRSTSTRONG_LTR)
            .setBreakStrategy(Layout.BREAK_STRATEGY_SIMPLE)
            .setHyphenationFrequency(Layout.HYPHENATION_FREQUENCY_NONE)
            .build()
        val widestLine = (0 until layout.lineCount).maxOfOrNull { layout.getLineWidth(it) } ?: 0f
        return ceil(widestLine.toDouble()).toInt().coerceIn(dp(1), maxWidth)
    }

    private data class ImagePreviewEntry(
        val name: String,
        val placeholder: () -> Bitmap?,
        val loadBitmap: (RemoteApiCancellation) -> Bitmap?,
    )

    private fun attachmentImageEntry(file: JSONObject): ImagePreviewEntry {
        // Capture strings, not mutable draft/queue JSON, so a gallery cannot change targets underneath a load.
        val name = file.optString("name")
        val encoded = file.optString("data")
        val cacheKey = "attachment:$name:${encoded.length}:${encoded.take(40).hashCode()}"
        val maximumDimension = fullImagePreviewMaximumDimension()
        return ImagePreviewEntry(name, { messageImageCache.get(cacheKey) }) { cancellation ->
            cancellation.throwIfCancelled()
            decodeBase64Image(encoded, maximumDimension)
        }
    }

    private fun showImageGallery(entries: List<ImagePreviewEntry>, initialIndex: Int) {
        if (initialIndex !in entries.indices || isFinishing || isDestroyed) return
        imagePreviewDialog?.dismiss()
        parkActivityInputFocus()
        val images = entries.toList()
        val scope = draftStorageKey()
        val connection = connectionGeneration
        val closed = java.util.concurrent.atomic.AtomicBoolean(false)
        val dialog = Dialog(this)
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE)
        var selected = initialIndex
        var requestVersion = 0L
        var cancellation: RemoteApiCancellation? = null
        var task: java.util.concurrent.Future<*>? = null
        lateinit var gallery: ImageGalleryView

        fun loadCurrent() {
            if (connection != connectionGeneration || scope != draftStorageKey()) {
                dialog.dismiss()
                return
            }
            cancellation?.cancel()
            task?.cancel(false)
            val version = ++requestVersion
            val request = RemoteApiCancellation().also { cancellation = it }
            val entry = images[selected]
            val placeholder = entry.placeholder()?.takeUnless { it.isRecycled }
            gallery.loading(selected, entry.name, placeholder)
            task = io.submit {
                if (request.isCancelled || closed.get()) return@submit
                val bitmap = try {
                    entry.loadBitmap(request)
                } catch (_: Exception) {
                    null
                } catch (_: OutOfMemoryError) {
                    messageImageCache.evictAll()
                    null
                }
                fun discard() { if (bitmap !== placeholder) bitmap?.recycle() }
                if (request.isCancelled || closed.get()) {
                    discard()
                    return@submit
                }
                handler.post {
                    if (closed.get() || version != requestVersion || !dialog.isShowing) {
                        discard()
                    } else if (connection != connectionGeneration || scope != draftStorageKey() || isDestroyed) {
                        discard()
                        dialog.dismiss()
                    } else gallery.loaded(bitmap)
                }
            }
        }

        fun move(delta: Int) {
            val next = selected + delta
            if (next !in images.indices) return
            selected = next
            loadCurrent()
        }

        gallery = ImageGalleryView(nativeChatUi, images.size, { move(-1) }, { move(1) },
            { loadCurrent() }, { dialog.dismiss() }).apply {
            background = rounded(OPAQUE_PANEL, dp(14), BORDER, dp(1))
        }
        dialog.setContentView(gallery)
        dialog.setOnDismissListener {
            closed.set(true)
            requestVersion++
            cancellation?.cancel()
            task?.cancel(false)
            gallery.clear()
            if (imagePreviewDialog === dialog) imagePreviewDialog = null
        }
        dialog.window?.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN)
        imagePreviewDialog = dialog
        dialog.show()
        gallery.requestFocus()
        dialog.window?.apply {
            setBackgroundDrawableResource(android.R.color.transparent)
            setLayout(MATCH, (resources.displayMetrics.heightPixels * .82f).toInt())
            setGravity(Gravity.CENTER)
        }
        loadCurrent()
    }

    private fun decodeBase64Image(encodedData: String, maximumDimension: Int): Bitmap? {
        val encoded = encodedData.substringAfter("base64,", encodedData)
        if (encoded.isBlank() || encoded.length > MAX_FILE_PREVIEW_BASE64_CHARS) throw IOException("图片数据过大或为空")
        val bytes = android.util.Base64.decode(encoded, android.util.Base64.DEFAULT)
        return decodeSampledBitmap(bytes, maximumDimension) ?: throw IOException("图片内容无法解析")
    }

    private fun fullImagePreviewMaximumDimension(): Int =
        maxOf(resources.displayMetrics.widthPixels, resources.displayMetrics.heightPixels)
            .coerceAtLeast(MESSAGE_IMAGE_THUMBNAIL_MAX_DIMENSION)
            .coerceAtMost(MAX_FULL_IMAGE_PREVIEW_DIMENSION)

    private fun fileChangesForTurn(turnId: String, turn: JSONObject?, thread: JSONObject?): List<FileChangeEntry> {
        val threadId = (thread?.opt("id") as? String)?.takeIf { it.isNotBlank() } ?: activeThreadId
        return if (threadId == null) FileChanges.merge(FileChanges.history(turnId, turn, thread))
            else threadFileChanges.entries(threadId, turnId, turn, thread)
    }

    private fun parseFileChanges(value: Any?): List<FileChangeEntry> = FileChanges.parse(value)

    private fun currentRunningTurnId(): String? {
        if (!running) return null
        val threadId = activeThreadId ?: return null
        pendingLiveTurnIds[threadId]?.takeIf(String::isNotBlank)?.let { return it }
        val liveId = liveActivityTurnId?.takeIf(String::isNotBlank)
        val turns = activeThread?.optJSONArray("turns")
        val lastTurn = turns?.optJSONObject(turns.length() - 1)
        val status = lastTurn?.optString("status")?.lowercase(Locale.ROOT)
        val historyRunningId = lastTurn?.optString("id")?.takeIf {
            it.isNotBlank() && status in setOf("inprogress", "running", "active", "started")
        }
        return historyRunningId ?: liveId
    }

    private fun touchesComposerFileChanges(view: View, event: MotionEvent): Boolean {
        if (!view.isShown) return false
        val location = IntArray(2)
        view.getLocationOnScreen(location)
        return event.rawX >= location[0] && event.rawX < location[0] + view.width &&
            event.rawY >= location[1] && event.rawY < location[1] + view.height
    }

    private fun dismissComposerFileChanges() {
        expandedComposerFileChangesTurnId = null
        if (::composerFileChangesPopover.isInitialized) composerFileChangesPopover.visibility = View.GONE
        composerFileChangesChevron?.setPixelAwareImageResource(iconResource("chevron_down"))
    }

    private fun positionComposerFileChanges() {
        if (!::composerFileChanges.isInitialized || !::composerSurface.isInitialized ||
            composerSurface.width == 0 || root.height == 0) return
        val safeWidth = (composerSurface.width - systemInsetLeft - systemInsetRight).coerceAtLeast(0)
        val width = (safeWidth * .8f).roundToInt()
        val left = systemInsetLeft + (safeWidth - width) / 2
        val right = composerSurface.width - left - width
        val summaryParams = composerFileChanges.layoutParams as LinearLayout.LayoutParams
        if (summaryParams.width != width || summaryParams.leftMargin != left || summaryParams.rightMargin != right ||
            summaryParams.gravity != Gravity.LEFT) {
            summaryParams.width = width
            summaryParams.leftMargin = left
            summaryParams.rightMargin = right
            summaryParams.gravity = Gravity.LEFT
            composerFileChanges.layoutParams = summaryParams
        }
        if (!::composerFileChangesPopover.isInitialized || expandedComposerFileChangesTurnId == null ||
            composerFileChanges.visibility != View.VISIBLE) return
        val rootLocation = IntArray(2)
        val summaryLocation = IntArray(2)
        val inputLocation = IntArray(2)
        root.getLocationInWindow(rootLocation)
        composerFileChanges.getLocationInWindow(summaryLocation)
        composerSurface.getLocationInWindow(inputLocation)
        val bottom = summaryLocation[1] - rootLocation[1] - dp(6)
        val headerLocation = IntArray(2)
        headerView.getLocationInWindow(headerLocation)
        val top = (headerLocation[1] - rootLocation[1] + headerView.height + dp(8)).coerceAtLeast(systemInsetTop + dp(8))
        val available = (bottom - top).coerceAtLeast(0)
        if (available == 0 || width == 0) {
            composerFileChangesPopover.visibility = View.INVISIBLE
            return
        }
        composerFileChangesPopover.visibility = View.VISIBLE
        val contentWidth = (width - composerFileChangesPopover.paddingLeft - composerFileChangesPopover.paddingRight).coerceAtLeast(0)
        val panelPadding = composerFileChangesPopover.paddingTop + composerFileChangesPopover.paddingBottom
        composerFileChangesPopover.getChildAt(0)?.let { heading ->
            heading.measure(View.MeasureSpec.makeMeasureSpec(contentWidth, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(available, View.MeasureSpec.AT_MOST))
            composerFileChangesDetails?.let { details ->
                val limit = min(dp(110), (available - heading.measuredHeight - panelPadding).coerceAtLeast(0))
                details.measure(View.MeasureSpec.makeMeasureSpec(contentWidth, View.MeasureSpec.EXACTLY),
                    View.MeasureSpec.makeMeasureSpec(limit, View.MeasureSpec.AT_MOST))
                if (details.layoutParams.height != details.measuredHeight) {
                    details.layoutParams = details.layoutParams.apply { height = details.measuredHeight }
                }
            }
        }
        composerFileChangesPopover.measure(
            View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(available, View.MeasureSpec.AT_MOST),
        )
        val height = composerFileChangesPopover.measuredHeight
        val params = composerFileChangesPopover.layoutParams as FrameLayout.LayoutParams
        if (params.height != height || params.width != width) {
            params.height = height
            params.width = width
            composerFileChangesPopover.layoutParams = params
        }
        composerFileChangesPopover.translationX = (inputLocation[0] - rootLocation[0] + left).toFloat()
        composerFileChangesPopover.translationY = (bottom - height).coerceAtLeast(top).toFloat()
    }

    private fun updateComposerFileChanges() {
        if (!::composerFileChanges.isInitialized) return
        composerFileChangesDetails = null
        composerFileChangesChevron = null
        composerFileChanges.removeAllViews()
        composerFileChangesPopover.removeAllViews()
        val turns = activeThread?.optJSONArray("turns") ?: JSONArray()
        val turn = turns.optJSONObject(turns.length() - 1)
        val turnId = currentRunningTurnId().orEmpty()
        val activeTurn = turn?.takeIf { it.optString("id") == turnId }
        val entries = if (turnId.isNotBlank()) fileChangesForTurn(turnId, activeTurn, activeThread) else emptyList()
        composerFileChanges.visibility = if (entries.isEmpty()) View.GONE else View.VISIBLE
        if (entries.isEmpty()) {
            dismissComposerFileChanges()
            return
        }
        if (expandedComposerFileChangesTurnId != turnId) expandedComposerFileChangesTurnId = null
        composerFileChangesPopover.visibility = if (expandedComposerFileChangesTurnId == turnId) View.VISIBLE else View.GONE
        val binding = ComposerFileList(nativeChatUi, fileChangesCard).bind(
            entries, composerFileChanges, composerFileChangesPopover, expandedComposerFileChangesTurnId == turnId,
            onDismiss = ::dismissComposerFileChanges,
            onOpenFile = { entry -> dismissComposerFileChanges(); showDiffPreview(entry) },
            onToggle = { chevron ->
                expandedComposerFileChangesTurnId = if (expandedComposerFileChangesTurnId == turnId) null else turnId
                val expanded = expandedComposerFileChangesTurnId == turnId
                composerFileChangesPopover.visibility = if (expanded) View.VISIBLE else View.GONE
                chevron.setPixelAwareImageResource(iconResource(if (expanded) "chevron_up" else "chevron_down"))
                if (expanded) dismissComposerPreferences()
                positionComposerFileChanges()
            },
        )
        composerFileChangesChevron = binding.chevron
        composerFileChangesDetails = binding.details
        positionComposerFileChanges()
    }

    private fun addFileChangeSummary(turnId: String, entries: List<FileChangeEntry>) {
        fileChangesCard.create(turnId, entries)?.let { card ->
            card.tag = "$TAG_MESSAGE_TURN_PREFIX$turnId"
            messageList.addView(card, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(3); bottomMargin = dp(4) })
        }
    }




    private fun approvalCard() = requestCard.create(TAG_MESSAGE_DYNAMIC)


    private fun renderBackgroundCodexRequests() {
        val background = codexApprovals.pending().filter { !it.belongsTo(activeThreadId, currentMode) }
        if (background.isEmpty()) return
        val notice = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; tag = TAG_MESSAGE_DYNAMIC }
        background.mapNotNull { it.threadId }.distinct().forEach { threadId ->
            val thread = findThread(threadId) ?: JSONObject().put("id", threadId).put("engine", "codex")
            notice.addView(smallButton("${tr("打开待处理请求的对话")} · ${threadTitle(thread)}") {
                if (queueEditPending || queueEditItem != null) { showStatus("请先保存或取消排队消息编辑"); return@smallButton }
                selectThread(thread)
            }, LinearLayout.LayoutParams(MATCH, WRAP).apply { bottomMargin = dp(4) })
        }
        if (background.any { it.threadId == null }) notice.addView(
            label("有无法定位对话的 Codex 请求，请在电脑网页处理", 12, WARNING), widthWrap())
        messageList.addView(notice, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(7); bottomMargin = dp(7) })
    }

    /** Native questions and MCP forms share the existing question controls and acknowledged inbox. */
    private fun renderCodexRequestForm(request: CodexApprovalRequest) {
        val connection = connectionGeneration
        val draft = codexApprovals.draft(request) ?: return
        val toolQuestion = request.method == CodexRequestForms.TOOL_QUESTIONS
        val box = questionCard(if (toolQuestion) "Codex 需要你的回答" else "MCP 工具需要你的批准")
        val submitting = codexApprovals.isSubmitting(request.key)
        fun editable() = connection == connectionGeneration && request.belongsTo(activeThreadId, currentMode) &&
            codexApprovals.isCurrent(request) && !codexApprovals.isSubmitting(request.key)
        fun actionable() = editable() && socketConnected && codexApprovalSocketReady
        val submit = questionSubmitButton(if (submitting) "正在提交决定…" else if (toolQuestion) "发送并继续" else "允许一次")
        fun updateSubmit() {
            submit.isEnabled = actionable() && CodexRequestForms.response(request, draft) != null
            submit.alpha = if (submit.isEnabled) 1f else .5f
        }
        fun fieldInput(title: String, value: String, secret: Boolean, numeric: Boolean = false, onChange: (String) -> Unit): EditText {
            return editField(title, value, if (secret) InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
                else if (numeric) InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL or InputType.TYPE_NUMBER_FLAG_SIGNED
                else InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE).apply {
                minHeight = dp(44)
                maxLines = if (secret || numeric) 1 else 4
                filters = arrayOf(android.text.InputFilter.LengthFilter(30_000))
                isEnabled = !submitting
                if (secret) {
                    isSaveEnabled = false
                    importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
                }
                setOnFocusChangeListener { _, focused ->
                    if (focused) { nativeRequestFocusedField = this; nativeRequestFocused = request }
                    else handler.post { if (!isEditingAssistantAnswer()) flushDeferredMessageRender() }
                }
                addTextChangedListener(SimpleTextWatcher { text -> if (editable()) { onChange(text); updateSubmit() } })
            }
        }
        if (toolQuestion) {
            val questions = CodexRequestForms.questions(request.params)
            if (questions == null) box.addView(label("工具问题格式无法显示，可以取消这次请求。", 12, WARNING), widthWrap())
            questions?.forEachIndexed { index, q ->
                val answer = draft.optJSONObject(q.id) ?: JSONObject().also { draft.put(q.id, it) }
                box.addView(label(q.header.ifBlank { q.question }, 13, TEXT, true, translateUi = false),
                    LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = if (index == 0) 0 else dp(12); bottomMargin = dp(6) })
                if (q.header.isNotBlank()) box.addView(label(q.question, 12, SUBTLE, translateUi = false),
                    LinearLayout.LayoutParams(MATCH, WRAP).apply { bottomMargin = dp(6) })
                val rows = mutableListOf<Triple<String, LinearLayout, ImageView>>()
                fun selectionChanged() {
                    rows.forEach { (value, row, check) -> updateQuestionOption(row, check, if (value == CodexRequestForms.OTHER) tr("其他") else value,
                        answer.optString("selected") == value, !submitting) }
                    updateSubmit()
                }
                q.options.forEach { option ->
                    val (row, check) = questionOption(option.label, option.description) {
                        if (editable()) { answer.put("selected", option.label); selectionChanged() }
                    }
                    rows += Triple(option.label, row, check)
                    box.addView(row, LinearLayout.LayoutParams(MATCH, WRAP).apply { bottomMargin = dp(6) })
                }
                if (q.other || q.options.isEmpty()) {
                    if (q.options.isNotEmpty()) {
                        val (row, check) = questionOption(tr("其他"), null) {
                            if (editable()) { answer.put("selected", CodexRequestForms.OTHER); selectionChanged() }
                        }
                        rows += Triple(CodexRequestForms.OTHER, row, check)
                        box.addView(row, LinearLayout.LayoutParams(MATCH, WRAP).apply { bottomMargin = dp(6) })
                    }
                    box.addView(fieldInput("填写你的回答…", answer.optString("custom"), q.secret) { text ->
                        answer.put("custom", text).put("selected", CodexRequestForms.OTHER)
                        selectionChanged()
                    }, LinearLayout.LayoutParams(MATCH, WRAP).apply { bottomMargin = dp(6) })
                }
                selectionChanged()
            }
        } else {
            val params = request.params
            (params.opt("serverName") as? String)?.let { box.addView(label(it, 11, MUTED, translateUi = false), widthWrap()) }
            box.addView(label((params.opt("message") as? String) ?: (params.opt("description") as? String)
                ?: tr("MCP 服务器请求你确认当前操作。"), 12, TEXT, translateUi = false).apply { setTextIsSelectable(true) },
                LinearLayout.LayoutParams(MATCH, WRAP).apply { bottomMargin = dp(8) })
            val form = CodexRequestForms.mcpForm(params)
            if (form == null) box.addView(label("App 暂不支持这种 MCP 验证请求，可拒绝或取消后在电脑端处理。", 12, WARNING), widthWrap())
            if (form != null) {
                CodexRequestForms.applyDefaults(form, draft)
                for (field in form.fields) {
                    box.addView(label(field.title + if (field.required) " *" else "", 12, TEXT, true, translateUi = false),
                        LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(10); bottomMargin = dp(5) })
                    val choices = if (field.choices.isNotEmpty()) field.choices else if (field.type == "boolean") listOf(true, false) else emptyList()
                    if (choices.isNotEmpty()) {
                        val rows = mutableListOf<Triple<Any, LinearLayout, ImageView>>()
                        val titles = mutableMapOf<Any, String>()
                        fun selectionChanged() {
                            rows.forEach { (value, row, check) -> updateQuestionOption(row, check, titles[value].orEmpty(),
                                draft.has(field.name) && draft.opt(field.name) == value, !submitting) }
                            updateSubmit()
                        }
                        choices.forEachIndexed { i, value ->
                            val title = field.schema.optJSONArray("enumNames")?.optString(i)?.takeIf { it.isNotBlank() }
                                ?: if (value is Boolean) tr(if (value) "是" else "否") else value.toString()
                            titles[value] = title
                            val (row, check) = questionOption(title, null) {
                                if (editable()) {
                                    if (draft.opt(field.name) == value && !field.required) draft.remove(field.name)
                                    else draft.put(field.name, value)
                                    selectionChanged()
                                }
                            }
                            rows += Triple(value, row, check)
                            box.addView(row, LinearLayout.LayoutParams(MATCH, WRAP).apply { bottomMargin = dp(6) })
                        }
                        selectionChanged()
                    } else box.addView(fieldInput(field.title, draft.opt(field.name)?.takeUnless { it == JSONObject.NULL }?.toString().orEmpty(),
                        field.schema.optString("format") == "password", field.type in setOf("integer", "number")) { value ->
                        if (value.isEmpty() && !field.required) draft.remove(field.name) else draft.put(field.name, value)
                    }, LinearLayout.LayoutParams(MATCH, WRAP))
                    if (field.description.isNotBlank()) box.addView(label(field.description, 11, MUTED, translateUi = false),
                        LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(3) })
                }
            }
        }
        submit.setOnClickListener {
            if (actionable()) CodexRequestForms.response(request, draft)?.let { respondCodexRequest(request, it, connection) }
        }
        val actions = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.END }
        fun action(title: String, response: JSONObject) = questionSubmitButton(title).apply {
            isEnabled = actionable()
            alpha = if (isEnabled) 1f else .5f
            setOnClickListener { if (actionable()) respondCodexRequest(request, response, connection) }
        }
        if (!toolQuestion) actions.addView(action("拒绝", JSONObject().put("action", "decline")),
            LinearLayout.LayoutParams(0, WRAP, 1f).apply { rightMargin = dp(6) })
        actions.addView(action("取消", if (toolQuestion) JSONObject().put("answers", JSONObject()) else JSONObject().put("action", "cancel")),
            LinearLayout.LayoutParams(0, WRAP, 1f).apply { rightMargin = dp(6) })
        actions.addView(submit, LinearLayout.LayoutParams(0, WRAP, 1f))
        box.addView(actions, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(10) })
        if (!toolQuestion && request.approvalScope != null && CodexRequestForms.mcpForm(request.params)?.fields?.isEmpty() == true) {
            listOf("此工具始终允许" to "tool", "该 MCP 服务器始终允许" to "server").forEach { (title, scope) ->
                box.addView(questionSubmitButton(title).apply {
                    isEnabled = actionable()
                    alpha = if (isEnabled) 1f else .5f
                    setOnClickListener { if (actionable()) CodexRequestForms.response(request, draft)?.let {
                        respondCodexRequest(request, it, connection, scope)
                    } }
                }, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(6) })
            }
        }
        if (submitting || codexApprovals.hasFailed(request.key)) box.addView(
            label(if (submitting) "正在提交决定…" else "权限决定未获确认，请重试或等待同步", 11, WARNING),
            LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(7) })
        else box.addView(label("填写所有必填项并选择有效答案后提交", 11, MUTED),
            LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(7) })
        updateSubmit()
        request.threadId?.let { addNativeQuestionCard(it, box) }
    }

    private fun renderApproval(approval: CodexApprovalRequest) {
        val connection = connectionGeneration
        val submitting = codexApprovals.isSubmitting(approval.key)
        val actionable = !submitting && socketConnected && codexApprovalSocketReady
        val box = approvalCard()
        box.addView(label("需要批准", 13, WARNING, true), widthWrap())
        val params = approval.params
        box.addView(label(params.optString("reason").ifBlank { params.optString("command") }.ifBlank { tr("Codex 请求执行一项需要批准的操作。") }, 12, TEXT, translateUi = false).apply {
            setPadding(0, dp(5), 0, dp(7)); setTextIsSelectable(true)
        }, widthWrap())
        if (submitting) box.addView(label("正在提交决定…", 12, MUTED), widthWrap())
        else if (codexApprovals.hasFailed(approval.key)) {
            box.addView(label("权限决定未获确认，请重试或等待同步", 12, WARNING), widthWrap())
        }
        val actions = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.END }
        actions.addView(textIconAction("拒绝", "close", "拒绝") { respondApproval(approval, "decline", connection) }.apply {
            isEnabled = actionable
            alpha = if (actionable) 1f else .5f
        }, LinearLayout.LayoutParams(WRAP, dp(34)).apply { rightMargin = dp(6) })
        actions.addView(textIconAction("允许一次", "check", "允许一次") { respondApproval(approval, "accept", connection) }.apply {
            isEnabled = actionable
            alpha = if (actionable) 1f else .5f
        }, LinearLayout.LayoutParams(WRAP, dp(34)))
        box.addView(actions, widthWrap())
        messageList.addView(box, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(7); bottomMargin = dp(7) })
    }

    private fun renderClaudePermission(request: ClaudePermissionRequest) {
        val box = approvalCard()
        val connection = connectionGeneration
        val heading = when (ChatEngines.fromThreadId(request.key.threadId)) {
            ChatEngines.ANTIGRAVITY -> "Antigravity 需要你的批准"
            ChatEngines.DEEPSEEK -> "DeepSeek 需要你的批准"
            else -> "Claude 需要你的批准"
        }
        box.addView(label(heading, 13, WARNING, true), widthWrap())
        box.addView(label(request.reason.ifBlank { "${ChatEngines.label(ChatEngines.fromThreadId(request.key.threadId))} ${tr("请求执行一项需要批准的操作。")}" }, 12, TEXT,
            translateUi = false).apply {
            setPadding(0, dp(5), 0, dp(5))
            setTextIsSelectable(true)
        }, widthWrap())
        if (request.toolName.isNotBlank()) box.addView(
            label("${tr("工具：")}${request.toolName}", 11, SUBTLE, translateUi = false), widthWrap())
        val operation = request.command.ifBlank { request.filePath }
        if (operation.isNotBlank()) {
            val code = label(operation, 12, TEXT, translateUi = false, pixelize = false).apply {
                typeface = Typeface.MONOSPACE
                setTextIsSelectable(true)
                setPadding(dp(8), dp(7), dp(8), dp(7))
                background = rounded(PANEL_INSET, dp(6))
            }
            val details = object : ScrollView(this) {
                override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
                    super.onMeasure(widthMeasureSpec, View.MeasureSpec.makeMeasureSpec(dp(160), View.MeasureSpec.AT_MOST))
                }
            }.apply {
                isFillViewport = false
                addView(code, FrameLayout.LayoutParams(MATCH, WRAP))
                // Reading a long command must scroll this preview, not the chat.
                setOnTouchListener { view, event ->
                    view.parent.requestDisallowInterceptTouchEvent(event.actionMasked != MotionEvent.ACTION_UP &&
                        event.actionMasked != MotionEvent.ACTION_CANCEL)
                    false
                }
            }
            box.addView(details, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(6); bottomMargin = dp(6) })
        }
        if (request.cwd.isNotBlank()) box.addView(
            label("${tr("目录：")}${request.cwd}", 11, SUBTLE, translateUi = false).apply { setTextIsSelectable(true) }, widthWrap())
        val submitting = claudePermissions.isSubmitting(request.key)
        if (submitting) box.addView(label("正在提交决定…", 11, MUTED), widthWrap())
        val actions = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.END }
        fun action(title: String, icon: String, allow: Boolean) = textIconAction(title, icon, title) {
            if (connection == connectionGeneration && activeThreadId == request.key.threadId) {
                respondClaudePermission(request.key, allow)
            }
        }.apply {
            isEnabled = !submitting
            alpha = if (submitting) .4f else 1f
        }
        actions.addView(action("拒绝", "close", false), LinearLayout.LayoutParams(WRAP, dp(38)).apply { rightMargin = dp(8) })
        actions.addView(action("允许一次", "check", true), LinearLayout.LayoutParams(WRAP, dp(38)))
        box.addView(actions, widthWrap())
        messageList.addView(box, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(7); bottomMargin = dp(7) })
    }

    private fun renderHarnessQuestion(request: HarnessQuestionRequest) {
        val connection = connectionGeneration
        val questions = request.questions()
        val planReview = (0 until questions.length()).any {
            questions.getJSONObject(it).optJSONObject("intent")?.optString("kind") == "plan-review"
        }
        val box = questionCard(if (planReview) {
            if (ChatEngines.fromThreadId(request.key.threadId) == ChatEngines.ANTIGRAVITY) "Antigravity 计划审核" else "DeepSeek 计划审核"
        } else "快速选择")
        val submitting = harnessQuestions.isSubmitting(request.key)
        fun isCurrent() = connection == connectionGeneration && activeThreadId == request.key.threadId &&
            harnessQuestions.request(request.key) != null && !harnessQuestions.isSubmitting(request.key)
        fun finishEditing() {
            harnessQuestionFocusedField?.takeIf { it.hasFocus() }?.let { field ->
                android.view.inputmethod.BaseInputConnection.removeComposingSpans(field.text)
                (getSystemService(INPUT_METHOD_SERVICE) as? InputMethodManager)?.hideSoftInputFromWindow(field.windowToken, 0)
                field.clearFocus()
            }
        }
        val submit = questionSubmitButton(if (submitting) "正在发送答案…" else if (planReview) "提交审核结果" else "发送并继续")
        submit.setOnClickListener {
            if (isCurrent()) harnessQuestions.response(request.key)?.let { response ->
                finishEditing()
                respondHarnessQuestion(request.key, response)
            }
        }
        fun updateSubmit() {
            submit.isEnabled = !submitting && harnessQuestions.response(request.key) != null
            submit.alpha = if (submit.isEnabled) 1f else .5f
        }
        for (i in 0 until questions.length()) {
            val question = questions.getJSONObject(i)
            val answer = harnessQuestions.answer(request.key, question.getString("id"))
            val multiple = question.optBoolean("multiSelect")
            val heading = question.optString("header").ifBlank { question.optString("question") }
            box.addView(label(heading, 13, TEXT, true, translateUi = false).apply {
                setLineSpacing(dp(2).toFloat(), 1.15f)
            }, LinearLayout.LayoutParams(MATCH, WRAP).apply {
                topMargin = if (i == 0) 0 else dp(10)
                bottomMargin = dp(6)
            })
            if (question.optString("header").isNotBlank()) box.addView(
                label(question.optString("question"), 12, SUBTLE, translateUi = false).apply { setTextIsSelectable(true) },
                LinearLayout.LayoutParams(MATCH, WRAP).apply { bottomMargin = dp(6) })
            question.optString("detail").takeIf { it.isNotBlank() }?.let { detail ->
                box.addView(label(detail, 12, SUBTLE, translateUi = false).apply { setTextIsSelectable(true) },
                    LinearLayout.LayoutParams(MATCH, WRAP).apply { bottomMargin = dp(6) })
            }
            val options = question.optJSONArray("options") ?: JSONArray()
            val rows = mutableListOf<Triple<String, LinearLayout, ImageView>>()
            var customInput: EditText? = null
            var changing = false
            fun updateSelection() {
                val selected = answer.optJSONArray("selected") ?: JSONArray()
                rows.forEach { (value, row, check) ->
                    updateQuestionOption(row, check, value, (0 until selected.length()).any { selected.optString(it) == value }, !submitting)
                }
                customInput?.background = rounded(PANEL, dp(7), if (answer.optString("custom").isNotBlank()) ACCENT else BORDER, dp(1))
                updateSubmit()
            }
            for (j in 0 until options.length()) {
                val option = options.getJSONObject(j)
                val value = option.getString("label")
                val (row, check) = questionOption(value, option.optString("description")) {
                    if (!isCurrent()) return@questionOption
                    val selected = answer.optJSONArray("selected") ?: JSONArray()
                    val values = (0 until selected.length()).map { selected.getString(it) }.toMutableList()
                    val deselect = value in values
                    if (!multiple) {
                        values.clear()
                        changing = true
                        customInput?.clearFocus()
                        customInput?.setText("")
                        answer.remove("custom")
                        changing = false
                    }
                    if (deselect) values.remove(value) else values.add(value)
                    answer.put("selected", JSONArray(values))
                    updateSelection()
                }
                rows += Triple(value, row, check)
                box.addView(row, LinearLayout.LayoutParams(MATCH, WRAP).apply { bottomMargin = dp(6) })
            }
            if (question.optJSONObject("intent")?.optString("kind") != "approval") {
                customInput = editField(if (options.length() == 0) "填写你的回答…" else "其他答案（没有合适选项时填写）",
                    answer.optString("custom"), InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE).apply {
                    minHeight = dp(44)
                    maxLines = 4
                    filters = arrayOf(android.text.InputFilter.LengthFilter(30_000))
                    isEnabled = !submitting
                    setOnFocusChangeListener { _, hasFocus ->
                        if (hasFocus) {
                            harnessQuestionFocusedField = this
                            harnessQuestionFocusedKey = request.key
                            harnessQuestionFocusedConnection = connection
                        } else handler.post { if (!isEditingAssistantAnswer()) flushDeferredMessageRender() }
                    }
                    addTextChangedListener(SimpleTextWatcher { value ->
                        if (!changing && isCurrent()) {
                            answer.put("custom", value)
                            if (!multiple && value.isNotBlank()) answer.put("selected", JSONArray())
                            updateSelection()
                        }
                    })
                }
                box.addView(customInput, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(1) })
            }
            updateSelection()
        }
        val actions = LinearLayout(this).apply { gravity = Gravity.END; orientation = LinearLayout.HORIZONTAL }
        actions.addView(label("取消", 12, TEXT).apply {
            gravity = Gravity.CENTER
            minHeight = dp(44)
            setPadding(dp(12), dp(7), dp(12), dp(7))
            background = rounded(PANEL, dp(7), BORDER, dp(1))
            isEnabled = !submitting
            setOnClickListener {
                if (isCurrent()) {
                    finishEditing()
                    respondHarnessQuestion(request.key, JSONObject().put("cancelled", true))
                }
            }
        }, LinearLayout.LayoutParams(WRAP, WRAP).apply { rightMargin = dp(8) })
        actions.addView(submit, LinearLayout.LayoutParams(WRAP, WRAP))
        box.addView(actions, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(10) })
        box.addView(label(if (submitting) "正在发送答案…" else "发送后 AI 会继续回复", 11, MUTED),
            LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(7) })
        updateSubmit()
        addNativeQuestionCard(request.key.threadId, box)
    }

    private fun renderQueue() {
        if (!::queuePanel.isInitialized || !::queueViewport.isInitialized) return
        if (queueTouchActive) {
            queueRenderDirty = true
            return
        }
        queueRenderDirty = false
        queuePanel.removeAllViews()
        val visibleQueue = (0 until queuedMessages.length()).mapNotNull { queuedMessages.optJSONObject(it) }
            .filter { item ->
                val state = item.optString("deliveryState")
                state != "submitting" && state != "sending"
            }
        val count = visibleQueue.size
        if (count == 0) {
            queuePanel.visibility = View.GONE
            queueViewport.visibility = View.GONE
            queueViewport.scrollTo(0, 0)
            return
        }
        val header = composerQueue.header(count, queueExpanded) {
            queueExpanded = !queueExpanded
            renderQueue()
        }
        queuePanel.addView(header, widthWrap())
        queueContent.removeAllViews()
        updateQueuePanelVisibility()
        if (!queueExpanded) {
            queueViewport.scrollTo(0, 0)
            return
        }
        for (index in 0 until count) {
            val item = visibleQueue[index]
            val text = AttachmentTextPreview.queue(item, showTranslatedMessages())
            val queueNotice = when {
                item.optBoolean("editing") -> "正在编辑 · 自动发送已暂停，可点铅笔取回编辑"
                item.has("sendAttempt") && !item.isNull("sendAttempt") -> "送达状态待核对，请先查看聊天记录"
                item.optString("blockedReason").isNotBlank() -> item.optString("blockedReason")
                scheduledTimeLabel(item.optString("scheduledAt")) != null -> "定于 ${scheduledTimeLabel(item.optString("scheduledAt"))} 发送"
                index == 0 && running && currentMode == ChatEngines.ANTIGRAVITY -> "当前回复结束后自动发送"
                index == 0 && running -> "当前回复结束后自动发送；可点箭头尝试立即发送"
                else -> null
            }
            val claudeQueueItem = item.has("claudeModel") || item.has("claudeEffort") || currentMode == "claude-code"
            val rawModel = item.optString(if (claudeQueueItem) "claudeModel" else "model")
            val rawEffort = item.optString(if (claudeQueueItem) "claudeEffort" else "effort")
            val queuedModel = if (rawModel.isBlank() || rawModel == "default") "Default"
                else if (currentMode == ChatEngines.ANTIGRAVITY) antigravityModelLabel(rawModel)
                else if (claudeQueueItem) claudeModelLabel(rawModel) else modelLabel(rawModel)
            val queuedEffort = if (rawEffort.isBlank() || rawEffort == "default") "Default"
                else effortLabel(rawEffort)
            val queueImages = item.optJSONArray("images") ?: JSONArray()
            val imageFiles = (0 until queueImages.length()).mapNotNull { queueImages.optJSONObject(it) }
            val gallery = imageFiles.map(::attachmentImageEntry)
            val card = composerQueue.item(ComposerQueue.Item(index + 1, text, queueNotice, queuedModel, queuedEffort,
                queueImages, AntigravityMode.supportsImmediateSend(currentMode, running || activeThread?.let(::isThreadRunning) == true)),
                { file -> queuedImageThumbnail(file) { showImageGallery(gallery, imageFiles.indexOf(file)) } },
                { editQueuedMessage(item) }, { sendQueuedNow(item) }, { removeQueuedMessage(item) })
            queueContent.addView(card, LinearLayout.LayoutParams(MATCH, WRAP).apply { bottomMargin = dp(3) })
        }
    }

    private fun withoutDeliveredQueueItems(queue: JSONArray): JSONArray = JSONArray().also { result ->
        val serverIds = mutableSetOf<String>()
        for (index in 0 until queue.length()) {
            val item = queue.optJSONObject(index) ?: continue
            serverIds += item.optString("id")
            if (item.optString("id") !in deliveredQueueIds) result.put(item)
        }
        deliveredQueueIds.retainAll(serverIds)
    }

    private fun queuedImageThumbnail(file: JSONObject, onPreview: () -> Unit): ImageView {
        val encoded = file.optString("data")
        val cacheKey = "attachment:${file.optString("name")}:${encoded.length}:${encoded.take(40).hashCode()}"
        val image = ImageView(this).apply {
            scaleType = ImageView.ScaleType.CENTER_CROP
            background = rounded(PANEL, dp(8), BORDER, dp(1))
            setPixelAwareImageResource(if (retroTheme) iconResource("image") else android.R.drawable.ic_menu_gallery)
            imageTintList = retroIconTint(MUTED)
            clipToOutline = true
            contentDescription = file.optString("name").ifBlank { "排队图片" }
            tag = cacheKey
        }
        fun display(bitmap: Bitmap) {
            image.imageTintList = null
            image.setImageBitmap(bitmap)
            image.setOnClickListener { onPreview() }
        }
        messageImageCache.get(cacheKey)?.let { display(it); return image }
        io.execute {
            val bitmap = runCatching {
                decodeSampledBitmap(android.util.Base64.decode(encoded, android.util.Base64.DEFAULT), 160)
            }.getOrNull()
            if (bitmap != null) handler.post {
                messageImageCache.put(cacheKey, bitmap)
                if (image.tag == cacheKey && image.parent != null) display(bitmap)
            }
        }
        return image
    }

    private fun chooseScheduledSendTime() {
        if (attachmentPendingForCurrentDraft()) { showStatus("请等待附件处理完成，或先取消添加"); return }
        if (queueEditPending || queueEditItem != null) {
            showStatus("请先结束排队消息编辑")
            return
        }
        if (sendBusy) return
        if (composerInput.text.toString().isBlank() && selectedFiles.isEmpty()) {
            showStatus("请先输入消息或添加附件")
            return
        }

        fun dateOnly(source: Calendar): Calendar = (source.clone() as Calendar).apply {
            set(Calendar.HOUR_OF_DAY, 0)
            set(Calendar.MINUTE, 0)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
        }
        fun sameDate(first: Calendar, second: Calendar): Boolean =
            first.get(Calendar.YEAR) == second.get(Calendar.YEAR) &&
                first.get(Calendar.MONTH) == second.get(Calendar.MONTH) &&
                first.get(Calendar.DAY_OF_MONTH) == second.get(Calendar.DAY_OF_MONTH)
        fun monthStart(source: Calendar): Calendar = dateOnly(source).apply { set(Calendar.DAY_OF_MONTH, 1) }

        val openedAt = Calendar.getInstance()
        val today = dateOnly(openedAt)
        val initialTime = (openedAt.clone() as Calendar).apply { add(Calendar.MINUTE, 5) }
        var selectedDate = dateOnly(initialTime)
        var shownMonth = monthStart(selectedDate)
        var timeEdited = false
        var updatingTimeFields = false

        val dialog = Dialog(this)
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE)
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(14), dp(18), dp(12))
            background = rounded(OPAQUE_PANEL, dp(16), BORDER, dp(1))
        }
        val title = label("定时发送", 16, TEXT, true)
        card.addView(title, LinearLayout.LayoutParams(MATCH, dp(32)))

        val content = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val scroll = ScrollView(this).apply {
            isVerticalScrollBarEnabled = false
            overScrollMode = View.OVER_SCROLL_NEVER
            clipToPadding = false
            addView(content, ViewGroup.LayoutParams(MATCH, WRAP))
        }
        card.addView(scroll, LinearLayout.LayoutParams(MATCH, 0, 1f))

        val selectedDateBlock = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(12), dp(8), dp(12), dp(8))
            background = rounded(colorWithAlpha(ACCENT, .08f), dp(11))
        }
        val selectedDateLabel = label("", 20, TEXT, true, translateUi = false)
        val selectedDateDetails = label("", 11, MUTED, translateUi = false)
        selectedDateBlock.addView(selectedDateLabel, LinearLayout.LayoutParams(MATCH, dp(29)))
        selectedDateBlock.addView(selectedDateDetails, LinearLayout.LayoutParams(MATCH, dp(20)))
        content.addView(selectedDateBlock, LinearLayout.LayoutParams(MATCH, WRAP))

        val calendarHeading = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val previousMonth = iconButton("chevron_right", "上一月") { }.apply {
            rotation = 180f
            setPadding(dp(13), dp(13), dp(13), dp(13))
            tooltipText = tr("上一月")
        }
        val nextMonth = iconButton("chevron_right", "下一月") { }.apply {
            setPadding(dp(13), dp(13), dp(13), dp(13))
            tooltipText = tr("下一月")
        }
        val monthLabel = label("", 14, TEXT, true, translateUi = false).apply { gravity = Gravity.CENTER }
        calendarHeading.addView(previousMonth, LinearLayout.LayoutParams(dp(44), dp(44)))
        calendarHeading.addView(monthLabel, LinearLayout.LayoutParams(0, dp(44), 1f))
        calendarHeading.addView(nextMonth, LinearLayout.LayoutParams(dp(44), dp(44)))
        content.addView(calendarHeading, LinearLayout.LayoutParams(MATCH, dp(44)).apply { topMargin = dp(7) })

        val weekdayHeader = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val weekdayNames = if (appLanguage == "en") listOf("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")
            else listOf("一", "二", "三", "四", "五", "六", "日")
        weekdayNames.forEach { dayName ->
            weekdayHeader.addView(label(dayName, 11, MUTED, true, translateUi = false).apply {
                gravity = Gravity.CENTER
            }, LinearLayout.LayoutParams(0, dp(28), 1f))
        }
        content.addView(weekdayHeader, LinearLayout.LayoutParams(MATCH, dp(28)).apply { topMargin = dp(2) })

        val calendarGrid = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        content.addView(calendarGrid, LinearLayout.LayoutParams(MATCH, WRAP))

        val timeHeading = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        timeHeading.addView(label("发送时间", 13, TEXT, true), LinearLayout.LayoutParams(0, dp(24), 1f))
        timeHeading.addView(label("本地时间", 11, MUTED), widthWrap())
        content.addView(timeHeading, LinearLayout.LayoutParams(MATCH, dp(24)).apply { topMargin = dp(11) })

        val hourField = editField("", "%02d".format(Locale.ROOT, initialTime.get(Calendar.HOUR_OF_DAY)), android.text.InputType.TYPE_CLASS_NUMBER).apply {
            isSingleLine = true
            maxLines = 1
            filters = arrayOf(android.text.InputFilter.LengthFilter(2))
            gravity = Gravity.CENTER
            textSize = adjustedTextSize(17)
            setTag(R.id.base_text_size, 17f)
            setPadding(dp(5), dp(5), dp(5), dp(5))
            minHeight = dp(48)
            imeOptions = EditorInfo.IME_ACTION_NEXT
            setSelectAllOnFocus(true)
            background = rounded(PANEL_INSET, dp(9), BORDER, dp(1))
        }
        val minuteField = editField("", "%02d".format(Locale.ROOT, initialTime.get(Calendar.MINUTE)), android.text.InputType.TYPE_CLASS_NUMBER).apply {
            isSingleLine = true
            maxLines = 1
            filters = arrayOf(android.text.InputFilter.LengthFilter(2))
            gravity = Gravity.CENTER
            textSize = adjustedTextSize(17)
            setTag(R.id.base_text_size, 17f)
            setPadding(dp(5), dp(5), dp(5), dp(5))
            minHeight = dp(48)
            imeOptions = EditorInfo.IME_ACTION_DONE
            setSelectAllOnFocus(true)
            background = rounded(PANEL_INSET, dp(9), BORDER, dp(1))
        }
        val timeFields = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        timeFields.addView(hourField, LinearLayout.LayoutParams(dp(60), dp(48)))
        timeFields.addView(label(":", 19, SUBTLE, true).apply {
            gravity = Gravity.CENTER
        }, LinearLayout.LayoutParams(dp(28), dp(48)))
        timeFields.addView(minuteField, LinearLayout.LayoutParams(dp(60), dp(48)))
        content.addView(timeFields, LinearLayout.LayoutParams(MATCH, dp(48)).apply { topMargin = dp(5) })

        val errorLabel = label("", 11, ERROR).apply {
            visibility = View.GONE
            setPadding(dp(2), dp(4), dp(2), 0)
        }
        card.addView(errorLabel, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(3) })

        fun updateSelectedDateLabel() {
            val day = selectedDate.get(Calendar.DAY_OF_MONTH)
            val monthNumber = selectedDate.get(Calendar.MONTH) + 1
            if (appLanguage == "en") {
                val weekday = selectedDate.getDisplayName(Calendar.DAY_OF_WEEK, Calendar.SHORT, Locale.ENGLISH).orEmpty()
                val month = selectedDate.getDisplayName(Calendar.MONTH, Calendar.SHORT, Locale.ENGLISH).orEmpty()
                selectedDateLabel.text = "$weekday, $month $day"
                selectedDateDetails.text = "${selectedDate.get(Calendar.YEAR)} · ${tr("本地时间")}"
            } else {
                val weekIndex = selectedDate.get(Calendar.DAY_OF_WEEK) - Calendar.SUNDAY
                val weekday = listOf("日", "一", "二", "三", "四", "五", "六")[weekIndex]
                selectedDateLabel.text = "${monthNumber}月${day}日 周$weekday"
                selectedDateDetails.text = "${selectedDate.get(Calendar.YEAR)}年 · ${tr("本地时间")}"
            }
        }

        fun setTimeFields(value: Calendar) {
            updatingTimeFields = true
            hourField.setText("%02d".format(Locale.ROOT, value.get(Calendar.HOUR_OF_DAY)))
            minuteField.setText("%02d".format(Locale.ROOT, value.get(Calendar.MINUTE)))
            updatingTimeFields = false
        }

        fun applySuggestedTimeForDate() {
            val now = Calendar.getInstance()
            val suggestion = if (sameDate(selectedDate, dateOnly(now))) {
                (now.clone() as Calendar).apply { add(Calendar.MINUTE, 5) }
            } else {
                (selectedDate.clone() as Calendar).apply {
                    set(Calendar.HOUR_OF_DAY, 9)
                    set(Calendar.MINUTE, 0)
                }
            }
            selectedDate = dateOnly(suggestion)
            shownMonth = monthStart(selectedDate)
            setTimeFields(suggestion)
        }

        fun renderCalendar() {
            val monthName = shownMonth.getDisplayName(Calendar.MONTH, Calendar.LONG, if (appLanguage == "en") Locale.ENGLISH else Locale.getDefault()).orEmpty()
            monthLabel.text = if (appLanguage == "en") "$monthName ${shownMonth.get(Calendar.YEAR)}"
                else "${shownMonth.get(Calendar.YEAR)}年${shownMonth.get(Calendar.MONTH) + 1}月"
            val previous = (shownMonth.clone() as Calendar).apply { add(Calendar.MONTH, -1) }
            val canGoPrevious = previous.get(Calendar.YEAR) > today.get(Calendar.YEAR) ||
                previous.get(Calendar.YEAR) == today.get(Calendar.YEAR) && previous.get(Calendar.MONTH) >= today.get(Calendar.MONTH)
            previousMonth.isEnabled = canGoPrevious
            previousMonth.alpha = if (canGoPrevious) 1f else .38f

            calendarGrid.removeAllViews()
            val firstDay = monthStart(shownMonth)
            val mondayOffset = (firstDay.get(Calendar.DAY_OF_WEEK) - Calendar.MONDAY + 7) % 7
            val firstCell = (firstDay.clone() as Calendar).apply { add(Calendar.DAY_OF_MONTH, -mondayOffset) }
            repeat(6) { rowIndex ->
                val row = LinearLayout(this).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER_VERTICAL
                }
                repeat(7) { columnIndex ->
                    val date = (firstCell.clone() as Calendar).apply { add(Calendar.DAY_OF_MONTH, rowIndex * 7 + columnIndex) }
                    val inShownMonth = date.get(Calendar.YEAR) == shownMonth.get(Calendar.YEAR) &&
                        date.get(Calendar.MONTH) == shownMonth.get(Calendar.MONTH)
                    val isSelected = sameDate(date, selectedDate)
                    val isToday = sameDate(date, today)
                    val canSelect = date.timeInMillis >= today.timeInMillis
                    val dayCell = label(date.get(Calendar.DAY_OF_MONTH).toString(), 13, when {
                        isSelected -> ACCENT
                        isToday -> ACCENT
                        inShownMonth && canSelect -> TEXT
                        else -> MUTED
                    }, isSelected || isToday, translateUi = false).apply {
                        gravity = Gravity.CENTER
                        isEnabled = canSelect
                        isClickable = canSelect
                        isFocusable = canSelect
                        alpha = if (!canSelect) .34f else if (inShownMonth) 1f else .56f
                        background = when {
                            isSelected -> rounded(colorWithAlpha(ACCENT, .16f), dp(22), ACCENT, dp(1))
                            isToday -> rounded(Color.TRANSPARENT, dp(22), ACCENT, dp(1))
                            else -> ColorDrawable(Color.TRANSPARENT)
                        }
                        contentDescription = if (appLanguage == "en") {
                            "${date.getDisplayName(Calendar.DAY_OF_WEEK, Calendar.LONG, Locale.ENGLISH)}, ${date.getDisplayName(Calendar.MONTH, Calendar.LONG, Locale.ENGLISH)} ${date.get(Calendar.DAY_OF_MONTH)}, ${date.get(Calendar.YEAR)}"
                        } else {
                            "${date.get(Calendar.YEAR)}年${date.get(Calendar.MONTH) + 1}月${date.get(Calendar.DAY_OF_MONTH)}日"
                        }
                        if (canSelect) setOnClickListener {
                            selectedDate = dateOnly(date)
                            if (!timeEdited) applySuggestedTimeForDate()
                            errorLabel.visibility = View.GONE
                            updateSelectedDateLabel()
                            renderCalendar()
                        }
                    }
                    row.addView(dayCell, LinearLayout.LayoutParams(0, dp(44), 1f))
                }
                calendarGrid.addView(row, LinearLayout.LayoutParams(MATCH, dp(44)))
            }
        }

        previousMonth.setOnClickListener {
            val previous = (shownMonth.clone() as Calendar).apply { add(Calendar.MONTH, -1) }
            val firstAllowedMonth = monthStart(today)
            if (previous.get(Calendar.YEAR) > firstAllowedMonth.get(Calendar.YEAR) ||
                previous.get(Calendar.YEAR) == firstAllowedMonth.get(Calendar.YEAR) && previous.get(Calendar.MONTH) >= firstAllowedMonth.get(Calendar.MONTH)) {
                shownMonth = previous
                renderCalendar()
            }
        }
        nextMonth.setOnClickListener {
            shownMonth = (shownMonth.clone() as Calendar).apply { add(Calendar.MONTH, 1) }
            renderCalendar()
        }
        val timeWatcher = SimpleTextWatcher {
            if (!updatingTimeFields) {
                timeEdited = true
                errorLabel.visibility = View.GONE
            }
        }
        hourField.addTextChangedListener(timeWatcher)
        minuteField.addTextChangedListener(timeWatcher)
        hourField.setOnEditorActionListener { _, action, _ ->
            if (action == EditorInfo.IME_ACTION_NEXT) {
                minuteField.requestFocus()
                true
            } else false
        }
        minuteField.setOnEditorActionListener { _, action, _ ->
            if (action == EditorInfo.IME_ACTION_DONE) {
                (getSystemService(INPUT_METHOD_SERVICE) as? android.view.inputmethod.InputMethodManager)
                    ?.hideSoftInputFromWindow(minuteField.windowToken, 0)
                true
            } else false
        }

        val actions = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.END or Gravity.CENTER_VERTICAL
        }
        actions.addView(dialogTextButton("取消", MUTED) { dialog.dismiss() }, LinearLayout.LayoutParams(WRAP, dp(44)))
        val confirm = label("加入排队", 13, ACCENT, true).apply {
            gravity = Gravity.CENTER
            setPadding(dp(13), 0, dp(13), 0)
            background = if (retroTheme) android1SegmentButtonBackground()
                else rounded(colorWithAlpha(ACCENT, .13f), dp(9), ACCENT, dp(1))
            isFocusable = true
            isClickable = true
            setOnClickListener {
                val hour = hourField.text.toString().toIntOrNull()
                val minute = minuteField.text.toString().toIntOrNull()
                if (hour == null || hour !in 0..23 || minute == null || minute !in 0..59) {
                    errorLabel.text = tr("时间无效，请检查小时和分钟。")
                    errorLabel.visibility = View.VISIBLE
                    return@setOnClickListener
                }
                val scheduled = (selectedDate.clone() as Calendar).apply {
                    set(Calendar.HOUR_OF_DAY, hour)
                    set(Calendar.MINUTE, minute)
                    set(Calendar.SECOND, 0)
                    set(Calendar.MILLISECOND, 0)
                }
                if (scheduled.timeInMillis <= System.currentTimeMillis()) {
                    errorLabel.text = tr("发送时间必须晚于现在")
                    errorLabel.visibility = View.VISIBLE
                    return@setOnClickListener
                }
                dialog.dismiss()
                scheduleCurrentMessage(Instant.ofEpochMilli(scheduled.timeInMillis).toString())
            }
        }
        actions.addView(confirm, LinearLayout.LayoutParams(WRAP, dp(44)).apply { leftMargin = dp(8) })
        card.addView(actions, LinearLayout.LayoutParams(MATCH, dp(44)).apply { topMargin = dp(8) })

        updateSelectedDateLabel()
        renderCalendar()
        dialog.setContentView(card)
        dialog.setCanceledOnTouchOutside(true)
        dialog.show()
        dialog.window?.apply {
            setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
            setDimAmount(.48f)
            setLayout(
                min(dp(420), resources.displayMetrics.widthPixels - dp(24)),
                min(dp(650), (resources.displayMetrics.heightPixels - dp(72)).coerceAtLeast(dp(320))),
            )
            setGravity(Gravity.CENTER)
            setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
        }
    }

    private fun scheduleCurrentMessage(scheduledAt: String, translatedText: String? = null) {
        if (attachmentPendingForCurrentDraft()) { showStatus("请等待附件处理完成，或先取消添加"); return }
        if (queueEditPending || sendBusy || queueEditItem != null) return
        android.view.inputmethod.BaseInputConnection.removeComposingSpans(composerInput.text)
        val text = composerInput.text.toString().trim()
        if (text.isBlank() && selectedFiles.isEmpty()) return
        if (!validateAntigravityDraft()) return
        if (translatedText == null && translateDraftBeforeSubmit(text) { scheduleCurrentMessage(scheduledAt, it) }) return
        val threadId = activeThreadId
        val requestId = UUID.randomUUID().toString()
        val outgoingText = translatedText ?: text
        val payload = queuedPayload(outgoingText, requestId).put("scheduledAt", scheduledAt)
        if (outgoingText != text) payload.put("originalText", text)
        val outgoingFiles = selectedFiles.toList()
        val outgoingScope = draftStorageKey()
        val sendConnection = connectionGeneration
        val sendEndpoint = endpoint
        val sendToken = token
        val sendMode = currentMode
        setSendBusy(true)
        (getSystemService(INPUT_METHOD_SERVICE) as? InputMethodManager)?.hideSoftInputFromWindow(composerInput.windowToken, 0)
        composerInput.setText("")
        selectedFiles.clear()
        draftFilesByScope.remove(outgoingScope)
        renderAttachmentStrip()

        if (threadId == null) {
            io.execute {
                try {
                    val created = RemoteApi(sendEndpoint, sendToken).post("/api/v1/codex/threads", JSONObject()
                        .put("engine", sendMode)
                        .put("request_id", requestId)
                        .putOpt("model", payload.optString(if (sendMode == "claude-code") "claudeModel" else "model").takeIf { it.isNotBlank() })
                        .putOpt("approval_policy", if (sendMode == "codex") payload.optString("approvalPolicy") else null))
                    handler.post {
                        val id = created.optString("id")
                        val createdScope = outgoingScope.removeSuffix("_new") + "_$id"
                        if (sendConnection != connectionGeneration) {
                            restoreFailedMessage(outgoingScope, text, outgoingFiles)
                            return@post
                        }
                        markKnownEmptyThread(id)
                        threads = JSONArray().put(created).also { old ->
                            for (index in 0 until threads.length()) if (threads.optJSONObject(index)?.optString("id") != id) old.put(threads.optJSONObject(index))
                        }
                        if (draftStorageKey() == outgoingScope) selectThread(created)
                        schedulePayload(id, payload, outgoingFiles, createdScope, sendConnection, sendEndpoint, sendToken)
                    }
                } catch (error: Exception) {
                    handler.post {
                        restoreFailedMessage(outgoingScope, text, outgoingFiles)
                        if (sendConnection == connectionGeneration) {
                            setSendBusy(false)
                            showStatus(error.message ?: "新建对话失败")
                        }
                    }
                }
            }
        } else schedulePayload(threadId, payload, outgoingFiles, outgoingScope, sendConnection, sendEndpoint, sendToken)
    }

    private fun schedulePayload(threadId: String, payload: JSONObject, outgoingFiles: List<JSONObject>,
                                outgoingScope: String, sendConnection: Long, sendEndpoint: String, sendToken: String) {
        io.execute {
            try {
                val queuePath = "/api/v1/codex/queue/${RemoteApi.encodePath(threadId)}"
                val result = RemoteApi(sendEndpoint, sendToken).post("$queuePath/schedule", payload)
                handler.post {
                    if (sendConnection != connectionGeneration) return@post
                    if (activeThreadId == threadId) {
                        queuedMessages = result.optJSONArray("queue") ?: JSONArray()
                        renderQueue()
                    }
                    setSendBusy(false)
                    refreshThreads(false)
                    val time = scheduledTimeLabel(payload.optString("scheduledAt"))
                    showStatus(if (time == null) "已加入定时发送" else "已加入定时发送 · $time")
                }
            } catch (error: Exception) {
                handler.post {
                    restoreFailedMessage(outgoingScope, payload.optString("originalText", payload.optString("text")), outgoingFiles)
                    if (sendConnection == connectionGeneration) {
                        setSendBusy(false)
                        showStatus(error.message ?: "定时发送加入排队失败")
                    }
                }
            }
        }
    }

    private fun scheduledTimeLabel(value: String?): String? = try {
        if (value.isNullOrBlank()) null
        else DateTimeFormatter.ofPattern("M/d HH:mm", Locale.getDefault())
            .withZone(ZoneId.systemDefault())
            .format(OffsetDateTime.parse(value).toInstant())
    } catch (_: Exception) {
        null
    }

    private fun sendCurrentMessage(translatedText: String? = null, sendImmediately: Boolean = false) {
        if (attachmentPendingForCurrentDraft()) { showStatus("请等待附件处理完成，或先取消添加"); return }
        if (queueEditPending || sendBusy) return
        if (queueEditItem != null) { finishQueueEdit(true); return }
        android.view.inputmethod.BaseInputConnection.removeComposingSpans(composerInput.text)
        val text = composerInput.text.toString().trim()
        if (text.isBlank() && selectedFiles.isEmpty()) return
        if (!validateAntigravityDraft()) return
        if (translatedText == null && translateDraftBeforeSubmit(text) { sendCurrentMessage(it, sendImmediately) }) return
        val threadId = activeThreadId
        val requestId = UUID.randomUUID().toString()
        val outgoingText = translatedText ?: text
        val payload = queuedPayload(outgoingText, requestId)
        if (outgoingText != text) payload.put("originalText", text)
        val outgoingFiles = selectedFiles.toList()
        val outgoingScope = draftStorageKey()
        val expectedToQueue = threadId != null && shouldQueueMessage(threadId) && !sendImmediately
        val sendConnection = connectionGeneration
        val sendEndpoint = endpoint
        val sendToken = token
        val sendMode = currentMode
        setSendBusy(true)
        (getSystemService(INPUT_METHOD_SERVICE) as? InputMethodManager)?.hideSoftInputFromWindow(composerInput.windowToken, 0)
        composerInput.setText("")
        selectedFiles.clear()
        draftFilesByScope.remove(outgoingScope)
        renderAttachmentStrip()
        if (!expectedToQueue) addPendingUserMessage(outgoingScope, payload, outgoingFiles)
        if (threadId == null) {
            io.execute {
                try {
                    val created = RemoteApi(sendEndpoint, sendToken).post("/api/v1/codex/threads", JSONObject()
                        .put("engine", sendMode)
                        .put("request_id", requestId)
                        .putOpt("model", payload.optString(if (sendMode == "claude-code") "claudeModel" else "model").takeIf { it.isNotBlank() })
                        .putOpt("approval_policy", if (sendMode == "codex") payload.optString("approvalPolicy") else null))
                    handler.post {
                        val createdScope = outgoingScope.removeSuffix("_new") + "_${created.optString("id")}"
                        pendingUserMessages.remove(outgoingScope)?.let { pendingUserMessages[createdScope] = it }
                        if (sendConnection == connectionGeneration) {
                            markKnownEmptyThread(created.optString("id"))
                            threads = JSONArray().put(created).also { old ->
                                for (index in 0 until threads.length()) if (threads.optJSONObject(index)?.optString("id") != created.optString("id")) old.put(threads.optJSONObject(index))
                            }
                            if (draftStorageKey() == outgoingScope) selectThread(created)
                        }
                        submitPayload(created.optString("id"), payload, outgoingFiles, createdScope, sendConnection, sendEndpoint, sendToken,
                            sendImmediately = sendImmediately)
                    }
                } catch (error: Exception) {
                    handler.post {
                        removePendingUserMessage(outgoingScope, requestId)
                        restoreFailedMessage(outgoingScope, text, outgoingFiles)
                        if (sendConnection == connectionGeneration) setSendBusy(false)
                        showStatus(error.message ?: "新建对话失败")
                    }
                }
            }
        } else submitPayload(threadId, payload, outgoingFiles, outgoingScope, sendConnection, sendEndpoint, sendToken,
            sendImmediately = sendImmediately)
    }

    private fun sendCurrentMessageImmediately(): Boolean {
        if (queueEditPending || queueEditItem != null) {
            showStatus("请先保存或取消排队消息编辑")
            return true
        }
        if (sendBusy || attachmentPendingForCurrentDraft() || !::composerInput.isInitialized) return true
        if (composerInput.text.isBlank() && selectedFiles.isEmpty()) return true
        val threadId = activeThreadId
        val busy = running || activeThread?.let(::isThreadRunning) == true
        if (threadId != null && shouldQueueMessage(threadId) &&
            !AntigravityMode.supportsImmediateSend(currentMode, busy)) {
            showStatus("Antigravity 回复中，消息会在当前回复结束后自动发送")
            return true
        }
        sendCurrentMessage(sendImmediately = true)
        return true
    }

    private fun shouldQueueMessage(threadId: String): Boolean =
        running || activeThread?.let(::isThreadRunning) == true || queuedMessages.length() > 0 ||
            threadTitleKey(threadId) in pausedThreadKeys || terminalThreadId == threadId && terminalHandoffEnabled

    private fun restoreFailedMessage(scope: String, text: String, files: List<JSONObject>) {
        val stored = draftFilesByScope[scope]?.toMutableList() ?: mutableListOf()
        stored.addAll(0, files)
        if (stored.isNotEmpty()) draftFilesByScope[scope] = stored
        if (draftStorageKey() == scope && ::composerInput.isInitialized) {
            if (composerInput.text.isBlank()) composerInput.setText(text)
            selectedFiles = stored.toMutableList()
            renderAttachmentStrip()
        } else if (prefs.getString(scope, "").isNullOrBlank()) {
            prefs.edit().putString(scope, text).apply()
        }
    }

    private fun queuedPayload(text: String, id: String, files: List<JSONObject> = selectedFiles): JSONObject {
        val images = JSONArray()
        val documents = JSONArray()
        files.forEach { file ->
            if (file.optString("kind") == "image") images.put(JSONObject()
                .put("name", file.optString("name"))
                .put("mediaType", file.optString("mediaType"))
                .put("data", file.optString("data")))
            else documents.put(JSONObject()
                .put("name", file.optString("name"))
                .put("content", file.optString("content"))
                .putOpt("sourceFileId", file.optString("sourceFileId").takeIf { it.isNotBlank() }))
        }
        val textWithDocs = buildString {
            append(text)
            for (index in 0 until documents.length()) {
                val doc = documents.optJSONObject(index) ?: continue
                if (doc.optString("sourceFileId").isBlank()) append("\n\n[附件文档：${doc.optString("name")}]\n${doc.optString("content")}\n[/附件文档]")
            }
        }
        val payload = JSONObject()
            .put("id", id)
            .put("text", text)
            .put("requestText", textWithDocs)
            .put("images", images)
            .put("documents", documents)
            .put("createdAt", java.time.Instant.now().toString())
        return ChatEngines.applyPreferences(payload, currentMode, ::preference, selectedDeepseekAgent())
    }

    private fun submitPayload(threadId: String, payload: JSONObject, outgoingFiles: List<JSONObject>,
                              outgoingScope: String, sendConnection: Long, sendEndpoint: String, sendToken: String,
                              onResult: ((Boolean?) -> Unit)? = null, sendImmediately: Boolean = false,
                              restoreDraftOnFailure: Boolean = true) {
        if (sendConnection == connectionGeneration) setSendBusy(true)
        io.execute {
            try {
                val api = RemoteApi(sendEndpoint, sendToken)
                val queuePath = "/api/v1/codex/queue/${RemoteApi.encodePath(threadId)}"
                val response = postSubmissionWithRetry(api, queuePath, payload, sendImmediately)
                handler.post {
                    val sent = response.optBoolean("sent", false)
                    if (!sent) removePendingUserMessage(outgoingScope, payload.optString("id"))
                    else markPendingUserMessageAccepted(outgoingScope, payload.optString("id"))
                    if (sendConnection != connectionGeneration) {
                        onResult?.invoke(sent)
                        return@post
                    }
                    if (sent) {
                        deliveredQueueIds += payload.optString("id")
                    }
                    if (activeThreadId == threadId) {
                        running = sent || running
                        renderHeader()
                        queuedMessages = withoutDeliveredQueueItems(response.optJSONArray("queue") ?: JSONArray())
                        renderQueue()
                        refreshActiveThread(false)
                    }
                    if (sendImmediately && !sent) showStatus("暂未立即发送，消息仍在队列中")
                    if (sent) pausedThreadKeys.remove(threadTitleKey(threadId))
                    setSendBusy(false)
                    refreshThreads(false)
                    onResult?.invoke(sent)
                }
            } catch (error: Exception) {
                val ambiguous = onResult == null && isAmbiguousSubmissionFailure(error)
                val saved = ambiguous && saveUnconfirmedSubmission(UnconfirmedSubmission(
                    threadId, payload, outgoingFiles, outgoingScope, sendEndpoint, restoreDraftOnFailure))
                handler.post {
                    val requestId = payload.optString("id")
                    if (saved) {
                        unconfirmedSubmissions[requestId] = UnconfirmedSubmission(threadId, payload,
                            outgoingFiles, outgoingScope, sendEndpoint, restoreDraftOnFailure)
                        if (pendingUserMessages[outgoingScope].orEmpty().none { it.optString("id") == requestId }) {
                            addPendingUserMessage(outgoingScope, payload, outgoingFiles,
                                displayImmediately = sendConnection == connectionGeneration && draftStorageKey() == outgoingScope)
                        }
                        updatePendingUserMessageState(outgoingScope, requestId,
                            "发送状态未确认 · 点此重试", accepted = true)
                        if (draftStorageKey() == outgoingScope) renderMessages(false)
                    } else {
                        removePendingUserMessage(outgoingScope, requestId)
                        if (onResult == null && restoreDraftOnFailure) restoreFailedMessage(outgoingScope,
                            payload.optString("originalText", payload.optString("text")), outgoingFiles)
                    }
                    if (sendConnection == connectionGeneration) {
                        showStatus(if (saved) {
                            if (requestId in unconfirmedSubmissions) "连接中断，发送状态未确认；请点消息下方重试，避免重复输入"
                            else "消息已在聊天记录中确认"
                        }
                            else if (ambiguous && !restoreDraftOnFailure) "重新发送状态未确认，请先核对聊天记录"
                            else if (ambiguous) "发送状态未确认，已恢复文字；请先核对聊天，避免重复发送"
                            else error.message ?: "发送失败")
                        setSendBusy(false)
                    }
                    onResult?.invoke(null)
                }
            }
        }
    }

    private fun postSubmissionWithRetry(api: RemoteApi, queuePath: String, payload: JSONObject,
                                        sendImmediately: Boolean): JSONObject {
        for (attempt in 0..1) {
            try {
                val response = api.post("$queuePath/submit", payload)
                if (sendImmediately && !response.optBoolean("sent", false)) {
                    // Explicit immediate sends first enter the queue so the
                    // server can safely attempt them ahead of other messages.
                    try {
                        return api.post("$queuePath/send-now", JSONObject().put("message_id", payload.optString("id")))
                    } catch (error: Exception) {
                        // The original submission is already in the queue. A
                        // known unsupported or blocked immediate action must
                        // leave it there instead of restoring a duplicate draft.
                        if (error is RemoteApiException && error.statusCode in setOf(404, 409)) return response
                        throw error
                    }
                }
                return response
            } catch (error: Exception) {
                if (attempt > 0 || !isAmbiguousSubmissionFailure(error)) throw error
                // The server may already have accepted the first request.
                // Reuse its ID so its queue receipt prevents a second send.
            }
        }
        throw IOException("发送状态未确认")
    }

    private fun isAmbiguousSubmissionFailure(error: Exception): Boolean =
        error is IOException && (error !is RemoteApiException ||
            error.statusCode == 408 || error.statusCode == 429 || error.statusCode >= 500)

    private fun setSendBusy(busy: Boolean) {
        sendBusy = busy
        resendActionButtons.keys.forEach { button ->
            button.isEnabled = !busy && !queueEditPending && queueEditItem == null
            button.alpha = if (button.isEnabled) 1f else .4f
        }
        updateSendButton()
    }

    private fun updateSendButton() {
        updateComposerRunningGlow(running)
        if (!::sendButton.isInitialized) return
        val editingQueue = queueEditItem != null
        val preparing = attachmentPendingForCurrentDraft()
        val hasDraft = ::composerInput.isInitialized && (composerInput.text.isNotBlank() || selectedFiles.isNotEmpty())
        val threadBusy = running || activeThread?.let(::isThreadRunning) == true
        val queuedSendAvailable = hasDraft && !editingQueue && !queueEditPending && !sendBusy && !preparing &&
            activeThreadId?.let(::shouldQueueMessage) == true &&
            AntigravityMode.supportsImmediateSend(currentMode, threadBusy)
        val canContinue = activeThreadId?.let { threadTitleKey(it) in pausedThreadKeys } == true
        sendButton.isEnabled = !sendBusy && !preparing
        val showReplyStopIcon = running && !sendBusy && !preparing && !editingQueue && !hasDraft
        sendButton.setPixelAwareImageResource(if (showReplyStopIcon) R.drawable.ic_composer_pause else if (retroTheme) iconResource(when {
            sendBusy || preparing -> "refresh"
            editingQueue -> "check"
            hasDraft -> "send"
            canContinue -> "play"
            else -> "send"
        }) else when {
            sendBusy || preparing -> R.drawable.ic_composer_wait
            editingQueue -> R.drawable.ic_composer_confirm
            hasDraft -> R.drawable.ic_composer_send
            canContinue -> R.drawable.ic_composer_continue
            else -> R.drawable.ic_composer_send
        })
        sendButton.contentDescription = tr(when {
            preparing -> "正在处理附件…"
            editingQueue -> "确认修改排队消息"
            hasDraft -> if (queuedSendAvailable) "加入发送队列；长按插队发送" else if (running) "发送消息到排队" else "发送消息"
            running -> "暂停当前回复"
            canContinue -> "继续刚才中断的回复"
            else -> "发送消息"
        })
        sendButton.tooltipText = when {
            queuedSendAvailable -> tr("长按插队发送")
            editingQueue -> tr("确认修改排队消息")
            hasDraft -> tr("发送消息")
            else -> null
        }
        sendButton.imageTintList = retroIconTint(if (lightTheme) Color.WHITE else Color.rgb(35, 38, 43))
        sendButton.background = if (retroTheme) lollipopFabBackground(LOLLIPOP_PRIMARY)
            else rounded(if (lightTheme) Color.rgb(35, 38, 43) else Color.rgb(228, 230, 235), dp(17))
        updateImmediateSendHint(queuedSendAvailable)
    }

    private fun composerSendMode(): ComposerSendMode =
        ComposerSendMode.fromPreference(prefs.getString(KEY_COMPOSER_SEND_MODE, null))

    private fun setComposerSendMode(mode: ComposerSendMode) {
        prefs.edit().putString(KEY_COMPOSER_SEND_MODE, mode.value).apply()
        (composerInput as? ComposerInputView)?.let { input ->
            input.sendMode = mode
            composerNewline.visibility = if (mode == ComposerSendMode.ENTER) View.VISIBLE else View.GONE
            if (input.hasFocus()) (getSystemService(INPUT_METHOD_SERVICE) as? InputMethodManager)?.restartInput(input)
        }
    }

    private fun updateImmediateSendHint(available: Boolean) {
        val hint = composerSendHint ?: return
        hint.visibility = if (available) View.VISIBLE else View.GONE
        if (!available) {
            immediateSendTipPending?.let(handler::removeCallbacks)
            immediateSendTipPending = null
            return
        }
        if (prefs.getBoolean(KEY_IMMEDIATE_SEND_TIP_SEEN, false) || immediateSendTipPending != null) return
        val scope = draftStorageKey()
        val tip = Runnable {
            immediateSendTipPending = null
            if (foreground && hint === composerSendHint && hint.isShown && scope == draftStorageKey() &&
                settingsOverlay == null && browserScreen == null && !sidebarVisible) {
                prefs.edit().putBoolean(KEY_IMMEDIATE_SEND_TIP_SEEN, true).apply()
                showToast("点按发送会排队，长按发送可插队")
            }
        }
        immediateSendTipPending = tip
        handler.postDelayed(tip, 900)
    }

    private fun interruptTurn() {
        val threadId = activeThreadId ?: return
        if (sendBusy) return
        val key = threadTitleKey(threadId)
        val api = RemoteApi(endpoint, token)
        setSendBusy(true)
        io.execute {
            try {
                val response = api.post("/api/v1/codex/threads/${RemoteApi.encodePath(threadId)}/interrupt", JSONObject())
                handler.post {
                    if (!response.optBoolean("interrupted", false)) {
                        setSendBusy(false)
                        showStatus("当前回复已经结束，无法暂停")
                        refreshActiveThread(false)
                        return@post
                    }
                    pausedThreadKeys += key
                    if (activeThreadId == threadId && threadTitleKey(threadId) == key) {
                        showStatus("已暂停回复；点继续可从中断处续接")
                        running = false
                        setSendBusy(false)
                        renderHeader()
                        refreshActiveThread(false)
                    } else setSendBusy(false)
                }
            } catch (error: Exception) { handler.post { setSendBusy(false); showStatus(error.message ?: "暂停失败") } }
        }
    }

    private fun continueInterruptedTurn() {
        val threadId = activeThreadId ?: return
        val key = threadTitleKey(threadId)
        if (key !in pausedThreadKeys) return
        val payload = if (ChatEngines.fromThreadId(threadId) != "codex") {
            val text = if (appLanguage == "en")
                "Continue the interrupted reply from where it stopped. Do not repeat earlier content. Keep the conversation's language."
            else "请继续刚才被中断的回复，从停止处接着回答，避免重复已经说过的内容，并保持原对话语言。"
            queuedPayload(text, UUID.randomUUID().toString(), emptyList())
        } else JSONObject()
        val api = RemoteApi(endpoint, token)
        setSendBusy(true)
        io.execute {
            try {
                val response = api.post("/api/v1/codex/threads/${RemoteApi.encodePath(threadId)}/continue", payload)
                handler.post {
                    if (response.optBoolean("continued", false)) pausedThreadKeys.remove(key)
                    setSendBusy(false)
                    if (activeThreadId == threadId && threadTitleKey(threadId) == key) {
                        queuedMessages = response.optJSONArray("queue") ?: JSONArray()
                        running = response.optBoolean("continued", false)
                        renderQueue()
                        renderHeader()
                        refreshActiveThread(false)
                    }
                }
            } catch (error: Exception) {
                handler.post { setSendBusy(false); showStatus(error.message ?: "继续回复失败") }
            }
        }
    }

    private fun stopQueueEditRenewal() {
        queueEditRenewRunnable?.let(handler::removeCallbacks)
        queueEditRenewRunnable = null
    }

    private fun startQueueEditRenewal() {
        stopQueueEditRenewal()
        val itemId = queueEditItem?.optString("id") ?: return
        val threadId = queueEditThreadId ?: return
        val ownerId = queueEditOwnerId ?: return
        val editGeneration = queueEditGeneration
        val api = RemoteApi(endpoint, token)
        val task = object : Runnable {
            override fun run() {
                if (queueEditGeneration != editGeneration || queueEditItem?.optString("id") != itemId || queueEditOwnerId != ownerId) return
                io.execute {
                    runCatching {
                        api.post("/api/v1/codex/queue/${RemoteApi.encodePath(threadId)}/edit/renew", JSONObject()
                            .put("message_id", itemId).put("owner_id", ownerId))
                    }
                    handler.post {
                        if (queueEditGeneration == editGeneration && queueEditItem?.optString("id") == itemId && queueEditOwnerId == ownerId) {
                            handler.postDelayed(this, 60_000L)
                        }
                    }
                }
            }
        }
        queueEditRenewRunnable = task
        handler.postDelayed(task, 60_000L)
    }

    private fun abandonQueueEditForHome() {
        if (attachmentImport?.target?.editOwner != null) cancelAttachmentImport()
        queueEditGeneration++
        stopQueueEditRenewal()
        val itemId = queueEditItem?.optString("id")
        val threadId = queueEditThreadId
        val ownerId = queueEditOwnerId
        if (!itemId.isNullOrBlank() && !threadId.isNullOrBlank() && !ownerId.isNullOrBlank()) {
            val api = RemoteApi(endpoint, token)
            io.execute { runCatching {
                api.post("/api/v1/codex/queue/${RemoteApi.encodePath(threadId)}/edit/end", JSONObject()
                    .put("message_id", itemId).put("owner_id", ownerId))
            } }
        }
        queueEditItem = null
        queueEditThreadId = null
        queueEditOwnerId = null
        queueEditPending = false
        queueEditDraftFiles.clear()
        queueEditPreferences.clear()
    }

    private fun editQueuedMessage(item: JSONObject, recoverEditing: Boolean = false) {
        val threadId = activeThreadId ?: return
        if (queueEditPending) { showStatus("正在处理排队消息，请稍候"); return }
        if (queueEditItem != null) { showStatus("已有一条排队消息在输入框中编辑"); return }
        if (item.optString("deliveryState", "pending") != "pending" || item.has("sendAttempt") && !item.isNull("sendAttempt")) {
            showStatus("这条消息的送达状态待核对，暂不能编辑")
            return
        }
        if (item.optBoolean("editing") && !recoverEditing) {
            showConfirmDialog("取回排队编辑", "这条消息可能正在另一设备编辑。取回后，原编辑页面将无法再保存。", "取回") {
                editQueuedMessage(item, recoverEditing = true)
            }
            return
        }
        val ownerId = "android-${UUID.randomUUID()}"
        val editConnection = connectionGeneration
        val editGeneration = queueEditGeneration
        val editEndpoint = endpoint
        val editToken = token
        queueEditPending = true
        io.execute {
            try {
                val base = "/api/v1/codex/queue/${RemoteApi.encodePath(threadId)}"
                val api = RemoteApi(editEndpoint, editToken)
                if (recoverEditing) api.post("$base/edit/end", JSONObject()
                    .put("message_id", item.optString("id")).put("owner_id", ownerId))
                api.post("$base/edit/begin", JSONObject()
                    .put("message_id", item.optString("id")).put("owner_id", ownerId))
                handler.post {
                    queueEditPending = false
                    if (editConnection != connectionGeneration || editGeneration != queueEditGeneration || activeThreadId != threadId) {
                        io.execute { runCatching { api.post("$base/edit/end", JSONObject()
                            .put("message_id", item.optString("id")).put("owner_id", ownerId)) } }
                        return@post
                    }
                    queueEditItem = shallowCopyObject(item)
                    queueEditThreadId = threadId
                    queueEditOwnerId = ownerId
                    startQueueEditRenewal()
                    queueEditDraft = composerInput.text.toString()
                    queueEditDraftFiles = selectedFiles.toMutableList()
                    queueEditPreferences.clear()
                    ChatEngines.preferenceKeys.forEach { key ->
                        queueEditPreferences[key] = item.optString(ChatEngines.queueKey(key)).takeIf { it.isNotBlank() && it != "null" }
                    }
                    composerInput.setText(item.optString("originalText").ifBlank { item.optString("text") })
                    composerInput.setSelection(composerInput.text.length)
                    selectedFiles.clear()
                    item.optJSONArray("images")?.let { images ->
                        for (index in 0 until images.length()) images.optJSONObject(index)?.let { image ->
                            selectedFiles.add(shallowCopyObject(image).put("kind", "image"))
                        }
                    }
                    item.optJSONArray("documents")?.let { documents ->
                        for (index in 0 until documents.length()) documents.optJSONObject(index)?.let { document ->
                            selectedFiles.add(shallowCopyObject(document).put("kind", "document"))
                        }
                    }
                    composerInput.hint = tr("编辑排队消息…")
                    queueEditBar.visibility = View.VISIBLE
                    updateQueueEditImeSpacing()
                    updateQueueEditLayout()
                    renderAttachmentStrip()
                    updateComposerPreferences()
                    setSendBusy(false)
                    renderQueue()
                    composerInput.post {
                        if (queueEditItem?.optString("id") == item.optString("id")) {
                            composerInput.bringPointIntoView(composerInput.selectionEnd)
                        }
                    }
                }
            } catch (error: Exception) { handler.post {
                queueEditPending = false
                showStatus(error.message ?: "无法编辑这条排队消息")
                refreshQueue(false)
            } }
        }
    }

    private fun finishQueueEdit(save: Boolean, translatedText: String? = null) {
        val item = queueEditItem ?: return
        val threadId = queueEditThreadId ?: return
        val ownerId = queueEditOwnerId ?: return
        if (queueEditPending || attachmentPendingForCurrentDraft()) return
        val text = composerInput.text.toString().trim()
        if (save && text.isBlank() && selectedFiles.isEmpty()) {
            showStatus("消息内容和附件不能同时为空")
            return
        }
        if (save && !validateAntigravityDraft()) return
        if (save && translatedText == null && translateDraftBeforeSubmit(text) { finishQueueEdit(true, it) }) return
        val updated = if (save) {
            val outgoingText = translatedText ?: text
            val payload = queuedPayload(outgoingText, item.optString("id"))
            shallowCopyObject(item).apply {
                put("text", outgoingText)
                put("requestText", payload.optString("requestText"))
                if (outgoingText != text) put("originalText", text) else remove("originalText")
                put("images", payload.optJSONArray("images"))
                put("documents", payload.optJSONArray("documents"))
                ChatEngines.preferenceKeys.forEach { key ->
                    if (payload.has(key)) put(key, payload.opt(key)) else remove(key)
                }
                remove("editing")
                remove("sendAttempt")
            }
        } else null
        queueEditPending = true
        setSendBusy(true)
        io.execute {
            try {
                val api = RemoteApi(endpoint, token)
                val base = "/api/v1/codex/queue/${RemoteApi.encodePath(threadId)}"
                if (updated != null) api.post("$base/edit/update", updated)
                api.post("$base/edit/end", JSONObject().put("message_id", item.optString("id")).put("owner_id", ownerId))
                handler.post {
                    queueEditPending = false
                    stopQueueEditRenewal()
                    queueEditItem = null
                    queueEditThreadId = null
                    queueEditOwnerId = null
                    queueEditPreferences.clear()
                    updateQueueEditImeSpacing()
                    updateQueueEditLayout()
                    composerInput.setText(queueEditDraft)
                    selectedFiles = queueEditDraftFiles
                    queueEditDraftFiles = mutableListOf()
                    composerInput.hint = tr("发送消息…")
                    queueEditBar.visibility = View.GONE
                    renderAttachmentStrip()
                    updateComposerPreferences()
                    setSendBusy(false)
                    refreshQueue(false)
                }
            } catch (error: Exception) { handler.post {
                queueEditPending = false
                setSendBusy(false)
                showStatus(error.message ?: "修改排队消息失败")
                refreshQueue(false)
            } }
        }
    }

    private fun sendQueuedNow(item: JSONObject) {
        if (!AntigravityMode.supportsImmediateSend(currentMode, running || activeThread?.let(::isThreadRunning) == true)) {
            showStatus("Antigravity 回复中，消息会在当前回复结束后自动发送")
            return
        }
        if (queueEditPending || queueEditItem != null) {
            showStatus("请先保存或取消正在编辑的排队消息")
            return
        }
        if (item.has("sendAttempt") && !item.isNull("sendAttempt")) {
            showStatus("这条消息可能已经发送，请先核对聊天记录")
            return
        }
        if (item.optBoolean("editing")) {
            showConfirmDialog("结束排队编辑", "这条消息正在编辑。结束旧编辑并按原内容立即发送？", "结束并发送") {
                queueAction("edit/end", item) { queueAction("send-now", item) { refreshActiveThread(false) } }
            }
            return
        }
        queueAction("send-now", item) { refreshActiveThread(false) }
    }

    private fun removeQueuedMessage(item: JSONObject) = queueAction("remove", item) { }

    private fun queueAction(action: String, item: JSONObject, after: () -> Unit) {
        val threadId = activeThreadId ?: return
        val actionConnection = connectionGeneration
        io.execute {
            try {
                val result = RemoteApi(endpoint, token).post("/api/v1/codex/queue/${RemoteApi.encodePath(threadId)}/$action", queueIdBody(item))
                handler.post {
                    if (actionConnection != connectionGeneration || activeThreadId != threadId) return@post
                    queuedMessages = result.optJSONArray("queue") ?: JSONArray()
                    if (action == "send-now" && result.optBoolean("sent", false)) {
                        pausedThreadKeys.remove(threadTitleKey(threadId))
                    }
                    renderQueue()
                    updateSendButton()
                    refreshScheduledThreadIds()
                    if (result.optBoolean("sent", false)) refreshActiveThread(false)
                    if (action == "send-now" && !result.optBoolean("sent", false)) {
                        val first = queuedMessages.optJSONObject(0)
                        showStatus(first?.optString("blockedReason")?.takeIf { it.isNotBlank() }
                            ?: if (running) "当前回复仍在运行，暂未发送；消息保留在队列中" else "暂未确认发送，消息保留在队列中")
                    }
                    if (action != "send-now" || result.optBoolean("sent", false)) after()
                }
            } catch (error: Exception) { handler.post { showStatus(error.message ?: "队列操作失败") } }
        }
    }

    private fun queueIdBody(item: JSONObject) = JSONObject()
        .put("message_id", item.optString("id"))
        .put("owner_id", "android-${UUID.randomUUID()}")

    private fun setNewThreadModePickerOpen(open: Boolean) {
        if (newThreadModePickerOpen == open) return
        if (open && (queueEditPending || queueEditItem != null)) {
            showStatus("请先保存或取消排队消息编辑")
            return
        }
        newThreadModePickerOpen = open
        if (::sidebarNewThreadButton.isInitialized) {
            val description = tr(if (open) "取消选择新会话模式" else "新建对话")
            sidebarNewThreadButton.isSelected = open
            sidebarNewThreadButton.contentDescription = description
            sidebarNewThreadButton.tooltipText = description
        }
        if (::sidebarNewThreadModeHint.isInitialized) {
            val hint = sidebarNewThreadModeHint
            hint.animate().cancel()
            if (open) {
                hint.visibility = View.VISIBLE
                hint.alpha = 0f
                hint.translationY = -dp(4).toFloat()
                hint.animate().alpha(1f).translationY(0f).setDuration(160).start()
            } else {
                hint.animate().alpha(0f).translationY(-dp(3).toFloat()).setDuration(120).withEndAction {
                    if (!newThreadModePickerOpen) hint.visibility = View.GONE
                }.start()
            }
        }
        if (::sidebarCodexFilterButton.isInitialized && ::sidebarClaudeFilterButton.isInitialized) {
            updateSidebarEngineFilterButtons()
            listOf("codex" to sidebarCodexFilterButton, "claude-code" to sidebarClaudeFilterButton,
                ChatEngines.DEEPSEEK to sidebarDeepseekFilterButton,
                ChatEngines.ANTIGRAVITY to sidebarAntigravityFilterButton).forEachIndexed { index, (engine, button) ->
                button.animate().cancel()
                if (open) {
                    button.alpha = 0f
                    button.scaleX = .86f
                    button.scaleY = .86f
                    button.translationY = -dp(4).toFloat()
                    val targetAlpha = if (newThreadEngineUnavailableMessage(engine) == null) 1f else .55f
                    button.animate().alpha(targetAlpha).scaleX(1f).scaleY(1f).translationY(0f)
                        .setStartDelay(index * 32L).setDuration(180).start()
                } else {
                    button.alpha = 1f
                    button.scaleX = 1f
                    button.scaleY = 1f
                    button.translationY = 0f
                }
            }
        }
    }

    private fun newThreadEngineUnavailableMessage(engine: String): String? {
        if (engine == "codex") return null
        val status = when (engine) {
            "claude-code" -> claudeStatus
            ChatEngines.DEEPSEEK -> deepseekStatus
            ChatEngines.ANTIGRAVITY -> antigravityStatus
            else -> return null
        }
        if (status.length() == 0) return null
        val readiness = EngineStatus.readiness(engine, runtime, claudeStatus, deepseekStatus, antigravityStatus)
        if (readiness.ready) return null
        return if (engine == ChatEngines.DEEPSEEK && !status.optBoolean("available") && readiness.message == "正在检查 DeepSeek…") {
            "DeepSeek 不可用"
        } else readiness.message
    }

    private fun newThreadPreference(engine: String, key: String): String? {
        val activeEngine = activeThread?.optString("engine", currentMode) ?: currentMode
        val scope = connectionScopedKey(if (activeThreadId != null && activeEngine == engine) "$PREF_THREAD_PREFIX$activeThreadId" else PREF_DEFAULT)
        val value = prefs.getString("$scope:$key", null)
        return value?.takeIf { it.isNotBlank() && it != "null" }
    }

    private fun createThread(targetMode: String = currentMode) {
        if (queueEditPending || queueEditItem != null) { showStatus("请先保存或取消排队消息编辑"); return }
        if (targetMode !in ChatEngines.all) return
        newThreadEngineUnavailableMessage(targetMode)?.let { message ->
            showToast(message)
            when (targetMode) {
                "claude-code" -> refreshClaudeStatus()
                ChatEngines.DEEPSEEK -> refreshDeepseekStatus()
                ChatEngines.ANTIGRAVITY -> refreshAntigravityStatus()
            }
            return
        }
        val requestConnection = connectionGeneration
        val requestSelection = historySelectionGeneration
        val api = RemoteApi(endpoint, token)
        val requestId = UUID.randomUUID().toString()
        val body = JSONObject().put("engine", targetMode).put("request_id", requestId)
            .putOpt("model", newThreadPreference(targetMode, ChatEngines.modelKey(targetMode)))
        if (targetMode == "codex") body.put("approval_policy", newThreadPreference(targetMode, "approvalPolicy") ?: "on-request")
        io.execute {
            try {
                val thread = api.post("/api/v1/codex/threads", body)
                handler.post {
                    if (requestConnection != connectionGeneration) return@post
                    markKnownEmptyThread(thread.optString("id"))
                    refreshThreads(false)
                    if (requestSelection != historySelectionGeneration) return@post
                    selectThread(thread)
                    setSidebarVisible(false)
                }
            } catch (error: Exception) { handler.post {
                if (requestConnection == connectionGeneration) showStatus(error.message ?: "新建对话失败")
            } }
        }
    }

    private fun switchMode(targetMode: String) {
        if (queueEditPending || queueEditItem != null) { showStatus("请先保存或取消排队消息编辑"); return }
        val previousMode = currentMode
        if (targetMode == currentMode || targetMode !in ChatEngines.all) return
        if (targetMode == "claude-code" && !claudeAvailable) {
            showToast(claudeStatusMessage)
            return
        }
        dismissComposerPreferences()
        if (terminalOverlay != null) closeTerminal()
        persistCurrentDraft()
        rememberCurrentConnectionSelection()
        currentMode = targetMode
        if (targetMode == ChatEngines.ANTIGRAVITY) refreshAntigravityStatus()
        restoreComposerInputHeight()
        sidebarSelectionMode = false
        selectedSidebarThreadIds.clear()
        prefs.edit().putString(KEY_MODE, currentMode).apply()
        updateSidebarBrand()
        val rememberedId = prefs.getString(activeThreadStorageKey(targetMode), null)?.takeIf { it.isNotBlank() }
        val rememberedThread = rememberedId?.let { id ->
            findThread(id)?.takeIf { it.optString("engine", "codex") == targetMode }
                ?: if (threads.length() == 0) JSONObject().put("id", id).put("engine", targetMode) else null
        }
        clearLiveReply()
        activeThreadId = null
        activeThread = null
        queuedMessages = JSONArray()
        historyLoadingThreadId = null
        historyLoadError = null
        historySelectionGeneration += 1
        running = false
        if (::composerInput.isInitialized) composerInput.setText(prefs.getString(draftStorageKey(), ""))
        restoreCurrentDraftFiles()
        if (rememberedThread != null) {
            selectThread(rememberedThread, eagerDiskCache = true)
        } else {
            rememberCurrentConnectionSelection()
            renderMessages(false)
            renderQueue()
            renderHeader()
            renderSidebar(force = true)
        }
        showModeSwitchNotice(previousMode, currentMode)
    }

    private fun showThreadActions(anchor: View, thread: JSONObject) {
        val actions = listOf(
            MenuAction("打开", "open"),
            MenuAction(if (pinnedThreadIds.contains(thread.optString("id"))) "取消置顶" else "置顶", "pin"),
            MenuAction("重命名", "edit"),
            MenuAction("导出", "download"),
            MenuAction("引用", "quote"),
            MenuAction("删除聊天", "delete", destructive = true),
        )
        showActionPopup(anchor, threadTitle(thread), actions) { which ->
            when (which) {
                0 -> selectThread(thread)
                1 -> togglePin(thread)
                2 -> renameThread(thread)
                3 -> exportThread(thread)
                4 -> quoteThread(thread)
                5 -> deleteThread(thread)
            }
        }
    }

    private fun readThreadTranscript(thread: JSONObject, action: (String) -> Unit) {
        val threadId = thread.optString("id").takeIf { it.isNotBlank() } ?: return
        val generation = connectionGeneration
        val requestEndpoint = endpoint
        val requestToken = token
        val title = threadTitle(thread)
        val engine = thread.optString("engine", "codex")
        showStatus("正在读取完整对话…")
        runApi({
            val details = RemoteApi(requestEndpoint, requestToken).get(
                "/api/v1/codex/threads/${RemoteApi.encodePath(threadId)}?include_images=false",
            )
            if (details.optString("id") != threadId) throw IOException("服务器返回了不匹配的聊天记录。")
            if (details.optBoolean("historyPartial") || details.optBoolean("historyWindowed")) {
                throw IOException("完整聊天记录暂时不可用，请稍后重试。")
            }
            details.put("name", title)
            details.put("engine", engine)
            ThreadTranscript.create(details)
        }, { transcript ->
            if (generation != connectionGeneration) return@runApi
            action(transcript)
        }, { error ->
            if (generation == connectionGeneration) showStatus(error.message ?: "读取对话记录失败")
        })
    }

    private fun exportThread(thread: JSONObject) {
        readThreadTranscript(thread) { transcript ->
            val filename = ThreadTranscript.filename(thread, "对话导出")
            pendingThreadExport = transcript
            val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                type = "text/markdown"
                putExtra(Intent.EXTRA_TITLE, filename)
            }
            try {
                startActivityForResult(intent, REQUEST_THREAD_EXPORT)
            } catch (error: Exception) {
                pendingThreadExport = null
                showStatus(error.message ?: "无法打开保存文件界面")
            }
        }
    }

    private fun quoteThread(thread: JSONObject) {
        readThreadTranscript(thread) { transcript ->
            val name = ThreadTranscript.filename(thread, "对话引用")
            val existingDocuments = selectedFiles.filter { it.optString("kind") == "document" }
            if (existingDocuments.any { it.optString("name") == name && it.optString("content") == transcript }) {
                showStatus("这条对话已经在输入框中")
                return@readThreadTranscript
            }
            if (existingDocuments.size >= 8) {
                showStatus("单条消息最多附加 8 个文档")
                return@readThreadTranscript
            }
            selectedFiles.add(JSONObject().put("kind", "document").put("name", name).put("content", transcript))
            draftFilesByScope[draftStorageKey()] = selectedFiles.toMutableList()
            renderAttachmentStrip()
            setSidebarVisible(false)
            showToast("对话引用已加入输入框")
        }
    }

    private fun renameThread(thread: JSONObject) {
        val input = editField("聊天名称", thread.optString("name").ifBlank { thread.optString("preview") }, InputType.TYPE_CLASS_TEXT).apply { setSingleLine(true) }
        showInputDialog("聊天名称", input, "保存") {
            val name = input.text.toString().trim()
            if (name.isBlank()) return@showInputDialog false
            runApi({ RemoteApi(endpoint, token).post("/api/v1/codex/threads/${RemoteApi.encodePath(thread.optString("id"))}/name", JSONObject().put("name", name)) }, {
                displayedThreadTitles[threadTitleKey(thread.optString("id"))] = name
                refreshThreads(false)
                if (activeThreadId == thread.optString("id")) { activeThread?.put("name", name); renderHeader() }
            })
            true
        }
    }

    private fun togglePin(thread: JSONObject) {
        val id = thread.optString("id")
        val pinned = id in pinnedThreadIds
        runApi({ RemoteApi(endpoint, token).post("/api/v1/codex/threads/${RemoteApi.encodePath(id)}/pin", JSONObject().put("pinned", !pinned)) }, {
            if (pinned) pinnedThreadIds.remove(id) else pinnedThreadIds.add(id)
            renderSidebar(force = true)
        })
    }

    private fun deleteThread(thread: JSONObject) {
        showConfirmDialog("删除聊天", "删除“${threadTitle(thread)}”？此操作无法撤销。", "删除", destructive = true) {
            val id = thread.optString("id")
            runApi({ RemoteApi(endpoint, token).delete("/api/v1/codex/threads/${RemoteApi.encodePath(id)}") }, {
                if (activeThreadId == id) {
                    prefs.edit().remove(activeThreadStorageKey(currentMode)).apply()
                    clearLiveReply()
                    activeThreadId = null
                    activeThread = null
                    rememberCurrentConnectionSelection()
                    historyLoadingThreadId = null
                    historyLoadError = null
                    historySelectionGeneration += 1
                    queuedMessages = JSONArray()
                    running = false
                    selectedFiles.clear()
                    renderAttachmentStrip()
                    renderMessages(false)
                    renderQueue()
                    renderHeader()
                }
                syncRevisions.remove(id)
                clearKnownEmptyThread(id)
                draftFilesByScope.remove(connectionScopedKey("draft_${thread.optString("engine", currentMode)}_$id"))
                pendingUserMessages.remove(connectionScopedKey("draft_${thread.optString("engine", currentMode)}_$id"))
                prefs.edit().remove(connectionScopedKey("harness_question_replies_$id")).apply()
                displayedThreadTitles.remove(threadTitleKey(id))
                pausedThreadKeys.remove(threadTitleKey(id))
                refreshThreads(false)
            })
        }
    }

    private fun updateComposerPreferences() {
        if (!::composerPreferenceButton.isInitialized) return
        val (model, effort, permission) = composerPreferenceLabels()
        if (composerModelLabel.text.toString() != tr(model)) {
            composerModelLabel.text = tr(model)
            (composerModelLabel.parent as? HorizontalScrollView)?.scrollTo(0, 0)
        }
        composerEffortLabel.text = tr(effort)
        composerPreferenceButton.contentDescription = "${tr("模型")}: ${tr(model)}, ${tr("思考等级")}: ${tr(effort)}, ${tr("权限")}: ${tr(permission)}"
        composerPreferenceButton.tooltipText = composerPreferenceButton.contentDescription
        resizeComposerPreferenceButton()
        refreshComposerPreferenceMenu()
    }

    private fun resizeComposerPreferenceButton() {
        if (!::composerPreferenceButton.isInitialized) return
        val slot = composerPreferenceButton.parent as? FrameLayout ?: return
        if (slot.width <= 0) {
            slot.post { resizeComposerPreferenceButton() }
            return
        }
        val sidePadding = composerPreferenceButton.paddingLeft + composerPreferenceButton.paddingRight
        val reasoningWidth = ceil(composerEffortLabel.paint.measureText(composerEffortLabel.text.toString()).toDouble()).toInt()
        val spacing = dp(6)
        val availableForModel = (slot.width - sidePadding - spacing - reasoningWidth).coerceAtLeast(0)
        val modelWidth = ceil(composerModelLabel.paint.measureText(composerModelLabel.text.toString()).toDouble()).toInt()
            .coerceAtMost(min(dp(180), availableForModel))
        val desiredWidth = (sidePadding + spacing + reasoningWidth + modelWidth)
            .coerceAtMost(slot.width)
            .coerceAtLeast(min(composerPreferenceButton.minimumWidth, slot.width))
        val params = composerPreferenceButton.layoutParams ?: return
        if (params.width != desiredWidth) {
            params.width = desiredWidth
            composerPreferenceButton.layoutParams = params
        }
    }

    private fun composerPreferenceLabels(): Triple<String, String, String> {
        val modelKey = ChatEngines.modelKey(currentMode)
        val effortKey = ChatEngines.effortKey(currentMode)
        val selectedModel = preference(modelKey)
        val model = when (currentMode) {
            ChatEngines.ANTIGRAVITY -> antigravityModelLabel(selectedModel)
            ChatEngines.DEEPSEEK -> selectedModel ?: deepseekStatus.optString("model").ifBlank { "DeepSeek" }
            "claude-code" -> claudeModelLabel(selectedModel)
            else -> modelLabel(selectedModel)
        }
        val permission = when (currentMode) {
            ChatEngines.ANTIGRAVITY -> approvalLabel(AntigravityMode.selectedPermission(preference("antigravityApprovalPolicy")))
            ChatEngines.DEEPSEEK -> ChatEngines.permissions.firstOrNull { it.first == (preference("deepseekPermissionMode") ?: "workspace-write") }?.second ?: "工作区写入"
            "codex" -> approvalLabel(preference("approvalPolicy"))
            else -> claudePermissionLabel(preference("claudePermissionMode"))
        }
        return Triple(model, effortLabel(preference(effortKey)), permission)
    }

    private fun preference(key: String): String? {
        if (queueEditItem != null && queueEditPreferences.containsKey(key)) return queueEditPreferences[key]
        val scope = connectionScopedKey(activeThreadId?.let { "$PREF_THREAD_PREFIX$it" } ?: PREF_DEFAULT)
        val value = prefs.getString("$scope:$key", null)
        return value?.takeIf { it.isNotBlank() && it != "null" }
    }

    private fun draftStorageKey(): String = connectionScopedKey("draft_${currentMode}_${activeThreadId ?: "new"}")

    private fun restoreCurrentDraftFiles() {
        selectedFiles = draftFilesByScope[draftStorageKey()]?.toMutableList() ?: mutableListOf()
        renderAttachmentStrip()
    }

    private fun persistCurrentDraft() {
        if (::composerInput.isInitialized && queueEditItem == null) {
            val scope = draftStorageKey()
            prefs.edit().putString(scope, composerInput.text.toString()).apply()
            if (selectedFiles.isEmpty()) draftFilesByScope.remove(scope)
            else draftFilesByScope[scope] = selectedFiles.toMutableList()
        }
    }

    private fun savePreference(key: String, value: String?) {
        if (queueEditItem != null && key in ChatEngines.preferenceKeys) {
            queueEditPreferences[key] = value
            updateComposerPreferences()
            return
        }
        val scope = connectionScopedKey(activeThreadId?.let { "$PREF_THREAD_PREFIX$it" } ?: PREF_DEFAULT)
        prefs.edit().putString("$scope:$key", value ?: "").apply()
        updateComposerPreferences()
    }

    private fun showComposerPreferences() {
        if (composerPreferenceMenu != null && preferencePopup?.isShowing == true) {
            dismissComposerPreferences()
            return
        }
        val tabs = linkedMapOf<ComposerPreferenceSection, TextView>()
        val tabRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val options = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val scroll = ScrollView(this).apply {
            isVerticalScrollBarEnabled = false
            overScrollMode = View.OVER_SCROLL_NEVER
            addView(options, FrameLayout.LayoutParams(MATCH, WRAP))
        }
        val menu = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(6), dp(6), dp(6), dp(6))
            background = rounded(PANEL, dp(12), BORDER, dp(1))
            addView(tabRow, LinearLayout.LayoutParams(MATCH, dp(36)).apply { bottomMargin = dp(4) })
            addView(scroll, LinearLayout.LayoutParams(MATCH, 0, 1f))
        }
        ComposerPreferenceSection.values().filter { it != ComposerPreferenceSection.AGENT || currentMode == ChatEngines.DEEPSEEK }.forEach { section ->
            val tab = label(section.title, 11, SUBTLE, true).apply {
                gravity = Gravity.CENTER
                maxLines = 1
                ellipsize = android.text.TextUtils.TruncateAt.END
                isFocusable = false
                setOnClickListener {
                    val current = composerPreferenceMenu ?: return@setOnClickListener
                    if (current.view !== menu || current.section == section) return@setOnClickListener
                    current.section = section
                    refreshComposerPreferenceMenu()
                }
            }
            tabs[section] = tab
            tabRow.addView(tab, LinearLayout.LayoutParams(0, MATCH, 1f))
        }
        showPreferencePopup(composerPreferenceButton, menu, dp(244), composerMenu = true)
        composerPreferenceMenu = ComposerPreferenceMenu(menu, tabs, options, scroll, draftStorageKey(), queueEditItem)
        refreshComposerPreferenceMenu()
    }

    private fun dismissComposerPreferences() {
        val menu = composerPreferenceMenu ?: return
        if (preferencePopup?.contentView === menu.view) preferencePopup?.dismiss()
        composerPreferenceMenu = null
    }

    private fun refreshComposerPreferenceMenu() {
        val menu = composerPreferenceMenu ?: return
        if (menu.scope != draftStorageKey() || menu.queueItem !== queueEditItem) {
            dismissComposerPreferences()
            return
        }
        val labels = composerPreferenceLabels()
        val section = menu.section
        val choices = composerPreferenceChoices(section)
        val selected = selectedComposerPreference(section)
        val sectionChanged = menu.displayedSection != section
        if (!sectionChanged && menu.displayedChoices == choices && menu.displayedSelection == selected &&
            menu.displayedLabels == labels) return
        menu.displayedSelection = selected
        menu.displayedLabels = labels
        val (model, effort, permission) = labels
        menu.tabs.forEach { (section, tab) ->
            val active = section == menu.section
            val value = when (section) {
                ComposerPreferenceSection.AGENT -> selectedDeepseekAgent()
                ComposerPreferenceSection.MODEL -> model
                ComposerPreferenceSection.EFFORT -> effort
                ComposerPreferenceSection.PERMISSION -> permission
            }
            tab.isSelected = active
            tab.contentDescription = "${tr(section.title)}: ${tr(value)}"
            tab.setTextColor(if (active) TEXT else SUBTLE)
            tab.background = if (active) rounded(colorWithAlpha(ACCENT, .16f), dp(9))
                else ColorDrawable(Color.TRANSPARENT)
        }
        if (sectionChanged || menu.displayedChoices != choices) {
            menu.options.removeAllViews()
            menu.displayedSection = section
            menu.displayedChoices = choices
            choices.forEach { (value, name) ->
                val row = LinearLayout(this).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER_VERTICAL
                    setPadding(dp(8), dp(4), dp(8), dp(4))
                    minimumHeight = dp(36)
                    isFocusable = false
                    tag = value
                    setOnClickListener {
                        refreshComposerPreferenceMenu()
                        if (composerPreferenceMenu !== menu || menu.section != section ||
                            menu.displayedChoices.none { it.first == value }) return@setOnClickListener
                        if (selectedComposerPreference(section) != value) applyComposerPreference(section, value)
                        val nextSection = when (section) {
                            ComposerPreferenceSection.MODEL -> if (currentMode == ChatEngines.DEEPSEEK) ComposerPreferenceSection.AGENT else ComposerPreferenceSection.EFFORT
                            ComposerPreferenceSection.AGENT -> ComposerPreferenceSection.EFFORT
                            ComposerPreferenceSection.EFFORT -> ComposerPreferenceSection.PERMISSION
                            ComposerPreferenceSection.PERMISSION -> null
                        }
                        if (nextSection != null && composerPreferenceChoices(nextSection).isNotEmpty()) {
                            menu.section = nextSection
                            refreshComposerPreferenceMenu()
                        } else if (section == ComposerPreferenceSection.PERMISSION) {
                            dismissComposerPreferences()
                        }
                    }
                }
                row.addView(label(name, 12, SUBTLE).apply {
                    maxLines = 2
                    ellipsize = android.text.TextUtils.TruncateAt.END
                    importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
                }, LinearLayout.LayoutParams(0, WRAP, 1f))
                row.addView(ImageView(this).apply {
                    setPixelAwareImageResource(iconResource("check"))
                    imageTintList = retroIconTint(ACCENT)
                    importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
                }, LinearLayout.LayoutParams(dp(16), dp(16)).apply { leftMargin = dp(8) })
                menu.options.addView(row, LinearLayout.LayoutParams(MATCH, WRAP))
            }
            if (sectionChanged) menu.scroll.scrollTo(0, 0)
        }
        for (index in 0 until menu.options.childCount) {
            val row = menu.options.getChildAt(index) as LinearLayout
            val active = row.tag == selected
            val text = row.getChildAt(0) as TextView
            row.isSelected = active
            row.background = if (active) rounded(colorWithAlpha(ACCENT, .12f), dp(9))
                else ColorDrawable(Color.TRANSPARENT)
            row.contentDescription = "${text.text}${if (active) ", ${tr("已选择")}" else ""}"
            text.setTextColor(if (active) TEXT else SUBTLE)
            text.typeface = themedTypeface(active)
            row.getChildAt(1).visibility = if (active) View.VISIBLE else View.INVISIBLE
        }
    }

    private fun selectedDeepseekAgent(): String =
        activeThread?.takeIf { it.optBoolean("deepseekAgentPresetLocked") }?.optString("deepseekAgentPreset")
            ?.takeIf { it.isNotBlank() } ?: preference("deepseekAgentPreset") ?: "standard"

    private fun selectedComposerPreference(section: ComposerPreferenceSection): String = when (section) {
        ComposerPreferenceSection.MODEL -> preference(ChatEngines.modelKey(currentMode)) ?: "default"
        ComposerPreferenceSection.AGENT -> selectedDeepseekAgent()
        ComposerPreferenceSection.EFFORT -> preference(ChatEngines.effortKey(currentMode)) ?: "default"
        ComposerPreferenceSection.PERMISSION -> when (currentMode) {
            ChatEngines.ANTIGRAVITY -> AntigravityMode.selectedPermission(preference("antigravityApprovalPolicy"))
            ChatEngines.DEEPSEEK -> preference("deepseekPermissionMode") ?: "workspace-write"
            "codex" -> preference("approvalPolicy") ?: "on-request"
            else -> preference("claudePermissionMode") ?: "default"
        }
    }

    private fun composerPreferenceChoices(section: ComposerPreferenceSection): List<Pair<String, String>> = when (section) {
        ComposerPreferenceSection.MODEL -> when (currentMode) {
            ChatEngines.ANTIGRAVITY -> antigravityModelChoices()
            ChatEngines.DEEPSEEK -> (listOf("default" to ("${tr("电脑端默认模型")} · ${deepseekStatus.optString("model").ifBlank { "DeepSeek" }}")) +
                listOfNotNull(preference("deepseekModel"), "deepseek-v4-flash", "deepseek-v4-pro").distinct().map { it to it })
            "codex" -> listOf("default" to "默认") + (0 until models.length()).mapNotNull { index ->
                val model = models.optJSONObject(index) ?: return@mapNotNull null
                val value = model.optString("model").ifBlank { model.optString("id") }
                if (value.isBlank() || value == "default") null else value to model.optString("displayName").ifBlank { value }
            }
            else -> listOf("default" to "本机默认模型", "opus" to "Claude Opus", "sonnet" to "Claude Sonnet", "fable" to "Claude Fable")
        }
        ComposerPreferenceSection.AGENT -> {
            val locked = activeThread?.optBoolean("deepseekAgentPresetLocked") == true
            val supported = deepseekStatus.optJSONArray("agentPresets")
            if (locked) listOf(selectedDeepseekAgent() to "${selectedDeepseekAgent()} · ${tr("已绑定当前对话")}")
            else ChatEngines.agents.filter { supported == null || (0 until supported.length()).any { i -> supported.optString(i) == it.first } }
        }
        ComposerPreferenceSection.EFFORT -> {
            val values = when (currentMode) {
                ChatEngines.ANTIGRAVITY -> antigravityEffortChoices()
                ChatEngines.DEEPSEEK -> {
                    val model = preference("deepseekModel") ?: deepseekStatus.optString("model")
                    val supported = deepseekStatus.optJSONObject("reasoningEffortsByModel")?.optJSONArray(model)
                    (if (supported != null) (0 until supported.length()).map { supported.getString(it) }
                        else listOf("default", "high", "max")).map { it to effortLabel(it) }
                }
                "codex" -> {
                    val selected = preference("model")
                    val model = (0 until models.length()).mapNotNull { models.optJSONObject(it) }.firstOrNull {
                        it.optString("model").ifBlank { it.optString("id") } == selected
                    }
                    val efforts = model?.optJSONArray("supportedReasoningEfforts")
                    if (efforts != null && efforts.length() > 0) (0 until efforts.length()).mapNotNull { index ->
                        val effort = efforts.optJSONObject(index)?.optString("reasoningEffort") ?: return@mapNotNull null
                        effort to effortLabel(effort)
                    } else listOf("minimal" to "Minimal", "low" to "Low", "medium" to "Medium", "high" to "High", "xhigh" to "xhigh")
                }
                else -> listOf("low" to "Low", "medium" to "Medium", "high" to "High", "xhigh" to "xhigh", "max" to "Max")
            }
            (listOf("default" to "Default") + values).distinctBy { it.first }
        }
        ComposerPreferenceSection.PERMISSION -> when (currentMode) {
            ChatEngines.ANTIGRAVITY -> listOf("on-request" to "请求批准", "never" to "完全访问")
            ChatEngines.DEEPSEEK -> ChatEngines.permissions.filter { it.first != "plan" || selectedDeepseekAgent() != "minimal" }
            "codex" -> listOf("on-request" to "请求批准", "untrusted" to "帮我批准", "never" to "完全访问")
            else -> listOf("default" to "本机默认权限", "manual" to "手动确认", "acceptEdits" to "自动接受编辑",
                "auto" to "自动模式", "dontAsk" to "不询问（拒绝需授权操作）", "plan" to "计划模式")
        }
    }

    private fun applyComposerPreference(section: ComposerPreferenceSection, value: String) {
        when (section) {
            ComposerPreferenceSection.MODEL -> {
                savePreference(ChatEngines.modelKey(currentMode), value.takeIf { it != "default" })
                if (currentMode == "codex") savePreference("effort", modelDefaultEffort(value))
                if (currentMode == ChatEngines.ANTIGRAVITY) savePreference("antigravityEffort", null)
                if (currentMode == ChatEngines.DEEPSEEK) savePreference("deepseekEffort", null)
            }
            ComposerPreferenceSection.AGENT -> {
                if (activeThread?.optBoolean("deepseekAgentPresetLocked") != true) {
                    savePreference("deepseekAgentPreset", value)
                    if (value == "minimal" && preference("deepseekPermissionMode") == "plan") savePreference("deepseekPermissionMode", "workspace-write")
                }
            }
            ComposerPreferenceSection.EFFORT -> savePreference(ChatEngines.effortKey(currentMode), value.takeIf { it != "default" })
            ComposerPreferenceSection.PERMISSION -> when (currentMode) {
                ChatEngines.ANTIGRAVITY -> savePreference("antigravityApprovalPolicy", value)
                ChatEngines.DEEPSEEK -> savePreference("deepseekPermissionMode", value)
                "codex" -> {
                    savePreference("approvalPolicy", value)
                    val threadId = activeThreadId
                    if (threadId != null && queueEditItem == null) runApi({ RemoteApi(endpoint, token).post("/api/v1/codex/threads/${RemoteApi.encodePath(threadId)}/settings", JSONObject().put("approval_policy", value)) })
                }
                else -> savePreference("claudePermissionMode", value)
            }
        }
    }

    private fun showChoicePopup(anchor: View, title: String, choices: List<Pair<String, String>>, selected: String?, onChoice: (String) -> Unit) {
        val menu = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(5), dp(4), dp(5), dp(4))
            background = rounded(PANEL, dp(12), BORDER, dp(1))
        }
        menu.addView(label(title, 11, MUTED, true).apply {
            setPadding(dp(7), 0, dp(7), dp(3))
        }, LinearLayout.LayoutParams(MATCH, WRAP))
        val options = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        choices.forEach { (value, name) ->
            val isSelected = value == selected
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(dp(8), dp(1), dp(8), dp(1))
                minimumHeight = dp(30)
                background = if (isSelected) rounded(PANEL_INSET, dp(7)) else ColorDrawable(Color.TRANSPARENT)
                isClickable = true
                isFocusable = false
                setOnClickListener {
                    preferencePopup?.dismiss()
                    onChoice(value)
                }
            }
            row.addView(label(name, 12, if (isSelected) TEXT else SUBTLE, isSelected).apply {
                maxLines = 2
                ellipsize = android.text.TextUtils.TruncateAt.END
            }, LinearLayout.LayoutParams(0, WRAP, 1f))
            if (isSelected) row.addView(ImageView(this).apply {
                setPixelAwareImageResource(iconResource("check"))
                imageTintList = retroIconTint(ACCENT)
                contentDescription = "已选择"
            }, LinearLayout.LayoutParams(dp(16), dp(16)).apply { leftMargin = dp(6) })
            options.addView(row, LinearLayout.LayoutParams(MATCH, WRAP))
        }
        val scroll = ScrollView(this).apply {
            isVerticalScrollBarEnabled = false
            overScrollMode = View.OVER_SCROLL_NEVER
            addView(options, FrameLayout.LayoutParams(MATCH, WRAP))
        }
        menu.addView(scroll, LinearLayout.LayoutParams(MATCH, 0, 1f))
        showPreferencePopup(anchor, menu, dp(32) + choices.size * dp(32))
    }

    private fun showPreferencePopup(anchor: View, menu: View, preferredHeight: Int, composerMenu: Boolean = false) {
        preferencePopup?.dismiss()
        val anchorLocation = IntArray(2)
        val rootLocation = IntArray(2)
        anchor.getLocationOnScreen(anchorLocation)
        root.getLocationOnScreen(rootLocation)
        val availableAbove = anchorLocation[1] - rootLocation[1] - systemInsetTop - dp(11)
        val maxHeight = min(dp(244), availableAbove.coerceAtLeast(dp(118)))
        val menuHeight = min(preferredHeight, maxHeight)
        val popupWidth = min(dp(if (composerMenu && currentMode == ChatEngines.DEEPSEEK) 288 else 224), (root.width - dp(28)).coerceAtLeast(dp(190)))
        val x = (anchorLocation[0] - rootLocation[0])
            .coerceIn(dp(10), (root.width - popupWidth - dp(10)).coerceAtLeast(dp(10)))
        val anchorTop = anchorLocation[1] - rootLocation[1]
        val above = anchorTop - menuHeight - dp(5)
        val y = above.coerceAtLeast(systemInsetTop + dp(6))
        val glass = composerMenu && !retroTheme
        if (glass) {
            menu.background = composerMenuGlassBackground(Rect(x, y, x + popupWidth, y + menuHeight))
            menu.outlineProvider = object : ViewOutlineProvider() {
                override fun getOutline(view: View, outline: Outline) {
                    outline.setRoundRect(0, 0, view.width, view.height, dp(16).toFloat())
                }
            }
            menu.clipToOutline = true
        }
        val popup = PopupWindow(menu, popupWidth, menuHeight, false).apply {
            setBackgroundDrawable(if (glass) object : ColorDrawable(Color.TRANSPARENT) {
                override fun getOutline(outline: Outline) {
                    outline.setRoundRect(bounds, dp(16).toFloat())
                    outline.alpha = .65f
                }
            } else ColorDrawable(Color.TRANSPARENT))
            elevation = dp(12).toFloat()
            isTouchable = true
            isOutsideTouchable = !composerMenu
            isClippingEnabled = true
            inputMethodMode = PopupWindow.INPUT_METHOD_NOT_NEEDED
            softInputMode = WindowManager.LayoutParams.SOFT_INPUT_ADJUST_NOTHING
            setOnDismissListener {
                if (preferencePopup === this) preferencePopup = null
                if (composerPreferenceMenu?.view === menu) composerPreferenceMenu = null
            }
        }
        preferencePopup = popup
        popup.showAtLocation(root, Gravity.TOP or Gravity.START, x, y)
    }

    private data class MenuAction(val title: String, val icon: String, val destructive: Boolean = false)

    private fun showActionPopup(anchor: View, title: String, actions: List<MenuAction>, onChoice: (Int) -> Unit) {
        preferencePopup?.dismiss()
        val popupWidth = min(dp(244), (root.width - dp(20)).coerceAtLeast(dp(204)))
        val estimatedHeight = dp(36) + actions.size * dp(38) + dp(10)
        val menu = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(6), dp(5), dp(6), dp(5))
            background = rounded(PANEL, dp(12), BORDER, dp(1))
            addView(label(title, 11, MUTED, true).apply {
                maxLines = 1
                ellipsize = android.text.TextUtils.TruncateAt.END
                setPadding(dp(9), dp(2), dp(9), dp(5))
            }, LinearLayout.LayoutParams(MATCH, dp(31)))
        }
        actions.forEachIndexed { index, action ->
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(dp(9), 0, dp(9), 0)
                background = if (retroTheme) lollipopRipple() else ColorDrawable(Color.TRANSPARENT)
                isClickable = true
                isFocusable = false
                contentDescription = tr(action.title)
                setOnClickListener {
                    preferencePopup?.dismiss()
                    onChoice(index)
                }
            }
            row.addView(ImageView(this).apply {
                setPixelAwareImageResource(iconResource(action.icon))
                imageTintList = when (action.icon) {
                    "codex" -> ColorStateList.valueOf(brandIconTint("codex"))
                    "claude" -> ColorStateList.valueOf(brandIconTint("claude-code"))
                    "deepseek" -> ColorStateList.valueOf(brandIconTint(ChatEngines.DEEPSEEK))
                    else -> retroIconTint(if (action.destructive) ERROR else SUBTLE)
                }
            }, LinearLayout.LayoutParams(dp(17), dp(17)).apply { rightMargin = dp(9) })
            row.addView(label(action.title, 12, if (action.destructive) ERROR else TEXT), LinearLayout.LayoutParams(0, WRAP, 1f))
            menu.addView(row, LinearLayout.LayoutParams(MATCH, dp(38)))
        }
        val popup = PopupWindow(menu, popupWidth, WRAP, true).apply {
            setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
            elevation = dp(12).toFloat()
            animationStyle = R.style.SidebarMenuAnimation
            isOutsideTouchable = true
            isClippingEnabled = true
            setOnDismissListener {
                if (preferencePopup === this) preferencePopup = null
                if (sidebarRenderDirty && sidebarVisible) root.post {
                    if (sidebarRenderDirty && preferencePopup?.isShowing != true) renderSidebar(force = true)
                }
            }
        }
        preferencePopup = popup
        val anchorLocation = IntArray(2)
        val rootLocation = IntArray(2)
        anchor.getLocationOnScreen(anchorLocation)
        root.getLocationOnScreen(rootLocation)
        val x = (anchorLocation[0] - rootLocation[0] + anchor.width - popupWidth)
            .coerceIn(dp(10), (root.width - popupWidth - dp(10)).coerceAtLeast(dp(10)))
        val above = anchorLocation[1] - rootLocation[1] - estimatedHeight - dp(4)
        val below = anchorLocation[1] - rootLocation[1] + anchor.height + dp(4)
        val y = (if (above >= dp(8)) above else below)
            .coerceIn(dp(8), (root.height - estimatedHeight - dp(8)).coerceAtLeast(dp(8)))
        popup.showAtLocation(root, Gravity.TOP or Gravity.START, x, y)
    }

    private fun showInputDialog(
        title: String,
        input: EditText,
        positiveLabel: String,
        cancelLabel: String = "取消",
        onCancel: (() -> Unit)? = null,
        onPositive: () -> Boolean,
    ) {
        val dialog = Dialog(this)
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE)
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(15), dp(18), dp(12))
            background = rounded(OPAQUE_PANEL, dp(14), BORDER, dp(1))
        }
        card.addView(label(title, 15, TEXT, true), widthWrap())
        card.addView(input, LinearLayout.LayoutParams(MATCH, if (input.minLines > 1) dp(112) else dp(46)).apply { topMargin = dp(12) })
        val actions = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.END }
        actions.addView(dialogTextButton(cancelLabel, MUTED) {
            dialog.dismiss()
            onCancel?.invoke()
        }, LinearLayout.LayoutParams(WRAP, dp(38)))
        actions.addView(dialogTextButton(positiveLabel, ACCENT) {
            if (onPositive()) dialog.dismiss()
        }, LinearLayout.LayoutParams(WRAP, dp(38)).apply { leftMargin = dp(8) })
        card.addView(actions, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(8) })
        dialog.setContentView(card)
        dialog.show()
        dialog.window?.apply {
            setBackgroundDrawableResource(android.R.color.transparent)
            setLayout(min(dp(360), resources.displayMetrics.widthPixels - dp(28)), WRAP)
            setGravity(Gravity.CENTER)
        }
        input.requestFocus()
    }

    private fun showConfirmDialog(title: String, message: String, confirmLabel: String, destructive: Boolean = false, onConfirm: () -> Unit) {
        val dialog = Dialog(this)
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE)
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(15), dp(18), dp(12))
            background = rounded(OPAQUE_PANEL, dp(14), BORDER, dp(1))
        }
        card.addView(label(title, 15, TEXT, true), widthWrap())
        card.addView(label(message, 12, SUBTLE).apply {
            setPadding(0, dp(7), 0, dp(3))
            setLineSpacing(dp(2).toFloat(), 1.08f)
        }, widthWrap())
        val actions = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.END }
        actions.addView(dialogTextButton("取消", MUTED) { dialog.dismiss() }, LinearLayout.LayoutParams(WRAP, dp(38)))
        actions.addView(dialogTextButton(confirmLabel, if (destructive) ERROR else ACCENT) {
            dialog.dismiss()
            onConfirm()
        }, LinearLayout.LayoutParams(WRAP, dp(38)).apply { leftMargin = dp(8) })
        card.addView(actions, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(7) })
        dialog.setContentView(card)
        dialog.show()
        dialog.window?.apply {
            setBackgroundDrawableResource(android.R.color.transparent)
            setLayout(min(dp(360), resources.displayMetrics.widthPixels - dp(28)), WRAP)
            setGravity(Gravity.CENTER)
        }
    }

    private fun modelDefaultEffort(modelName: String): String? {
        val model = (0 until models.length()).mapNotNull { models.optJSONObject(it) }.firstOrNull {
            it.optString("model").ifBlank { it.optString("id") } == modelName
        } ?: return null
        return model.optString("defaultReasoningEffort").takeIf { it.isNotBlank() && it != "null" }
    }

    private fun showSettings(restoreScrollY: Int = 0) {
        if (settingsOverlay != null) return
        if (sidebarVisible) setSidebarVisible(false)

        val overlay = FrameLayout(this).apply {
            background = if (retroTheme) lollipopSystemBarsBackground(DARK) else wallpaperBackground(DARK)
            elevation = dp(16).toFloat()
        }
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.TRANSPARENT)
            tag = TAG_INSET_CONTENT
        }
        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(14), dp(4), dp(14), dp(4))
            background = if (retroTheme) android1SettingsActionBarBackground() else ColorDrawable(Color.TRANSPARENT)
        }
        header.addView(iconButton("back", "返回聊天") { closeSettings(animated = true) }.apply {
            if (retroTheme) {
                imageTintList = null
                background = android1SegmentButtonBackground()
            }
        }, LinearLayout.LayoutParams(dp(if (retroTheme) 48 else 40), dp(if (retroTheme) 48 else 40)))
        val titleCopy = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(8), 0, 0, 0) }
            titleCopy.addView(label("设置", if (retroTheme) 20 else 17, if (pixelTheme) PIXEL_TEXT else if (retroTheme) Color.WHITE else TEXT, true), widthWrap())
        titleCopy.addView(label("偏好保存在本机", if (retroTheme) 12 else 10, if (retroTheme) Color.rgb(205, 211, 209) else MUTED), widthWrap())
        header.addView(titleCopy, LinearLayout.LayoutParams(0, WRAP, 1f))
        layout.addView(header, LinearLayout.LayoutParams(MATCH, dp(if (retroTheme) 48 else 56)))

        val scroll = ScrollView(this).apply {
            isVerticalScrollBarEnabled = false
            overScrollMode = View.OVER_SCROLL_NEVER
            clipToPadding = false
            setPadding(dp(14), dp(5), dp(14), dp(18))
        }
        val content = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        scroll.addView(content, LinearLayout.LayoutParams(MATCH, WRAP))
        settingsScroll = scroll
        layout.addView(scroll, LinearLayout.LayoutParams(MATCH, 0, 1f))
        overlay.addView(layout, FrameLayout.LayoutParams(MATCH, MATCH))
        root.addView(overlay, FrameLayout.LayoutParams(MATCH, MATCH))
        settingsOverlay = overlay
        updateInsetAwareOverlays()

        val settingsAccent = if (retroTheme) LOLLIPOP_PRIMARY else ASSISTANT_NAME_ACCENT
        fun section(title: String, description: String = ""): LinearLayout {
            val background = if (retroTheme) rounded(PANEL, dp(2), BORDER, dp(1))
                else rounded(if (themeName == "custom") colorWithAlpha(OPAQUE_PANEL, .72f) else PANEL, dp(18))
            val binding = ThemeSettingsPanel(nativeChatUi).section(title, description, settingsSectionIcon(title),
                title in expandedSettingsSections, background) { open ->
                if (open) expandedSettingsSections += title else expandedSettingsSections -= title
                prefs.edit().putStringSet(KEY_EXPANDED_SETTINGS_SECTIONS, expandedSettingsSections.toSet()).apply()
            }
            content.addView(binding.card, LinearLayout.LayoutParams(MATCH, WRAP).apply { bottomMargin = dp(8) })
            return binding.body
        }

        val appearance = section("主题", "选择工作区色彩；自定义主题支持背景图片与颜色。")
        listOf(
            Triple("light", "白色", "清爽明亮"),
            Triple("dark", "黑色", "低光阅读"),
            Triple("warm", "暖色", "柔和纸感"),
            Triple("lollipop", "旧经典", "银灰金属与早期 Droid 经典样式"),
            Triple("pixel", "像素风", "深蓝像素面板与独立像素图标"),
            Triple("custom", "自定义主题", "颜色、图片与透明度"),
        ).forEach { (theme, title, description) ->
            val selected = themeName == theme
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(dp(11), dp(8), dp(11), dp(8))
                background = if (retroTheme) lollipopSelectableRow(selected) else if (selected) {
                    rounded(colorWithAlpha(settingsAccent, if (lightTheme) .12f else .18f), dp(10))
                } else rounded(Color.TRANSPARENT, dp(10))
                isClickable = true
                isFocusable = false
                setOnClickListener { applyThemeFromSettings(theme) }
            }
            val copy = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
            copy.addView(label(title, 13, TEXT, selected), widthWrap())
            copy.addView(label(description, 10, MUTED), widthWrap())
            row.addView(copy, LinearLayout.LayoutParams(0, WRAP, 1f))
            row.addView(ImageView(this).apply {
                setPixelAwareImageResource(iconResource("check"))
                imageTintList = retroIconTint(settingsAccent)
                visibility = if (selected) View.VISIBLE else View.INVISIBLE
                contentDescription = if (selected) "已选择" else null
            }, LinearLayout.LayoutParams(dp(18), dp(18)).apply { leftMargin = dp(8); rightMargin = dp(4) })
            appearance.addView(row, LinearLayout.LayoutParams(MATCH, WRAP).apply { bottomMargin = dp(4) })
        }

        if (themeName == "custom") {
            appearance.addView(settingsThemeColorRow("背景颜色", "作为半透明面板背后的底色。", prefs.getString(KEY_CUSTOM_BACKGROUND, DEFAULT_CUSTOM_BACKGROUND).orEmpty(), DEFAULT_CUSTOM_BACKGROUND) {
                showThemeColorDialog("背景颜色", KEY_CUSTOM_BACKGROUND, DEFAULT_CUSTOM_BACKGROUND)
            }, LinearLayout.LayoutParams(MATCH, WRAP).apply { bottomMargin = dp(5) })
            appearance.addView(settingsThemeColorRow("字体颜色", "应用于界面文字和控件。", prefs.getString(KEY_CUSTOM_TEXT, DEFAULT_CUSTOM_TEXT).orEmpty(), DEFAULT_CUSTOM_TEXT) {
                showThemeColorDialog("字体颜色", KEY_CUSTOM_TEXT, DEFAULT_CUSTOM_TEXT)
            }, LinearLayout.LayoutParams(MATCH, WRAP).apply { bottomMargin = dp(5) })
            val selectedImage = prefs.getString(KEY_CUSTOM_BACKGROUND_IMAGE, null)
            appearance.addView(settingsThemeImageRow(!selectedImage.isNullOrBlank()), LinearLayout.LayoutParams(MATCH, WRAP))
            val transparencyRow = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(2), dp(7), dp(2), 0) }
            val transparencyHeader = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
            transparencyHeader.addView(label("背景透明度", 12, SUBTLE), LinearLayout.LayoutParams(0, WRAP, 1f))
            val transparencyValue = prefs.getInt(KEY_BACKGROUND_TRANSPARENCY, 0).coerceIn(0, 100)
            val transparencyLabel = label("$transparencyValue%", 12, TEXT, true)
            transparencyHeader.addView(transparencyLabel, widthWrap())
            transparencyRow.addView(transparencyHeader, widthWrap())
            transparencyRow.addView(label("数值越高，全局背景图片越透明。", 10, MUTED), widthWrap())
            val transparencySeek = SeekBar(this).apply {
                max = 100
                progress = transparencyValue
                progressTintList = ColorStateList.valueOf(ACCENT)
                thumbTintList = ColorStateList.valueOf(ACCENT)
                progressBackgroundTintList = ColorStateList.valueOf(BORDER)
                contentDescription = "背景透明度"
            }
            transparencySeek.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(seekBar: SeekBar, progress: Int, fromUser: Boolean) {
                    transparencyLabel.text = "$progress%"
                    if (fromUser) {
                        previewBackgroundTransparency = progress
                        updateCustomThemeBackgroundPreview()
                    }
                }
                override fun onStartTrackingTouch(seekBar: SeekBar) = Unit
                override fun onStopTrackingTouch(seekBar: SeekBar) {
                    prefs.edit().putInt(KEY_BACKGROUND_TRANSPARENCY, seekBar.progress).apply()
                    previewBackgroundTransparency = null
                    updateCustomThemeBackgroundPreview()
                }
            })
            transparencyRow.addView(transparencySeek, LinearLayout.LayoutParams(MATCH, dp(38)))
            appearance.addView(transparencyRow, widthWrap())
        }

        val display = section("显示", "字体大小会同时影响聊天、输入框、侧栏、文件区和设置页面。")
        val sizeRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        val currentFontAdjustment = globalFontAdjustment()
        val sizeLabel = label(if (currentFontAdjustment == 0) "标准" else "${if (currentFontAdjustment > 0) "+" else ""}${currentFontAdjustment} px", 13, TEXT, true)
        sizeRow.addView(label("全局字体", 12, SUBTLE), LinearLayout.LayoutParams(0, WRAP, 1f))
        sizeRow.addView(sizeLabel, LinearLayout.LayoutParams(WRAP, WRAP))
        display.addView(sizeRow, widthWrap())
        val fontSeek = SeekBar(this).apply {
            max = 9
            progress = currentFontAdjustment + 3
            progressTintList = ColorStateList.valueOf(ACCENT)
            thumbTintList = ColorStateList.valueOf(ACCENT)
            progressBackgroundTintList = ColorStateList.valueOf(BORDER)
            contentDescription = "全局字体大小"
        }
        fontSeek.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(seekBar: SeekBar, progress: Int, fromUser: Boolean) {
                val adjustment = progress - 3
                sizeLabel.text = if (adjustment == 0) "标准" else "${if (adjustment > 0) "+" else ""}${adjustment} px"
                if (fromUser) {
                    previewFontAdjustment = adjustment
                    applyGlobalFontAdjustment(root)
                }
            }
            override fun onStartTrackingTouch(seekBar: SeekBar) = Unit
            override fun onStopTrackingTouch(seekBar: SeekBar) {
                val adjustment = seekBar.progress - 3
                prefs.edit().putInt(KEY_GLOBAL_FONT_ADJUSTMENT, adjustment).apply()
                previewFontAdjustment = null
                applyGlobalFontAdjustment(root)
            }
        })
        display.addView(fontSeek, LinearLayout.LayoutParams(MATCH, dp(56)).apply {
            topMargin = dp(2)
            fontSeek.setPadding(0, dp(10), 0, dp(10))
        })

        val languageSection = section("语言", "选择 APP 界面使用的语言；聊天和文件内容保持原文。")
        listOf("zh" to "简体中文", "en" to "English").forEach { (code, title) ->
            val selected = appLanguage == code
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(dp(12), 0, dp(12), 0)
                background = if (retroTheme) lollipopSelectableRow(selected) else rounded(if (selected) colorWithAlpha(settingsAccent, .12f) else Color.TRANSPARENT, dp(9))
                isClickable = true
                isFocusable = true
                setOnClickListener {
                    if (appLanguage != code) {
                        prefs.edit().putString(KEY_APP_LANGUAGE, code).apply()
                        rerenderAppKeepSettings()
                    }
                }
            }
            row.addView(label(title, 13, TEXT, selected), LinearLayout.LayoutParams(0, WRAP, 1f))
            if (selected) row.addView(ImageView(this).apply {
                setPixelAwareImageResource(iconResource("check"))
                imageTintList = retroIconTint(settingsAccent)
                contentDescription = tr("已选择")
            }, LinearLayout.LayoutParams(dp(18), dp(18)))
            languageSection.addView(row, LinearLayout.LayoutParams(MATCH, dp(42)).apply { topMargin = dp(5) })
        }

        val sendSettings = section("消息发送")
        fun renderSendSettings() {
            ComposerSendSettings(nativeChatUi).render(sendSettings, composerSendMode()) { mode ->
                setComposerSendMode(mode)
                renderSendSettings()
            }
        }
        renderSendSettings()

        translationSettingsBody = section("聊天翻译")
        renderTranslationSettings()
        refreshTranslationConfiguration()

        val notifications = section("系统通知", "应用在后台时提醒回复完成；通知不包含聊天正文。")
        val notificationRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(2), dp(2), dp(2), dp(2))
            isClickable = true
            isFocusable = false
            setOnClickListener { toggleSystemNotifications() }
        }
        notificationRow.addView(label("回复完成提醒", 12, SUBTLE), LinearLayout.LayoutParams(0, WRAP, 1f))
        settingsNotificationButton = label("", 12, TEXT, true).apply { gravity = Gravity.CENTER; minWidth = dp(72) }
        notificationRow.addView(settingsNotificationButton, LinearLayout.LayoutParams(dp(72), WRAP))
        notifications.addView(notificationRow, LinearLayout.LayoutParams(MATCH, dp(40)))
        refreshSettingsNotificationControl()
        notifications.addView(settingsActionRow("发送测试通知", "检查手机是否允许 APP 显示通知") {
            if (prefs.getBoolean(KEY_SYSTEM_NOTIFICATIONS_ENABLED, false)) showSystemNotification(activeThreadId, test = true)
            else showToast("请先开启系统通知")
        }, widthWrap())

        val connection = section("连接", "保存多台电脑，点击即可切换。")
        connection.addView(label(if (runtime.optBoolean("connected", false)) "电脑服务已连接" else "电脑服务等待连接", 12, if (runtime.optBoolean("connected", false)) TEXT else MUTED, true), widthWrap())
        connectionProfiles.toList().forEach { profile ->
            val selected = profile.id == activeConnectionId
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(dp(7), dp(5), dp(2), dp(5))
                background = if (retroTheme) lollipopSelectableRow(selected) else rounded(if (selected) colorWithAlpha(ACCENT, .12f) else Color.TRANSPARENT, dp(10))
            }
            val copy = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                isClickable = true
                contentDescription = if (selected) "当前连接 ${profile.name}" else "切换到 ${profile.name}"
                setOnClickListener { switchConnection(profile.id) }
            }
            copy.addView(label(if (selected) "${profile.name} · ${tr("当前")}" else profile.name, 12, TEXT, selected, translateUi = false), widthWrap())
            copy.addView(label(profile.endpoint, 10, MUTED, translateUi = false).apply {
                maxLines = 1; ellipsize = android.text.TextUtils.TruncateAt.MIDDLE
            }, widthWrap())
            row.addView(copy, LinearLayout.LayoutParams(0, dp(42), 1f))
            row.addView(connectionProfileActionButton("edit", "重命名 ${profile.name}") {
                renameConnection(profile.id)
            }, LinearLayout.LayoutParams(dp(38), dp(38)))
            row.addView(connectionProfileActionButton("delete", "删除 ${profile.name}") {
                removeConnection(profile.id)
            }, LinearLayout.LayoutParams(dp(38), dp(38)))
            connection.addView(row, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(6) })
        }
        connection.addView(settingsActionRow("添加电脑连接", "扫码、配对链接或匹配码") {
            showChangeConnectionDialog()
        }, widthWrap())

        val account = section("本机配对", "管理当前电脑的配对凭据。")
        account.addView(settingsActionRow("解除当前连接配对", "其它已保存的连接仍可切换") {
            showConfirmDialog("解除配对", "解除当前电脑的配对？", "解除", destructive = true) {
                runApi({ RemoteApi(endpoint, token).post("/api/v1/unpair") }, {
                    closeSettings()
                    updateActiveConnectionToken("")
                    socket?.close(1000, "unpaired")
                    showConnectionPage()
                })
            }
        }, widthWrap())
        val about = section("关于")
        about.addView(ImageView(this).apply {
            setImageResource(R.drawable.devwisp)
            scaleType = ImageView.ScaleType.FIT_CENTER
            contentDescription = tr("Dev Wisp 标志")
        }, LinearLayout.LayoutParams(MATCH, dp(82)).apply { topMargin = dp(5); bottomMargin = dp(6) })
        about.addView(label(appDisplayName, 13, TEXT, true).apply { gravity = Gravity.CENTER }, widthWrap())
        about.addView(label("在手机上连接本机的代码助手，查看对话、文件和终端。", 11, MUTED).apply {
            gravity = Gravity.CENTER
            setPadding(0, dp(4), 0, dp(5))
        }, widthWrap())
        val projectUrl = "https://github.com/wottyup/devwisp"
        about.addView(LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(dp(2), dp(8), dp(2), dp(8))
            background = if (retroTheme) lollipopRipple() else ColorDrawable(Color.TRANSPARENT)
            isClickable = true
            isFocusable = true
            contentDescription = tr("打开 GitHub 项目地址")
            setOnClickListener { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(projectUrl))) }
            addView(label("GitHub 项目地址", 12, SUBTLE, true).apply { gravity = Gravity.CENTER }, widthWrap())
            addView(label(projectUrl, 10, MUTED, translateUi = false).apply {
                gravity = Gravity.CENTER
                maxLines = 2
                ellipsize = android.text.TextUtils.TruncateAt.MIDDLE
            }, widthWrap())
        }, widthWrap())
        val currentVersion = if (appLanguage == "en") "Current version ${BuildConfig.VERSION_NAME}"
            else "当前版本 ${BuildConfig.VERSION_NAME}"
        about.addView(settingsActionRow("检查更新", currentVersion) { checkForUpdates() }, widthWrap())
        if (restoreScrollY > 0) scroll.post { scroll.scrollTo(0, restoreScrollY) }
    }

    private fun closeSettings(animated: Boolean = false) {
        val overlay = settingsOverlay ?: return
        if (animated) {
            overlay.isClickable = false
            overlay.animate().alpha(0f).translationX(dp(24).toFloat()).setDuration(190)
                .setInterpolator(DecelerateInterpolator())
                .withEndAction { if (settingsOverlay === overlay) closeSettings() }.start()
            return
        }
        overlay.animate().cancel()
        if (::root.isInitialized) root.removeView(overlay)
        settingsOverlay = null
        settingsScroll = null
        settingsNotificationButton = null
        translationSettingsBody = null
        if (translationDisplayDirty && activeThreadId != null) renderMessages(false)
        translationDisplayDirty = false
        if (showTranslatedMessages()) handler.post(assistantTranslationScan)
    }

    private fun markTranslationDisplayDirty() {
        if (settingsOverlay != null) translationDisplayDirty = true
        else if (::messageList.isInitialized) renderMessages(false)
    }

    private fun translationEnabled(): Boolean = prefs.getBoolean(connectionScopedKey(KEY_TRANSLATION_ENABLED), false)

    private fun showTranslatedMessages(): Boolean = translationEnabled() &&
        prefs.getBoolean(connectionScopedKey(KEY_TRANSLATION_SHOW_TRANSLATED), false)

    private fun translationProvider(): String {
        prefs.getString(connectionScopedKey(KEY_TRANSLATION_PROVIDER), null)
            ?.takeIf { it in TRANSLATION_PROVIDERS }?.let { return it }
        val providers = translationConfiguration?.takeIf { translationConfigurationEndpoint == endpoint }
            ?.optJSONObject("providers")
        TRANSLATION_PROVIDERS.firstOrNull { provider ->
            val profiles = providers?.optJSONObject(provider)?.optJSONArray("profiles") ?: return@firstOrNull false
            (0 until profiles.length()).any { profiles.optJSONObject(it)?.let { profile ->
                profile.optBoolean("configured") && profile.optString("model").isNotBlank()
            } == true }
        }?.let { return it }
        return TRANSLATION_PROVIDERS.firstOrNull { provider ->
            val profiles = providers?.optJSONObject(provider)?.optJSONArray("profiles") ?: return@firstOrNull false
            (0 until profiles.length()).any { profiles.optJSONObject(it)?.optBoolean("configured") == true }
        } ?: "microsoft"
    }

    private fun translationProfileId(provider: String = translationProvider()): String? =
        prefs.getString(connectionScopedKey("$KEY_TRANSLATION_PROFILE_PREFIX$provider"), null)?.takeIf { it.isNotBlank() }
            ?: translationProfiles(provider)?.let { profiles ->
                (0 until profiles.length()).mapNotNull(profiles::optJSONObject)
                    .firstOrNull { it.optBoolean("configured") && it.optString("model").isNotBlank() }
                    ?.optString("id")?.takeIf(String::isNotBlank)
            }

    private fun translationStyle(): String =
        if (prefs.getString(connectionScopedKey(KEY_TRANSLATION_STYLE), "natural") == "formal") "formal" else "natural"

    private fun translationProviderName(provider: String): String = when (provider) {
        "google" -> "Google Translate"
        "microsoft" -> "Microsoft Translator"
        "deepl" -> "DeepL"
        "codex" -> "Codex"
        "claude" -> "Claude Code"
        "chat" -> "Chat Completions"
        "anthropic" -> "Anthropic"
        "responses" -> "OpenAI Responses"
        else -> provider
    }

    private fun translationProfiles(provider: String): JSONArray? =
        translationConfiguration?.takeIf { translationConfigurationEndpoint == endpoint }
            ?.optJSONObject("providers")?.optJSONObject(provider)?.optJSONArray("profiles")

    private fun selectedTranslationProfile(provider: String): JSONObject? {
        val profiles = translationProfiles(provider) ?: return null
        val selectedId = translationProfileId(provider)
        for (index in 0 until profiles.length()) {
            val profile = profiles.optJSONObject(index) ?: continue
            if (profile.optString("id") == (selectedId ?: "$provider-default")) return profile
        }
        return if (selectedId == null) profiles.optJSONObject(0) else null
    }

    private fun configuredTranslationChoices(): List<TranslationProfileChoice> {
        val providers = translationConfiguration?.takeIf { translationConfigurationEndpoint == endpoint }
            ?.optJSONObject("providers") ?: return emptyList()
        return TRANSLATION_PROVIDERS.flatMap { provider ->
            val profiles = providers.optJSONObject(provider)?.optJSONArray("profiles") ?: return@flatMap emptyList()
            (0 until profiles.length()).mapNotNull { index ->
                profiles.optJSONObject(index)?.takeIf { it.optBoolean("configured") }?.let { profile ->
                    TranslationProfileChoice(provider, profile.optString("id"),
                        profile.optString("name").ifBlank { profile.optString("id") }, profile.optString("model"))
                }
            }
        }.sortedWith(compareByDescending<TranslationProfileChoice> { it.model.isNotBlank() }
            .thenBy { TRANSLATION_PROVIDERS.indexOf(it.provider) })
    }

    private fun translationChoiceLabel(choice: TranslationProfileChoice): String =
        "${translationProviderName(choice.provider)} · ${choice.name}" +
            choice.model.takeIf { it.isNotBlank() && it != choice.name }?.let { " · $it" }.orEmpty()

    private fun renderTranslationSettings() {
        val body = translationSettingsBody ?: return
        body.removeAllViews()
        body.addView(label("翻译配置来自当前电脑，手机可单独选择模型。", 11, MUTED).apply {
            setLineSpacing(dp(2).toFloat(), 1f)
            setPadding(dp(2), dp(2), dp(2), dp(8))
        }, widthWrap())
        val sourceName = connectionProfiles.firstOrNull { it.id == activeConnectionId }?.name
            ?.takeIf { it.isNotBlank() } ?: connectionName(endpoint).ifBlank { tr("当前电脑") }
        val sourceStatus = translationConfigurationStatus?.takeUnless { translationConfigurationError }
        val sourceText = "${tr("配置来源")}：$sourceName" + sourceStatus?.let { " · ${tr(it)}" }.orEmpty()
        body.addView(label(sourceText, 10, SUBTLE, translateUi = false).apply {
            setLineSpacing(dp(2).toFloat(), 1f)
            setPadding(dp(2), 0, dp(2), dp(4))
        }, widthWrap())
        if (translationConfigurationError) {
            translationConfigurationStatus?.let { status ->
                body.addView(label(status, 11, WARNING).apply {
                    setLineSpacing(dp(2).toFloat(), 1f)
                    setPadding(dp(2), dp(4), dp(2), dp(4))
                }, widthWrap())
            }
        }
        fun addTranslationRow(row: View, startsGroup: Boolean = false) {
            row.minimumHeight = dp(52)
            body.addView(row, LinearLayout.LayoutParams(MATCH, WRAP).apply {
                topMargin = dp(if (startsGroup) 12 else 4)
            })
        }
        addTranslationRow(settingsActionRow("启用聊天翻译", if (translationEnabled()) "已开启" else "已关闭") {
            prefs.edit().putBoolean(connectionScopedKey(KEY_TRANSLATION_ENABLED), !translationEnabled()).apply()
            renderTranslationSettings()
            scheduleTranslationPreview()
            markTranslationDisplayDirty()
        })
        addTranslationRow(settingsActionRow("优先显示译文", if (showTranslatedMessages()) "已开启" else "已关闭") {
            prefs.edit().putBoolean(connectionScopedKey(KEY_TRANSLATION_SHOW_TRANSLATED), !showTranslatedMessages()).apply()
            renderTranslationSettings()
            markTranslationDisplayDirty()
        }.apply { isEnabled = translationEnabled(); alpha = if (translationEnabled()) 1f else .55f })
        val styleRow = settingsActionRow("英文表达", if (translationStyle() == "formal") "正式" else "自然") {}
        styleRow.setOnClickListener {
            showChoicePopup(styleRow, "英文表达", listOf("natural" to tr("自然"), "formal" to tr("正式")), translationStyle()) { value ->
                prefs.edit().putString(connectionScopedKey(KEY_TRANSLATION_STYLE), value).apply()
                renderTranslationSettings()
                scheduleTranslationPreview()
                markTranslationDisplayDirty()
            }
        }
        addTranslationRow(styleRow)
        val provider = translationProvider()
        val providerRow = settingsActionRow("翻译引擎", translationProviderName(provider)) {}
        providerRow.setOnClickListener {
            val choices = TRANSLATION_PROVIDERS.map { candidate ->
                val available = configuredTranslationChoices().firstOrNull { it.provider == candidate }
                candidate to "${translationProviderName(candidate)}${if (available == null) " · ${tr("待配置")}" else
                    available.model.takeIf(String::isNotBlank)?.let { " · $it" }.orEmpty()}"
            }
            showChoicePopup(providerRow, "翻译引擎", choices, provider) { value ->
                prefs.edit().putString(connectionScopedKey(KEY_TRANSLATION_PROVIDER), value).apply()
                renderTranslationSettings()
                scheduleTranslationPreview()
                markTranslationDisplayDirty()
            }
        }
        addTranslationRow(providerRow, startsGroup = true)
        val selectedProfile = selectedTranslationProfile(provider)
        val profileLabel = selectedProfile?.optString("name")?.takeIf { it.isNotBlank() }
            ?: if (translationConfigurationEndpoint == endpoint && translationProfileId(provider) != null) "配置已删除" else "正在读取配置…"
        val profileRow = settingsActionRow("使用的配置", "${translationProviderName(provider)} · $profileLabel${if (selectedProfile?.optBoolean("configured") == false) " · ${tr("待配置")}" else ""}") {}
        profileRow.setOnClickListener {
            val choices = configuredTranslationChoices()
            if (choices.isEmpty()) {
                translationConfigurationStatus = "当前电脑没有可用的翻译配置。"
                translationConfigurationError = true
                renderTranslationSettings()
                return@setOnClickListener
            }
            showChoicePopup(profileRow, "使用的配置", choices.map { it.key to translationChoiceLabel(it) },
                "$provider\u0000${selectedProfile?.optString("id").orEmpty()}") { value ->
                val choice = choices.firstOrNull { it.key == value } ?: return@showChoicePopup
                prefs.edit().putString(connectionScopedKey(KEY_TRANSLATION_PROVIDER), choice.provider)
                    .putString(connectionScopedKey("$KEY_TRANSLATION_PROFILE_PREFIX${choice.provider}"), choice.id).apply()
                renderTranslationSettings()
                scheduleTranslationPreview()
                markTranslationDisplayDirty()
            }
        }
        addTranslationRow(profileRow)
        addTranslationRow(settingsActionRow("刷新翻译配置", "从当前电脑读取网页版已保存的模型配置") {
            refreshTranslationConfiguration()
        })
    }

    private fun refreshTranslationConfiguration() {
        if (endpoint.isBlank() || token.isBlank()) return
        translationConfigurationStatus = "正在读取配置…"
        translationConfigurationError = false
        renderTranslationSettings()
        val requestEndpoint = endpoint
        val requestToken = token
        val connection = connectionGeneration
        val requestGeneration = ++translationRefreshGeneration
        runApi({ RemoteApi(requestEndpoint, requestToken).get("/api/v1/codex/translation/config") }, { response ->
            if (connection != connectionGeneration || endpoint != requestEndpoint || requestGeneration != translationRefreshGeneration) return@runApi
            translationConfiguration = response
            translationConfigurationEndpoint = requestEndpoint
            if (prefs.getString(connectionScopedKey(KEY_TRANSLATION_PROVIDER), null) == null) {
                configuredTranslationChoices().firstOrNull()?.let { choice ->
                    prefs.edit().putString(connectionScopedKey(KEY_TRANSLATION_PROVIDER), choice.provider)
                        .putString(connectionScopedKey("$KEY_TRANSLATION_PROFILE_PREFIX${choice.provider}"), choice.id).apply()
                }
            }
            translationConfigurationStatus = if (configuredTranslationChoices().isEmpty())
                "当前电脑没有可用的翻译配置。" else "配置已更新"
            translationConfigurationError = configuredTranslationChoices().isEmpty()
            translationRevision++
            translationPreviewKey = ""
            translationPreviewValue = null
            assistantTranslationCache.clear()
            assistantTranslationErrors.clear()
            assistantTranslationPending.clear()
            renderTranslationSettings()
            scheduleTranslationPreview()
            markTranslationDisplayDirty()
        }, { error ->
            if (connection == connectionGeneration && requestGeneration == translationRefreshGeneration) {
                translationConfigurationStatus = error.message ?: "无法读取翻译配置"
                translationConfigurationError = true
                renderTranslationSettings()
            }
        })
    }

    private fun translationSpec(text: String, source: String, target: String): TranslationRequestSpec =
        TranslationRequestSpec(endpoint, token, translationProvider(), translationProfileId(), translationStyle(), source, target, text)

    private fun translationKey(spec: TranslationRequestSpec): String =
        listOf(translationRevision.toString(), spec.endpoint, spec.provider, spec.profileId.orEmpty(), spec.style,
            spec.source, spec.target, spec.text).joinToString("\u0000")

    private fun translateText(spec: TranslationRequestSpec): String {
        val body = JSONObject().put("provider", spec.provider).putOpt("profileId", spec.profileId)
            .put("source", spec.source).put("target", spec.target).put("style", spec.style).put("text", spec.text)
        return RemoteApi(spec.endpoint, spec.token).translate(body).optString("text").trim()
            .ifBlank { throw IOException("翻译结果为空，请重试。") }
    }

    private fun containsChinese(text: String): Boolean = text.any { it in '\u3400'..'\u9fff' }

    private fun containsEnglish(text: String): Boolean = text.any { it in 'A'..'Z' || it in 'a'..'z' }

    private fun scheduleTranslationPreview() {
        translationPreviewRunnable?.let(handler::removeCallbacks)
        translationPreviewRunnable = null
        val preview = translationPreviewView ?: return
        if (!::composerInput.isInitialized) return
        val previewHeading = tr("英文发送预览")
        val source = composerInput.text.toString().trim()
        if (!translationEnabled() || source.isBlank() || !containsChinese(source)) {
            translationPreviewKey = ""
            translationPreviewValue = null
            preview.visibility = View.GONE
            return
        }
        preview.visibility = View.VISIBLE
        if (source.length > 30_000) {
            translationPreviewKey = ""
            translationPreviewValue = null
            preview.text = "$previewHeading\n${tr("内容超过 30000 字符，无法翻译。")}"
            return
        }
        val spec = translationSpec(source, "zh", "en")
        val key = translationKey(spec)
        if (translationPreviewKey == key && translationPreviewValue != null) {
            preview.text = "$previewHeading\n$translationPreviewValue"
            return
        }
        translationPreviewKey = key
        translationPreviewValue = null
        preview.text = "$previewHeading\n${tr("正在翻译最新内容…")}"
        val connection = connectionGeneration
        val task = Runnable {
            translationIo.execute {
                val result = runCatching { translateText(spec) }
                handler.post {
                    if (isFinishing || isDestroyed || connection != connectionGeneration ||
                        translationPreviewKey != key || !::composerInput.isInitialized ||
                        translationPreviewView !== preview ||
                        composerInput.text.toString().trim() != source) return@post
                    result.onSuccess {
                        translationPreviewValue = it
                        preview.text = "$previewHeading\n$it"
                    }.onFailure {
                        preview.text = "$previewHeading\n${it.message ?: tr("翻译失败。")}"
                    }
                }
            }
        }
        translationPreviewRunnable = task
        handler.postDelayed(task, 650L)
    }

    private fun translateDraftBeforeSubmit(original: String, onReady: (String) -> Unit): Boolean {
        if (!translationEnabled() || !containsChinese(original)) return false
        if (original.length > 30_000) {
            showStatus("内容超过 30000 字符，无法翻译。")
            return true
        }
        val spec = translationSpec(original, "zh", "en")
        val selected = selectedTranslationProfile(spec.provider)
        if (translationConfigurationEndpoint == endpoint && (selected == null || !selected.optBoolean("configured"))) {
            showStatus(if (selected == null) "所选翻译配置已不存在，请在设置页重新选择。" else "所选翻译配置尚未配置，请在网页版设置。")
            return true
        }
        val scope = draftStorageKey()
        val files = selectedFiles.toList()
        val connection = connectionGeneration
        val cached = translationPreviewValue?.takeIf { translationPreviewKey == translationKey(spec) }
        val sendGeneration = ++translationSendGeneration
        translationSendPending = true
        setSendBusy(true)
        translationSendIo.execute {
            val result = runCatching { cached ?: translateText(spec) }
            handler.post {
                if (isFinishing || isDestroyed || sendGeneration != translationSendGeneration) return@post
                translationSendPending = false
                setSendBusy(false)
                if (connection != connectionGeneration || draftStorageKey() != scope || selectedFiles != files ||
                    !::composerInput.isInitialized || composerInput.text.toString().trim() != original) {
                    if (connection == connectionGeneration) showStatus("翻译时输入内容发生变化，请重新发送最新内容。")
                    return@post
                }
                if (!translationEnabled() || translationKey(spec) != translationKey(translationSpec(original, "zh", "en"))) {
                    showStatus("翻译设置已变化，请重新发送最新内容。")
                    return@post
                }
                result.onSuccess(onReady).onFailure { showStatus(it.message ?: "翻译失败，消息没有发送。") }
            }
        }
        return true
    }

    private fun latestUserMessageMarker(thread: JSONObject?): String {
        val turns = thread?.optJSONArray("turns") ?: return ""
        for (turnIndex in turns.length() - 1 downTo 0) {
            val turn = turns.optJSONObject(turnIndex) ?: continue
            val items = turn.optJSONArray("items") ?: continue
            for (itemIndex in items.length() - 1 downTo 0) {
                val item = items.optJSONObject(itemIndex) ?: continue
                if (normalizedType(item.optString("type")) == "usermessage") {
                    val text = messageText(item, "user")
                    return "${turn.optString("id")}:${item.optString("id")}:${text.length}:${text.hashCode()}"
                }
            }
        }
        return "empty"
    }

    private fun requestTranslatedInputMetadata(force: Boolean = false, retryOnce: Boolean = false) {
        val threadId = activeThreadId ?: return
        val marker = latestUserMessageMarker(activeThread)
        if (!force && translatedInputThreadId == threadId && translatedInputMarker == marker) return
        if (translatedInputFetchInFlight) {
            handler.postDelayed({ if (activeThreadId == threadId) requestTranslatedInputMetadata(force, retryOnce) }, 900L)
            return
        }
        translatedInputFetchInFlight = true
        val connection = connectionGeneration
        val requestEndpoint = endpoint
        val requestToken = token
        io.execute {
            val result = runCatching {
                RemoteApi(requestEndpoint, requestToken)
                    .get("/api/v1/codex/threads/${RemoteApi.encodePath(threadId)}/translated-inputs")
                    .optJSONArray("messages") ?: JSONArray()
            }
            handler.post {
                translatedInputFetchInFlight = false
                if (connection != connectionGeneration || activeThreadId != threadId) return@post
                result.onSuccess { entries ->
                    val changed = translatedInputThreadId != threadId || translatedInputEntries.toString() != entries.toString()
                    translatedInputThreadId = threadId
                    translatedInputEntries = entries
                    translatedInputMarker = marker
                    if (changed) renderMessages(false)
                }.onFailure {
                    translatedInputThreadId = threadId
                    translatedInputMarker = marker
                }
                if (retryOnce) handler.postDelayed({
                    if (activeThreadId == threadId) requestTranslatedInputMetadata(force = true)
                }, 900L)
            }
        }
    }

    private fun originalUserMessageText(item: JSONObject, sent: String, usedRequestIds: MutableSet<String>, directMessageIds: Set<String>,
                                        byRequestId: Map<String, JSONObject>, byTurnAndText: Map<String, List<JSONObject>>): String? {
        item.optString("originalText").takeIf { it.isNotBlank() && it != sent }?.let { return it }
        if (translatedInputThreadId != activeThreadId) return null
        val requestId = item.optString("id")
        val turnId = item.optString("_turnId")
        val visibleSent = if (sent.contains("[附件文档：")) parseUserMessageText(sent).visibleText else sent.trim()
        val matched = byRequestId[requestId] ?: byTurnAndText["$turnId\u0000$visibleSent"]
            ?.firstOrNull { it.optString("requestId") !in usedRequestIds && it.optString("requestId") !in directMessageIds }
        val original = matched?.optString("originalText")?.takeIf { it.isNotBlank() && it != sent }
        if (original != null) usedRequestIds += matched.optString("requestId")
        return original
    }

    private fun checkForUpdates() {
        if (updateCheckDialog?.isShowing == true) return
        discardLegacyUpdateDownload()
        if (prefs.getLong(KEY_UPDATE_DOWNLOAD_ID, -1L) > 0L &&
            compareAppVersions(prefs.getString(KEY_UPDATE_DOWNLOAD_VERSION, "").orEmpty(), BuildConfig.VERSION_NAME) > 0
        ) {
            updateDownloadHidden = false
            updateDownloadPromptedId = -1L
            checkPendingUpdateDownload()
            return
        }
        val progressDialog = showUpdateCheckDialog()
        io.execute {
            try {
                val latest = AppUpdates().latest(BuildConfig.VERSION_NAME)
                handler.post {
                    dismissUpdateCheckDialog(progressDialog)
                    if (isFinishing || isDestroyed) return@post
                    when {
                        latest == null -> showToast("尚无公开发布的 Android 版本")
                        compareAppVersions(latest.version, BuildConfig.VERSION_NAME) <= 0 -> showToast("当前已是最新版本")
                        else -> {
                            val message = if (appLanguage == "en")
                                "Version ${latest.version} is available. Download the update?"
                            else "发现版本 ${latest.version}。下载更新？"
                            showConfirmDialog(tr("发现新版本"), message, tr("下载更新")) {
                                prepareAndroidUpdateDownload(latest)
                            }
                        }
                    }
                }
            } catch (error: Exception) {
                handler.post {
                    dismissUpdateCheckDialog(progressDialog)
                    if (!isFinishing && !isDestroyed) {
                        showToast((error as? AppUpdateFailure)?.messageKey ?: "无法连接更新服务，请检查网络后重试")
                    }
                }
            }
        }
    }

    private fun prepareAndroidUpdateDownload(release: PublishedAppUpdate) {
        if (updateCheckDialog?.isShowing == true) return
        val progressDialog = showUpdateCheckDialog("正在准备更新下载…")
        io.execute {
            try {
                val spec = AppUpdates().packageFor(release)
                handler.post {
                    dismissUpdateCheckDialog(progressDialog)
                    if (!isFinishing && !isDestroyed) startAndroidUpdateDownload(spec)
                }
            } catch (error: Exception) {
                handler.post {
                    dismissUpdateCheckDialog(progressDialog)
                    if (!isFinishing && !isDestroyed) {
                        showToast((error as? AppUpdateFailure)?.messageKey ?: "无法读取更新安装包信息，请检查网络后重试")
                    }
                }
            }
        }
    }

    private fun showUpdateCheckDialog(message: String = "正在检查更新…"): Dialog {
        val dialog = Dialog(this)
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE)
        val content = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(20), dp(17), dp(20), dp(17))
            background = rounded(OPAQUE_PANEL, dp(14), BORDER, dp(1))
            addView(LevelBarsView(this@MainActivity, ACCENT).apply {
                contentDescription = tr(message)
            }, LinearLayout.LayoutParams(dp(22), dp(22)))
            addView(label(message, 13, TEXT, true), LinearLayout.LayoutParams(WRAP, WRAP).apply {
                leftMargin = dp(12)
            })
        }
        dialog.setContentView(content)
        dialog.setCancelable(false)
        dialog.setCanceledOnTouchOutside(false)
        dialog.setOnDismissListener { if (updateCheckDialog === dialog) updateCheckDialog = null }
        dialog.show()
        updateCheckDialog = dialog
        dialog.window?.apply {
            setBackgroundDrawableResource(android.R.color.transparent)
            setLayout(min(dp(330), resources.displayMetrics.widthPixels - dp(28)), WRAP)
            setGravity(Gravity.CENTER)
        }
        return dialog
    }

    private fun dismissUpdateCheckDialog(dialog: Dialog) {
        if (updateCheckDialog !== dialog) return
        updateCheckDialog = null
        if (dialog.isShowing) dialog.dismiss()
    }

    private fun startAndroidUpdateDownload(update: AppUpdateSpec) {
        if (prefs.getLong(KEY_UPDATE_DOWNLOAD_ID, -1L) > 0L &&
            isAppUpdateUrl(prefs.getString(KEY_UPDATE_DOWNLOAD_VERSION, "").orEmpty(),
                prefs.getString(KEY_UPDATE_DOWNLOAD_FILENAME, "").orEmpty(), prefs.getString(KEY_UPDATE_DOWNLOAD_URL, "").orEmpty()) &&
            compareAppVersions(prefs.getString(KEY_UPDATE_DOWNLOAD_VERSION, "").orEmpty(), BuildConfig.VERSION_NAME) > 0
        ) {
            updateDownloadHidden = false
            updateDownloadPromptedId = -1L
            checkPendingUpdateDownload()
            return
        }
        val id = System.currentTimeMillis().coerceAtLeast(1L)
        prefs.edit().putLong(KEY_UPDATE_DOWNLOAD_ID, id)
            .putString(KEY_UPDATE_DOWNLOAD_VERSION, update.version)
            .putString(KEY_UPDATE_DOWNLOAD_SHA256, update.sha256)
            .putLong(KEY_UPDATE_DOWNLOAD_SIZE, update.size)
            .putString(KEY_UPDATE_DOWNLOAD_FILENAME, update.filename)
            .putString(KEY_UPDATE_DOWNLOAD_URL, update.url)
            .remove(KEY_UPDATE_DOWNLOAD_ENDPOINT)
            .putBoolean(KEY_UPDATE_DOWNLOAD_IN_APP, true).apply()
        updateDownloadHidden = false
        updateDownloadPromptedId = -1L
        resumeAppUpdateDownload(id)
        checkPendingUpdateDownload()
    }

    private fun appUpdateSpec(): AppUpdateSpec {
        val spec = AppUpdateSpec(
            prefs.getString(KEY_UPDATE_DOWNLOAD_VERSION, "").orEmpty(),
            prefs.getString(KEY_UPDATE_DOWNLOAD_FILENAME, "").orEmpty(),
            prefs.getLong(KEY_UPDATE_DOWNLOAD_SIZE, -1),
            prefs.getString(KEY_UPDATE_DOWNLOAD_SHA256, "").orEmpty(),
            prefs.getString(KEY_UPDATE_DOWNLOAD_URL, "").orEmpty(),
        )
        require(isAppUpdateUrl(spec.version, spec.filename, spec.url))
        return spec
    }

    private fun resumeAppUpdateDownload(id: Long, retry: Boolean = false) {
        if (prefs.getLong(KEY_UPDATE_DOWNLOAD_ID, -1L) != id) return
        runCatching {
            AppUpdateDownloads.start(id, appUpdateSpec(), File(filesDir, "updates"), retry)
            updateDownloadPromptedId = -1L
        }.onFailure {
            clearPendingUpdateDownload()
            showToast("更新下载启动失败")
        }
    }

    private fun checkAppUpdateDownload(id: Long, version: String) {
        var progress = AppUpdateDownloads.progress(id)
        if (progress == null && updateDownloadPromptedId != id) {
            resumeAppUpdateDownload(id)
            progress = AppUpdateDownloads.progress(id)
        }
        if (progress == null) return
        when (progress.phase) {
            AppUpdatePhase.FAILED -> if (updateDownloadPromptedId != id && !updateDownloadHidden) {
                dismissUpdateDownloadDialog()
                updateDownloadPromptedId = id
                showConfirmDialog(tr("更新下载失败"), tr(progress.error ?: "下载中断，请检查网络后重试"), tr("重试")) {
                    if (prefs.getLong(KEY_UPDATE_DOWNLOAD_ID, -1L) == id) {
                        resumeAppUpdateDownload(id, retry = true)
                        checkPendingUpdateDownload()
                    }
                }
            }
            AppUpdatePhase.READY -> if (updateDownloadPromptedId != id) showAndroidUpdateReady(id, version)
            else -> {
                val status = when (progress.phase) {
                    AppUpdatePhase.CONNECTING -> DownloadManager.STATUS_PENDING
                    AppUpdatePhase.VERIFYING -> DownloadManager.STATUS_SUCCESSFUL
                    else -> DownloadManager.STATUS_RUNNING
                }
                renderUpdateDownloadProgress(id, version, AndroidUpdateDownloadSnapshot(status, 0, progress.bytes, progress.total))
                handler.postDelayed(updateDownloadPoll, 500L)
            }
        }
    }

    private fun showAndroidUpdateReady(id: Long, version: String) {
        dismissUpdateDownloadDialog()
        updateDownloadPromptedId = id
        val message = if (appLanguage == "en") "Version $version is ready. Install it now?"
            else "版本 $version 已下载完成，现在安装？"
        showConfirmDialog(tr("下载完成"), message, tr("安装")) {
            if (prefs.getLong(KEY_UPDATE_DOWNLOAD_ID, -1L) == id) openDownloadedAndroidUpdate(id)
        }
    }

    private fun clearPendingUpdateDownload() {
        val id = prefs.getLong(KEY_UPDATE_DOWNLOAD_ID, -1L)
        prefs.edit().remove(KEY_UPDATE_DOWNLOAD_ID).remove(KEY_UPDATE_DOWNLOAD_VERSION)
            .remove(KEY_UPDATE_DOWNLOAD_SHA256).remove(KEY_UPDATE_DOWNLOAD_SIZE)
            .remove(KEY_UPDATE_DOWNLOAD_FILENAME).remove(KEY_UPDATE_DOWNLOAD_ENDPOINT).remove(KEY_UPDATE_DOWNLOAD_URL)
            .remove(KEY_UPDATE_DOWNLOAD_IN_APP).apply()
        handler.removeCallbacks(updateDownloadPoll)
        if (updateDownloadVerifyingId == id) updateDownloadVerifyingId = -1L
        if (pendingUpdateInstallId == id) pendingUpdateInstallId = -1L
        updateDownloadPromptedId = -1L
        dismissUpdateDownloadDialog()
    }

    private fun dismissUpdateDownloadDialog() {
        val ui = updateDownloadUi ?: return
        updateDownloadUi = null
        ui.dialog.dismiss()
    }

    private fun cancelAndroidUpdateDownload(id: Long) {
        if (prefs.getLong(KEY_UPDATE_DOWNLOAD_ID, -1L) != id) return
        if (prefs.getBoolean(KEY_UPDATE_DOWNLOAD_IN_APP, false)) {
            AppUpdateDownloads.cancel(id)
            clearPendingUpdateDownload()
            showToast("已取消更新下载")
            return
        }
        val manager = getSystemService(Context.DOWNLOAD_SERVICE) as? DownloadManager
        if (manager == null || runCatching { manager.remove(id) }.isFailure) {
            showToast("取消下载失败，请重试")
            return
        }
        clearPendingUpdateDownload()
        showToast("已取消更新下载")
    }

    private fun createUpdateDownloadDialog(id: Long, version: String): AndroidUpdateDownloadUi {
        dismissUpdateDownloadDialog()
        val dialog = Dialog(this)
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE)
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(15), dp(18), dp(12))
            background = rounded(OPAQUE_PANEL, dp(14), BORDER, dp(1))
        }
        card.addView(label("下载更新", 15, TEXT, true), widthWrap())
        card.addView(label("$appDisplayName $version", 12, SUBTLE, translateUi = false),
            LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(7) })
        val status = label("等待下载", 12, TEXT)
        card.addView(status, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(14) })
        val progress = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            progressTintList = ColorStateList.valueOf(ACCENT)
            progressBackgroundTintList = ColorStateList.valueOf(BORDER)
            indeterminateTintList = ColorStateList.valueOf(ACCENT)
        }
        card.addView(progress, LinearLayout.LayoutParams(MATCH, dp(6)).apply { topMargin = dp(9) })
        val details = label("", 12, SUBTLE, translateUi = false)
        card.addView(details, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(7) })
        card.addView(label("收起后可在“检查更新”查看进度", 11, MUTED),
            LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(10) })
        val actions = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.END }
        actions.addView(dialogTextButton("取消下载", ERROR) { cancelAndroidUpdateDownload(id) },
            LinearLayout.LayoutParams(WRAP, dp(44)))
        actions.addView(dialogTextButton("收起", ACCENT) {
            updateDownloadHidden = true
            dialog.dismiss()
        }, LinearLayout.LayoutParams(WRAP, dp(44)).apply { leftMargin = dp(8) })
        card.addView(actions, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(7) })
        dialog.setContentView(card)
        dialog.setCanceledOnTouchOutside(false)
        dialog.setOnCancelListener { updateDownloadHidden = true }
        dialog.setOnDismissListener { if (updateDownloadUi?.dialog === dialog) updateDownloadUi = null }
        val ui = AndroidUpdateDownloadUi(id, dialog, status, progress, details)
        updateDownloadUi = ui
        dialog.show()
        dialog.window?.apply {
            setBackgroundDrawableResource(android.R.color.transparent)
            setLayout(min(dp(360), resources.displayMetrics.widthPixels - dp(28)), WRAP)
            setGravity(Gravity.CENTER)
        }
        return ui
    }

    private fun renderUpdateDownloadProgress(id: Long, version: String, snapshot: AndroidUpdateDownloadSnapshot) {
        if (updateDownloadHidden || !foreground || isFinishing || isDestroyed) return
        val ui = updateDownloadUi?.takeIf { it.id == id } ?: createUpdateDownloadDialog(id, version)
        val total = snapshot.total.takeIf { it > 0L } ?: prefs.getLong(KEY_UPDATE_DOWNLOAD_SIZE, -1L)
        val bytes = snapshot.bytes.coerceAtLeast(0L)
        val percent = if (total > 0L) (bytes.toDouble() / total * 100).toInt().coerceIn(0, 100) else 0
        val verifying = snapshot.status == DownloadManager.STATUS_SUCCESSFUL
        ui.status.text = tr(when (snapshot.status) {
            DownloadManager.STATUS_PENDING -> if (prefs.getBoolean(KEY_UPDATE_DOWNLOAD_IN_APP, false)) "正在连接下载…" else "等待下载"
            DownloadManager.STATUS_PAUSED -> when (snapshot.reason) {
                DownloadManager.PAUSED_WAITING_TO_RETRY -> "网络波动，稍后重试"
                DownloadManager.PAUSED_WAITING_FOR_NETWORK -> "等待网络"
                DownloadManager.PAUSED_QUEUED_FOR_WIFI -> "等待 Wi-Fi"
                else -> "下载已暂停"
            }
            DownloadManager.STATUS_SUCCESSFUL -> "正在校验更新安装包…"
            else -> "正在下载更新安装包"
        })
        ui.progress.isIndeterminate = verifying || total <= 0L
        ui.progress.progress = percent
        ui.details.text = if (total > 0L) "$percent% · ${formatDownloadSize(bytes)} / ${formatDownloadSize(total)}"
            else formatDownloadSize(bytes)
        ui.progress.contentDescription = "${ui.status.text}, ${ui.details.text}"
    }

    private fun discardLegacyUpdateDownload() {
        val id = prefs.getLong(KEY_UPDATE_DOWNLOAD_ID, -1L)
        if (id <= 0L || isAppUpdateUrl(prefs.getString(KEY_UPDATE_DOWNLOAD_VERSION, "").orEmpty(),
                prefs.getString(KEY_UPDATE_DOWNLOAD_FILENAME, "").orEmpty(), prefs.getString(KEY_UPDATE_DOWNLOAD_URL, "").orEmpty())) return
        if (prefs.getBoolean(KEY_UPDATE_DOWNLOAD_IN_APP, false)) AppUpdateDownloads.cancel(id)
        else runCatching { (getSystemService(Context.DOWNLOAD_SERVICE) as? DownloadManager)?.remove(id) }
        clearPendingUpdateDownload()
    }

    private fun checkPendingUpdateDownload() {
        discardLegacyUpdateDownload()
        handler.removeCallbacks(updateDownloadPoll)
        if (!foreground) return
        val id = prefs.getLong(KEY_UPDATE_DOWNLOAD_ID, -1L)
        if (id <= 0L) return
        val version = prefs.getString(KEY_UPDATE_DOWNLOAD_VERSION, "").orEmpty()
        if (compareAppVersions(version, BuildConfig.VERSION_NAME) <= 0) {
            clearPendingUpdateDownload()
            return
        }
        if (prefs.getBoolean(KEY_UPDATE_DOWNLOAD_IN_APP, false)) {
            checkAppUpdateDownload(id, version)
            return
        }
        val manager = getSystemService(Context.DOWNLOAD_SERVICE) as? DownloadManager ?: return
        val snapshot = runCatching {
            manager.query(DownloadManager.Query().setFilterById(id))?.use { result ->
                if (!result.moveToFirst()) null else AndroidUpdateDownloadSnapshot(
                    result.getInt(result.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS)),
                    result.getInt(result.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON)),
                    result.getLong(result.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR)),
                    result.getLong(result.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES)),
                )
            }
        }.getOrNull()
        when (snapshot?.status) {
            DownloadManager.STATUS_SUCCESSFUL -> {
                if (updateDownloadPromptedId != id) renderUpdateDownloadProgress(id, version, snapshot)
                verifyDownloadedAndroidUpdate(manager, id, version)
            }
            DownloadManager.STATUS_FAILED, null -> {
                clearPendingUpdateDownload()
                showToast("更新下载失败，请重新检查更新")
            }
            else -> {
                renderUpdateDownloadProgress(id, version, snapshot)
                handler.postDelayed(updateDownloadPoll, 500L)
            }
        }
    }

    private fun verifyDownloadedAndroidUpdate(manager: DownloadManager, id: Long, version: String) {
        if (updateDownloadVerifyingId == id || updateDownloadPromptedId == id) return
        val expected = prefs.getString(KEY_UPDATE_DOWNLOAD_SHA256, "").orEmpty()
        updateDownloadVerifyingId = id
        io.execute {
            val valid = runCatching {
                val uri = manager.getUriForDownloadedFile(id) ?: throw IOException("Missing downloaded APK")
                val digest = MessageDigest.getInstance("SHA-256")
                contentResolver.openInputStream(uri)?.use { input ->
                    val buffer = ByteArray(64 * 1024)
                    while (true) {
                        val count = input.read(buffer)
                        if (count < 0) break
                        digest.update(buffer, 0, count)
                    }
                } ?: throw IOException("Cannot read downloaded APK")
                digest.digest().joinToString("") { byte -> "%02x".format(byte) } == expected
            }.getOrDefault(false)
            handler.post {
                if (updateDownloadVerifyingId == id) updateDownloadVerifyingId = -1L
                if (isFinishing || isDestroyed || prefs.getLong(KEY_UPDATE_DOWNLOAD_ID, -1L) != id) return@post
                if (!valid) {
                    manager.remove(id)
                    clearPendingUpdateDownload()
                    showToast("更新包校验失败，请重新下载")
                } else if (foreground) {
                    showAndroidUpdateReady(id, version)
                }
            }
        }
    }

    private fun openDownloadedAndroidUpdate(id: Long) {
        if (prefs.getLong(KEY_UPDATE_DOWNLOAD_ID, -1L) != id) return
        val uri = if (prefs.getBoolean(KEY_UPDATE_DOWNLOAD_IN_APP, false)) {
            runCatching {
                val spec = appUpdateSpec()
                val file = resolveUpdateApk(File(filesDir, "updates"), spec.file(File(filesDir, "updates")).name)
                file?.let { Uri.Builder().scheme("content").authority("$packageName.updates").appendPath("apk").appendPath(it.name).build() }
            }.getOrNull()
        } else {
            val manager = getSystemService(Context.DOWNLOAD_SERVICE) as? DownloadManager ?: return
            manager.getUriForDownloadedFile(id)
        }
        if (uri == null) {
            clearPendingUpdateDownload()
            showToast("找不到已下载的文件")
            return
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !packageManager.canRequestPackageInstalls()) {
            pendingUpdateInstallId = id
            showToast("请允许 Dev Wisp 安装未知应用")
            runCatching {
                startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:$packageName")))
            }.onFailure { showToast("无法打开安装授权设置") }
            return
        }
        val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        runCatching { startActivity(intent) }
            .onFailure { showToast("无法打开系统安装界面") }
    }

    private fun settingsActionRow(title: String, description: String, action: () -> Unit): View =
        ThemeSettingsPanel(nativeChatUi).actionRow(title, description,
            if (retroTheme) lollipopRipple() else ColorDrawable(Color.TRANSPARENT), action)


    private fun settingsThemeColorRow(title: String, description: String, value: String, fallback: String, action: () -> Unit): View =
        ThemeSettingsPanel(nativeChatUi).colorRow(title, description, value, fallback,
            rounded(colorWithAlpha(OPAQUE_PANEL, .42f), dp(9), colorWithAlpha(BORDER, .65f), dp(1)), action)


    private fun settingsThemeImageRow(hasImage: Boolean): View = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(9), dp(8), dp(9), dp(9))
        background = rounded(colorWithAlpha(OPAQUE_PANEL, .42f), dp(9), colorWithAlpha(BORDER, .65f), dp(1))
        addView(label("背景图片", 12, TEXT, true), widthWrap())
        addView(label("选择图片作为全局背景。", 10, MUTED), widthWrap())
        val controls = LinearLayout(this@MainActivity).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        val preview = FrameLayout(this@MainActivity).apply {
            background = GradientDrawable().apply {
                setColor(colorWithAlpha(OPAQUE_PANEL, .7f))
                cornerRadius = dp(7).toFloat()
                setStroke(dp(1), BORDER, dp(4).toFloat(), dp(3).toFloat())
            }
            clipToOutline = true
            contentDescription = if (hasImage) "当前背景图片预览" else "未设置背景图片"
        }
        val bitmap = if (hasImage) customThemeBackgroundBitmap() else null
        if (bitmap != null) preview.addView(ImageView(this@MainActivity).apply {
            setImageBitmap(bitmap)
            scaleType = ImageView.ScaleType.CENTER_CROP
        }, FrameLayout.LayoutParams(MATCH, MATCH))
        else preview.addView(label(if (hasImage) "无法预览" else "未设置", 10, MUTED).apply { gravity = Gravity.CENTER }, FrameLayout.LayoutParams(MATCH, MATCH))
        controls.addView(preview, LinearLayout.LayoutParams(dp(76), dp(44)))
        controls.addView(View(this@MainActivity), LinearLayout.LayoutParams(0, dp(1), 1f))
        fun imageButton(text: String, action: () -> Unit): TextView = label(text, 11, TEXT, true).apply {
            gravity = Gravity.CENTER
            setPadding(dp(10), 0, dp(10), 0)
            background = rounded(colorWithAlpha(PANEL, .9f), dp(7), BORDER, dp(1))
            isClickable = true
            isFocusable = true
            setOnClickListener { action() }
        }
        if (hasImage) controls.addView(imageButton("清除") {
            prefs.edit().remove(KEY_CUSTOM_BACKGROUND_IMAGE).apply()
            rerenderAppKeepSettings()
        }, LinearLayout.LayoutParams(WRAP, dp(34)).apply { rightMargin = dp(7) })
        controls.addView(imageButton(if (hasImage) "更换图片" else "选择图片") { chooseThemeBackground() }, LinearLayout.LayoutParams(WRAP, dp(34)))
        addView(controls, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(8) })
    }

    private fun applyThemeFromSettings(theme: String) {
        if (themeName == theme) return
        prefs.edit().putString(KEY_THEME, theme).putBoolean(KEY_LIGHT_THEME, theme != "dark").apply()
        rerenderAppKeepSettings()
    }

    private fun showThemeColorDialog(title: String, key: String, fallback: String) {
        val current = prefs.getString(key, fallback) ?: fallback
        val input = editField("#RRGGBB", current, InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS).apply {
            setSingleLine(true)
            imeOptions = EditorInfo.IME_ACTION_DONE
        }
        val dialog = Dialog(this)
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE)
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(15), dp(18), dp(12))
            background = rounded(OPAQUE_PANEL, dp(14), BORDER, dp(1))
        }
        card.addView(label(title, 15, TEXT, true), widthWrap())
        val previewRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        previewRow.addView(label("当前颜色", 12, SUBTLE), LinearLayout.LayoutParams(0, WRAP, 1f))
        val preview = View(this).apply {
            background = rounded(runCatching { Color.parseColor(current) }.getOrElse { Color.parseColor(fallback) }, dp(9), BORDER, dp(1))
            contentDescription = "颜色预览"
        }
        previewRow.addView(preview, LinearLayout.LayoutParams(dp(56), dp(28)))
        card.addView(previewRow, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(10) })
        card.addView(input, LinearLayout.LayoutParams(MATCH, dp(46)).apply { topMargin = dp(6) })
        card.addView(label("常用色阶", 12, TEXT, true), LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(10) })
        card.addView(label("点选色卡，或输入 #RRGGBB。", 10, MUTED), LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(3) })

        val paletteColors = listOf(
            "#101114", "#2B2F38", "#4B5563", "#7B8492", "#C9CED6", "#F5F6F8",
            "#142447", "#233B72", "#394B84", "#4B609D", "#7F93D3", "#C7D0FF",
            "#40231C", "#6E4539", "#9F563F", "#CD6643", "#EE8C6D", "#F7C7B7",
            "#163B32", "#276652", "#3F8B6F", "#7CB79B", "#B8D9C8", "#E7F3EC",
            "#271F49", "#483B79", "#6253A0", "#8D7CCC", "#C1B6E6", "#EFEAFA",
        )
        val swatchViews = mutableListOf<Pair<String, View>>()
        fun refreshPalette(selectedValue: String) {
            val selectedHex = selectedValue.trim().uppercase(Locale.ROOT)
            swatchViews.forEach { (hex, swatch) ->
                val selected = hex == selectedHex
                swatch.background = rounded(
                    Color.parseColor(hex), dp(7),
                    if (selected) ASSISTANT_NAME_ACCENT else colorWithAlpha(BORDER, .85f),
                    dp(if (selected) 2 else 1),
                )
                swatch.contentDescription = if (selected) "$hex，已选择" else hex
            }
            val parsed = runCatching { Color.parseColor(selectedValue.trim()) }.getOrNull()
            if (parsed != null) preview.background = rounded(parsed, dp(9), BORDER, dp(1))
        }
        val palette = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        paletteColors.chunked(6).forEach { colors ->
            val paletteRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
            colors.forEach { hex ->
                val swatch = View(this).apply {
                    isClickable = true
                    isFocusable = true
                    setOnClickListener {
                        input.setText(hex)
                        input.setSelection(input.text.length)
                    }
                }
                swatchViews += hex to swatch
                paletteRow.addView(swatch, LinearLayout.LayoutParams(0, dp(32), 1f).apply {
                    leftMargin = dp(3)
                    rightMargin = dp(3)
                    bottomMargin = dp(6)
                })
            }
            palette.addView(paletteRow, widthWrap())
        }
        card.addView(palette, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(8) })
        input.addTextChangedListener(object : android.text.TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = refreshPalette(s?.toString().orEmpty())
            override fun afterTextChanged(s: android.text.Editable?) = Unit
        })
        refreshPalette(current)

        val actions = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.END }
        actions.addView(dialogTextButton("取消", MUTED) { dialog.dismiss() }, LinearLayout.LayoutParams(WRAP, dp(38)))
        actions.addView(dialogTextButton("应用", TEXT) {
            val value = input.text.toString().trim()
            if (!Regex("^#[0-9a-fA-F]{6}$").matches(value)) {
                showToast("请输入 #RRGGBB 格式的颜色")
            } else {
                prefs.edit().putString(key, value.uppercase(Locale.ROOT)).apply()
                dialog.dismiss()
                rerenderAppKeepSettings()
            }
        }, LinearLayout.LayoutParams(WRAP, dp(38)).apply { leftMargin = dp(8) })
        card.addView(actions, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(8) })
        dialog.setContentView(card)
        dialog.show()
        dialog.window?.apply {
            setBackgroundDrawableResource(android.R.color.transparent)
            setLayout(min(dp(360), resources.displayMetrics.widthPixels - dp(28)), WRAP)
            setGravity(Gravity.CENTER)
            setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN)
        }
        input.clearFocus()
    }

    private fun chooseThemeBackground() {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "image/*"
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
        }
        themeBackgroundPickerActive = true
        try {
            startActivityForResult(intent, REQUEST_THEME_BACKGROUND)
        } catch (_: Exception) {
            themeBackgroundPickerActive = false
            showToast("没有可用的图片选择器")
        }
    }

    private fun rerenderAppKeepSettings() {
        val reopenSettings = settingsOverlay != null
        val settingsScrollY = settingsScroll?.scrollY ?: 0
        val draft = if (::composerInput.isInitialized) composerInput.text.toString() else ""
        if (::composerInput.isInitialized) persistCurrentDraft()
        if (reopenSettings) closeSettings()
        preferencePopup?.dismiss()
        sidebarAnimator?.cancel()
        sidebarVisible = false
        sidebarProgress = 0f
        sidebarRenderDirty = true
        closeTerminal()
        sidebarHost = null
        workspaceHost = null
        workspaceOverlay?.visibility = View.GONE
        workspaceOverlay = null
        workspacePanel = null
        workspaceScrim = null
        workspaceLoader = null
        workspaceUploadStatusView = null
        workspaceUploadBar = null
        workspaceUploadButton = null
        workspaceLoadedPath = null
        workspaceLoadingPath = null
        workspaceGestureActive = false
        workspacePendingRender = null
        applySystemBarTheme()
        renderHome()
        composerInput.setText(draft)
        if (reopenSettings) showSettings(settingsScrollY)
    }

    private fun refreshSettingsNotificationControl() {
        settingsNotificationButton?.apply {
            text = tr(if (prefs.getBoolean(KEY_SYSTEM_NOTIFICATIONS_ENABLED, false)) "已开启" else "已关闭")
            setTextColor(if (prefs.getBoolean(KEY_SYSTEM_NOTIFICATIONS_ENABLED, false)) TEXT else MUTED)
        }
    }

    private fun toggleSystemNotifications() {
        val enabled = prefs.getBoolean(KEY_SYSTEM_NOTIFICATIONS_ENABLED, false)
        if (enabled) {
            prefs.edit().putBoolean(KEY_SYSTEM_NOTIFICATIONS_ENABLED, false).apply()
            refreshSettingsNotificationControl()
            showToast("系统通知已关闭")
            return
        }
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            notificationPermissionRequestedFromSettings = true
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), REQUEST_NOTIFICATIONS)
            return
        }
        prefs.edit().putBoolean(KEY_SYSTEM_NOTIFICATIONS_ENABLED, true).apply()
        refreshSettingsNotificationControl()
        showToast("系统通知已开启")
    }

    private fun showConnectionPicker() {
        val dialog = Dialog(this)
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE)
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(15), dp(16), dp(12))
            background = rounded(OPAQUE_PANEL, dp(14), BORDER, dp(1))
        }
        card.addView(label("切换电脑连接", 15, TEXT, true), widthWrap())
        val list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        connectionProfiles.toList().forEach { profile ->
            val selected = profile.id == activeConnectionId
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(dp(12), dp(7), dp(12), dp(7))
                background = rounded(if (selected) colorWithAlpha(ACCENT, .13f) else PANEL_INSET, dp(9))
                isClickable = true
                isFocusable = true
                contentDescription = if (selected) "当前连接 ${profile.name}" else "切换到 ${profile.name}"
                setOnClickListener {
                    dialog.dismiss()
                    if (!selected) {
                        setSidebarVisible(false)
                        switchConnection(profile.id)
                    }
                }
            }
            row.addView(label(if (selected) "${profile.name} · ${tr("当前")}" else profile.name, 12, if (selected) ACCENT else TEXT, selected, translateUi = false), widthWrap())
            row.addView(label(profile.endpoint, 10, MUTED, translateUi = false).apply {
                maxLines = 1
                ellipsize = android.text.TextUtils.TruncateAt.MIDDLE
            }, widthWrap())
            list.addView(row, LinearLayout.LayoutParams(MATCH, dp(54)).apply { topMargin = dp(7) })
        }
        val scroll = ScrollView(this).apply {
            isVerticalScrollBarEnabled = false
            addView(list)
        }
        val listHeight = min(connectionProfiles.size * dp(61), min(dp(320), resources.displayMetrics.heightPixels / 2))
        card.addView(scroll, LinearLayout.LayoutParams(MATCH, listHeight).apply { topMargin = dp(6) })
        card.addView(settingsActionRow("添加电脑连接", "扫码或手动配对") {
            dialog.dismiss()
            setSidebarVisible(false)
            showChangeConnectionDialog()
        }, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(9) })
        dialog.setContentView(card)
        dialog.show()
        dialog.window?.apply {
            setBackgroundDrawableResource(android.R.color.transparent)
            setLayout(min(dp(360), resources.displayMetrics.widthPixels - dp(28)), WRAP)
            setGravity(Gravity.CENTER)
        }
    }

    private fun renameConnection(profileId: String) {
        val profile = connectionProfiles.firstOrNull { it.id == profileId } ?: return
        val input = editField("连接名称", profile.name, InputType.TYPE_CLASS_TEXT).apply { setSingleLine(true) }
        showInputDialog("重命名连接", input, "保存") {
            val name = input.text.toString().trim()
            if (name.isBlank()) { showToast("请输入连接名称"); return@showInputDialog false }
            val index = connectionProfiles.indexOfFirst { it.id == profileId }
            if (index >= 0) {
                connectionProfiles[index] = connectionProfiles[index].copy(name = name)
                persistConnectionProfiles()
                val scrollY = settingsScroll?.scrollY ?: 0
                closeSettings()
                showSettings(scrollY)
            }
            true
        }
    }

    private fun removeConnection(profileId: String) {
        if (queueEditPending || queueEditItem != null) { showStatus("请先结束排队消息编辑"); return }
        val profile = connectionProfiles.firstOrNull { it.id == profileId } ?: return
        showConfirmDialog("删除连接", "从本机删除“${profile.name}”的连接配置？", "删除", destructive = true) {
            connectionProfiles.removeAll { it.id == profileId }
            draftFilesByScope.keys.removeAll { it.startsWith("${profileId}_draft_") }
            if (profileId == activeConnectionId) {
                val next = connectionProfiles.firstOrNull { it.token.isNotBlank() } ?: connectionProfiles.firstOrNull()
                if (next != null) switchConnection(next.id)
                else {
                    persistCurrentDraft()
                    imagePreviewDialog?.dismiss()
                    connectionGeneration++
                    activeConnectionId = ""
                    endpoint = ""
                    token = ""
                    persistConnectionProfiles()
                    closeSettings()
                    socket?.close(1000, "connection removed")
                    socket = null
                    showConnectionPage()
                }
            } else {
                persistConnectionProfiles()
                val scrollY = settingsScroll?.scrollY ?: 0
                closeSettings()
                showSettings(scrollY)
            }
        }
    }

    private fun showChangeConnectionDialog() {
        if (queueEditPending || queueEditItem != null) { showStatus("请先结束排队消息编辑"); return }
        val dialog = Dialog(this)
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE)
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(15), dp(18), dp(12))
            background = rounded(OPAQUE_PANEL, dp(14), BORDER, dp(1))
        }
        card.addView(label("添加电脑连接", 15, TEXT, true), widthWrap())
        card.addView(qrPairingActions(onPasteBack = { showChangeConnectionDialog() }) { dialog.dismiss() },
            LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(4) })
        card.addView(label("也可以使用电脑地址和终端匹配码手动配对。", 11, MUTED).apply {
            setPadding(0, dp(12), 0, dp(5))
        }, widthWrap())
        card.addView(settingsActionRow("手动输入地址和匹配码", "电脑地址和终端匹配码") {
            dialog.dismiss()
            showManualConnectionDialog()
        }, LinearLayout.LayoutParams(MATCH, WRAP))
        val actions = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.END }
        actions.addView(dialogTextButton("取消", MUTED) { dialog.dismiss() }, LinearLayout.LayoutParams(WRAP, dp(38)))
        card.addView(actions, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(6) })
        dialog.setContentView(card)
        settingsDialog = dialog
        dialog.setOnDismissListener { if (settingsDialog === dialog) settingsDialog = null }
        dialog.show()
        dialog.window?.apply {
            setBackgroundDrawableResource(android.R.color.transparent)
            setLayout(min(dp(380), resources.displayMetrics.widthPixels - dp(28)), WRAP)
            setGravity(Gravity.CENTER)
        }
    }

    private fun showManualConnectionDialog() {
        if (queueEditPending || queueEditItem != null) { showStatus("请先结束排队消息编辑"); return }
        val dialog = Dialog(this)
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE)
        val form = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(0, dp(11), 0, 0)
        }
        val name = editField("连接名称（可选）", "", InputType.TYPE_CLASS_TEXT).apply { setSingleLine(true) }
        val address = editField("电脑 IP 或网页地址", "", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI).apply { setSingleLine(true) }
        val code = editField("电脑终端显示的匹配码", "", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD).apply { setSingleLine(true) }
        form.addView(label("连接名称", 11, SUBTLE, true), widthWrap())
        form.addView(name, LinearLayout.LayoutParams(MATCH, dp(48)).apply { topMargin = dp(4); bottomMargin = dp(12) })
        form.addView(label("电脑网页地址 · 只填 IP 时默认使用 26546 端口", 11, SUBTLE, true), widthWrap())
        form.addView(address, LinearLayout.LayoutParams(MATCH, dp(48)).apply { topMargin = dp(4); bottomMargin = dp(12) })
        form.addView(label("匹配码", 11, SUBTLE, true), widthWrap())
        form.addView(code, LinearLayout.LayoutParams(MATCH, dp(48)).apply { topMargin = dp(4) })
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(15), dp(18), dp(12))
            background = rounded(OPAQUE_PANEL, dp(14), BORDER, dp(1))
        }
        card.addView(dialogTextButton("返回扫码/粘贴链接", ACCENT) {
            dialog.dismiss()
            showChangeConnectionDialog()
        }.apply {
            gravity = Gravity.START or Gravity.CENTER_VERTICAL
            setPadding(0, dp(4), dp(8), dp(8))
        }, widthWrap())
        card.addView(label("手动添加电脑连接", 15, TEXT, true), widthWrap())
        card.addView(form, LinearLayout.LayoutParams(MATCH, WRAP))
        val actions = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.END }
        actions.addView(dialogTextButton("取消", MUTED) { dialog.dismiss() }, LinearLayout.LayoutParams(WRAP, dp(38)))
        val connectButton = dialogTextButton("连接", ACCENT) { }.apply {
            text = trConnectionAction("连接")
        }
        actions.addView(connectButton, LinearLayout.LayoutParams(WRAP, dp(38)).apply { leftMargin = dp(8) })
        card.addView(actions, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(8) })
        dialog.setContentView(card)
        settingsDialog = dialog
        dialog.setOnDismissListener { if (settingsDialog === dialog) settingsDialog = null }
        connectButton.setOnClickListener {
                val normalized = try { RemoteApi.normalizeEndpoint(address.text.toString()) }
                catch (error: Exception) { showToast(error.message ?: "电脑地址无效"); return@setOnClickListener }
                val pairingCode = code.text.toString().trim()
                if (pairingCode.isBlank()) { showToast("请输入电脑端匹配码"); return@setOnClickListener }
                connectButton.isEnabled = false
                connectButton.text = trConnectionAction("正在连接…")
                io.execute {
                    try {
                        val paired = RemoteApi(normalized).post("/api/v1/pair", JSONObject().put("code", pairingCode))
                        val newToken = paired.getString("token")
                        handler.post {
                            val scrollY = settingsScroll?.scrollY
                            dialog.dismiss()
                            switchConnection(saveConnectionProfile(normalized, newToken, name.text.toString()), scrollY)
                        }
                    } catch (error: Exception) {
                        handler.post {
                            connectButton.isEnabled = true
                            connectButton.text = trConnectionAction("连接")
                            showToast(error.message ?: "连接失败，请检查地址和匹配码")
                        }
                    }
                }
        }
        dialog.show()
        dialog.window?.apply {
            setBackgroundDrawableResource(android.R.color.transparent)
            setLayout(min(dp(380), resources.displayMetrics.widthPixels - dp(28)), WRAP)
            setGravity(Gravity.CENTER)
        }
    }

    private fun reconnect() {
        tokenUsagePanel?.disconnected()
        if (endpoint.isBlank() || token.isBlank()) {
            showConnectionPage("当前连接没有有效的配对信息，请重新配对。")
            return
        }
        val savedEndpoint = endpoint
        val savedToken = token
        val generation = connectionGeneration
        socket?.cancel()
        socket = null
        socketConnected = false
        outstandingSocketPing = null
        handler.removeCallbacks(socketHeartbeatRunnable)
        handler.removeCallbacks(refreshRunnable)
        renderHeader()
        showStatus("正在使用已保存的连接信息重新连接…")
        io.execute {
            try {
                val refreshedRuntime = RemoteApi(savedEndpoint, savedToken).get("/api/v1/codex/status")
                handler.post {
                    if (generation != connectionGeneration || savedToken != token) return@post
                    runtime = refreshedRuntime
                    renderHeader()
                    connectSocket()
                    refreshThreads(true)
                    refreshPins()
                    refreshClaudeStatus()
                    refreshDeepseekStatus()
                    refreshAntigravityStatus()
                    refreshModels()
                    if (activeThreadId != null) {
                        refreshActiveThread(false)
                        refreshQueue(false)
                    }
                    handler.postDelayed(refreshRunnable, 15_000L)
                }
            } catch (error: Exception) {
                handler.post {
                    if (generation != connectionGeneration || savedToken != token) return@post
                    if (error is RemoteApiException && error.statusCode == 401) {
                        updateActiveConnectionToken("")
                        showConnectionPage(error.message ?: "配对已失效，请重新输入匹配码。")
                    } else {
                        showStatus("电脑服务暂时无法连接，已保留配对信息，正在自动重试。")
                        connectSocket()
                        refreshThreads(false)
                        if (activeThreadId != null) {
                            refreshActiveThread(false)
                            refreshQueue(false)
                        }
                        handler.postDelayed(refreshRunnable, 15_000L)
                    }
                }
            }
        }
    }

    private fun showWorkspaceBrowser() {
        if (token.isBlank()) return
        ensureWorkspaceBrowser()
        workspaceLoader?.invoke(workspaceCurrentPath)
        setWorkspaceVisible(true)
    }

    private fun ensureWorkspaceBrowser() {
        if (workspaceOverlay != null) return
        var manualRoot = prefs.getString(connectionScopedKey(KEY_WORKSPACE_EXPLORER_ROOT), null)?.takeIf { it.isNotBlank() }
        val expandedDirectories = linkedSetOf<String>()
        val directoryChildren = linkedMapOf<String, JSONArray>()
        val directoryTruncated = mutableSetOf<String>()
        val directoryErrors = mutableMapOf<String, String>()
        val loadingDirectories = mutableSetOf<String>()
        var loadedWorkspaceKey: String? = null
        lateinit var renderTree: () -> Unit
        lateinit var dispatchRender: () -> Unit
        lateinit var loadDirectory: (String, Boolean) -> Unit
        lateinit var addDirectoryRows: (String, Int) -> Unit
        lateinit var rootInput: EditText

        fun currentCwd(): String? = activeThread?.optString("cwd")?.takeIf { it.isNotBlank() && it != "null" }
        fun browsingCwd(): String? = manualRoot ?: currentCwd()
            ?: runtime.optString("workspace").takeIf { it.isNotBlank() && it != "null" }
        fun workspaceKey(): String = browsingCwd() ?: "<default>"
        fun absolutePath(relativePath: String): String = listOf(workspaceRootPath.trimEnd('/'), relativePath.trimStart('/'))
            .filter { it.isNotBlank() }.joinToString("/")
        fun parentDirectory(value: String): String {
            val drive = Regex("^([a-zA-Z]:)[/\\\\]*(.*)$").matchEntire(value)
            val separator = if (value.contains('\\') && !value.contains('/')) '\\' else '/'
            if (drive != null) {
                val segments = drive.groupValues[2].split(Regex("[/\\\\]+"))
                    .filter { it.isNotBlank() }.toMutableList()
                if (segments.isEmpty()) return "${drive.groupValues[1]}$separator"
                segments.removeAt(segments.lastIndex)
                return "${drive.groupValues[1]}$separator${segments.joinToString(separator.toString())}"
            }
            val normalized = value.replace(Regex("[/\\\\]+$"), "")
            if (normalized.isBlank()) return if (value.startsWith('\\')) "\\" else "/"
            val lastSeparator = maxOf(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'))
            if (lastSeparator < 0) return value
            if (lastSeparator == 0) return normalized.substring(0, 1)
            return normalized.substring(0, lastSeparator)
        }
        fun selectWorkspaceRoot(rawRoot: String?) {
            val nextRoot = rawRoot?.trim()?.takeIf { it.isNotBlank() }
            if (nextRoot == null) {
                showToast("请输入目录路径")
                return
            }
            (getSystemService(INPUT_METHOD_SERVICE) as? InputMethodManager)
                ?.hideSoftInputFromWindow(rootInput.windowToken, 0)
            manualRoot = nextRoot
            prefs.edit().putString(connectionScopedKey(KEY_WORKSPACE_EXPLORER_ROOT), nextRoot).apply()
            rootInput.setText(nextRoot)
            workspaceRootPath = ""
            workspaceCurrentPath = ""
            expandedDirectories.clear()
            workspaceClipboard.clear()
            workspaceClipboardMode = "copy"
            workspaceLoadedPath = null
            loadDirectory("*", false)
        }
        fun followChatWorkspaceRoot() {
            (getSystemService(INPUT_METHOD_SERVICE) as? InputMethodManager)
                ?.hideSoftInputFromWindow(rootInput.windowToken, 0)
            manualRoot = null
            prefs.edit().remove(connectionScopedKey(KEY_WORKSPACE_EXPLORER_ROOT)).apply()
            rootInput.setText((currentCwd() ?: runtime.optString("workspace")).takeUnless { it == "null" }.orEmpty())
            workspaceRootPath = ""
            workspaceCurrentPath = ""
            expandedDirectories.clear()
            workspaceClipboard.clear()
            workspaceClipboardMode = "copy"
            workspaceLoadedPath = null
            loadDirectory("*", false)
        }
        val panel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
        }
        val host = createEdgeDrawer(panel, Gravity.END) { setWorkspaceVisible(false) }
        val overlay = host.overlay
        val scrim = host.scrim

        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(6), 0, dp(4), 0)
            if (retroTheme) background = lollipopActionBarBackground()
        }
        val pathTitle = label("文件", if (retroTheme) 18 else 14, if (retroTheme) ANDROID1_TITLE_TEXT else TEXT, true).apply {
            maxLines = 1
            ellipsize = android.text.TextUtils.TruncateAt.MIDDLE
        }
        header.addView(pathTitle, LinearLayout.LayoutParams(0, dp(if (retroTheme) 42 else 48), 1f))
        val refreshButton = sidebarIconButton("refresh", "刷新文件树") { workspaceRefresher?.invoke(workspaceCurrentPath) }
        if (retroTheme) {
            refreshButton.imageTintList = null
            refreshButton.background = android1SegmentButtonBackground()
        }
        header.addView(refreshButton, LinearLayout.LayoutParams(dp(if (retroTheme) 40 else 32), dp(if (retroTheme) 40 else 32)))
        val createButton = sidebarIconButton("add", "新建文件或文件夹") { }
        createButton.setOnClickListener {
            showCreateEntry(createButton, workspaceCurrentPath, browsingCwd()) {
                workspaceRefresher?.invoke(workspaceCurrentPath)
            }
        }
        if (retroTheme) {
            createButton.imageTintList = null
            createButton.background = android1SegmentButtonBackground()
        }
        header.addView(createButton, LinearLayout.LayoutParams(dp(if (retroTheme) 40 else 32), dp(if (retroTheme) 40 else 32)))
        val uploadButton = sidebarIconButton("upload", "上传手机文件到当前目录") {
            val requestWorkspaceKey = workspaceKey()
            chooseWorkspaceUpload(workspaceCurrentPath, browsingCwd()) { path ->
                if (workspaceOverlay === overlay && workspaceKey() == requestWorkspaceKey) loadDirectory(path, true)
            }
        }
        if (retroTheme) {
            uploadButton.imageTintList = null
            uploadButton.background = android1SegmentButtonBackground()
        }
        workspaceUploadButton = uploadButton
        header.addView(uploadButton, LinearLayout.LayoutParams(dp(if (retroTheme) 40 else 32), dp(if (retroTheme) 40 else 32)))
        panel.addView(header, LinearLayout.LayoutParams(MATCH, if (retroTheme) dp(42) else WRAP))

        val pathNavigation = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        rootInput = editField("输入服务端目录路径", manualRoot ?: currentCwd() ?: runtime.optString("workspace"), InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS).apply {
            setSingleLine(true)
            textSize = adjustedTextSize(11)
            setTag(R.id.base_text_size, 11f)
            imeOptions = EditorInfo.IME_ACTION_GO
            setPadding(dp(8), 0, dp(7), 0)
            setOnEditorActionListener { _, action, _ ->
                if (action == EditorInfo.IME_ACTION_GO) { selectWorkspaceRoot(text.toString()); true } else false
            }
        }
        pathNavigation.addView(rootInput, LinearLayout.LayoutParams(0, dp(34), 1f).apply { rightMargin = dp(4) })
        pathNavigation.addView(textIconAction("打开", "open", "打开") {
            selectWorkspaceRoot(rootInput.text.toString())
        }, LinearLayout.LayoutParams(WRAP, dp(30)))
        panel.addView(pathNavigation, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(2) })

        val parentButton = textIconAction("上级", "arrow_up", "↑ 上级") {
            val currentRoot = workspaceRootPath.ifBlank { browsingCwd().orEmpty() }
            val parent = parentDirectory(currentRoot)
            if (currentRoot.isNotBlank() && parent != currentRoot) selectWorkspaceRoot(parent)
        }
        val followChatButton = textIconAction("跟随聊天", "chat", "↻ 跟随聊天") { followChatWorkspaceRoot() }
        val rootActions = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            addView(parentButton, LinearLayout.LayoutParams(WRAP, dp(30)))
            addView(View(this@MainActivity), LinearLayout.LayoutParams(0, 1, 1f))
            addView(followChatButton, LinearLayout.LayoutParams(WRAP, dp(30)))
        }
        panel.addView(rootActions, LinearLayout.LayoutParams(MATCH, WRAP).apply { topMargin = dp(2) })

        val entries = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val scroll = ScrollView(this).apply {
            isVerticalScrollBarEnabled = false
            overScrollMode = View.OVER_SCROLL_NEVER
            addView(entries)
        }
        panel.addView(scroll, LinearLayout.LayoutParams(MATCH, 0, 1f).apply { topMargin = dp(3); bottomMargin = dp(3) })
        val footerContainer = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        workspaceUploadBar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            visibility = View.GONE
            progressTintList = ColorStateList.valueOf(if (pixelTheme) PIXEL_BLUE else ACCENT)
        }
        footerContainer.addView(workspaceUploadBar, LinearLayout.LayoutParams(MATCH, dp(3)).apply { bottomMargin = dp(3) })
        val footer = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        workspaceUploadStatusView = label("点按文件夹展开 · 长按查看更多操作", 10, MUTED).apply {
            maxLines = 1
            ellipsize = android.text.TextUtils.TruncateAt.END
        }
        footer.addView(workspaceUploadStatusView, LinearLayout.LayoutParams(0, WRAP, 1f))
        footer.addView(textIconAction("粘贴", "paste", "粘贴") {
            pasteWorkspaceEntries(workspaceCurrentPath, browsingCwd()) { workspaceRefresher?.invoke(workspaceCurrentPath) }
        }.apply {
            if (pixelTheme) {
                minimumHeight = dp(38)
                setPadding(dp(8), dp(5), dp(8), dp(5))
            }
        })
        footerContainer.addView(footer, widthWrap())
        panel.addView(footerContainer, widthWrap())
        updateWorkspaceUploadUi()

        workspaceOverlay = overlay
        workspacePanel = panel
        workspaceScrim = scrim
        workspaceHost = host
        updateInsetAwareOverlays()

        dispatchRender = {
            if (workspaceGestureActive || workspaceAnimator?.isRunning == true) workspacePendingRender = renderTree
            else renderTree()
        }

        addDirectoryRows = addRows@{ directoryPath, depth ->
            val children = directoryChildren[directoryPath] ?: return@addRows
            for (index in 0 until children.length()) {
                val entry = children.optJSONObject(index) ?: continue
                val isDirectory = entry.optString("kind") == "directory"
                val relativePath = entry.optString("path")
                val row = WorkspaceExplorer(nativeChatUi).treeRow(entry.optString("name"), isDirectory, depth,
                    relativePath in expandedDirectories, formatFileSize(entry.optLong("size")), fileGlyph(entry.optString("name")),
                    if (retroTheme) lollipopRipple() else rounded(Color.TRANSPARENT, dp(7)))
                val fullPath = absolutePath(relativePath)
                if (fullPath.isNotBlank() && !composerInput.text.toString().contains(fullPath)) {
                    row.addView(sidebarIconButton("add", "加入输入框 ${entry.optString("name")}") {
                        insertWorkspacePathIntoComposer(fullPath)
                    }, LinearLayout.LayoutParams(dp(28), dp(28)).apply { leftMargin = dp(2) })
                }
                row.setOnClickListener {
                    if (isDirectory) {
                        if (relativePath in expandedDirectories) {
                            expandedDirectories.remove(relativePath)
                            dispatchRender()
                        } else {
                            expandedDirectories.add(relativePath)
                            if (directoryChildren.containsKey(relativePath)) dispatchRender()
                            else loadDirectory(relativePath, false)
                        }
                    } else showFilePreview(relativePath, browsingCwd())
                }
                row.setOnLongClickListener {
                    val actionWorkspaceKey = workspaceKey()
                    showWorkspaceEntryActions(row, entry, browsingCwd()) { changedDirectory ->
                        if (workspaceOverlay === overlay && workspaceKey() == actionWorkspaceKey) loadDirectory(changedDirectory, true)
                    }
                    true
                }
                entries.addView(row, LinearLayout.LayoutParams(MATCH, WRAP).apply { bottomMargin = dp(1) })

                if (!isDirectory || relativePath !in expandedDirectories) continue
                when {
                    relativePath in loadingDirectories && !directoryChildren.containsKey(relativePath) -> entries.addView(
                        label("正在读取…", 10, MUTED).apply { setPadding(dp(38 + (depth + 1) * 15), dp(6), dp(6), dp(6)) },
                        widthWrap(),
                    )
                    directoryErrors.containsKey(relativePath) -> entries.addView(
                        label("读取失败，点此重试", 10, ERROR).apply {
                            setPadding(dp(38 + (depth + 1) * 15), dp(6), dp(6), dp(6))
                            setOnClickListener { loadDirectory(relativePath, true) }
                        },
                        widthWrap(),
                    )
                    directoryChildren[relativePath]?.length() == 0 -> entries.addView(
                        label("空文件夹", 10, MUTED).apply { setPadding(dp(38 + (depth + 1) * 15), dp(5), dp(6), dp(5)) },
                        widthWrap(),
                    )
                    else -> addDirectoryRows(relativePath, depth + 1)
                }
                if (relativePath in directoryTruncated) entries.addView(
                    label("目录内容较多，仅显示前 400 项", 9, MUTED).apply { setPadding(dp(38 + (depth + 1) * 15), dp(4), dp(6), dp(5)) },
                    widthWrap(),
                )
            }
        }

        renderTree = render@{
            if (workspaceOverlay !== overlay) return@render
            val previousScrollY = scroll.scrollY
            val currentPath = workspaceCurrentPath
            val displayedRoot = workspaceRootPath.ifBlank { browsingCwd().orEmpty() }
            pathTitle.text = displayedRoot.ifBlank { "工作区" }
            if (currentPath.isNotBlank()) pathTitle.text = "$currentPath · ${pathTitle.text}"
            if (!rootInput.hasFocus()) rootInput.setText(displayedRoot)
            updateWorkspaceUploadUi()
            parentButton.isEnabled = displayedRoot.isNotBlank() && parentDirectory(displayedRoot) != displayedRoot
            parentButton.alpha = if (parentButton.isEnabled) 1f else .45f
            followChatButton.isEnabled = manualRoot != null
            followChatButton.alpha = if (followChatButton.isEnabled) 1f else .45f
            entries.removeAllViews()
            when {
                currentPath in loadingDirectories && !directoryChildren.containsKey(currentPath) -> entries.addView(
                    label("正在读取…", 12, MUTED).apply { setPadding(dp(8), dp(12), dp(8), dp(12)) }, widthWrap(),
                )
                directoryErrors.containsKey(currentPath) -> entries.addView(
                    label("${directoryErrors[currentPath]}\n点此重新加载", 12, ERROR).apply {
                        setPadding(dp(8), dp(12), dp(8), dp(12))
                        setOnClickListener { loadDirectory(currentPath, true) }
                    }, widthWrap(),
                )
                directoryChildren[currentPath]?.length() == 0 -> entries.addView(
                    label("空文件夹", 12, MUTED).apply { setPadding(dp(8), dp(12), dp(8), dp(12)) }, widthWrap(),
                )
                else -> addDirectoryRows(currentPath, 0)
            }
            if (currentPath in directoryTruncated) entries.addView(
                label("目录内容较多，仅显示前 400 项", 10, MUTED).apply { setPadding(dp(8), dp(8), dp(8), dp(8)) }, widthWrap(),
            )
            scroll.post { scroll.scrollTo(0, previousScrollY.coerceAtMost((entries.height - scroll.height).coerceAtLeast(0))) }
        }

        loadDirectory = load@{ requestedPath, force ->
            val resetTree = requestedPath == "*"
            val path = if (resetTree) "" else requestedPath.trim('/')
            val requestWorkspaceKey = workspaceKey()
            if (resetTree || loadedWorkspaceKey != requestWorkspaceKey) {
                loadedWorkspaceKey = requestWorkspaceKey
                directoryChildren.clear()
                directoryTruncated.clear()
                directoryErrors.clear()
                loadingDirectories.clear()
                expandedDirectories.clear()
                workspaceRootPath = ""
                workspaceCurrentPath = ""
                workspaceLoadedPath = null
            }
            if (!force && (directoryChildren.containsKey(path) || path in loadingDirectories)) {
                dispatchRender()
                return@load
            }
            loadingDirectories.add(path)
            directoryErrors.remove(path)
            workspaceLoadingPath = path
            dispatchRender()
            val cwd = browsingCwd()
            val query = buildString {
                append("?path=${Uri.encode(path)}")
                if (!cwd.isNullOrBlank()) append("&cwd=${Uri.encode(cwd)}")
            }
            io.execute {
                try {
                    val tree = RemoteApi(endpoint, token).get("/api/v1/codex/workspace/tree$query")
                    handler.post {
                        if (workspaceOverlay !== overlay || loadedWorkspaceKey != requestWorkspaceKey || workspaceKey() != requestWorkspaceKey) return@post
                        directoryChildren[path] = tree.optJSONArray("entries") ?: JSONArray()
                        if (tree.optBoolean("truncated", false)) directoryTruncated.add(path) else directoryTruncated.remove(path)
                        directoryErrors.remove(path)
                        loadingDirectories.remove(path)
                        workspaceLoadingPath = null
                        workspaceRootPath = tree.optString("cwd").ifBlank { workspaceRootPath }
                        if (path == workspaceCurrentPath) workspaceLoadedPath = path
                        dispatchRender()
                    }
                } catch (error: Exception) {
                    handler.post {
                        if (workspaceOverlay !== overlay || loadedWorkspaceKey != requestWorkspaceKey) return@post
                        directoryErrors[path] = error.message ?: "无法读取文件目录"
                        loadingDirectories.remove(path)
                        workspaceLoadingPath = null
                        dispatchRender()
                    }
                }
            }
        }
        workspaceLoader = { path -> loadDirectory(path, false) }
        workspaceRefresher = { path -> loadDirectory(path, true) }
        updateWorkspaceProgress(workspaceProgress)
    }

    private fun prepareWorkspaceForGesture() {
        val needsInitialLoad = workspaceLoadedPath != workspaceCurrentPath && workspaceLoadingPath != workspaceCurrentPath
        if (sidebarVisible) {
            sidebarAnimator?.cancel()
            sidebarAnimator = null
            sidebarVisible = false
            updateSidebarProgress(0f)
            sidebarHost?.overlay?.visibility = View.GONE
        }
        ensureWorkspaceBrowser()
        workspaceVisible = true
        workspaceOverlay?.visibility = View.VISIBLE
        if (needsInitialLoad) {
            workspaceOverlay?.postDelayed({
                if (workspaceVisible && workspaceLoadedPath != workspaceCurrentPath && workspaceLoadingPath != workspaceCurrentPath) {
                    workspaceLoader?.invoke(workspaceCurrentPath)
                }
            }, 220L)
        }
        updateWorkspaceProgress(workspaceProgress)
    }

    private fun setWorkspaceVisible(visible: Boolean) {
        if (visible) dismissComposerPreferences()
        val host = workspaceHost ?: if (visible) {
            ensureWorkspaceBrowser()
            workspaceHost ?: return
        } else return
        if (visible) {
            if (sidebarVisible) setSidebarVisible(false)
            host.overlay.visibility = View.VISIBLE
        }
        workspaceVisible = visible
        workspaceAnimator?.removeAllListeners()
        workspaceAnimator?.cancel()
        val start = workspaceProgress
        val target = if (visible) 1f else 0f
        if (start == target) {
            updateWorkspaceProgress(target)
            if (!visible) host.overlay.visibility = View.GONE
            finishWorkspaceMotion()
            return
        }
        workspaceAnimator = edgeDrawerAnimator(host, start, target, { workspaceVisible }, ::updateWorkspaceProgress) {
            workspaceAnimator = null
            finishWorkspaceMotion()
        }.also { it.start() }
    }

    private fun updateWorkspaceProgress(progress: Float) {
        workspaceProgress = progress.coerceIn(0f, 1f)
        val host = workspaceHost ?: return
        applyEdgeDrawerProgress(host, workspaceProgress, workspaceVisible)
    }

    private fun finishWorkspaceMotion() {
        workspaceGestureActive = false
        val pending = workspacePendingRender
        workspacePendingRender = null
        pending?.invoke()
        flushDeferredMessageRender()
    }

    private fun flushDeferredMessageRender() {
        if (!messageRenderDeferred) return
        if (sidebarVisible || workspaceVisible || sidebarGestureActive || workspaceGestureActive || sidebarAnimator?.isRunning == true || workspaceAnimator?.isRunning == true || messageScrollSettling || isEditingAssistantAnswer()) return
        val scrollToEnd = deferredMessageScrollToEnd
        val incrementalTurnId = deferredMessageTurnIds.singleOrNull().takeUnless { deferredMessageRequiresFullRender }
        messageRenderDeferred = false
        deferredMessageScrollToEnd = false
        deferredMessageRequiresFullRender = false
        deferredMessageTurnIds.clear()
        val connection = connectionGeneration
        val threadId = activeThreadId
        val scroll = messageScroll
        handler.post {
            if (connection == connectionGeneration && threadId == activeThreadId && scroll === messageScroll) {
                renderMessages(scrollToEnd, incrementalTurnId)
            }
        }
    }

    private fun handleWorkspaceBack(): Boolean {
        if (!workspaceVisible) return false
        setWorkspaceVisible(false)
        return true
    }

    private fun refreshDirectory() { workspaceRefresher?.invoke(workspaceCurrentPath) }

    private fun insertWorkspacePathIntoComposer(path: String) {
        val current = composerInput.text.toString()
        if (current.contains(path)) {
            showToast("该路径已在输入框中")
            return
        }
        val separator = if (current.isBlank() || current.last().isWhitespace()) "" else "\n"
        composerInput.append(separator + path)
        composerInput.setSelection(composerInput.text.length)
        showToast("已加入输入框")
    }

    private fun terminalChangeDirectoryCommand(shellName: String, path: String): String {
        val shell = shellName.trim().lowercase(Locale.ROOT)
            .substringAfterLast('/').substringAfterLast('\\').removeSuffix(".exe")
        return when (shell) {
            "pwsh", "powershell" -> "Set-Location -LiteralPath '${path.replace("'", "''")}'"
            "cmd" -> {
                val escapedPath = path.replace("\"", "\"\"")
                "cd /d \"$escapedPath\""
            }
            else -> "cd -- '${path.replace("'", "'\\''")}'"
        }
    }

    private fun isRunnableScriptPath(path: String): Boolean {
        val extension = path.substringAfterLast('.', "").lowercase(Locale.ROOT)
        return extension in setOf("py", "js", "mjs", "cjs", "sh", "ps1", "bat", "cmd") &&
            path.none { it.code < 32 || it.code == 127 }
    }

    private fun terminalRunScriptCommand(shellName: String, path: String): String? {
        if (!isRunnableScriptPath(path)) return null
        val shell = shellName.trim().lowercase(Locale.ROOT)
            .substringAfterLast('/').substringAfterLast('\\').removeSuffix(".exe")
        val powershell = shell == "pwsh" || shell == "powershell"
        val cmd = shell == "cmd"
        if (cmd && path.any { it in "%!\"^" }) return null
        val quotedPath = when {
            powershell -> "'${path.replace("'", "''")}'"
            cmd -> "\"$path\""
            else -> "'${path.replace("'", "'\\''")}'"
        }
        return when (path.substringAfterLast('.', "").lowercase(Locale.ROOT)) {
            "py" -> "${if (cmd || powershell) "python" else "python3"} $quotedPath"
            "js", "mjs", "cjs" -> "node $quotedPath"
            "sh" -> "bash $quotedPath"
            "ps1" -> if (powershell) "& $quotedPath" else "${if (cmd) "powershell" else "pwsh"} -NoProfile -File $quotedPath"
            "bat", "cmd" -> when {
                cmd -> "call $quotedPath"
                powershell -> "& $quotedPath"
                else -> null
            }
            else -> null
        }
    }

    private fun runWorkspaceScriptInTerminal(path: String) {
        if (!isRunnableScriptPath(path)) return
        if (terminalOverlay != null) closeTerminal()
        val separator = maxOf(path.lastIndexOf('/'), path.lastIndexOf('\\'))
        terminalRunCwd = when {
            separator < 0 -> null
            separator == 0 -> path.take(1)
            separator == 2 && path.getOrNull(1) == ':' -> path.take(3)
            else -> path.take(separator)
        }
        pendingTerminalRun = path
        showTerminal(isolated = true)
    }

    private fun addWorkspacePathToTerminal(path: String) {
        if (terminalOverlay == null) {
            pendingTerminalDirectory = path
            showTerminal()
            return
        }
        val shellName = terminalShellName
        if (shellName.isNullOrBlank()) {
            pendingTerminalDirectory = path
            return
        }
        val command = terminalChangeDirectoryCommand(shellName, path)
        if (terminalReady && sendTerminalInput(command)) pendingTerminalDirectory = null
        else pendingTerminalDirectory = path
    }

    private fun showCreateEntry(anchor: View, parentPath: String, cwd: String?, refresh: () -> Unit) {
        showActionPopup(anchor, "新建", listOf(MenuAction("新建文件", "file_add"), MenuAction("新建文件夹", "folder_add"))) { index ->
            val kind = if (index == 0) "file" else "directory"
            showCreateWorkspaceEntryDialog(kind, parentPath, cwd, refresh)
        }
    }

    private fun showCreateWorkspaceEntryDialog(kind: String, parentPath: String, cwd: String?, refresh: () -> Unit) {
        val input = editField("名称", "", InputType.TYPE_CLASS_TEXT).apply { setSingleLine(true) }
        showInputDialog(if (kind == "file") "新建文件" else "新建文件夹", input, "创建") {
            val name = input.text.toString().trim()
            if (name.isBlank()) return@showInputDialog false
            val path = listOf(parentPath.trim('/'), name).filter { it.isNotBlank() }.joinToString("/")
            runApi({ RemoteApi(endpoint, token).post("/api/v1/codex/workspace/entries", JSONObject()
                .put("path", path).put("kind", kind).putOpt("cwd", cwd)) }, { refresh() })
            true
        }
    }

    private fun showWorkspaceEntryActions(anchor: View, entry: JSONObject, cwd: String?, refreshed: (String) -> Unit) {
        val path = entry.optString("path")
        val isDirectory = entry.optString("kind") == "directory"
        val parentPath = path.trim('/').substringBeforeLast('/', "")
        val absolutePath = listOf(workspaceRootPath.trimEnd('/'), path.trimStart('/')).filter { it.isNotBlank() }.joinToString("/")
        val actions = mutableListOf<MenuAction>()
        if (isDirectory && activeThreadId != null) actions += MenuAction("绑定当前聊天到此目录", "link")
        if (isDirectory) actions += MenuAction("加入终端", "terminal")
        if (!isDirectory && isRunnableScriptPath(path)) actions += MenuAction("终端运行", "play")
        if (absolutePath.isNotBlank() && !composerInput.text.toString().contains(absolutePath)) {
            actions += MenuAction("加入输入框", engineIcon(currentMode))
        }
        if (isDirectory) actions += listOf(MenuAction("新建文件", "file_add"), MenuAction("新建文件夹", "folder_add"))
        actions += listOf(
            MenuAction("重命名", "edit"),
            MenuAction("复制", "copy"),
            MenuAction("剪切", "cut"),
        )
        if (isDirectory && workspaceClipboard.isNotEmpty()) actions += MenuAction("粘贴到此处", "paste")
        if (isDirectory) actions += MenuAction("上传文件", "upload")
        actions += MenuAction("删除", "delete", destructive = true)
        showActionPopup(anchor, entry.optString("name"), actions) { which ->
            when (actions[which].title) {
                "绑定当前聊天到此目录" -> {
                    val threadId = activeThreadId ?: return@showActionPopup
                    runApi({ RemoteApi(endpoint, token).post("/api/v1/codex/threads/${RemoteApi.encodePath(threadId)}/workspace", JSONObject().put("cwd", absolutePath)) }, {
                        activeThread?.put("cwd", absolutePath)
                        workspaceLoadedPath = null
                        renderHeader()
                        refreshThreads(false)
                        showToast("已绑定当前聊天的工作路径")
                    })
                }
                "加入终端" -> addWorkspacePathToTerminal(absolutePath)
                "终端运行" -> runWorkspaceScriptInTerminal(absolutePath)
                "加入输入框" -> insertWorkspacePathIntoComposer(absolutePath)
                "新建文件" -> showCreateWorkspaceEntryDialog("file", path, cwd) { refreshed(path) }
                "新建文件夹" -> showCreateWorkspaceEntryDialog("directory", path, cwd) { refreshed(path) }
                "重命名" -> {
                    val input = editField("名称", entry.optString("name"), InputType.TYPE_CLASS_TEXT).apply { setSingleLine(true) }
                    showInputDialog("重命名", input, "确定") {
                        if (input.text.toString().trim().isBlank()) return@showInputDialog false
                        runApi({ RemoteApi(endpoint, token).patch("/api/v1/codex/workspace/entry", JSONObject().put("path", path).put("name", input.text.toString().trim()).putOpt("cwd", cwd)) }, { refreshed(parentPath) })
                        true
                    }
                }
                "复制", "剪切" -> { workspaceClipboard.clear(); workspaceClipboard += path; workspaceClipboardMode = if (actions[which].title == "复制") "copy" else "move"; showToast(if (workspaceClipboardMode == "copy") "已复制" else "已剪切") }
                "粘贴到此处" -> pasteWorkspaceEntries(path, cwd) { refreshed("*") }
                "上传文件" -> chooseWorkspaceUpload(path, cwd) { refreshed(path) }
                "删除" -> showConfirmDialog("删除所选内容", "永久删除 ${entry.optString("name")}？非空文件夹也会一并删除，此操作无法恢复。", "删除", destructive = true) {
                    runApi({ RemoteApi(endpoint, token).post("/api/v1/codex/workspace/delete", JSONObject().put("paths", JSONArray().put(path)).putOpt("cwd", cwd)) }, { refreshed(parentPath) })
                }
            }
        }
    }

    private fun pasteWorkspaceEntries(destination: String, cwd: String?, refreshed: () -> Unit) {
        if (workspaceClipboard.isEmpty()) { showToast("剪贴板为空"); return }
        val paths = JSONArray().also { array -> workspaceClipboard.forEach(array::put) }
        runApi({ RemoteApi(endpoint, token).post("/api/v1/codex/workspace/paste", JSONObject()
            .put("paths", paths).put("destination", destination).put("mode", workspaceClipboardMode).putOpt("cwd", cwd)) }, {
            if (workspaceClipboardMode == "move") workspaceClipboard.clear()
            refreshed()
        })
    }

    private fun chooseWorkspaceUpload(destination: String, cwd: String?, refresh: (String) -> Unit) {
        if (workspaceUploadBusy || pendingWorkspaceUpload != null) {
            showToast("文件正在上传，请等待当前操作完成")
            return
        }
        if (token.isBlank()) { showToast("请先连接电脑"); return }
        pendingWorkspaceUpload = WorkspaceUploadTarget(destination, cwd, connectionGeneration, endpoint, token, refresh)
        updateWorkspaceUploadUi()
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*"
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        try {
            startActivityForResult(intent, REQUEST_WORKSPACE_UPLOAD)
        } catch (_: Exception) {
            pendingWorkspaceUpload = null
            updateWorkspaceUploadUi()
            showToast("没有可用的文件选择器")
        }
    }

    private fun updateWorkspaceUploadUi() {
        val canUpload = !workspaceUploadBusy && pendingWorkspaceUpload == null && workspaceRootPath.isNotBlank()
        workspaceUploadButton?.isEnabled = canUpload
        workspaceUploadButton?.alpha = if (canUpload) 1f else .45f
        workspaceUploadStatusView?.text = if (workspaceUploadBusy) workspaceUploadLabel else "点按文件夹展开 · 长按查看更多操作"
        workspaceUploadBar?.apply {
            visibility = if (workspaceUploadBusy) View.VISIBLE else View.GONE
            isIndeterminate = workspaceUploadIndeterminate
            progress = workspaceUploadPercent
        }
    }

    private fun showWorkspaceUploadProgress(index: Int, total: Int, name: String, sent: Long, size: Long?, confirming: Boolean) {
        workspaceUploadPercent = if (confirming) 100 else if (size != null && size > 0) ((sent * 100) / size).toInt().coerceIn(0, 100) else 0
        workspaceUploadIndeterminate = size == null && !confirming
        val progress = if (confirming) "等待确认" else if (size == null) formatFileSize(sent) else "${workspaceUploadPercent}%"
        workspaceUploadLabel = "上传 $index/$total · $progress · $name"
        updateWorkspaceUploadUi()
    }

    private fun workspaceUploadMetadata(uri: Uri, index: Int): Pair<String, Long?> {
        var name = "文件$index"
        var size: Long? = null
        contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) {
                val nameColumn = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                val sizeColumn = cursor.getColumnIndex(OpenableColumns.SIZE)
                if (nameColumn >= 0 && !cursor.isNull(nameColumn)) name = cursor.getString(nameColumn).takeIf { it.isNotBlank() } ?: name
                if (sizeColumn >= 0 && !cursor.isNull(sizeColumn)) size = cursor.getLong(sizeColumn).takeIf { it >= 0 }
            }
        }
        return name to size
    }

    private fun uploadWorkspaceFiles(uris: List<Uri>, target: WorkspaceUploadTarget) {
        if (uris.isEmpty() || workspaceUploadBusy) return
        workspaceUploadBusy = true
        workspaceUploadLabel = "准备上传 ${uris.size} 个文件"
        workspaceUploadPercent = 0
        workspaceUploadIndeterminate = true
        updateWorkspaceUploadUi()
        io.execute {
            val api = RemoteApi(target.endpoint, target.token)
            val failures = mutableListOf<String>()
            var uploaded = 0
            uris.forEachIndexed { offset, uri ->
                val index = offset + 1
                var name = "文件$index"
                try {
                    val metadata = workspaceUploadMetadata(uri, index)
                    name = metadata.first
                    val size = metadata.second
                    if (size != null && size > MAX_WORKSPACE_UPLOAD_BYTES) throw IOException("单个文件不能超过 512 MB")
                    handler.post {
                        if (target.connectionGeneration == connectionGeneration && !isDestroyed) {
                            showWorkspaceUploadProgress(index, uris.size, name, 0, size, false)
                        }
                    }
                    val query = buildString {
                        append("?destination=${Uri.encode(target.destination)}&name=${Uri.encode(name)}")
                        target.cwd?.takeIf { it.isNotBlank() }?.let { append("&cwd=${Uri.encode(it)}") }
                    }
                    var lastProgressAt = 0L
                    api.uploadStream("/api/v1/codex/workspace/upload$query", size, {
                        contentResolver.openInputStream(uri) ?: throw IOException("无法读取文件：$name")
                    }) { sent ->
                        val now = SystemClock.elapsedRealtime()
                        if (now - lastProgressAt >= 120L || sent == size) {
                            lastProgressAt = now
                            handler.post {
                                if (target.connectionGeneration == connectionGeneration && !isDestroyed) {
                                    showWorkspaceUploadProgress(index, uris.size, name, sent, size, sent == size)
                                }
                            }
                        }
                    }
                    uploaded++
                } catch (error: Exception) {
                    failures += "$name：${error.message ?: "上传失败"}"
                }
            }
            handler.post {
                workspaceUploadBusy = false
                workspaceUploadLabel = ""
                updateWorkspaceUploadUi()
                if (target.connectionGeneration != connectionGeneration || isFinishing || isDestroyed) return@post
                if (uploaded > 0) target.refresh(target.destination)
                val summary = "已上传 $uploaded/${uris.size} 个文件到 ${target.destination.ifBlank { "当前根目录" }}"
                showStatus(if (failures.isEmpty()) summary else "$summary · ${failures.size} 个失败：${failures.first()}")
            }
        }
    }

    private data class NumberedDiffLine(
        val content: String,
        val kind: String,
        val oldLine: Int? = null,
        val newLine: Int? = null,
    )

    private fun numberDiffLines(diff: String): List<NumberedDiffLine> {
        val result = mutableListOf<NumberedDiffLine>()
        val hunkPattern = Regex("""^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@""")
        var oldLine = 0
        var newLine = 0
        var oldRemaining = 0
        var newRemaining = 0
        var insideHunk = false
        diff.lineSequence().forEach { line ->
            val hunk = hunkPattern.find(line)
            if (hunk != null) {
                oldLine = hunk.groupValues[1].toIntOrNull() ?: 0
                oldRemaining = hunk.groupValues[2].toIntOrNull() ?: 1
                newLine = hunk.groupValues[3].toIntOrNull() ?: 0
                newRemaining = hunk.groupValues[4].toIntOrNull() ?: 1
                insideHunk = true
                result += NumberedDiffLine(line, "hunk")
                return@forEach
            }
            if (!insideHunk) return@forEach
            when {
                line.startsWith("\\") -> result += NumberedDiffLine(line, "context")
                line.startsWith("-") && oldRemaining > 0 -> {
                    result += NumberedDiffLine(line.drop(1), "deleted", oldLine = oldLine)
                    oldLine += 1
                    oldRemaining -= 1
                }
                line.startsWith("+") && newRemaining > 0 -> {
                    result += NumberedDiffLine(line.drop(1), "added", newLine = newLine)
                    newLine += 1
                    newRemaining -= 1
                }
                line.startsWith(" ") && oldRemaining > 0 && newRemaining > 0 -> {
                    result += NumberedDiffLine(line.drop(1), "context", oldLine, newLine)
                    oldLine += 1
                    newLine += 1
                    oldRemaining -= 1
                    newRemaining -= 1
                }
            }
            if (oldRemaining <= 0 && newRemaining <= 0) insideHunk = false
        }
        if (result.isNotEmpty()) return result
        return diff.lineSequence().mapNotNull { line ->
            when {
                line.startsWith("+") && !line.startsWith("+++") -> NumberedDiffLine(line.drop(1), "added")
                line.startsWith("-") && !line.startsWith("---") -> NumberedDiffLine(line.drop(1), "deleted")
                else -> null
            }
        }.toList()
    }

    private fun syntaxKind(path: String): String {
        val name = path.substringAfterLast('/').lowercase(Locale.ROOT)
        return when {
            name == "dockerfile" || name.startsWith("dockerfile.") -> "docker"
            name in setOf("makefile", "gnumakefile", "cmakelists.txt") -> "build"
            name == "gradlew" || name == "gradlew.bat" -> "shell"
            name.endsWith(".gradle") || name.endsWith(".gradle.kts") -> "gradle"
            name.startsWith(".env") -> "config"
            else -> name.substringAfterLast('.', "")
        }
    }

    private fun highlightedCode(path: String, source: String): SpannableString {
        val value = SpannableString(source)
        if (value.isEmpty()) return value
        val extension = syntaxKind(path)
        val keywordSet = when (extension) {
            "kt", "kts" -> "class|interface|object|fun|val|var|when|if|else|for|while|return|private|public|internal|protected|override|data|sealed|suspend|try|catch|finally|throw|is|in|as|null|true|false|package|import"
            "java", "c", "cc", "cpp", "cxx", "h", "hh", "hpp", "hxx", "cs", "swift", "m", "mm" -> "class|interface|struct|enum|public|private|protected|static|final|const|void|int|long|double|float|char|boolean|bool|if|else|for|while|switch|case|break|continue|return|new|null|true|false|try|catch|finally|throw|using|namespace|package|import"
            "js", "jsx", "mjs", "cjs", "ts", "tsx", "mts", "cts", "vue", "svelte" -> "const|let|var|function|class|interface|type|enum|import|export|from|async|await|if|else|for|while|switch|case|break|continue|return|new|null|undefined|true|false|try|catch|finally|throw|extends|implements|typeof|instanceof"
            "py", "pyi", "pyw", "pyx" -> "def|class|import|from|as|async|await|if|elif|else|for|while|break|continue|return|yield|try|except|finally|raise|with|lambda|None|True|False|and|or|not|in|is|pass|global|nonlocal"
            "sh", "bash", "zsh", "fish", "shell", "csh", "ps1", "psm1", "bat", "cmd" -> "if|then|else|elif|fi|for|while|until|do|done|case|esac|function|in|export|local|readonly|set|unset|shift|return|break|continue|true|false"
            "json", "jsonl", "ndjson", "json5", "jsonc", "geojson", "yaml", "yml", "toml", "config" -> "true|false|null|yes|no|on|off"
            "gradle", "groovy", "build" -> "plugins|pluginManagement|id|version|apply|repositories|dependencies|implementation|api|compileOnly|runtimeOnly|testImplementation|android|namespace|compileSdk|minSdk|targetSdk|buildTypes|release|debug|def|class|interface|if|else|for|while|return|import|package|true|false|null"
            "go" -> "package|import|func|type|struct|interface|map|chan|go|defer|select|case|switch|if|else|for|range|break|continue|return|var|const|nil|true|false"
            "rs" -> "fn|let|mut|const|static|struct|enum|trait|impl|type|mod|use|pub|crate|self|Self|super|async|await|move|match|if|else|for|while|loop|break|continue|return|where|dyn|ref|true|false"
            "php", "rb", "ruby", "dart", "lua", "pl", "pm", "r" -> "class|module|interface|function|def|end|var|val|const|local|import|require|include|if|elseif|elif|else|unless|for|foreach|while|do|then|switch|case|when|break|continue|return|yield|try|catch|rescue|finally|throw|raise|async|await|new|null|nil|true|false"
            "sql" -> "select|from|where|join|left|right|inner|outer|on|group|by|order|having|limit|offset|insert|into|values|update|set|delete|create|alter|drop|table|index|view|primary|foreign|key|constraint|and|or|not|null|is|as|distinct|union|all|case|when|then|else|end|true|false"
            "html", "htm", "xml", "xsd", "xsl", "svg", "css", "scss", "sass", "less", "md", "mdx", "markdown" -> "true|false|null|important"
            else -> "class|interface|struct|enum|function|fun|def|const|let|var|if|else|for|while|return|import|export|package|true|false|null|nil"
        }
        val keywordColor = if (lightTheme) Color.rgb(104, 73, 184) else Color.rgb(197, 154, 255)
        val stringColor = if (retroTheme) Color.rgb(139, 157, 125) else if (lightTheme) Color.rgb(20, 118, 91) else Color.rgb(126, 211, 176)
        val numberColor = if (lightTheme) Color.rgb(176, 83, 27) else Color.rgb(244, 176, 112)
        val commentColor = if (lightTheme) Color.rgb(103, 112, 124) else Color.rgb(132, 145, 153)
        Regex("\\b(?:$keywordSet)\\b").findAll(value).forEach { match ->
            value.setSpan(ForegroundColorSpan(keywordColor), match.range.first, match.range.last + 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            value.setSpan(StyleSpan(Typeface.BOLD), match.range.first, match.range.last + 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
        Regex("""\b(?:0x[0-9a-fA-F]+|\d+(?:\.\d+)?)\b""").findAll(value).forEach { match ->
            value.setSpan(ForegroundColorSpan(numberColor), match.range.first, match.range.last + 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
        Regex("""\"(?:\\.|[^\"\\])*\"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`""").findAll(value).forEach { match ->
            value.setSpan(ForegroundColorSpan(stringColor), match.range.first, match.range.last + 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
        Regex("(?m)^\\s*(?://|#|--|;).*$").findAll(value).forEach { match ->
            value.setSpan(ForegroundColorSpan(commentColor), match.range.first, match.range.last + 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
        Regex("(?s)/\\*.*?\\*/|<!--.*?-->").findAll(value).forEach { match ->
            value.setSpan(ForegroundColorSpan(commentColor), match.range.first, match.range.last + 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
        if (extension in setOf("html", "htm", "xml", "xsd", "xsl", "svg", "vue", "svelte")) {
            Regex("</?([A-Za-z][A-Za-z0-9:_-]*)").findAll(value).forEach { match ->
                val group = match.groups[1] ?: return@forEach
                value.setSpan(ForegroundColorSpan(keywordColor), group.range.first, group.range.last + 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                value.setSpan(StyleSpan(Typeface.BOLD), group.range.first, group.range.last + 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            }
        }
        return value
    }

    private fun highlightedCodeLine(path: String, source: String): SpannableString =
        highlightedCode(path, source.ifEmpty { " " })

    private fun showDiffPreview(entry: FileChangeEntry) {
        val dialog = Dialog(this)
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE)
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(if (retroTheme) 0 else dp(10), if (retroTheme) 0 else dp(8), if (retroTheme) 0 else dp(10), dp(8))
            background = rounded(OPAQUE_PANEL, dp(14), BORDER, dp(1))
        }
        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            if (retroTheme) {
                setPadding(dp(12), 0, dp(4), 0)
                background = lollipopActionBarBackground()
            }
        }
        header.addView(ImageView(this).apply {
            setImageResource(fileDisplayIconResource(entry.path))
            imageTintList = null
            contentDescription = fileGlyph(entry.path)
        }, LinearLayout.LayoutParams(dp(20), dp(20)).apply { rightMargin = dp(8) })
        header.addView(label(entry.path.substringAfterLast('/'), if (retroTheme) 17 else 13, if (retroTheme) ANDROID1_TITLE_TEXT else TEXT, true, translateUi = false).apply {
            maxLines = 1
            ellipsize = android.text.TextUtils.TruncateAt.MIDDLE
        }, LinearLayout.LayoutParams(0, dp(34), 1f))
        if (entry.additions > 0) header.addView(label("+${entry.additions}", 11, if (retroTheme) ANDROID1_ADDED_COLOR else if (lightTheme) Color.rgb(12, 119, 53) else Color.rgb(92, 218, 128), true))
        if (entry.deletions > 0) header.addView(label("-${entry.deletions}", 11, if (retroTheme) ANDROID1_DELETED_COLOR else if (lightTheme) Color.rgb(184, 35, 47) else Color.rgb(255, 104, 116), true).apply { setPadding(dp(7), 0, dp(3), 0) })
        header.addView(iconButton("close", "关闭修改预览") { dialog.dismiss() }.apply {
            if (retroTheme) {
                imageTintList = null
                background = android1SegmentButtonBackground()
            }
        }, LinearLayout.LayoutParams(dp(if (retroTheme) 48 else 32), dp(if (retroTheme) 48 else 32)))
        layout.addView(header, LinearLayout.LayoutParams(MATCH, if (retroTheme) dp(48) else WRAP))

        val lines = numberDiffLines(entry.diff)
        if (lines.isEmpty()) {
            layout.addView(label("这条编辑记录没有保存可审核的差异片段。", 12, MUTED).apply {
                gravity = Gravity.CENTER
                setPadding(dp(18), dp(90), dp(18), dp(90))
            }, LinearLayout.LayoutParams(MATCH, 0, 1f))
        } else {
            val visibleLines = lines.take(MAX_DIFF_PREVIEW_LINES)
            val code = SpannableStringBuilder()
            visibleLines.forEach { line ->
                val backgroundColor = when (line.kind) {
                    "added" -> if (lightTheme) Color.rgb(223, 246, 228) else Color.rgb(24, 58, 36)
                    "deleted" -> if (lightTheme) Color.rgb(252, 226, 229) else Color.rgb(67, 31, 38)
                    "hunk" -> if (lightTheme) Color.rgb(231, 236, 250) else Color.rgb(36, 43, 63)
                    else -> Color.TRANSPARENT
                }
                val lineStart = code.length
                val oldNumber = line.oldLine?.toString().orEmpty().padStart(5)
                val newNumber = line.newLine?.toString().orEmpty().padStart(5)
                val marker = when (line.kind) { "added" -> "+"; "deleted" -> "-"; else -> " " }
                val gutter = if (line.kind == "hunk") "           │ " else "$oldNumber $newNumber │$marker"
                code.append(gutter)
                val gutterEnd = code.length
                if (line.kind == "hunk") code.append(line.content) else code.append(highlightedCodeLine(entry.path, line.content))
                val contentEnd = code.length
                code.append('\n')
                code.setSpan(ForegroundColorSpan(MUTED), lineStart, gutterEnd, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                if (line.kind == "hunk") {
                    code.setSpan(ForegroundColorSpan(ACCENT), gutterEnd, contentEnd, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                    code.setSpan(StyleSpan(Typeface.BOLD), gutterEnd, contentEnd, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                }
                if (backgroundColor != Color.TRANSPARENT) {
                    code.setSpan(BackgroundColorSpan(backgroundColor), lineStart, contentEnd, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                }
            }
            if (lines.size > visibleLines.size) {
                val start = code.length
                code.append("           │ 其余 ${lines.size - visibleLines.size} 行未显示")
                code.setSpan(ForegroundColorSpan(WARNING), start, code.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            }
            val codeView = label("", 11, TEXT, pixelize = false).apply {
                text = code
                typeface = Typeface.MONOSPACE
                includeFontPadding = false
                setTextIsSelectable(true)
                setPadding(dp(5), dp(5), dp(12), dp(8))
                setHorizontallyScrolling(false)
                minimumWidth = (resources.displayMetrics.widthPixels - dp(20)).coerceAtLeast(dp(300))
            }
            val horizontal = HorizontalScrollView(this).apply {
                isHorizontalScrollBarEnabled = false
                overScrollMode = View.OVER_SCROLL_NEVER
                addView(codeView, FrameLayout.LayoutParams(WRAP, WRAP))
            }
            val vertical = ScrollView(this).apply {
                isVerticalScrollBarEnabled = false
                overScrollMode = View.OVER_SCROLL_NEVER
                addView(horizontal, FrameLayout.LayoutParams(WRAP, WRAP))
            }
            layout.addView(vertical, LinearLayout.LayoutParams(MATCH, 0, 1f).apply { topMargin = dp(5) })
        }
        dialog.setContentView(layout)
        dialog.show()
        dialog.window?.apply {
            setBackgroundDrawableResource(android.R.color.transparent)
            setLayout(MATCH, (resources.displayMetrics.heightPixels * .86f).toInt())
            setGravity(Gravity.BOTTOM)
        }
    }

    private fun showFilePreview(path: String, cwd: String?, source: ChatFileScope? = null) {
        if (source != null && !chatFileScopeIsCurrent(source)) return
        parkActivityInputFocus()
        val requestEndpoint = source?.endpoint ?: endpoint
        val requestToken = source?.token ?: token
        val sourceIsCurrent = { source == null || chatFileScopeIsCurrent(source) }
        val effectiveCwd = cwd?.takeIf { it.isNotBlank() && it != "null" }
            ?: activeThread?.optString("cwd")?.takeIf { it.isNotBlank() && it != "null" }
            ?: runtime.optString("workspace").takeIf { it.isNotBlank() && it != "null" }
        val requestPath = workspaceRelativePath(effectiveCwd, path)
        val dialog = Dialog(this)
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE)
        var sourcePages: List<String> = emptyList()
        val editedPages = mutableMapOf<Int, String>()
        var currentPage = 0
        var applyingPageContent = false
        var pageRenderGeneration = 0
        var loadFilePage: (Int, Boolean) -> Unit = { _, _ -> }
        lateinit var previewScroll: ScrollView
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            isFocusableInTouchMode = true
            setPadding(if (retroTheme) 0 else dp(12), if (retroTheme) 0 else dp(9), if (retroTheme) 0 else dp(12), dp(10))
            background = rounded(OPAQUE_PANEL, dp(14), BORDER, dp(1))
        }
        val previewInput = EditText(this).apply {
            setTextColor(TEXT); setHintTextColor(MUTED); textSize = adjustedTextSize(13); setTag(R.id.base_text_size, 13f)
            typeface = Typeface.MONOSPACE; gravity = Gravity.TOP or Gravity.START
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
            setPadding(dp(9), dp(9), dp(9), dp(9)); background = rounded(if (lightTheme) Color.rgb(246, 247, 249) else Color.rgb(14, 16, 20), dp(8))
            minHeight = dp(280)
            visibility = View.GONE
            if (source != null) {
                keyListener = null
                setTextIsSelectable(true)
                isCursorVisible = false
            }
        }
        previewInput.addTextChangedListener(object : android.text.TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
                if (!applyingPageContent && currentPage in sourcePages.indices) {
                    editedPages[currentPage] = s?.toString().orEmpty()
                }
            }
            override fun afterTextChanged(s: android.text.Editable?) = Unit
        })
        val imagePreview = ImageView(this).apply {
            scaleType = ImageView.ScaleType.FIT_CENTER
            minimumHeight = dp(280)
            visibility = View.GONE
        }
        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            if (retroTheme) {
                setPadding(dp(12), 0, dp(4), 0)
                background = lollipopActionBarBackground()
            }
        }
        header.addView(ImageView(this).apply {
            setImageResource(fileDisplayIconResource(path))
            imageTintList = null
            contentDescription = fileGlyph(path)
        }, LinearLayout.LayoutParams(dp(20), dp(20)).apply { rightMargin = dp(8) })
        header.addView(label(path.substringAfterLast('/'), if (retroTheme) 17 else 13, if (retroTheme) ANDROID1_TITLE_TEXT else TEXT, true, translateUi = false).apply { maxLines = 1; ellipsize = android.text.TextUtils.TruncateAt.MIDDLE }, LinearLayout.LayoutParams(0, dp(48), 1f))
        val saveButton = textIconAction("保存", "save", "保存") {}.apply {
            visibility = View.GONE
        }
        header.addView(saveButton)
        header.addView(iconButton("close", "关闭文件预览") { dialog.dismiss() }.apply {
            if (retroTheme) {
                imageTintList = null
                background = android1SegmentButtonBackground()
            }
        }, LinearLayout.LayoutParams(dp(if (retroTheme) 48 else 32), dp(if (retroTheme) 48 else 32)))
        layout.addView(header, LinearLayout.LayoutParams(MATCH, if (retroTheme) dp(48) else WRAP))
        val pageStatus = label("", 11, MUTED).apply { gravity = Gravity.CENTER }
        val previousPageButton = smallButton("上一页") { loadFilePage(currentPage - 1, false) }
        val nextPageButton = smallButton("下一页") { loadFilePage(currentPage + 1, false) }
        val pageControls = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            visibility = View.GONE
            addView(previousPageButton, LinearLayout.LayoutParams(WRAP, dp(34)))
            addView(pageStatus, LinearLayout.LayoutParams(0, dp(34), 1f))
            addView(nextPageButton, LinearLayout.LayoutParams(WRAP, dp(34)))
        }
        layout.addView(pageControls, LinearLayout.LayoutParams(MATCH, dp(38)))
        val loadingStatus = label("正在加载文件…", 12, MUTED).apply {
            gravity = Gravity.CENTER
            setPadding(dp(12), dp(80), dp(12), dp(18))
        }
        val retryButton = textIconAction("重新加载", "refresh", "重新加载") { }.apply { visibility = View.GONE }
        val state = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            addView(loadingStatus, widthWrap())
            addView(retryButton, LinearLayout.LayoutParams(WRAP, dp(34)))
        }
        fun refreshPageControls(loadingPage: Boolean = false) {
            val pageCount = sourcePages.size
            pageControls.visibility = if (pageCount > 1) View.VISIBLE else View.GONE
            pageStatus.text = if (appLanguage == "en") "Page ${currentPage + 1} of $pageCount" else "第 ${currentPage + 1} / $pageCount 页"
            previousPageButton.isEnabled = !loadingPage && currentPage > 0
            nextPageButton.isEnabled = !loadingPage && currentPage < pageCount - 1
            saveButton.isEnabled = !loadingPage && source == null
        }
        fun assembleFileContent(): String {
            if (currentPage in sourcePages.indices) editedPages[currentPage] = previewInput.text.toString()
            return sourcePages.indices.joinToString(separator = "") { index -> editedPages[index] ?: sourcePages[index] }
        }
        fun pageAtOffset(pages: List<String>, offset: Int): Int {
            var consumed = 0
            pages.forEachIndexed { index, page ->
                if (offset < consumed + page.length || index == pages.lastIndex) return index
                consumed += page.length
            }
            return 0
        }
        loadFilePage = { requestedPage, forceReload ->
            if (requestedPage in sourcePages.indices && (forceReload || requestedPage != currentPage)) {
                if (currentPage in sourcePages.indices) editedPages[currentPage] = previewInput.text.toString()
                currentPage = requestedPage
                val pageContent = editedPages[currentPage] ?: sourcePages[currentPage]
                val generation = ++pageRenderGeneration
                previewInput.isEnabled = false
                refreshPageControls(loadingPage = true)
                io.execute {
                    val highlightedPage = highlightedCode(requestPath, pageContent)
                    handler.post {
                        if (!dialog.isShowing || !sourceIsCurrent() || generation != pageRenderGeneration) return@post
                        applyingPageContent = true
                        previewInput.setText(highlightedPage)
                        applyingPageContent = false
                        previewInput.setSelection(previewInput.length())
                        previewInput.isEnabled = true
                        saveButton.isEnabled = source == null
                        previewScroll.scrollTo(0, 0)
                        refreshPageControls()
                    }
                }
            }
        }
        saveButton.setOnClickListener {
            if (source != null) return@setOnClickListener
            val content = assembleFileContent()
            val currentOffset = (0 until currentPage).sumOf { index ->
                (editedPages[index] ?: sourcePages[index]).length
            }
            savePreviewFile(requestPath, effectiveCwd, content, previewInput.tag?.toString().orEmpty(), previewInput) {
                sourcePages = splitFilePreviewPages(content)
                editedPages.clear()
                currentPage = pageAtOffset(sourcePages, currentOffset.coerceAtMost(content.length))
                refreshPageControls()
                if (dialog.isShowing) loadFilePage(currentPage, true)
            }
        }
        previewScroll = ScrollView(this).apply {
            isVerticalScrollBarEnabled = false
            addView(LinearLayout(this@MainActivity).apply {
                orientation = LinearLayout.VERTICAL
                addView(previewInput, LinearLayout.LayoutParams(MATCH, WRAP))
                addView(imagePreview, LinearLayout.LayoutParams(MATCH, dp(420)))
            }, FrameLayout.LayoutParams(MATCH, WRAP))
        }
        layout.addView(state, LinearLayout.LayoutParams(MATCH, 0, 1f))
        layout.addView(previewScroll, LinearLayout.LayoutParams(MATCH, 0, 1f).apply { topMargin = dp(6) })
        previewScroll.visibility = View.GONE
        dialog.setContentView(layout)
        layout.requestFocus()
        dialog.window?.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN)
        dialog.show()
        dialog.window?.apply { setBackgroundDrawableResource(android.R.color.transparent); setLayout(MATCH, (resources.displayMetrics.heightPixels * .86f).toInt()); setGravity(Gravity.BOTTOM) }

        val showPreviewError = { error: Throwable ->
            handler.post {
                if (dialog.isShowing && sourceIsCurrent()) {
                    loadingStatus.text = "加载失败：${error.message ?: "无法预览文件"}"
                    loadingStatus.setTextColor(ERROR)
                    retryButton.visibility = View.VISIBLE
                }
            }
        }
        lateinit var loadPreview: () -> Unit
        loadPreview = load@{
            if (!sourceIsCurrent()) {
                dialog.dismiss()
                return@load
            }
            state.visibility = View.VISIBLE
            previewScroll.visibility = View.GONE
            loadingStatus.text = "正在加载文件…"
            loadingStatus.setTextColor(MUTED)
            retryButton.visibility = View.GONE
            previewInput.visibility = View.GONE
            imagePreview.visibility = View.GONE
            saveButton.visibility = View.GONE
            io.execute {
                try {
                    val query = "?path=${Uri.encode(requestPath)}" + if (effectiveCwd.isNullOrBlank()) "" else "&cwd=${Uri.encode(effectiveCwd)}"
                    val isImage = requestPath.substringAfterLast('.', "").lowercase(Locale.ROOT) in setOf("png", "jpg", "jpeg", "webp", "gif")
                    val file = RemoteApi(requestEndpoint, requestToken).get("/api/v1/codex/workspace/${if (isImage) "image" else "file"}$query")
                    val bitmap = if (isImage) {
                        val encoded = file.optString("data")
                        if (encoded.length > MAX_FILE_PREVIEW_BASE64_CHARS) throw IOException("图片过大，无法在 APP 内预览")
                        val data = android.util.Base64.decode(encoded, android.util.Base64.DEFAULT)
                        decodeSampledBitmap(data, 1600) ?: throw IOException("图片内容无法解析")
                    } else null
                    val content = if (isImage) null else file.optString("content")
                    val filePages = content?.let(::splitFilePreviewPages).orEmpty()
                    val highlightedContent = filePages.firstOrNull()?.let { highlightedCode(requestPath, it) }
                    handler.post {
                        if (!dialog.isShowing) return@post
                        if (!sourceIsCurrent()) {
                            dialog.dismiss()
                            return@post
                        }
                        state.visibility = View.GONE
                        previewScroll.visibility = View.VISIBLE
                        if (isImage) {
                            imagePreview.setImageBitmap(bitmap)
                            imagePreview.visibility = View.VISIBLE
                        } else {
                            sourcePages = filePages.ifEmpty { listOf("") }
                            editedPages.clear()
                            currentPage = 0
                            previewInput.tag = file.optString("revision")
                            applyingPageContent = true
                            previewInput.setText(highlightedContent)
                            applyingPageContent = false
                            previewInput.visibility = View.VISIBLE
                            saveButton.visibility = if (source == null) View.VISIBLE else View.GONE
                            refreshPageControls()
                        }
                    }
                } catch (error: Exception) { showPreviewError(error) }
                catch (error: OutOfMemoryError) { showPreviewError(IOException("设备内存不足，无法预览该图片")) }
            }
        }
        retryButton.setOnClickListener { loadPreview() }
        loadPreview()
    }

    private fun splitFilePreviewPages(content: String): List<String> {
        val lineCount = content.count { it == '\n' } + if (content.isNotEmpty() && !content.endsWith('\n')) 1 else 0
        if (lineCount <= FILE_PREVIEW_SINGLE_PAGE_MAX_LINES && content.length <= FILE_PREVIEW_SINGLE_PAGE_MAX_CHARS) {
            return listOf(content)
        }
        if (content.isEmpty()) return listOf("")

        val pages = mutableListOf<String>()
        var start = 0
        while (start < content.length) {
            val hardEnd = (start + FILE_PREVIEW_PAGE_MAX_CHARS).coerceAtMost(content.length)
            var end = hardEnd
            var scan = start
            var lines = 0
            while (scan < hardEnd && lines < FILE_PREVIEW_PAGE_MAX_LINES) {
                if (content[scan] == '\n') lines += 1
                scan += 1
            }
            if (lines >= FILE_PREVIEW_PAGE_MAX_LINES) {
                end = scan
            } else if (hardEnd < content.length) {
                val lastLineBreak = content.lastIndexOf('\n', hardEnd - 1)
                if (lastLineBreak >= start && lastLineBreak + 1 - start >= FILE_PREVIEW_PAGE_MAX_CHARS / 2) {
                    end = lastLineBreak + 1
                }
            }
            if (end <= start) end = hardEnd
            pages += content.substring(start, end)
            start = end
        }
        return pages
    }

    private fun workspaceRelativePath(cwd: String?, path: String): String {
        val normalizedPath = path.replace('\\', '/').removePrefix("./")
        val normalizedCwd = cwd?.replace('\\', '/')?.trimEnd('/').orEmpty()
        if (normalizedCwd.isBlank()) return normalizedPath
        if (normalizedPath == normalizedCwd) return ""
        val prefix = "$normalizedCwd/"
        val windowsPath = Regex("^[a-zA-Z]:/").containsMatchIn(prefix)
        return if (windowsPath && normalizedPath.lowercase(Locale.ROOT).startsWith(prefix.lowercase(Locale.ROOT))) {
            normalizedPath.substring(prefix.length)
        } else if (!windowsPath && normalizedPath.startsWith(prefix)) {
            normalizedPath.substring(prefix.length)
        } else normalizedPath
    }

    private fun workspaceImageRequestPath(cwd: String?, path: String): String {
        val normalizedPath = path.replace('\\', '/').removePrefix("./")
        val normalizedCwd = cwd?.replace('\\', '/')?.trimEnd('/').orEmpty()
        if (normalizedCwd.isBlank() || !normalizedPath.startsWith('/') && !Regex("^[a-zA-Z]:/").containsMatchIn(normalizedPath)) {
            return normalizedPath
        }
        return workspaceRelativePath(cwd, normalizedPath).takeIf { it != normalizedPath } ?: normalizedPath
    }

    private fun isWorkspaceImagePath(path: String): Boolean = path.substringAfterLast('.', "").lowercase(Locale.ROOT) in setOf("png", "jpg", "jpeg", "webp", "gif")

    private fun savePreviewFile(
        path: String,
        cwd: String?,
        content: String,
        revision: String,
        editor: EditText,
        onSaved: (() -> Unit)? = null,
    ) {
        if (revision.isBlank()) { showToast("文件还在加载"); return }
        runApi({ RemoteApi(endpoint, token).post("/api/v1/codex/workspace/file", JSONObject()
            .put("path", path).put("content", content).put("revision", revision).putOpt("cwd", cwd)) }, { result ->
            showToast("已保存")
            if (result.has("revision")) editor.tag = result.optString("revision")
            onSaved?.invoke()
        })
    }

    private fun showTerminal(isolated: Boolean = false) {
        if (terminalOverlay != null) return
        terminalHandoffGeneration++
        terminalHandoffLoaded = false
        terminalHandoffSupported = false
        terminalHandoffEnabled = false
        terminalHandoffBusy = false
        terminalHandoffRequestPending = false
        terminalHandoffReason = ""
        terminalHandoffRevision = 0L
        terminalShortcutButtons.clear()
        terminalShellName = null
        preferencePopup?.dismiss()
        (getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager)
            ?.hideSoftInputFromWindow(composerInput.windowToken, 0)
        composerInput.clearFocus()
        terminalPreferredHeightDp = prefs.getInt(KEY_TERMINAL_HEIGHT_DP, 0).coerceAtLeast(0)
        root.requestFocus()
        terminalThreadId = if (isolated) null else activeThreadId
        terminalScreenKey = terminalThreadId?.let { "$endpoint\u0000$token\u0000$it" }
        val cachedTerminal = terminalScreenKey?.let(terminalScreenCache::remove)
        terminalScreen = cachedTerminal?.first ?: TerminalScreenBuffer(88, 26)
        terminalPersistent = cachedTerminal?.second ?: false
        terminalHandoffAvailable = false
        terminalScreen.prepareForReconnect()
        terminalColumns = terminalScreen.columnCount
        terminalRows = terminalScreen.rowCount
        terminalRenderedHistoryDrop = terminalScreen.discardedHistoryLines
        val shell = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(if (retroTheme) 0 else dp(10), 0, if (retroTheme) 0 else dp(10), dp(4))
            background = wallpaperBackground(
                if (themeName == "custom") OPAQUE_PANEL else if (lightTheme) Color.rgb(250, 250, 251) else Color.rgb(12, 14, 17),
                viewportWidthPx = root.width,
                viewportHeightPx = root.height,
            )
            elevation = dp(18).toFloat()
        }
        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, systemInsetTop, 0, 0)
            if (retroTheme) background = lollipopActionBarBackground()
        }
        header.addView(ImageView(this).apply {
            setPixelAwareImageResource(iconResource("terminal"))
            imageTintList = retroIconTint(SUBTLE)
            contentDescription = tr("本机终端")
        }, LinearLayout.LayoutParams(dp(if (retroTheme) 22 else 18), dp(if (retroTheme) 22 else 18)).apply { rightMargin = dp(7) })
        header.addView(label("本机终端", if (retroTheme) 18 else 13, if (retroTheme) ANDROID1_TITLE_TEXT else TEXT, true).apply {
            maxLines = 1
            ellipsize = android.text.TextUtils.TruncateAt.END
        }, LinearLayout.LayoutParams(0, dp(48), 1f))
        terminalRestartButton = smallButton("重启") { restartTerminal() }.apply {
            contentDescription = tr("重启终端")
            tooltipText = tr("重启终端连接")
        }
        header.addView(terminalRestartButton, LinearLayout.LayoutParams(WRAP, dp(32)).apply { rightMargin = dp(5) })
        terminalHandoffButton = smallButton("正在查询…") { toggleTerminalHandoff() }.apply {
            visibility = if (terminalThreadId == null || !AntigravityMode.supportsTerminalHandoff(ChatEngines.fromThreadId(terminalThreadId.orEmpty()))) View.GONE else View.VISIBLE
            minWidth = dp(70)
            maxWidth = dp(110)
            maxLines = 1
            ellipsize = android.text.TextUtils.TruncateAt.END
        }
        header.addView(terminalHandoffButton, LinearLayout.LayoutParams(WRAP, dp(32)).apply { rightMargin = dp(5) })
        header.addView(iconButton("close", "关闭终端") { closeTerminal() }.apply {
            if (retroTheme) {
                imageTintList = null
                background = android1SegmentButtonBackground()
            }
        }, LinearLayout.LayoutParams(dp(if (retroTheme) 48 else 40), dp(if (retroTheme) 48 else 40)))
        shell.addView(header, LinearLayout.LayoutParams(MATCH, systemInsetTop + dp(if (retroTheme) 48 else 44)))
        terminalStatusView = label("正在连接终端…", 10, MUTED).apply {
            setPadding(dp(3), 0, dp(3), dp(4))
        }
        shell.addView(terminalStatusView, widthWrap())
        terminalHandoffHint = label("AI 控制中。遇到密码或确认提示，可直接在终端输入；手动输入时 AI 暂缓，按回车后继续。", 10, SUBTLE).apply {
            visibility = View.GONE
            setPadding(dp(3), 0, dp(3), dp(4))
        }
        shell.addView(terminalHandoffHint, LinearLayout.LayoutParams(MATCH, WRAP))
        terminalOutput = TerminalOutputView(this).apply {
            textSize = adjustedTextSize(12)
            setTag(R.id.base_text_size, 12f)
            setTextColor(if (lightTheme) SUBTLE else Color.rgb(207, 214, 226))
            typeface = Typeface.MONOSPACE
            setHorizontallyScrolling(true)
            includeFontPadding = false
            setPadding(dp(9), dp(9), dp(9), dp(9))
            gravity = Gravity.TOP or Gravity.START
            setOnClickListener { if (!isSelecting) focusTerminalInput() }
            onSelectionStarted = {
                terminalInputSink?.clearFocus()
                terminalInputSink?.visibility = View.INVISIBLE
                (getSystemService(INPUT_METHOD_SERVICE) as? InputMethodManager)?.hideSoftInputFromWindow(windowToken, 0)
            }
            onSelectionFinished = {
                terminalInputSink?.visibility = View.VISIBLE
                updateTerminalDimensions()
                scheduleTerminalRender()
            }
        }
        val registerTerminalScrollTouch: (MotionEvent) -> Unit = { event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    terminalScrollInteractionRevision++
                    terminalScrollGestureActive = true
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    terminalScrollInteractionRevision++
                    terminalScrollGestureActive = false
                }
            }
        }
        terminalOutput?.setOnTouchListener { _, event ->
            registerTerminalScrollTouch(event)
            false
        }
        val outputScroll = FrameLayout(this).apply {
            background = rounded(if (lightTheme) Color.rgb(244, 246, 248) else Color.rgb(8, 10, 12), dp(8))
            addView(terminalOutput, FrameLayout.LayoutParams(MATCH, MATCH))
        }
        outputScroll.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> updateTerminalDimensions() }
        terminalOutputViewport = outputScroll
        val terminalContent = FrameLayout(this).apply {
            addView(outputScroll, FrameLayout.LayoutParams(MATCH, MATCH))
        }
        shell.addView(terminalContent, LinearLayout.LayoutParams(MATCH, 0, 1f).apply { topMargin = dp(4); bottomMargin = dp(4) })
        val arrows = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER }
        listOf("←" to "\u001b[D", "↑" to "\u001b[A", "↓" to "\u001b[B", "→" to "\u001b[C", "Tab" to "\t", "Esc" to "\u001b", "Ctrl+C" to "\u0003").forEach { (label, value) ->
            val shortcut = smallButton(label) { sendTerminalInput(value) }
            terminalShortcutButtons.add(shortcut)
            arrows.addView(shortcut, LinearLayout.LayoutParams(0, dp(32), 1f).apply { leftMargin = dp(2); rightMargin = dp(2) })
        }
        shell.addView(arrows, widthWrap())
        val transferRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        val transferActions = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        transferActions.addView(textIconAction("复制到输入框", "paste", "复制到输入框") {
            val output = terminalOutput ?: return@textIconAction
            val value = output.selectedOrAllText()
            if (value.isNotBlank()) {
                composerInput.append(value.takeLast(120_000))
                closeTerminal()
            }
        }, LinearLayout.LayoutParams(WRAP, dp(40)))
        terminalPasteButton = textIconAction("粘贴到终端", "paste", "粘贴到终端") { pasteClipboardToTerminal() }.apply {
            contentDescription = tr("粘贴到终端")
        }
        transferActions.addView(terminalPasteButton, LinearLayout.LayoutParams(WRAP, dp(40)).apply { leftMargin = dp(6) })
        transferRow.addView(HorizontalScrollView(this).apply {
            isHorizontalScrollBarEnabled = false
            addView(transferActions)
        }, LinearLayout.LayoutParams(0, dp(44), 1f))
        terminalKeyboardButton = smallButton("键盘") { focusTerminalInput() }.apply { contentDescription = tr("键盘") }
        transferRow.addView(terminalKeyboardButton, LinearLayout.LayoutParams(WRAP, dp(40)).apply { leftMargin = dp(6) })
        shell.addView(transferRow, LinearLayout.LayoutParams(MATCH, dp(44)))
        shell.addView(createTerminalResizeHandle(shell), LinearLayout.LayoutParams(MATCH, dp(28)))
        terminalInputSink = TerminalInputSink(this, ::sendTerminalInput).apply {
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }
        terminalContent.addView(terminalInputSink, FrameLayout.LayoutParams(MATCH, dp(36), Gravity.BOTTOM))
        terminalReady = false
        terminalHandoffAvailable = false
        terminalImeVisible = false
        terminalLockedImeInset = 0
        terminalLockedContentBottom = 0
        terminalScrollInteractionRevision = 0L
        terminalScrollGestureActive = false
        terminalInputFocusPending = false
        terminalOverlay = shell
        root.addView(shell, FrameLayout.LayoutParams(MATCH, MATCH, Gravity.TOP))
        terminalPositionListener = View.OnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> positionTerminalOverlay() }
        terminalPositionListener?.let { listener ->
            root.addOnLayoutChangeListener(listener)
            page.addOnLayoutChangeListener(listener)
            shell.addOnLayoutChangeListener(listener)
            composerDock.addOnLayoutChangeListener(listener)
        }
        positionTerminalOverlay()
        shell.post {
            positionTerminalOverlay()
            updateTerminalDimensions()
            scheduleTerminalRender()
        }
        connectTerminal()
        refreshTerminalHandoffStatus()
    }

    private fun pasteClipboardToTerminal() {
        if (!terminalReady) {
            showToast("终端连接中，请稍等")
            return
        }
        val value = try {
            getSystemService(ClipboardManager::class.java)?.primaryClip
                ?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(this)?.toString()
        } catch (_: Exception) {
            showToast("无法读取剪贴板")
            return
        }
        if (value.isNullOrEmpty()) {
            showToast("剪贴板为空")
            return
        }
        if (sendTerminalInput(terminalScreen.pasteInput(value))) {
            terminalOutput?.finishSelection()
            terminalOutput?.scrollToBottom()
        } else {
            renderTerminalHandoffControl()
            showToast("粘贴失败，请重连终端后重试")
        }
    }

    private fun focusTerminalInput() {
        val input = terminalInputSink ?: return
        if (!terminalReady) {
            terminalInputFocusPending = true
            showToast("终端连接中，请稍等")
            return
        }
        terminalInputFocusPending = false
        composerInput.clearFocus()
        terminalOutput?.finishSelection()
        terminalOutput?.scrollToBottom()
        if (!input.hasFocus()) input.setText("")
        if (!input.requestFocus()) {
            input.isFocusableInTouchMode = true
            input.requestFocus()
        }
        input.post {
            if (terminalInputSink === input && input.hasFocus()) {
                (getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager)
                    ?.showSoftInput(input, InputMethodManager.SHOW_IMPLICIT)
            }
        }
    }

    private fun terminalHandoffPath(threadId: String): String =
        "/api/v1/codex/terminal/handoff/${RemoteApi.encodePath(threadId)}"

    private fun scheduleTerminalHandoffRefresh() {
        handler.removeCallbacks(terminalHandoffPoll)
        if (foreground && terminalOverlay != null && terminalThreadId != null) {
            handler.postDelayed(terminalHandoffPoll, 10_000L)
        }
    }

    private fun refreshTerminalHandoffStatus() {
        val threadId = terminalThreadId ?: return
        if (!AntigravityMode.supportsTerminalHandoff(ChatEngines.fromThreadId(threadId))) return
        if (!foreground || terminalOverlay == null) return
        if (terminalHandoffRequestPending || terminalHandoffBusy) {
            scheduleTerminalHandoffRefresh()
            return
        }
        val generation = terminalHandoffGeneration
        val revision = terminalHandoffRevision
        terminalHandoffRequestPending = true
        runApi({ RemoteApi(endpoint, token).get(terminalHandoffPath(threadId)) }, { result ->
            if (generation != terminalHandoffGeneration || terminalThreadId != threadId) return@runApi
            terminalHandoffRequestPending = false
            if (revision == terminalHandoffRevision && !terminalHandoffBusy) applyTerminalHandoffStatus(result)
            scheduleTerminalHandoffRefresh()
        }, { error ->
            if (generation != terminalHandoffGeneration || terminalThreadId != threadId) return@runApi
            terminalHandoffRequestPending = false
            if (!terminalHandoffLoaded) {
                terminalHandoffLoaded = true
                terminalHandoffSupported = false
                terminalHandoffReason = error.message ?: "无法查询终端接管状态"
                renderTerminalHandoffControl()
            }
            scheduleTerminalHandoffRefresh()
        })
    }

    private fun applyTerminalHandoffStatus(result: JSONObject) {
        if (!AntigravityMode.supportsTerminalHandoff(ChatEngines.fromThreadId(terminalThreadId.orEmpty()))) return
        terminalHandoffLoaded = true
        terminalHandoffSupported = result.optBoolean("supported")
        terminalHandoffEnabled = terminalHandoffSupported && result.optBoolean("enabled")
        terminalHandoffReason = result.optString("reason")
        renderTerminalHandoffControl()
    }

    private fun renderTerminalHandoffControl() {
        terminalHandoffButton?.apply {
            val caption = when {
                terminalHandoffBusy -> "正在切换…"
                !terminalHandoffLoaded -> "正在查询…"
                !terminalHandoffSupported -> "AI 接管不可用"
                terminalHandoffEnabled -> "收回控制"
                else -> "交给 AI"
            }
            text = tr(caption)
            contentDescription = tr(caption)
            isEnabled = terminalHandoffLoaded && !terminalHandoffBusy &&
                (terminalHandoffEnabled || terminalHandoffAvailable || !terminalHandoffSupported)
            alpha = if (isEnabled) 1f else 0.6f
            setTextColor(if (terminalHandoffEnabled) ACCENT else SUBTLE)
        }
        terminalHandoffHint?.visibility = if (terminalHandoffEnabled) View.VISIBLE else View.GONE
        val allowManualInput = terminalReady
        if (!allowManualInput) {
            terminalInputFocusPending = false
            terminalInputSink?.let { input ->
                (getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager)
                    ?.hideSoftInputFromWindow(input.windowToken, 0)
                input.clearFocus()
            }
        }
        terminalInputSink?.isEnabled = allowManualInput
        terminalKeyboardButton?.apply { isEnabled = allowManualInput; alpha = if (allowManualInput) 1f else 0.45f }
        terminalPasteButton?.apply { isEnabled = allowManualInput; alpha = if (allowManualInput) 1f else 0.45f }
        terminalShortcutButtons.forEach { shortcut ->
            shortcut.isEnabled = allowManualInput
            shortcut.alpha = if (allowManualInput) 1f else 0.45f
        }
    }

    private fun toggleTerminalHandoff() {
        if (!AntigravityMode.supportsTerminalHandoff(ChatEngines.fromThreadId(terminalThreadId.orEmpty()))) return
        val threadId = terminalThreadId ?: return
        if (terminalHandoffBusy || !terminalHandoffLoaded) return
        if (!terminalHandoffSupported) {
            showToast(terminalHandoffReason.ifBlank { "当前服务不支持终端交给 AI" })
            return
        }
        if (!terminalHandoffEnabled && (!terminalReady || !terminalHandoffAvailable)) {
            showToast(if (!terminalReady) "终端连接中，请稍等" else "当前终端不支持交给 AI")
            return
        }
        val generation = terminalHandoffGeneration
        val enable = !terminalHandoffEnabled
        terminalHandoffRevision++
        terminalHandoffBusy = true
        renderTerminalHandoffControl()
        runApi({ RemoteApi(endpoint, token).post(terminalHandoffPath(threadId), JSONObject().put("enabled", enable)) }, { result ->
            if (generation != terminalHandoffGeneration || terminalThreadId != threadId) return@runApi
            terminalHandoffBusy = false
            applyTerminalHandoffStatus(result)
            if (terminalHandoffEnabled == enable) showToast(if (enable) "AI 已接管终端，需要密码时可直接输入" else "已收回终端控制权")
            scheduleTerminalHandoffRefresh()
        }, { error ->
            if (generation != terminalHandoffGeneration || terminalThreadId != threadId) return@runApi
            terminalHandoffBusy = false
            renderTerminalHandoffControl()
            showToast(error.message ?: "切换终端控制权失败")
            refreshTerminalHandoffStatus()
        })
    }

    private fun createTerminalResizeHandle(shell: LinearLayout): View {
        val handle = FrameLayout(this).apply {
            contentDescription = tr("拖动调整终端高度")
            isFocusable = true
            isClickable = true
            addView(View(this@MainActivity).apply {
                background = rounded(colorWithAlpha(SUBTLE, .7f), dp(2))
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            }, FrameLayout.LayoutParams(dp(44), dp(4), Gravity.CENTER))
        }
        var startY = 0f
        var startHeight = 0
        var previousPreference = 0
        var dragging = false
        val touchSlop = ViewConfiguration.get(this).scaledTouchSlop
        handle.setOnTouchListener { view, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    if (terminalOverlay !== shell) return@setOnTouchListener false
                    startY = event.rawY
                    startHeight = shell.height
                    previousPreference = terminalPreferredHeightDp
                    dragging = false
                    view.isPressed = true
                    view.parent?.requestDisallowInterceptTouchEvent(true)
                }
                MotionEvent.ACTION_MOVE -> {
                    val delta = event.rawY - startY
                    if (abs(delta) > touchSlop) dragging = true
                    if (dragging) setTerminalHeight((startHeight + delta).roundToInt())
                }
                MotionEvent.ACTION_UP -> {
                    if (dragging) {
                        setTerminalHeight((startHeight + event.rawY - startY).roundToInt(), save = true)
                    } else view.performClick()
                    view.isPressed = false
                    view.parent?.requestDisallowInterceptTouchEvent(false)
                    dragging = false
                }
                MotionEvent.ACTION_CANCEL -> {
                    terminalPreferredHeightDp = previousPreference
                    positionTerminalOverlay()
                    view.isPressed = false
                    view.parent?.requestDisallowInterceptTouchEvent(false)
                    dragging = false
                }
                else -> return@setOnTouchListener false
            }
            true
        }
        handle.accessibilityDelegate = object : View.AccessibilityDelegate() {
            override fun onInitializeAccessibilityNodeInfo(host: View, info: AccessibilityNodeInfo) {
                super.onInitializeAccessibilityNodeInfo(host, info)
                info.addAction(AccessibilityNodeInfo.AccessibilityAction(
                    AccessibilityNodeInfo.ACTION_SCROLL_FORWARD, tr("增大终端高度"),
                ))
                info.addAction(AccessibilityNodeInfo.AccessibilityAction(
                    AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD, tr("减小终端高度"),
                ))
            }

            override fun performAccessibilityAction(host: View, action: Int, args: Bundle?): Boolean {
                val delta = when (action) {
                    AccessibilityNodeInfo.ACTION_SCROLL_FORWARD -> dp(64)
                    AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD -> -dp(64)
                    else -> return super.performAccessibilityAction(host, action, args)
                }
                setTerminalHeight(shell.height + delta, save = true)
                return true
            }
        }
        return handle
    }

    private fun setTerminalHeight(heightPx: Int, save: Boolean = false) {
        if (terminalOverlay == null || terminalAvailableHeightPx <= 0) return
        val height = heightPx.coerceIn(terminalMinimumHeightPx, terminalAvailableHeightPx)
        terminalPreferredHeightDp = (height / resources.displayMetrics.density).roundToInt().coerceAtLeast(1)
        positionTerminalOverlay()
        if (save) prefs.edit().putInt(KEY_TERMINAL_HEIGHT_DP, terminalPreferredHeightDp).apply()
    }

    private fun positionTerminalOverlay() {
        val shell = terminalOverlay ?: return
        if (!::root.isInitialized || !::page.isInitialized || root.height <= 0) return
        val rootLocation = IntArray(2)
        val pageLocation = IntArray(2)
        root.getLocationOnScreen(rootLocation)
        page.getLocationOnScreen(pageLocation)
        var measuredBottom = (pageLocation[1] - rootLocation[1] + page.height - page.paddingBottom)
            .coerceIn(0, root.height)
        if (composerInput.hasFocus()) {
            val composerLocation = IntArray(2)
            composerDock.getLocationOnScreen(composerLocation)
            val composerTop = (composerLocation[1] - rootLocation[1] - dp(8)).coerceAtLeast(0)
            measuredBottom = minOf(measuredBottom, composerTop)
        }
        val contentBottom = if (terminalInputSink?.hasFocus() == true &&
            (terminalImeVisible || imeInsetVisible || terminalLockedContentBottom > 0)
        ) {
            terminalLockedContentBottom = if (terminalLockedContentBottom == 0) measuredBottom
                else minOf(terminalLockedContentBottom, measuredBottom)
            terminalLockedContentBottom
        } else measuredBottom
        terminalAvailableHeightPx = contentBottom
        val viewport = terminalOutputViewport?.parent as? View
        val chromeHeight = if (viewport != null && shell.height > 0) shell.height - viewport.height else 0
        val rowsHeight = ceil((terminalOutput?.paint?.fontSpacing ?: dp(16).toFloat()) * 5).toInt() + dp(24)
        terminalMinimumHeightPx = max(systemInsetTop + dp(240), chromeHeight + rowsHeight).coerceAtMost(contentBottom)
        val preferredHeight = if (terminalPreferredHeightDp == 0) contentBottom else dp(terminalPreferredHeightDp)
        val height = preferredHeight.coerceIn(terminalMinimumHeightPx, contentBottom)
        (shell.layoutParams as? FrameLayout.LayoutParams)?.let { params ->
            if (params.height != height || params.width != MATCH) {
                params.width = MATCH
                params.height = height
                params.gravity = Gravity.TOP
                shell.layoutParams = params
            }
        }
        (shell.getChildAt(0)?.layoutParams as? LinearLayout.LayoutParams)?.let { headerParams ->
            val target = systemInsetTop + dp(if (retroTheme) 48 else 44)
            if (headerParams.height != target) {
                headerParams.height = target
                shell.getChildAt(0).layoutParams = headerParams
            }
        }
        (shell.getChildAt(0) as? ViewGroup)?.setPadding(0, systemInsetTop, 0, 0)
    }

    private fun updateTerminalDimensions(forceSend: Boolean = false) {
        val scroll = terminalOutputViewport ?: return
        val output = terminalOutput ?: return
        if (output.isSelecting) return
        if (scroll.width <= 0 || scroll.height <= 0) return
        val usableWidth = (scroll.width - output.paddingLeft - output.paddingRight - dp(4)).coerceAtLeast(1)
        val usableHeight = (scroll.height - output.paddingTop - output.paddingBottom - dp(6)).coerceAtLeast(1)
        val cellWidth = output.paint.measureText("M").coerceAtLeast(1f)
        val lineHeight = output.paint.fontSpacing.coerceAtLeast(1f)
        val columns = (usableWidth / cellWidth).toInt().coerceIn(20, 300)
        val rows = (usableHeight / lineHeight).toInt().coerceIn(5, 120)
        val changed = columns != terminalColumns || rows != terminalRows
        if (!changed && !forceSend) return
        terminalResizeRunnable?.let(handler::removeCallbacks)
        terminalResizeRunnable = null
        val apply = Runnable {
            terminalResizeRunnable = null
            if (terminalOutputViewport !== scroll || terminalOutput !== output || output.isSelecting) return@Runnable
            val dimensionChanged = columns != terminalColumns || rows != terminalRows
            if (dimensionChanged) {
                terminalColumns = columns
                terminalRows = rows
                terminalScreen.resize(columns, rows)
                scheduleTerminalRender()
            }
            if (terminalReady && (dimensionChanged || forceSend)) sendTerminalResize()
        }
        if (forceSend || !terminalReady) apply.run()
        else {
            terminalResizeRunnable = apply
            handler.postDelayed(apply, 350L)
        }
    }

    private fun sendTerminalResize() {
        terminalSocket?.send(JSONObject().put("type", "resize")
            .put("columns", terminalColumns).put("rows", terminalRows).toString())
    }

    private fun closeTerminal() {
        val shell = terminalOverlay ?: return
        terminalConnectTimeout?.let(handler::removeCallbacks)
        terminalConnectTimeout = null
        terminalConnecting = false
        terminalHandoffGeneration++
        handler.removeCallbacks(terminalHandoffPoll)
        terminalScreenKey?.let { key ->
            terminalScreenCache[key] = terminalScreen to terminalPersistent
            while (terminalScreenCache.size > 8) terminalScreenCache.remove(terminalScreenCache.keys.first())
        }
        terminalScreenKey = null
        terminalThreadId = null
        terminalPositionListener?.let { listener ->
            if (::root.isInitialized) root.removeOnLayoutChangeListener(listener)
            if (::page.isInitialized) page.removeOnLayoutChangeListener(listener)
            shell.removeOnLayoutChangeListener(listener)
            composerDock.removeOnLayoutChangeListener(listener)
        }
        terminalPositionListener = null
        terminalResizeRunnable?.let(handler::removeCallbacks)
        terminalResizeRunnable = null
        terminalRenderRunnable?.let(handler::removeCallbacks)
        terminalRenderRunnable = null
        (getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager)
            ?.hideSoftInputFromWindow(terminalInputSink?.windowToken, 0)
        if (::root.isInitialized && shell.parent === root) root.removeView(shell)
        root.requestFocus()
        composerDock.visibility = View.VISIBLE
        terminalReady = false
        terminalPersistent = false
        terminalHandoffAvailable = false
        terminalShellName = null
        pendingTerminalDirectory = null
        pendingTerminalRun = null
        terminalRunCwd = null
        terminalSocket?.close(1000, "closed")
        terminalSocket = null
        terminalOverlay = null
        terminalAvailableHeightPx = 0
        terminalMinimumHeightPx = 0
        terminalInputSink = null
        terminalOutput = null
        terminalOutputViewport = null
        terminalStatusView = null
        terminalHandoffButton = null
        terminalHandoffHint = null
        terminalKeyboardButton = null
        terminalPasteButton = null
        terminalRestartButton = null
        terminalShortcutButtons.clear()
        terminalHandoffLoaded = false
        terminalHandoffSupported = false
        terminalHandoffEnabled = false
        terminalHandoffBusy = false
        terminalHandoffRequestPending = false
        terminalHandoffReason = ""
        terminalImeVisible = false
        terminalLockedImeInset = 0
        terminalLockedContentBottom = 0
        terminalImeHiddenUntil = 0L
        terminalInputFocusPending = false
    }

    private fun restartTerminal() {
        if (terminalOverlay == null || terminalConnecting) return
        val previous = terminalSocket
        terminalSocket = null
        terminalReady = false
        terminalHandoffAvailable = false
        previous?.cancel()
        terminalScreen.prepareForReconnect()
        connectTerminal()
    }

    private fun finishTerminalConnectionAttempt() {
        terminalConnecting = false
        terminalConnectTimeout?.let(handler::removeCallbacks)
        terminalConnectTimeout = null
        terminalRestartButton?.apply { text = tr("重启"); isEnabled = true; alpha = 1f }
        renderTerminalHandoffControl()
    }

    private fun connectTerminal() {
        if (terminalOverlay == null || terminalConnecting) return
        terminalConnecting = true
        terminalReady = false
        terminalHandoffAvailable = false
        terminalConnectionError = false
        terminalRestartButton?.apply { text = tr("连接中…"); isEnabled = false; alpha = .5f }
        renderTerminalHandoffControl()
        updateTerminalStatus("正在连接电脑终端…", MUTED)
        val url = endpoint.replaceFirst(Regex("^http"), "ws") + "/api/v1/codex/terminal"
        val request = Request.Builder().url(url).build()
        val thread = terminalThreadId
        val cwd = terminalRunCwd ?: activeThread?.optString("cwd")?.takeIf { it.isNotBlank() && it != "null" } ?: runtime.optString("workspace", "")
        val socket = socketClient.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) { handler.post {
                if (terminalSocket !== webSocket || terminalConnectionError) return@post
                updateTerminalStatus("连接成功，正在恢复终端会话…", MUTED, webSocket)
                val sent = webSocket.send(JSONObject().put("type", "terminal.connect").put("token", token)
                    .putOpt("threadId", thread).putOpt("cwd", cwd.takeIf { it.isNotBlank() })
                    .put("clientType", "android-app")
                    .put("compactPrompt", true)
                    .put("columns", terminalColumns).put("rows", terminalRows).toString())
                if (!sent) {
                    terminalConnectionError = true
                    finishTerminalConnectionAttempt()
                    updateTerminalStatus("终端连接信息发送失败", ERROR, webSocket)
                }
            } }

            override fun onMessage(webSocket: WebSocket, text: String) { handler.post {
                if (terminalSocket !== webSocket || terminalConnectionError) return@post
                try {
                    val event = JSONObject(text)
                    when (event.optString("type")) {
                        "ready" -> {
                            terminalReady = true
                            val shellName = event.optString("shell")
                            finishTerminalConnectionAttempt()
                            terminalShellName = shellName
                            terminalPersistent = event.optBoolean("persistent")
                            terminalHandoffAvailable = event.optBoolean("handoffAvailable", terminalPersistent)
                            renderTerminalHandoffControl()
                            refreshTerminalHandoffStatus()
                            updateTerminalDimensions(forceSend = true)
                            scheduleTerminalRender()
                            if (terminalInputFocusPending) focusTerminalInput()
                            pendingTerminalDirectory?.let { path ->
                                val command = terminalChangeDirectoryCommand(shellName, path)
                                if (sendTerminalInput(command)) pendingTerminalDirectory = null
                            }
                            pendingTerminalRun?.let { path ->
                                pendingTerminalRun = null
                                val command = terminalRunScriptCommand(shellName, path)
                                if (command == null) showToast("当前终端不支持此脚本类型或路径")
                                else if (!sendTerminalInput("$command\r")) showToast("脚本命令发送失败")
                            }
                            updateTerminalStatus("${event.optString("shell")} · ${event.optString("cwd")}", if (retroTheme) ANDROID1_ADDED_COLOR else if (lightTheme) Color.rgb(44, 126, 70) else Color.rgb(119, 174, 132), webSocket)
                        }
                        "error" -> {
                            terminalReady = false
                            terminalHandoffAvailable = false
                            terminalConnectionError = true
                            finishTerminalConnectionAttempt()
                            val message = event.optString("message", "终端连接失败")
                            updateTerminalStatus(message, ERROR, webSocket)
                            appendTerminal("$message\n", webSocket)
                        }
                        "exit" -> {
                            terminalReady = false
                            terminalHandoffAvailable = false
                            terminalConnectionError = true
                            finishTerminalConnectionAttempt()
                            updateTerminalStatus("终端会话已结束", WARNING, webSocket)
                            appendTerminal("\n[终端已退出]\n", webSocket)
                            handler.post { if (terminalSocket === webSocket) refreshTerminalHandoffStatus() }
                        }
                    }
                } catch (_: JSONException) { }
            } }

            override fun onMessage(webSocket: WebSocket, bytes: ByteString) { appendTerminal(bytes.utf8(), webSocket) }
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { handler.post {
                if (terminalSocket !== webSocket) return@post
                terminalReady = false
                terminalHandoffAvailable = false
                finishTerminalConnectionAttempt()
                if (!terminalConnectionError) {
                    terminalConnectionError = true
                    val message = "终端连接失败：${t.message ?: "未知错误"}"
                    updateTerminalStatus(message, ERROR, webSocket)
                    appendTerminal("\n$message\n", webSocket)
                }
            } }

            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { webSocket.close(code, reason) }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) { handler.post {
                if (terminalSocket !== webSocket) return@post
                terminalReady = false
                terminalHandoffAvailable = false
                finishTerminalConnectionAttempt()
                if (terminalOverlay != null && !terminalConnectionError) {
                    updateTerminalStatus("连接已关闭（$code）", WARNING, webSocket)
                    appendTerminal("\n终端连接已关闭：${reason.ifBlank { "无原因说明" }}\n", webSocket)
                }
            } }
        })
        terminalSocket = socket
        terminalConnectTimeout = Runnable {
            if (terminalSocket !== socket || !terminalConnecting) return@Runnable
            terminalReady = false
            terminalHandoffAvailable = false
            terminalConnectionError = true
            finishTerminalConnectionAttempt()
            updateTerminalStatus("终端连接超时，请点重启重试。", ERROR, socket)
            socket.cancel()
        }.also { handler.postDelayed(it, 20_000L) }
    }

    private fun appendTerminal(value: String, source: WebSocket) = handler.post {
        if (terminalSocket !== source || terminalOutput == null) return@post
        terminalScreen.append(value)
        scheduleTerminalRender()
    }

    private fun scheduleTerminalRender() {
        if (terminalRenderRunnable != null) return
        val pending = Runnable {
            terminalRenderRunnable = null
            val output = terminalOutput ?: return@Runnable
            if (output.isSelecting) return@Runnable
            val followBottom = output.isAtBottom()
            val oldScrollX = output.scrollX
            val dropped = terminalScreen.discardedHistoryLines - terminalRenderedHistoryDrop
            val oldScrollY = (output.scrollY - dropped * output.paint.fontSpacing).toInt().coerceAtLeast(0)
            val interactionRevision = terminalScrollInteractionRevision
            val rendered = terminalScreen.render(hideStatusLine = terminalPersistent, waitingText = tr("等待终端输出…"))
            output.renderSnapshot(rendered, if (terminalReady) terminalScreen.cursorPosition(hideStatusLine = terminalPersistent) else null)
            terminalRenderedHistoryDrop = terminalScreen.discardedHistoryLines
            output.post {
                if (terminalOutput !== output || output.isSelecting || terminalScrollGestureActive ||
                    interactionRevision != terminalScrollInteractionRevision) return@post
                if (followBottom) output.scrollToBottom() else output.scrollToPosition(oldScrollX, oldScrollY)
            }
        }
        terminalRenderRunnable = pending
        handler.postDelayed(pending, 16L)
    }

    private fun updateTerminalStatus(value: String, color: Int, source: WebSocket? = null) = handler.post {
        if (source != null && terminalSocket !== source) return@post
        terminalStatusView?.apply {
            text = tr(value)
            setTextColor(color)
        }
    }

    private fun sendTerminalInput(value: String): Boolean {
        if (!terminalReady) return false
        val sent = terminalSocket?.send(JSONObject().put("type", "input").put("data", value).toString()) == true
        if (!sent) terminalReady = false
        return sent
    }

    private fun fileDisplayIconResource(path: String): Int = fileIconResource(path)

    private fun fileIconResource(path: String): Int {
        val name = path.substringAfterLast('/').substringAfterLast('\\').lowercase(Locale.ROOT)
        val extension = name.substringAfterLast('.', "")
        return when {
            name == "agents.md" -> R.drawable.file_icon_agents
            name == "package.json" || name == "package-lock.json" || name == ".npmrc" -> R.drawable.file_icon_npm
            name == "pnpm-lock.yaml" -> R.drawable.file_icon_pnpm
            name in setOf(".gitignore", ".gitattributes", ".gitconfig") -> R.drawable.file_icon_git
            name == "dockerfile" || name.startsWith("dockerfile.") -> R.drawable.file_icon_docker
            name == "gradlew" || name == "gradlew.bat" || name.endsWith(".gradle") || name.endsWith(".gradle.kts") -> R.drawable.file_icon_gradle
            name == "readme" || name.startsWith("readme.") || name.startsWith("changelog") || name.startsWith("license") -> R.drawable.file_icon_markdown
            name.startsWith(".env") -> R.drawable.file_icon_config
            extension in setOf("js", "jsx", "mjs", "cjs") -> R.drawable.file_icon_js
            extension in setOf("ts", "tsx", "mts", "cts") -> R.drawable.file_icon_ts
            extension in setOf("json", "json5", "jsonc", "jsonl", "ndjson", "geojson", "ipynb") -> R.drawable.file_icon_json
            extension in setOf("py", "pyi", "pyw", "pyx", "pxd", "pxi") -> R.drawable.file_icon_python
            extension in setOf("sh", "bash", "zsh", "fish", "csh", "ps1", "psm1", "psd1", "bat", "cmd") -> R.drawable.file_icon_shell
            extension in setOf("kt", "kts") -> R.drawable.file_icon_kotlin
            extension in setOf("java", "class", "jar") -> R.drawable.file_icon_java
            extension in setOf("md", "mdx", "markdown", "qmd") -> R.drawable.file_icon_markdown
            extension in setOf("css", "scss", "sass", "less") -> R.drawable.file_icon_css
            extension in setOf("html", "htm", "ejs", "erb", "hbs", "handlebars", "vue", "svelte") -> R.drawable.file_icon_html
            extension in setOf("png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "ico", "svg") -> R.drawable.file_icon_image
            extension in setOf("zip", "rar", "7z", "tar", "gz", "bz2", "xz", "tgz") -> R.drawable.file_icon_archive
            extension in setOf("db", "sqlite", "sqlite3", "sql") -> R.drawable.file_icon_database
            extension in setOf("yaml", "yml") -> R.drawable.file_icon_yaml
            extension in setOf("toml") -> R.drawable.file_icon_toml
            extension in setOf("ini", "conf", "config", "properties", "lock", "pro") -> R.drawable.file_icon_config
            extension in setOf("csv", "tsv") -> R.drawable.file_icon_csv
            extension in setOf("xml", "xsd", "xsl", "plist") -> R.drawable.file_icon_xml
            extension == "c" || extension in setOf("h") -> R.drawable.file_icon_c
            extension in setOf("cc", "cpp", "cxx", "hh", "hpp", "hxx") -> R.drawable.file_icon_cpp
            extension == "go" -> R.drawable.file_icon_go
            extension == "rs" -> R.drawable.file_icon_rust
            extension == "pdf" -> R.drawable.file_icon_pdf
            extension in setOf("txt", "text", "log") -> R.drawable.file_icon_text
            else -> R.drawable.file_icon_default
        }
    }

    private fun fileGlyph(name: String): String = when (fileIconResource(name)) {
        R.drawable.file_icon_js -> "JavaScript 文件"
        R.drawable.file_icon_ts -> "TypeScript 文件"
        R.drawable.file_icon_json -> "JSON 数据文件"
        R.drawable.file_icon_python -> "Python 文件"
        R.drawable.file_icon_shell -> "终端脚本"
        R.drawable.file_icon_kotlin -> "Kotlin 文件"
        R.drawable.file_icon_java -> "Java 文件"
        R.drawable.file_icon_markdown -> "Markdown 文档"
        R.drawable.file_icon_css -> "样式文件"
        R.drawable.file_icon_html, R.drawable.file_icon_xml -> "标记文件"
        R.drawable.file_icon_image -> "图片文件"
        R.drawable.file_icon_archive -> "压缩文件"
        R.drawable.file_icon_database -> "数据库文件"
        R.drawable.file_icon_yaml, R.drawable.file_icon_toml, R.drawable.file_icon_config -> "配置文件"
        else -> "文件"
    }

    private fun formatFileSize(size: Long): String = when {
        size < 1024 -> "$size B"
        size < 1024 * 1024 -> "${size / 1024} KB"
        else -> String.format(Locale.ROOT, "%.1f MB", size / (1024f * 1024f))
    }

    private fun chooseAttachment() {
        if (attachRequestActive) { showStatus("已有附件正在处理，可先取消添加"); return }
        attachmentPickerTarget = AttachmentTarget(draftStorageKey(), endpoint, token, queueEditOwnerId)
        restoreImeAfterAttachment = imeInsetVisible && ::composerInput.isInitialized && composerInput.hasFocus()
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*"
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        try { startActivityForResult(intent, REQUEST_ATTACH) } catch (_: Exception) {
            attachmentPickerTarget = null
            restoreImeAfterAttachment = false
            showToast("没有可用的文件选择器")
        }
    }

    @Deprecated("Use Activity Result APIs when the Android module adopts AndroidX")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == REQUEST_PAIRING_QR) {
            val name = pendingQrConnectionName
            pendingQrConnectionName = ""
            val value = data?.getStringExtra(Intents.Scan.RESULT)
            if (resultCode == RESULT_OK && !value.isNullOrBlank()) confirmQrPairing(value, name)
            else if (data?.getBooleanExtra(Intents.Scan.MISSING_CAMERA_PERMISSION, false) == true) {
                showToast("未获得相机权限，可粘贴配对链接连接。")
            }
            return
        }
        if (requestCode == REQUEST_PAIRING_QR_IMAGE) {
            val name = pendingQrConnectionName
            pendingQrConnectionName = ""
            if (resultCode != RESULT_OK) return
            val uri = data?.data ?: data?.clipData?.getItemAt(0)?.uri
            if (uri == null) {
                showToast("二维码图片无法读取，请重试。")
                return
            }
            showToast("正在读取二维码…")
            io.execute {
                val result = runCatching { decodePairingQrImage(uri) }
                handler.post {
                    if (isFinishing || isDestroyed) return@post
                    result.onSuccess { confirmQrPairing(it, name) }
                        .onFailure { error ->
                            val message = if (error is IllegalArgumentException) error.message else "二维码图片无法读取，请重试。"
                            showToast(message ?: "二维码图片无法读取，请重试。")
                        }
                }
            }
            return
        }
        if (requestCode == REQUEST_BROWSER_FILE) {
            val callback = browserFileCallback
            val page = browserFilePage
            browserFileCallback = null
            browserFilePage = null
            browserFilePickerActive = false
            // Some pickers return ClipData even for one file; WebView's parser can drop it.
            val uris = if (resultCode == RESULT_OK && page?.disposed == false) buildList {
                data?.clipData?.let { clip ->
                    for (index in 0 until clip.itemCount) clip.getItemAt(index).uri?.let(::add)
                }
                data?.data?.let(::add)
            }.distinct().takeIf { it.isNotEmpty() }?.toTypedArray() else null
            callback?.onReceiveValue(uris)
            return
        }
        if (requestCode == REQUEST_THREAD_EXPORT) {
            val transcript = pendingThreadExport
            pendingThreadExport = null
            val uri = data?.data
            if (resultCode == RESULT_OK && uri != null && transcript != null) {
                io.execute {
                    try {
                        contentResolver.openOutputStream(uri, "w")?.use { output ->
                            output.write(transcript.toByteArray(StandardCharsets.UTF_8))
                        } ?: throw IOException("无法写入选定的位置")
                        handler.post { if (!isFinishing && !isDestroyed) showToast("已导出完整对话 Markdown") }
                    } catch (error: Exception) {
                        handler.post { if (!isFinishing && !isDestroyed) showStatus(error.message ?: "导出对话失败") }
                    }
                }
            }
            return
        }
        if (requestCode == REQUEST_THEME_BACKGROUND) {
            themeBackgroundPickerActive = false
            val uri = data?.data
            if (resultCode == RESULT_OK && uri != null) {
                runCatching {
                    contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                prefs.edit().putString(KEY_CUSTOM_BACKGROUND_IMAGE, uri.toString()).apply()
                rerenderAppKeepSettings()
            }
            return
        }
        if (requestCode == REQUEST_WORKSPACE_UPLOAD) {
            val target = pendingWorkspaceUpload
            pendingWorkspaceUpload = null
            updateWorkspaceUploadUi()
            if (resultCode != RESULT_OK || data == null || target == null) return
            if (target.connectionGeneration != connectionGeneration) {
                showToast("连接已切换，请重新选择上传文件")
                return
            }
            val uris = mutableListOf<Uri>()
            data.clipData?.let { clip -> for (index in 0 until clip.itemCount) uris += clip.getItemAt(index).uri }
            if (uris.isEmpty()) data.data?.let(uris::add)
            uploadWorkspaceFiles(uris.distinct(), target)
            return
        }
        if (requestCode != REQUEST_ATTACH) return
        val pickerTarget = attachmentPickerTarget ?: AttachmentTarget(draftStorageKey(), endpoint, token, queueEditOwnerId)
        val pickerScope = pickerTarget.scope
        attachmentPickerTarget = null
        val restoreKeyboard = restoreImeAfterAttachment
        restoreImeAfterAttachment = false
        if (restoreKeyboard && ::composerInput.isInitialized) composerInput.postDelayed({
            if (!isFinishing && !isDestroyed && settingsOverlay == null && !sidebarVisible && draftStorageKey() == pickerScope) {
                composerInput.requestFocus()
                (getSystemService(INPUT_METHOD_SERVICE) as? InputMethodManager)
                    ?.showSoftInput(composerInput, InputMethodManager.SHOW_IMPLICIT)
            }
        }, 120)
        if (resultCode != RESULT_OK || data == null) return
        val uris = mutableListOf<Uri>()
        data.clipData?.let { clip -> for (i in 0 until clip.itemCount) uris += clip.getItemAt(i).uri }
        if (uris.isEmpty()) data.data?.let(uris::add)
        processAttachments(uris, pickerTarget)
    }

    private fun attachmentPendingForCurrentDraft(): Boolean = attachmentImport?.target?.let {
        it.scope == draftStorageKey() && it.editOwner == queueEditOwnerId
    } == true

    private fun cancelAttachmentImport() {
        val job = attachmentImport ?: return
        attachmentImport = null
        job.cancellation.cancel()
        renderAttachmentStrip()
    }

    private fun processAttachments(uris: List<Uri>, target: AttachmentTarget) {
        if (uris.isEmpty() || attachRequestActive) return
        val job = AttachmentImport(target, uris.size)
        attachmentImport = job
        renderAttachmentStrip()
        attachmentIo.execute {
            var failures = 0
            var firstError = ""
            var optimized = false
            uris.forEachIndexed { index, uri ->
                if (job.cancellation.isCanceled) return@execute
                var lastProgress = 0L
                var lastStage = ""
                val progress = { stage: String, bytes: Long ->
                    val now = SystemClock.elapsedRealtime()
                    if (stage != lastStage || now - lastProgress >= 250) {
                        lastProgress = now
                        lastStage = stage
                        handler.post {
                            if (attachmentImport === job && !isDestroyed) {
                                job.status = "${tr(stage)} ${index + 1}/${job.count}" +
                                    if (bytes > 0) " · ${formatFileSize(bytes)}" else ""
                                if (attachmentPendingForCurrentDraft()) attachmentProgressText?.text = job.status
                            }
                        }
                    }
                }
                try {
                    progress("正在读取附件…", 0)
                    val file = readAttachment(uri, target, job.cancellation, progress)
                    job.cancellation.check()
                    optimized = optimized || file.optBoolean("optimized")
                    handler.post {
                        if (attachmentImport !== job || isDestroyed) return@post
                        val current = target.scope == draftStorageKey() && target.editOwner == queueEditOwnerId
                        if (target.editOwner != null && !current) return@post
                        // Merge into the live draft, including edits/removals made while the file was read.
                        val stored = if (current) selectedFiles.toMutableList()
                            else draftFilesByScope[target.scope]?.toMutableList() ?: mutableListOf()
                        stored.add(file)
                        if (target.editOwner == null) draftFilesByScope[target.scope] = stored
                        if (current) {
                            selectedFiles = stored.toMutableList()
                            renderAttachmentStrip()
                        }
                    }
                } catch (_: OutOfMemoryError) {
                    messageImageCache.evictAll()
                    failures++
                    if (firstError.isBlank()) firstError = "处理图片时内存不足，请重试"
                } catch (error: Exception) {
                    if (job.cancellation.isCanceled) return@execute
                    failures++
                    if (firstError.isBlank()) firstError = ApiErrorMessages.display(error.message ?: "读取附件失败")
                }
            }
            handler.post {
                if (attachmentImport !== job || isDestroyed) return@post
                val current = attachmentPendingForCurrentDraft()
                attachmentImport = null
                renderAttachmentStrip()
                if (current) {
                    if (failures > 0) showStatus("${tr("附件添加失败")} ($failures) · $firstError")
                    else if (optimized) showToast("图片已优化并添加")
                }
            }
        }
    }

    private fun readAttachment(uri: Uri, target: AttachmentTarget, cancel: AttachmentReadCancellation,
                               progress: (String, Long) -> Unit): JSONObject {
        cancel.check()
        val resolver = contentResolver
        val name = resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null, cancel.provider)?.use { cursor ->
            if (cursor.moveToFirst()) cursor.getString(0) else null
        } ?: "attachment"
        val mime = resolver.getType(uri).orEmpty().lowercase(Locale.ROOT)
        if (mime.startsWith("image/") || name.substringAfterLast('.', "").lowercase(Locale.ROOT) in
            setOf("png", "jpg", "jpeg", "webp", "gif", "heic", "heif", "avif", "bmp", "tif", "tiff")) {
            val image = AttachmentImagePreparer.prepare(resolver, uri, cacheDir, cancel, progress)
            cancel.check()
            val uploadName = if (!image.optimized) name else name.substringBeforeLast('.', name) +
                if (image.mediaType == "image/jpeg") ".jpg" else ".webp"
            return JSONObject().put("kind", "image").put("name", uploadName).put("mediaType", image.mediaType)
                .put("data", android.util.Base64.encodeToString(image.bytes, android.util.Base64.NO_WRAP))
                .put("thumbnail", android.util.Base64.encodeToString(image.thumbnail, android.util.Base64.NO_WRAP))
                .put("optimized", image.optimized)
        }
        val bytes = cancel.reading(cancel.open(resolver, uri)) { input ->
            val output = ByteArrayOutputStream()
            val buffer = ByteArray(64 * 1024)
            while (true) {
                cancel.check()
                val count = input.read(buffer)
                if (count < 0) break
                output.write(buffer, 0, count)
                progress("正在读取附件…", output.size().toLong())
            }
            output.toByteArray()
        }
        cancel.check()
        if (mime == "application/pdf" || name.endsWith(".pdf", true) || name.endsWith(".xlsx", true) || name.endsWith(".xls", true)) {
            val contentType = if (mime.startsWith("application/") && mime != "application/octet-stream") mime else if (name.endsWith(".pdf", true)) "application/pdf" else "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            val path = "/api/v1/codex/pdf-attachments?name=${java.net.URLEncoder.encode(name, "UTF-8")}"
            progress("正在上传附件…", 0)
            val uploaded = RemoteApi(target.endpoint, target.token, cancel.api).upload(path, contentType, bytes)
            return JSONObject().put("kind", "document").put("name", name).put("content", "").put("sourceFileId", uploaded.getString("attachment_id"))
        }
        val text = String(bytes, StandardCharsets.UTF_8)
        if (text.indexOf('\u0000') >= 0) throw IllegalArgumentException("暂不支持该文件格式：$name")
        return JSONObject().put("kind", "document").put("name", name).put("content", text)
    }

    private fun scheduleSocketReconnect() {
        val generation = connectionGeneration
        val delay = if (foreground) 1_200L else 5_000L
        if (!foreground && !prefs.getBoolean(KEY_SYSTEM_NOTIFICATIONS_ENABLED, false)) return
        handler.postDelayed({
            if (generation == connectionGeneration && token.isNotBlank() &&
                (foreground || prefs.getBoolean(KEY_SYSTEM_NOTIFICATIONS_ENABLED, false))) connectSocket()
        }, delay)
    }

    private fun connectSocket() {
        if (token.isBlank() || socket != null) return
        codexApprovalSocketReady = false
        val generation = connectionGeneration
        val socketToken = token
        val url = endpoint.replaceFirst(Regex("^http"), "ws") + "/api/v1/codex/ws"
        val request = Request.Builder().url(url).build()
        socket = socketClient.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                if (socket !== webSocket || generation != connectionGeneration) { webSocket.close(1000, "connection changed"); return }
                socketConnected = true
                outstandingSocketPing = null
                lastSocketActivityAt = System.currentTimeMillis()
                webSocket.send(JSONObject().put("type", "codex.client.hello").put("protocol_version", 1)
                    .put("token", socketToken).put("thread_id", activeThreadId).toString())
                handler.post {
                    if (socket !== webSocket || generation != connectionGeneration) return@post
                    val hadApprovals = codexApprovals.pending().isNotEmpty()
                    codexApprovals.clear(preserveDrafts = true)
                    if (hadApprovals) renderMessages(false)
                    handler.removeCallbacks(socketHeartbeatRunnable)
                    handler.postDelayed(socketHeartbeatRunnable, 20_000)
                    renderHeader()
                }
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                if (socket !== webSocket || generation != connectionGeneration) return
                lastSocketActivityAt = System.currentTimeMillis()
                try {
                    val event = JSONObject(text)
                    handler.post {
                        if (socket === webSocket && generation == connectionGeneration) handleSocketEvent(event)
                    }
                } catch (_: JSONException) { }
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                if (socket === webSocket) {
                    socketConnected = false
                    socket = null
                    outstandingSocketPing = null
                    handler.removeCallbacks(socketHeartbeatRunnable)
                    handler.post {
                        if (generation == connectionGeneration && socket == null) {
                            tokenUsagePanel?.disconnected()
                            if (codexApprovals.failSubmitting()) renderMessages(false)
                        }
                        renderHeader()
                        scheduleSocketReconnect()
                    }
                }
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                if (socket === webSocket) {
                    socketConnected = false
                    socket = null
                    outstandingSocketPing = null
                    handler.removeCallbacks(socketHeartbeatRunnable)
                    handler.post {
                        if (generation == connectionGeneration && socket == null) {
                            tokenUsagePanel?.disconnected()
                            if (codexApprovals.failSubmitting()) renderMessages(false)
                        }
                        renderHeader(); scheduleSocketReconnect()
                    }
                }
            }
        })
    }

    private fun handleSocketEvent(event: JSONObject) {
        when (event.optString("type")) {
            "antigravity.config.changed", "antigravity.status.changed" -> refreshAntigravityStatus()
            "deepseek.config.changed" -> refreshDeepseekStatus()
            "deepseek/question/request", "agent/question/request" -> {
                if (event.optString("type") == "agent/question/request") sharedQuestionsSupported = true
                HarnessQuestionRequest.fromJson(event.optJSONObject("params") ?: JSONObject())?.let { request ->
                    harnessQuestionsSupported = true
                    if (harnessQuestions.receive(request) && request.key.threadId == activeThreadId) refreshClaudePermissionViews()
                }
            }
            "deepseek/question/resolved", "agent/question/resolved" -> {
                val params = event.optJSONObject("params") ?: return
                if (harnessQuestions.resolve(HarnessQuestionKey(params.optString("threadId"), params.optString("questionId")))) refreshClaudePermissionViews()
            }
            "pong" -> handler.post {
                lastSocketActivityAt = System.currentTimeMillis()
                if (event.optString("id") == outstandingSocketPing) outstandingSocketPing = null
            }
            "connection" -> {
                codexApprovals.forgetResolved()
                codexApprovalSocketReady = event.optBoolean("connected")
                if (!codexApprovalSocketReady) {
                    val hadApprovals = codexApprovals.pending().isNotEmpty()
                    codexApprovals.clear(preserveDrafts = true)
                    if (hadApprovals) renderMessages(false)
                }
                runtime = JSONObject(event.toString())
                refreshClaudePermissions()
                refreshHarnessQuestions()
                refreshDeepseekStatus()
                refreshAntigravityStatus()
                handler.post { renderHeader() }
            }
            "claude/permission/request" -> {
                ClaudePermissionRequest.fromJson(event.optJSONObject("params") ?: JSONObject())?.let { request ->
                    claudePermissionRecoverySupported = true
                    if (claudePermissions.receive(request) && request.key.threadId == activeThreadId) refreshClaudePermissionViews()
                }
            }
            "claude/permission/resolved" -> {
                val params = event.optJSONObject("params") ?: return
                val threadId = (params.opt("threadId") as? String)?.takeIf { it.isNotBlank() } ?: return
                val permissionId = (params.opt("permissionId") as? String)?.takeIf { it.isNotBlank() } ?: return
                if (claudePermissions.resolve(ClaudePermissionKey(threadId, permissionId)) && threadId == activeThreadId) {
                    refreshClaudePermissionViews()
                }
            }
            "error" -> {
                if (codexApprovals.failSubmitting()) renderMessages(false)
                showStatus(event.optString("message", "Codex 请求失败"))
            }
            "server_request" -> {
                if (codexApprovals.receive(event)) renderMessages(false)
            }
            "server_request.resolved" -> {
                if (codexApprovals.resolve(event.opt("request_id"))) renderMessages(false)
            }
            "threads.changed", "claude.threads.changed", "deepseek.threads.changed", "antigravity.threads.changed" -> scheduleThreadListRefresh()
            "thread.history.changed" -> {
                val threadId = event.optString("threadId")
                if (threadId == activeThreadId && event.optString("revision") != activeThread?.optString("historyRevision")) {
                    clearKnownEmptyThread(threadId)
                    scheduleActiveThreadRefresh()
                }
            }
            "remote.queue.changed" -> {
                if (event.optString("threadId") == activeThreadId) {
                    if (foreground) handler.post { refreshQueue(false) }
                    else backgroundQueueDirty = true
                }
                if (foreground) refreshScheduledThreadIds() else backgroundListDirty = true
            }
            "notification" -> handleNotificationEvent(event)
        }
    }

    private fun handleNotificationEvent(event: JSONObject) {
        val method = event.optString("method")
        val params = event.optJSONObject("params") ?: JSONObject()
        val threadId = eventThreadId(params) ?: activeThreadId.takeIf { targetsActiveThread(params) }
        val turnId = eventTurnId(params)
        val turnFinished = threadId != null && turnId != null && finishedTurnStates.containsKey("$threadId:$turnId")
        // Final edit snapshots may arrive after completion; old live patches cannot revive them.
        if ((!turnFinished || method == "item/completed" || method == "turn/workspaceChanges") &&
            threadFileChanges.observe(method, threadId, turnId, params) && threadId == activeThreadId) {
            if (foreground) {
                updateComposerFileChanges()
                if (turnId != currentRunningTurnId()) renderMessages(false, turnId)
            } else backgroundThreadDirty = true
        }
        if (threadId != null && turnId != null && finishedTurnStates.containsKey("$threadId:$turnId") &&
            method != "turn/completed" && method != "turn/workspaceChanges") {
            if (threadId == activeThreadId) scheduleActiveThreadRefresh()
            return
        }
        val speedTurnId = turnId ?: liveActivityTurnId.takeIf { method != "turn/started" && threadId == activeThreadId }
        tokenUsagePanel?.observe(method, params, threadId, speedTurnId)
        when (method) {
            "deepseek/turn/telemetry" -> {
                if (currentMode == ChatEngines.DEEPSEEK && targetsActiveThread(params)) scheduleActiveThreadRefresh()
            }
            "turn/started" -> {
                val eventThread = eventThreadId(params)
                if (eventThread != null && turnId != null) {
                    pendingLiveTurnIds[eventThread] = turnId
                    observeTurnTimer(eventThread, turnId, params.optJSONObject("turn") ?: JSONObject())
                }
                if (eventThread == activeThreadId && turnId != null && turnId != liveReplyTurnId) clearLiveReply()
                if (eventThread != null) run {
                    pausedThreadKeys.remove(threadTitleKey(eventThread))
                    clearKnownEmptyThread(eventThread)
                }
                if (eventThread == activeThreadId) {
                    turnLifecycleGeneration++
                    running = true
                    clearLiveActivity()
                    liveActivityTurnId = params.optString("turnId").ifBlank { params.optJSONObject("turn")?.optString("id").orEmpty() }
                        .takeIf(String::isNotBlank)
                    if (foreground) run {
                        renderHeader()
                        renderMessages(false)
                        scheduleActiveThreadRefresh()
                    }
                    else backgroundThreadDirty = true
                }
            }
            "turn/completed" -> {
                val eventThread = eventThreadId(params)
                if (eventThread != null && turnId != null) {
                    rememberFinishedTurn(eventThread, turnId, params.optJSONObject("turn") ?: JSONObject().put("status", "completed"))
                }
                if (eventThread == activeThreadId) {
                    turnLifecycleGeneration++
                    // A completion from the previous turn cannot stop a newer reply.
                    if (turnId != null && liveActivityTurnId != null && turnId != liveActivityTurnId) {
                        scheduleActiveThreadRefresh()
                        return
                    }
                    running = false
                    clearLiveActivity()
                    if (foreground) run {
                        turnId?.let(::completeLiveReplyTurn)
                        clearKnownEmptyThread(eventThread.orEmpty())
                        renderHeader()
                        renderMessages(false)
                        updateComposerFileChanges()
                        refreshActiveThread(false)
                        refreshQueue(false)
                    }
                    else { backgroundThreadDirty = true; backgroundQueueDirty = true }
                } else if (eventThread != null) {
                    pendingCompletionNoticeThreadId = eventThread
                }
                if (!foreground && eventThread != null) showSystemNotification(eventThread)
                if (foreground) run { refreshThreads(false) }
                else backgroundListDirty = true
            }
            "item/agentMessage/delta" -> {
                val eventThread = eventThreadId(params)
                if (targetsActiveThread(params)) {
                    if (foreground) run {
                        if (!targetsActiveThread(params)) return@run
                        val turnId = eventTurnId(params).orEmpty().ifBlank {
                            activeThread?.optJSONArray("turns")?.let { turns -> turns.optJSONObject(turns.length() - 1)?.optString("id") }.orEmpty()
                        }
                        if (turnId.isNotBlank()) {
                            val itemId = params.optString("itemId").ifBlank { "agent-message-live" }
                            liveActivityItem = JSONObject().put("id", itemId).put("type", "agentMessage").put("status", "inProgress")
                            liveActivityItemCompleted = false
                            liveActivityTurnId = turnId
                            liveActivityLabel = "正在回复"
                            updateActiveActivityText()
                        }
                        receiveLiveReplyDelta(params)
                        scheduleActiveThreadRefresh()
                    }
                    else backgroundThreadDirty = true
                }
            }
            "turn/plan/updated", "reasoning/summaryTextDelta", "item/reasoning/textDelta" -> {
                if (targetsActiveThread(params)) {
                    if (foreground) run {
                        if (!targetsActiveThread(params)) return@run
                        val turnId = eventTurnId(params).orEmpty().ifBlank {
                            liveActivityTurnId.orEmpty().ifBlank {
                                activeThread?.optJSONArray("turns")?.let { turns -> turns.optJSONObject(turns.length() - 1)?.optString("id") }.orEmpty()
                            }
                        }
                        if (turnId.isNotBlank()) {
                            if (!liveActivityTurnId.isNullOrBlank() && liveActivityTurnId != turnId) {
                                liveActivityItem = null
                                liveActivityItemCompleted = false
                            }
                            liveActivityTurnId = turnId
                            liveActivityLabel = if (method == "turn/plan/updated") "正在整理执行计划" else "正在思考"
                            updateActiveActivityText()
                        }
                    }
                    else backgroundThreadDirty = true
                }
            }
            "item/started", "item/completed", "item/fileChange/patchUpdated", "turn/workspaceChanges" -> {
                val eventThread = eventThreadId(params)
                if (targetsActiveThread(params)) {
                    if (foreground) run {
                        if (!targetsActiveThread(params)) return@run
                        val targetThreadId = eventThread ?: activeThreadId ?: return@run
                        if (method == "item/started" || method == "item/completed") {
                            val item = params.optJSONObject("item")
                            val type = normalizedType(item?.optString("type").orEmpty())
                            if (item != null && type == "usermessage") {
                                if (rememberRemoteUserMessage(targetThreadId, eventTurnId(params), item)) renderMessages(false)
                            } else if (item != null && type != "usermessage") {
                                val turnId = eventTurnId(params).orEmpty().ifBlank {
                                    activeThread?.optJSONArray("turns")?.let { turns -> turns.optJSONObject(turns.length() - 1)?.optString("id") }.orEmpty()
                                }
                                if (turnId.isNotBlank()) {
                                    if (method == "item/started") {
                                        liveActivityItem = item
                                        liveActivityItemCompleted = false
                                        liveActivityTurnId = turnId
                                        liveActivityLabel = activityLabelForItem(item)
                                        updateActiveActivityText()
                                    } else if (liveActivityTurnId == turnId && liveActivityItem?.optString("id") == item.optString("id")) {
                                        liveActivityItem = item
                                        liveActivityItemCompleted = true
                                        if (type != "agentmessage") liveActivityLabel = "正在思考"
                                        updateActiveActivityText()
                                    }
                                    if (method == "item/completed" && type == "agentmessage") completeLiveReplyItem(turnId, item)
                                }
                            }
                        } else if (method == "item/fileChange/patchUpdated") {
                            val turnId = eventTurnId(params).orEmpty().ifBlank {
                                activeThread?.optJSONArray("turns")?.let { turns -> turns.optJSONObject(turns.length() - 1)?.optString("id") }.orEmpty()
                            }
                            if (turnId.isNotBlank()) {
                                val itemId = params.optString("itemId").ifBlank { "file-change-live" }
                                liveActivityItem = JSONObject()
                                    .put("id", itemId)
                                    .put("type", "fileChange")
                                    .put("status", "inProgress")
                                    .put("changes", params.optJSONArray("changes") ?: JSONArray())
                                liveActivityItemCompleted = false
                                liveActivityTurnId = turnId
                                liveActivityLabel = "正在修改文件"
                                updateActiveActivityText()
                            }
                        }
                        scheduleActiveThreadRefresh()
                    }
                    else backgroundThreadDirty = true
                }
            }
            "thread/name/updated" -> {
                run {
                    eventThreadId(params)?.let { threadId ->
                        val name = params.optString("threadName")
                        if (name.isNotBlank()) displayedThreadTitles[threadTitleKey(threadId)] = name
                        else displayedThreadTitles.remove(threadTitleKey(threadId))
                    }
                    if (foreground) refreshThreads(false) else backgroundListDirty = true
                }
            }
            "thread/deleted" -> {
                run {
                    eventThreadId(params)?.let { displayedThreadTitles.remove(threadTitleKey(it)) }
                    if (foreground) refreshThreads(false) else backgroundListDirty = true
                }
            }
            "remote.pins.changed" -> {
                if (foreground) run { refreshThreads(false) }
                else backgroundListDirty = true
            }
        }
    }

    private fun eventThreadId(params: JSONObject): String? {
        params.optString("threadId").takeIf { it.isNotBlank() && it != "null" }?.let { return it }
        return params.optJSONObject("turn")?.optString("threadId")?.takeIf { it.isNotBlank() && it != "null" }
    }

    private fun eventTurnId(params: JSONObject): String? {
        params.optString("turnId").takeIf { it.isNotBlank() && it != "null" }?.let { return it }
        return params.optJSONObject("turn")?.optString("id")?.takeIf { it.isNotBlank() && it != "null" }
    }

    private fun targetsActiveThread(params: JSONObject): Boolean {
        val eventThread = eventThreadId(params)
        if (eventThread != null) return eventThread == activeThreadId
        val eventTurn = eventTurnId(params)
        return eventTurn != null && eventTurn == liveActivityTurnId
    }

    private fun startClaudePermissionRecovery() {
        handler.removeCallbacks(claudePermissionRecoveryRunnable)
        if (foreground && token.isNotBlank()) handler.post(claudePermissionRecoveryRunnable)
    }

    private fun refreshClaudePermissionViews() {
        claudePermissionUiDirty = !foreground
        if (foreground) renderMessages(false)
    }

    private fun refreshClaudePermissions() {
        if (!foreground || token.isBlank() || claudePermissionRefreshInFlight || !claudePermissionRecoverySupported) return
        val connection = connectionGeneration
        val generation = ++claudePermissionRefreshGeneration
        val revision = claudePermissions.revision
        val api = RemoteApi(endpoint, token)
        claudePermissionRefreshInFlight = true
        io.execute {
            val result = runCatching {
                val items = api.get("/api/v1/codex/permissions").getJSONArray("requests")
                (0 until items.length()).map { index ->
                    ClaudePermissionRequest.fromJson(items.getJSONObject(index))
                        ?: throw IOException("无效的权限请求")
                }
            }
            handler.post {
                if (connection != connectionGeneration || generation != claudePermissionRefreshGeneration || isFinishing || isDestroyed) return@post
                claudePermissionRefreshInFlight = false
                result.onSuccess { snapshot ->
                    val before = claudePermissions.forThread(activeThreadId)
                    claudePermissions.reconcile(snapshot, revision)
                    if (before != claudePermissions.forThread(activeThreadId)) refreshClaudePermissionViews()
                }.onFailure { error ->
                    // Older servers still use the event path. Network failures
                    // keep visible requests and are retried on the next poll.
                    if (error is RemoteApiException && error.statusCode in setOf(404, 405)) claudePermissionRecoverySupported = false
                }
            }
        }
    }

    private fun refreshHarnessQuestions() {
        if (!foreground || token.isBlank() || harnessQuestionRefreshInFlight || !harnessQuestionsSupported) return
        val connection = connectionGeneration
        val revision = harnessQuestions.revision
        val api = RemoteApi(endpoint, token)
        harnessQuestionRefreshInFlight = true
        var sharedSupported = sharedQuestionsSupported
        io.execute {
            val result = runCatching {
                val snapshot = if (sharedSupported) {
                    try { api.get(AgentQuestionRoutes.SHARED) }
                    catch (error: RemoteApiException) {
                        if (error.statusCode !in setOf(404, 405)) throw error
                        sharedSupported = false
                        api.get(AgentQuestionRoutes.LEGACY_DEEPSEEK)
                    }
                } else api.get(AgentQuestionRoutes.LEGACY_DEEPSEEK)
                val items = snapshot.getJSONArray("requests")
                (0 until items.length()).map { HarnessQuestionRequest.fromJson(items.getJSONObject(it))
                    ?: throw IOException(tr("无效的 Agent 提问")) }
            }
            handler.post {
                if (connection != connectionGeneration || isFinishing || isDestroyed) return@post
                harnessQuestionRefreshInFlight = false
                if (harnessQuestions.revision == revision) sharedQuestionsSupported = sharedSupported
                result.onSuccess { snapshot ->
                    val before = harnessQuestions.forThread(activeThreadId)
                    harnessQuestions.reconcile(snapshot, revision)
                    if (before != harnessQuestions.forThread(activeThreadId)) refreshClaudePermissionViews()
                }.onFailure { error ->
                    if (harnessQuestions.revision == revision && error is RemoteApiException && error.statusCode in setOf(404, 405)) harnessQuestionsSupported = false
                }
            }
        }
    }

    private fun respondHarnessQuestion(key: HarnessQuestionKey, response: JSONObject) {
        val request = harnessQuestions.request(key) ?: return
        if (!harnessQuestions.beginDecision(key)) return
        val connection = connectionGeneration
        val reply = request.reply(response, java.time.Instant.now().toString())?.apply {
            questionReplyBoundary(request)?.let { put("_assistantBoundary", it) }
        }
        val replyStorageKey = connectionScopedKey("harness_question_replies_${key.threadId}")
        val api = RemoteApi(endpoint, token)
        refreshClaudePermissionViews()
        io.execute {
            val result = runCatching {
                val value = api.post(AgentQuestionRoutes.answer(key) { RemoteApi.encodePath(it) }, response)
                if (!value.optBoolean("answered")) throw IOException("回答没有送达，请重试。")
                if (reply != null) synchronized(prefs) {
                    val saved = runCatching { JSONArray(prefs.getString(replyStorageKey, "[]")) }.getOrDefault(JSONArray())
                    prefs.edit().putString(replyStorageKey, HarnessQuestionReplies.add(saved, reply).toString()).apply()
                }
            }
            handler.post {
                if (connection != connectionGeneration || isFinishing || isDestroyed) return@post
                harnessQuestions.finishDecision(key, result.isSuccess)
                if (activeThreadId == key.threadId) refreshClaudePermissionViews()
                if (result.isSuccess && activeThreadId == key.threadId) refreshActiveThread(false)
                if (result.isFailure) {
                    showStatus(result.exceptionOrNull()?.message ?: "回答没有送达，请重试。")
                    refreshHarnessQuestions()
                }
            }
        }
    }

    private fun questionReplyBoundary(request: HarnessQuestionRequest): JSONObject? {
        val params = JSONObject(request.json)
        if (params.optInt("timelineVersion") >= 1 || request.key.threadId != activeThreadId) return null
        val turnId = params.optString("turnId")
        if (liveReplyThreadId == activeThreadId && liveReplyTurnId == turnId) {
            liveReplyTexts.entries.lastOrNull { it.value.targetText.isNotBlank() }?.let { (id, reply) ->
                reply.flush()
                return JSONObject().put("itemId", id).put("text", reply.targetText)
            }
        }
        val turns = activeThread?.optJSONArray("turns") ?: return null
        val turn = (0 until turns.length()).mapNotNull { turns.optJSONObject(it) }.firstOrNull { it.optString("id") == turnId } ?: return null
        val items = turn.optJSONArray("items") ?: return null
        val item = (0 until items.length()).mapNotNull { items.optJSONObject(it) }.lastOrNull {
            normalizedType(it.optString("type")) == "agentmessage" && messageText(it, "assistant").isNotBlank()
        } ?: return null
        return JSONObject().put("itemId", item.getString("id")).put("text", messageText(item, "assistant"))
    }

    private fun respondClaudePermission(key: ClaudePermissionKey, allow: Boolean) {
        if (!claudePermissions.beginDecision(key)) return
        val connection = connectionGeneration
        val api = RemoteApi(endpoint, token)
        refreshClaudePermissionViews()
        io.execute {
            val result = runCatching {
                val response = api.post("/api/v1/codex/threads/${RemoteApi.encodePath(key.threadId)}/permission/${RemoteApi.encodePath(key.permissionId)}",
                    JSONObject().put("allow", allow))
                if (!response.optBoolean("decided", false)) throw IOException("权限决定没有送达，请重试")
            }
            handler.post {
                if (connection != connectionGeneration || isFinishing || isDestroyed) return@post
                val alreadyResolved = (result.exceptionOrNull() as? RemoteApiException)?.statusCode == 409
                claudePermissions.finishDecision(key, result.isSuccess || alreadyResolved)
                if (activeThreadId == key.threadId) refreshClaudePermissionViews()
                if (result.isFailure) {
                    showStatus(if (alreadyResolved) "该权限请求已处理或已过期" else
                        result.exceptionOrNull()?.message ?: "权限决定没有送达，请重试")
                    refreshClaudePermissions()
                }
            }
        }
    }

    private fun respondApproval(request: CodexApprovalRequest, decision: String, connection: Long) {
        respondCodexRequest(request, decision, connection)
    }

    private fun respondCodexRequest(request: CodexApprovalRequest, response: Any, connection: Long, remember: String? = null) {
        if (connection != connectionGeneration || !request.belongsTo(activeThreadId, currentMode)) return
        val attempt = codexApprovals.beginDecision(request, activeThreadId, currentMode) ?: return
        nativeRequestFocusedField?.takeIf { it.hasFocus() }?.let { field ->
            android.view.inputmethod.BaseInputConnection.removeComposingSpans(field.text)
            (getSystemService(INPUT_METHOD_SERVICE) as? InputMethodManager)?.hideSoftInputFromWindow(field.windowToken, 0)
            field.clearFocus()
        }
        val accepted = codexApprovalSocketReady && socketConnected &&
            socket?.send(CodexRequestForms.frame(request, response, remember).toString()) == true
        if (!accepted) {
            codexApprovals.failDecision(request.key, attempt)
            showStatus("权限决定没有送达，请重试")
        } else handler.postDelayed({
            if (connection == connectionGeneration && codexApprovals.failDecision(request.key, attempt)) {
                renderMessages(false)
            }
        }, 30_000)
        renderMessages(false)
    }

    private fun showSystemNotification(threadId: String?, test: Boolean = false) {
        if (!prefs.getBoolean(KEY_SYSTEM_NOTIFICATIONS_ENABLED, false)) return
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            if (test) handler.post { showToast("手机尚未授予通知权限") }
            return
        }
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        if (!manager.areNotificationsEnabled()) {
            if (test) handler.post { showToast("手机系统已关闭此 APP 的通知") }
            return
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            manager.createNotificationChannel(NotificationChannel(CHANNEL_ID, appDisplayName, NotificationManager.IMPORTANCE_DEFAULT))
            if (manager.getNotificationChannel(CHANNEL_ID)?.importance == NotificationManager.IMPORTANCE_NONE) {
                if (test) handler.post { showToast("手机系统已关闭此通知类别") }
                return
            }
        }
        val thread = threadId?.let(::findThread)
        val profileName = connectionProfiles.firstOrNull { it.id == activeConnectionId }?.name ?: appDisplayName
        val threadName = thread?.optString("name")?.takeIf { !it.isNullOrBlank() && it != "null" } ?: "回复完成"
        val title = if (test) "$profileName · 测试通知" else "$profileName · $threadName"
        val intent = Intent(this, MainActivity::class.java).apply {
            action = "$packageName.NOTIFICATION.$activeConnectionId.$threadId"
            if (threadId != null) putExtra(EXTRA_THREAD_ID, threadId)
            putExtra(EXTRA_CONNECTION_ID, activeConnectionId)
            addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        }
        val notificationId = "$activeConnectionId:${threadId ?: "test"}".hashCode()
        val pending = PendingIntent.getActivity(this, notificationId, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val notification = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) Notification.Builder(this, CHANNEL_ID) else Notification.Builder(this)
        manager.notify(notificationId, notification.setSmallIcon(android.R.drawable.ic_dialog_info).setContentTitle(title)
            .setContentText(if (test) "通知通道已就绪。" else "有一条新的回复。打开查看对话。")
            .setContentIntent(pending).setAutoCancel(true).build())
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQUEST_WEB_DOWNLOAD_STORAGE) {
            val pending = pendingWebDownload
            val chatDownload = pendingChatDownload
            pendingWebDownload = null
            pendingChatDownload = null
            if (grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED) {
                if (pending != null) enqueueWebDownload(pending)
                if (chatDownload != null) beginChatFileDownload(chatDownload)
            } else {
                showToast("未获得存储权限，无法保存到下载目录")
            }
            return
        }
        if (requestCode != REQUEST_NOTIFICATIONS || !notificationPermissionRequestedFromSettings) return
        notificationPermissionRequestedFromSettings = false
        val granted = grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED
        prefs.edit().putBoolean(KEY_SYSTEM_NOTIFICATIONS_ENABLED, granted).apply()
        refreshSettingsNotificationControl()
        showToast(if (granted) "系统通知已开启" else "未获得通知权限")
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handler.post { navigateNotification(intent) }
    }

    private fun navigateNotification(intent: Intent) {
        val threadId = intent.getStringExtra(EXTRA_THREAD_ID) ?: return
        val targetConnection = intent.getStringExtra(EXTRA_CONNECTION_ID)
        if (!targetConnection.isNullOrBlank() && targetConnection != activeConnectionId) switchConnection(targetConnection)
        if (!targetConnection.isNullOrBlank() && targetConnection != activeConnectionId) return
        if (terminalOverlay != null && terminalThreadId != threadId) closeTerminal()
        val thread = findThread(threadId)
        val target = thread ?: JSONObject().put("id", threadId)
            .put("engine", ChatEngines.fromThreadId(threadId))
        selectThread(target, eagerDiskCache = true)
    }

    private fun showStatus(message: String) {
        if (::statusView.isInitialized) {
            statusView.visibility = View.VISIBLE
            val displayMessage = tr(ApiErrorMessages.display(message))
            statusView.text = displayMessage
            statusView.setTextColor(WARNING)
            handler.postDelayed({ if (::statusView.isInitialized && statusView.text == displayMessage && runtime.optBoolean("connected", false)) statusView.visibility = View.GONE }, 5000)
        } else showToast(message)
    }

    private fun showToast(message: String) = Toast.makeText(this, tr(ApiErrorMessages.display(message)), Toast.LENGTH_SHORT).show()

    private fun <T> runApi(block: () -> T, success: (T) -> Unit = {}, failure: (Throwable) -> Unit = { showStatus(it.message ?: "请求失败") }) {
        io.execute {
            try {
                val value = block()
                handler.post { if (!isFinishing && !isDestroyed) success(value) }
            } catch (error: Throwable) {
                handler.post { if (!isFinishing && !isDestroyed) failure(error) }
            }
        }
    }

    private fun messageText(item: JSONObject, role: String): String {
        if (role == "assistant") return flattenText(item.opt("text"))
        val content = item.optJSONArray("content") ?: return item.optString("text")
        val pieces = mutableListOf<String>()
        for (index in 0 until content.length()) {
            val part = content.optJSONObject(index) ?: continue
            if (part.has("text") && part.opt("text") is String) pieces += part.optString("text")
        }
        return pieces.joinToString("").ifBlank { item.optString("text") }
    }

    private fun assistantMetadataField(item: JSONObject, turn: JSONObject, vararg keys: String): String? =
        (firstJsonValue(item, *keys) ?: firstJsonValue(turn, *keys))?.toString()
            ?.takeIf { it.isNotBlank() && it != "null" }

    private fun assistantModelDisplay(value: String): String = when {
        value == "default" -> tr("本机默认模型")
        currentMode == ChatEngines.ANTIGRAVITY -> antigravityModelLabel(value)
        currentMode == "claude-code" -> claudeModelLabel(value)
        else -> modelLabel(value)
    }

    private fun assistantEffortDisplay(value: String): String = tr(when (value) {
        "minimal" -> "最小"
        "low" -> "低"
        "medium" -> "中"
        "high" -> "高"
        "xhigh" -> "极高"
        "max" -> "最大"
        "default" -> if (currentMode == "claude-code") "本机默认" else "默认"
        else -> value
    })

    private fun messageTime(item: JSONObject, turn: JSONObject, assistant: Boolean): String {
        val itemValue = firstJsonValue(
            item,
            "createdAt", "created_at", "timestamp", "timestampMs", "timestamp_ms",
            "createdAtMs", "created_at_ms", "completedAt", "completed_at", "time", "date",
        )
        val turnValue = if (assistant) {
            firstJsonValue(
                turn,
                "completedAt", "completed_at", "completedAtMs", "completed_at_ms",
                "startedAt", "started_at", "startedAtMs", "started_at_ms",
                "createdAt", "created_at", "timestamp", "timestampMs", "timestamp_ms",
            )
        } else {
            firstJsonValue(turn, "startedAt", "started_at", "startedAtMs", "started_at_ms", "createdAt", "created_at", "timestamp", "timestampMs", "timestamp_ms")
        }
        return formatMessageTime(itemValue ?: turnValue)
    }

    private fun formatTurnDuration(durationMs: Long): String {
        val totalSeconds = durationMs.coerceAtLeast(0L) / 1000L
        val hours = totalSeconds / 3600L
        val minutes = totalSeconds % 3600L / 60L
        val seconds = totalSeconds % 60L
        return if (appLanguage == "en") {
            if (hours > 0L) "${hours}h ${minutes}m ${seconds}s"
            else if (minutes > 0L) "${minutes}m ${seconds}s"
            else "${seconds}s"
        } else {
            if (hours > 0L) "${hours}小时${minutes}分${seconds}秒"
            else if (minutes > 0L) "${minutes}分${seconds}秒"
            else "${seconds}秒"
        }
    }

    private fun currentMessageTime(): String = formatMessageTime(Instant.now().toString())

    private fun observeTurnTimer(threadId: String, turnId: String, turn: JSONObject): TurnTimerKey {
        val key = TurnTimerKey(endpoint.trimEnd('/'), currentMode, threadId, turnId)
        val nowMs = SystemClock.elapsedRealtime()
        turnElapsedTimer.observe(key, TurnTiming.startedAt(turn), nowMs, System.currentTimeMillis(),
            RemoteApi.serverTimeMillis(key.endpoint, nowMs))
        return key
    }

    private fun firstJsonValue(value: JSONObject, vararg keys: String): Any? {
        for (key in keys) {
            val candidate = value.opt(key)
            if (candidate != null && candidate !== JSONObject.NULL && candidate.toString().isNotBlank() && candidate.toString() != "null") return candidate
        }
        return null
    }

    private fun formatMessageTime(value: Any?): String {
        val instant = try {
            when (value) {
                is Number -> {
                    val raw = value.toLong()
                    Instant.ofEpochMilli(if (raw in -9_999_999_999L..9_999_999_999L) raw * 1000L else raw)
                }
                is String -> {
                    val text = value.trim()
                    text.toLongOrNull()?.let { raw ->
                        Instant.ofEpochMilli(if (raw in -9_999_999_999L..9_999_999_999L) raw * 1000L else raw)
                    } ?: runCatching { Instant.parse(text) }.getOrNull()
                        ?: runCatching { OffsetDateTime.parse(text).toInstant() }.getOrNull()
                }
                else -> null
            }
        } catch (_: Exception) {
            null
        } ?: return ""
        val zone = ZoneId.systemDefault()
        val local = instant.atZone(zone)
        val pattern = if (local.toLocalDate() == LocalDate.now(zone)) "HH:mm" else "MM-dd HH:mm"
        return DateTimeFormatter.ofPattern(pattern, Locale.getDefault()).format(local)
    }

    private fun flattenText(value: Any?): String = when (value) {
        is String -> value
        is JSONArray -> (0 until value.length()).mapNotNull { index ->
            val part = value.optJSONObject(index) ?: return@mapNotNull null
            part.optString("text").takeIf { it.isNotBlank() }
        }.joinToString("")
        else -> ""
    }

    private fun isThreadRunning(thread: JSONObject): Boolean {
        val threadId = thread.optString("id")
        if (pendingLiveTurnIds.containsKey(threadId)) return true
        val turns = thread.optJSONArray("turns")
        val last = turns?.optJSONObject(turns.length() - 1)
        if (last != null) {
            if (finishedTurnStates.containsKey("$threadId:${last.optString("id")}")) return false
            return last.optString("status").lowercase(Locale.ROOT) in setOf("inprogress", "running", "active", "started")
        }
        return thread.optJSONObject("status")?.optString("type")?.lowercase(Locale.ROOT) in setOf("active", "running", "inprogress", "started")
    }

    private fun rememberFinishedTurn(threadId: String, turnId: String, turn: JSONObject) {
        finishedTurnStates["$threadId:$turnId"] = JSONObject().put("status", turn.optString("status").ifBlank { "completed" })
            .put("completedAt", turn.opt("completedAt"))
        if (pendingLiveTurnIds[threadId] == turnId) pendingLiveTurnIds.remove(threadId)
        while (finishedTurnStates.size > 2048) finishedTurnStates.remove(finishedTurnStates.keys.first())
    }

    private fun reconcileLiveHistory(thread: JSONObject): Boolean {
        val threadId = thread.optString("id")
        val turns = thread.optJSONArray("turns") ?: JSONArray()
        val waitingFor = pendingLiveTurnIds[threadId]
        if (waitingFor != null && (0 until turns.length()).none { turns.optJSONObject(it)?.optString("id") == waitingFor }) return false
        if (waitingFor != null) pendingLiveTurnIds.remove(threadId)
        for (index in 0 until turns.length()) {
            val turn = turns.optJSONObject(index) ?: continue
            val turnId = turn.optString("id")
            if (turn.optString("status").lowercase(Locale.ROOT) in setOf("completed", "failed", "interrupted", "cancelled", "canceled")) {
                rememberFinishedTurn(threadId, turnId, turn)
            } else finishedTurnStates["$threadId:$turnId"]?.let { completed ->
                turn.put("status", completed.optString("status"))
                if (completed.has("completedAt")) turn.put("completedAt", completed.opt("completedAt"))
            }
        }
        turns.optJSONObject(turns.length() - 1)?.let { thread.put("status", JSONObject().put("type", it.optString("status"))) }
        return true
    }

    private fun normalizedType(value: String) = value.replace("-", "").replace("_", "").lowercase(Locale.ROOT)

    private fun renderAttachmentStrip() {
        if (!::attachmentStrip.isInitialized) return
        updateSendButton()
        attachmentStrip.removeAllViews()
        attachmentProgressText = null
        val pending = attachmentImport?.takeIf { attachmentPendingForCurrentDraft() }
        attachmentScroll.visibility = if (selectedFiles.isEmpty() && pending == null) View.GONE else View.VISIBLE
        if (pending != null) {
            val progress = ComposerAttachments(nativeChatUi).pending(tr(pending.status), ::cancelAttachmentImport)
            attachmentProgressText = progress.status
            attachmentStrip.addView(progress.view, LinearLayout.LayoutParams(WRAP, dp(60)).apply { rightMargin = dp(5) })
        }
        val files = selectedFiles.toList()
        val imageFiles = files.filter { it.optString("kind") == "image" }
        val gallery = imageFiles.map(::attachmentImageEntry)
        files.forEach { file ->
            if (file.optString("kind") == "image") {
                val previewData = file.optString("thumbnail").ifBlank { file.optString("data") }
                val cacheKey = "attachment:${file.optString("name")}:${file.optString("data").length}:${file.optString("data").take(40).hashCode()}"
                val bitmap = messageImageCache.get(cacheKey) ?: runCatching {
                    decodeSampledBitmap(android.util.Base64.decode(previewData, android.util.Base64.DEFAULT), 160)
                        ?.also { messageImageCache.put(cacheKey, it) }
                }.getOrNull()
                val frame = ComposerAttachments(nativeChatUi).image(file.optString("name"), bitmap,
                    onPreview = { showImageGallery(gallery, imageFiles.indexOf(file)) },
                    onRemove = { selectedFiles.remove(file); renderAttachmentStrip() })
                attachmentStrip.addView(frame, LinearLayout.LayoutParams(dp(60), dp(60)).apply {
                    rightMargin = dp(5)
                })
            } else {
                val chip = ComposerAttachments(nativeChatUi).document(file.optString("name")) {
                    selectedFiles.remove(file)
                    renderAttachmentStrip()
                }
                attachmentStrip.addView(chip, LinearLayout.LayoutParams(WRAP, dp(42)).apply {
                    rightMargin = dp(5)
                })
            }
        }
    }

    private fun modelLabel(selected: String?): String {
        if (selected.isNullOrBlank()) return "模型"
        for (index in 0 until models.length()) {
            val model = models.optJSONObject(index) ?: continue
            val id = model.optString("model").ifBlank { model.optString("id") }
            if (id == selected) return model.optString("displayName").ifBlank { selected }
        }
        return selected
    }

    private fun claudeModelLabel(selected: String?): String = when (selected) {
        "opus" -> "Opus"
        "sonnet" -> "Sonnet"
        "fable" -> "Fable"
        "default", null -> "模型"
        else -> selected
    }

    private fun effortLabel(selected: String?): String = when (selected) {
        "minimal" -> "Minimal"
        "low" -> "Low"
        "medium" -> "Medium"
        "high" -> "High"
        "xhigh" -> "xhigh"
        "max" -> "Max"
        null, "default" -> "Effort"
        else -> selected
    }

    private fun approvalLabel(selected: String?): String = when (selected) {
        "untrusted" -> "批准"
        "never" -> "完全访问"
        else -> "请求批准"
    }

    private fun claudePermissionLabel(selected: String?): String = when (selected) {
        "manual" -> "手动确认"
        "acceptEdits" -> "自动编辑"
        "auto" -> "自动模式"
        "dontAsk" -> "不询问"
        "plan" -> "计划"
        else -> "权限"
    }

    private fun JSONObject.putIfAbsentCompat(key: String, value: Any?): JSONObject {
        if (!has(key)) put(key, value)
        return this
    }

    private fun shallowCopyObject(source: JSONObject, excludedKeys: Set<String> = emptySet()): JSONObject {
        val copy = JSONObject()
        val keys = source.keys()
        while (keys.hasNext()) {
            val key = keys.next()
            if (key !in excludedKeys) copy.put(key, source.opt(key) ?: JSONObject.NULL)
        }
        return copy
    }

    private fun jsonFitsHistoryCache(value: Any?): Boolean {
        var estimatedBytes = 0L

        fun addString(text: String): Boolean {
            if (text.length > MAX_HISTORY_CACHE_STRING_CHARS) return false
            for (character in text) {
                estimatedBytes += when {
                    character.code < 0x80 -> 1
                    character.code < 0x800 -> 2
                    character.isHighSurrogate() -> 2
                    else -> 3
                }
                if (estimatedBytes > MAX_HISTORY_CACHE_JSON_BYTES) return false
            }
            return true
        }

        fun scan(entry: Any?, depth: Int): Boolean {
            if (depth > MAX_HISTORY_CACHE_DEPTH || estimatedBytes > MAX_HISTORY_CACHE_JSON_BYTES) return false
            estimatedBytes += 2
            return when (entry) {
                null, JSONObject.NULL -> true
                is String -> addString(entry)
                is Number, is Boolean -> {
                    estimatedBytes += 24
                    estimatedBytes <= MAX_HISTORY_CACHE_JSON_BYTES
                }
                is JSONObject -> {
                    val keys = entry.keys()
                    while (keys.hasNext()) {
                        val key = keys.next()
                        if (!addString(key) || !scan(entry.opt(key), depth + 1)) return false
                    }
                    true
                }
                is JSONArray -> {
                    for (index in 0 until entry.length()) if (!scan(entry.opt(index), depth + 1)) return false
                    true
                }
                else -> addString(entry.toString())
            }
        }

        return scan(value, 0)
    }

    private fun editField(hintText: String, value: String, inputTypeValue: Int, input: EditText = EditText(this)): EditText = input.apply {
        hint = tr(hintText)
        setText(value)
        inputType = inputTypeValue
        typeface = themedTypeface()
        setTextColor(TEXT)
        setHintTextColor(MUTED)
        textSize = adjustedTextSize(14)
        setTag(R.id.base_text_size, 14f)
        setPadding(dp(12), dp(7), dp(12), dp(7))
        background = rounded(if (lightTheme) Color.rgb(255, 255, 255) else Color.rgb(18, 20, 24), dp(if (retroTheme) 4 else 9), BORDER, dp(1))
    }

    private val appLanguage: String get() = prefs.getString(KEY_APP_LANGUAGE, "zh") ?: "zh"

    private fun tr(value: String): String = if (appLanguage == "en") UiEnglish.translate(value) else value

    private fun trConnectionAction(value: String): String =
        if (appLanguage == "en") UiEnglish.translateConnectionAction(value) else value

    private fun label(
        value: String,
        size: Int,
        color: Int,
        bold: Boolean = false,
        translateUi: Boolean = true,
        pixelize: Boolean = true,
    ): TextView = (if (pixelTheme && pixelize) PixelRasterTextView(this, nextPixelTextViewId++) else TextView(this)).apply {
        text = if (translateUi) tr(value) else value
        textSize = adjustedTextSize(size)
        setTag(R.id.base_text_size, size.toFloat())
        setTextColor(color)
        setHighlightColor(colorWithAlpha(ACCENT, if (lightTheme) .34f else .42f))
        if (retroTheme) typeface = themedTypeface(bold) else if (bold) setTypeface(typeface, Typeface.BOLD)
        gravity = Gravity.CENTER_VERTICAL
    }

    private fun themedTypeface(bold: Boolean = false): Typeface = when {
        pixelTheme -> Typeface.create("monospace", if (bold) Typeface.BOLD else Typeface.NORMAL)
        !retroTheme -> Typeface.create("sans-serif", if (bold) Typeface.BOLD else Typeface.NORMAL)
        bold -> android1BoldTypeface
        else -> android1Typeface
    }

    private fun iconButton(icon: String, description: String, action: () -> Unit): ImageButton = ImageButton(this).apply {
        setPixelAwareImageResource(iconResource(icon))
        val pixelArtIcon = pixelTheme && iconResource(icon) in pixelIconResourceIds
        imageTintList = if (pixelArtIcon || retroTheme && !pixelTheme && icon != "codex" && icon != "claude") null
            else ColorStateList.valueOf(iconTint(icon))
        scaleType = ImageView.ScaleType.FIT_CENTER
        val iconPadding = if (retroTheme) dp(12) else dp(9)
        setPadding(iconPadding, iconPadding, iconPadding, iconPadding)
        contentDescription = tr(description)
        background = if (retroTheme) android1SegmentButtonBackground() else ColorDrawable(Color.TRANSPARENT)
        foreground = null
        stateListAnimator = null
        setDefaultFocusHighlightEnabled(false)
        isFocusable = true
        isClickable = true
        setOnClickListener { action() }
    }

    private fun connectionProfileActionButton(icon: String, description: String, action: () -> Unit): ImageButton =
        iconButton(icon, description, action).apply {
            if (!retroTheme && !pixelTheme) {
                setPixelAwareImageResource(if (icon == "edit") R.drawable.ic_settings_edit_line else R.drawable.ic_settings_delete_line)
                imageTintList = ColorStateList.valueOf(MUTED)
            }
            setPadding(dp(9), dp(9), dp(9), dp(9))
        }

    private fun sidebarIconButton(icon: String, description: String, action: () -> Unit): ImageButton =
        iconButton(icon, description, action).apply {
            val resource = sidebarIconResource(icon)
            setPixelAwareImageResource(resource)
            imageTintList = if (pixelTheme && resource in pixelIconResourceIds) null
                else if (retroTheme && !pixelTheme && icon != "codex" && icon != "claude") null
                else ColorStateList.valueOf(iconTint(icon))
            setPadding(dp(6), dp(6), dp(6), dp(6))
            tooltipText = description
        }

    private fun iconTint(icon: String): Int = when {
        icon == "codex" -> codexBrandAccent()
        icon == "claude" -> if (themeName == "lollipop") Color.rgb(177, 112, 83) else ACCENT_WARM
        pixelTheme -> when (icon) {
            "add", "arrow_up", "check", "download", "upload", "refresh", "play", "pause", "link", "notifications" -> PIXEL_BLUE
            "delete", "stop" -> PIXEL_RED
            "folder", "folder_add", "pin", "file", "file_add", "copy", "paste", "open", "display", "language" -> Color.rgb(116, 180, 230)
            "image", "palette" -> Color.rgb(201, 168, 255)
            "chat", "history" -> PIXEL_BLUE
            else -> PIXEL_TEXT
        }
        retroTheme -> when (icon) {
            "add", "arrow_up", "check", "download", "upload", "refresh", "play", "pause" -> LOLLIPOP_PRIMARY
            "delete", "stop" -> Color.rgb(164, 76, 65)
            "folder", "folder_add", "pin" -> Color.rgb(111, 157, 197)
            "file", "file_add", "copy", "paste", "open", "display", "language", "link" -> Color.rgb(111, 157, 197)
            "image", "palette" -> Color.rgb(159, 119, 144)
            "chat" -> Color.rgb(111, 157, 197)
            "history" -> Color.rgb(154, 171, 181)
            "notifications" -> LOLLIPOP_PRIMARY
            "lock" -> Color.rgb(154, 166, 169)
            "terminal", "settings", "search", "more", "back", "close", "info" -> LOLLIPOP_TEXT_SECONDARY
            "menu" -> Color.rgb(66, 66, 66)
            else -> LOLLIPOP_TEXT_SECONDARY
        }
        else -> SUBTLE
    }

    private fun retroIconTint(color: Int): ColorStateList? =
        if (retroTheme) null else ColorStateList.valueOf(color)

    private fun ImageView.setPixelAwareImageResource(resourceId: Int) {
        stopAnimateUiIcon()
        setImageResource(resourceId)
        if (pixelTheme && resourceId in pixelIconResourceIds) {
            (drawable as? BitmapDrawable)?.setFilterBitmap(false)
        }
        applyAnimateUiIcon(resourceId, pixelTheme && resourceId in pixelIconResourceIds)
    }

    private fun pixelIconResource(icon: String): Int? = when (icon) {
        "search" -> R.drawable.pixel_search
        "refresh" -> R.drawable.pixel_refresh
        "chat", "menu" -> R.drawable.pixel_chat
        "settings" -> R.drawable.pixel_settings
        "link", "connection" -> R.drawable.pixel_connection
        "terminal" -> R.drawable.pixel_terminal
        "folder" -> R.drawable.pixel_folder
        "add", "file_add", "folder_add", "quote" -> R.drawable.pixel_file_add
        "arrow_up", "send", "upload" -> R.drawable.pixel_send
        "pause" -> R.drawable.pixel_pause
        "edit" -> R.drawable.pixel_edit
        "check", "checked" -> R.drawable.pixel_check
        "delete" -> R.drawable.pixel_delete
        "palette", "theme" -> R.drawable.pixel_theme
        "display" -> R.drawable.pixel_display
        "language", "globe" -> R.drawable.pixel_language
        "notifications" -> R.drawable.pixel_notifications
        "lock", "match" -> R.drawable.pixel_match
        "info", "about" -> R.drawable.pixel_about
        else -> null
    }

    private fun pixelBlockBackground(fillColor: Int): Drawable {
        return pixelFrameBackground(R.drawable.pixel_frame_active, fillColor)
    }

    private fun pixelSidebarNewThreadBackground(): Drawable = android.graphics.drawable.StateListDrawable().apply {
        addState(
            intArrayOf(android.R.attr.state_pressed),
            pixelFrameBackground(R.drawable.pixel_frame_active, Color.rgb(225, 213, 183)),
        )
        addState(
            intArrayOf(android.R.attr.state_focused),
            pixelFrameBackground(R.drawable.pixel_frame_square, Color.rgb(250, 240, 216)),
        )
        addState(
            intArrayOf(),
            pixelFrameBackground(R.drawable.pixel_frame_square, PIXEL_CREAM),
        )
    }

    private fun pixelFrameBackground(frameResource: Int, fillColor: Int): Drawable {
        val bitmap = pixelFrameBitmapCache[frameResource]
            ?: BitmapFactory.decodeResource(resources, frameResource)?.also { decoded ->
                decoded.density = Bitmap.DENSITY_NONE
                pixelFrameBitmapCache[frameResource] = decoded
            }
            ?: return ColorDrawable(fillColor)
        val sourceCorners = when (frameResource) {
            R.drawable.pixel_frame_square -> 54 to 52
            R.drawable.pixel_frame_strip -> 56 to 48
            R.drawable.pixel_frame_active -> 56 to 56
            else -> 54 to 52
        }
        val frame = PixelFrameNineSliceDrawable(
            bitmap = bitmap,
            sourceCornerWidth = sourceCorners.first,
            sourceCornerHeight = sourceCorners.second,
            targetCornerSize = dp(10),
        )
        return LayerDrawable(arrayOf(ColorDrawable(fillColor), frame)).apply {
            // Leave the frame's stepped outer silhouette transparent while the
            // frame itself covers the panel's inner edge.
            setLayerInset(0, dp(3), dp(3), dp(3), dp(3))
        }
    }

    private fun android1SegmentButtonBackground(): Drawable = android.graphics.drawable.StateListDrawable().apply {
        if (pixelTheme) {
            addState(intArrayOf(android.R.attr.state_pressed), pixelBlockBackground(PIXEL_BLUE))
            addState(intArrayOf(android.R.attr.state_focused), pixelFrameBackground(R.drawable.pixel_frame_square, PIXEL_PANEL_INSET))
            addState(intArrayOf(android.R.attr.state_selected), pixelBlockBackground(PIXEL_BLUE))
            addState(intArrayOf(), pixelFrameBackground(R.drawable.pixel_frame_square, PIXEL_PANEL_INSET))
        } else {
            addState(intArrayOf(android.R.attr.state_pressed), android1MetalButtonBackground())
            addState(intArrayOf(android.R.attr.state_focused), android1MetalButtonBackground())
            addState(intArrayOf(android.R.attr.state_selected), android1MetalButtonBackground())
            addState(intArrayOf(), gingerbreadButtonBackground())
        }
    }

    private fun lollipopRipple(
        content: Drawable = ColorDrawable(Color.TRANSPARENT),
        rippleColor: Int = Color.argb(56, 111, 157, 197),
    ): Drawable {
        if (!retroTheme) return content
        if (pixelTheme) return android.graphics.drawable.StateListDrawable().apply {
            addState(intArrayOf(android.R.attr.state_pressed), pixelBlockBackground(PIXEL_PANEL_INSET))
            addState(intArrayOf(android.R.attr.state_focused), pixelBlockBackground(PIXEL_PANEL_INSET))
            addState(intArrayOf(), content)
        }
        val pressed = ColorDrawable(rippleColor)
        return android.graphics.drawable.StateListDrawable().apply {
            addState(intArrayOf(android.R.attr.state_pressed), android.graphics.drawable.LayerDrawable(arrayOf(content, pressed)))
            addState(intArrayOf(android.R.attr.state_focused), android.graphics.drawable.LayerDrawable(arrayOf(content, pressed)))
            addState(intArrayOf(), content)
        }
    }

    private fun lollipopSelectableRow(selected: Boolean, selectedColor: Int = LOLLIPOP_PRIMARY_LIGHT): Drawable = when {
        pixelTheme && selected -> pixelBlockBackground(selectedColor)
        selected -> ColorDrawable(selectedColor)
        else -> lollipopRipple()
    }

    private fun sidebarIconResource(icon: String): Int = when {
        retroTheme -> iconResource(icon)
        else -> when (icon) {
        "add" -> R.drawable.ic_sidebar_add
        "back" -> R.drawable.ic_sidebar_back
        "open" -> R.drawable.ic_sidebar_open
        "close" -> R.drawable.ic_sidebar_close
        "search" -> R.drawable.ic_sidebar_search
        "settings" -> R.drawable.ic_sidebar_settings
        else -> iconResource(icon)
        }
    }

    private fun brandIconTint(engine: String): Int = when {
        engine == ChatEngines.ANTIGRAVITY -> if (lightTheme) Color.rgb(34, 103, 194) else Color.rgb(137, 185, 255)
        engine == ChatEngines.DEEPSEEK -> if (lightTheme) Color.rgb(61, 90, 224) else Color.rgb(130, 153, 255)
        engine != "claude-code" -> codexBrandAccent()
        themeName == "lollipop" -> Color.rgb(177, 112, 83)
        pixelTheme -> Color.rgb(238, 140, 109)
        else -> ACCENT_WARM
    }

    private fun setBrandIcon(view: ImageView, engine: String, basePadding: Int? = null) {
        view.clearColorFilter()
        view.setImageResource(when (engine) {
            ChatEngines.ANTIGRAVITY -> R.drawable.ic_brand_antigravity
            ChatEngines.DEEPSEEK -> R.drawable.ic_brand_deepseek
            "claude-code" -> R.drawable.ic_brand_claude
            else -> R.drawable.ic_brand_codex
        })
        view.imageTintList = if (engine == ChatEngines.ANTIGRAVITY) null else ColorStateList.valueOf(brandIconTint(engine))
        view.scaleType = ImageView.ScaleType.FIT_CENTER
        if (basePadding != null) {
            // Match the marks optically while keeping their original proportions.
            val allowance = when (engine) { ChatEngines.DEEPSEEK -> 2; ChatEngines.ANTIGRAVITY -> 1; else -> 0 }
            val padding = dp((basePadding - allowance).coerceAtLeast(0))
            view.setPadding(padding, padding, padding, padding)
        }
    }

    private fun assistantNameView(engine: String): LinearLayout = messageBubble.assistantName(engine,
        if (engine == currentMode) ASSISTANT_NAME_ACCENT else brandIconTint(engine),
        { view, mode -> setBrandIcon(view, mode) })

    private fun codexBrandAccent(): Int = when (themeName) {
        "lollipop" -> Color.rgb(111, 157, 197)
        "pixel" -> PIXEL_BLUE
        else -> if (lightTheme) Color.rgb(75, 96, 157) else Color.rgb(170, 186, 255)
    }

    private fun settingsSectionIcon(title: String): String = when (title) {
        "主题" -> "palette"
        "显示" -> "display"
        "语言" -> "language"
        "消息发送" -> "send"
        "聊天翻译" -> "language"
        "系统通知" -> "notifications"
        "连接" -> "link"
        "Antigravity" -> "antigravity"
        "本机配对" -> "lock"
        "关于" -> "info"
        else -> "settings"
    }

    private fun iconResource(icon: String): Int {
        if (pixelTheme) pixelIconResource(icon)?.let { return it }
        if (themeName == "lollipop") return when (icon) {
            "codex" -> R.drawable.ic_brand_codex
            "antigravity" -> R.drawable.ic_brand_antigravity
            "deepseek" -> R.drawable.ic_brand_deepseek
            "claude" -> R.drawable.ic_brand_claude
            "chat" -> R.drawable.ic_android1_chat
            "save" -> R.drawable.ic_android1_save
            "menu" -> R.drawable.ic_android1_menu
            "terminal" -> R.drawable.ic_android1_terminal
            "folder" -> R.drawable.ic_android1_folder
            "add" -> R.drawable.ic_android1_add
            "close" -> R.drawable.ic_android1_close
            "more" -> R.drawable.ic_android1_more
            "search" -> R.drawable.ic_android1_search
            "settings" -> R.drawable.ic_android1_settings
            "refresh" -> R.drawable.ic_android1_refresh
            "schedule" -> R.drawable.ic_schedule
            "download" -> R.drawable.ic_android1_save
            "upload" -> R.drawable.ic_android1_arrow_up
            "quote" -> R.drawable.ic_android1_file_add
            "arrow_up" -> R.drawable.ic_android1_arrow_up
            "send" -> R.drawable.ic_android1_send
            "file" -> R.drawable.ic_android1_file
            "image" -> R.drawable.ic_android1_image
            "file_add" -> R.drawable.ic_android1_file_add
            "folder_add" -> R.drawable.ic_android1_folder_add
            "paste" -> R.drawable.ic_android1_paste
            "open" -> R.drawable.ic_android1_open
            "edit" -> R.drawable.ic_android1_edit
            "pin" -> R.drawable.ic_android1_pin
            "copy" -> R.drawable.ic_android1_copy
            "cut" -> R.drawable.ic_android1_cut
            "delete" -> R.drawable.ic_android1_delete
            "link" -> R.drawable.ic_android1_link
            "check" -> R.drawable.ic_android1_check
            "chevron_down" -> R.drawable.ic_android1_chevron_down
            "chevron_up" -> R.drawable.ic_android1_chevron_up
            "chevron_right" -> R.drawable.ic_android1_chevron_right
            "back" -> R.drawable.ic_android1_back
            "history" -> R.drawable.ic_android1_history
            "notifications" -> R.drawable.ic_android1_notifications
            "language" -> R.drawable.ic_android1_language
            "globe" -> R.drawable.ic_android1_language
            "bookmark" -> R.drawable.ic_browser_bookmark
            "bookmark_filled" -> R.drawable.ic_browser_bookmark_filled
            "info" -> R.drawable.ic_android1_info
            "palette" -> R.drawable.ic_android1_palette
            "display" -> R.drawable.ic_android1_display
            "lock" -> R.drawable.ic_android1_lock
            "checked" -> R.drawable.ic_android1_checked
            "unchecked" -> R.drawable.ic_android1_unchecked
            "alert" -> R.drawable.ic_android1_alert
            "stop" -> R.drawable.ic_android1_stop
            "pause" -> R.drawable.ic_android1_pause
            "play" -> R.drawable.ic_android1_play
            else -> R.drawable.ic_android1_add
        }
        return when (icon) {
        "codex" -> R.drawable.ic_brand_codex
        "antigravity" -> R.drawable.ic_brand_antigravity
        "deepseek" -> R.drawable.ic_brand_deepseek
        "claude" -> R.drawable.ic_brand_claude
        "menu" -> R.drawable.ic_menu
        "terminal" -> R.drawable.ic_terminal
        "folder" -> R.drawable.ic_folder
        "add" -> R.drawable.ic_add
        "close" -> R.drawable.ic_close
        "more" -> R.drawable.ic_more
        "search" -> R.drawable.ic_search
        "settings" -> R.drawable.ic_settings
        "refresh" -> R.drawable.ic_refresh
        "schedule" -> R.drawable.ic_schedule
        "download" -> R.drawable.ic_download
        "upload" -> R.drawable.ic_upload
        "quote" -> R.drawable.ic_insert_conversation
        "arrow_up" -> R.drawable.ic_arrow_up
        "send" -> R.drawable.ic_arrow_up
        "file" -> R.drawable.ic_file
        "file_add" -> R.drawable.ic_file_add
        "folder_add" -> R.drawable.ic_folder_add
        "paste" -> R.drawable.ic_paste
        "open" -> R.drawable.ic_open
        "edit" -> R.drawable.ic_edit
        "pin" -> R.drawable.ic_pin
        "copy" -> R.drawable.ic_copy
        "cut" -> R.drawable.ic_cut
        "delete" -> R.drawable.ic_delete
        "link" -> R.drawable.ic_link
        "check" -> R.drawable.ic_check
        "chevron_down" -> R.drawable.ic_chevron_down
        "chevron_up" -> R.drawable.ic_chevron_up
        "chevron_right" -> R.drawable.ic_chevron_right
        "stop" -> R.drawable.ic_stop
        "back" -> R.drawable.ic_back
        "globe" -> R.drawable.ic_globe
        "bookmark" -> R.drawable.ic_browser_bookmark
        "bookmark_filled" -> R.drawable.ic_browser_bookmark_filled
        else -> R.drawable.ic_add
        }
    }

    private fun smallButton(value: String, action: () -> Unit): TextView = label(value, 12, SUBTLE, true).apply {
        gravity = Gravity.CENTER
        setPadding(dp(9), 0, dp(9), 0)
        background = if (retroTheme) android1SegmentButtonBackground() else rounded(PANEL_INSET, dp(7))
        setOnClickListener { action() }
    }

    private fun textIconAction(value: String, icon: String, fallbackLabel: String, action: () -> Unit): View {
        if (!retroTheme) return smallButton(fallbackLabel, action)
        return LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
            setPadding(dp(8), 0, dp(8), 0)
            background = lollipopRipple(rounded(PANEL, dp(2)))
            isClickable = true
            isFocusable = false
            contentDescription = tr(value)
            setOnClickListener { action() }
            addView(ImageView(this@MainActivity).apply {
                val resource = iconResource(icon)
                setPixelAwareImageResource(resource)
                imageTintList = if (themeName == "lollipop" || pixelTheme && resource in pixelIconResourceIds) null
                    else ColorStateList.valueOf(iconTint(icon))
            }, LinearLayout.LayoutParams(dp(15), dp(15)).apply { rightMargin = dp(5) })
            addView(label(value, 11, SUBTLE, true), widthWrap())
        }
    }

    private fun dialogTextButton(value: String, color: Int, action: () -> Unit): TextView = label(value, 12, color, true).apply {
        gravity = Gravity.CENTER
        setPadding(dp(10), 0, dp(10), 0)
        background = if (retroTheme) lollipopRipple() else ColorDrawable(Color.TRANSPARENT)
        setOnClickListener { action() }
    }

    private fun actionButton(value: String): Button = Button(this).apply {
        text = tr(value)
        if (retroTheme) typeface = themedTypeface(true)
        textSize = adjustedTextSize(13)
        setTag(R.id.base_text_size, 13f)
        setTextColor(if (pixelTheme) PIXEL_TEXT else if (retroTheme) Color.rgb(28, 31, 33) else DARK)
        isAllCaps = false
        background = if (retroTheme) gingerbreadButtonBackground()
            else rounded(if (lightTheme) Color.rgb(35, 38, 43) else Color.rgb(224, 226, 231), dp(9))
    }

    private fun rounded(color: Int, radius: Int, strokeColor: Int? = null, strokeWidth: Int = 0): Drawable {
        if (pixelTheme) {
            if (Color.alpha(color) == 0) return ColorDrawable(color)
            val frameResource = if (radius >= dp(10)) R.drawable.pixel_frame_panel else R.drawable.pixel_frame_square
            return pixelFrameBackground(frameResource, color)
        }
        return GradientDrawable().apply {
            setColor(color)
            cornerRadius = when {
                retroTheme && radius < dp(20) -> dp(2).toFloat()
                else -> radius.toFloat()
            }
            if (strokeColor != null && strokeWidth > 0) setStroke(strokeWidth, strokeColor)
        }
    }

    private fun lollipopActionBarBackground(): Drawable {
        if (pixelTheme) return pixelFrameBackground(R.drawable.pixel_frame_strip, PIXEL_PANEL)
        return GradientDrawable().apply {
            orientation = GradientDrawable.Orientation.TOP_BOTTOM
            setColors(intArrayOf(Color.rgb(248, 248, 248), Color.rgb(220, 220, 220), Color.rgb(169, 169, 169)))
            setStroke(dp(1), Color.rgb(107, 107, 107))
            cornerRadius = 0f
        }
    }

    private fun android1SettingsActionBarBackground(): Drawable {
        if (pixelTheme) return pixelFrameBackground(R.drawable.pixel_frame_strip, PIXEL_BACKGROUND)
        return GradientDrawable().apply {
            orientation = GradientDrawable.Orientation.TOP_BOTTOM
            setColors(intArrayOf(Color.rgb(86, 86, 86), Color.rgb(50, 50, 50), Color.rgb(24, 24, 24)))
            setStroke(dp(1), Color.rgb(116, 116, 116))
            cornerRadius = 0f
        }
    }

    private fun gingerbreadButtonBackground(accent: Boolean = false): Drawable {
        if (pixelTheme) return pixelFrameBackground(
            R.drawable.pixel_frame_square,
            if (accent) PIXEL_BLUE else PIXEL_PANEL_INSET,
        )
        return GradientDrawable().apply {
            orientation = GradientDrawable.Orientation.TOP_BOTTOM
            setColors(if (accent) intArrayOf(Color.rgb(213, 218, 219), Color.rgb(160, 171, 174), Color.rgb(111, 121, 124))
                else intArrayOf(Color.rgb(91, 97, 97), Color.rgb(58, 64, 65), Color.rgb(39, 44, 45)))
            setStroke(dp(1), if (accent) Color.rgb(225, 229, 230) else Color.rgb(112, 119, 119))
            cornerRadius = dp(3).toFloat()
        }
    }

    private fun android1MetalButtonBackground(): GradientDrawable = GradientDrawable().apply {
        orientation = GradientDrawable.Orientation.TOP_BOTTOM
        setColors(intArrayOf(Color.rgb(245, 245, 245), Color.rgb(205, 205, 205), Color.rgb(157, 157, 157)))
        setStroke(dp(1), Color.rgb(248, 248, 248))
        cornerRadius = dp(3).toFloat()
    }

    private fun lollipopFabBackground(color: Int): Drawable {
        if (pixelTheme) return pixelFrameBackground(R.drawable.pixel_frame_square, color)
        return GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            orientation = GradientDrawable.Orientation.TOP_BOTTOM
            setColors(intArrayOf(Color.rgb(213, 218, 219), color, Color.rgb(111, 121, 124)))
            setStroke(dp(1), Color.rgb(225, 229, 230))
        }
    }

    private fun widthWrap() = LinearLayout.LayoutParams(MATCH, WRAP)
    private fun dp(value: Int) = (value * resources.displayMetrics.density).toInt()

    private fun adjustedTextSize(baseSize: Int): Float = (baseSize + globalFontAdjustment()).coerceAtLeast(8).toFloat()

    private fun globalFontAdjustment(): Int = previewFontAdjustment ?: prefs.getInt(
        KEY_GLOBAL_FONT_ADJUSTMENT,
        (prefs.getInt(KEY_FONT_SIZE, 14) - 14).coerceIn(-3, 6),
    ).coerceIn(-3, 6)

    private fun applyGlobalFontAdjustment(view: View) {
        val baseSize = view.getTag(R.id.base_text_size) as? Float
        if (view is TextView && baseSize != null) view.setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, (baseSize + globalFontAdjustment()).coerceAtLeast(8f))
        if (view is ViewGroup) for (index in 0 until view.childCount) applyGlobalFontAdjustment(view.getChildAt(index))
    }

    private fun parseThemeColor(key: String, fallback: String): Int = runCatching {
        Color.parseColor(prefs.getString(key, fallback) ?: fallback)
    }.getOrElse { Color.parseColor(fallback) }

    private fun backgroundTransparency(): Int =
        (previewBackgroundTransparency ?: prefs.getInt(KEY_BACKGROUND_TRANSPARENCY, 0)).coerceIn(0, 100)

    private fun updateCustomThemeBackgroundPreview() {
        if (themeName != "custom") return
        val opacity = (100 - backgroundTransparency()) / 100f
        val iterator = themeWallpaperDrawables.iterator()
        while (iterator.hasNext()) {
            val drawable = iterator.next().get()
            if (drawable == null) iterator.remove() else drawable.setImageOpacity(opacity)
        }
    }

    private fun colorWithAlpha(color: Int, opacity: Float): Int = Color.argb(
        (Color.alpha(color) * opacity.coerceIn(0f, 1f)).toInt(),
        Color.red(color),
        Color.green(color),
        Color.blue(color),
    )

    private fun blendColors(base: Int, tint: Int, tintRatio: Float): Int {
        val ratio = tintRatio.coerceIn(0f, 1f)
        fun blend(baseChannel: Int, tintChannel: Int) = (baseChannel * (1f - ratio) + tintChannel * ratio + .5f).toInt()
        return Color.argb(
            Color.alpha(base),
            blend(Color.red(base), Color.red(tint)),
            blend(Color.green(base), Color.green(tint)),
            blend(Color.blue(base), Color.blue(tint)),
        )
    }

    private fun wallpaperBackground(
        baseColor: Int,
        cornerRadiusDp: Int = 0,
        strokeColor: Int? = null,
        strokeWidthDp: Int = 0,
        viewportWidthPx: Int = 0,
        viewportHeightPx: Int = 0,
        viewportOffsetXpx: Float = 0f,
        viewportOffsetYpx: Float = 0f,
    ): Drawable {
        val bitmap = if (themeName == "custom") customThemeBackgroundBitmap() else null
        if (bitmap != null) {
            return ThemeWallpaperDrawable(
                bitmap = bitmap,
                baseColor = baseColor,
                imageOpacity = (100 - backgroundTransparency()) / 100f,
                cornerRadius = dp(cornerRadiusDp).toFloat(),
                strokeColor = strokeColor,
                strokeWidth = dp(strokeWidthDp).toFloat(),
                viewportWidth = viewportWidthPx.toFloat(),
                viewportHeight = viewportHeightPx.toFloat(),
                viewportOffsetX = viewportOffsetXpx,
                viewportOffsetY = viewportOffsetYpx,
            ).also { themeWallpaperDrawables += WeakReference(it) }
        }
        return if (cornerRadiusDp > 0 || strokeColor != null && strokeWidthDp > 0) {
            rounded(baseColor, dp(cornerRadiusDp), strokeColor, dp(strokeWidthDp))
        } else ColorDrawable(baseColor)
    }

    private fun customThemeBackgroundBitmap(): Bitmap? {
        val storedUri = prefs.getString(KEY_CUSTOM_BACKGROUND_IMAGE, null).orEmpty()
        if (storedUri.isBlank()) {
            cachedThemeBackgroundUri = null
            cachedThemeBackgroundBitmap = null
            return null
        }
        if (cachedThemeBackgroundUri == storedUri) {
            return cachedThemeBackgroundBitmap?.takeUnless { it.isRecycled }
        }
        val bitmap = runCatching { decodeThemeBackground(Uri.parse(storedUri)) }.getOrNull()
        cachedThemeBackgroundUri = storedUri
        cachedThemeBackgroundBitmap = bitmap
        return bitmap
    }

    private fun installThemeBackground(target: FrameLayout) {
        target.background = if (retroTheme) lollipopSystemBarsBackground(DARK) else wallpaperBackground(DARK)
    }

    private fun lollipopSystemBarsBackground(contentColor: Int): Drawable = LollipopSystemBarsDrawable(
        contentColor = contentColor,
        statusBarColor = LOLLIPOP_PRIMARY_DARK,
        navigationBarColor = if (pixelTheme) PIXEL_BACKGROUND else Color.BLACK,
        statusBarHeight = { systemInsetTop },
        navigationBarHeight = { systemInsetBottom },
    )

    private fun decodeThemeBackground(uri: Uri): Bitmap? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        val boundsRead = runCatching {
            contentResolver.openInputStream(uri)?.use {
                BitmapFactory.decodeStream(it, null, bounds)
                true
            } ?: false
        }.getOrDefault(false)
        if (!boundsRead) return null
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
        var sampleSize = 1
        while (bounds.outWidth / sampleSize > 1800 || bounds.outHeight / sampleSize > 1800) sampleSize *= 2
        return contentResolver.openInputStream(uri)?.use {
            BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply {
                inSampleSize = sampleSize
                inPreferredConfig = Bitmap.Config.RGB_565
            })
        }
    }

    companion object {
        // Preserve the existing user's settings when the display brand changes.
        private const val PREFS = "codex_remote_mobile"
        private val TRANSLATION_PROVIDERS = listOf("codex", "claude", "responses", "chat", "anthropic", "deepl", "microsoft", "google")
        private const val KEY_ENDPOINT = "endpoint"
        private const val KEY_TOKEN = "token"
        private const val KEY_TRANSLATION_ENABLED = "native_translation_enabled"
        private const val KEY_TRANSLATION_SHOW_TRANSLATED = "native_translation_show_translated"
        private const val KEY_TRANSLATION_PROVIDER = "native_translation_provider"
        private const val KEY_TRANSLATION_PROFILE_PREFIX = "native_translation_profile_"
        private const val KEY_TRANSLATION_STYLE = "native_translation_style"
        private const val KEY_UPDATE_DOWNLOAD_ID = "local_android_update_download_id"
        private const val KEY_UPDATE_DOWNLOAD_VERSION = "local_android_update_download_version"
        private const val KEY_UPDATE_DOWNLOAD_SHA256 = "local_android_update_download_sha256"
        private const val KEY_UPDATE_DOWNLOAD_SIZE = "local_android_update_download_size"
        private const val KEY_UPDATE_DOWNLOAD_FILENAME = "local_android_update_download_filename"
        private const val KEY_UPDATE_DOWNLOAD_ENDPOINT = "local_android_update_download_endpoint"
        private const val KEY_UPDATE_DOWNLOAD_URL = "github_android_update_download_url"
        private const val KEY_UPDATE_DOWNLOAD_IN_APP = "local_android_update_download_in_app"
        private const val KEY_CONNECTION_PROFILES = "native_connection_profiles"
        private const val KEY_ACTIVE_CONNECTION_ID = "native_active_connection_id"
        private const val KEY_LEGACY_CONNECTION_ID = "native_legacy_connection_id"
        private const val KEY_MODE = ConnectionChatSelections.GLOBAL_MODE_KEY
        private const val KEY_ACTIVE_THREAD_PREFIX = ConnectionChatSelections.ACTIVE_THREAD_PREFIX
        private const val KEY_FONT_SIZE = "native_chat_font_size"
        private const val KEY_GLOBAL_FONT_ADJUSTMENT = "native_global_font_adjustment"
        private const val KEY_THEME = "native_theme"
        private const val KEY_EXPANDED_SETTINGS_SECTIONS = "native_expanded_settings_sections"
        private const val KEY_CUSTOM_BACKGROUND = "native_custom_background_color"
        private const val KEY_CUSTOM_TEXT = "native_custom_text_color"
        private const val KEY_BACKGROUND_TRANSPARENCY = "native_background_transparency"
        private const val KEY_CUSTOM_BACKGROUND_IMAGE = "native_custom_background_image_uri"
        private const val DEFAULT_CUSTOM_BACKGROUND = "#4B5563"
        private const val DEFAULT_CUSTOM_TEXT = "#F1F5F9"
        private const val PREF_DEFAULT = "composer_default"
        private const val PREF_THREAD_PREFIX = "composer_thread_"
        private const val REQUEST_ATTACH = 4101
        private const val REQUEST_NOTIFICATIONS = 4102
        private const val REQUEST_THEME_BACKGROUND = 4103
        private const val REQUEST_WEB_DOWNLOAD_STORAGE = 4104
        private const val REQUEST_THREAD_EXPORT = 4105
        private const val REQUEST_WORKSPACE_UPLOAD = 4106
        private const val REQUEST_BROWSER_FILE = 4107
        private const val REQUEST_PAIRING_QR = 4108
        private const val REQUEST_PAIRING_QR_IMAGE = 4109
        private const val QR_IMAGE_MAX_DIMENSION = 2048
        private const val MAX_WORKSPACE_UPLOAD_BYTES = 512L * 1024 * 1024
        private const val CHANNEL_ID = "devwisp_native"
        private const val EXTRA_THREAD_ID = "notification_thread_id"
        private const val EXTRA_CONNECTION_ID = "notification_connection_id"
        private const val MATCH = ViewGroup.LayoutParams.MATCH_PARENT
        private const val WRAP = ViewGroup.LayoutParams.WRAP_CONTENT
        private const val KEY_LIGHT_THEME = "native_light_theme"
        private const val KEY_SYSTEM_NOTIFICATIONS_ENABLED = "native_system_notifications_enabled"
        private const val KEY_APP_LANGUAGE = "native_app_language"
        private const val KEY_COMPOSER_SEND_MODE = "native_composer_send_mode"
        private const val KEY_IMMEDIATE_SEND_TIP_SEEN = "native_immediate_send_tip_seen"
        private const val KEY_WORKSPACE_EXPLORER_ROOT = "native_workspace_explorer_root"
        private const val KEY_TERMINAL_HEIGHT_DP = "native_terminal_height_dp"
        private const val TAG_INSET_CONTENT = "inset_content"
        private const val TAG_MESSAGE_TURN_PREFIX = "message_turn:"
        private const val TAG_MESSAGE_DYNAMIC = "message_dynamic"
        private const val DEFAULT_VISIBLE_HISTORY_TURNS = 12
        private const val INITIAL_VISIBLE_HISTORY_TURNS = 6
        private const val OPERATION_LOG_PAGE_SIZE = 50
        private const val MAX_VISIBLE_SIDEBAR_THREADS = 80
        private val OPERATION_PATH_KEYS = setOf(
            "path", "filepath", "file_path", "filename", "target_path", "source_path", "imagepath", "image_path",
        )
        private val SEARCH_COMMAND_PATTERN = Regex("""(?:^|[\s"'|;&])(?:\S*/)?(?:rg|grep|find|fd|ag|ack)(?=$|[\s"';&|])""", RegexOption.IGNORE_CASE)
        private val VIEW_COMMAND_PATTERN = Regex("""(?:^|[\s"'|;&])(?:\S*/)?(?:cat|less|more|head|tail|sed|awk|bat|xxd|file)(?=$|[\s"';&|])""", RegexOption.IGNORE_CASE)
        private val SEARCH_TOOL_PATTERN = Regex("(?:search|find|grep|query)", RegexOption.IGNORE_CASE)
        private val FILE_TOOL_PATTERN = Regex("(?:read|file|directory|folder|list)", RegexOption.IGNORE_CASE)
        private val SKILL_TOOL_PATTERN = Regex("skill", RegexOption.IGNORE_CASE)
        private val CONTROL_CHARACTER_PATTERN = Regex("[\\u0000-\\u001f\\u007f]+")
        private val WHITESPACE_PATTERN = Regex("\\s+")
        private val USER_DOCUMENT_ATTACHMENT_PATTERN = Regex("""\[附件文档：([^\r\n]+)\]\r?\n([\s\S]*?)\r?\n\[/附件文档\]""")
        private val USER_MESSAGE_EXTRA_NEWLINES_PATTERN = Regex("\n{3,}")
        private const val MAX_CACHED_THREADS = 32
        private const val MAX_EAGER_HISTORY_CACHE_BYTES = 1024L * 1024L
        private const val MAX_SINGLE_HISTORY_CACHE_BYTES = 24L * 1024 * 1024
        private const val MAX_TOTAL_HISTORY_CACHE_BYTES = 64L * 1024 * 1024
        private const val MAX_HISTORY_CACHE_JSON_BYTES = 12 * 1024 * 1024
        private const val MAX_HISTORY_CACHE_STRING_CHARS = 3 * 1024 * 1024
        private const val MAX_HISTORY_CACHE_DEPTH = 64
        private const val PIXEL_TEXT_RASTER_SCALE = 0.5f
        private const val MAX_INLINE_IMAGE_BASE64_CHARS = 12 * 1024 * 1024
        private const val MAX_FILE_PREVIEW_BASE64_CHARS = 12 * 1024 * 1024
        private const val MESSAGE_IMAGE_THUMBNAIL_MAX_DIMENSION = 720
        private const val MAX_FULL_IMAGE_PREVIEW_DIMENSION = 2400
        private const val FILE_PREVIEW_SINGLE_PAGE_MAX_LINES = 600
        private const val FILE_PREVIEW_SINGLE_PAGE_MAX_CHARS = 96 * 1024
        private const val FILE_PREVIEW_PAGE_MAX_LINES = 300
        private const val FILE_PREVIEW_PAGE_MAX_CHARS = 48 * 1024
        private const val MAX_DIFF_PREVIEW_LINES = 2500
    }
}


private class TerminalInputSink(
    context: Context,
    private val sendInput: (String) -> Boolean,
) : EditText(context) {
    var hasActiveComposition = false
        private set

    init {
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
        imeOptions = EditorInfo.IME_FLAG_NO_EXTRACT_UI or EditorInfo.IME_FLAG_NO_FULLSCREEN or
            EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING or EditorInfo.IME_ACTION_GO
        isSingleLine = true
        isFocusable = true
        isFocusableInTouchMode = true
        importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
        showSoftInputOnFocus = true
        isCursorVisible = false
        setTextColor(Color.TRANSPARENT)
        setPadding(0, 0, 0, 0)
        background = ColorDrawable(Color.TRANSPARENT)
    }

    override fun onCreateInputConnection(outAttrs: EditorInfo): InputConnection? {
        val base = super.onCreateInputConnection(outAttrs) ?: return null
        outAttrs.inputType = inputType
        outAttrs.imeOptions = imeOptions
        return object : InputConnectionWrapper(base, false) {
            private var composingText = ""

            override fun setComposingText(text: CharSequence?, newCursorPosition: Int): Boolean {
                val handled = super.setComposingText(text, newCursorPosition)
                composingText = text?.toString().orEmpty()
                hasActiveComposition = composingText.isNotEmpty()
                return handled
            }

            override fun commitText(text: CharSequence?, newCursorPosition: Int): Boolean {
                val committed = text?.toString().orEmpty()
                val handled = super.commitText(text, newCursorPosition)
                if (committed.isNotEmpty()) {
                    val terminalText = committed.replace("\r\n", "\n").replace('\n', '\r')
                    sendInput(terminalText)
                    super.deleteSurroundingText(committed.length, 0)
                }
                composingText = ""
                hasActiveComposition = false
                return handled
            }

            override fun finishComposingText(): Boolean {
                val pending = composingText
                val handled = super.finishComposingText()
                if (pending.isNotEmpty()) {
                    sendInput(pending.replace("\r\n", "\n").replace('\n', '\r'))
                    super.deleteSurroundingText(pending.length, 0)
                }
                composingText = ""
                hasActiveComposition = false
                return handled
            }

            override fun deleteSurroundingText(beforeLength: Int, afterLength: Int): Boolean {
                if (composingText.isNotEmpty()) {
                    val handled = super.deleteSurroundingText(beforeLength, afterLength)
                    composingText = super.getTextBeforeCursor(4096, 0)?.toString().orEmpty()
                    return handled
                }
                if (beforeLength > 0) sendInput("\u007f".repeat(beforeLength.coerceAtMost(64)))
                if (afterLength > 0) sendInput("\u001b[3~".repeat(afterLength.coerceAtMost(64)))
                return true
            }

            override fun deleteSurroundingTextInCodePoints(beforeLength: Int, afterLength: Int): Boolean {
                if (composingText.isNotEmpty()) {
                    val handled = super.deleteSurroundingTextInCodePoints(beforeLength, afterLength)
                    composingText = super.getTextBeforeCursor(4096, 0)?.toString().orEmpty()
                    return handled
                }
                if (beforeLength > 0) sendInput("\u007f".repeat(beforeLength.coerceAtMost(64)))
                if (afterLength > 0) sendInput("\u001b[3~".repeat(afterLength.coerceAtMost(64)))
                return true
            }

            override fun sendKeyEvent(event: KeyEvent): Boolean {
                val sequence = terminalSequenceForKey(event) ?: return super.sendKeyEvent(event)
                if (event.action == KeyEvent.ACTION_DOWN) sendInput(sequence)
                return true
            }

            override fun performEditorAction(actionCode: Int): Boolean {
                if (actionCode == EditorInfo.IME_ACTION_GO || actionCode == EditorInfo.IME_ACTION_SEND ||
                    actionCode == EditorInfo.IME_ACTION_DONE
                ) {
                    sendInput("\r")
                    return true
                }
                return super.performEditorAction(actionCode)
            }
        }
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean {
        val sequence = terminalSequenceForKey(event) ?: return super.onKeyDown(keyCode, event)
        sendInput(sequence)
        return true
    }

    override fun onKeyUp(keyCode: Int, event: KeyEvent): Boolean =
        if (terminalSequenceForKey(event) != null) true else super.onKeyUp(keyCode, event)
}

private fun terminalSequenceForKey(event: KeyEvent): String? {
    if (event.isCtrlPressed && event.keyCode in KeyEvent.KEYCODE_A..KeyEvent.KEYCODE_Z) {
        return (event.keyCode - KeyEvent.KEYCODE_A + 1).toChar().toString()
    }
    return when (event.keyCode) {
        KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER -> "\r"
        KeyEvent.KEYCODE_DEL -> if (event.isCtrlPressed) "\u0017" else "\u007f"
        KeyEvent.KEYCODE_FORWARD_DEL -> "\u001b[3~"
        KeyEvent.KEYCODE_TAB -> "\t"
        KeyEvent.KEYCODE_ESCAPE -> "\u001b"
        KeyEvent.KEYCODE_DPAD_UP -> "\u001b[A"
        KeyEvent.KEYCODE_DPAD_DOWN -> "\u001b[B"
        KeyEvent.KEYCODE_DPAD_RIGHT -> "\u001b[C"
        KeyEvent.KEYCODE_DPAD_LEFT -> "\u001b[D"
        KeyEvent.KEYCODE_MOVE_HOME -> "\u001b[H"
        KeyEvent.KEYCODE_MOVE_END -> "\u001b[F"
        KeyEvent.KEYCODE_PAGE_UP -> "\u001b[5~"
        KeyEvent.KEYCODE_PAGE_DOWN -> "\u001b[6~"
        else -> {
            val codePoint = event.unicodeChar
            if (!Character.isValidCodePoint(codePoint) || codePoint == 0) null else String(Character.toChars(codePoint))
        }
    }
}


private class SimpleTextWatcher(private val changed: (String) -> Unit) : android.text.TextWatcher {
    override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
    override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = changed(s?.toString().orEmpty())
    override fun afterTextChanged(s: android.text.Editable?) = Unit
}

private fun InputStream.readAll(): ByteArray {
    val output = ByteArrayOutputStream()
    val buffer = ByteArray(16 * 1024)
    while (true) {
        val count = read(buffer)
        if (count < 0) break
        output.write(buffer, 0, count)
    }
    return output.toByteArray()
}

private fun String.modelLabel(selected: String?): String = if (selected.isNullOrBlank()) "模型" else selected

private fun MainActivity.modelLabel(selected: String?): String {
    if (selected.isNullOrBlank()) return "模型"
    for (index in 0 until models.length()) {
        val model = models.optJSONObject(index) ?: continue
        val id = model.optString("model").ifBlank { model.optString("id") }
        if (id == selected) return model.optString("displayName").ifBlank { selected }
    }
    return selected
}

private fun MainActivity.claudeModelLabel(selected: String?): String = when (selected) {
    "opus" -> "Opus"
    "sonnet" -> "Sonnet"
    "fable" -> "Fable"
    "default", null -> "模型"
    else -> selected
}

private fun MainActivity.effortLabel(selected: String?): String = when (selected) {
    "minimal" -> "Minimal"
    "low" -> "Low"
    "medium" -> "Medium"
    "high" -> "High"
    "xhigh" -> "xhigh"
    "max" -> "Max"
    null, "default" -> "Effort"
    else -> selected
}

private fun MainActivity.approvalLabel(selected: String?): String = when (selected) {
    "untrusted" -> "批准"
    "never" -> "完全访问"
    else -> "请求批准"
}

private fun MainActivity.claudePermissionLabel(selected: String?): String = when (selected) {
    "manual" -> "手动确认"
    "acceptEdits" -> "自动编辑"
    "auto" -> "自动模式"
    "dontAsk" -> "不询问"
    "plan" -> "计划"
    else -> "权限"
}
