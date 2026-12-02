package com.sevencnup.devwisp

import org.json.JSONObject
import org.json.JSONArray

internal data class CodexApprovalRequest(
    val key: String, val requestId: Any, val params: JSONObject,
    val method: String = "item/commandExecution/requestApproval",
    val approvalScope: JSONObject? = null,
) {
    val threadId: String? get() = sequenceOf(params.opt("threadId"), params.opt("thread_id"),
        params.optJSONObject("thread")?.opt("id"), params.optJSONObject("turn")?.opt("threadId"))
        .filterIsInstance<String>().firstOrNull { it.isNotBlank() }
    fun belongsTo(thread: String?, engine: String): Boolean =
        engine == "codex" && thread != null && threadId == thread && ChatEngines.fromThreadId(thread) == "codex"
    val fingerprint: String get() = "$key:$method:${canonical(params)}"

    private fun canonical(value: Any?): String = when (value) {
        is JSONObject -> value.keys().asSequence().toList().sorted().joinToString(",", "{", "}") {
            JSONObject.quote(it) + ":" + canonical(value.opt(it))
        }
        is JSONArray -> (0 until value.length()).joinToString(",", "[", "]") { canonical(value.opt(it)) }
        is String -> JSONObject.quote(value)
        else -> value?.toString() ?: "null"
    }
}

/** Main-thread inbox. Sending a socket frame is not confirmation from the computer. */
internal class CodexApprovalInbox {
    private data class Entry(val request: CodexApprovalRequest, var attempt: Long? = null,
                             var failed: Boolean = false, val draft: JSONObject = JSONObject())
    private val entries = linkedMapOf<String, Entry>()
    private val resolved = linkedSetOf<String>()
    private var nextAttempt = 0L
    private data class CachedDraft(val requestKey: String, val draft: JSONObject)
    private val reconnectDrafts = linkedMapOf<String, CachedDraft>()

    fun pending(): List<CodexApprovalRequest> = entries.values.map { it.request }
    fun forThread(threadId: String?, engine: String): List<CodexApprovalRequest> =
        pending().filter { it.belongsTo(threadId, engine) }
    fun isCurrent(request: CodexApprovalRequest): Boolean = entries[request.key]?.request === request
    fun draft(request: CodexApprovalRequest): JSONObject? = entries[request.key]?.takeIf { it.request === request }?.draft
    fun isSubmitting(key: String): Boolean = entries[key]?.attempt != null
    fun hasFailed(key: String): Boolean = entries[key]?.failed == true

    fun receive(event: JSONObject): Boolean {
        if (event.optString("method") !in METHODS) return false
        val id = event.opt("request_id") ?: return false
        val key = key(id) ?: return false
        if (key in resolved || key in entries) return false
        val request = CodexApprovalRequest(key, id, event.optJSONObject("params") ?: JSONObject(),
            event.getString("method"), event.optJSONObject("approvalScope"))
        entries[key] = Entry(request, draft = reconnectDrafts.remove(request.fingerprint)?.draft ?: JSONObject())
        return true
    }

    fun beginDecision(request: CodexApprovalRequest, threadId: String?, engine: String): Long? {
        if (!request.belongsTo(threadId, engine)) return null
        val entry = entries[request.key] ?: return null
        if (entry.request !== request || entry.attempt != null) return null
        val attempt = ++nextAttempt
        entry.attempt = attempt
        entry.failed = false
        return attempt
    }

    fun failDecision(key: String, attempt: Long): Boolean {
        val entry = entries[key] ?: return false
        if (entry.attempt != attempt) return false
        entry.attempt = null
        entry.failed = true
        return true
    }

    fun failSubmitting(): Boolean {
        var changed = false
        entries.values.forEach { entry ->
            if (entry.attempt != null) {
                entry.attempt = null
                entry.failed = true
                changed = true
            }
        }
        return changed
    }

    fun resolve(id: Any?): Boolean {
        val key = key(id) ?: return false
        reconnectDrafts.entries.removeAll { it.value.requestKey == key }
        resolved.add(key)
        if (resolved.size > 512) resolved.remove(resolved.first())
        return entries.remove(key) != null
    }

    /** A new socket receives a fresh server snapshot, and the runtime can reuse request IDs. */
    fun clear(preserveDrafts: Boolean = false) {
        if (preserveDrafts) {
            entries.values.forEach { reconnectDrafts[it.request.fingerprint] = CachedDraft(it.request.key, it.draft) }
            while (reconnectDrafts.size > 64) reconnectDrafts.remove(reconnectDrafts.keys.first())
        } else reconnectDrafts.clear()
        entries.clear()
        resolved.clear()
    }

    /** The computer can restart its Codex runtime without replacing the phone's socket. */
    fun forgetResolved() { resolved.clear() }

    companion object {
        private val METHODS = setOf("item/commandExecution/requestApproval", "item/fileChange/requestApproval",
            "execCommandApproval", "applyPatchApproval", CodexRequestForms.TOOL_QUESTIONS, CodexRequestForms.MCP)
        private fun key(id: Any?): String? = when (id) {
            is String -> "s:$id"
            is Int, is Long -> "n:$id"
            else -> null
        }
    }
}
