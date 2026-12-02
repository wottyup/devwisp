package com.sevencnup.devwisp

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ThreadFileChangesTest {
    private val threadId = "antigravity:chat"
    private val turnId = "turn-1"
    private val diff = "--- a/test.txt\n+++ b/test.txt\n@@ -1 +1 @@\n-old\n+new\n"

    private fun changes(path: String = "test.txt", patch: String = diff) = JSONArray().put(
        JSONObject().put("path", path).put("kind", "update").put("diff", patch))

    private fun item(files: JSONArray = changes(), status: String = "inProgress", id: String = "workspace-change-$turnId") =
        JSONObject().put("id", id).put("type", "fileChange").put("status", status).put("changes", files)

    private fun patch(files: JSONArray = changes(), id: String = "workspace-change-$turnId") =
        JSONObject().put("threadId", threadId).put("turnId", turnId).put("itemId", id).put("changes", files)

    private fun history(vararg items: JSONObject, id: String = threadId, turn: String = turnId): JSONObject =
        JSONObject().put("id", id).put("turns", JSONArray().put(JSONObject().put("id", turn)
            .put("items", JSONArray(items.toList()))))

    private fun entries(state: ThreadFileChanges, thread: JSONObject? = null, id: String = threadId, turn: String = turnId) =
        state.entries(id, turn, thread?.optJSONArray("turns")?.optJSONObject(0), thread)

    @Test fun nativeAntigravityPatchIsVisibleBeforeHistoryArrives() {
        val state = ThreadFileChanges()
        assertTrue(state.observe("item/fileChange/patchUpdated", threadId, turnId, patch()))
        val file = entries(state, history()).single()
        assertEquals("test.txt", file.path)
        assertEquals(diff, file.diff)
        assertEquals(1, file.additions)
        assertEquals(1, file.deletions)
        assertTrue(file.lineStatsKnown)
        assertFalse(state.reconcileHistory(history(), state.revision))
        assertEquals(file, entries(state, history()).single())
    }

    @Test fun repeatedSnapshotsDoNotAccumulateAndNewSnapshotReplacesSameItem() {
        val state = ThreadFileChanges()
        state.observe("item/fileChange/patchUpdated", threadId, turnId, patch())
        val revision = state.revision
        assertFalse(state.observe("item/fileChange/patchUpdated", threadId, turnId, patch()))
        assertEquals(revision, state.revision)
        val finalDiff = diff.replace("@@ -1 +1 @@", "@@ -1 +1,2 @@").replace("+new\n", "+final\n+second\n")
        state.observe("item/fileChange/patchUpdated", threadId, turnId, patch(changes(patch = finalDiff)))
        val file = entries(state, history(item())).single()
        assertEquals(2, file.additions)
        assertEquals(1, file.deletions)
        assertFalse(file.diff.contains("+new"))
    }

    @Test fun matchingHistoryRetiresOverlayWithoutDoubleCounting() {
        val state = ThreadFileChanges()
        state.observe("item/fileChange/patchUpdated", threadId, turnId, patch())
        val thread = history(item())
        assertEquals(1, entries(state, thread).single().additions)
        assertTrue(state.reconcileHistory(thread, state.revision))
        assertEquals(1, entries(state, thread).single().additions)
        assertFalse(state.reconcileHistory(thread, state.revision))
    }

    @Test fun finalEmptySnapshotRemovesRevertedFilesEvenWhileHistoryLags() {
        val state = ThreadFileChanges()
        state.observe("item/fileChange/patchUpdated", threadId, turnId, patch())
        assertTrue(state.observe("item/completed", threadId, turnId,
            JSONObject().put("item", item(JSONArray(), "completed"))))
        val oldHistory = history(item())
        assertTrue(entries(state, oldHistory).isEmpty())
        assertFalse(state.reconcileHistory(oldHistory, state.revision))
        assertTrue(entries(state, oldHistory).isEmpty())
        val finalHistory = history(item(JSONArray(), "completed"))
        assertTrue(state.reconcileHistory(finalHistory, state.revision))
        assertTrue(entries(state, finalHistory).isEmpty())
    }

    @Test fun readStartedBeforeNewerPatchCannotEraseIt() {
        val state = ThreadFileChanges()
        val readRevision = state.revision
        state.observe("item/fileChange/patchUpdated", threadId, turnId, patch())
        val stale = history(item(JSONArray(), "completed"))
        assertFalse(state.reconcileHistory(stale, readRevision))
        assertEquals("test.txt", entries(state, stale).single().path)
        assertTrue(state.reconcileHistory(stale, state.revision))
        assertTrue(entries(state, stale).isEmpty())
    }

    @Test fun finalHistoryReplacesLiveSnapshotIncludingDifferentPaths() {
        val state = ThreadFileChanges()
        state.observe("item/fileChange/patchUpdated", threadId, turnId, patch())
        val final = history(item(changes("from-command.txt"), "completed"))
        assertTrue(state.reconcileHistory(final, state.revision))
        assertEquals(listOf("from-command.txt"), entries(state, final).map { it.path })
    }

    @Test fun completedLiveSnapshotSurvivesIncompleteHistoryAndLatePatch() {
        val state = ThreadFileChanges()
        state.observe("item/completed", threadId, turnId, JSONObject().put("item", item(status = "completed")))
        val older = history(item(changes("old.txt")))
        assertFalse(state.reconcileHistory(older, state.revision))
        assertFalse(state.observe("item/fileChange/patchUpdated", threadId, turnId, patch(changes("late.txt"))))
        assertEquals("test.txt", entries(state, older).single().path)
    }

    @Test fun workspaceCompletionEventReplacesPatchAndCanClearIt() {
        val state = ThreadFileChanges()
        state.observe("item/fileChange/patchUpdated", threadId, turnId, patch())
        assertTrue(state.observe("turn/workspaceChanges", threadId, turnId, patch(JSONArray())))
        assertTrue(entries(state).isEmpty())
        assertFalse(state.observe("item/fileChange/patchUpdated", threadId, turnId, patch()))
    }

    @Test fun startedAndCompletedNativeItemsShareStateAndCompletionCanSupplyStatus() {
        val state = ThreadFileChanges()
        val native = item(id = "native-edit")
        state.observe("item/started", threadId, turnId, JSONObject().put("item", native))
        assertEquals(1, entries(state).size)
        native.remove("status")
        assertTrue(state.observe("item/completed", threadId, turnId, JSONObject().put("item", native)))
        assertFalse(state.observe("item/started", threadId, turnId,
            JSONObject().put("item", item(id = "native-edit"))))
    }

    @Test fun realPathOnlyEditsRemainVisibleWithoutInventedDiffOrLineCounts() {
        val state = ThreadFileChanges()
        state.observe("item/fileChange/patchUpdated", threadId, turnId,
            patch(JSONArray().put(JSONObject().put("path", "saved.txt").put("kind", "update"))))
        val file = entries(state).single()
        assertEquals("saved.txt", file.path)
        assertEquals("", file.diff)
        assertEquals(0, file.additions)
        assertFalse(file.lineStatsKnown)
    }

    @Test fun readToolsAssistantTextAndMissingIdentityNeverBecomeEdits() {
        val state = ThreadFileChanges()
        for (type in listOf("mcpToolCall", "agentMessage", "commandExecution")) {
            val tool = item().put("type", type).put("nativeKind", "read").put("text", "Edited test.txt")
            assertFalse(state.observe("item/completed", threadId, turnId, JSONObject().put("item", tool)))
        }
        assertFalse(state.observe("item/agentMessage/delta", threadId, turnId, patch()))
        assertFalse(state.observe("item/fileChange/patchUpdated", null, turnId, patch()))
        assertFalse(state.observe("item/fileChange/patchUpdated", threadId, "", patch()))
        assertFalse(state.observe("item/fileChange/patchUpdated", threadId, turnId, JSONObject()))
        assertTrue(entries(state).isEmpty())
    }

    @Test fun separateNativeEditsAccumulateButWorkspaceOverlapIsNotCountedTwice() {
        val native1 = item(id = "edit-1")
        val native2 = item(id = "edit-2")
        val workspace = item(changes().put(JSONObject().put("path", "command.txt").put("diff", diff)), "completed")
        val thread = history(native1, native2, workspace)
        val files = FileChanges.merge(FileChanges.history(turnId, thread.getJSONArray("turns").getJSONObject(0), thread))
        assertEquals(2, files.size)
        assertEquals(2, files.first { it.path == "test.txt" }.additions)
        assertEquals(1, files.first { it.path == "command.txt" }.additions)
    }

    @Test fun workspaceDiffEnrichesPathOnlyNativeEditWithoutDuplicatingFile() {
        val native = item(JSONArray().put("test.txt"), id = "native-edit")
        val thread = history(native, item(status = "completed"))
        val file = entries(ThreadFileChanges(), thread).single()
        assertEquals(1, file.additions)
        assertEquals(diff, file.diff)
        assertTrue(file.lineStatsKnown)
    }

    @Test fun workspaceDiffAlsoEnrichesNativeCountsWithoutAPatch() {
        val native = item(JSONArray().put(JSONObject().put("path", "test.txt").put("additions", 1).put("deletions", 1)),
            id = "native-edit")
        val file = entries(ThreadFileChanges(), history(native, item(status = "completed"))).single()
        assertEquals(1, file.additions)
        assertEquals(diff, file.diff)
    }

    @Test fun repeatedHistoricalItemIdsUseLatestSnapshot() {
        val thread = history(item(), item(changes("final.txt"), "completed"))
        assertEquals(listOf("final.txt"), entries(ThreadFileChanges(), thread).map { it.path })
    }

    @Test fun sharedHistoricalPayloadWorksForEveryEngine() {
        for (id in listOf("codex-chat", "claude:chat", "deepseek:chat", threadId)) {
            val thread = history(item(status = "completed"), id = id)
            assertEquals("test.txt", entries(ThreadFileChanges(), thread, id).single().path)
        }
    }

    @Test fun legacyAndCurrentWorkspacePayloadsRestoreAfterReconnect() {
        val shapes = listOf(
            "devwispWorkspaceChanges" to JSONObject().put(turnId, changes()),
            "devwispWorkspaceChanges" to JSONObject().put(turnId, JSONObject().put("changes", changes())),
            "devwispWorkspaceChanges" to JSONObject().put("turnId", turnId).put("changes", changes()),
            "codexRemoteWorkspaceChanges" to JSONObject().put(turnId, changes()))
        for ((key, workspace) in shapes) {
            val thread = history().put(key, workspace)
            assertEquals(diff, entries(ThreadFileChanges(), thread).single().diff)
            assertTrue(entries(ThreadFileChanges(), thread, turn = "other-turn").isEmpty())
        }
    }

    @Test fun sameTurnIdInDifferentChatsIsIsolated() {
        val state = ThreadFileChanges()
        state.observe("item/fileChange/patchUpdated", threadId, turnId, patch())
        state.observe("item/fileChange/patchUpdated", "codex-chat", turnId, patch(changes("codex.txt")))
        state.reconcileHistory(history(item(JSONArray(), "completed"), id = "codex-chat"), state.revision)
        assertTrue(entries(state, id = "codex-chat").isEmpty())
        assertEquals("test.txt", entries(state).single().path)
    }

    @Test fun overlayIsBoundedAndConnectionResetClearsAllThreads() {
        val state = ThreadFileChanges(maximumTurns = 2)
        for (turn in listOf("first", "second", "third"))
            state.observe("item/fileChange/patchUpdated", threadId, turn, patch())
        assertTrue(entries(state, turn = "first").isEmpty())
        assertEquals(1, entries(state, turn = "second").size)
        val revision = state.revision
        state.clear()
        assertTrue(state.revision > revision)
        assertTrue(entries(state, turn = "third").isEmpty())
    }

    @Test fun aliasesMapPayloadsAndStructuredKindsKeepValidPaths() {
        for (alias in listOf("path", "filePath", "filename", "move_path", "movePath")) {
            val file = FileChanges.parse(JSONObject().put(alias, "source.kt").put("kind", JSONObject().put("type", "update"))
                .put("unifiedDiff", diff)).single()
            assertEquals("source.kt", file.path)
            assertEquals("update", file.kind)
            assertEquals(1, file.additions)
        }
        val mapped = FileChanges.parse(JSONObject().put("source.kt", JSONObject().put("patch", diff)))
        assertEquals("source.kt", mapped.single().path)
    }

    @Test fun malformedPathsAreRejectedRatherThanTurnedIntoFieldNames() {
        for (path in listOf(JSONObject.NULL, 123, "", "bad\npath"))
            assertTrue(FileChanges.parse(JSONObject().put("path", path).put("diff", diff)).isEmpty())
        assertTrue(FileChanges.parse(JSONArray().put(JSONObject.NULL).put(2).put("\u0000bad")).isEmpty())
        assertNull(FileChanges.item(item(JSONArray(), id = "native-edit"), "fallback"))
        assertNull(FileChanges.item(JSONObject().put("id", "workspace-change-x").put("type", "fileChange"), "fallback"))
    }

    @Test fun unifiedHunkCountsIncludeContentBeginningWithHeaderMarkers() {
        val patch = "--- a/source\n+++ b/source\n@@ -1,2 +1,2 @@\n---old content\n-old\n+++new content\n+new\n"
        val file = FileChanges.parse(JSONObject().put("path", "source").put("diff", patch)
            .put("additions", 999).put("deletions", 999)).single()
        assertEquals(2, file.additions)
        assertEquals(2, file.deletions)
    }

    @Test fun addedFileContentBecomesReviewableUnifiedDiff() {
        val file = FileChanges.parse(JSONObject().put("path", "new.txt").put("kind", JSONObject().put("type", "add"))
            .put("diff", "one\ntwo\n")).single()
        assertEquals(2, file.additions)
        assertEquals(0, file.deletions)
        assertTrue(file.diff.contains("@@ -0,0 +1,2 @@\n+one\n+two\n"))
    }

    @Test fun emptyAndWhitespaceOnlyAddedFilesKeepTheirRealContent() {
        for ((content, count) in listOf("" to 0, " \r\n\t\r\n" to 2)) {
            val file = FileChanges.parse(JSONObject().put("path", "new.txt").put("kind", "created-file")
                .put("diff", content)).single()
            assertEquals(count, file.additions)
            assertTrue(file.lineStatsKnown)
            assertTrue(file.diff.startsWith("--- /dev/null\n"))
        }
    }

    @Test fun headersAndTrailingMetadataOutsideHunksAreNotLineChanges() {
        val patch = diff + "--- a/another.txt\n+++ b/another.txt\n+not a hunk\n"
        val file = FileChanges.parse(JSONObject().put("path", "test.txt").put("diff", patch)).single()
        assertEquals(1, file.additions)
        assertEquals(1, file.deletions)
        assertFalse(FileChanges.parse(JSONObject().put("path", "test.txt").put("diff", "@@ invalid\n+text")).single().lineStatsKnown)
    }

    @Test fun explicitCountsAreBoundedAndPlainTextIsNotInventedAsAPatch() {
        val file = FileChanges.parse(JSONObject().put("path", "large.bin").put("additions", Long.MAX_VALUE)
            .put("deletions", -3).put("diff", "File updated successfully")).single()
        assertEquals(Int.MAX_VALUE, file.additions)
        assertEquals(0, file.deletions)
        assertEquals("", file.diff)
        assertTrue(file.lineStatsKnown)
    }
}
