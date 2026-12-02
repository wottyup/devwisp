package com.sevencnup.devwisp

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.time.Instant
import java.time.ZoneId

class LocalTokenUsageTest {
    private fun snapshot(thread: String? = "chat") = JSONObject().put("threadId", thread ?: JSONObject.NULL)
        .put("revision", 4).put("totals", JSONObject().put("turns", 2).put("totalTokens", 120))

    @Test fun oldServersCannotLabelGlobalUsageAsCurrentChat() {
        assertNull(TokenUsageSnapshot.parse(snapshot(null), "chat"))
        assertNull(TokenUsageSnapshot.parse(snapshot("another-chat"), "chat"))
        assertEquals(120L, TokenUsageSnapshot.parse(snapshot(), "chat")!!.total)
    }
    @Test fun unknownValuesStayUnknownAndZeroTurnsAreZero() {
        val raw = snapshot(); raw.getJSONObject("totals").remove("totalTokens")
        assertNull(TokenUsageSnapshot.parse(raw)!!.total)
        raw.getJSONObject("totals").put("turns", 0)
        assertEquals(0L, TokenUsageSnapshot.parse(raw)!!.total)
    }
    @Test fun partialFlagsAndCountersAreIndependent() {
        val raw = snapshot()
        raw.getJSONObject("totals").put("outputTokens", 10).put("reasoningTokens", 8).put("activeTurns", 1)
        val parsed = TokenUsageSnapshot.parse(raw)!!
        assertTrue(parsed.partial)
        assertEquals(120L, parsed.total)
        assertEquals(8L, parsed.totals["reasoningTokens"])
    }
    @Test fun rejectsInvalidCountsWithoutCoercingOrInventingTokens() {
        for (bad in listOf(-1, 1.5, "12", true, Long.MAX_VALUE)) assertNull(TokenUsageSnapshot.count(bad))
        assertEquals(9_007_199_254_740_991L, TokenUsageSnapshot.count(9_007_199_254_740_991L))
        assertNull(TokenUsageSnapshot.parse(JSONObject().put("totals", JSONObject())))
    }
    @Test fun modelBreakdownRetainsUnknownOutput() {
        val raw = snapshot().put("models", org.json.JSONArray().put(JSONObject().put("model", "gpt-test").put("inputTokens", 100)))
        val model = TokenUsageSnapshot.parse(raw)!!.models.single()
        assertEquals("gpt-test", model.first)
        assertNull(model.second["outputTokens"])
    }
    @Test fun placeholderUsageStaysInTotalsWithoutAppearingAsAModel() {
        val raw = snapshot().put("models", org.json.JSONArray()
            .put(JSONObject().put("model", "gpt-test").put("totalTokens", 100))
            .put(JSONObject().put("model", "unknown").put("totalTokens", 20))
            .put(JSONObject().put("model", "<synthetic>").put("totalTokens", JSONObject.NULL)))
        val parsed = TokenUsageSnapshot.parse(raw)!!
        assertEquals(listOf("gpt-test"), parsed.models.map { it.first })
        assertEquals(100L, parsed.models.single().second["totalTokens"])
        assertEquals(120L, parsed.total)
        assertTrue(parsed.hasUnattributedUsage)
    }
    @Test fun emptyAndZeroPlaceholdersDoNotCreateModelDetailsOrAnUnattributedUsageNote() {
        val raw = snapshot().put("models", org.json.JSONArray()
            .put(JSONObject().put("model", " UNKNOWN ").put("turns", 3))
            .put(JSONObject().put("model", "<synthetic>").put("totalTokens", 0).put("inputTokens", 0))
            .put(JSONObject().put("model", "default"))
            .put(JSONObject().put("model", JSONObject.NULL))
            .put(JSONObject().put("model", "null"))
            .put(JSONObject().put("model", " "))
            .put(JSONObject().put("model", 123))
            .put(JSONObject()))
        val parsed = TokenUsageSnapshot.parse(raw)!!
        assertTrue(parsed.models.isEmpty())
        assertFalse(parsed.hasUnattributedUsage)
    }
    @Test fun unnamedPartialUsageIsExplainedAndOnlyExactPlaceholderNamesAreHidden() {
        val raw = snapshot().put("models", org.json.JSONArray()
            .put(JSONObject().put("cacheReadTokens", 20))
            .put(JSONObject().put("model", " unknown-special ").put("inputTokens", 100)))
        val parsed = TokenUsageSnapshot.parse(raw)!!
        assertTrue(parsed.hasUnattributedUsage)
        assertEquals("unknown-special", parsed.models.single().first)
        assertNull(parsed.models.single().second["outputTokens"])
        assertEquals(120L, parsed.total)
    }
    @Test fun todayUsesLocalMidnightAcrossDaylightSaving() {
        val zone = ZoneId.of("America/Los_Angeles")
        val now = Instant.parse("2026-03-09T03:00:00Z").toEpochMilli()
        val today = UsagePeriod.today(now, zone)
        assertEquals(Instant.parse("2026-03-08T08:00:00Z").toEpochMilli(), today.since)
        assertEquals(420, today.offsetMinutes)
        assertEquals(now + 1, today.until)
    }
    @Test fun midnightAndTimezoneChangesInvalidateDailyScope() {
        val now = Instant.parse("2026-11-24T23:59:59Z").toEpochMilli()
        assertNotEquals(UsagePeriod.today(now, ZoneId.of("UTC")).dayKey,
            UsagePeriod.today(now + 2000, ZoneId.of("UTC")).dayKey)
        assertNotEquals(UsagePeriod.today(now, ZoneId.of("UTC")).dayKey,
            UsagePeriod.today(now, ZoneId.of("Asia/Shanghai")).dayKey)
    }
    @Test fun onlyCurrentChatFiltersByEngineAndEscapesThread() {
        val now = 1_000_000L
        val chat = LocalTokenUsage.path(UsageScope.CHAT, "antigravity", "a &/b", now)
        assertTrue(chat.contains("engine=antigravity")); assertTrue(chat.contains("thread_id=a+%26%2Fb"))
        val today = LocalTokenUsage.path(UsageScope.TODAY, "codex", "chat", now)
        assertFalse(today.contains("engine=")); assertFalse(today.contains("thread_id="))
        assertTrue(LocalTokenUsage.path(UsageScope.TOTAL, "codex", null, now).contains("since=0&"))
    }
    @Test fun lateHttpSnapshotCannotReplaceNewerLiveRevision() {
        val slot = TokenUsageSlot()
        assertTrue(slot.accept(TokenUsageSnapshot.parse(snapshot().put("revision", 12))!!))
        assertFalse(slot.accept(TokenUsageSnapshot.parse(snapshot().put("revision", 11))!!))
        assertEquals(12L, slot.data!!.revision)
    }
    @Test fun switchingScopesRejectsAnOldRequestEvenWithHigherRevision() {
        val slot = TokenUsageSlot()
        val beforeSwitch = slot.epoch
        slot.clear()
        assertFalse(slot.accept(TokenUsageSnapshot.parse(snapshot().put("revision", 999))!!, beforeSwitch))
        assertNull(slot.data)
        assertTrue(slot.accept(TokenUsageSnapshot.parse(snapshot().put("revision", 1))!!))
    }
}
