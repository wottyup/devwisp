package com.sevencnup.devwisp

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class CodexApprovalsTest {
    private fun request(id: Any = 1, command: String = "node --check tests/example.mjs") = JSONObject()
        .put("method", "item/commandExecution/requestApproval").put("request_id", id)
        .put("params", JSONObject().put("command", command).put("threadId", "chat"))

    @Test fun sendWaitsForAcknowledgementAndReplayCannotUnlockAnotherDecision() {
        val inbox = CodexApprovalInbox()
        assertTrue(inbox.receive(request()))
        val original = inbox.pending().single()
        assertNotNull(inbox.beginDecision(original, "chat", "codex"))
        assertFalse(inbox.receive(request()))
        assertSame(original, inbox.pending().single())
        assertTrue(inbox.isSubmitting(original.key))
        assertNull(inbox.beginDecision(original, "chat", "codex"))
        assertTrue(inbox.resolve(1L))
        assertTrue(inbox.pending().isEmpty())
        assertFalse(inbox.receive(request()))
    }

    @Test fun identicalCommandsWithDifferentIdsStillNeedSeparateApproval() {
        val inbox = CodexApprovalInbox()
        inbox.receive(request(1)); inbox.receive(request(2))
        assertEquals(2, inbox.pending().size)
        val second = inbox.pending()[1]
        inbox.beginDecision(second, "chat", "codex")
        assertTrue(inbox.resolve(1))
        assertSame(second, inbox.pending().single())
        assertTrue(inbox.isSubmitting(second.key))
    }

    @Test fun deliveryFailureKeepsTheRequestAndAnOldTimeoutCannotCancelARetry() {
        val inbox = CodexApprovalInbox()
        inbox.receive(request())
        val current = inbox.pending().single()
        val first = inbox.beginDecision(current, "chat", "codex")!!
        assertTrue(inbox.failDecision(current.key, first))
        assertSame(current, inbox.pending().single())
        assertTrue(inbox.hasFailed(current.key))
        val retry = inbox.beginDecision(current, "chat", "codex")!!
        assertFalse(inbox.hasFailed(current.key))
        assertFalse(inbox.failDecision(current.key, first))
        assertTrue(inbox.isSubmitting(current.key))
        assertTrue(inbox.failDecision(current.key, retry))
    }

    @Test fun disconnectOrServerErrorReleasesOnlySubmittedRequestsForManualRetry() {
        val inbox = CodexApprovalInbox()
        inbox.receive(request(1)); inbox.receive(request(2))
        val submitted = inbox.pending()[0]
        val untouched = inbox.pending()[1]
        inbox.beginDecision(submitted, "chat", "codex")
        assertTrue(inbox.failSubmitting())
        assertTrue(inbox.hasFailed(submitted.key))
        assertFalse(inbox.hasFailed(untouched.key))
        assertFalse(inbox.isSubmitting(submitted.key))
        assertEquals(2, inbox.pending().size)
        assertFalse(inbox.failSubmitting())
    }

    @Test fun reconnectAcceptsReusedIdsButNotAnOldCardOrOldCallback() {
        val inbox = CodexApprovalInbox()
        inbox.receive(request())
        val old = inbox.pending().single()
        val oldAttempt = inbox.beginDecision(old, "chat", "codex")!!
        inbox.resolve(1)
        inbox.clear()
        assertTrue(inbox.receive(request(1, "different command")))
        val current = inbox.pending().single()
        assertNull(inbox.beginDecision(old, "chat", "codex"))
        val currentAttempt = inbox.beginDecision(current, "chat", "codex")!!
        assertNotEquals(oldAttempt, currentAttempt)
        assertFalse(inbox.failDecision(current.key, oldAttempt))
        assertTrue(inbox.isSubmitting(current.key))
    }

    @Test fun numericAndStringIdsAreNotInterchangeable() {
        val inbox = CodexApprovalInbox()
        inbox.receive(request(1)); inbox.receive(request("1"))
        inbox.resolve(1L)
        assertEquals("1", inbox.pending().single().requestId)
        inbox.resolve("1")
        assertTrue(inbox.pending().isEmpty())
    }

    @Test fun resolvedEventBeforeDelayedReplayPreventsResurrection() {
        val inbox = CodexApprovalInbox()
        assertFalse(inbox.resolve(7))
        assertFalse(inbox.receive(request(7)))
        assertTrue(inbox.pending().isEmpty())
        inbox.clear()
        assertTrue(inbox.receive(request(7)))
    }

    @Test fun nativeQuestionsAreKeptWithTheirTypeAndMalformedIdsAreRejected() {
        val inbox = CodexApprovalInbox()
        assertTrue(inbox.receive(request().put("method", "item/tool/requestUserInput")))
        assertEquals(CodexRequestForms.TOOL_QUESTIONS, inbox.pending().single().method)
        assertFalse(inbox.receive(request(true)))
        assertFalse(inbox.receive(request(1.5)))
        assertFalse(inbox.receive(request().put("request_id", JSONObject.NULL)))
        assertEquals(1, inbox.pending().size)
    }

    @Test fun pendingRequestsAreScopedToTheirSourceCodexConversation() {
        val inbox = CodexApprovalInbox()
        inbox.receive(request(1))
        inbox.receive(request(2).put("params", JSONObject().put("thread_id", "second")))
        inbox.receive(request(3).put("params", JSONObject()))
        assertEquals(listOf(1), inbox.forThread("chat", "codex").map { it.requestId })
        assertEquals(listOf(2), inbox.forThread("second", "codex").map { it.requestId })
        for (mode in listOf("claude-code", ChatEngines.DEEPSEEK, ChatEngines.ANTIGRAVITY)) {
            assertTrue(inbox.forThread("chat", mode).isEmpty())
        }
        assertTrue(inbox.forThread(null, "codex").isEmpty())
        assertTrue(inbox.forThread("third", "codex").isEmpty())
        assertEquals(3, inbox.pending().size) // Background/unknown requests are not discarded.
        assertFalse(inbox.pending()[0].belongsTo("second", "codex"))
        val request = inbox.pending()[0]
        assertNull(inbox.beginDecision(request, "second", "codex"))
        assertNull(inbox.beginDecision(request, "chat", "claude-code"))
        assertFalse(inbox.isSubmitting(request.key))
        assertNotNull(inbox.beginDecision(request, "chat", "codex"))
    }

    @Test fun draftSurvivesReplayNavigationFailureAndReconnectButNotAChangedRequest() {
        val inbox = CodexApprovalInbox()
        inbox.receive(request())
        val original = inbox.pending().single()
        inbox.draft(original)!!.put("answer", "draft")
        assertFalse(inbox.receive(request()))
        val attempt = inbox.beginDecision(original, "chat", "codex")!!
        inbox.failDecision(original.key, attempt)
        assertEquals("draft", inbox.draft(original)!!.getString("answer"))
        inbox.forThread("second", "codex")
        inbox.clear(preserveDrafts = true)
        assertTrue(inbox.receive(request()))
        val recovered = inbox.pending().single()
        assertEquals("draft", inbox.draft(recovered)!!.getString("answer"))
        assertNull(inbox.draft(original))
        assertNull(inbox.beginDecision(original, "chat", "codex"))
        inbox.clear(preserveDrafts = true)
        inbox.receive(request(command = "different"))
        assertFalse(inbox.draft(inbox.pending().single())!!.has("answer"))
        inbox.clear()
        inbox.receive(request())
        assertFalse(inbox.draft(inbox.pending().single())!!.has("answer"))
    }

    @Test fun resolutionDiscardsReconnectDraftsForNumericAndStringIdsIndependently() {
        val inbox = CodexApprovalInbox()
        inbox.receive(request(1)); inbox.receive(request("1"))
        inbox.pending().forEach { inbox.draft(it)!!.put("value", it.key) }
        inbox.clear(preserveDrafts = true)
        inbox.resolve(1)
        inbox.receive(request(1)) // A late snapshot must not resurrect this ID.
        assertTrue(inbox.pending().isEmpty())
        inbox.receive(request("1"))
        assertEquals("s:1", inbox.draft(inbox.pending().single())!!.getString("value"))
    }

    @Test fun reorderingSnapshotPropertiesPreservesDraftAndResolvingAPrefixIdDoesNotEraseOtherDrafts() {
        val inbox = CodexApprovalInbox()
        inbox.receive(request("a:b"))
        inbox.draft(inbox.pending().single())!!.put("value", "answer")
        inbox.clear(preserveDrafts = true)
        inbox.resolve("a")
        val reordered = request("a:b").put("params", JSONObject().put("threadId", "chat")
            .put("command", "node --check tests/example.mjs"))
        inbox.receive(reordered)
        assertEquals("answer", inbox.draft(inbox.pending().single())!!.getString("value"))
    }

    @Test fun runtimeConnectionUpdateAllowsReusedIdsWithoutDiscardingPendingDecisions() {
        val inbox = CodexApprovalInbox()
        inbox.receive(request(1)); inbox.receive(request(2))
        inbox.resolve(1)
        val pending = inbox.pending().single()
        inbox.beginDecision(pending, "chat", "codex")
        inbox.forgetResolved()
        assertSame(pending, inbox.pending().single())
        assertTrue(inbox.isSubmitting(pending.key))
        assertTrue(inbox.receive(request(1, "new runtime command")))
        assertEquals(2, inbox.pending().size)
    }
}
