package com.sevencnup.devwisp

import org.json.JSONArray
import org.json.JSONObject
import java.math.BigDecimal

internal data class NativeQuestionOption(val label: String, val description: String)
internal data class NativeToolQuestion(val id: String, val header: String, val question: String,
    val options: List<NativeQuestionOption>, val other: Boolean, val secret: Boolean)
internal data class McpFormField(val name: String, val title: String, val description: String,
    val type: String, val required: Boolean, val schema: JSONObject, val choices: List<Any>)
internal data class McpRequestForm(val fields: List<McpFormField>)

/** Pure protocol adapter. Drafts never leave memory; these responses are not chat messages. */
internal object CodexRequestForms {
    const val TOOL_QUESTIONS = "item/tool/requestUserInput"
    const val MCP = "mcpServer/elicitation/request"
    const val OTHER = "\u0000other"

    fun questions(params: JSONObject): List<NativeToolQuestion>? {
        val raw = params.optJSONArray("questions") ?: return null
        if (raw.length() == 0) return null
        val result = mutableListOf<NativeToolQuestion>()
        for (i in 0 until raw.length()) {
            val q = raw.optJSONObject(i) ?: return null
            val id = (q.opt("id") as? String)?.takeIf { it.isNotBlank() } ?: return null
            val text = (q.opt("question") as? String)?.takeIf { it.isNotBlank() } ?: return null
            if (result.any { it.id == id }) return null
            val options = mutableListOf<NativeQuestionOption>()
            val choices = q.optJSONArray("options")
            if (q.has("options") && !q.isNull("options") && choices == null) return null
            for (j in 0 until (choices?.length() ?: 0)) {
                val choice = choices!!.optJSONObject(j) ?: return null
                val label = (choice.opt("label") as? String)?.takeIf { it.isNotBlank() && it != OTHER } ?: return null
                if (options.any { it.label == label }) return null
                options += NativeQuestionOption(label, choice.optString("description"))
            }
            result += NativeToolQuestion(id, q.optString("header"), text, options,
                q.optBoolean("isOther"), q.optBoolean("isSecret"))
        }
        return result
    }

    fun questionResponse(params: JSONObject, draft: JSONObject): JSONObject? {
        val questions = questions(params) ?: return null
        val answers = JSONObject()
        for (q in questions) {
            val value = draft.optJSONObject(q.id) ?: return null
            val selected = value.optString("selected")
            val answer = if (q.options.isEmpty() || q.other && selected == OTHER)
                (value.opt("custom") as? String)?.takeIf { it.isNotBlank() } ?: return null
            else q.options.firstOrNull { it.label == selected }?.label ?: return null
            answers.put(q.id, JSONObject().put("answers", JSONArray().put(answer)))
        }
        return JSONObject().put("answers", answers)
    }

    fun mcpForm(params: JSONObject): McpRequestForm? {
        if (params.optString("mode") !in setOf("form", "openai/form", "openaiForm")) return null
        if (params.opt("requestedSchema") == true) return McpRequestForm(emptyList())
        val schema = params.optJSONObject("requestedSchema") ?: return null
        if (schema.has("type") && schema.opt("type") != "object") return null
        if (schema.keys().asSequence().any { it !in setOf("\$schema", "type", "properties", "required",
                "title", "description", "additionalProperties") }) return null
        val properties = schema.optJSONObject("properties") ?: if (schema.has("properties")) return null else JSONObject()
        val requiredRaw = schema.optJSONArray("required") ?: if (schema.has("required")) return null else JSONArray()
        val required = (0 until requiredRaw.length()).map { requiredRaw.opt(it) as? String ?: return null }
        if (required.any { !properties.has(it) }) return null
        val fields = mutableListOf<McpFormField>()
        for (name in properties.keys()) {
            val field = properties.optJSONObject(name) ?: return null
            val type = field.optString("type")
            if (type !in setOf("string", "number", "integer", "boolean")) return null
            val allowed = setOf("type", "title", "description", "default", "enum", "enumNames", "format",
                "minLength", "maxLength", "minimum", "maximum")
            if (field.keys().asSequence().any { it !in allowed }) return null
            if (field.has("format") && field.optString("format") !in setOf("password", "email", "uri", "date", "date-time")) return null
            for (key in listOf("minLength", "maxLength", "minimum", "maximum")) {
                if (field.has(key) && (field.opt(key) !is Number ||
                        key.endsWith("Length") && (field.getDouble(key) < 0 || field.getDouble(key) % 1 != 0.0))) return null
            }
            val choicesRaw = field.optJSONArray("enum") ?: if (field.has("enum")) return null else JSONArray()
            if (field.has("enum") && choicesRaw.length() == 0) return null
            val choices = (0 until choicesRaw.length()).map { choicesRaw.get(it) }
            if (choices.any { typedValue(type, it) == null }) return null
            fields += McpFormField(name, field.optString("title").ifBlank { name }, field.optString("description"),
                type, name in required, field, choices)
        }
        return McpRequestForm(fields)
    }

    fun applyDefaults(form: McpRequestForm, draft: JSONObject) {
        for (field in form.fields) if (!draft.has(field.name) && field.schema.has("default")) {
            val value = field.schema.opt("default")
            if (typedValue(field.type, value) != null) draft.put(field.name, value)
        }
    }

    private fun typedValue(type: String, value: Any?): Any? = when (type) {
        "string" -> value as? String
        "boolean" -> value as? Boolean
        "number", "integer" -> {
            val number = when (value) {
                is String -> value.takeIf { it.isNotBlank() }?.let { runCatching { BigDecimal(it.trim()) }.getOrNull() }
                is Number -> runCatching { BigDecimal(value.toString()) }.getOrNull()
                else -> null
            }
            if (number == null || !number.toDouble().isFinite()) null
            else if (type == "integer") runCatching { number.longValueExact() }.getOrNull()
            else number.toDouble()
        }
        else -> null
    }

    fun mcpResponse(params: JSONObject, draft: JSONObject): JSONObject? {
        val form = mcpForm(params) ?: return null
        val content = JSONObject()
        for (field in form.fields) {
            val raw = draft.opt(field.name)
            if (raw == null || raw == JSONObject.NULL || raw is String && raw.isEmpty() && field.type != "string") {
                if (field.required) return null else continue
            }
            if (raw is String && raw.isBlank() && field.type == "string" && field.required) return null
            val value = typedValue(field.type, raw) ?: return null
            if (field.choices.isNotEmpty() && field.choices.none {
                    val choice = typedValue(field.type, it)
                    if (value is Number && choice is Number) value.toDouble() == choice.toDouble() else value == choice
                }) return null
            if (value is String) {
                if (field.schema.has("minLength") && value.codePointCount(0, value.length) < field.schema.getInt("minLength")) return null
                if (field.schema.has("maxLength") && value.codePointCount(0, value.length) > field.schema.getInt("maxLength")) return null
                if (value.isNotEmpty() && !validFormat(field.schema.optString("format"), value)) return null
            }
            if (value is Number) {
                if (field.schema.has("minimum") && value.toDouble() < field.schema.getDouble("minimum")) return null
                if (field.schema.has("maximum") && value.toDouble() > field.schema.getDouble("maximum")) return null
            }
            content.put(field.name, value)
        }
        return JSONObject().put("action", "accept").put("content", content)
    }

    private fun validFormat(format: String, value: String): Boolean = runCatching {
        when (format) {
            "email" -> Regex("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$").matches(value)
            "uri" -> java.net.URI(value).isAbsolute
            "date" -> java.time.LocalDate.parse(value).let { true }
            "date-time" -> java.time.OffsetDateTime.parse(value).let { true }
            else -> true
        }
    }.getOrDefault(false)

    fun response(request: CodexApprovalRequest, draft: JSONObject): JSONObject? = when (request.method) {
        TOOL_QUESTIONS -> questionResponse(request.params, draft)
        MCP -> mcpResponse(request.params, draft)
        else -> null
    }

    fun frame(request: CodexApprovalRequest, response: Any, remember: String? = null): JSONObject = JSONObject()
        .put("type", "approval.response").put("request_id", request.requestId).apply {
            if (response is String) put("decision", response) else put("response", response)
            if (remember != null) put("remember", remember)
        }
}
