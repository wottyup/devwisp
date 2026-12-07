package com.sevencnup.devwisp

import android.graphics.Color
import android.graphics.Rect
import android.graphics.Typeface
import android.os.SystemClock
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewTreeObserver
import android.webkit.WebResourceRequest
import android.webkit.WebResourceError
import android.webkit.WebResourceResponse
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.util.Locale
import kotlin.math.abs

/** One native message card; only the visible diagram uses a local, isolated WebView. */
internal class MermaidDiagram(
    private val ui: NativeChatUi,
    private val source: String,
    private val copyAction: (String, String, String) -> View,
) : LinearLayout(ui.context) {
    private val preview = FrameLayout(ui.context)
    private val notice = ui.label("正在生成图表…", 12, ui.MUTED)
    private val sourceScroll: ScrollView
    private val toggle: TextView
    private var showSource = false
    private var failed = false
    private var web: DiagramWebView? = null
    private var generation = 0
    private var activationScheduled = false
    private var releaseScheduled = false
    private val activation = Runnable {
        activationScheduled = false
        if (isDiagramVisible() && !showSource && !failed && web == null) startRenderer()
    }
    private val release = Runnable {
        releaseScheduled = false
        if (!isDiagramVisible()) destroyRenderer()
    }
    private val visibilityChanged = ViewTreeObserver.OnScrollChangedListener { updateVisibility() }
    private val layoutChanged = ViewTreeObserver.OnGlobalLayoutListener { updateVisibility() }

    init {
        orientation = VERTICAL
        background = ui.rounded(ui.PANEL_INSET, ui.dp(if (ui.retroTheme) 4 else 8), ui.BORDER, ui.dp(1))
        val header = LinearLayout(ui.context).apply {
            orientation = HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(ui.dp(10), 0, ui.dp(5), 0)
        }
        header.addView(ui.label("Mermaid", 12, ui.TEXT, true, translateUi = false), LayoutParams(0, ui.dp(40), 1f).apply { gravity = Gravity.CENTER_VERTICAL })
        toggle = ui.label("查看源码", 11, ui.MUTED).apply {
            gravity = Gravity.CENTER
            setPadding(ui.dp(6), 0, ui.dp(6), 0)
            minimumHeight = ui.dp(40)
            isClickable = true
            isFocusable = true
            setOnClickListener {
                showSource = !showSource
                updateContent()
            }
        }
        header.addView(toggle, LayoutParams(WRAP, ui.dp(40)))
        header.addView(copyAction("复制源码", "源码", source), LayoutParams(WRAP, ui.dp(40)))
        addView(header, LayoutParams(MATCH, WRAP))
        addView(View(ui.context).apply { setBackgroundColor(ui.BORDER) }, LayoutParams(MATCH, ui.dp(1)))
        notice.setPadding(ui.dp(12), ui.dp(14), ui.dp(12), ui.dp(14))
        preview.addView(notice, FrameLayout.LayoutParams(MATCH, WRAP))
        addView(preview, LayoutParams(MATCH, ui.dp(160)))

        val code = ui.label(source, 12, ui.TEXT, translateUi = false, pixelize = false).apply {
            typeface = Typeface.MONOSPACE
            setTextIsSelectable(true)
            setHorizontallyScrolling(true)
            setPadding(ui.dp(12), ui.dp(12), ui.dp(12), ui.dp(12))
        }
        val horizontal = HorizontalScrollView(ui.context).apply {
            isHorizontalScrollBarEnabled = true
            addView(code, FrameLayout.LayoutParams(WRAP, WRAP))
        }
        sourceScroll = object : ScrollView(ui.context) {
            override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
                val limit = ui.dp(240)
                val available = MeasureSpec.getSize(heightMeasureSpec)
                val height = if (MeasureSpec.getMode(heightMeasureSpec) == MeasureSpec.UNSPECIFIED) limit else minOf(limit, available)
                super.onMeasure(widthMeasureSpec, MeasureSpec.makeMeasureSpec(height, MeasureSpec.AT_MOST))
            }
        }.apply {
            isVerticalScrollBarEnabled = true
            addView(horizontal, FrameLayout.LayoutParams(MATCH, WRAP))
            visibility = GONE
        }
        addView(sourceScroll, LayoutParams(MATCH, WRAP))
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        viewTreeObserver.addOnScrollChangedListener(visibilityChanged)
        viewTreeObserver.addOnGlobalLayoutListener(layoutChanged)
        post { updateVisibility() }
    }

    override fun onDetachedFromWindow() {
        if (viewTreeObserver.isAlive) {
            viewTreeObserver.removeOnScrollChangedListener(visibilityChanged)
            viewTreeObserver.removeOnGlobalLayoutListener(layoutChanged)
        }
        removeCallbacks(activation); removeCallbacks(release)
        activationScheduled = false; releaseScheduled = false
        destroyRenderer()
        super.onDetachedFromWindow()
    }

    private fun isDiagramVisible(): Boolean {
        val visible = Rect()
        return isAttachedToWindow && isShown && preview.visibility == VISIBLE &&
            preview.getGlobalVisibleRect(visible) && visible.height() >= ui.dp(16)
    }

    private fun updateVisibility() {
        if (!isAttachedToWindow) return
        if (!showSource && !failed && isDiagramVisible()) {
            if (releaseScheduled) { removeCallbacks(release); releaseScheduled = false }
            if (web == null && !activationScheduled) {
                activationScheduled = true
                postDelayed(activation, 350)
            }
        } else {
            if (activationScheduled) { removeCallbacks(activation); activationScheduled = false }
            if (web != null && !releaseScheduled) {
                releaseScheduled = true
                postDelayed(release, 1200)
            }
        }
    }

    private fun updateContent() {
        toggle.text = ui.tr(if (showSource) "查看图表" else "查看源码")
        sourceScroll.visibility = if (showSource) VISIBLE else GONE
        preview.visibility = if (showSource) GONE else VISIBLE
        if (showSource) {
            removeCallbacks(activation); activationScheduled = false
            destroyRenderer()
        } else {
            notice.text = ui.tr("正在生成图表…")
            updateVisibility()
        }
    }

    private fun fail() {
        failed = true
        destroyRenderer()
        notice.text = ui.tr("图表暂时无法显示，已保留源码。")
        notice.visibility = VISIBLE
        preview.visibility = VISIBLE
        preview.layoutParams = (preview.layoutParams as LayoutParams).apply { height = WRAP }
        toggle.visibility = GONE
        sourceScroll.visibility = VISIBLE
        showSource = true
    }

    private fun color(value: Int) = String.format(Locale.ROOT, "#%02x%02x%02x", Color.red(value), Color.green(value), Color.blue(value))

    private fun startRenderer() {
        val current = try { DiagramWebView(ui) } catch (_: Exception) { fail(); return }
        val currentGeneration = ++generation
        web = current
        current.setBackgroundColor(Color.TRANSPARENT)
        current.contentDescription = ui.tr("Mermaid 图表，支持缩放和拖动")
        current.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse {
                val uri = request.url
                val file = if (uri.scheme == "https" && uri.host == "devwisp-mermaid.invalid" && uri.query == null) {
                    when (uri.path) {
                        "/index.html" -> "index.html"
                        "/renderer.js" -> "renderer.js"
                        "/mermaid.min.js" -> "mermaid.min.js"
                        else -> null
                    }
                } else null
                if (file != null) {
                    val input = runCatching { ui.context.assets.open("mermaid/$file") }.getOrNull()
                    if (input != null) return WebResourceResponse(if (file.endsWith(".html")) "text/html" else "text/javascript", "utf-8", input)
                }
                return WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", emptyMap(), ByteArrayInputStream(ByteArray(0)))
            }
            override fun onPageFinished(view: WebView, url: String) {
                if (web !== current || generation != currentGeneration || url != PAGE_URL) return
                val args = JSONObject().put("source", source).put("background", color(ui.PANEL_INSET)).put("foreground", color(ui.TEXT))
                current.evaluateJavascript("window.devwispRenderMermaid && window.devwispRenderMermaid($args)", null)
                poll(current, currentGeneration, SystemClock.uptimeMillis() + 20_000)
            }
            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame && web === current && generation == currentGeneration) fail()
            }
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                if (web === current && generation == currentGeneration) fail()
                return true
            }
        }
        preview.addView(current, 0, FrameLayout.LayoutParams(MATCH, MATCH))
        notice.visibility = VISIBLE
        current.loadUrl(PAGE_URL)
    }

    private fun poll(current: DiagramWebView, expected: Int, deadline: Long) {
        if (web !== current || generation != expected || !isAttachedToWindow) return
        current.evaluateJavascript("window.devwispMermaidResult || null") { value ->
            if (web !== current || generation != expected || !isAttachedToWindow) return@evaluateJavascript
            val result = runCatching { JSONObject(value) }.getOrNull()
            when (result?.optString("status")) {
                "success" -> {
                    val height = result.optInt("height", 136).coerceIn(100, 5000)
                    preview.layoutParams = (preview.layoutParams as LayoutParams).apply { this.height = ui.dp((height + 24).coerceIn(150, 340)) }
                    notice.visibility = GONE
                }
                "error" -> fail()
                else -> if (SystemClock.uptimeMillis() >= deadline) fail() else current.postDelayed({ poll(current, expected, deadline) }, 120)
            }
        }
    }

    private fun destroyRenderer() {
        ++generation
        web?.let {
            preview.removeView(it)
            it.stopLoading()
            it.destroy()
        }
        web = null
        if (!failed) notice.visibility = VISIBLE
    }

    private companion object {
        const val MATCH = LayoutParams.MATCH_PARENT
        const val WRAP = LayoutParams.WRAP_CONTENT
        const val PAGE_URL = "https://devwisp-mermaid.invalid/index.html"
    }
}

/** Let a diagram consume a drag only while it can scroll in that direction. */
private class DiagramWebView(private val ui: NativeChatUi) : WebView(ui.context) {
    private val slop = ViewConfiguration.get(ui.context).scaledTouchSlop
    private var startX = 0f
    private var startY = 0f

    init {
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = false
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        settings.setSupportZoom(true)
        settings.builtInZoomControls = true
        settings.displayZoomControls = false
        settings.useWideViewPort = true
        isHorizontalScrollBarEnabled = true
        isVerticalScrollBarEnabled = true
        overScrollMode = View.OVER_SCROLL_NEVER
    }

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                startX = event.x; startY = event.y
                parent?.requestDisallowInterceptTouchEvent(true)
            }
            MotionEvent.ACTION_POINTER_DOWN -> parent?.requestDisallowInterceptTouchEvent(true)
            MotionEvent.ACTION_MOVE -> {
                if (event.pointerCount > 1) parent?.requestDisallowInterceptTouchEvent(true)
                else {
                    val dx = event.x - startX; val dy = event.y - startY
                    if (abs(dx) > slop || abs(dy) > slop) {
                        val canConsume = if (abs(dx) > abs(dy)) canScrollHorizontally(if (dx > 0) -1 else 1)
                            else canScrollVertically(if (dy > 0) -1 else 1)
                        parent?.requestDisallowInterceptTouchEvent(canConsume)
                    }
                }
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> parent?.requestDisallowInterceptTouchEvent(false)
        }
        return super.dispatchTouchEvent(event)
    }
}
