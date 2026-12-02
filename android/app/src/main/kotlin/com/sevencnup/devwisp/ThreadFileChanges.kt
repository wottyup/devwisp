package com.sevencnup.devwisp

import org.json.JSONArray
import org.json.JSONObject

internal data class FileChangeEntry(val path: String, val additions: Int = 0, val deletions: Int = 0,
    val kind: String = "", val diff: String = "", val lineStatsKnown: Boolean = false)
internal data class ThreadFileChange(val id: String, val files: List<FileChangeEntry>, val completed: Boolean)

/** Common normalized edit evidence for all engines; read/tool paths are not edit evidence. */
internal object FileChanges {
    private val hunkHeader = Regex("^@@ -(\\d+)(?:,(\\d+))? \\+(\\d+)(?:,(\\d+))? @@")
    private val addedKinds = setOf("add", "added", "addition", "addedfile", "create", "created", "creation", "createdfile", "new", "newfile")
    private fun text(value: JSONObject, vararg keys: String): String = keys.asSequence()
        .mapNotNull { value.opt(it) as? String }.firstOrNull { it.isNotBlank() }.orEmpty()
    private fun type(value: String) = value.replace("-", "").replace("_", "").lowercase()

    fun parse(value: Any?): List<FileChangeEntry> {
        val raw = mutableListOf<Any?>()
        when (value) {
            is JSONArray -> for (i in 0 until value.length()) raw += value.opt(i)
            is JSONObject -> {
                if (listOf("path", "filePath", "filename", "move_path", "movePath").any { value.has(it) }) raw += value
                else for (path in value.keys()) {
                    val detail = value.optJSONObject(path)
                    raw += JSONObject(detail?.toString() ?: "{}").apply { if (!has("path")) put("path", path) }
                }
            }
            is String -> raw += value
        }
        return raw.mapNotNull { entry ->
            if (entry is String) return@mapNotNull entry.takeIf { it.isNotBlank() && it.none { c -> c.code < 32 } }?.let(::FileChangeEntry)
            val item = entry as? JSONObject ?: return@mapNotNull null
            val path = text(item, "path", "filePath", "filename", "move_path", "movePath")
                .takeIf { it.isNotBlank() && it.none { c -> c.code < 32 } } ?: return@mapNotNull null
            val kind = item.optJSONObject("kind")?.let { text(it, "type") } ?: text(item, "kind", "type")
            val rawDiff = listOf("diff", "patch", "unified_diff", "unifiedDiff").asSequence()
                .mapNotNull { item.opt(it) as? String }.firstOrNull()
            var diff = rawDiff.orEmpty()
            var counts = diffCounts(diff)
            if (counts == null && rawDiff != null && kind.lowercase().filter { it in 'a'..'z' } in addedKinds) {
                val content = diff.replace("\r\n", "\n").replace('\r', '\n')
                val lines = if (content.isEmpty()) emptyList() else content.removeSuffix("\n").split('\n')
                val range = if (lines.isEmpty()) "0,0" else "1,${lines.size}"
                diff = "--- /dev/null\n+++ b/$path\n@@ -0,0 +$range @@\n" + lines.joinToString("\n") { "+$it" } + "\n"
                counts = lines.size to 0
            }
            fun count(key: String) = (item.opt(key) as? Number)?.toDouble()
                ?.takeIf { it.isFinite() }?.coerceIn(0.0, Int.MAX_VALUE.toDouble())?.toInt()
            val additions = counts?.first ?: count("additions") ?: 0
            val deletions = counts?.second ?: count("deletions") ?: 0
            FileChangeEntry(path, additions, deletions, kind, if (counts != null) diff else "",
                counts != null || count("additions") != null && count("deletions") != null)
        }
    }

    private fun diffCounts(diff: String): Pair<Int, Int>? {
        var seenHunk = false
        var oldRemaining = 0L
        var newRemaining = 0L
        var additions = 0
        var deletions = 0
        for (line in diff.lineSequence()) {
            val header = hunkHeader.find(line)
            if (header != null) {
                seenHunk = true
                oldRemaining = header.groupValues[2].ifBlank { "1" }.toLongOrNull() ?: 0
                newRemaining = header.groupValues[4].ifBlank { "1" }.toLongOrNull() ?: 0
            } else when {
                line.startsWith('+') && newRemaining > 0 -> { additions++; newRemaining-- }
                line.startsWith('-') && oldRemaining > 0 -> { deletions++; oldRemaining-- }
                line.startsWith(' ') && oldRemaining > 0 && newRemaining > 0 -> { oldRemaining--; newRemaining-- }
            }
        }
        return if (seenHunk) additions to deletions else null
    }

    fun item(value: JSONObject, fallbackId: String): ThreadFileChange? {
        if (type(value.optString("type")) != "filechange" || !value.has("changes")) return null
        val id = text(value, "id").ifBlank { fallbackId }
        val files = parse(value.opt("changes"))
        val emptySnapshot = id.startsWith("workspace-change-") && value.optJSONArray("changes")?.length() == 0
        if (files.isEmpty() && !emptySnapshot) return null
        return ThreadFileChange(id, files, type(value.optString("status")) in setOf("completed", "complete"))
    }

    fun history(turnId: String, turn: JSONObject?, thread: JSONObject?): List<ThreadFileChange> {
        val items = linkedMapOf<String, ThreadFileChange>()
        val raw = turn?.optJSONArray("items") ?: JSONArray()
        for (i in 0 until raw.length()) raw.optJSONObject(i)?.let { value ->
            item(value, "history-file-$i")?.let { items[it.id] = it }
        }
        val workspace = thread?.optJSONObject("devwispWorkspaceChanges")
            ?: thread?.optJSONObject("codexRemoteWorkspaceChanges")
        val value = if (workspace?.optString("turnId") == turnId && workspace.has("changes")) workspace.opt("changes")
            else workspace?.opt(turnId)?.let { if (it is JSONObject && it.has("changes")) it.opt("changes") else it }
        if (value != null) item(JSONObject().put("id", "workspace-change-$turnId").put("type", "fileChange")
            .put("status", "completed").put("changes", value), "workspace-change-$turnId")?.let { items[it.id] = it }
        return items.values.toList()
    }

    fun merge(items: List<ThreadFileChange>): List<FileChangeEntry> {
        val unique = linkedMapOf<String, ThreadFileChange>()
        items.forEach { unique[it.id] = it }
        val merged = linkedMapOf<String, FileChangeEntry>()
        fun native(incoming: FileChangeEntry) {
            val previous = merged[incoming.path]
            merged[incoming.path] = if (previous == null) incoming else previous.copy(
                additions = (previous.additions.toLong() + incoming.additions).coerceAtMost(Int.MAX_VALUE.toLong()).toInt(),
                deletions = (previous.deletions.toLong() + incoming.deletions).coerceAtMost(Int.MAX_VALUE.toLong()).toInt(),
                kind = incoming.kind.ifBlank { previous.kind },
                diff = listOf(previous.diff, incoming.diff).filter { it.isNotBlank() }.distinct().joinToString("\n\n"),
                lineStatsKnown = previous.lineStatsKnown && incoming.lineStatsKnown)
        }
        unique.values.filter { !it.id.startsWith("workspace-change-") }.forEach { it.files.forEach(::native) }
        unique.values.filter { it.id.startsWith("workspace-change-") }.forEach { snapshot ->
            snapshot.files.forEach { incoming ->
                val previous = merged[incoming.path]
                merged[incoming.path] = when {
                    previous == null -> incoming
                    previous.diff.isEmpty() && incoming.diff.isNotEmpty() || !previous.lineStatsKnown && incoming.lineStatsKnown ->
                        incoming.copy(kind = previous.kind.ifBlank { incoming.kind })
                    else -> previous.copy(kind = previous.kind.ifBlank { incoming.kind })
                }
            }
        }
        return merged.values.toList()
    }
}

/** Main-thread overlay bridges live edits to history, including final empty snapshots. */
internal class ThreadFileChanges(private val maximumTurns: Int = 128) {
    private data class Key(val thread: String, val turn: String)
    private data class Update(val change: ThreadFileChange, val revision: Long)
    private val turns = linkedMapOf<Key, LinkedHashMap<String, Update>>()
    var revision = 0L
        private set

    fun clear() { turns.clear(); revision++ }

    fun observe(method: String, threadId: String?, turnId: String?, params: JSONObject): Boolean {
        if (threadId.isNullOrBlank() || turnId.isNullOrBlank()) return false
        val item = when (method) {
            "item/started", "item/completed" -> {
                val item = params.optJSONObject("item") ?: return false
                if (method == "item/completed" && item.optString("status").isBlank())
                    JSONObject(item.toString()).put("status", "completed") else item
            }
            "item/fileChange/patchUpdated", "turn/workspaceChanges" -> {
                if (!params.has("changes")) return false
                JSONObject().put("id", (params.opt("itemId") as? String)?.takeIf { it.isNotBlank() } ?: "workspace-change-$turnId")
                    .put("type", "fileChange").put("status", if (method == "turn/workspaceChanges") "completed" else "inProgress")
                    .put("changes", params.opt("changes"))
            }
            else -> return false
        }
        val change = FileChanges.item(item, "workspace-change-$turnId") ?: return false
        val updates = turns.getOrPut(Key(threadId, turnId)) { linkedMapOf() }
        val previous = updates[change.id]?.change
        if (previous == change || previous?.completed == true && !change.completed) return false
        updates[change.id] = Update(change, ++revision)
        while (turns.size > maximumTurns) turns.remove(turns.keys.first())
        return true
    }

    fun entries(threadId: String, turnId: String, turn: JSONObject?, thread: JSONObject?): List<FileChangeEntry> =
        FileChanges.merge(FileChanges.history(turnId, turn, thread) +
            turns[Key(threadId, turnId)]?.values.orEmpty().map { it.change })

    fun reconcileHistory(thread: JSONObject, readRevision: Long): Boolean {
        val threadId = (thread.opt("id") as? String) ?: return false
        val raw = thread.optJSONArray("turns") ?: return false
        var changed = false
        for (i in 0 until raw.length()) {
            val turn = raw.optJSONObject(i) ?: continue
            val turnId = (turn.opt("id") as? String) ?: continue
            val key = Key(threadId, turnId)
            val updates = turns[key] ?: continue
            for (history in FileChanges.history(turnId, turn, thread)) {
                val update = updates[history.id] ?: continue
                if (update.revision <= readRevision && (history == update.change || history.completed || !update.change.completed)) {
                    updates.remove(history.id)
                    changed = true
                }
            }
            if (updates.isEmpty()) turns.remove(key)
        }
        return changed
    }
}
