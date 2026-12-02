package com.sevencnup.devwisp

import android.os.Build
import android.view.Gravity
import android.view.View
import android.widget.ImageView
import android.widget.LinearLayout
import java.util.Locale

/** Existing Harness usage details, independent of message-list scrolling and chat lifecycle. */
internal class HarnessTurnDetails(private val ui: NativeChatUi) : NativeChatUi by ui {
    fun create(key: String, metrics: HarnessRunMetrics, expandedHarnessMetricsIds: MutableSet<String>, locale: Locale,
        onToggle: (View, () -> Unit) -> Unit): LinearLayout {
        val container = LinearLayout(ui.context).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(3), 0, dp(3), 0) }
        val header = LinearLayout(ui.context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            minimumHeight = dp(40)
            isFocusable = true
            setPadding(0, dp(3), dp(5), dp(3))
        }
        val arrow = ImageView(ui.context).apply { imageTintList = retroIconTint(MUTED) }
        header.addView(arrow, LinearLayout.LayoutParams(dp(14), dp(14)).apply { rightMargin = dp(4) })
        header.addView(label("运行详情", 11, MUTED, true), LinearLayout.LayoutParams(WRAP, WRAP))
        container.addView(header, LinearLayout.LayoutParams(WRAP, WRAP))
        var details: LinearLayout? = null
        fun refreshDetails() {
            val expanded = key in expandedHarnessMetricsIds
            arrow.setPixelAwareImageResource(iconResource(if (expanded) "chevron_up" else "chevron_right"))
            header.contentDescription = "${tr("运行详情")}，${tr(if (expanded) "收起" else "展开")}"
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) header.stateDescription = tr(if (expanded) "已展开" else "已收起")
            if (expanded && details == null) {
                val body = LinearLayout(ui.context).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(6), 0, dp(3), dp(5)) }
                fun line(text: String, color: Int = SUBTLE) {
                    body.addView(label(text, 11, color, translateUi = false).apply {
                        setPadding(0, dp(2), 0, dp(2))
                        setHorizontallyScrolling(false)
                    }, LinearLayout.LayoutParams(MATCH, WRAP))
                }
                line(tr(HarnessRunMetrics.phaseLabels.getValue(metrics.phase)))
                when (metrics.continuity) {
                    "reused" -> line(tr("进程已复用"), MUTED)
                    "restored" -> line(tr("进程已重建"), MUTED)
                }
                val numbers = java.text.NumberFormat.getIntegerInstance(locale)
                HarnessRunMetrics.usageLabels.forEach { (name, title) ->
                    metrics.usage[name]?.let { line("${tr(title)}  ${numbers.format(it)}") }
                }
                if (metrics.usage.isNotEmpty()) {
                    if (metrics.usagePartial) line(tr("部分请求未报告用量"), MUTED)
                    line(tr("主 Agent 本轮已报告的用量；子任务单独统计。思考 Token 已包含在输出中。"), MUTED)
                }
                metrics.pressureTokens?.let { pressure ->
                    val capacity = metrics.contextWindow?.takeIf { it > 0 }?.let {
                        " / ${numbers.format(it)} (${metrics.contextPercent}%)"
                    }.orEmpty()
                    line("${tr("最近请求上下文")}  ${numbers.format(pressure)}$capacity Token")
                }
                details = body
                container.addView(body, LinearLayout.LayoutParams(MATCH, WRAP))
            }
            details?.visibility = if (expanded) View.VISIBLE else View.GONE
        }
        header.setOnClickListener {
            onToggle(header) {
                if (!expandedHarnessMetricsIds.add(key)) expandedHarnessMetricsIds.remove(key)
                refreshDetails()
            }
        }
        refreshDetails()
        return container
    }
}
