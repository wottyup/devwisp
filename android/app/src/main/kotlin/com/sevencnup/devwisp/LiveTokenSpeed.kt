package com.sevencnup.devwisp

import org.json.JSONObject
import java.util.ArrayDeque

internal class RollingTokenSpeed {
    private var started: Long? = null
    private val counts = HashMap<String, Long>()
    private val points = ArrayDeque<Pair<Long, Long>>()
    fun begin(at: Long) { if (started == null) started = at }
    fun observe(item: String, count: Long, at: Long) {
        begin(at)
        points.addLast(at to (count - (counts.put(item, count) ?: 0)))
        prune(at)
    }
    private fun prune(now: Long) { while (points.isNotEmpty() && points.first.first <= now - 3000) points.removeFirst() }
    fun rate(now: Long): Double? {
        val start = started ?: return null
        if (now - start < 500) return null
        prune(now)
        return points.filter { it.first <= now }.sumOf { it.second }.coerceAtLeast(0) * 1000.0 / minOf(3000, now - start)
    }
}

internal data class TokenSpeedReading(val active: Boolean = false, val phase: String = "thinking",
    val rate: Double? = null, val summary: Boolean = false, val observed: Boolean = false, val failed: Boolean = false)

/** Owned by one serial background executor; only actual deltas enter the counters. */
internal class LiveTokenSpeed(private val count: (String) -> Int) {
    private class Item(val counter: StreamingBpeCounter) { var pending = ""; var at = 0L }
    private class Lane {
        val meter = RollingTokenSpeed()
        val items = LinkedHashMap<String, Item>()
        var received = false
    }
    private var turnId: String? = null
    private val completed = LinkedHashSet<String>()
    private var phase = "thinking"
    private var lanes = HashMap<String, Lane>()
    private val tools = HashSet<String>()
    private var failed = false
    private fun reset(turn: String?) {
        turnId = turn; phase = "thinking"; lanes.clear(); tools.clear(); failed = false
    }
    private fun setPhase(value: String) { if (phase != value) { phase = value; lanes.clear() } }
    fun observe(method: String, params: JSONObject, at: Long) {
        val turn = params.optString("turnId").ifBlank { params.optJSONObject("turn")?.optString("id").orEmpty() }
        if (turn.isBlank()) return
        if (method == "turn/completed") {
            if (params.optBoolean("stale")) return
            completed.add(turn)
            if (completed.size > 64) completed.remove(completed.first())
            if (turnId == turn) reset(null)
            return
        }
        if (turn in completed) return
        val kind = when (method) {
            "item/agentMessage/delta" -> "body"
            "item/reasoning/textDelta" -> "reasoning"
            "item/reasoning/summaryTextDelta", "reasoning/summaryTextDelta" -> "summary"
            "usage/speed/delta" -> params.optString("kind", "body")
            else -> null
        }
        val phaseEvent = method in listOf("item/started", "item/completed", "usage/speed/phase")
        if (method != "turn/started" && kind == null && !phaseEvent) return
        val item = params.optJSONObject("item")
        val type = item?.optString("type").orEmpty().replace("-", "").replace("_", "").lowercase()
        val isTool = type in setOf("commandexecution", "filechange", "mcptoolcall", "dynamictoolcall", "collabagenttoolcall", "websearch")
        val nextPhase = if (method == "usage/speed/phase") params.optString("phase") else when {
            type == "reasoning" -> "thinking"; isTool -> "tools"; else -> ""
        }
        val started = method == "item/started" || params.optString("status") == "started"
        val itemId = params.optString("itemId").ifBlank { item?.optString("id").orEmpty() }
        if (phaseEvent && (nextPhase !in listOf("thinking", "tools") || itemId.isBlank() || nextPhase == "thinking" && !started)) return
        val delta = params.optString("delta")
        if (kind != null && (kind !in listOf("body", "reasoning", "summary") || delta.isEmpty() || itemId.isBlank())) return
        if (turnId != turn) reset(turn)
        if (phaseEvent) {
            if (nextPhase == "tools") {
                if (started) { tools.add(itemId); setPhase("tools") }
                else if (tools.remove(itemId) && tools.isEmpty() && phase == "tools") setPhase("thinking")
            } else setPhase("thinking")
            return
        }
        if (kind == null) return
        setPhase(if (kind == "body") "responding" else "thinking")
        val lane = lanes.getOrPut(kind) { Lane() }
        lane.received = true; lane.meter.begin(at)
        val key = "$itemId:${params.opt("summaryIndex")}:${params.opt("contentIndex")}"
        if (key !in lane.items && lane.items.size >= 128) { failed = true; return }
        val stream = lane.items.getOrPut(key) { Item(StreamingBpeCounter(count)) }
        if (stream.pending.length + delta.length > 262_144) { failed = true; return }
        stream.pending += delta; stream.at = at
    }
    fun sample(now: Long): TokenSpeedReading {
        if (turnId == null) return TokenSpeedReading()
        try {
            for (lane in lanes.values) for ((key, stream) in lane.items) if (stream.pending.isNotEmpty()) {
                val delta = stream.pending; stream.pending = ""
                lane.meter.observe(key, stream.counter.append(delta), stream.at)
            }
        } catch (_: Exception) { failed = true }
        val kind = if (phase == "responding") "body" else if (lanes["reasoning"]?.received == true) "reasoning" else "summary"
        val lane = lanes[kind]
        return TokenSpeedReading(true, phase, if (failed || phase == "tools") null else lane?.meter?.rate(now),
            kind == "summary" && lane?.received == true, lane?.received == true, failed)
    }
}
