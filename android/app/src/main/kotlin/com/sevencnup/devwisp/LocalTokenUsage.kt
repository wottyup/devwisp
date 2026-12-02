package com.sevencnup.devwisp

import org.json.JSONObject
import java.net.URLEncoder
import java.time.Instant
import java.time.ZoneId
import java.text.NumberFormat
import java.util.Locale

internal enum class UsageScope(val title: String) { CHAT("当前对话"), TODAY("今日用量"), TOTAL("累计用量") }

internal data class UsagePeriod(val since: Long, val until: Long, val offsetMinutes: Int) {
    val dayKey: String get() = "$since:$offsetMinutes"
    companion object {
        fun today(now: Long, zone: ZoneId = ZoneId.systemDefault()): UsagePeriod {
            val local = Instant.ofEpochMilli(now).atZone(zone)
            return UsagePeriod(local.toLocalDate().atStartOfDay(zone).toInstant().toEpochMilli(), now + 1,
                -local.offset.totalSeconds / 60)
        }
    }
}

internal data class TokenUsageSnapshot(
    val revision: Long, val threadId: String?, val totals: Map<String, Long?>,
    val models: List<Pair<String, Map<String, Long?>>>, val enabledAt: Long?,
    val hasUnattributedUsage: Boolean = false,
) {
    val empty: Boolean get() = totals["turns"] == 0L
    val partial: Boolean get() = listOf("missingTurns", "partialTurns", "activeTurns").any { (totals[it] ?: 0) > 0 }
    val total: Long? get() = if (empty) 0 else totals["totalTokens"]
    companion object {
        val counters = listOf("totalTokens", "inputTokens", "outputTokens", "cacheReadTokens", "cacheWriteTokens", "reasoningTokens")
        private val fields = counters + listOf("turns", "reportedTurns", "missingTurns", "partialTurns", "activeTurns")
        private val placeholderModels = setOf("", "null", "default", "unknown", "<synthetic>")
        fun count(value: Any?): Long? = (value as? Number)?.toDouble()?.takeIf {
            it.isFinite() && it >= 0 && it <= 9_007_199_254_740_991.0 && it == kotlin.math.floor(it)
        }?.toLong()
        private fun counts(value: JSONObject): Map<String, Long?> = fields.associateWith { count(value.opt(it)) }
        fun parse(value: JSONObject, expectedThread: String? = null): TokenUsageSnapshot? {
            val threadId = value.optString("threadId").takeIf { it.isNotBlank() && it != "null" }
            if (expectedThread != null && expectedThread != threadId) return null
            val totals = value.optJSONObject("totals") ?: return null
            if (count(totals.opt("turns")) == null) return null
            val models = value.optJSONArray("models")
            var hasUnattributedUsage = false
            val modelDetails = (0 until (models?.length() ?: 0)).mapNotNull { index ->
                val row = models?.optJSONObject(index) ?: return@mapNotNull null
                val name = (row.opt("model") as? String)?.trim().orEmpty()
                val usage = counts(row)
                if (name.lowercase(Locale.ROOT) in placeholderModels) {
                    if (counters.any { (usage[it] ?: 0L) > 0L }) hasUnattributedUsage = true
                    null
                } else name to usage
            }
            return TokenUsageSnapshot(count(value.opt("revision")) ?: -1, threadId, counts(totals),
                modelDetails, count(value.opt("enabledAt")), hasUnattributedUsage)
        }
    }
}

/** Each view scope has its own epoch; old connections and HTTP snapshots cannot replace newer data. */
internal class TokenUsageSlot {
    var epoch = 0L
        private set
    var data: TokenUsageSnapshot? = null
        private set
    var loading = false
    var error = false
    fun clear() { epoch++; data = null; loading = false; error = false }
    fun accept(snapshot: TokenUsageSnapshot, expectedEpoch: Long = epoch): Boolean {
        if (expectedEpoch != epoch || snapshot.revision < (data?.revision ?: -1)) return false
        data = snapshot
        return true
    }
}

internal object LocalTokenUsage {
    fun path(scope: UsageScope, engine: String, threadId: String?, now: Long,
             zone: ZoneId = ZoneId.systemDefault()): String {
        val period = UsagePeriod.today(now, zone)
        val query = linkedMapOf("since" to if (scope == UsageScope.TODAY) period.since.toString() else "0",
            "until" to period.until.toString(), "offset_minutes" to period.offsetMinutes.toString(), "offset" to "0", "limit" to "1")
        if (scope == UsageScope.CHAT) { query["engine"] = engine; query["thread_id"] = threadId.orEmpty() }
        return "/api/v1/codex/usage/local?" + query.entries.joinToString("&") { (key, value) ->
            "$key=${URLEncoder.encode(value, "UTF-8")}" }
    }
    fun formatCount(value: Long?): String = value?.let { NumberFormat.getIntegerInstance().format(it) } ?: "—"
}
