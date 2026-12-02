package com.sevencnup.devwisp

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class EngineReadinessTest {
    @Test fun claudeReadinessDoesNotDependOnCodexBeingInstalledOrConnected() {
        val codex = JSONObject().put("connected", false).put("error", "Codex missing")
        val claude = JSONObject().put("available", true)
        assertTrue(EngineStatus.readiness("claude-code", codex, claude, JSONObject(), JSONObject()).ready)
        assertFalse(EngineStatus.readiness("codex", codex, claude, JSONObject(), JSONObject()).ready)
    }

    @Test fun claudeFailuresRemainVisibleEvenWhenCodexIsConnected() {
        val state = EngineStatus.readiness("claude-code", JSONObject().put("connected", true),
            JSONObject().put("available", false).put("error", "Claude failed"), JSONObject(), JSONObject())
        assertFalse(state.ready)
        assertEquals("Claude failed", state.message)
    }

    @Test fun eachEngineUsesItsOwnLoadingAuthenticationAndErrorStates() {
        val empty = JSONObject()
        assertEquals("正在检查 Claude Code…", EngineStatus.readiness("claude-code", empty, empty, empty, empty).message)
        val connected = JSONObject().put("connected", true)
        val deepseek = JSONObject().put("available", true).put("hasApiKey", false)
        val antigravity = JSONObject().put("available", true).put("authenticated", false)
        assertFalse(EngineStatus.readiness(ChatEngines.DEEPSEEK, connected, empty, deepseek, antigravity).ready)
        assertFalse(EngineStatus.readiness(ChatEngines.ANTIGRAVITY, connected, empty, deepseek, antigravity).ready)
        deepseek.put("hasApiKey", true); antigravity.put("authenticated", true)
        assertTrue(EngineStatus.readiness(ChatEngines.DEEPSEEK, connected, empty, deepseek, antigravity).ready)
        assertTrue(EngineStatus.readiness(ChatEngines.ANTIGRAVITY, connected, empty, deepseek, antigravity).ready)
        assertEquals("正在连接 Codex…", EngineStatus.readiness("codex", JSONObject().put("available", true), empty, empty, empty).message)
    }

    @Test fun sharedQuestionIdentityKeepsDeepseekAndAntigravitySeparate() {
        assertEquals(ChatEngines.ANTIGRAVITY, ChatEngines.fromThreadId("antigravity:question-source"))
        assertEquals("Antigravity", ChatEngines.label(ChatEngines.fromThreadId("antigravity:question-source")))
        assertEquals("DeepSeek Harness", ChatEngines.label(ChatEngines.fromThreadId("deepseek:question-source")))
    }
}
