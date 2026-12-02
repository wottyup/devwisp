package com.sevencnup.devwisp

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class AntigravityModeTest {
    private fun catalog() = JSONObject("""{
        "installed": true, "available": true, "authenticated": true, "version": "1.5.16",
        "error": null,
        "models": [
          {"id": "account-a", "model": "account-a", "displayName": "Account model A", "isDefault": true,
           "defaultReasoningEffort": "balanced",
           "supportedReasoningEfforts": [{"reasoningEffort": "balanced", "description": "Balanced"},
                                         {"reasoningEffort": "deep", "description": "Deep thinking"}],
           "inputModalities": ["text", "image"]},
          {"model": "account-b", "displayName": "Account model B", "isDefault": false,
           "defaultReasoningEffort": "quick", "supportedReasoningEfforts": [{"reasoningEffort": "quick"}],
           "inputModalities": ["text"]}
        ]
    }""")

    @Test fun fourthEngineRecognizesOnlyItsOwnPrefixAndLabel() {
        assertEquals(listOf("codex", "claude-code", ChatEngines.DEEPSEEK, ChatEngines.ANTIGRAVITY), ChatEngines.all)
        assertEquals(ChatEngines.ANTIGRAVITY, ChatEngines.fromThreadId("antigravity:123"))
        assertEquals("Antigravity", ChatEngines.label(ChatEngines.ANTIGRAVITY))
        assertEquals("codex", ChatEngines.fromThreadId("contains-antigravity:123"))
        assertEquals("codex", ChatEngines.fromThreadId("antigravity-other"))
        assertEquals("claude-code", ChatEngines.fromThreadId("claude:123"))
        assertEquals(ChatEngines.DEEPSEEK, ChatEngines.fromThreadId("deepseek:123"))
        val transcript = ThreadTranscript.create(JSONObject("""{"id":"antigravity:123",
            "turns":[{"items":[{"type":"agentMessage","text":"Hello"}]}]}"""))
        assertTrue(transcript.contains("Antigravity"))
    }

    @Test fun preferencesUseSeparateStorageKeysAndGenericQueueFields() {
        assertEquals("antigravityModel", ChatEngines.modelKey(ChatEngines.ANTIGRAVITY))
        assertEquals("antigravityEffort", ChatEngines.effortKey(ChatEngines.ANTIGRAVITY))
        val mappings = mapOf("antigravityModel" to "model", "antigravityEffort" to "effort",
            "antigravityApprovalPolicy" to "approvalPolicy")
        mappings.forEach { (key, queueKey) ->
            assertTrue(key in ChatEngines.preferenceKeys)
            assertEquals(queueKey, ChatEngines.queueKey(key))
        }
        assertEquals(ChatEngines.preferenceKeys.size, ChatEngines.preferenceKeys.distinct().size)
    }

    @Test fun payloadUsesOnlyAntigravityPreferencesAndKeepsTheQueuedMessage() {
        val values = mapOf("model" to "codex-only", "effort" to "xhigh", "approvalPolicy" to "untrusted",
            "claudeModel" to "claude-only", "claudeEffort" to "max", "claudePermissionMode" to "plan",
            "deepseekModel" to "deepseek-only", "deepseekEffort" to "instant", "deepseekPermissionMode" to "read-only",
            "antigravityModel" to "account-b", "antigravityEffort" to "quick", "antigravityApprovalPolicy" to "never")
        val payload = JSONObject().put("text", "Queued message").put("engine", ChatEngines.ANTIGRAVITY)
        assertSame(payload, ChatEngines.applyPreferences(payload, ChatEngines.ANTIGRAVITY, values::get, "ptc"))
        assertEquals("account-b", payload.getString("model"))
        assertEquals("quick", payload.getString("effort"))
        assertEquals("never", payload.getString("approvalPolicy"))
        assertEquals("Queued message", payload.getString("text"))
        assertEquals(ChatEngines.ANTIGRAVITY, payload.getString("engine"))
        assertEquals(setOf("text", "engine", "model", "effort", "approvalPolicy"), payload.keySet())
    }

    @Test fun missingDefaultAndBlankSelectionsLeaveModelAndEffortToTheCli() {
        for (selection in listOf(null, "default", "", "   ")) {
            val values = mapOf("model" to "codex-only", "effort" to "xhigh", "approvalPolicy" to "never",
                "antigravityModel" to selection, "antigravityEffort" to selection)
            val payload = ChatEngines.applyPreferences(JSONObject(), ChatEngines.ANTIGRAVITY, values::get)
            assertFalse(payload.has("model"))
            assertFalse(payload.has("effort"))
            assertEquals("on-request", payload.getString("approvalPolicy"))
            assertEquals(1, payload.length())
        }
    }

    @Test fun antigravityPreferencesDoNotAlterExistingEnginePayloads() {
        val values = mapOf("antigravityModel" to "account-a", "antigravityEffort" to "deep",
            "antigravityApprovalPolicy" to "never", "model" to "codex-only", "effort" to "high",
            "claudeModel" to "claude-only", "claudeEffort" to "max", "deepseekModel" to "deepseek-only",
            "deepseekEffort" to "instant")
        val codex = ChatEngines.applyPreferences(JSONObject(), "codex", values::get)
        val claude = ChatEngines.applyPreferences(JSONObject(), "claude-code", values::get)
        val deepseek = ChatEngines.applyPreferences(JSONObject(), ChatEngines.DEEPSEEK, values::get)
        assertEquals("codex-only", codex.getString("model"))
        assertEquals("high", codex.getString("effort"))
        assertEquals("on-request", codex.getString("approvalPolicy"))
        assertEquals("claude-only", claude.getString("claudeModel"))
        assertEquals("max", claude.getString("claudeEffort"))
        assertEquals("default", claude.getString("claudePermissionMode"))
        assertFalse(claude.has("approvalPolicy"))
        assertEquals("deepseek-only", deepseek.getString("model"))
        assertEquals("instant", deepseek.getString("effort"))
        assertEquals("workspace-write", deepseek.getString("deepseekPermissionMode"))
        assertFalse(deepseek.has("approvalPolicy"))
    }

    @Test fun selectionsRestoreAntigravityPerConnectionIncludingAnExplicitlyEmptyChat() {
        val values = mutableMapOf<String, String>()
        val selections = ConnectionChatSelections(values::get) { values.putAll(it) }
        selections.save("one", null, ChatEngines.ANTIGRAVITY, "antigravity:one")
        selections.save("two", null, "codex", "codex-two")
        assertEquals(ConnectionChatSelections.Selection(ChatEngines.ANTIGRAVITY, "antigravity:one", false),
            selections.restore("one", null, "codex"))
        assertEquals(ConnectionChatSelections.Selection("codex", "codex-two", false),
            selections.restore("two", null, ChatEngines.ANTIGRAVITY))
        selections.save("one", null, ChatEngines.ANTIGRAVITY, null)
        assertEquals(ConnectionChatSelections.Selection(ChatEngines.ANTIGRAVITY, null, true),
            selections.restore("one", null, "claude-code"))
        assertEquals("antigravity:one", values["one_native_active_thread_antigravity"])
    }

    @Test fun legacySelectionAndNewConnectionFallbackRecognizeAntigravity() {
        val values = mutableMapOf("native_active_thread_antigravity" to "antigravity:legacy")
        val selections = ConnectionChatSelections(values::get) { values.putAll(it) }
        assertEquals(ConnectionChatSelections.Selection(ChatEngines.ANTIGRAVITY, "antigravity:legacy", false),
            selections.restore("legacy", "legacy", "codex"))
        assertEquals(ConnectionChatSelections.Selection(ChatEngines.ANTIGRAVITY, null, false),
            selections.restore("new", "legacy", ChatEngines.ANTIGRAVITY))
    }

    @Test fun parsesTheAccountCatalogAndTriStateLoginWithoutInventingModels() {
        val status = AntigravityMode.parseStatus(catalog())
        assertTrue(status.installed)
        assertTrue(status.available)
        assertEquals(true, status.authenticated)
        assertEquals("1.5.16", status.version)
        assertNull(status.error)
        assertFalse(status.stale)
        assertEquals(listOf("account-a", "account-b"), status.models.map { it.model })
        assertEquals(listOf("default", "account-a", "account-b"), AntigravityMode.modelOptions(status).map { it.first })
        assertEquals("Account model A", AntigravityMode.modelOptions(status)[1].second)
        assertEquals(listOf("text", "image"), status.models.first().inputModalities)
        assertEquals(listOf("text"), status.models.last().inputModalities)
        assertEquals("balanced", status.models.first().defaultReasoningEffort)
        assertTrue(status.models.first().isDefault)
        assertFalse(status.models.last().isDefault)
    }

    @Test fun missingOrFailedStatusKeepsLoginUnknownAndOffersOnlyCliDefaults() {
        for (json in listOf(null, JSONObject(), JSONObject("""{"installed":true,"available":false,
            "authenticated":null,"version":null,"models":[],"error":"CPU lacks pclmul"}"""))) {
            val status = AntigravityMode.parseStatus(json)
            assertNull(status.authenticated)
            assertNull(status.version)
            assertEquals(listOf("default"), AntigravityMode.modelOptions(status).map { it.first })
            assertEquals(listOf("default"), AntigravityMode.effortOptions(status, "default").map { it.first })
            assertNull(AntigravityMode.selectedModel(status, "default"))
        }
        val unavailable = AntigravityMode.parseStatus(JSONObject("""{"installed":true,"available":false,
            "authenticated":false,"error":"CPU lacks pclmul"}"""))
        assertTrue(unavailable.installed)
        assertFalse(unavailable.available)
        assertEquals(false, unavailable.authenticated)
        assertEquals("CPU lacks pclmul", unavailable.error)
        assertEquals(listOf("default"), AntigravityMode.modelOptions(null).map { it.first })
    }

    @Test fun defaultModelEffortsAndImageCapabilitiesFollowTheCurrentCliDefault() {
        val json = catalog()
        val first = AntigravityMode.parseStatus(json)
        assertEquals("account-a", AntigravityMode.selectedModel(first, "default")?.model)
        assertTrue(AntigravityMode.selectedModel(first, null)!!.inputModalities.contains("image"))
        assertEquals(listOf("default", "balanced", "deep"), AntigravityMode.effortOptions(first, "default").map { it.first })
        assertEquals("Deep thinking", AntigravityMode.effortOptions(first, "default").last().second)
        json.getJSONArray("models").getJSONObject(0).put("isDefault", false)
        json.getJSONArray("models").getJSONObject(1).put("isDefault", true)
        val refreshed = AntigravityMode.parseStatus(json)
        assertEquals("account-b", AntigravityMode.selectedModel(refreshed, "default")?.model)
        assertFalse(AntigravityMode.selectedModel(refreshed, "default")!!.inputModalities.contains("image"))
        assertEquals(listOf("default", "quick"), AntigravityMode.effortOptions(refreshed, "default").map { it.first })
    }

    @Test fun explicitModelsUseTheirOwnEffortsAndSelectionsAreValidatedAgainstTheCatalog() {
        val status = AntigravityMode.parseStatus(catalog())
        assertEquals("account-b", AntigravityMode.validatedModel(status, "account-b"))
        assertEquals("default", AntigravityMode.validatedModel(status, "removed-model"))
        assertEquals("default", AntigravityMode.validatedModel(null, "account-b"))
        assertEquals(listOf("default", "quick"), AntigravityMode.effortOptions(status, "account-b").map { it.first })
        assertEquals("quick", AntigravityMode.validatedEffort(status, "account-b", "quick"))
        assertEquals("default", AntigravityMode.validatedEffort(status, "account-b", "deep"))
        assertEquals("default", AntigravityMode.validatedEffort(status, "account-a", "xhigh"))
        assertEquals("default", AntigravityMode.validatedEffort(status, "account-a", null))
        assertEquals("balanced", AntigravityMode.validatedEffort(status, "default", "balanced"))
        assertEquals("default", AntigravityMode.validatedEffort(null, "default", "balanced"))
    }

    @Test fun aCatalogWithoutAnAdvertisedDefaultDoesNotGuessTheFirstModelsCapabilities() {
        val json = catalog()
        json.getJSONArray("models").getJSONObject(0).put("isDefault", false)
        val status = AntigravityMode.parseStatus(json)
        assertNull(AntigravityMode.selectedModel(status, "default"))
        assertEquals(listOf("default"), AntigravityMode.effortOptions(status, "default").map { it.first })
        assertEquals("account-b", AntigravityMode.selectedModel(status, "account-b")?.model)
    }

    @Test fun malformedAndDuplicateCatalogEntriesAreIgnoredWithoutCodexFallbacks() {
        val json = JSONObject("""{"authenticated":"false", "models":[null, 17, "wrong", {},
            {"model":null}, {"model":12}, {"model":"default"}, {"id":" id-only ","displayName":null,
             "inputModalities":[null,7,"text","image","image"],
             "supportedReasoningEfforts":[null,{},"high",{"reasoningEffort":""},
               {"reasoningEffort":"account-level"},{"reasoningEffort":"account-level"}]},
            {"model":"id-only","displayName":"Duplicate"},
            {"model":"text-only","supportedReasoningEfforts":null,"inputModalities":null}]}""")
        val status = AntigravityMode.parseStatus(json)
        assertNull(status.authenticated)
        assertEquals(listOf("id-only", "text-only"), status.models.map { it.model })
        assertEquals("id-only", status.models.first().displayName)
        assertEquals(listOf("text", "image"), status.models.first().inputModalities)
        assertEquals(listOf("account-level"), status.models.first().supportedReasoningEfforts.map { it.reasoningEffort })
        assertEquals(listOf("text"), status.models.last().inputModalities)
        assertEquals(listOf("default"), AntigravityMode.effortOptions(status, "text-only").map { it.first })
    }

    @Test fun staleCatalogPreservesKnownModelsAndDefaultSentinelsAreNotDuplicated() {
        val json = catalog().put("stale", true).put("error", "Check failed")
        json.getJSONArray("models").getJSONObject(0).getJSONArray("supportedReasoningEfforts")
            .put(JSONObject().put("reasoningEffort", "default"))
        val status = AntigravityMode.parseStatus(json)
        assertTrue(status.stale)
        assertEquals("Check failed", status.error)
        assertEquals("account-a", AntigravityMode.validatedModel(status, "account-a"))
        assertEquals(1, AntigravityMode.effortOptions(status, "account-a").count { it.first == "default" })
    }

    @Test fun permissionSelectionOffersOnlySupportedPoliciesAndNeverInheritsCodex() {
        assertEquals(listOf("on-request", "never"), AntigravityMode.permissionOptions.map { it.first })
        assertEquals("never", AntigravityMode.selectedPermission("never"))
        for (value in listOf(null, "", "default", "untrusted", "plan", "bypassPermissions", "unknown")) {
            assertEquals("on-request", AntigravityMode.selectedPermission(value))
            val preferences = mapOf("approvalPolicy" to "never", "antigravityApprovalPolicy" to value)
            assertEquals("on-request", ChatEngines.applyPreferences(JSONObject(), ChatEngines.ANTIGRAVITY,
                preferences::get).getString("approvalPolicy"))
        }
    }

    @Test fun antigravityBusyTurnsQueueFollowUpsAndNeverOfferTerminalHandoff() {
        assertTrue(AntigravityMode.supportsImmediateSend(ChatEngines.ANTIGRAVITY, busy = false))
        assertFalse(AntigravityMode.supportsImmediateSend(ChatEngines.ANTIGRAVITY, busy = true))
        assertFalse(AntigravityMode.supportsTerminalHandoff(ChatEngines.ANTIGRAVITY))
        ChatEngines.all.filter { it != ChatEngines.ANTIGRAVITY }.forEach { engine ->
            assertTrue(AntigravityMode.supportsImmediateSend(engine, busy = false))
            assertTrue(AntigravityMode.supportsImmediateSend(engine, busy = true))
            assertTrue(AntigravityMode.supportsTerminalHandoff(engine))
        }
    }
}
