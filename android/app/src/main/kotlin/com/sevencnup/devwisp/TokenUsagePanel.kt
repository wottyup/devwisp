package com.sevencnup.devwisp

import android.app.Activity
import android.app.Dialog
import android.graphics.Typeface
import android.os.Build
import android.os.Handler
import android.os.SystemClock
import android.text.SpannableString
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import android.text.style.StyleSpan
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.TextView
import org.json.JSONObject
import java.text.NumberFormat
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/** Compact mobile views over the same ledger and streaming events as the web composer. */
internal class TokenUsagePanel(
    private val activity: Activity,
    private val handler: Handler,
    private val textColor: Int,
    private val mutedColor: Int,
    private val borderColor: Int,
    private val copy: (String) -> String,
    private val label: (String, Int, Int, Boolean) -> TextView,
    private val showDetails: (String, (LinearLayout, Dialog) -> Unit) -> Dialog,
) {
    private data class Context(val endpoint: String, val token: String, val engine: String, val thread: String?)
    private val slots = UsageScope.values().associateWith { TokenUsageSlot() }
    private val views = HashMap<UsageScope, TextView>()
    private var speedView: TextView? = null
    private var context: Context? = null
    @Volatile private var resumed = false
    @Volatile private var closed = false
    private var dayKey = ""
    private var currentRunning = false
    private var nextPoll = 0L
    private val network = Executors.newFixedThreadPool(2)
    private val speedWorker = Executors.newSingleThreadScheduledExecutor()
    private var tokenizer: NativeBpeCounter? = null // Created and used only on speedWorker.
    @Volatile private var session = newSpeedSession()
    private var reading = TokenSpeedReading()
    private var details: Dialog? = null
    private var detailsScope: UsageScope? = null
    private var detailsBody: LinearLayout? = null
    private val tick = object : Runnable {
        override fun run() {
            if (!resumed || closed) return
            checkDay()
            if (SystemClock.elapsedRealtime() >= nextPoll) {
                nextPoll = SystemClock.elapsedRealtime() + 30_000
                refresh()
            }
            render()
            handler.postDelayed(this, 500)
        }
    }
    private val refreshPush = Runnable { if (resumed && !closed) refresh() }
    private var speedTask: java.util.concurrent.ScheduledFuture<*>? = null
    private fun startSpeedSampling() {
        speedTask?.cancel(false)
        speedTask = speedWorker.scheduleWithFixedDelay({
            if (resumed && !closed) {
                val target = session
                val value = target.sample(SystemClock.elapsedRealtime())
                handler.post { if (!closed && resumed && target === session) reading = value }
            }
        }, 200, 200, TimeUnit.MILLISECONDS)
    }
    private fun newSpeedSession() = LiveTokenSpeed { text ->
        val encoder = tokenizer ?: NativeBpeCounter(activity.assets.open(NativeBpeCounter.ASSET_PATH)).also { tokenizer = it }
        encoder.count(text)
    }
    private fun resetSpeed() { session = newSpeedSession(); reading = TokenSpeedReading(); renderSpeed() }
    fun setContext(endpoint: String, token: String, engine: String, thread: String?, running: Boolean) {
        if (closed) return
        val next = Context(endpoint, token, engine, thread)
        val old = context
        val wasRunning = currentRunning
        currentRunning = running
        if (next != old) {
            context = next
            details?.dismiss()
            if (old?.endpoint != endpoint || old?.token != token) slots.values.forEach { it.clear() }
            else slots.getValue(UsageScope.CHAT).clear()
            resetSpeed()
            nextPoll = 0
            if (resumed) { refresh(); nextPoll = SystemClock.elapsedRealtime() + 30_000 }
        }
        if (next == old && wasRunning && !running) resetSpeed()
        render()
    }
    fun resume() {
        if (closed) return
        resumed = true; resetSpeed(); nextPoll = 0
        startSpeedSampling()
        handler.removeCallbacks(tick); handler.post(tick)
    }
    fun pause() {
        resumed = false
        speedTask?.cancel(false); speedTask = null
        handler.removeCallbacks(tick); handler.removeCallbacks(refreshPush)
        resetSpeed()
    }
    fun disconnected() { resetSpeed(); nextPoll = 0 }
    fun close() {
        closed = true; pause(); details?.dismiss()
        network.shutdownNow(); speedWorker.shutdownNow()
    }
    private fun checkDay() {
        val next = UsagePeriod.today(System.currentTimeMillis()).dayKey
        if (next != dayKey) { dayKey = next; slots.getValue(UsageScope.TODAY).clear(); fetch(UsageScope.TODAY) }
    }
    fun composerRow(): View {
        val content = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            addView(metric(UsageScope.CHAT, compact = true).apply { setSingleLine(true); ellipsize = null },
                LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT))
            addView(View(activity), LinearLayout.LayoutParams(0, 0, 1f))
            addView(speedMetric().apply { setSingleLine(true); ellipsize = null },
                LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                    leftMargin = dp(12)
                })
        }
        return HorizontalScrollView(activity).apply {
            isFillViewport = true
            isHorizontalScrollBarEnabled = false
            overScrollMode = View.OVER_SCROLL_NEVER
            addView(content, FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT))
        }
    }
    fun sidebarRow(): View = row(listOf(metric(UsageScope.TODAY), metric(UsageScope.TOTAL))).apply {
        setPadding(dp(4), dp(4), dp(4), 0)
    }
    private fun row(children: List<View>) = LinearLayout(activity).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        children.forEachIndexed { index, child ->
            addView(child, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                if (index == 0) rightMargin = dp(6) else leftMargin = dp(6)
            })
        }
    }
    private fun metric(scope: UsageScope, compact: Boolean = false): TextView = metricView(compact).apply {
        views[scope] = this
        setOnClickListener { openDetails(scope) }
    }
    private fun speedMetric(): TextView = metricView(compact = true).apply {
        speedView = this
        gravity = Gravity.END or Gravity.CENTER_VERTICAL
        setOnClickListener {
            showDetails("实时速度") { body, _ ->
                body.addView(label(copy(SPEED_DESCRIPTION), 13, textColor, false))
            }
        }
    }
    private fun metricView(compact: Boolean = false) = label("", 11, mutedColor, false).apply {
        minimumHeight = dp(if (compact) 20 else 44)
        includeFontPadding = !compact
        val verticalPadding = dp(if (compact) 1 else 3)
        setPadding(dp(4), verticalPadding, dp(4), verticalPadding)
        gravity = Gravity.CENTER_VERTICAL
        isFocusable = true
        isClickable = true
    }
    private fun setMetric(view: TextView?, title: String, value: String, description: String, inline: Boolean = false) {
        view ?: return
        val caption = copy(title)
        val separator = if (inline) "  " else "\n"
        val text = "$caption$separator$value"
        if (view.text.toString() != text) view.text = SpannableString(text).apply {
            setSpan(ForegroundColorSpan(textColor), caption.length + separator.length, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            setSpan(StyleSpan(Typeface.BOLD), caption.length + separator.length, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
        view.contentDescription = "$caption: $description. ${copy("点击查看明细")}"
    }
    private fun render() {
        for ((scope, view) in views) {
            val slot = slots.getValue(scope)
            val value = slot.data?.total
            val partial = slot.data?.partial == true
            val display = LocalTokenUsage.formatCount(value) + if (partial && value != null) "*" else ""
            setMetric(view, if (scope == UsageScope.CHAT) "当前对话 Token" else scope.title, display,
                (value?.let { NumberFormat.getIntegerInstance().format(it) } ?: copy("暂无用量数据")) +
                    if (partial) ". ${copy("部分请求未报告用量")}" else "", inline = scope == UsageScope.CHAT)
        }
        renderSpeed()
    }
    private fun renderSpeed() {
        val r = reading
        val value = when {
            !r.active -> if (currentRunning) copy("思考中") else "0 tokens/s"
            r.phase == "tools" -> copy("工具执行中")
            r.phase == "thinking" && !r.observed -> copy("思考中")
            r.failed -> copy("暂不可用")
            r.rate == null -> copy("采样中")
            else -> {
                val prefix = if (r.phase == "thinking") copy(if (r.summary) "思考摘要" else "思考") + " " else ""
                prefix + (if (r.rate > 0) "≈ " else "") + String.format(Locale.getDefault(), "%.1f", r.rate) + " tokens/s"
            }
        }
        setMetric(speedView, "实时速度", value, value, inline = true)
    }
    private fun refresh() { for (scope in UsageScope.values()) fetch(scope) }
    private fun fetch(scope: UsageScope) {
        val requestContext = context ?: return
        if (!resumed || closed || requestContext.token.isBlank() || scope == UsageScope.CHAT && requestContext.thread.isNullOrBlank()) return
        val slot = slots.getValue(scope)
        if (slot.loading) return
        slot.loading = true; slot.error = false
        if (detailsScope == scope) renderDetails(scope)
        val epoch = slot.epoch
        val requestedDay = UsagePeriod.today(System.currentTimeMillis()).dayKey
        val path = LocalTokenUsage.path(scope, requestContext.engine, requestContext.thread, System.currentTimeMillis())
        network.execute {
            val result = runCatching {
                val raw = RemoteApi(requestContext.endpoint, requestContext.token).get(path)
                TokenUsageSnapshot.parse(raw, requestContext.thread.takeIf { scope == UsageScope.CHAT })
                    ?: error("Usage scope is not supported")
            }
            handler.post {
                if (closed || slot.epoch != epoch || context?.endpoint != requestContext.endpoint || context?.token != requestContext.token) return@post
                if (scope == UsageScope.TODAY && requestedDay != UsagePeriod.today(System.currentTimeMillis()).dayKey) {
                    slot.clear(); checkDay(); return@post
                }
                slot.loading = false
                val data = result.getOrNull()
                if (data != null) slot.accept(data, epoch)
                slot.error = result.isFailure
                render(); if (detailsScope == scope) renderDetails(scope)
            }
        }
    }
    fun observe(method: String, params: JSONObject, routedThreadId: String? = null, routedTurnId: String? = null) {
        val current = context ?: return
        if (!resumed || closed) return
        if (method == "usage/local/updated") {
            if (params.optString("threadId") == current.thread && params.optString("engine") == current.engine) {
                val slot = slots.getValue(UsageScope.CHAT)
                val data = TokenUsageSnapshot.parse(params, current.thread)
                if (data != null && data.revision > (slot.data?.revision ?: -1)) {
                    slot.accept(data.copy(enabledAt = slot.data?.enabledAt))
                    render()
                }
            }
            // Bursts share one trailing refresh; aggregate requests never run on the speed timer.
            if (!handler.hasCallbacks(refreshPush)) handler.postDelayed(refreshPush, 1500)
            return
        }
        if (method == "turn/started" || method == "turn/completed") {
            if (!handler.hasCallbacks(refreshPush)) handler.postDelayed(refreshPush, 500)
        }
        val turn = params.optJSONObject("turn")
        val explicitThreadId = params.optString("threadId").takeIf { it.isNotBlank() && it != "null" }
            ?: turn?.optString("threadId")?.takeIf { it.isNotBlank() && it != "null" }
        val thread = explicitThreadId ?: routedThreadId
        if (thread.isNullOrBlank() || thread != current.thread) return
        val explicitTurnId = params.optString("turnId").takeIf { it.isNotBlank() && it != "null" }
            ?: turn?.optString("id")?.takeIf { it.isNotBlank() && it != "null" }
        val turnId = explicitTurnId ?: routedTurnId
        if (turnId.isNullOrBlank()) return
        if (method !in SPEED_METHODS) return
        val target = session
        val at = SystemClock.elapsedRealtime()
        val speedParams = if (explicitThreadId != null && explicitTurnId != null) params else JSONObject(params.toString()).apply {
            if (explicitThreadId == null) put("threadId", thread)
            if (explicitTurnId == null) put("turnId", turnId)
        }
        speedWorker.executeIfRunning { target.observe(method, speedParams, at) }
    }
    private fun openDetails(scope: UsageScope) {
        details?.dismiss(); detailsScope = scope
        details = showDetails(scope.title) { body, _ -> detailsBody = body; renderDetails(scope) }
        details?.setOnDismissListener { details = null; detailsScope = null; detailsBody = null }
        fetch(scope)
    }
    private fun renderDetails(scope: UsageScope) {
        val body = detailsBody ?: return
        body.removeAllViews()
        val slot = slots.getValue(scope)
        val snapshot = slot.data
        fun note(text: String) {
            body.addView(label(text, 12, mutedColor, false).apply {
                setPadding(0, dp(4), 0, dp(4))
                setTextIsSelectable(true)
            }, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
        }
        fun heading(text: String, topSpacing: Int = 0) {
            body.addView(label(text, DETAILS_TITLE_SIZE, textColor, true).apply {
                setPadding(0, 0, 0, dp(8))
                setTextIsSelectable(true)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) isAccessibilityHeading = true
            }, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                topMargin = dp(topSpacing)
            })
        }
        fun divider() {
            body.addView(View(activity).apply {
                setBackgroundColor(borderColor)
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            }, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(1)).apply {
                topMargin = dp(16)
                bottomMargin = dp(12)
            })
        }
        note(copy(when {
            scope == UsageScope.CHAT && context?.thread == null -> "选择对话后查看用量"
            slot.error -> "读取失败，点击用量可重试"
            snapshot == null && slot.loading -> "正在读取用量…"
            snapshot == null -> "暂无用量数据"
            else -> "仅统计电脑端启用记录后上报的用量；未上报的数据以 — 显示。"
        }))
        if (snapshot == null) return
        if (snapshot.partial) note(copy("统计尚不完整，包含正在进行或未完整上报的请求。"))
        val names = listOf("总计", "输入", "输出", "缓存读取", "缓存写入", "思考 Token")
        val numberFormat = NumberFormat.getIntegerInstance()
        fun rows(counters: Map<String, Long?>, empty: Boolean = false) {
            TokenUsageSnapshot.counters.forEachIndexed { index, key ->
                val value = if (empty) 0L else counters[key]
                val total = index == 0
                body.addView(LinearLayout(activity).apply {
                    orientation = LinearLayout.HORIZONTAL
                    isBaselineAligned = false
                    setPadding(0, dp(4), 0, dp(4))
                    addView(label(copy(names[index]), 13, if (total) textColor else mutedColor, total).apply {
                        setTextIsSelectable(true)
                    }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                        marginEnd = dp(12)
                    })
                    addView(label(value?.let(numberFormat::format) ?: "—", 13, textColor, total).apply {
                        gravity = Gravity.END
                        textDirection = View.TEXT_DIRECTION_LTR
                        fontFeatureSettings = "tnum"
                        setTextIsSelectable(true)
                    }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
                }, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
            }
        }
        rows(snapshot.totals, snapshot.empty)
        if (snapshot.hasUnattributedUsage) note(copy("部分已上报用量没有有效模型名称，仍包含在总计中。"))
        note(copy("思考 Token 可能已包含在输出或总计中，请勿重复相加。"))
        snapshot.enabledAt?.let { note(copy("开始记录") + "  " + java.text.DateFormat.getDateTimeInstance().format(java.util.Date(it))) }
        if (snapshot.models.isNotEmpty()) {
            divider()
            heading(copy("模型明细"))
            snapshot.models.forEachIndexed { index, (model, counters) ->
                if (index > 0) divider()
                heading(model, topSpacing = if (index == 0) 8 else 0)
                rows(counters)
            }
        }
    }
    private fun dp(value: Int) = (value * activity.resources.displayMetrics.density + .5f).toInt()
    private fun java.util.concurrent.ExecutorService.executeIfRunning(block: () -> Unit) {
        if (!isShutdown) try { execute(block) } catch (_: java.util.concurrent.RejectedExecutionException) { }
    }
    companion object {
        const val DETAILS_TITLE_SIZE = 16
        const val SPEED_DESCRIPTION = "按最近 3 秒收到的正文或公开思考增量进行 BPE 分词估算，每 0.5 秒更新。≈ 表示本地估算，可能与模型分词器不同；网络缓冲会影响速度。工具参数与历史消息不计入，隐藏思考无法测量，估算不会计入 Token 用量。"
        private val SPEED_METHODS = setOf("turn/started", "turn/completed", "item/started", "item/completed",
            "item/agentMessage/delta", "item/reasoning/textDelta", "item/reasoning/summaryTextDelta", "reasoning/summaryTextDelta", "usage/speed/delta", "usage/speed/phase")
    }
}
