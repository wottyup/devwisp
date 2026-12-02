package com.sevencnup.devwisp

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class CodexRequestFormsTest {
    private fun questions() = JSONObject("""{"questions":[
        {"id":"choice","header":"Choice","question":"Pick one","options":[{"label":"A","description":"First"},{"label":"B"}],"isOther":true},
        {"id":"secret","question":"Password","isSecret":true}
    ]}""")
    private fun mcp(schema: String) = JSONObject("""{"mode":"form","requestedSchema":$schema}""")

    @Test fun toolAnswersRequireEveryQuestionAndProduceNativeResponseWithoutChatText() {
        val params = questions()
        val draft = JSONObject().put("choice", JSONObject().put("selected", "B"))
        assertNull(CodexRequestForms.questionResponse(params, draft))
        draft.put("secret", JSONObject().put("custom", "keep spaces "))
        val response = CodexRequestForms.questionResponse(params, draft)!!
        assertEquals(setOf("answers"), response.keySet())
        assertEquals("B", response.getJSONObject("answers").getJSONObject("choice").getJSONArray("answers").getString(0))
        assertEquals("keep spaces ", response.getJSONObject("answers").getJSONObject("secret").getJSONArray("answers").getString(0))
        assertTrue(CodexRequestForms.questions(params)!![1].secret)
        draft.getJSONObject("choice").put("selected", "invented")
        assertNull(CodexRequestForms.questionResponse(params, draft))
        draft.getJSONObject("choice").put("selected", CodexRequestForms.OTHER).put("custom", "my answer")
        assertEquals("my answer", CodexRequestForms.questionResponse(params, draft)!!
            .getJSONObject("answers").getJSONObject("choice").getJSONArray("answers").getString(0))
        params.getJSONArray("questions").getJSONObject(0).put("isOther", false)
        assertNull(CodexRequestForms.questionResponse(params, draft))
    }

    @Test fun malformedDuplicateAndEmptyQuestionsCannotProduceAPartialAnswer() {
        for (raw in listOf("{}", "{\"questions\":[]}",
            """{"questions":[{"id":"a","question":"Q"},{"id":"a","question":"Q2"}]}""",
            """{"questions":[{"id":"a","question":"Q","options":[{"label":"A"},{"label":"A"}]}]}""",
            """{"questions":[{"id":"a","question":"Q","options":["A"]}]}""")) {
            assertNull(CodexRequestForms.questions(JSONObject(raw)))
        }
    }

    @Test fun primitiveMcpFieldsKeepTypesAndValidateRequiredValuesAndBounds() {
        val params = mcp("""{"type":"object","properties":{
            "name":{"type":"string","minLength":2},"count":{"type":"integer","minimum":1,"maximum":5},
            "rate":{"type":"number"},"enabled":{"type":"boolean"},"color":{"type":"string","enum":["red","blue"]}},
            "required":["name","count","enabled","color"]}""")
        val draft = JSONObject().put("name", "ok").put("count", "2").put("rate", "1.5").put("enabled", false).put("color", "red")
        val response = CodexRequestForms.mcpResponse(params, draft)!!
        val content = response.getJSONObject("content")
        assertEquals("accept", response.getString("action"))
        assertTrue(content.get("count") is Number)
        assertEquals(2, content.getInt("count"))
        assertEquals(1.5, content.getDouble("rate"), 0.0)
        assertEquals(false, content.getBoolean("enabled"))
        for (count in listOf("2.5", "0", "6", "NaN", "Infinity", "1e999", "", "abc")) {
            draft.put("count", count)
            assertNull(count, CodexRequestForms.mcpResponse(params, draft))
        }
        draft.put("count", "2").put("color", "green")
        assertNull(CodexRequestForms.mcpResponse(params, draft))
        draft.put("color", "blue").put("enabled", "false")
        assertNull(CodexRequestForms.mcpResponse(params, draft))
        draft.put("enabled", true).put("name", "a")
        assertNull(CodexRequestForms.mcpResponse(params, draft))
        draft.put("name", "ok").remove("enabled")
        assertNull(CodexRequestForms.mcpResponse(params, draft))
    }

    @Test fun defaultsNeverOverwriteDraftsAndOptionalBlankNumbersAreOmitted() {
        val params = mcp("""{"properties":{"count":{"type":"integer","default":2},"optional":{"type":"number"}},"required":["count"]}""")
        val form = CodexRequestForms.mcpForm(params)!!
        val draft = JSONObject().put("optional", "")
        CodexRequestForms.applyDefaults(form, draft)
        assertEquals(2, draft.getInt("count"))
        assertFalse(CodexRequestForms.mcpResponse(params, draft)!!.getJSONObject("content").has("optional"))
        draft.put("count", "3")
        CodexRequestForms.applyDefaults(form, draft)
        assertEquals("3", draft.getString("count"))
    }

    @Test fun emptyConfirmationsAreSupportedButUnsupportedSchemasCannotBeAccepted() {
        for (schema in listOf("true", """{"type":"object","properties":{}}""")) {
            val response = CodexRequestForms.mcpResponse(mcp(schema), JSONObject())!!
            assertEquals(0, response.getJSONObject("content").length())
        }
        val unsupported = listOf("false", """{"type":"array"}""",
            """{"properties":{"nested":{"type":"object"}}}""",
            """{"properties":{"names":{"type":"array"}}}""",
            """{"properties":{},"required":["missing"]}""",
            """{"properties":{"name":{"type":"string","pattern":"x"}}}""",
            """{"properties":{"count":{"type":"integer","exclusiveMinimum":2}}}""",
            """{"properties":{},"oneOf":[]}""",
            """{"properties":{"a":{"type":"string","enum":[]}}}""")
        for (schema in unsupported) assertNull(schema, CodexRequestForms.mcpResponse(mcp(schema), JSONObject()))
        assertNull(CodexRequestForms.mcpForm(mcp("true").put("mode", "url")))
    }

    @Test fun mcpNumericEnumsAndFormatsAreValidated() {
        val params = mcp("""{"properties":{"count":{"type":"integer","enum":[1,2]},"email":{"type":"string","format":"email"}},"required":["count","email"]}""")
        val draft = JSONObject().put("count", "2").put("email", "a@example.com")
        assertNotNull(CodexRequestForms.mcpResponse(params, draft))
        draft.put("count", "3")
        assertNull(CodexRequestForms.mcpResponse(params, draft))
        draft.put("count", "2").put("email", "invalid")
        assertNull(CodexRequestForms.mcpResponse(params, draft))
    }

    @Test fun framesPreserveIdTypesCancellationAndMcpRememberScope() {
        val request = CodexApprovalRequest("s:1", "1", JSONObject(), CodexRequestForms.TOOL_QUESTIONS)
        val cancel = CodexRequestForms.frame(request, JSONObject().put("answers", JSONObject()))
        assertEquals("1", cancel.get("request_id"))
        assertFalse(cancel.has("text"))
        assertEquals(0, cancel.getJSONObject("response").getJSONObject("answers").length())
        val mcp = request.copy(requestId = 1L, method = CodexRequestForms.MCP)
        val frame = CodexRequestForms.frame(mcp, JSONObject().put("action", "accept").put("content", JSONObject()), "tool")
        assertEquals(1L, frame.get("request_id"))
        assertEquals("tool", frame.getString("remember"))
        for (action in listOf("decline", "cancel")) assertEquals(action,
            CodexRequestForms.frame(mcp, JSONObject().put("action", action)).getJSONObject("response").getString("action"))
        val approval = CodexRequestForms.frame(request.copy(method = "execCommandApproval"), "accept")
        assertEquals("accept", approval.getString("decision"))
        assertFalse(approval.has("response"))
    }
}
