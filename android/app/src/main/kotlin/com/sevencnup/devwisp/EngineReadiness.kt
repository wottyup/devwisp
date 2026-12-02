package com.sevencnup.devwisp

import org.json.JSONObject

internal data class EngineReadiness(val ready: Boolean, val message: String)

/** CLI readiness belongs to its engine; it is not the shared WebSocket's health. */
internal object EngineStatus {
    fun readiness(engine: String, codex: JSONObject, claude: JSONObject,
                  deepseek: JSONObject, antigravity: JSONObject): EngineReadiness {
        val status = when (engine) {
            "claude-code" -> claude
            ChatEngines.DEEPSEEK -> deepseek
            ChatEngines.ANTIGRAVITY -> antigravity
            else -> codex
        }
        val ready = when (engine) {
            "claude-code" -> status.optBoolean("available")
            ChatEngines.DEEPSEEK -> status.optBoolean("available") && status.optBoolean("hasApiKey")
            ChatEngines.ANTIGRAVITY -> status.optBoolean("available") && status.optBoolean("authenticated")
            else -> status.optBoolean("connected")
        }
        val message = (status.opt("error") as? String)?.takeIf { it.isNotBlank() } ?: when (engine) {
            "claude-code" -> if (status.length() == 0) "正在检查 Claude Code…" else "Claude Code 不可用"
            ChatEngines.DEEPSEEK -> if (status.optBoolean("available")) "请先在电脑网页配置 DeepSeek API" else "正在检查 DeepSeek…"
            ChatEngines.ANTIGRAVITY -> if (status.length() == 0) "正在检查 Antigravity…" else "请在电脑端检查 Antigravity 服务并登录"
            else -> "正在连接 Codex…"
        }
        return EngineReadiness(ready, message)
    }
}
