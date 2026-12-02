package com.sevencnup.devwisp

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class AntigravityQuestionsTest {
    private fun request(thread: String, id: String = "choice") = HarnessQuestionRequest.fromJson(JSONObject("""{
        "threadId":"$thread", "questionId":"$id", "turnId":"turn", "afterItemId":"answer",
        "timelineVersion":1, "questions":[{"id":"pick", "question":"Choose", "options":[{"label":"A"},{"label":"B"}]}]
    }"""))!!

    @Test fun antigravityAnswersUseTheSharedApiAndEncodeBothIdentifiers() {
        val key = HarnessQuestionKey("antigravity:one", "choice/one")
        val encoded = mutableListOf<String>()
        val path = AgentQuestionRoutes.answer(key) {
            encoded.add(it)
            it.replace(":", "%3A").replace("/", "%2F")
        }
        assertEquals(listOf(key.threadId, key.questionId), encoded)
        assertEquals("/api/v1/questions/antigravity%3Aone/choice%2Fone", path)
    }

    @Test fun deepseekRetainsTheAnswerRouteSupportedByOlderServers() {
        assertEquals("/api/v1/deepseek/threads/deepseek:one/questions/choice",
            AgentQuestionRoutes.answer(HarnessQuestionKey("deepseek:one", "choice")) { it })
        assertEquals("/api/v1/questions", AgentQuestionRoutes.SHARED)
        assertEquals("/api/v1/deepseek/questions", AgentQuestionRoutes.LEGACY_DEEPSEEK)
    }

    @Test fun sharedRecoveryKeepsDraftsIsolatedEvenWhenQuestionIdsMatch() {
        val inbox = HarnessQuestionInbox()
        val ag = request("antigravity:one")
        val ds = request("deepseek:one")
        inbox.reconcile(listOf(ag, ds), inbox.revision)
        inbox.answer(ag.key, "pick").put("selected", JSONArray(listOf("B")))
        assertNotNull(inbox.response(ag.key))
        assertNull(inbox.response(ds.key))
        inbox.reconcile(listOf(ag, ds), inbox.revision)
        assertEquals("B", inbox.response(ag.key)!!.getJSONArray("answers").getJSONObject(0).getJSONArray("selected").getString(0))
        assertEquals(listOf(ag), inbox.forThread(ag.key.threadId))
    }

    @Test fun aResolvedAntigravityQuestionCannotReturnFromAnOlderSharedSnapshot() {
        val inbox = HarnessQuestionInbox()
        val ag = request("antigravity:one")
        val ds = request("deepseek:one")
        inbox.receive(ag); inbox.receive(ds)
        val revision = inbox.revision
        inbox.resolve(ag.key)
        inbox.reconcile(listOf(ag, ds), revision)
        assertTrue(inbox.forThread(ag.key.threadId).isEmpty())
        assertEquals(listOf(ds), inbox.forThread(ds.key.threadId))
    }

    @Test fun confirmedAnswersAppearBetweenAssistantMessagesAndServerEchoesDoNotDuplicateThem() {
        val ag = request("antigravity:one")
        val inbox = HarnessQuestionInbox()
        inbox.receive(ag)
        inbox.answer(ag.key, "pick").put("selected", JSONArray(listOf("A")))
        val reply = ag.reply(inbox.response(ag.key)!!, "2026-11-24T09:00:00Z")!!
        val turns = JSONArray("""[{"id":"turn","items":[{"id":"answer","type":"agentMessage","text":"Choose"},
            {"id":"continued","type":"agentMessage","text":"Continuing"}]}]""")
        val merged = HarnessQuestionReplies.merge(turns, JSONArray().put(reply)).first
        val items = merged.getJSONObject(0).getJSONArray("items")
        assertEquals(listOf("answer", "user-question-choice", "continued"), (0 until items.length()).map { items.getJSONObject(it).getString("id") })
        assertTrue(items.getJSONObject(1).getJSONArray("content").getJSONObject(0).getString("text").contains("A"))
        val echoed = HarnessQuestionReplies.merge(merged, JSONArray().put(reply))
        assertEquals(3, echoed.first.getJSONObject(0).getJSONArray("items").length())
        assertEquals(0, echoed.second.length())
    }
}
