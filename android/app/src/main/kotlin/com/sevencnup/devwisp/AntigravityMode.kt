package com.sevencnup.devwisp

import org.json.JSONArray
import org.json.JSONObject

/** Read-only status and models from the connected computer, isolated from other engines. */
internal object AntigravityMode {
    const val DEFAULT = "default"

    data class Effort(val reasoningEffort: String, val description: String)

    data class Model(
        val model: String,
        val displayName: String,
        val supportedReasoningEfforts: List<Effort>,
        val defaultReasoningEffort: String?,
        val inputModalities: List<String>,
        val isDefault: Boolean,
    )

    data class Status(
        val installed: Boolean,
        val available: Boolean,
        val authenticated: Boolean?,
        val version: String?,
        val models: List<Model>,
        val error: String?,
        val stale: Boolean,
    )

    val permissionOptions = listOf("on-request" to "请求批准", "never" to "完全访问")

    fun supportsImmediateSend(engine: String, busy: Boolean): Boolean = !busy || engine != ChatEngines.ANTIGRAVITY

    fun supportsTerminalHandoff(engine: String): Boolean = engine != ChatEngines.ANTIGRAVITY

    fun selectedPermission(value: String?): String =
        value?.takeIf { candidate -> permissionOptions.any { it.first == candidate } } ?: "on-request"

    fun parseStatus(value: JSONObject?): Status = Status(
        installed = value?.opt("installed") == true,
        available = value?.opt("available") == true,
        authenticated = value?.opt("authenticated") as? Boolean,
        version = text(value, "version"),
        models = objects(value?.optJSONArray("models")).mapNotNull { entry ->
            val model = text(entry, "model") ?: text(entry, "id") ?: return@mapNotNull null
            if (model == DEFAULT) return@mapNotNull null
            Model(
                model = model,
                displayName = text(entry, "displayName") ?: model,
                supportedReasoningEfforts = objects(entry.optJSONArray("supportedReasoningEfforts")).mapNotNull effort@{ effort ->
                    val level = text(effort, "reasoningEffort") ?: return@effort null
                    Effort(level, text(effort, "description") ?: level)
                }.distinctBy { it.reasoningEffort },
                defaultReasoningEffort = text(entry, "defaultReasoningEffort"),
                inputModalities = strings(entry.optJSONArray("inputModalities")).ifEmpty { listOf("text") },
                isDefault = entry.opt("isDefault") == true,
            )
        }.distinctBy { it.model },
        error = text(value, "error"),
        stale = value?.opt("stale") == true,
    )

    fun modelOptions(status: Status?): List<Pair<String, String>> =
        listOf(DEFAULT to "CLI 默认模型") + status?.models.orEmpty().map { it.model to it.displayName }

    fun validatedModel(status: Status?, model: String?): String =
        model?.takeIf { candidate -> status?.models.orEmpty().any { it.model == candidate } } ?: DEFAULT

    /** The default selector follows the CLI's advertised choice, including its capabilities. */
    fun selectedModel(status: Status?, model: String?): Model? =
        if (validatedModel(status, model) == DEFAULT) status?.models?.firstOrNull { it.isDefault }
        else status?.models?.firstOrNull { it.model == model }

    fun effortOptions(status: Status?, model: String?): List<Pair<String, String>> =
        listOf(DEFAULT to "CLI 默认思考等级") + selectedModel(status, model)?.supportedReasoningEfforts.orEmpty()
            .filter { it.reasoningEffort != DEFAULT }.map { it.reasoningEffort to it.description }

    fun validatedEffort(status: Status?, model: String?, effort: String?): String =
        effort?.takeIf { candidate -> effortOptions(status, model).any { it.first == candidate } } ?: DEFAULT

    private fun text(value: JSONObject?, key: String): String? =
        (value?.opt(key) as? String)?.trim()?.takeIf { it.isNotEmpty() && it != "null" }

    private fun objects(value: JSONArray?): List<JSONObject> =
        if (value == null) emptyList() else (0 until value.length()).mapNotNull { value.optJSONObject(it) }

    private fun strings(value: JSONArray?): List<String> =
        if (value == null) emptyList() else (0 until value.length()).mapNotNull {
            (value.opt(it) as? String)?.trim()?.takeIf { text -> text.isNotEmpty() && text != "null" }
        }.distinct()
}
