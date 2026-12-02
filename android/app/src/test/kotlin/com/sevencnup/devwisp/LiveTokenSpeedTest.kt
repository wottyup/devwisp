package com.sevencnup.devwisp

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class LiveTokenSpeedTest {
    private fun params(turn: String = "turn", delta: String = "", item: String = "message") = JSONObject()
        .put("turnId", turn).put("threadId", "chat").put("itemId", item).put("delta", delta)
    private fun speed() = LiveTokenSpeed { it.length }

    @Test fun usesRollingArrivalRateAndDecaysWhenNoDeltasArrive() {
        val meter = RollingTokenSpeed()
        meter.observe("body", 10, 1000)
        assertNull(meter.rate(1499))
        assertEquals(20.0, meter.rate(1500)!!, 0.001)
        meter.observe("body", 20, 3500)
        assertEquals(8.0, meter.rate(3500)!!, 0.001)
        assertEquals(10.0 / 3, meter.rate(4500)!!, 0.001)
        assertEquals(0.0, meter.rate(6500)!!, 0.001)
    }
    @Test fun retokenizationCanMergeASuffixWithoutCountingTwice() {
        val meter = RollingTokenSpeed()
        meter.observe("body", 3, 1000); meter.observe("body", 2, 1100)
        assertEquals(4.0, meter.rate(1500)!!, .001)
    }
    @Test fun completionClearsAndLateDeltasCannotRestartCompletedTurn() {
        val live = speed()
        live.observe("item/agentMessage/delta", params(delta = "hello"), 1000)
        assertTrue(live.sample(1500).active)
        live.observe("turn/completed", params(), 1600)
        live.observe("item/agentMessage/delta", params(delta = "late"), 1700)
        assertFalse(live.sample(2000).active)
    }
    @Test fun staleCompletionDoesNotStopNewTurn() {
        val live = speed()
        live.observe("turn/started", params(turn = "new"), 1000)
        live.observe("turn/completed", params(turn = "old"), 1100)
        assertTrue(live.sample(1500).active)
        live.observe("turn/completed", params(turn = "new").put("stale", true), 1600)
        assertTrue(live.sample(2000).active)
    }
    @Test fun reasoningAndSummaryAreNeverAddedTogether() {
        val live = speed()
        live.observe("reasoning/summaryTextDelta", params(delta = "summary"), 1000)
        live.observe("item/reasoning/textDelta", params(delta = "reason"), 1000)
        val reading = live.sample(1500)
        assertEquals("thinking", reading.phase); assertFalse(reading.summary)
        assertEquals(12.0, reading.rate!!, .001)
    }
    @Test fun replyStartsANewWindowAfterThinking() {
        val live = speed()
        live.observe("item/reasoning/textDelta", params(delta = "long thinking"), 1000)
        live.sample(1500)
        live.observe("item/agentMessage/delta", params(delta = "hi"), 2000)
        assertEquals(4.0, live.sample(2500).rate!!, .001)
        assertEquals("responding", live.sample(2500).phase)
    }
    @Test fun hiddenThinkingAndToolArgumentsHaveNoFabricatedRate() {
        val live = speed()
        live.observe("turn/started", params(), 1000)
        assertFalse(live.sample(2000).observed)
        live.observe("item/started", params().put("item", JSONObject().put("id", "tool").put("type", "commandExecution")
            .put("arguments", "a".repeat(1000))), 2100)
        assertEquals("tools", live.sample(2500).phase); assertNull(live.sample(2500).rate)
        live.observe("item/completed", params().put("item", JSONObject().put("id", "tool").put("type", "commandExecution")), 2600)
        assertEquals("thinking", live.sample(3000).phase)
    }
    @Test fun fullHistoryItemsAndEmptyDeltasDoNotStartMeasurement() {
        val live = speed()
        live.observe("item/completed", params().put("item", JSONObject().put("type", "agentMessage").put("text", "history")), 1000)
        live.observe("item/agentMessage/delta", params(), 1100)
        assertFalse(live.sample(2000).active)
    }
    @Test fun bothReasoningSummaryEventNamesAreSupported() {
        for (method in listOf("reasoning/summaryTextDelta", "item/reasoning/summaryTextDelta")) {
            val live = speed(); live.observe(method, params(delta = "abc"), 1000)
            assertTrue(live.sample(1500).summary); assertEquals(6.0, live.sample(1500).rate!!, .001)
        }
    }
}
